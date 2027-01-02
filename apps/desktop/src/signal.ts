import { PLAIN, sampleAt, type Message } from '@coff/sketch';

/** How a message looks on its wires, one bit after the other. One unit to the right is one bit. */
export interface Signal {
  /** `steps`: from this place on the wire is at this level. */
  lines: { name: string; steps: [x: number, level: 0 | 1][] }[];
  /** What the bits mean. */
  marks: { from: number; to: number; kind: 'edge' | 'address' | 'data' | 'answer'; label: string; good?: boolean }[];
  wide: number;
  /** Bytes that are not drawn. */
  more: number;
}

const DRAWN = 8;
/** Where the clock goes up and down inside a bit. */
const UP = 0.35;
const DOWN = 0.75;

export const hex = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
const bitsOf = (byte: number): (0 | 1)[] => Array.from({ length: 8 }, (_, i) => ((byte >> (7 - i)) & 1) as 0 | 1);

class Wire {
  readonly steps: [number, 0 | 1][];
  constructor(level: 0 | 1) {
    this.steps = [[0, level]];
  }
  to(x: number, level: 0 | 1): void {
    if (this.steps.at(-1)![1] !== level) this.steps.push([x, level]);
  }
}

/** The rules of these lines, as their books draw them. */
export function signalOf(m: Message): Signal {
  if (m.bus === 'i2c') return i2c(m);
  if (m.bus === 'spi') return spi(m);
  if (m.bus === 'onewire') return oneWire(m);
  if (m.bus === 'dht') return dht(m);
  if (m.bus === 'lights') return lights(m);
  if (m.bus === 'i2s') return i2s(m);
  return uart(m);
}

function i2c({ address = 0, asks, answer, sent, back, count }: Message): Signal {
  const [data, clock] = [new Wire(1), new Wire(1)];
  const marks: Signal['marks'] = [];
  data.to(0.5, 0);
  clock.to(1, 0);
  marks.push({ from: 0, to: 1, kind: 'edge', label: 'START' });
  let x = 1;
  const bit = (level: 0 | 1) => {
    data.to(x, level);
    clock.to(x + UP, 1);
    clock.to(x + DOWN, 0);
    x++;
  };
  const reply = (good: boolean) => {
    marks.push({ from: x, to: x + 1, kind: 'answer', label: good ? 'ACK' : 'NACK', good });
    bit(good ? 0 : 1);
  };
  const bytes = answer === 2 ? [] : (asks ? back : sent).slice(0, DRAWN);
  marks.push({ from: x, to: x + 7, kind: 'address', label: `0x${hex(address)}` }, { from: x + 7, to: x + 8, kind: 'edge', label: asks ? 'R' : 'W' });
  for (const b of [...bitsOf(address << 1).slice(0, 7), asks ? 1 : 0] as const) bit(b);
  reply(answer !== 2);
  for (const [i, byte] of bytes.entries()) {
    marks.push({ from: x, to: x + 8, kind: 'data', label: hex(byte) });
    for (const b of bitsOf(byte)) bit(b);
    // Whoever asks says with the last answer that it has enough.
    const last = i === bytes.length - 1 && count <= DRAWN;
    reply(asks ? !last : !(last && answer === 3));
  }
  marks.push({ from: x, to: x + 1, kind: 'edge', label: 'STOP' });
  data.to(x, 0);
  clock.to(x + UP, 1);
  data.to(x + DOWN, 1);
  return { lines: [{ name: 'SDA', steps: data.steps }, { name: 'SCL', steps: clock.steps }], marks, wide: x + 1, more: answer === 2 ? 0 : count - bytes.length };
}

