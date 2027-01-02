import type { Heard, Language, Meaning } from './more-remote.ts';

/** The languages of remote controls that are not NEC and its relatives: Philips, JVC, LG, Denon, Sharp and the many that write like Panasonic. */

/** The library counts in steps of this many microseconds. */
export const TICK = 50;
/** A quarter more or less is still the same length. */
export const near = (micros: number | undefined, wanted: number): boolean => micros !== undefined && Math.abs(micros - wanted) <= wanted / 4 + TICK / 2;
/** Bits as a number, the first one in the lowest place. Works for more than 32 of them. */
export const numberOf = (bits: readonly boolean[]): number => bits.reduceRight((sum, bit) => sum * 2 + Number(bit), 0);
/** The same with the first one in the highest place. */
const highFirst = (bits: readonly boolean[]): number => bits.reduce((sum, bit) => sum * 2 + Number(bit), 0);
/** One bit after the other: how long the light is on and off for a 0 and for a 1. */
export const bitsOf = (code: number, count: number, high: boolean, zero: readonly [on: number, off: number], one: readonly [on: number, off: number]): number[] =>
  Array.from({ length: count }, (_, i) => (Math.floor(code / 2 ** (high ? count - 1 - i : i)) % 2 ? one : zero)).flat();
export const steps = (step: number, ...list: number[]): number[] => list.map((n) => n * step);

/** What a sender has to do: the first message, the ones after it, the time from one start to the next, and the carrier. */
export interface Plan {
  first: readonly number[];
  again: readonly number[];
  period: number;
  kilohertz: number;
  /** Microseconds of dark between two messages, for languages that count from the end of one and not from its start. */
  pause?: number;
}
export const plan = (first: readonly number[], again = first, period = 110_000, kilohertz = 38): Plan => ({ first, again, period, kilohertz });

/** Marks in what was understood, by their numbers in the library. */
const [REPEATED, AUTOMATIC, PARITY, TOGGLE, EXTRA, MSB] = [1, 2, 4, 8, 16, 128];
const [PHILIPS, PHILIPS_6, JVC, LG, KASEIKYO, DENON] = [889, 444, 526, 526, 432, 260];
/** What the remote controls of Apple say in place of an address. */
export const APPLE = 0x87ee;

/** Who made the remote control. The first 16 bits say it. */
const MAKERS: Partial<Record<Language, number>> = { PANASONIC: 0x2002, KASEIKYO_DENON: 0x3254, KASEIKYO_MITSUBISHI: 0xcb23, KASEIKYO_SHARP: 0x5aaa, KASEIKYO_JVC: 0x0103 };
/** Four bits that show whether the number of the maker came over well. */
const check = (maker: number): number => {
  const both = (maker ^ (maker >> 8)) & 255;
  return (both ^ (both >> 4)) & 15;
};
/** Four bits that show the same for the command of an LG remote control. */
const sum = (command: number): number => ((command & 15) + ((command >> 4) & 15) + ((command >> 8) & 15) + ((command >> 12) & 15)) & 15;

const pauses = (times: readonly number[], unit: number, zero: number, one: number): boolean[] | undefined => {
  const [marks, gaps] = [times.filter((_, i) => i % 2 === 0), times.filter((_, i) => i % 2 === 1)];
  return marks.every((t) => near(t, unit)) && gaps.every((t) => near(t, zero) || near(t, one)) ? gaps.map((t) => t > (zero + one) / 2) : undefined;
};

/** Light and dark in equal steps, for languages that write a bit as a change from one to the other. Undefined: the lengths fit no step. */
function halves(times: readonly number[], unit: number, most: number): boolean[] | undefined {
  const counts = times.map((t) => Math.round(t / unit));
  if (!counts.every((n, i) => n >= 1 && n <= most && near(times[i], n * unit))) return undefined;
  return counts.flatMap((n, i) => Array<boolean>(n).fill(i % 2 === 0));
}

/** RC5: first dark and then light is a 1. The dark half of the first bit goes under in the pause before it. */
function rc5(times: readonly number[]): Meaning | undefined {
  const light = halves(times, PHILIPS, 2);
  if (!light) return undefined;
  const all = [false, ...light];
  if (all.length % 2) all.push(false);
  const bits = Array.from({ length: all.length / 2 }, (_, i) => [all[2 * i]!, all[2 * i + 1]!] as const);
  if (bits.length !== 14 || bits.some(([a, b]) => a === b) || !bits[0]![1]) return undefined;
  const words = bits.slice(1).map(([, b]) => b);
  // The bit after the start was a second start once. Dark there means a command above 63.
  return { language: 'RC5', address: highFirst(words.slice(2, 7)), command: highFirst(words.slice(7)) + (words[0] ? 0 : 64), code: highFirst(words), bits: 13, flags: MSB | (words[1] ? TOGGLE : 0) };
}

