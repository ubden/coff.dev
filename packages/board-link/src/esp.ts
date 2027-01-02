import { hex, join, le16, le32, padded, readLe16, readLe32, wordsOf } from './bytes.ts';
import { chipName, ESP_CHIPS, revisionOf, type EspChip } from './esp-chips.ts';
import { readAbout, readHead, readParts, startsFrom, type EspAbout, type EspPlan, type Part } from './esp-image.ts';
import { Line, type Cable, type LineOptions, type Progress } from './line.ts';
import { md5 } from './md5.ts';
import { BoardTrouble, silent, t } from './trouble.ts';

// The loader that every chip of Espressif has in its ROM. The protocol is in the paper "Serial Protocol" of their tool.

const MARK = 0xc0;
const OP = { begin: 0x02, data: 0x03, end: 0x04, sync: 0x08, writeReg: 0x09, readReg: 0x0a, params: 0x0b, attach: 0x0d, readSlow: 0x0e, speed: 0x0f, packBegin: 0x10, packData: 0x11, md5: 0x13, security: 0x14 } as const;
const BLOCK = 0x400;
const SECTOR = 0x1000;
/** The ROM cannot reach what lies behind. */
const REACH = 16 * 1024 * 1024;
const FAST = 460800;
/** A packed byte becomes at most so many, and the ROM writes them before it answers. So many milliseconds may a megabyte take. */
const [UNPACKS, SLOWEST] = [1032, 40_000];

/** Packs a message so that the mark never stands inside of it. */
export function slip(words: ArrayLike<number>): Uint8Array {
  const out = [MARK];
  for (const b of Array.from(words)) out.push(...(b === MARK ? [0xdb, 0xdc] : b === 0xdb ? [0xdb, 0xdd] : [b]));
  return Uint8Array.from([...out, MARK]);
}
export function unslip(words: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < words.length; i++) {
    const b = words[i]!;
    out.push(b === 0xdb ? (words[++i] === 0xdc ? MARK : 0xdb) : b);
  }
  return Uint8Array.from(out);
}

/** What the loader says with the second byte of a refusal. */
const ERRORS: Readonly<Record<number, string>> = { 5: 'message not valid', 6: 'failed to act', 7: 'wrong sum', 8: 'flash write', 9: 'flash read', 10: 'length of flash read', 11: 'deflate', 12: 'adler32', 13: 'deflate parameter', 14: 'RAM size', 15: 'RAM address', 100: 'parameter', 101: 'format', 102: 'description', 103: 'baud' };

class Refused extends Error {
  readonly code: number;
  constructor(code: number) {
    super(ERRORS[code] ?? `0x${hex(code, 2)}`);
    this.code = code;
  }
}

/** What a chip says about itself. */
export interface EspFacts {
  chip: EspChip;
  revision: string | undefined;
  /** Its address in a network, `24:6f:28:ab:cd:ef`. */
  mac: string;
  /** Bytes of flash. Undefined: the flash did not say. */
  flash: number | undefined;
}

/** Some ports belong to the chip itself. They start it again in another way. */
export type EspPort = 'chip' | 'bridge' | 'unknown';

/** How a board is started again, so that it listens for a program. Most boards turn DTR and RTS into "boot" and "reset" with two transistors. */
async function toLoader(line: Line, way: 'bridge' | 'slow' | 'chip'): Promise<void> {
  if (way === 'chip') {
    await line.signals({ rts: false });
    await line.signals({ dtr: false });
    await line.rest(100);
    await line.signals({ dtr: true });
    await line.signals({ rts: false });
    await line.rest(100);
    // The chip looks at the order: reset first, then "boot" is let go.
    await line.signals({ rts: true });
    await line.signals({ dtr: false });
    await line.signals({ rts: true });
    await line.rest(100);
    await line.signals({ dtr: false, rts: false });
  } else {
    await line.signals({ dtr: false, rts: true });
    await line.rest(100);
    line.drop();
    await line.signals({ dtr: true, rts: false });
    await line.rest(way === 'slow' ? 550 : 50);
    await line.signals({ dtr: false });
  }
}

