import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { measureOf, voltsAt, waveOf, type End, type Lesson } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guess, readWith, roleOf, rowsOf } from '../src/logic-capture.ts';
import { Run } from '../src/run.ts';
import { Eye, LEAD_IN, type Asked, type Line } from '../src/scope-eye.ts';
import { apart, Layout } from '../src/scope-layout.ts';
import { itemsOf } from './scene.ts';

const lesson = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../content/lessons/i2c-bits-on-the-scope.json'), 'utf8')) as Lesson;
const SDA: End = ['uno', 'A4'];
const SCL: End = ['uno', 'A5'];

const volts = ({ strip }: Line, time: number): number => voltsAt(strip, strip.read, time);

describe('the screen of the oscilloscope, over a circuit at work', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  const frames = (n: number) => {
    for (let i = 0; i < n && next; i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
  };
  const begin = (): Run => {
    const run = new Run(lesson.project, itemsOf(lesson.project), new Map(), () => undefined);
    run.measure([SDA, SCL]);
    run.listenTo(true);
    run.start('uno', lesson.code!.en);
    frames(20);
    return run;
  };
  const asked = (more: Partial<Asked> = {}): Asked => ({ channels: [{ place: 0, end: SDA }, { place: 1, end: SCL }], black: null, span: 2.5e-4, wide: 1000, scope: { trigger: { place: 0, level: 2.5, edge: 'down', mode: 'normal' } }, ...more });

  it('catches the start of a message, with the decoded bytes above the line', () => {
    const run = begin();
    const { picture, waits } = new Eye(run).look(asked());
    expect(waits).toBe(false);
    const [data, pulse] = picture!.lines;
    expect(data!.marks.filter((m) => m.kind !== 'bit').map((m) => m.label)).toEqual(['START', '0x20', 'W', 'ACK', '41', 'ACK', 'STOP']);
    // The trigger stands a tenth from the left, where SDA falls while SCL is still high.
    expect(picture!.at! - picture!.from).toBeCloseTo(LEAD_IN * 2.5e-4, 9);
    expect(volts(data!, picture!.at! - 2e-6)).toBeCloseTo(5, 1);
    expect(volts(data!, picture!.at! + 2e-6)).toBeLessThan(1);
    expect(volts(pulse!, picture!.at! + 2e-6)).toBeCloseTo(5, 1);
  });

  it('sees a serial pin without a wire: it rests at 1, and a program without Serial leaves it alone', () => {
    const project = { format: 1 as const, name: '', items: lesson.project.items.filter((i) => i.uid === 'uno'), wires: [] };
    const run = new Run(project, itemsOf(project), new Map(), () => undefined);
    const TX: End = ['uno', 'D1'];
    run.measure([TX]);
    run.start('uno', 'void setup() { Serial.begin(9600); }\nvoid loop() { Serial.print("U"); delay(20); }');
    frames(20);
    expect(run.solved.volts(...TX)).toBeCloseTo(5, 1);
    run.start('uno', 'void setup() {}\nvoid loop() { delay(20); }');
    frames(20);
    expect(run.solved.volts(...TX)).toBeUndefined();
    run.stop();
  });

  it('measures and saves the real bits where the screen is too coarse for them', () => {
    const run = begin();
    const eye = new Eye(run);
    const wide = asked({ span: 0.05, wide: 400, scope: {} });
    const { picture } = eye.look(wide);
    const [data] = picture!.lines;
    expect(data!.coarse).toBeDefined();
    const whole = eye.whole(wide, picture!);
    expect(whole.lines.some((l) => l.coarse)).toBe(false);
    // With 1 kΩ and 120 pF or so a way up takes less than a microsecond. The band has one of 62 µs.
    const rise = ({ strip }: Line) => measureOf(strip, strip.read, picture!.from, picture!.from + 0.05)!.rise!;
    expect(rise(data!)).toBeGreaterThan(1e-5);
    expect(rise(whole.lines[0]!)).toBeLessThan(3e-6);
    // The clock goes up 18 times for a message, and once more at its end.
    const [message] = run.messages.filter((m) => m.at > picture!.from);
    const clock = whole.lines[1]!.strip;
    const { rises } = waveOf(clock, clock.read, message!.at - 1e-5, message!.at + 3e-4)!;
    expect(rises).toHaveLength(19);
    // Too much work is not done for a table.
    expect(eye.whole(wide, picture!, 0)).toBe(picture);
  });

  it('finds the time for a message, and puts two fast lines under each other', () => {
    const run = begin();
    const eye = new Eye(run);
    // The address and one byte, each with its answer: 18 bits of 10 µs, and a little room.
    expect(eye.usual(asked().channels)).toBeCloseTo(18 * 1e-5 * 1.2, 6);
    const { picture } = eye.look(asked());
    const laid = new Layout().lay(picture!.lines, {}, picture!.from, picture!.from + 2.5e-4);
    expect(laid.boxes).toBe(true);
    const [a, b] = laid.lines;
    expect(a!.shift).toBeGreaterThan(b!.shift + 3);
  });

  it('takes the mean away, turns a line and works out two', () => {
    const run = begin();
    const eye = new Eye(run);
    // The trigger sees the line as the screen shows it: what falls goes up now, below zero.
    const { picture } = eye.look(asked({ scope: { trigger: { place: 0, level: -2.5, edge: 'up', mode: 'normal' }, channels: [{ turned: true }], math: { does: 'less', of: [0, 1] } } }));
    const before = picture!.from + 1e-6;
    // Both lines rest at 5 V: one of them upside down is -5 V, and the difference -10 V.
    expect(picture!.lines.map((l) => [l.of, Math.round(volts(l, before))])).toEqual([[0, -5], [1, 5], ['math', -10]]);
    // A capacitor in front of the input: 5 V are gone after a while. Its time is about a fifth of a second.
    for (let i = 0; i < 80; i++) {
      frames(1);
      eye.look(asked({ scope: { ...asked().scope, channels: [{ ac: true }] } }));
    }
    const ac = eye.look(asked({ scope: { ...asked().scope, trigger: { place: 1, level: 2.5, edge: 'down', mode: 'normal' }, channels: [{ ac: true }] } })).picture!;
    expect(Math.abs(volts(ac.lines[0]!, ac.from + 1e-6))).toBeLessThan(0.5);
  });

  it('waits for what does not come, and stands still after the one that it caught', async () => {
    const run = begin();
    const waiting = new Eye(run);
    const high = asked({ scope: { trigger: { place: 0, level: 9, edge: 'up', mode: 'normal' } } });
    expect(waiting.look(high)).toMatchObject({ picture: undefined, waits: true });
    // Without an edge the automatic one goes on by itself.
    expect(waiting.look(asked({ scope: { trigger: { place: 0, level: 9, edge: 'up', mode: 'auto' } } }))).toMatchObject({ waits: true, caught: false, picture: { at: undefined } });
    const single = new Eye(run);
    const once = asked({ scope: { trigger: { place: 0, level: 2.5, edge: 'down', mode: 'single' } } });
    expect(single.look(once).picture).toBeUndefined();
    let look = single.look(once);
    for (let i = 0; i < 20 && !look.caught; i++) {
      frames(1);
      look = single.look(once);
    }
    expect(look.caught).toBe(true);
    await Promise.resolve();
    expect(run.paused).toBe(true);
    const at = look.picture!.at;
    expect(single.look(once).picture!.at).toBe(at);
    // The time goes on: the next one, and not the same one again.
    run.setPaused(false);
    for (look = single.look(once); !look.caught; look = single.look(once)) frames(1);
    expect(look.picture!.at).toBeGreaterThan(at!);
  });

  it('the logic analyzer knows which pins talk, and reads them', () => {
    const run = begin();
    const rows = rowsOf(run, [{ end: SCL, name: 'A5' }, { end: SDA, name: 'A4' }], run.time - 0.12, run.time);
    expect(rows.map((r) => r.role)).toEqual(['SCL', 'SDA']);
    const [decoder, ...more] = guess(rows);
    expect(more).toEqual([]);
    expect(decoder).toEqual({ kind: 'i2c', rows: { SDA: 'uno A4', SCL: 'uno A5' } });
    expect(readWith(decoder!, rows).map((f) => f.label).join(' ')).toContain('START 0x20 W ACK 41 ACK STOP');
  });
});