/** RC6: first light and then dark is a 1. The bit that changes with each press of a button is twice as long. */
function rc6(times: readonly number[]): Meaning | undefined {
  if (!near(times[0], 6 * PHILIPS_6) || !near(times[1], 2 * PHILIPS_6)) return undefined;
  const light = halves(times.slice(2), PHILIPS_6, 3);
  if (!light) return undefined;
  if (light.length % 2) light.push(false);
  // Start, three bits for the kind, the long one, 8 for the address and 8 for the command.
  if (light.length !== 2 * (1 + 3 + 2 + 16)) return undefined;
  const at = (i: number, width = 1): boolean | undefined => (light[i] === light[i + 2 * width - 1] ? undefined : light[i]!);
  const words = [at(2), at(4), at(6), at(8, 2), ...Array.from({ length: 16 }, (_, i) => at(12 + 2 * i))];
  if (at(0) !== true || light[8] !== light[9] || light[10] !== light[11] || words.includes(undefined)) return undefined;
  const all = words as boolean[];
  return { language: 'RC6', address: highFirst(all.slice(4, 12)), command: highFirst(all.slice(12)), code: highFirst(all), bits: 20, flags: MSB | (all[3] ? TOGGLE : 0) };
}

/** How long the dark before a message may be when it still belongs to the same press of a button, in microseconds. */
const SOON = { RC5: 113_000, RC6: 133_000, KASEIKYO: 92_000, DENON: 56_000, JVC: 29_500, LG: 137_500 };

/** What these times say in one of the languages of this file. Undefined: nothing. */
export function readMore(times: readonly number[], before: Heard | undefined, gap: number): Meaning | undefined {
  const [on, off] = times;
  const soon = (kind: keyof typeof SOON): number => (gap < SOON[kind] ? REPEATED : 0);
  const count = (times.length - 1) / 2;
  const long = near(on, 16 * JVC) && near(off, 8 * JVC);
  if (times.length === 3 && before?.language === 'LG' && near(on, 16 * LG) && near(off, 4 * LG)) return { ...again(before), flags: REPEATED | MSB };
  if (count === 17 && long) {
    const bits = pauses(times.slice(2), JVC, JVC, 3 * JVC);
    if (bits) return { language: 'JVC', address: numberOf(bits.slice(0, 8)), command: numberOf(bits.slice(8)), code: numberOf(bits), bits: 16 };
  }
  // While a button is held, JVC leaves the long light at the start away.
  if (count === 16 && before?.language === 'JVC' && soon('JVC') && pauses(times, JVC, JVC, 3 * JVC)) return { ...again(before), flags: REPEATED };
  if (count === 29 && long) {
    const bits = pauses(times.slice(2), LG, 550, 1578);
    if (bits) {
      const command = highFirst(bits.slice(8, 24));
      return { language: 'LG', address: highFirst(bits.slice(0, 8)), command, code: highFirst(bits), bits: 28, flags: MSB | (sum(command) === highFirst(bits.slice(24)) ? 0 : PARITY) };
    }
  }
  if (count === 49 && near(on, 8 * KASEIKYO) && near(off, 4 * KASEIKYO)) {
    const bits = pauses(times.slice(2), KASEIKYO, KASEIKYO, 3 * KASEIKYO);
    if (bits) {
      const [maker, ...rest] = [0, 16, 24, 32, 40].map((from, i) => numberOf(bits.slice(from, i ? from + 8 : 16))) as [number, number, number, number, number];
      const [a, b, command, parity] = rest;
      const known = (Object.keys(MAKERS) as Language[]).find((l) => MAKERS[l] === maker);
      const wrong = (a & 15) !== check(maker) || parity !== (a ^ b ^ command);
      // 48 bits do not fit into the number of a small board: it keeps those after the maker.
      return { language: known ?? 'KASEIKYO', address: (a >> 4) + b * 16, command, code: numberOf(bits.slice(16)), bits: 48, extra: known ? 0 : maker, flags: soon('KASEIKYO') | (wrong ? PARITY : 0) | (known ? 0 : EXTRA) };
    }
  }
  if (count === 15) {
    const bits = pauses(times, DENON, 3 * DENON, 7 * DENON);
    if (bits) return denon(bits, before, gap);
  }
  const philips = rc5(times) ?? rc6(times);
  return philips && { ...philips, flags: philips.flags! | soon(philips.language as 'RC5' | 'RC6') };
}
const again = ({ language, address, command }: Heard): Meaning => ({ language, address, command, code: 0, bits: 0 });