export class Esp {
  readonly line: Line;
  facts!: EspFacts;
  /** It answered what its flash is. */
  private attached = false;
  constructor(line: Line) {
    this.line = line;
  }

  /** One question and its answer. `length`: bytes of the answer without the state behind them. */
  async ask(op: number, body: ArrayLike<number>, { ms = 3000, length = 0, sum = 0 } = {}): Promise<{ value: number; data: Uint8Array }> {
    await this.line.write(slip([0, op, ...le16(body.length), ...le32(sum), ...Array.from(body)]));
    const until = this.line.in(ms * 4);
    while (performance.now() < until) {
      // What comes before the next mark. Each message has a mark on both ends, so between two messages there is nothing.
      const frame = unslip((await this.line.until([MARK], ms)).slice(0, -1));
      // Left over from an earlier question, or a word of the chip that only looks like an answer.
      if (frame[0] !== 1 || frame[1] !== op || frame.length < 8 + 2 || frame.length !== 8 + readLe16(frame, 2)) continue;
      const data = frame.subarray(8);
      // The chips after the ESP8266 put two more bytes behind the state. A refusal comes without the data.
      const state = data.length >= length + 2 ? length : 0;
      if (data[state]) throw new Refused(data[state + 1] ?? 0);
      return { value: readLe32(frame, 4), data: data.slice(0, length) };
    }
    throw silent();
  }

  /** Wakes the loader. */
  async connect(port: EspPort): Promise<void> {
    const ways = port === 'chip' ? (['chip', 'chip', 'bridge', 'chip'] as const) : port === 'bridge' ? (['bridge', 'slow', 'bridge', 'slow', 'bridge', 'slow'] as const) : (['bridge', 'slow', 'chip', 'bridge', 'slow', 'chip'] as const);
    let heard = '';
    for (const way of ways) {
      await toLoader(this.line, way);
      heard += wordsOf(await this.line.quiet(60, 600));
      for (let n = 0; n < 5; n++) {
        try {
          await this.ask(OP.sync, [7, 7, 0x12, 0x20, ...Array<number>(32).fill(0x55)], { ms: 120 });
          // It answers this one question eight times.
          await this.line.quiet(60, 600);
          this.line.drop();
          return;
        } catch (e) {
          if (!(e instanceof Refused) && !(e instanceof BoardTrouble && e.kind === 'silent')) throw e;
        }
      }
    }
    if (!this.line.came) throw silent();
    const hold = t(
      'Kartta BOOT yazan düğmeyi basılı tut, EN ya da RST düğmesine bir kez bas, sonra BOOT düğmesini bırak. ESP32-CAM kartında düğme yerine IO0 pinini GND\'ye bağla ve reset düğmesine bas. Sonra yeniden dene.',
      'Hold the button BOOT on the board, press EN or RST once, then let go of BOOT. On an ESP32-CAM connect the pin IO0 to GND instead and press reset. Then try again.',
    );
    throw new BoardTrouble('asleep', t('Kart konuşuyor ama program almaya geçmedi.', 'The board talks, but it did not get ready to take a program.'), hold, heard.replace(/[^\x20-\x7e\n]+/g, ' ').trim().slice(-300) || undefined);
  }

  readReg = async (at: number): Promise<number> => (await this.ask(OP.readReg, le32(at))).value;
  writeReg = async (at: number, value: number): Promise<void> => void (await this.ask(OP.writeReg, [value, 0xffffffff, 0].reduce<number[]>((all, n) => [...all, ...le32(n)], le32(at))));

