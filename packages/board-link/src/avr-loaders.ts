import { ascii, be16, be32 } from './bytes.ts';
import type { Line } from './line.ts';
import { BoardTrouble, silent, t } from './trouble.ts';

/** The program on an AVR board that writes other programs. Addresses count bytes. */
export interface AvrLoader {
  /** Wakes it up. Throws when it does not answer. */
  enter(): Promise<void>;
  signature(): Promise<Uint8Array>;
  write(at: number, page: Uint8Array): Promise<void>;
  read(at: number, length: number): Promise<Uint8Array>;
  /** Starts the program of the board. */
  leave(): Promise<void>;
}

const refused = (said: number): BoardTrouble =>
  new BoardTrouble('refused', t('Kart bu adımı kabul etmedi.', 'The board refused this step.'), t('Kabloyu çıkarıp yeniden tak, sonra baştan dene.', 'Unplug the cable, plug it in again and start over.'), `0x${said.toString(16)}`);

/** A wire of the port leads through a capacitor to the reset pin. The board starts again when the wire is switched on. */
export async function pulse(line: Line): Promise<void> {
  await line.signals({ dtr: false, rts: false });
  await line.rest(250);
  line.drop();
  await line.signals({ dtr: true, rts: true });
  await line.rest(50);
}

// ---- STK500, the first version: Uno, Nano, Pro Mini. Atmel application note AVR061. ----

const OK = 0x10;
const IN_SYNC = 0x14;
const END = 0x20;

export class Stk500v1 implements AvrLoader {
  private readonly line: Line;
  constructor(line: Line) {
    this.line = line;
  }

  private async ask(words: readonly number[], answer = 0, ms = 1000): Promise<Uint8Array> {
    await this.line.write([...words, END]);
    const first = (await this.line.read(1, ms))[0]!;
    if (first !== IN_SYNC) throw refused(first);
    const out = (await this.line.read(answer, ms)).slice();
    const last = (await this.line.read(1, ms))[0]!;
    if (last !== OK) throw refused(last);
    return out;
  }

  async enter(): Promise<void> {
    // The loader listens for a second only, an old one for two. What the old program was saying may still be on its way.
    for (let round = 0; round < 3; round++) {
      await pulse(this.line);
      for (let n = 0; n < 6; n++) {
        this.line.drop();
        await this.line.write([0x30, END]);
        try {
          await this.line.until([IN_SYNC, OK], 250);
          // Answers to the questions before this one.
          await this.line.quiet(30, 300);
          this.line.drop();
          await this.ask([0x50]);
          return;
        } catch (e) {
          if (!(e instanceof BoardTrouble) || (e.kind !== 'silent' && e.kind !== 'refused')) throw e;
        }
      }
    }
    throw silent();
  }

  signature = (): Promise<Uint8Array> => this.ask([0x75], 3);

  /** The address counts words of two bytes, low byte first. */
  private async go(at: number): Promise<void> {
    await this.ask([0x55, (at >> 1) & 255, (at >> 9) & 255]);
  }

  async write(at: number, page: Uint8Array): Promise<void> {
    await this.go(at);
    await this.ask([0x64, ...be16(page.length), 0x46, ...page], 0, 3000);
  }

  async read(at: number, length: number): Promise<Uint8Array> {
    await this.go(at);
    return this.ask([0x74, ...be16(length), 0x46], length, 3000);
  }

  async leave(): Promise<void> {
    await this.ask([0x51]);
  }
}

// ---- STK500, the second version: Mega. Atmel application note AVR068. ----

const START = 0x1b;
const TOKEN = 0x0e;

export class Stk500v2 implements AvrLoader {
  private readonly line: Line;
  private turn = 0;
  constructor(line: Line) {
    this.line = line;
  }

  /** Sends one message and gives the body of its answer without the two bytes that are always the same. */
  private async ask(body: readonly number[], ms = 1000): Promise<Uint8Array> {
    this.turn = (this.turn + 1) & 255;
    const message = [START, this.turn, ...be16(body.length), TOKEN, ...body];
    await this.line.write([...message, message.reduce((sum, b) => sum ^ b, 0)]);
    // A program that never stops talking can write beginnings of messages for ever.
    for (const until = this.line.in(ms * 4); performance.now() < until; ) {
      await this.line.until([START], ms);
      const head = (await this.line.read(4, ms)).slice();
      const length = (head[1]! << 8) | head[2]!;
      // Not the beginning of a message after all.
      if (head[3] !== TOKEN || length > 300) continue;
      const rest = (await this.line.read(length + 1, ms)).slice();
      if ([START, ...head, ...rest].reduce((sum, b) => sum ^ b, 0)) throw refused(0xc1);
      // An answer to a question from before.
      if (head[0] !== this.turn) continue;
      if (rest[0] !== body[0] || rest[1] !== 0) throw refused(rest[1] ?? 0);
      return rest.subarray(2, length);
    }
    throw silent();
  }

