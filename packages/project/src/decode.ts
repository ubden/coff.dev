/** Reads what goes over lines from nothing but their levels, as a logic analyzer does. */

/** 2: nobody knows it, `x` in a .vcd file. */
export type Bit = 0 | 1 | 2;
/** A line of a logic analyzer: from each moment on it is at this level. The first one says how it begins. */
export type Lane = readonly (readonly [at: number, level: Bit])[];

export const PROTOCOLS = ['i2c', 'spi', 'uart', 'onewire', 'dht', 'lights', 'i2s'] as const;
export type Protocol = (typeof PROTOCOLS)[number];

export interface Found {
  from: number;
  to: number;
  kind: 'edge' | 'address' | 'data' | 'answer' | 'wrong';
  label: string;
  /** The number, for bytes and addresses. Left out when a bit of it is not known. */
  value?: number;
  good?: boolean;
  /** SPI: 0 for what goes to the part, 1 for what comes back. Sound: 0 for the left side, 1 for the right one. */
  way?: 0 | 1;
}

/** More than anybody reads, and a page would take seconds for it. */
const MOST = 200_000;

export const hexByte = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
const signOf = (n: number): string => (n > 32 && n < 127 ? `'${String.fromCharCode(n)}'` : hexByte(n));

/** Goes along a line from left to right. Questions have to come in the order of time. */
class Walk {
  private i = 0;
  private readonly track: Lane;
  constructor(track: Lane) {
    this.track = track;
  }
  at(time: number): Bit {
    while (this.i + 1 < this.track.length && this.track[this.i + 1]![0] <= time) this.i++;
    return this.track[this.i]?.[1] ?? 2;
  }
}

/** All moments at which one of these lines changes, with the lines that do. */
function* changes(...tracks: Lane[]): Generator<[at: number, which: number, level: Bit, was: Bit]> {
  const places = tracks.map(() => 1);
  for (;;) {
    let first = -1;
    for (const [k, t] of tracks.entries()) if (places[k]! < t.length && (first < 0 || t[places[k]!]![0] < tracks[first]![places[first]!]![0])) first = k;
    if (first < 0) return;
    const i = places[first]!++;
    yield [tracks[first]![i]![0], first, tracks[first]![i]![1], tracks[first]![i - 1]![1]];
  }
}

const byteOf = (bits: readonly Bit[]): number | undefined => (bits.includes(2) ? undefined : bits.reduce<number>((sum, b) => sum * 2 + b, 0));

/** UM10204: a START is a fall of the data line while the clock is high, a STOP a rise. Every bit counts while the clock is high, and the ninth one is the answer. */
export function readI2c(data: Lane, clock: Lane): Found[] {
  const found: Found[] = [];
  let [sda, scl]: Bit[] = [data[0]?.[1] ?? 1, clock[0]?.[1] ?? 1] as [Bit, Bit];
  let bits: Bit[] = [];
  let [open, first, began, rose] = [false, true, 0, 0];
  for (const [at, which, level] of changes(data, clock)) {
    if (which === 0) {
      const was = sda;
      sda = level;
      if (scl !== 1 || level === 2 || was === 2) continue;
      if (level === 0) {
        found.push({ from: at, to: at, kind: 'edge', label: 'START' });
        [open, first, bits, rose] = [true, true, [], 0];
      } else if (open) {
        found.push({ from: at, to: at, kind: 'edge', label: 'STOP' });
        [open, rose] = [false, 0];
      }
      continue;
    }
    scl = level;
    if (!open) continue;
    if (level === 1) rose = at;
    if (level === 0 && rose) {
      // The clock went up and down once: that was a bit. A START or STOP in between has set everything back.
      if (!bits.length) began = rose;
      bits.push(sda);
      rose = 0;
      if (bits.length === 9) {
        const value = byteOf(bits.slice(0, 8));
        if (first) {
          found.push({ from: began, to: at, kind: 'address', label: value === undefined ? '?' : `0x${hexByte(value >> 1)} ${value & 1 ? 'R' : 'W'}`, ...(value !== undefined && { value: value >> 1 }) });
        } else found.push({ from: began, to: at, kind: 'data', label: value === undefined ? '?' : hexByte(value), ...(value !== undefined && { value }) });
        const good = bits[8] === 0;
        found.push({ from: at, to: at, kind: 'answer', label: good ? 'ACK' : 'NACK', good });
        [first, bits] = [false, []];
      }
    }
    if (found.length > MOST) break;
  }
  return found;
}

export interface SpiLook {
  /** 0 to 3: how the clock rests and at which of its edges the bits count. */
  mode?: number;
  /** The smallest bit comes first. */
  low?: boolean;
}