  /** Asks the chip who it is. */
  async look(): Promise<EspFacts> {
    let chip: EspChip | undefined;
    const magic = await this.readReg(0x40001000).catch((e: unknown) => {
      if (e instanceof Refused) return 0;
      throw e;
    });
    chip = ESP_CHIPS.find((c) => c.magic.includes(magic));
    if (!chip) {
      let id = -1;
      try {
        id = readLe32((await this.ask(OP.security, [], { length: 20 })).data, 12);
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
      }
      chip = ESP_CHIPS.find((c) => c.id === id);
      if (!chip) {
        const name = chipName(id);
        throw new BoardTrouble('unable', name ? t(`Karttaki çip ${name}. Coff.dev bu çipe henüz program yazamıyor.`, `The chip of the board is ${name}. Coff.dev cannot write to this chip yet.`) : t('Karttaki çip tanınmıyor.', 'The chip of the board is not known.'), t('Bu kart için Arduino IDE kullan.', 'Use the Arduino IDE for this board.'), `0x${hex(magic, 8)}`);
      }
    }
    if (chip.dogs) await this.calm(chip.dogs);
    const revision = await revisionOf(chip, this.readReg);
    this.facts = { chip, revision, mac: await this.mac(chip), flash: undefined };
    this.facts.flash = await this.flashSize(chip);
    return this.facts;
  }

  /** Without this, a chip with USB of its own starts again in the middle of the work. */
  private async calm({ base, config, lock, superConfig, superLock, key, feed }: NonNullable<EspChip['dogs']>): Promise<void> {
    await this.writeReg(base + lock, 0x50d83aa1);
    await this.writeReg(base + config, 0);
    await this.writeReg(base + lock, 0);
    await this.writeReg(base + superLock, key);
    await this.writeReg(base + superConfig, ((await this.readReg(base + superConfig)) | (1 << feed)) >>> 0);
    await this.writeReg(base + superLock, 0);
  }

  private async mac({ name, mac }: EspChip): Promise<string> {
    const [a, b] = [await this.readReg(mac), await this.readReg(mac + 4)];
    let bytes: number[];
    if (name === 'ESP8266') {
      const c = await this.readReg(mac + 12);
      const maker = c ? [c >>> 16, c >>> 8, c] : ((b >>> 16) & 255) === 0 ? [0x18, 0xfe, 0x34] : [0xac, 0xd0, 0x74];
      bytes = [...maker, b >>> 8, b, a >>> 24];
    } else bytes = [b >>> 8, b, a >>> 24, a >>> 16, a >>> 8, a];
    return bytes.map((n) => hex(n & 255, 2).toLowerCase()).join(':');
  }

  /** Asks the flash itself for its name. The size is in the last of three bytes. */
  private async flashSize({ name, spi }: EspChip): Promise<number | undefined> {
    await this.attach();
    const at = (n: number) => spi.base + n;
    const [usr, usr2] = [await this.readReg(at(spi.usr)), await this.readReg(at(spi.usr2))];
    if (spi.in !== undefined) await this.writeReg(at(spi.in), 23);
    else await this.writeReg(at(spi.usr1), 23 << 8);
    await this.writeReg(at(spi.usr), 0x90000000);
    await this.writeReg(at(spi.usr2), 0x7000009f);
    await this.writeReg(at(spi.w0), 0);
    await this.writeReg(spi.base, 1 << 18);
    for (let n = 0; n < 10 && (await this.readReg(spi.base)) & (1 << 18); n++);
    const id = await this.readReg(at(spi.w0));
    await this.writeReg(at(spi.usr), usr);
    await this.writeReg(at(spi.usr2), usr2);
    const power = (id >>> 16) & 255;
    const size = power >= 0x12 && power <= 0x1c ? 2 ** power : power === 0x39 ? 2 ** 25 : power === 0x3a ? 2 ** 26 : undefined;
    if (size && name !== 'ESP8266') await this.ask(OP.params, [0, size, 0x10000, SECTOR, 0x100, 0xffff].flatMap(le32));
    return size;
  }

