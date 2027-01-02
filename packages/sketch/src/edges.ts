import type { Message, Slot } from './tap.ts';
import { PLAIN } from './uart.ts';

/**
 * Fast lines are not worked out as volts: their bytes go straight to the part. This draws the edges that the same
 * message has on real wires, from its bytes and its speed, for an oscilloscope or a logic analyzer that looks there.
 */

/** 2: nobody wrote down which bits went by, for example those of a picture. */
export type Level = 0 | 1 | 2;
/** What a message means at a place of the line. */
export interface Mark {
  from: number;
  to: number;
  kind: 'edge' | 'address' | 'data' | 'answer' | 'bit' | 'whole';
  label: string;
  /** An answer: somebody took it. */
  good?: boolean;
  /** The only line that it belongs to. SPI has other bytes on the way out than on the way back. */
  on?: string;
}
/** A line of a message: from each moment on it is at this level. */
export type Steps = [at: number, level: Level][];
export interface Drawn {
  /** Seconds in which the message has the lines for itself. */
  from: number;
  to: number;
  /** By what they carry, as in the pins of the message. */
  lines: Readonly<Record<string, Steps>>;
  marks: Mark[];
}

/** Seconds for one bit of the lights, and how long it is high for a 0 and a 1 (data sheet of the WS2812B: 0.4 and 0.8 of 1.25 µs). */
const LIGHT = { bit: 1.25e-6, short: 0.4e-6, long: 0.8e-6 };
/** One-wire, in seconds: the recommended times of Analog Devices (application note 126). */
const WIRE = { reset: 480e-6, waits: 30e-6, presence: 120e-6, short: 6e-6, long: 60e-6, held: 30e-6, bit: 70e-6, whole: 960e-6 };
/** DHT11 and DHT22, in seconds: the pause after the board has let go, both halves of the answer, the gap before each bit, and how long a 0 and a 1 last (data sheet). */
export const DHT = { waits: 30e-6, begins: 80e-6, gap: 50e-6, lasts: [27e-6, 70e-6] } as const;
/** I2C: the data line changes a little after the clock has gone down. */
const HOLDS = 3e-7;
const BITS = { i2c: 9, spi: 8, uart: 10, onewire: 8, dht: 8, lights: 8, i2s: 8 } as const;

export const hexOf = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
const letterOf = (byte: number): string => (byte > 32 && byte < 127 ? `'${String.fromCharCode(byte)}'` : hexOf(byte));
/** Bit by bit, the largest first. */
const bitsOf = (byte: number | undefined): readonly Level[] => Array.from({ length: 8 }, (_, i) => (byte === undefined ? 2 : (((byte >> (7 - i)) & 1) as Level)));

/** Seconds for one bit. */
export const bitOf = (m: Message): number => (m.bus === 'lights' ? LIGHT.bit : 1 / (m.hertz ?? (m.bus === 'spi' ? 4e6 : 1e5)));
const bitsIn = (m: Message): number => (m.bus === 'uart' ? (m.format ?? PLAIN).bits : BITS[m.bus]);
/** Bytes that went by after the address. */
const countOf = (m: Message): number => (m.bus === 'i2c' && m.answer === 2 ? 0 : m.count);

/** Seconds at which the last bit is over. */
export function overAt(m: Message): number {
  if (m.slots) {
    const [what, at] = m.slots.at(-1) ?? ['write 1', m.at];
    return at + (what === 'reset' || what === 'alone' ? WIRE.whole : WIRE.bit);
  }
  if (m.bus === 'dht') return m.back.reduce((at, byte) => bitsOf(byte).reduce<number>((t, b) => t + DHT.gap + DHT.lasts[b as 0 | 1], at), m.at + DHT.waits + (m.back.length ? 2 * DHT.begins + DHT.gap : 0));
  const bit = bitOf(m);
  const [first, at] = m.later?.at(-1) ?? [0, m.at + (m.bus === 'i2c' ? 10 * bit : 0)];
  return at + (countOf(m) - first) * bitsIn(m) * bit + (m.bus === 'i2c' ? bit : 0);
}
/** Seconds at which the lines are free again. `next`: the message that the same board sends over them afterwards. */
export const endOf = (m: Message, next?: Message): number => (m.stays ? Math.max(overAt(m), next?.at ?? Infinity) : overAt(m));