/** The bits count at the first edge of the clock in the modes 0 and 2 and at the second one in 1 and 3. Without a select line a long pause ends a byte. */
export function readSpi({ clock, out, into, select }: { clock: Lane; out?: Lane | undefined; into?: Lane | undefined; select?: Lane | undefined }, { mode = 0, low = false }: SpiLook = {}): Found[] {
  const found: Found[] = [];
  const looks: Bit = (mode >> 1) ^ (mode & 1) ? 0 : 1;
  const walks = [out && new Walk(out), into && new Walk(into)];
  const chosen = select && new Walk(select);
  let bits: [Bit[], Bit[]] = [[], []];
  let [began, before, step] = [0, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
  for (const [at, which, level, was] of changes(clock, ...(select ? [select] : []))) {
    if (which) {
      // The part lets go: what it heard so far was not a whole byte, and the next one begins anew.
      if (level !== 0) bits = [[], []];
      continue;
    }
    if (level !== looks || was === 2) continue;
    if (chosen && chosen.at(at) !== 0) {
      bits = [[], []];
      continue;
    }
    // The pause is much longer than one bit, so what came before was not a whole byte.
    if (bits[0].length && at - before > 20 * step && (!chosen || chosen.at(at) === 0)) bits = [[], []];
    if (bits[0].length) step = Math.min(step, at - before);
    else began = at;
    before = at;
    // A line that changes at this very moment still counts as it was.
    for (const way of [0, 1] as const) bits[way].push(walks[way]?.at(at - 1e-10) ?? 2);
    if (bits[0].length < 8) continue;
    for (const way of [0, 1] as const) {
      if (!walks[way]) continue;
      const value = byteOf(low ? bits[way].reverse() : bits[way]);
      found.push({ from: began, to: at, kind: 'data', label: value === undefined ? '?' : hexByte(value), ...(value !== undefined && { value }), way });
    }
    bits = [[], []];
    if (found.length > MOST) break;
  }
  return found;
}

export interface SerialLook {
  /** Bits in a second. Left out: the shortest time at 0 says it. */
  baud?: number;
  data?: number;
  check?: 'N' | 'E' | 'O';
}

/** Speeds that are usual. */
const BAUDS = [300, 600, 1200, 2400, 4800, 9600, 14_400, 19_200, 28_800, 31_250, 38_400, 57_600, 74_880, 115_200, 230_400, 250_000, 460_800, 500_000, 921_600, 1_000_000, 2_000_000];
export function baudOf(line: Lane): number | undefined {
  let least = Infinity;
  // The line can be at 1 for any time between two bytes.
  for (let i = 2; i < Math.min(line.length, 4000); i++) if (line[i - 1]![1] === 0) least = Math.min(least, line[i]![0] - line[i - 1]![0]);
  if (!(least < Infinity) || least <= 0) return undefined;
  const near = BAUDS.reduce((a, b) => (Math.abs(Math.log(b * least)) < Math.abs(Math.log(a * least)) ? b : a));
  return Math.abs(Math.log(near * least)) < 0.08 ? near : Math.round(1 / least);
}

/** A fall begins a byte. Each bit is looked at in its middle, and the last one has to be 1. */
export function readSerial(line: Lane, { baud = baudOf(line), data = 8, check = 'N' }: SerialLook = {}): Found[] {
  const found: Found[] = [];
  if (!baud) return found;
  const bit = 1 / baud;
  const walk = new Walk(line);
  let free = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < line.length && found.length < MOST; i++) {
    const [at, level] = line[i]!;
    if (level !== 0 || at < free || line[i - 1]![1] !== 1) continue;
    const middle = (n: number): Bit => walk.at(at + (n + 0.5) * bit);
    if (middle(0) !== 0) continue;
    const bits = Array.from({ length: data }, (_, n) => middle(1 + n));
    const ones = bits.filter((b) => b === 1).length;
    const right = check === 'N' || middle(1 + data) === (check === 'E' ? ones % 2 : 1 - (ones % 2));
    const stop = 1 + data + (check === 'N' ? 0 : 1);
    const ends = middle(stop) === 1;
    const value = byteOf(bits.reverse());
    const to = at + (stop + 1) * bit;
    found.push(ends && right ? { from: at, to, kind: 'data', label: value === undefined ? '?' : signOf(value), ...(value !== undefined && { value }) } : { from: at, to, kind: 'wrong', label: ends ? 'P?' : 'STOP?' });
    free = at + (stop + 0.5) * bit;
  }
  return found;
}