  private async attach(): Promise<void> {
    if (this.attached) return;
    if (this.facts.chip.name === 'ESP8266') await this.ask(OP.begin, [0, 0, 0, 0].flatMap(le32));
    else await this.ask(OP.attach, le32(0).concat(le32(0)));
    this.attached = true;
  }

  /** Talks faster from here on. Boards with a slow converter fall back. */
  async hurry(port: EspPort): Promise<void> {
    const { name } = this.facts.chip;
    // A port of the chip itself is as fast as USB is. The ESP8266 has no such word. A C2 with another crystal counts its speed differently.
    if (port === 'chip' || name === 'ESP8266' || name === 'ESP32-C2') return;
    const usual = this.line.speed;
    await this.ask(OP.speed, [...le32(FAST), ...le32(0)]);
    await this.line.setSpeed(FAST);
    await this.line.rest(50);
    this.line.drop();
    try {
      await this.ask(OP.readReg, le32(0x40001000), { ms: 500 });
    } catch (e) {
      if (!(e instanceof BoardTrouble) || e.kind !== 'silent') throw e;
      // The chip talks fast now and nobody understands it. It has to start again at the old speed.
      await this.line.setSpeed(usual);
      await this.connect(port);
      this.attached = false;
      await this.look();
    }
  }

  /** Writes one piece and compares its sum. `packed`: the chip unpacks it, which saves time. */
  async write(at: number, data: Uint8Array, step: (done: number) => void): Promise<boolean> {
    const { name } = this.facts.chip;
    const packed = name === 'ESP8266' ? undefined : await pack(data);
    const small = packed && packed.length < data.length * 0.95;
    const send = small ? packed : padded(data, BLOCK);
    const blocks = Math.ceil(send.length / BLOCK);
    // The ROM rounds up to whole blocks when it unpacks.
    const wipe = small ? Math.ceil(data.length / BLOCK) * BLOCK : name === 'ESP8266' ? oldWipe(at, data.length) : data.length;
    await this.ask(small ? OP.packBegin : OP.begin, [...[wipe, blocks, BLOCK, at].flatMap(le32), ...(this.facts.chip.fifth ? le32(0) : [])], { ms: Math.max(3000, (wipe / 1e6) * 30_000) });
    const patience = small ? Math.max(10_000, (Math.min(data.length, BLOCK * UNPACKS) / 2 ** 20) * SLOWEST) : 10_000;
    for (let n = 0; n < blocks; n++) {
      this.line.guard();
      const part = send.subarray(n * BLOCK, (n + 1) * BLOCK);
      const sum = part.reduce((s, b) => s ^ b, 0xef);
      const body = join([le32(part.length), le32(n), le32(0), le32(0), part]);
      for (let tries = 1; ; tries++)
        try {
          await this.ask(small ? OP.packData : OP.data, body, { sum, ms: patience });
          break;
        } catch (e) {
          // A wrong sum: the block did not come through whole. It can be sent again.
          if (!(e instanceof Refused) || e.code !== 7 || tries === 3) throw e;
        }
      step(Math.min(data.length, Math.round(((n + 1) / blocks) * data.length)));
    }
    if (name === 'ESP8266') return false;
    const said = wordsOf((await this.ask(OP.md5, [at, data.length, 0, 0].flatMap(le32), { length: 32, ms: Math.max(3000, (data.length / 1e6) * 8000) })).data).toLowerCase();
    if (said !== md5(data)) throw new BoardTrouble('differs', t(`0x${hex(at)} adresinden sonra karta yazılan, dosyadakiyle aynı değil.`, `What was written from 0x${hex(at)} on is not the same as in the file.`), t('Yeniden dene. Yine olursa kısa ve sağlam bir kablo kullan.', 'Try again. If it happens once more, use a short cable that is in good shape.'));
    return true;
  }