function spi({ pins, sent, back, count, mode = 0 }: Message): Signal {
  // Modes 2 and 3: the clock rests at 1. Modes 1 and 3: a bit is put there with the first edge and read with the second one.
  const [rest, late] = [(mode >> 1) as 0 | 1, mode % 2 === 1];
  const [select, clock, out, into] = [new Wire(1), new Wire(rest), new Wire(0), new Wire(1)];
  const marks: Signal['marks'] = [];
  select.to(0.5, 0);
  let x = 1;
  const bytes = sent.slice(0, DRAWN);
  for (const [i, byte] of bytes.entries()) {
    marks.push({ from: x, to: x + 8, kind: 'data', label: hex(byte) });
    const answers = bitsOf(back[i] ?? 255);
    for (const [k, b] of bitsOf(byte).entries()) {
      out.to(x, b);
      into.to(x, answers[k]!);
      clock.to(late ? x : x + UP, (1 - rest) as 0 | 1);
      clock.to(late ? x + 0.5 : x + DOWN, rest);
      x++;
    }
  }
  select.to(x + 0.5, 1);
  const lines = [{ name: 'CS', steps: select.steps }, { name: 'SCK', steps: clock.steps }, { name: 'MOSI', steps: out.steps }, ...(pins.MISO !== undefined && back.some((b) => b !== 255) ? [{ name: 'MISO', steps: into.steps }] : [])];
  return { lines, marks, wide: x + 1, more: count - bytes.length };
}

function uart({ sent, count, format = PLAIN }: Message): Signal {
  const line = new Wire(1);
  const marks: Signal['marks'] = [];
  let x = 1;
  const bytes = sent.slice(0, DRAWN);
  for (const byte of bytes) {
    const over = x + 1 + format.data;
    const rest = x + format.bits - format.stop;
    marks.push({ from: x, to: x + 1, kind: 'edge', label: '0' }, { from: x + 1, to: over, kind: 'data', label: letterOf(byte) ?? hex(byte) });
    if (rest > over) marks.push({ from: over, to: rest, kind: 'edge', label: 'P' });
    marks.push({ from: rest, to: rest + format.stop, kind: 'edge', label: '1' });
    for (const [i, level] of format.levels(byte).entries()) line.to(x + i, level as 0 | 1);
    x += format.bits;
  }
  return { lines: [{ name: 'TX', steps: line.steps }], marks, wide: x + 1, more: count - bytes.length };
}

/** Each bit begins when the board pulls the line to 0. How long it stays there says what it is. */
function oneWire({ slots = [], count }: Message): Signal {
  const line = new Wire(1);
  const marks: Signal['marks'] = [];
  let [x, byte, bits, first, drawn] = [0.5, 0, 0, 0, 0];
  for (const [what] of slots) {
    if (drawn === DRAWN) break;
    if (what === 'reset' || what === 'alone') {
      bits = byte = 0;
      const heard = what === 'reset';
      marks.push({ from: x, to: x + 4, kind: 'edge', label: 'RESET' }, { from: x + 4, to: x + 7, kind: 'answer', label: heard ? 'ACK' : 'NACK', good: heard });
      line.to(x, 0);
      line.to(x + 4, 1);
      if (heard) {
        line.to(x + 4.5, 0);
        line.to(x + 6, 1);
      }
      x += 7;
      continue;
    }
    const level = what.endsWith('1') ? 1 : 0;
    if (!bits) first = x;
    line.to(x, 0);
    line.to(x + (level ? 0.15 : what.startsWith('read') ? 0.45 : 0.85), 1);
    byte |= level << bits++;
    x++;
    if (bits < 8) continue;
    marks.push({ from: first, to: x, kind: 'data', label: hex(byte) });
    bits = byte = 0;
    drawn++;
  }
  // Two or three bits alone: that is how a board asks which parts are there.
  if (bits) marks.push({ from: first, to: x, kind: 'data', label: String(bits) });
  return { lines: [{ name: 'DATA', steps: line.steps }], marks, wide: x + 1, more: Math.max(0, count - drawn) };
}