/** Denon and Sharp send each message three times, the one in the middle with its command turned round. */
function denon(bits: readonly boolean[], before: Heard | undefined, gap: number): Meaning {
  const [address, command, frame, code] = [numberOf(bits.slice(0, 5)), numberOf(bits.slice(5, 13)), numberOf(bits.slice(13)), numberOf(bits)];
  const turn = before?.turn !== undefined && gap < SOON.DENON ? before.turn + 1 : 0;
  const language = (kind: number): Language => (kind ? 'SHARP' : 'DENON');
  if (turn % 2 === 0) return { language: language(frame), address, command, code, bits: 15, turn, flags: turn ? AUTOMATIC : 0 };
  const wrong = before!.command !== (command ^ 255);
  return { language: language(frame ^ 3), address, command: before!.command, code, bits: 15, turn, flags: (turn > 1 ? REPEATED : AUTOMATIC) | (wrong ? PARITY : 0) };
}

/** Lengths for a row of steps of light and dark. It starts with light. */
function lengths(light: readonly boolean[], unit: number): number[] {
  const list: number[] = [];
  light.forEach((lit, i) => (i && light[i - 1] === lit ? (list[list.length - 1]! += unit) : list.push(unit)));
  // What is dark at the end belongs to the pause.
  return light.at(-1) ? list : list.slice(0, -1);
}
const wordsOf = (code: number, count: number): boolean[] => Array.from({ length: count }, (_, i) => Math.floor(code / 2 ** (count - 1 - i)) % 2 === 1);

/** RC5 as it stands in one number, without the start bit. */
export const rc5Raw = (code: number, count = 13): Plan => {
  const light = [true, ...wordsOf(code, count)].flatMap((bit) => [!bit, bit]).slice(1);
  return plan(lengths(light, PHILIPS), undefined, 128 * PHILIPS, 36);
};
/** RC6 as it stands in one number, without the start bit. */
export const rc6Raw = (code: number, count = 20): Plan => {
  const light = [true, ...wordsOf(code, count)].flatMap((bit, i) => (i === 4 ? [bit, bit, !bit, !bit] : [bit, !bit]));
  return { ...plan([...steps(PHILIPS_6, 6, 2), ...lengths(light, PHILIPS_6)], undefined, 0, 36), pause: 107_000 };
};
/** LG as it stands in one number. */
export const lgRaw = (code: number, count = 28): Plan => plan([...steps(LG, 16, 8), ...bitsOf(code, count, true, [LG, 550], [LG, 1578]), LG], steps(LG, 16, 4, 1));

const kaseikyo = (maker: number, address: number, command: number): Plan => {
  const [a, b] = [((address & 15) << 4) | check(maker), (address >> 4) & 255];
  const rest = a + b * 256 + (command & 255) * 65536 + ((a ^ b ^ command) & 255) * 2 ** 24;
  const bits = (code: number, count: number): number[] => bitsOf(code, count, false, [1, 1], [1, 3]);
  return plan(steps(KASEIKYO, 8, 4, ...bits(maker, 16), ...bits(rest, 32), 1), undefined, 130_000, 37);
};
/** `kind`: two bits that tell Sharp from Denon. */
const pair = (address: number, command: number, kind: number): Plan => {
  const code = (address & 31) | ((command & 255) << 5) | (kind << 13);
  const message = (n: number): number[] => [...bitsOf(n, 15, false, [DENON, 3 * DENON], [DENON, 7 * DENON]), DENON];
  const [plain, turned, pause] = [message(code), message(code ^ 0x7fe0), 45_000];
  return { ...plan([...plain, pause, ...turned, pause, ...plain], [...turned, pause, ...plain], 0), pause };
};

/** How a language is sent. `toggle` changes with each press of a button, `extra`: the maker, for remote controls that the library has no name for. */
export const MORE: Partial<Record<Language, (address: number, command: number, toggle: boolean, extra: number) => Plan>> = {
  RC5: (address, command, toggle) => rc5Raw((command < 64 ? 4096 : 0) + (toggle ? 2048 : 0) + (address & 31) * 64 + (command & 63)),
  RC6: (address, command, toggle) => rc6Raw((toggle ? 65536 : 0) + (address & 255) * 256 + (command & 255)),
  JVC: (address, command) => {
    const bits = [...bitsOf((address & 255) + (command & 255) * 256, 16, false, [JVC, JVC], [JVC, 3 * JVC]), JVC];
    return { ...plan([...steps(JVC, 16, 8), ...bits], bits, 0), pause: 45 * JVC };
  },
  LG: (address, command) => lgRaw((address & 255) * 2 ** 20 + (command & 65535) * 16 + sum(command)),
  DENON: (address, command) => pair(address, command, 0),
  SHARP: (address, command) => pair(address, command, 1),
  KASEIKYO: (address, command, _toggle, extra) => kaseikyo(extra, address, command),
  ...Object.fromEntries((Object.entries(MAKERS) as [Language, number][]).map(([name, maker]) => [name, (address: number, command: number) => kaseikyo(maker, address, command)])),
};
/** Languages in which the same button pressed twice looks different from a button that is held. */
export const TOGGLES: readonly Language[] = ['RC5', 'RC6'];