class Pen {
  readonly lines: Record<string, Steps> = {};
  readonly marks: Mark[] = [];
  to(line: string, at: number, level: Level): void {
    const steps = (this.lines[line] ??= []);
    if (steps.at(-1)?.[1] !== level) steps.push([at, level]);
  }
  mark(from: number, to: number, kind: Mark['kind'], label: string, good?: boolean, on?: string): void {
    this.marks.push({ from, to, kind, label, ...(good !== undefined && { good }), ...(on !== undefined && { on }) });
  }
}

/** Bytes that follow each other at once: the number of the first one, the one behind the last, and the second at which they begin. */
function runsOf(m: Message): [first: number, end: number, at: number][] {
  const begins: [number, number][] = [...(m.later?.[0]?.[0] === 0 ? [] : [[0, m.at + (m.bus === 'i2c' ? 10 * bitOf(m) : 0)] as [number, number]]), ...(m.later ?? [])];
  return begins.map(([first, at], r) => [first, begins[r + 1]?.[0] ?? countOf(m), at]);
}

/** The pieces of time in which a message moves its lines. */
export function busyIn(m: Message): [from: number, to: number][] {
  const each = bitsIn(m) * bitOf(m);
  const whole = m.slots !== undefined || m.bus === 'dht';
  const runs = whole ? [] : runsOf(m).map(([first, end, at]): [number, number] => [at, at + (end - first) * each]);
  const pieces: [number, number][] = m.bus === 'i2c' ? [[m.at, m.at + 10 * bitOf(m)], ...runs, [overAt(m) - bitOf(m), overAt(m)]] : whole ? [[m.at, overAt(m)]] : runs;
  // What lies together is one piece.
  const all: [number, number][] = [];
  for (const [from, to] of pieces) {
    const last = all.at(-1);
    if (last && from <= last[1] + 1e-9) last[1] = Math.max(last[1], to);
    else if (to > from) all.push([from, to]);
  }
  return all;
}

/** The bytes of a message that lie in this piece of time, each with the second at which it begins. */
function* bytesIn(m: Message, from: number, to: number): Generator<[byte: number, at: number]> {
  const each = bitsIn(m) * bitOf(m);
  for (const [first, end, at] of runsOf(m)) {
    for (let i = Math.max(first, first + Math.floor((from - at) / each)); i < end; i++) {
      const begins = at + (i - first) * each;
      if (begins > to) return;
      yield [i, begins];
    }
  }
}

/**
 * The edges of a message, as the rules of its line want them. Only whole bytes that touch the piece of time between `from`
 * and `to` are drawn: a picture for a display has millions of edges. `before`: what the same board sent last over these lines.
 */
export function drawn(m: Message, from = -Infinity, to = Infinity, next?: Message, before?: Message): Drawn {
  const pen = new Pen();
  const draw = { i2c, spi, uart, onewire, dht, lights, i2s }[m.bus];
  draw(pen, m, from, to, before);
  return { from: m.at, to: endOf(m, next), lines: pen.lines, marks: pen.marks };
}

/** The sample that begins at this byte, as a number with its side. Undefined: nobody wrote it down. */
export function sampleAt(bytes: readonly number[], first: number, wide: number): number | undefined {
  const size = wide / 8;
  if (first + size > bytes.length) return undefined;
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + bytes[first + i]!;
  return value >= 2 ** (wide - 1) ? value - 2 ** wide : value;
}