  /** Reads the flash, 64 bytes at a time: the ROM knows no faster way. */
  async read(at: number, length: number, step?: (done: number) => void): Promise<Uint8Array> {
    const { chip } = this.facts;
    if (chip.name === 'ESP8266') throw new BoardTrouble('unable', t('ESP8266 çipi, içindekini bu yoldan geri okutmuyor. Yedek alınamaz.', 'An ESP8266 does not let anybody read its memory this way. There can be no backup.'));
    const out = new Uint8Array(length);
    for (let k = 0; k < length; k += 64) {
      this.line.guard();
      const size = Math.min(64, length - k);
      out.set((await this.ask(OP.readSlow, [...le32(at + k), ...le32(size)], { length: 64 })).data.subarray(0, size), k);
      step?.(k + size);
    }
    return out;
  }

  /** Starts the program of the board. */
  async start(port: EspPort): Promise<void> {
    await this.ask(OP.end, le32(0), { ms: 300 }).catch(() => undefined);
    await this.line.signals({ dtr: false, rts: true });
    await this.line.rest(port === 'chip' ? 200 : 100);
    await this.line.signals({ rts: false });
    await this.line.rest(port === 'chip' ? 200 : 0);
  }
}

/** The ROM of an ESP8266 wipes the sectors up to the end of the first block twice over, and so more than one asks for. This asks for less, and it comes out right. */
export function oldWipe(at: number, size: number): number {
  const sectors = Math.ceil(size / SECTOR);
  const head = Math.min(sectors, 16 - ((at / SECTOR) % 16));
  return (sectors < 2 * head ? Math.ceil(sectors / 2) : sectors - head) * SECTOR;
}

/** Makes bytes shorter with what the browser has. Undefined where it has nothing. */
async function pack(data: Uint8Array): Promise<Uint8Array | undefined> {
  if (typeof CompressionStream === 'undefined') return undefined;
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const plain = (e: unknown): unknown =>
  e instanceof Refused ? new BoardTrouble('refused', t('Kart bu adımı kabul etmedi.', 'The board refused this step.'), t('Kabloyu çıkarıp yeniden tak, sonra baştan dene.', 'Unplug the cable, plug it in again and start over.'), e.message) : e;

/** Does something with an open chip and turns what it refuses into words for people. */
async function told<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    throw plain(e);
  }
}

export interface EspOptions extends LineOptions {
  port?: EspPort;
  progress?: Progress | undefined;
}

/** Opens the line, wakes the loader and asks who is there. */
export async function openEsp(cable: Cable, { port = 'unknown', ...options }: EspOptions = {}): Promise<Esp> {
  const line = new Line(cable, options);
  await line.open(115200);
  try {
    return await told(async () => {
      const esp = new Esp(line);
      await esp.connect(port);
      await esp.look();
      return esp;
    });
  } catch (e) {
    await line.close();
    throw e;
  }
}

export async function closeEsp(esp: Esp, port: EspPort = 'unknown'): Promise<void> {
  esp.line.tidy();
  await esp.start(port).catch(() => undefined);
  await esp.line.close();
}

/** Newer ones need a switch for the power of their flash that this part does not know. */
const tooNew = ({ chip, revision }: EspFacts): boolean => chip.name === 'ESP32-P4' && Number(revision) >= 3.1;

/** Talks as fast as this board can. Worth it before many bytes go back or forth. */
export const hurryEsp = (esp: Esp, port: EspPort = 'unknown'): Promise<void> => told(() => esp.hurry(port));

/** The parts of the flash as the board has them now. */
export const partsOn = (esp: Esp): Promise<Part[]> => told(async () => readParts(await esp.read(0x8000, 0xc00)));

async function startPart(esp: Esp, parts: readonly Part[]): Promise<Part | undefined> {
  const turns = parts.find((p) => p.type === 1 && p.subtype === 0);
  if (!turns) return startsFrom(parts, undefined);
  const both = new Uint8Array(0x2000).fill(0xff);
  for (const at of [0, 0x1000]) both.set(await esp.read(turns.at + at, 32), at);
  return startsFrom(parts, both);
}

