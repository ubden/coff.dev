import { APPLE, bitsOf, MORE, near, numberOf, type Plan, plan, readMore, steps, TICK } from './remote-languages.ts';

/** What a message of a remote control says, and how it is written. Times are microseconds: light on, light off, light on and so on. */

/** Names of the languages that remote controls speak, by their numbers in the library. */
export const LANGUAGES = ['UNKNOWN', 'PULSE_WIDTH', 'PULSE_DISTANCE', 'APPLE', 'DENON', 'JVC', 'LG', 'NEC', 'NEC2', 'ONKYO', 'PANASONIC', 'KASEIKYO', 'KASEIKYO_DENON', 'KASEIKYO_SHARP', 'KASEIKYO_JVC', 'KASEIKYO_MITSUBISHI', 'RC5', 'RC6', 'RC6A', 'SAMSUNG', 'SAMSUNGLG', 'SAMSUNG48', 'SHARP', 'SONY', 'BANG_OLUFSEN', 'BOSEWAVE', 'LEGO_PF', 'MAGIQUEST', 'WHYNTER', 'MARANTZ', 'FAST', 'OPENLASIR', 'OTHER'] as const;
export type Language = (typeof LANGUAGES)[number];
/** Those that are not written in capital letters. */
const NAMES: Partial<Record<Language, string>> = { PULSE_WIDTH: 'PulseWidth', PULSE_DISTANCE: 'PulseDistance', APPLE: 'Apple', DENON: 'Denon', ONKYO: 'Onkyo', PANASONIC: 'Panasonic', KASEIKYO: 'Kaseikyo', KASEIKYO_DENON: 'Kaseikyo_Denon', KASEIKYO_SHARP: 'Kaseikyo_Sharp', KASEIKYO_JVC: 'Kaseikyo_JVC', KASEIKYO_MITSUBISHI: 'Kaseikyo_Mitsubishi', SAMSUNG: 'Samsung', SHARP: 'Sharp', SONY: 'Sony' };
export const nameOf = (language: Language): string => NAMES[language] ?? language;

export const [REPEATED, PARITY, OVERFLOW] = [1, 4, 64];

export interface Heard {
  language: Language;
  address: number;
  command: number;
  /** All bits as one number, the first one in the lowest place. For an unknown language a number that is the same each time for the same button. */
  code: number;
  bits: number;
  flags: number;
  /** Rounded to the 50 microseconds that the library counts in. */
  times: readonly number[];
  /** Microseconds between the message before and this one. */
  gap: number;
  /** The maker of the remote control, when the library has no name for its language. */
  extra?: number;
  /** Denon and Sharp: how many messages of the same press came before this one. */
  turn?: number;
}

/** More places than this its list does not have. */
const ROOM = 199;
/** A message that begins so soon after the one before belongs to the same press of a button, in microseconds. */
const SAME: Partial<Record<Language, number>> = { NEC: 137_500, APPLE: 137_500, ONKYO: 137_500, SAMSUNG: 137_500, SONY: 45_000 };

const [low, high] = [(n: number): number => n & 255, (n: number): number => (n >>> 8) & 255];
/** The second byte is the first one with every bit turned round. */
const mirrored = (n: number): boolean => low(n) === (high(n) ^ 255);

export type Meaning = Pick<Heard, 'language' | 'address' | 'command' | 'code' | 'bits' | 'extra' | 'turn'> & { flags?: number };

/** Two lengths of light or of dark tell the bits apart. Undefined: these are not just two. */
function twoKinds(list: readonly number[]): boolean[] | undefined {
  const [least, most] = [Math.min(...list), Math.max(...list)];
  if (most < 1.5 * least) return undefined;
  const middle = Math.sqrt(least * most);
  const [short, long] = [list.filter((t) => t < middle), list.filter((t) => t >= middle)];
  return Math.max(...short) > 1.6 * least || Math.min(...long) < most / 1.6 ? undefined : list.map((t) => t >= middle);
}

function meaning(times: readonly number[]): Meaning | undefined {
  const [on, off] = times;
  const marks = times.slice(2).filter((_, i) => i % 2 === 0);
  const gaps = times.slice(2).filter((_, i) => i % 2 === 1);
  const bits = gaps.length;
  // The pauses say what a bit is: short for 0 and three times as long for 1.
  const pauses = (unit: number): boolean[] | undefined => (marks.every((t) => near(t, unit)) && gaps.every((t) => near(t, unit) || near(t, 3 * unit)) ? gaps.map((t) => t > 2 * unit) : undefined);
  if (bits === 32 && (near(on, 9000) || near(on, 4480)) && near(off, 4500)) {
    const all = pauses(560);
    if (all) {
      const [code, address, order] = [numberOf(all), numberOf(all.slice(0, 16)), numberOf(all.slice(16))];
      const command = mirrored(order) ? low(order) : order;
      if (near(on, 4480)) return { language: 'SAMSUNG', address, command, code, bits };
      if (address === APPLE) return { language: 'APPLE', address: high(order), command: low(order), code, bits };
      if (!mirrored(order)) return { language: 'ONKYO', address, command, code, bits };
      return { language: 'NEC', address: mirrored(address) ? low(address) : address, command, code, bits };
    }
  }
  if (near(on, 2400) && near(off, 600) && [12, 15, 20].includes(marks.length) && gaps.every((t) => near(t, 600)) && marks.every((t) => near(t, 600) || near(t, 1200))) {
    const all = marks.map((t) => t > 900);
    return { language: 'SONY', address: numberOf(all.slice(7)), command: numberOf(all.slice(0, 7)), code: numberOf(all), bits: all.length };
  }
  if (bits < 8 || marks.length !== bits + 1) return undefined;
  const equal = (list: readonly number[]): boolean => Math.max(...list) < 1.5 * Math.min(...list);
  const [far, wide] = [equal(marks) ? twoKinds(gaps) : undefined, equal(gaps) ? twoKinds(marks) : undefined];
  if (far) return { language: 'PULSE_DISTANCE', address: 0, command: 0, code: numberOf(far) % 2 ** 32, bits };
  return wide && { language: 'PULSE_WIDTH', address: 0, command: 0, code: numberOf(wide) % 2 ** 32, bits: wide.length };
}

