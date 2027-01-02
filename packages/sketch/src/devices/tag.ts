import type { Text } from '@coff/catalog';

/** Checksum of ISO 14443-3 type A, the low byte first. */
export function crcA(bytes: ArrayLike<number>, from = 0x6363): [low: number, high: number] {
  let crc = from;
  for (const byte of Array.from(bytes)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0x8408 : crc >> 1;
  }
  return [crc & 255, crc >> 8];
}

/** What a card sends back, and how many bits of the last byte count (0: all of them). */
export interface Answer {
  bytes: number[];
  bits: number;
}
const whole = (bytes: number[]): Answer => ({ bytes, bits: 0 });
const signed = (bytes: number[]): Answer => whole([...bytes, ...crcA(bytes)]);
/** Four bits: 0xA says yes, 0x4 says "this is not allowed now". */
const YES: Answer = { bytes: [0x0a], bits: 4 };
const NO: Answer = { bytes: [0x04], bits: 4 };

/** Numbers of the cards and key rings that a person can lay on a reader, in the order of their buttons in the catalogue. The last one has a long number. */
export const TAGS: readonly (readonly number[])[] = [
  [0xde, 0xad, 0xbe, 0xef],
  [0x3a, 0x7f, 0x21, 0xc4],
  [0xb1, 0x06, 0x5e, 0x92],
  [0x04, 0x5b, 0x62, 0xf2, 0xa1, 0x3c, 0x80],
];

const check = (bytes: readonly number[]): number => bytes.reduce((sum, b) => sum ^ b, 0);
const KEY = [255, 255, 255, 255, 255, 255];
/** As the cards come from the factory: both keys may do everything with the data, and the second key can be read. */
const RIGHTS = [0xff, 0x07, 0x80, 0x69];

/** Which key may read, write, count up, and count down or move a value, by the three bits of a block: 1 the first, 2 the second, 3 both (table 8 of the MF1S50YYX). */
const DATA = [[3, 3, 3, 3], [3, 0, 0, 3], [3, 0, 0, 0], [2, 2, 0, 0], [3, 2, 0, 0], [2, 0, 0, 0], [3, 2, 2, 3], [0, 0, 0, 0]] as const;
/** The same for the block with the keys: write the first key, read and write the bits, read and write the second key (table 7). */
const LOCK = [[1, 1, 0, 1, 1], [1, 1, 1, 1, 1], [0, 1, 0, 1, 0], [2, 3, 2, 0, 2], [2, 3, 0, 0, 2], [0, 3, 2, 0, 0], [0, 3, 0, 0, 0], [0, 3, 0, 0, 0]] as const;
/** The second key can be read, so that it is no secret. The chip of NXP then does nothing for who comes with it. */
const OPEN = new Set([0, 1, 2]);

/** A MIFARE Classic card with 1 KB: 16 sectors of 4 blocks of 16 bytes. The last block of a sector holds its keys. */
export class Card {
  readonly id: readonly number[];
  /** Every byte of it. They stay when it is taken away. */
  readonly cells = new Uint8Array(1024);
  /** Something about the last order that the person should know. */
  advice: Text | undefined;
  private state: 'idle' | 'ready' | 'half' | 'active' | 'halted' = 'idle';
  private sector = -1;
  /** The key that opened the sector: 1 or 2. */
  private key: 1 | 2 = 1;
  /** An order of which the second half is still to come. */
  private half: { does: 'write' | 'up' | 'down' | 'move'; block: number } | undefined;
  /** A number on its way from one block to another, with its last four bytes. */
  private moved: { value: number; place: readonly number[] } | undefined;

  constructor(id: readonly number[]) {
    this.id = id;
    this.cells.set(id.length === 4 ? [...id, check(id), 0x08, 0x04, 0x00] : [...id, 0x08, 0x44, 0x00]);
    for (let sector = 0; sector < 16; sector++) this.cells.set([...KEY, ...RIGHTS, ...KEY], sector * 64 + 48);
  }

  /** The field of the reader is gone, and the card with it. */
  sleep(): void {
    Object.assign(this, { state: 'idle', sector: -1, half: undefined, moved: undefined });
  }

