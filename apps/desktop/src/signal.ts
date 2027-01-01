import { PLAIN, type Message } from '@coff/sketch';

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

/** The rules of the three lines, as their books draw them. */
export function signalOf(m: Message): Signal {
  if (m.bus === 'i2c') return i2c(m);
  if (m.bus === 'spi') return spi(m);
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

function spi({ pins, sent, back, count }: Message): Signal {
  const [select, clock, out, into] = [new Wire(1), new Wire(0), new Wire(0), new Wire(1)];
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
      clock.to(x + UP, 1);
      clock.to(x + DOWN, 0);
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

const letterOf = (byte: number): string | undefined => (byte > 32 && byte < 127 ? `'${String.fromCharCode(byte)}'` : undefined);

/** The words in the bytes, if these are words. */
export function wordsOf(bytes: readonly number[]): string | undefined {
  if (!bytes.length) return undefined;
  const text = new TextDecoder('utf-8').decode(Uint8Array.from(bytes));
  // The last letter may be cut in two.
  const plain = text.replace(/\uFFFD$/, '');
  return /^[\t\n\r\x20-\x7e\xa0-\u024f\u2010-\u2122°]+$/.test(plain) && /[\w]{2}/.test(plain) ? plain : undefined;
}