/** What the program on the board says about itself. Undefined: it says nothing, or there is none. */
export const aboutOn = (esp: Esp): Promise<EspAbout | undefined> =>
  told(async () => {
    const at = (await startPart(esp, readParts(await esp.read(0x8000, 0xc00))))?.at;
    if (at === undefined) return undefined;
    const head = await esp.read(at, 0x120);
    return readHead(head) ? readAbout(head) : undefined;
  });

/** A program without the rest goes where the board starts from. */
export const placed = (esp: Esp, plan: EspPlan): Promise<EspPlan> =>
  told(async () => {
    if (!plan.alone) return plan;
    const parts = readParts(await esp.read(0x8000, 0xc00));
    const part = await startPart(esp, parts);
    const only = plan.pieces[0]!;
    if (!part) throw new BoardTrouble('file', t('Bu dosyada yalnızca program var. Kartta ise programın yerini söyleyen tablo yok.', 'This file holds only the program. The board has no table that says where it belongs.'), t('Adı ".merged.bin" ile biten dosyayı seç: her şey onun içindedir.', 'Choose the file whose name ends in ".merged.bin": it holds everything.'));
    if (only.data.length > part.size) throw new BoardTrouble('room', t('Program, kartta ona ayrılan yere sığmıyor.', 'The program does not fit into its place on the board.'), t('Adı ".merged.bin" ile biten dosyayı seç.', 'Choose the file whose name ends in ".merged.bin".'));
    return { alone: false, pieces: [{ ...only, at: part.at }] };
  });

/** From the first to the last byte that a plan writes, in whole sectors. */
export function span({ pieces }: EspPlan): { at: number; size: number } {
  const at = Math.min(...pieces.map((p) => p.at));
  return { at, size: Math.ceil((Math.max(...pieces.map((p) => p.at + p.data.length)) - at) / SECTOR) * SECTOR };
}

/** Reads a stretch of the flash as a backup. */
export const readEsp = (esp: Esp, at: number, size: number, progress?: Progress): Promise<Uint8Array> =>
  told(async () => {
    if (at + size > REACH) throw new BoardTrouble('unable', t('Yalnızca ilk 16 MB okunabilir.', 'Only the first 16 MB can be read.'));
    return esp.read(at, size, (done) => progress?.({ doing: 'read', done, all: size }));
  });

/** Writes all pieces. Says whether the chip could prove that they arrived. */
export async function writeEsp(esp: Esp, plan: EspPlan, progress?: Progress): Promise<{ checked: boolean }> {
  if (tooNew(esp.facts)) throw new BoardTrouble('unable', t(`Bu ESP32-P4 yeni bir sürüm (${esp.facts.revision}). Coff.dev ona henüz yazamıyor.`, `This ESP32-P4 is a new version (${esp.facts.revision}). Coff.dev cannot write to it yet.`), t('Bu kart için Arduino IDE kullan.', 'Use the Arduino IDE for this board.'));
  const all = plan.pieces.reduce((n, p) => n + p.data.length, 0);
  if (plan.pieces.some((p) => p.at + p.data.length > REACH)) throw new BoardTrouble('unable', t('Yalnızca ilk 16 MB\'a yazılabilir.', 'Only the first 16 MB can be written.'));
  let [before, checked, wrote] = [0, true, false];
  try {
    return await told(async () => {
      for (const { at, data } of plan.pieces) {
        progress?.({ doing: 'erase', done: before, all });
        wrote = true;
        const ok = await esp.write(at, data, (done) => progress?.({ doing: 'write', done: before + done, all }));
        checked &&= ok;
        before += data.length;
      }
      return { checked };
    });
  } catch (e) {
    if (wrote && e instanceof BoardTrouble) e.half = true;
    throw e;
  }
}

