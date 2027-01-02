/** Chips of Espressif. Numbers from the protocol paper of their loader, their technical manuals and their own open tools. */

/** Registers of the part that talks to the flash, as distances from `base`. */
interface Spi {
  base: number;
  usr: number;
  usr1: number;
  usr2: number;
  w0: number;
  /** How many bits go out and come in. The ESP8266 has both in `usr1`. */
  out?: number;
  in?: number;
}

/** The clocks that start a chip again when nobody looks after them. The loader of a chip with USB of its own does not stop them. */
interface Dogs {
  base: number;
  config: number;
  lock: number;
  superConfig: number;
  superLock: number;
  key: number;
  feed: number;
}

export interface EspChip {
  name: string;
  /** In the head of each program, except for the ESP8266. */
  id?: number;
  /** What the register 0x40001000 says. */
  magic: readonly number[];
  /** Where the first program of the flash lies. */
  boot: number;
  /** Where the two words with its address in a network lie. */
  mac: number;
  spi: Spi;
  /** The loader wants to be told that the program is not encrypted. */
  fifth?: boolean;
  dogs?: Dogs;
}

const OLD = { usr: 0x1c, usr1: 0x20, usr2: 0x24, w0: 0x80, out: 0x28, in: 0x2c };
const NEW = { usr: 0x18, usr1: 0x1c, usr2: 0x20, w0: 0x58, out: 0x24, in: 0x28 };
const dogs = (base: number, config: number, lock: number, superConfig: number, superLock: number, key: number, feed: number): Dogs => ({ base, config, lock, superConfig, superLock, key, feed });

export const ESP_CHIPS: readonly EspChip[] = [
  { name: 'ESP8266', magic: [0xfff0c101], boot: 0, mac: 0x3ff00050, spi: { base: 0x60000200, usr: 0x1c, usr1: 0x20, usr2: 0x24, w0: 0x40 } },
  { name: 'ESP32', id: 0, magic: [0x00f01d83], boot: 0x1000, mac: 0x3ff5a004, spi: { base: 0x3ff42000, ...OLD } },
  { name: 'ESP32-S2', id: 2, magic: [0x000007c6], boot: 0x1000, mac: 0x3f41a044, spi: { base: 0x3f402000, ...NEW }, fifth: true },
  { name: 'ESP32-S3', id: 9, magic: [0x9], boot: 0, mac: 0x60007044, spi: { base: 0x60002000, ...NEW }, fifth: true, dogs: dogs(0x60008000, 0x98, 0xb0, 0xb4, 0xb8, 0x8f1d312a, 31) },
  { name: 'ESP32-C3', id: 5, magic: [0x6921506f, 0x1b31506f, 0x4881606f, 0x4361606f], boot: 0, mac: 0x60008844, spi: { base: 0x60002000, ...NEW }, fifth: true, dogs: dogs(0x60008000, 0x90, 0xa8, 0xac, 0xb0, 0x8f1d312a, 31) },
  { name: 'ESP32-C2', id: 12, magic: [0x6f51306f, 0x7c41a06f, 0x0c21e06f], boot: 0, mac: 0x60008840, spi: { base: 0x60002000, ...NEW }, fifth: true },
  { name: 'ESP32-C6', id: 13, magic: [0x2ce0806f], boot: 0, mac: 0x600b0844, spi: { base: 0x60003000, ...NEW }, fifth: true, dogs: dogs(0x600b1c00, 0, 0x18, 0x1c, 0x20, 0x50d83aa1, 18) },
  { name: 'ESP32-H2', id: 16, magic: [0xd7b73e80], boot: 0, mac: 0x600b0844, spi: { base: 0x60003000, ...NEW }, fifth: true, dogs: dogs(0x600b1c00, 0, 0x1c, 0x20, 0x24, 0x50d83aa1, 18) },
  { name: 'ESP32-P4', id: 18, magic: [0x0addbad0], boot: 0x2000, mac: 0x5012d044, spi: { base: 0x5008d000, ...NEW }, fifth: true, dogs: dogs(0x50116000, 0, 0x18, 0x1c, 0x20, 0x50d83aa1, 18) },
];

/** Chips that this part knows only by their number. */
const OTHERS: Readonly<Record<number, string>> = { 20: 'ESP32-C61', 23: 'ESP32-C5', 25: 'ESP32-H21', 28: 'ESP32-H4', 32: 'ESP32-S31' };

export const chipName = (id: number): string | undefined => ESP_CHIPS.find((c) => c.id === id)?.name ?? OTHERS[id];

/** Version of a chip out of words of its fuses, as "1.3". `read` gives the word at an address. Undefined: nobody wrote down here how this chip says it. */
export async function revisionOf({ name, mac }: EspChip, read: (at: number) => Promise<number>): Promise<string | undefined> {
  const bits = (word: number, from: number, count: number) => (word >>> from) & ((1 << count) - 1);
  if (name === 'ESP32') {
    const [a, b, c] = [bits(await read(0x3ff5a00c), 15, 1), bits(await read(0x3ff5a014), 20, 1), bits(await read(0x3ff6607c), 31, 1)];
    return `${a ? (b ? (c ? 3 : 2) : 1) : 0}.${bits(await read(0x3ff5a014), 24, 2)}`;
  }
  // The words after the address in the network are numbered from it.
  const word = (n: number) => read(mac + n * 4);
  if (name === 'ESP32-S2') return `${bits(await word(3), 18, 2)}.${(bits(await word(3), 20, 1) << 3) | bits(await word(4), 4, 3)}`;
  if (name === 'ESP32-C3' || name === 'ESP32-S3') {
    const [third, fifth] = [await word(3), await word(5)];
    // The first S3 was made before this place was agreed on, and has other things in it.
    if (name === 'ESP32-S3' && bits(third, 18, 3) === 0 && bits(third, 24, 3) === 1 && bits(await word(10), 0, 2) === 1) return '0.0';
    return `${bits(fifth, 24, 2)}.${(bits(fifth, 23, 1) << 3) | bits(third, 18, 3)}`;
  }
  if (name === 'ESP32-C2') return `${bits(await word(1), 20, 2)}.${bits(await word(1), 16, 4)}`;
  if (name === 'ESP32-C6') return `${bits(await word(3), 22, 2)}.${bits(await word(3), 18, 4)}`;
  if (name === 'ESP32-H2') return `${bits(await word(3), 21, 2)}.${bits(await word(3), 18, 3)}`;
  if (name === 'ESP32-P4') return `${(bits(await word(2), 23, 1) << 2) | bits(await word(2), 4, 2)}.${bits(await word(2), 0, 4)}`;
  return undefined;
}