  /** Something it did not expect sends it back to the start, without an answer. */
  private lost(): undefined {
    this.sleep();
    return undefined;
  }

  /** Who asked for something that is not allowed has to begin again with its number. */
  private no(): Answer {
    this.sleep();
    return NO;
  }

  private block = (n: number): Uint8Array => this.cells.subarray(n * 16, n * 16 + 16);

  /** The three bits of a block, or undefined when they do not fit their copies. Such a sector is lost for ever. */
  private bits(block: number): number | undefined {
    const [six, seven, eight] = this.block(block | 3).subarray(6, 9) as unknown as [number, number, number];
    const [one, two, three] = [seven >> 4, eight & 15, eight >> 4];
    if ((six & 15) !== (one ^ 15) || six >> 4 !== (two ^ 15) || (seven & 15) !== (three ^ 15)) return undefined;
    const at = block & 3;
    return (((one >> at) & 1) << 2) | (((two >> at) & 1) << 1) | ((three >> at) & 1);
  }

  private may(block: number, job: 0 | 1 | 2 | 3): boolean {
    const bits = this.bits(block);
    return bits !== undefined && (DATA[bits]![job] & this.key) !== 0;
  }

  /** The number in a block that is written as one: three times, the second time upside down, then a place four times. */
  private value(block: number): number | undefined {
    const b = this.block(block);
    const fits = [0, 1, 2, 3].every((i) => b[i] === b[8 + i] && b[i] === (b[4 + i]! ^ 255)) && b[12] === b[14] && b[13] === b[15] && b[12] === (b[13]! ^ 255);
    return fits ? b[0]! | (b[1]! << 8) | (b[2]! << 16) | (b[3]! << 24) : undefined;
  }

  /** `short`: only seven bits were sent. */
  hear(bytes: readonly number[], short: boolean): Answer | undefined {
    const [first, second] = bytes;
    if (short) {
      const calls = first === 0x52 || (first === 0x26 && this.state !== 'halted');
      if (!calls || this.state === 'ready' || this.state === 'active') return this.state === 'halted' ? undefined : this.lost();
      this.state = 'ready';
      return whole([this.id.length === 4 ? 0x04 : 0x44, 0x00]);
    }
    if (this.state === 'ready' || this.state === 'half') {
      // A long number comes in two parts. Before the first one stands 0x88, and 0x04 as the answer says that more follows.
      const [step, part] = this.state === 'half' ? [0x95, this.id.slice(3)] : [0x93, this.id.length === 4 ? this.id : [0x88, ...this.id.slice(0, 3)]];
      if (first !== step) return this.lost();
      const whose = [...part, check(part)];
      if (second === 0x20) return whole(whose);
      if (second !== 0x70 || !whose.every((b, i) => bytes[2 + i] === b)) return this.lost();
      const more = this.state === 'ready' && this.id.length > 4;
      this.state = more ? 'half' : 'active';
      return signed([more ? 0x04 : 0x08]);
    }
    if (this.state !== 'active') return this.state === 'halted' ? undefined : this.lost();
    const body = bytes.slice(0, -2);
    if (crcA(body).some((b, i) => bytes[body.length + i] !== b)) return this.lost();
    if (this.half) return this.finish(this.half, body);
    if (first === 0x50) {
      this.sleep();
      this.state = 'halted';
      return undefined;
    }
    return this.order(first!, second ?? 0);
  }