/** For a language nobody knows: whether each length is shorter than the one two before it, as long, or longer, all mixed into one number. */
function mixed(times: readonly number[]): number {
  let hash = 0x811c9dc5;
  for (let i = 2; i < times.length; i++) {
    const [old, now] = [times[i - 2]!, times[i]!];
    hash = Math.imul(hash, 0x01000193) ^ (now < old * 0.8 ? 0 : old < now * 0.8 ? 2 : 1);
  }
  return hash >>> 0;
}

/** What these times mean. `before`: the message before, which a short "the same again" takes its words from. */
export function understand(sent: readonly number[], before: Heard | undefined, gap: number): Heard {
  const times = sent.map((t) => Math.round(t / TICK) * TICK);
  const rest = { times, gap };
  if (times.length > ROOM) return { language: 'UNKNOWN', address: 0, command: 0, code: 0, bits: 0, flags: OVERFLOW, ...rest };
  if (times.length === 3 && near(times[0], 9000) && near(times[1], 2250) && before?.language !== 'LG') return { language: before?.language === 'ONKYO' || before?.language === 'APPLE' ? before.language : 'NEC', address: before?.address ?? 0, command: before?.command ?? 0, code: 0, bits: 0, flags: REPEATED, ...rest };
  const more = readMore(times, before, gap);
  if (more) return { ...more, flags: more.flags ?? 0, ...rest };
  const is = meaning(times);
  if (!is) return { language: 'UNKNOWN', address: 0, command: 0, code: mixed(times), bits: (times.length + 1) >> 1, flags: 0, ...rest };
  const again = gap < (SAME[is.language] ?? 0);
  // A remote control that sends everything once more while the button is held speaks another kind of NEC.
  return { ...is, language: again && is.language === 'NEC' ? 'NEC2' : is.language, flags: again ? REPEATED : 0, ...rest };
}

/** How each language writes its bits. */
export const nec = (code: number, highFirst = false, count = 32): number[] => steps(560, 16, 8, ...bitsOf(code, count, highFirst, [1, 1], [1, 3]), 1);
/** While a button is held, this language only says "the same again". */
export const NEC_AGAIN: readonly number[] = steps(560, 16, 4, 1);
export const samsung = (code: number): number[] => steps(560, 8, 8, ...bitsOf(code, 32, false, [1, 1], [1, 3]), 1);
/** The same from a number whose highest bit goes first. */
export const samsungHigh = (code: number, count: number): number[] => steps(560, 8, 8, ...bitsOf(code, count, true, [1, 1], [1, 3]), 1);
export const sony = (code: number, count: number, highFirst = false): number[] => steps(600, 4, 1, ...bitsOf(code, count, highFirst, [1, 1], [2, 1]));
/** A command goes out twice, the second time with all bits turned around. */
const safe = (command: number): number => (command & 255) + (~command & 255) * 256;

const WRITES: Partial<Record<Language, (address: number, command: number, bits: number) => Plan>> = {
  NEC: (address, command) => plan(nec((address > 255 ? address : safe(address)) + safe(command) * 65536), NEC_AGAIN),
  NEC2: (address, command) => plan(nec((address > 255 ? address : safe(address)) + safe(command) * 65536)),
  ONKYO: (address, command) => plan(nec(address + command * 65536), NEC_AGAIN),
  APPLE: (address, command) => plan(nec(APPLE + (command & 255) * 65536 + (address & 255) * 2 ** 24), NEC_AGAIN),
  SAMSUNG: (address, command) => plan(samsung((address > 255 ? address : address * 257) + (command > 255 ? command : safe(command)) * 65536)),
  SONY: (address, command, bits) => plan(sony((command & 127) + address * 128, bits || 12), undefined, 45_000, 40),
};
/** The message for an address and a command. `toggle` and `extra`: see `MORE`. Undefined: this language cannot be sent here. */
export const write = (language: Language, address: number, command: number, bits = 0, toggle = false, extra = 0): Plan | undefined => WRITES[language]?.(address, command, bits) ?? MORE[language]?.(address, command, toggle, extra);

const MSB = 128;
/** A message whose lengths the program names itself. `times`: of the start, of a 1 and of a 0. */
export function free(kilohertz: number, [headOn, headOff, oneOn, oneOff, zeroOn, zeroOff]: readonly number[], code: number, count: number, flags: number, period: number): Plan {
  const list = [...(headOn ? [headOn, headOff!] : []), ...bitsOf(code, count, !!(flags & MSB), [zeroOn!, zeroOff!], [oneOn!, oneOff!])];
  // Where the pauses tell the bits apart, one more light shows where the last pause ends.
  return plan(oneOn === zeroOn ? [...list, zeroOn!] : list, undefined, period * 1000, kilohertz);
}
