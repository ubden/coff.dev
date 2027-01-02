import { baudOf, overTrack, readDht, readI2c, readI2s, readLights, readOneWire, readSerial, readSpi, trackOf, voltsAt, type Bit, type End, type Found, type Lane, type Protocol, type Trace } from '@coff/project';
import type { FastLines, Message } from '@coff/sketch';

/** What a logic analyzer writes down, and what it reads out of that. */

export interface Row {
  /** The same as long as the row is the same: its pin, or its place in a file. */
  key: string;
  name: string;
  lane: Lane;
  /** What it carries, for example SDA, when somebody knows. */
  role?: string | undefined;
  /** SPI: how the clock runs, when somebody knows. */
  mode?: number | undefined;
}

/** What the lines of a protocol are called. The ones with a question mark may be missing. */
export const ROLES = { i2c: ['SDA', 'SCL'], spi: ['SCK', 'MOSI?', 'MISO?', 'CS?'], uart: ['TX'], onewire: ['DQ'], dht: ['DATA'], lights: ['DIN'], i2s: ['SD', 'BCLK', 'WS'] } as const satisfies Record<Protocol, readonly string[]>;

export interface Decoder {
  kind: Protocol;
  /** The row of each line, by its key. */
  rows: Readonly<Record<string, string>>;
  /** SPI: 0 to 3, and whether the smallest bit of a byte comes first. */
  mode?: number;
  low?: boolean;
  /** Serial: bits in a second, left out when it shall be found. Then the bits of a byte with their check bit, as in 8N1. */
  baud?: number;
  format?: string;
}

/** The pins of a circuit at work, between two moments. */
export function rowsOf(run: { trace: Trace | undefined; reader(red: End, black: End | null): ((i: number) => number) | undefined; messages: readonly Message[]; fast: Pick<FastLines, 'levels' | 'role' | 'last'> }, pins: readonly { end: End; name: string }[], from: number, to: number): Row[] {
  const { trace, messages } = run;
  return pins.map(({ end, name }): Row => {
    const key = end.join(' ');
    const read = trace && run.reader(end, null);
    if (!trace?.length || !read) return { key, name, lane: [[from, 2]] };
    const [first, last] = [Math.max(0, trace.find(from) - 1), Math.min(trace.length - 1, trace.find(to))];
    const slow = trackOf(trace, read, first, last);
    const pieces = messages.length ? run.fast.levels(messages, end, from, to, voltsAt(trace, read, from)) : [];
    const lane: [number, Bit][] = pieces.length ? overTrack(slow, pieces) : slow;
    return { key, name, lane: lane.length ? lane : [[from, 2]], role: run.fast.role(messages, end) ?? roleOf(end[1], SAID), mode: run.fast.last(messages, end, to)?.mode };
  });
}

const WORDS: readonly (readonly [role: string, name: RegExp])[] = [
  ['SDA', /sda/i],
  ['SCL', /scl(?!k)/i],
  ['WS', /(^|[^a-z])(ws|lrc|lrclk|lrck)([^a-z\d]|$)/i],
  ['BCLK', /bclk|bit.?clock/i],
  ['SCK', /sck|sclk|clk|clock/i],
  ['MOSI', /mosi|copi|sdi/i],
  ['MISO', /miso|cipo|sdo/i],
  ['CS', /(^|[^a-z])n?(cs|ss|ce)([^a-z]|$)/i],
  ['SD', /(^|[^a-z])sd([^a-z]|$)/i],
  ['TX', /(^|[^a-z])(u?art|[tr]xd?|serial)([^a-z]|$)/i],
  ['DQ', /(^|[^a-z])(dq|one.?wire|1.?wire)([^a-z]|$)/i],
  ['DATA', /(^|[^a-z])dht/i],
  ['DIN', /neo.?pixel|ws28|(^|[^a-z])din([^a-z]|$)/i],
];
/** Names of pins that say it even when the program moves them by itself. */
const SAID = WORDS.filter(([role]) => role !== 'TX' && role !== 'DQ' && role !== 'DATA' && role !== 'DIN');
/** What a line carries, by the name that somebody gave it. */
export const roleOf = (name: string, words = WORDS): string | undefined => words.find(([, word]) => word.test(name))?.[0];

/** The decoders that suit the rows when nobody chose any. */
export function guess(rows: readonly Row[]): Decoder[] {
  const of = (role: string) => rows.filter((r) => r.role === role);
  const all: Decoder[] = [];
  of('SDA').forEach((data, i) => {
    const clock = of('SCL')[i] ?? of('SCL')[0];
    if (clock) all.push({ kind: 'i2c', rows: { SDA: data.key, SCL: clock.key } });
  });
  const [clock, out, into, select] = (['SCK', 'MOSI', 'MISO', 'CS'] as const).map((r) => of(r)[0]);
  if (clock && (out ?? into)) all.push({ kind: 'spi', rows: { SCK: clock.key, ...(out && { MOSI: out.key }), ...(into && { MISO: into.key }), ...(select && { CS: select.key }) }, ...(clock.mode && { mode: clock.mode }) });
  const [bits, word] = [of('BCLK')[0], of('WS')[0]];
  if (bits && word) for (const r of of('SD')) all.push({ kind: 'i2s', rows: { SD: r.key, BCLK: bits.key, WS: word.key } });
  for (const r of of('TX')) all.push({ kind: 'uart', rows: { TX: r.key } });
  for (const r of of('DQ')) all.push({ kind: 'onewire', rows: { DQ: r.key } });
  for (const r of of('DATA')) all.push({ kind: 'dht', rows: { DATA: r.key } });
  for (const r of of('DIN')) all.push({ kind: 'lights', rows: { DIN: r.key } });
  return all;
}

/** The forms of a serial byte that one can choose. */
export const FORMATS = ['8N1', '8E1', '8O1', '7E1', '7O1'] as const;

/** Reads a protocol out of the levels of its rows. Nothing when a row is missing. */
export function readWith({ kind, rows, mode = 0, low = false, baud, format = '8N1' }: Decoder, all: readonly Row[]): Found[] {
  const lane = (role: string) => all.find((r) => r.key === rows[role])?.lane;
  if (kind === 'i2c') {
    const [data, clock] = [lane('SDA'), lane('SCL')];
    return data && clock ? readI2c(data, clock) : [];
  }
  if (kind === 'spi') {
    const clock = lane('SCK');
    return clock ? readSpi({ clock, out: lane('MOSI'), into: lane('MISO'), select: lane('CS') }, { mode, low }) : [];
  }
  if (kind === 'i2s') {
    const [data, clock, word] = [lane('SD'), lane('BCLK'), lane('WS')];
    return data && clock && word ? readI2s({ data, clock, word }) : [];
  }
  const line = lane(ROLES[kind][0]);
  if (!line) return [];
  if (kind === 'onewire') return readOneWire(line);
  if (kind === 'dht') return readDht(line);
  if (kind === 'lights') return readLights(line);
  const speed = baud ?? baudOf(line);
  return speed ? readSerial(line, { baud: speed, data: Number(format[0]), check: format[1] as 'N' | 'E' | 'O' }) : [];
}

/** The place of the first change after a moment. */
export function after(lane: Lane, time: number): number {
  let [low, high] = [0, lane.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lane[middle]![0] <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}