describe('rows of a file', () => {
  it('get their job from their names', () => {
    expect(['i2c_sda', 'SCL', 'SCLK', 'D11/MOSI', 'miso', 'nCS', 'uart_tx', 'RXD', 'DQ', 'neopixel', 'LED', 'discs', 'matrix'].map((n) => roleOf(n))).toEqual(['SDA', 'SCL', 'SCK', 'MOSI', 'MISO', 'CS', 'TX', 'TX', 'DQ', 'DIN', undefined, undefined, undefined]);
  });
  it('are read with the clock that the program has chosen', () => {
    // Mode 2: the clock rests at 1, and a bit counts when it falls. In mode 0 the same lines would say something else.
    const bits = [1, 1, 0, 1, 0, 0, 1, 0] as const;
    const clock: [number, 0 | 1][] = [[0, 1], ...bits.flatMap((_, i): [number, 0 | 1][] => [[i + 1.5, 0], [i + 2, 1]])];
    const data: [number, 0 | 1][] = [[0, 0], ...bits.map((b, i): [number, 0 | 1] => [i + 1, b])];
    const rows = (mode?: number) => [{ key: 'k', name: 'D13', lane: clock, role: 'SCK', mode }, { key: 'd', name: 'D11', lane: data, role: 'MOSI', mode }];
    const [spi] = guess(rows(2));
    expect(spi).toEqual({ kind: 'spi', rows: { SCK: 'k', MOSI: 'd' }, mode: 2 });
    expect(readWith(spi!, rows(2)).map((f) => f.label)).toEqual(['D2']);
    expect(readWith({ ...spi!, low: true }, rows(2)).map((f) => f.label)).toEqual(['4B']);
    expect(guess(rows())[0]).toEqual({ kind: 'spi', rows: { SCK: 'k', MOSI: 'd' } });
  });
  it('have nothing to read when one of them is missing', () => {
    expect(readWith({ kind: 'i2c', rows: { SDA: 'a', SCL: 'b' } }, [{ key: 'a', name: 'a', lane: [[0, 1]] }])).toEqual([]);
  });
});

describe('lines under each other', () => {
  it('never lie on each other, whatever they are', () => {
    const laid = apart([[0, 5], [0, 3.3], [-9, 9], [0, 0.2]]);
    const places = laid.map(({ div, shift }, i) => [[0, 5], [0, 3.3], [-9, 9], [0, 0.2]][i]!.map((v) => v / div + shift));
    for (let i = 1; i < places.length; i++) expect(places[i]![1]!).toBeLessThan(places[i - 1]![0]!);
    expect(places.flat().every((p) => Math.abs(p) <= 4)).toBe(true);
  });
});