  private order(what: number, block: number): Answer | undefined {
    if (![0x30, 0xa0, 0xb0, 0xc0, 0xc1, 0xc2].includes(what)) return this.lost();
    if (block > 63 || Math.floor(block / 4) !== this.sector) return this.no();
    const lock = block % 4 === 3;
    if (what === 0x30) {
      const data = [...this.block(block)];
      if (!lock) return this.may(block, 0) ? signed(data) : this.no();
      const bits = this.bits(block);
      if (bits === undefined) return this.no();
      // The first key never leaves the card, the second one only where the bits allow it.
      data.fill(0, 0, 6);
      if (!(LOCK[bits]![1] & this.key)) data.fill(0, 6, 10);
      if (!(LOCK[bits]![3] & this.key)) data.fill(0, 10);
      return signed(data);
    }
    // The first block comes from the factory and stays as it is.
    if (block === 0) return this.no();
    if (what === 0xa0) {
      if (lock ? !this.changes(block) : !this.may(block, 1)) return this.no();
      this.half = { does: 'write', block };
      return YES;
    }
    if (lock) return this.no();
    if (what === 0xb0) {
      if (!this.moved || !this.may(block, 3)) return this.no();
      const { value, place } = this.moved;
      const four = [value, value >> 8, value >> 16, value >> 24].map((b) => b & 255);
      this.block(block).set([...four, ...four.map((b) => b ^ 255), ...four, ...place]);
      return YES;
    }
    if (!this.may(block, what === 0xc1 ? 2 : 3) || this.value(block) === undefined) return this.no();
    this.half = { does: what === 0xc1 ? 'up' : what === 0xc0 ? 'down' : 'move', block };
    return YES;
  }

  /** What the open key may change in the block of the keys: the first one, the bits, the second one. Undefined: nothing. */
  private changes(block: number): readonly boolean[] | undefined {
    const bits = this.bits(block);
    if (bits === undefined) return undefined;
    const all = [LOCK[bits]![0], LOCK[bits]![2], LOCK[bits]![4]].map((who) => (who & this.key) !== 0);
    return all.some(Boolean) ? all : undefined;
  }

  /** The second half of an order. Counting gives no answer, the card only keeps the result until it is told to store it. */
  private finish({ does, block }: NonNullable<Card['half']>, body: readonly number[]): Answer | undefined {
    this.half = undefined;
    if (does !== 'write') {
      if (body.length !== 4) return this.lost();
      const by = body[0]! | (body[1]! << 8) | (body[2]! << 16) | (body[3]! << 24);
      const value = this.value(block)!;
      this.moved = { value: (does === 'up' ? value + by : does === 'down' ? value - by : value) | 0, place: [...this.block(block).subarray(12)] };
      return undefined;
    }
    if (body.length !== 16) return this.lost();
    const cells = this.block(block);
    if (block % 4 !== 3) cells.set(body);
    else {
      const [one, bits, two] = this.changes(block)!;
      if (one) cells.set(body.slice(0, 6));
      if (bits) cells.set(body.slice(6, 10), 6);
      if (two) cells.set(body.slice(10), 10);
      const sector = this.sector;
      if (this.bits(block) === undefined)
        this.advice = {
          tr: `Kartın ${sector}. sektörü artık açılmaz. ${block}. bloğa yazılan 6, 7 ve 8 numaralı baytlar birbirini tutmuyor. Gerçek kartta bunun geri dönüşü yoktur. Son bloklara (3, 7, 11, …) veri yazma.`,
          en: `Sector ${sector} of the card cannot be opened any more. The bytes 6, 7 and 8 written to block ${block} do not fit together. On a real card there is no way back. Do not write data to the last blocks (3, 7, 11, …).`,
        };
    }
    return YES;
  }

  /** Opens a sector with one of its two keys. */
  open(second: boolean, block: number, key: readonly number[], id: readonly number[]): boolean {
    const lock = block < 64 ? this.block(block | 3) : undefined;
    const right = this.state === 'active' && lock !== undefined && key.every((b, i) => lock[(second ? 10 : 0) + i] === b) && id.every((b, i) => b === this.id.at(i - 4));
    this.sector = right ? Math.floor(block / 4) : -1;
    this.key = second ? 2 : 1;
    this.half = this.moved = undefined;
    if (!right) this.sleep();
    else if (second && OPEN.has(this.bits(block | 3)!))
      this.advice = {
        tr: 'Kart B anahtarıyla açıldı, ama fabrika ayarında B anahtarı gizli değildir. NXP\'nin kendi kartları o zaman hiçbir bloğu okutmaz. A anahtarını kullan: PICC_CMD_MF_AUTH_KEY_A',
        en: 'The card was opened with key B, but as it comes from the factory key B is no secret. Cards by NXP itself then let nobody read any block. Use key A: PICC_CMD_MF_AUTH_KEY_A',
      };
    return right;
  }
}