/** The long 0 of the board, the answer, and the bits of the sensor: how long the line is at 1 says what each one is. */
function dht({ back }: Message): Signal {
  const line = new Wire(1);
  const marks: Signal['marks'] = [{ from: 0.5, to: 3.5, kind: 'edge', label: 'START' }];
  line.to(0.5, 0);
  line.to(3.5, 1);
  let x = 4;
  marks.push({ from: x, to: x + 2, kind: 'answer', label: back.length ? 'ACK' : 'NACK', good: back.length > 0 });
  if (back.length) {
    line.to(x, 0);
    line.to(x + 1, 1);
  }
  x += 2;
  for (const byte of back) {
    marks.push({ from: x, to: x + 8, kind: 'data', label: hex(byte) });
    for (const b of bitsOf(byte)) {
      line.to(x, 0);
      line.to(x + (b ? 0.35 : 0.65), 1);
      x++;
    }
  }
  if (back.length) {
    line.to(x, 0);
    line.to(x + 0.5, 1);
  }
  return { lines: [{ name: 'DATA', steps: line.steps }], marks, wide: x + 1, more: 0 };
}

/** Each bit begins with a 1. A long one is a 1, a short one is a 0. */
function lights({ sent, count }: Message): Signal {
  const line = new Wire(0);
  const marks: Signal['marks'] = [];
  let x = 1;
  const bytes = sent.slice(0, DRAWN + 1);
  for (const byte of bytes) {
    marks.push({ from: x, to: x + 8, kind: 'data', label: hex(byte) });
    for (const b of bitsOf(byte)) {
      line.to(x, 1);
      line.to(x + (b ? 0.64 : 0.32), 0);
      x++;
    }
  }
  return { lines: [{ name: 'DIN', steps: line.steps }], marks, wide: x + 1, more: count - bytes.length };
}

/** The side changes one bit before its number begins, and every number has its largest bit first. */
function i2s({ sent, back, asks, count, wide = 16 }: Message): Signal {
  const [data, clock, word] = [new Wire(0), new Wire(1), new Wire(1)];
  const marks: Signal['marks'] = [];
  const all = asks ? back : sent;
  const bytes = all.slice(0, DRAWN);
  let x = 1;
  clock.to(x, 0);
  word.to(x, 0);
  clock.to(x + 0.5, 1);
  x++;
  for (const [i, byte] of bytes.entries()) {
    if (!((i * 8) % wide)) marks.push({ from: x, to: x + wide, kind: 'data', label: `${(i * 8) % (2 * wide) ? 'R' : 'L'} ${sampleAt(all, i, wide) ?? '?'}` });
    for (const [k, b] of bitsOf(byte).entries()) {
      clock.to(x, 0);
      data.to(x, b);
      word.to(x, (i * 8 + k + 1) % (2 * wide) < wide ? 0 : 1);
      clock.to(x + 0.5, 1);
      x++;
    }
  }
  return { lines: [{ name: 'WS', steps: word.steps }, { name: 'BCLK', steps: clock.steps }, { name: 'SD', steps: data.steps }], marks, wide: x + 1, more: count - bytes.length };
}

/** How loud the sound of a message is at most, from 0 to 1. */
export function loudness({ sent, back, asks, wide = 16 }: Message): number {
  const all = asks ? back : sent;
  let top = 0;
  for (let i = 0; i + wide / 8 <= all.length; i += wide / 8) top = Math.max(top, Math.abs(sampleAt(all, i, wide)!));
  return Math.min(1, top / 2 ** (wide - 1));
}

const letterOf = (byte: number): string | undefined => (byte > 32 && byte < 127 ? `'${String.fromCharCode(byte)}'` : undefined);

/** The words in the bytes, if these are words. */
export function wordsOf(bytes: readonly number[]): string | undefined {
  if (!bytes.length) return undefined;
  const text = new TextDecoder('utf-8').decode(Uint8Array.from(bytes));
  // The last letter may be cut in two.
  const plain = text.replace(/\uFFFD$/, '');
  return /^[\t\n\r\x20-\x7e\xa0-\u024f\u2010-\u2122°]+$/.test(plain) && /[\w]{2}/.test(plain) ? plain : undefined;
}