/** Standard speed (data sheet of the DS18B20): low for 480 µs or more is a reset, 15 µs after the fall a bit counts. */
export function readOneWire(line: Lane): Found[] {
  const found: Found[] = [];
  let bits: Bit[] = [];
  let began = 0;
  let waits = false;
  for (let i = 1; i < line.length && found.length < MOST; i++) {
    const [at, level] = line[i]!;
    if (level !== 0) continue;
    const up = line[i + 1]?.[0];
    if (up === undefined) break;
    const low = up - at;
    if (low >= 400e-6) {
      found.push({ from: at, to: up, kind: 'edge', label: 'RESET' });
      [bits, waits] = [[], true];
    } else if (waits && low >= 55e-6) {
      found.push({ from: at, to: up, kind: 'answer', label: 'PRESENCE', good: true });
      waits = false;
    } else {
      waits = false;
      if (!bits.length) began = at;
      bits.push(low < 15e-6 ? 1 : 0);
      if (bits.length < 8) continue;
      const value = byteOf(bits.reverse())!;
      found.push({ from: began, to: at + 70e-6, kind: 'data', label: hexByte(value), value });
      bits = [];
    }
  }
  return found;
}

/** I2S: every bit counts when the clock rises, the largest first. WS is 0 for the left side and 1 for the right one, and the bit at which it changes is the last one of the other side. */
export function readI2s({ data, clock, word }: { data: Lane; clock: Lane; word: Lane }): Found[] {
  const found: Found[] = [];
  const [sd, ws] = [new Walk(data), new Walk(word)];
  let side: Bit = word[0]?.[1] ?? 2;
  let bits: Bit[] = [];
  let [whole, began] = [false, 0];
  for (const [at, , level] of changes(clock)) {
    if (level !== 1) continue;
    // A line that changes at this very moment still counts as it was.
    const now = ws.at(at - 1e-10);
    if (!bits.length) began = at;
    bits.push(sd.at(at - 1e-10));
    if (now === side) {
      // Nobody sends more for one side: this clock belongs to something else.
      if (bits.length > 64) [bits, whole] = [[], false];
      continue;
    }
    if (whole && side !== 2) {
      const raw = byteOf(bits);
      const value = raw === undefined ? undefined : raw >= 2 ** (bits.length - 1) ? raw - 2 ** bits.length : raw;
      found.push({ from: began, to: at, kind: 'data', label: `${side ? 'R' : 'L'} ${value ?? '?'}`, ...(value !== undefined && { value }), way: side });
      if (found.length > MOST) break;
    }
    [side, bits, whole] = [now, [], now !== 2];
  }
  return found;
}

/**
 * DHT11 and DHT22: the board holds the line low for a millisecond or longer, the sensor answers with 80 µs low and 80 µs
 * high, and then come 40 bits. Each one begins with 50 µs low. High for 27 µs is a 0, for 70 µs a 1. The fifth byte is the sum of the others.
 */
export function readDht(line: Lane): Found[] {
  const found: Found[] = [];
  let bits: Bit[] = [];
  let began = 0;
  let bytes: (number | undefined)[] | undefined;
  for (let i = 1; i < line.length && found.length < MOST; i++) {
    const [at, level] = line[i]!;
    if (level !== 0) continue;
    const [up, down] = [line[i + 1]?.[0], line[i + 2]?.[0]];
    if (up === undefined) break;
    if (up - at >= 800e-6) {
      found.push({ from: at, to: up, kind: 'edge', label: 'START' });
      bytes = undefined;
      continue;
    }
    if (down === undefined) break;
    const [low, high] = [up - at, down - up];
    if (low >= 65e-6 && high >= 60e-6) {
      found.push({ from: at, to: down, kind: 'answer', label: 'RESPONSE', good: true });
      [bits, bytes] = [[], []];
      continue;
    }
    if (!bytes) continue;
    if (!bits.length) began = at;
    bits.push(line[i + 1]![1] === 2 ? 2 : high > 48e-6 ? 1 : 0);
    if (bits.length < 8) continue;
    const value = byteOf(bits);
    const sum = bytes.length === 4 && !bytes.includes(undefined) ? bytes.reduce<number>((all, b) => all + b!, 0) & 255 : undefined;
    const wrong = sum !== undefined && value !== undefined && value !== sum;
    found.push({ from: began, to: down, kind: wrong ? 'wrong' : 'data', label: value === undefined ? '?' : wrong ? 'SUM?' : hexByte(value), ...(value !== undefined && { value }) });
    bytes.push(value);
    bits = [];
    if (bytes.length === 5) bytes = undefined;
  }
  return found;
}