/** I2S, as the book of Philips draws it: the data moves when the clock falls and counts when it rises, the largest bit first. WS says which side speaks and changes one bit earlier. */
function i2s(pen: Pen, m: Message, from: number, to: number, before?: Message): void {
  const { wide = 16, at: begin } = m;
  const bit = bitOf(m);
  const bytes = m.asks ? m.back : m.sent;
  const size = wide / 8;
  if (from <= begin && !(before && Math.abs(overAt(before) - begin) < bit / 2)) {
    // Nobody spoke before, so the change of WS in front of the first bit belongs to this message.
    pen.to('WS', begin - 2 * bit, 1);
    pen.to('BCLK', begin - 2 * bit, 0);
    pen.to('WS', begin - bit, 0);
    pen.to('BCLK', begin - bit / 2, 1);
  }
  let told = -1;
  for (const [i, start] of bytesIn(m, from, to)) {
    for (const [k, b] of bitsOf(bytes[i]).entries()) {
      const at = start + k * bit;
      pen.to('BCLK', at, 0);
      pen.to('SD', at, b);
      pen.to('WS', at, (i * 8 + k + 1) % (2 * wide) < wide ? 0 : 1);
      pen.to('BCLK', at + bit / 2, 1);
      pen.mark(at, at + bit, 'bit', b === 2 ? '?' : String(b), undefined, 'SD');
    }
    const one = Math.floor(i / size);
    if (one === told) continue;
    told = one;
    const side = one % 2 ? 'R' : 'L';
    const first = start - (i % size) * 8 * bit;
    pen.mark(first, first + wide * bit, 'data', `${side} ${sampleAt(bytes, one * size, wide) ?? '?'}`, undefined, 'SD');
    pen.mark(first - bit, first + (wide - 1) * bit, 'edge', side, undefined, 'WS');
  }
}

/** UM10204, the book of the I2C bus: START, the address, a bit for the way, an answer after each eight bits, STOP. The data line only moves while the clock is low. */
function i2c(pen: Pen, m: Message, from: number, to: number, before?: Message): void {
  const { at, address = 0, asks, answer, sent, back } = m;
  const bit = bitOf(m);
  const late = Math.min(HOLDS, bit / 10);
  const cell = (start: number, level: Level, show = true) => {
    pen.to('SCL', start, 0);
    pen.to('SDA', start + late, level);
    pen.to('SCL', start + bit / 2, 1);
    pen.to('SCL', start + bit, 0);
    if (show) pen.mark(start, start + bit, 'bit', level === 2 ? '?' : String(level));
  };
  const reply = (start: number, good: boolean) => {
    cell(start, good ? 0 : 1, false);
    pen.mark(start, start + bit, 'answer', good ? 'ACK' : 'NACK', good);
  };
  const [first, count] = [at + bit, countOf(m)];
  if (from < first + 9 * bit) {
    // After a message without a STOP the clock is still low.
    pen.to('SCL', at, 1);
    pen.to('SDA', before?.stays ? at - late : at, 1);
    pen.to('SDA', at + bit / 2, 0);
    pen.mark(at, at + bit, 'edge', 'START');
    for (const [i, b] of bitsOf((address << 1) | (asks ? 1 : 0)).entries()) cell(first + i * bit, b);
    pen.mark(first, first + 7 * bit, 'address', `0x${hexOf(address)}`);
    pen.mark(first + 7 * bit, first + 8 * bit, 'edge', asks ? 'R' : 'W');
    reply(first + 8 * bit, answer !== 2);
  }
  const bytes = asks ? back : sent;
  for (const [i, start] of bytesIn(m, from, to)) {
    pen.mark(start, start + 8 * bit, 'data', bytes[i] === undefined ? '?' : hexOf(bytes[i]));
    for (const [k, b] of bitsOf(bytes[i]).entries()) cell(start + k * bit, b);
    // Whoever asks says with the last answer that it has enough.
    reply(start + 8 * bit, asks ? i < count - 1 : !(i === count - 1 && answer === 3));
  }
  const end = overAt(m) - bit;
  if (end > to) return;
  pen.to('SCL', end, 0);
  if (m.stays) return pen.to('SDA', end + late, 1);
  pen.to('SDA', end + late, 0);
  pen.to('SCL', end + bit / 2, 1);
  pen.to('SDA', end + 0.9 * bit, 1);
  pen.mark(end, end + bit, 'edge', 'STOP');
}