  async enter(): Promise<void> {
    for (let round = 0; round < 3; round++) {
      await pulse(this.line);
      for (let n = 0; n < 6; n++) {
        this.line.drop();
        try {
          await this.ask([0x01], 250);
          // The numbers are times and commands for a chip without a loader. This loader takes them and does not need them.
          await this.ask([0x10, 200, 100, 25, 32, 0, 0x53, 3, 0xac, 0x53, 0, 0]);
          return;
        } catch (e) {
          if (!(e instanceof BoardTrouble) || (e.kind !== 'silent' && e.kind !== 'refused')) throw e;
        }
      }
    }
    throw silent();
  }

  async signature(): Promise<Uint8Array> {
    const out = new Uint8Array(3);
    for (let n = 0; n < 3; n++) out[n] = (await this.ask([0x1b, 4, 0x30, 0, n, 0]))[0]!;
    return out;
  }

  /** The address counts words. The highest bit says that the chip has more than 64 KB. */
  private async go(at: number): Promise<void> {
    await this.ask([0x06, ...be32(((at >>> 1) | 0x80000000) >>> 0)]);
  }

  async write(at: number, page: Uint8Array): Promise<void> {
    await this.go(at);
    await this.ask([0x13, ...be16(page.length), 0xc1, 10, 0x40, 0x4c, 0x20, 0, 0, ...page], 5000);
  }

  async read(at: number, length: number): Promise<Uint8Array> {
    await this.go(at);
    return (await this.ask([0x14, ...be16(length), 0x20], 5000)).subarray(0, length);
  }

  async leave(): Promise<void> {
    await this.ask([0x11, 1, 1]);
  }
}

// ---- AVR109: Leonardo, Micro, Pro Micro. Atmel application note AVR109. ----

const RETURN = 0x0d;

/** Listens only after the port was opened with 1200 and the board came back as its loader. `line` is that new line. */
export class Avr109 implements AvrLoader {
  private readonly line: Line;
  /** Bytes that it takes at once. */
  private most = 128;
  constructor(line: Line) {
    this.line = line;
  }

  private async ask(words: readonly number[], answer: number, ms = 1000): Promise<Uint8Array> {
    await this.line.write(words);
    return (await this.line.read(answer, ms)).slice();
  }

  private async tell(words: readonly number[], ms = 1000): Promise<void> {
    const [said] = await this.ask(words, 1, ms);
    if (said !== RETURN) throw refused(said!);
  }

  async enter(): Promise<void> {
    for (let n = 0; n < 4; n++) {
      // Whatever it is in the middle of, this ends it.
      this.line.drop();
      await this.line.write([0x1b]);
      await this.line.quiet(50, 200);
      try {
        // "S": who are you. Seven letters, such as CATERIN.
        const name = await this.ask(ascii('S'), 7, 500);
        if (!name.every((b) => b >= 32 && b < 127)) continue;
        const [can, high, low] = await this.ask(ascii('b'), 3);
        if (can !== 0x59) throw refused(can!);
        this.most = Math.max(1, (high! << 8) | low!);
        await this.tell(ascii('P'));
        return;
      } catch (e) {
        if (!(e instanceof BoardTrouble) || e.kind !== 'silent') throw e;
      }
    }
    throw silent();
  }

  /** It says the three bytes in the other order. The first one of the maker of these chips is always 0x1E. */
  async signature(): Promise<Uint8Array> {
    const said = await this.ask(ascii('s'), 3);
    return said[0] === 0x1e ? said : said.reverse();
  }

  private async go(at: number): Promise<void> {
    await this.tell([0x41, (at >> 9) & 255, (at >> 1) & 255]);
  }

  async write(at: number, page: Uint8Array): Promise<void> {
    for (let i = 0; i < page.length; i += this.most) {
      const part = page.subarray(i, i + this.most);
      await this.go(at + i);
      await this.tell([0x42, ...be16(part.length), 0x46, ...part], 3000);
    }
  }

  async read(at: number, length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += this.most) {
      const size = Math.min(this.most, length - i);
      await this.go(at + i);
      out.set(await this.ask([0x67, ...be16(size), 0x46], size, 3000), i);
    }
    return out;
  }

  async leave(): Promise<void> {
    await this.tell(ascii('L'));
    await this.tell(ascii('E'));
  }
}