/** Percent and degrees in the bytes of a DHT. The first one of a DHT22 is 3 at most, since it counts tenths, and a DHT11 begins at 20 %. */
export function climateOf(bytes: readonly number[]): { wet: number; celsius: number } | undefined {
  if (bytes.length !== 5) return undefined;
  const [a, b, c, d, sum] = bytes as [number, number, number, number, number];
  if (((a + b + c + d) & 255) !== sum) return undefined;
  if (a > 3) return { wet: a + b / 10, celsius: (c + (d & 15) / 10) * (d & 0x80 ? -1 : 1) };
  return { wet: (a * 256 + b) / 10, celsius: (((c & 0x7f) * 256 + d) / 10) * (c & 0x80 ? -1 : 1) };
}

/** Data sheet of the WS2812B: 0.4 µs high is a 0, 0.8 µs a 1, and a pause of 50 µs or more ends the picture. */
export function readLights(line: Lane): Found[] {
  const found: Found[] = [];
  let bits: Bit[] = [];
  let [began, before] = [0, Number.NEGATIVE_INFINITY];
  for (let i = 1; i < line.length && found.length < MOST; i++) {
    const [at, level] = line[i]!;
    if (level !== 1) continue;
    if (at - before > 50e-6) {
      if (before > 0) found.push({ from: before, to: at, kind: 'edge', label: 'RESET' });
      bits = [];
    }
    before = at;
    if (!bits.length) began = at;
    let [down, known] = [line[i + 1]?.[0], true];
    if (line[i + 1]?.[1] === 2) [down, known] = [line[i + 2]?.[0], false];
    if (down === undefined) break;
    bits.push(known ? (down - at > 0.6e-6 ? 1 : 0) : 2);
    if (bits.length < 8) continue;
    const value = byteOf(bits);
    found.push({ from: began, to: began + 10e-6, kind: 'data', label: value === undefined ? '?' : hexByte(value), ...(value !== undefined && { value }) });
    bits = [];
  }
  return found;
}

/** The levels of a recorded line. A logic analyzer takes everything over this limit for 1, and the line has to move a little further back before it counts as 0 again. */
export const LIMIT = 1.5;
const BACK = 0.1;
export function trackOf(times: { length: number; time(i: number): number }, volts: (i: number) => number, from = 0, to = times.length - 1, limit = LIMIT): [number, Bit][] {
  const track: [number, Bit][] = [];
  let now: Bit = 0;
  for (let i = from; i <= to; i++) {
    const v = volts(i);
    // A pin that hangs on nothing.
    if (Number.isNaN(v)) continue;
    if (!track.length) {
      now = v > limit ? 1 : 0;
      track.push([times.time(i), now]);
      continue;
    }
    const over = now ? limit - BACK : limit;
    if (now ? v >= over : v <= over) continue;
    const [a, b] = [times.time(i - 1), times.time(i)];
    const was = volts(i - 1);
    now = now ? 0 : 1;
    const at = v === was ? b : a + (b - a) * Math.min(1, Math.max(0, (over - was) / (v - was)));
    // Two changes at one moment are none.
    if (track.length > 1 && at - track.at(-1)![0] < 1e-12) track.pop();
    else track.push([at, now]);
  }
  return track;
}

/** Puts a piece with its own levels into a line. */
export function overTrack(track: readonly (readonly [number, Bit])[], pieces: readonly { from: number; to: number; steps: readonly (readonly [number, Bit])[] }[]): [number, Bit][] {
  const all: [number, Bit][] = [];
  const add = (at: number, level: Bit) => {
    if (all.at(-1)?.[1] !== level) all.push([at, level]);
  };
  let i = 0;
  for (const { from, to, steps } of pieces) {
    for (; i < track.length && track[i]![0] < from; i++) add(...track[i]!);
    for (const [at, level] of steps) if (at < to) add(at, level);
    // Afterwards the line is where the recording says.
    let level = track[i - 1]?.[1];
    for (; i < track.length && track[i]![0] <= to; i++) level = track[i]![1];
    if (level !== undefined && to < Infinity) add(to, level);
  }
  for (; i < track.length; i++) add(...track[i]!);
  return all;
}

/** Places at which a byte or an address stands. `0x3C` or `3C` is a number in hexadecimal, 'A' or a word are letters. */
export function findIn(rows: readonly Found[], what: string): Found[] {
  const text = what.trim();
  if (!text) return [];
  const words = /^'(.+)'$/.exec(text)?.[1];
  const numbers = words === undefined ? text.split(/[\s,]+/).map((t) => (/^(0x)?[0-9a-f]{1,2}$/i.test(t) ? Number.parseInt(t.replace(/^0x/i, ''), 16) : undefined)) : [];
  const list = words !== undefined || numbers.includes(undefined) ? Array.from(new TextEncoder().encode(words ?? text)) : (numbers as number[]);
  const bytes = rows.filter((r) => r.value !== undefined);
  return bytes.filter((_, i) => list.every((n, k) => bytes[i + k]?.value === n));
}