/** Mode 0 and 1 rest with the clock at 0, 2 and 3 at 1. In 0 and 2 the first edge of a bit says when to look, in 1 and 3 the second one. */
function spi(pen: Pen, m: Message, from: number, to: number): void {
  const { mode = 0, sent, back, pins } = m;
  const bit = bitOf(m);
  const rest = (mode >> 1) as Level;
  const late = mode & 1;
  const answers = pins['MISO'] !== undefined && m.to.length > 0 && back.some((b) => b !== 255);
  pen.to('SCK', m.at, rest);
  for (const [i, start] of bytesIn(m, from, to)) {
    const [out, into] = [bitsOf(sent[i]), bitsOf(back[i])];
    for (let k = 0; k < 8; k++) {
      const at = start + k * bit;
      pen.to('MOSI', at, out[k]!);
      if (answers) pen.to('MISO', at, into[k]!);
      pen.to('SCK', late ? at : at + bit / 2, (1 - rest) as Level);
      pen.to('SCK', late ? at + bit / 2 : at + bit, rest);
      pen.mark(at, at + bit, 'bit', out[k] === 2 ? '?' : String(out[k]), undefined, 'MOSI');
      if (answers) pen.mark(at, at + bit, 'bit', into[k] === 2 ? '?' : String(into[k]), undefined, 'MISO');
    }
    pen.mark(start, start + 8 * bit, 'data', sent[i] === undefined ? '?' : hexOf(sent[i]), undefined, 'MOSI');
    if (answers) pen.mark(start, start + 8 * bit, 'data', back[i] === undefined ? '?' : hexOf(back[i]), undefined, 'MISO');
  }
}

/** The line rests at 1. A 0 begins each byte, the smallest bit comes first, and a 1 ends it. */
function uart(pen: Pen, m: Message, from: number, to: number): void {
  const format = m.format ?? PLAIN;
  const bit = bitOf(m);
  pen.to('TX', m.at, 1);
  for (const [i, start] of bytesIn(m, from, to)) {
    const byte = m.sent[i];
    const levels = byte === undefined ? [0, ...new Array<Level>(format.bits - 1 - format.stop).fill(2), ...new Array<Level>(format.stop).fill(1)] : format.levels(byte);
    for (const [k, level] of levels.entries()) pen.to('TX', start + k * bit, level as Level);
    const at = (bits: number) => start + bits * bit;
    const [over, rest] = [1 + format.data, format.bits - format.stop];
    pen.mark(start, at(1), 'edge', 'START');
    for (let k = 0; k < format.data; k++) pen.mark(at(1 + k), at(2 + k), 'bit', byte === undefined ? '?' : String(levels[1 + k]));
    pen.mark(at(1), at(over), 'data', byte === undefined ? '?' : letterOf(byte));
    if (rest > over) pen.mark(at(over), at(rest), 'edge', 'P');
    pen.mark(at(rest), at(format.bits), 'edge', 'STOP');
  }
}

/** The line rests at 1. Everybody can only pull it down: a short while for a 1, a long one for a 0. */
function onewire(pen: Pen, { slots = [], at: begin }: Message, from: number, to: number): void {
  const low: Record<Slot, number> = { reset: WIRE.reset, alone: WIRE.reset, 'write 0': WIRE.long, 'write 1': WIRE.short, 'read 0': WIRE.held, 'read 1': WIRE.short };
  pen.to('DQ', begin, 1);
  let [bits, byte, first] = [0, 0, begin];
  for (const [what, at] of slots) {
    const starts = what === 'reset' || what === 'alone';
    const seen = at + WIRE.whole >= from && at <= to;
    if (seen) {
      pen.to('DQ', at, 0);
      pen.to('DQ', at + low[what], 1);
    }
    if (starts) {
      bits = byte = 0;
      if (!seen) continue;
      pen.mark(at, at + WIRE.reset, 'edge', 'RESET');
      if (what === 'alone') continue;
      const answers = at + WIRE.reset + WIRE.waits;
      pen.to('DQ', answers, 0);
      pen.to('DQ', answers + WIRE.presence, 1);
      pen.mark(answers, answers + WIRE.presence, 'answer', 'PRESENCE', true);
      continue;
    }
    if (!bits) first = at;
    const one = Number(what.endsWith('1'));
    if (seen) pen.mark(at, at + WIRE.bit, 'bit', String(one));
    byte |= one << bits;
    if (++bits < 8) continue;
    if (at + WIRE.bit >= from && first <= to) pen.mark(first, at + WIRE.bit, 'data', hexOf(byte));
    bits = byte = 0;
  }
}

/** The sensor answers with 80 µs low and 80 µs high. Then each bit begins with 50 µs low, and how long the line is high after that says what it is. The largest bit comes first. */
function dht(pen: Pen, { at: begin, back }: Message): void {
  pen.to('DATA', begin, 1);
  if (!back.length) return;
  let at = begin + DHT.waits;
  pen.to('DATA', at, 0);
  pen.to('DATA', at + DHT.begins, 1);
  pen.mark(at, at + 2 * DHT.begins, 'answer', 'RESPONSE', true);
  at += 2 * DHT.begins;
  for (const byte of back) {
    const first = at;
    for (const b of bitsOf(byte)) {
      const next = at + DHT.gap + DHT.lasts[b as 0 | 1];
      pen.to('DATA', at, 0);
      pen.to('DATA', at + DHT.gap, 1);
      pen.mark(at, next, 'bit', String(b));
      at = next;
    }
    pen.mark(first, at, 'data', hexOf(byte));
  }
  pen.to('DATA', at, 0);
  pen.to('DATA', at + DHT.gap, 1);
}

/** Every bit begins with 1: a short while for a 0, a long one for a 1. The largest bit comes first. */
function lights(pen: Pen, m: Message, from: number, to: number): void {
  pen.to('DIN', m.at, 0);
  for (const [i, start] of bytesIn(m, from, to)) {
    for (const [k, b] of bitsOf(m.sent[i]).entries()) {
      const at = start + k * LIGHT.bit;
      pen.to('DIN', at, 1);
      if (b === 2) pen.to('DIN', at + LIGHT.short, 2);
      pen.to('DIN', at + (b === 0 ? LIGHT.short : LIGHT.long), 0);
      pen.mark(at, at + LIGHT.bit, 'bit', b === 2 ? '?' : String(b));
    }
    pen.mark(start, start + 8 * LIGHT.bit, 'data', m.sent[i] === undefined ? '?' : hexOf(m.sent[i]));
  }
}

/** What the circuit makes out of the edges. */
export interface Drive {
  /** Volts of a 1 and of a 0. */
  high: number;
  low: number;
  /** Seconds after which a way up has come 63 % of the way, and the same for a way down. */
  up: number;
  down: number;
}

/** Points of a way up, in times of its slowness. */
const BENDS = [0.1, 0.25, 0.45, 0.7, 1, 1.4, 1.9, 2.5, 3.3, 4.5, 6];

/** Draws the steps as volts. A line that is pulled up by a resistor only climbs as fast as that fills the wires, and may come down again before it is at the top. */
export function shaped(steps: Steps, { high, low, up, down }: Drive, to: number): { times: number[]; volts: number[] } {
  const [times, volts]: [number[], number[]] = [[], []];
  const add = (t: number, v: number) => void (times.push(t), volts.push(v));
  let now = steps[0]?.[1] === 0 ? low : high;
  for (const [i, [at, level]] of steps.entries()) {
    const end = Math.min(to, steps[i + 1]?.[0] ?? to);
    if (at >= to) break;
    add(at, now);
    // Bits that nobody knows fill the room between both levels.
    if (level === 2) {
      add(at, high);
      add(at, low);
      add(end, low);
      add(end, high);
      now = low;
      continue;
    }
    const [goal, slow] = level ? [high, up] : [low, down];
    if (now === goal) continue;
    const from = now;
    now = goal + (from - goal) * Math.exp(-(end - at) / Math.max(slow, 1e-12));
    if (slow * 6 > (end - at) / 2000) for (const k of BENDS) if (k * slow < end - at) add(at + k * slow, goal + (from - goal) * Math.exp(-k));
    if (end - at > BENDS.at(-1)! * slow) now = goal;
    add(slow ? Math.min(end, at + BENDS.at(-1)! * slow) : at, now);
  }
  add(to, now);
  return { times, volts };
}
