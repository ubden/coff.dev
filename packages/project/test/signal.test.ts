import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { checkProject, SHAPES, type Bench, type End } from '../src/index.ts';
import { build, made, wire } from './desk.ts';

const label = { tr: '', en: '' };
const number = (value: number) => ({ type: 'number' as const, label, unit: '', default: value, min: -1e6, max: 1e6 });
const item = (id: string, more: Partial<Item>) => made.set(id, { format: 1, id, kind: 'part', brand: '', name: id, category: 'power', summary: label, size: [10, 10], drawing: [], limits: {}, guide: [], sources: [], drawingSource: '', ...more } as unknown as Item);
item('test/generator', {
  props: { shape: { type: 'choice', label, default: 'sine', options: SHAPES.map((value) => ({ value, label })) }, hertz: number(1000), volts: number(2), middle: number(0) },
  pins: [{ id: 'OUT', at: [0, 0], kind: 'output' }, { id: 'GND', at: [0, 0], kind: 'ground' }],
  works: { as: 'signal', pins: { out: 'OUT', minus: 'GND' }, ohms: 50, volts: 10, source: '' },
});
item('test/supply', {
  props: { volts: number(5), milliamps: number(100) },
  pins: [{ id: '+', at: [0, 0], kind: 'rail', adjustable: { prop: 'volts', most: 'milliamps' } }, { id: '-', at: [0, 0], kind: 'ground' }],
});
const generator = (props: Record<string, string | number>): [string, Record<string, string | number>] => ['test/generator', props];
const supply = (volts: number, milliamps: number): [string, { volts: number; milliamps: number }] => ['test/supply', { volts, milliamps }];
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const nano = (value: number): [string, { nanofarads: number }] => ['generic/capacitor-ceramic', { nanofarads: value }];

/** The voltage at every moment of a time. */
function line(b: Bench, end: End, seconds: number): { times: number[]; volts: number[] } {
  b.run(1e-9);
  const trace = b.record([end]);
  b.run(seconds);
  const all = Array.from({ length: trace.length }, (_, i) => i);
  return { times: all.map((i) => trace.time(i)), volts: all.map((i) => trace.volts(0, i)) };
}

describe('a signal generator', () => {
  it('draws a sine through its own 50 Ω', () => {
    const b = wire({ g: generator({ hertz: 1000, volts: 2, middle: 1 }), r: ohms(50) }, ['g:OUT r:1', 'r:2 g:GND']);
    const { times, volts } = line(b, ['r', '1'], 0.003);
    times.forEach((t, i) => expect(volts[i]!).toBeCloseTo((1 + Math.sin(2 * Math.PI * 1000 * t)) / 2, 6));
    expect(volts.length).toBeGreaterThan(3 * 40);
    expect(b.look().volts('r', '1')).toBeCloseTo(0.5, 2);
    expect(b.still).toBe(false);
  });

  it('knows a square, a triangle and a saw', () => {
    const at = (shape: string, share: number) => {
      const b = wire({ g: generator({ shape, hertz: 100, volts: 4 }), r: ohms(1e6) }, ['g:OUT r:1', 'r:2 g:GND']);
      b.run(0.02 + share / 100);
      b.look();
      return b.look().volts('r', '1')!;
    };
    expect(at('square', 0.25)).toBeCloseTo(2, 3);
    expect(at('square', 0.75)).toBeCloseTo(-2, 3);
    expect(at('triangle', 0.125)).toBeCloseTo(-1, 3);
    expect(at('triangle', 0.5)).toBeCloseTo(2, 3);
    expect(at('triangle', 0.75)).toBeCloseTo(0, 3);
    expect(at('saw', 0.25)).toBeCloseTo(-1, 3);
    expect(at('saw', 0.999)).toBeCloseTo(1.996, 3);
    expect(at('flat', 0.4)).toBeCloseTo(0, 3);
  });

  it('has no power left to do anything when it is only flat', () => {
    const b = wire({ g: generator({ shape: 'flat', middle: 3 }), r: ohms(1000) }, ['g:OUT r:1', 'r:2 g:GND']);
    b.run(0.01);
    expect(b.still).toBe(true);
    expect(b.look().volts('r', '1')).toBeCloseTo((3 * 1000) / 1050, 3);
  });

  it('loses at the corner of a filter what the formula and the sweep say', () => {
    const corner = 1 / (2 * Math.PI * 1650 * 100e-9);
    const b = wire({ g: generator({ hertz: corner, volts: 2 }), r: ohms(1600), c: nano(100) }, ['g:OUT r:1', 'r:2 c:1', 'c:2 g:GND']);
    b.run(5 / corner);
    const { volts } = line(b, ['c', '1'], 4 / corner);
    expect(Math.max(...volts) * Math.SQRT2).toBeCloseTo(1, 2);
    const sweep = b.sweep(['g', 'OUT'], [['c', '1']], null, [corner]);
    // Its 50 Ω are not on the way of a signal that starts at its output.
    expect(typeof sweep === 'object' && sweep.curves[0]!.times[0]).toBeCloseTo(1 / Math.hypot(1, 1600 / 1650), 2);
  });

  it('warns before it hurts a chip, and when it is asked for too much', () => {
    const rules = (props: Record<string, number>, to = 'u:A0') => {
      const { project, items } = build({ g: generator(props), u: 'arduino/uno-r3' }, [`g:OUT ${to}`, 'g:GND u:GND1']);
      return checkProject(project, items).map((f) => `${f.level} ${f.rule}`);
    };
    expect(rules({ volts: 4, middle: 0 })).toContain('danger below-zero');
    expect(rules({ volts: 4, middle: 2 })).toEqual([]);
    expect(rules({ volts: 8, middle: 4 })).toContain('danger too-many-volts');
    expect(rules({ volts: 20, middle: 5 })).toContain('caution signal-range');
  });

  it('is a source with a ground of its own', () => {
    const rules = (wires: string[]) => {
      const { project, items } = build({ g: generator({ volts: 2, middle: 1 }), u: 'arduino/uno-r3', r: ohms(1000) }, wires);
      return checkProject(project, items).map((f) => f.rule);
    };
    expect(rules(['g:OUT r:1', 'r:2 g:GND'])).toEqual([]);
    expect(rules(['g:OUT u:A0'])).toContain('no-common-ground');
  });

  it('gives no more volts than it can', () => {
    const b = wire({ g: generator({ shape: 'square', hertz: 10, volts: 20, middle: 6 }), r: ohms(1e6) }, ['g:OUT r:1', 'r:2 g:GND']);
    b.run(0.02);
    expect(b.look().volts('r', '1')).toBeCloseTo(10, 2);
  });

  it('keeps its beat when the circuit changes', () => {
    const parts = { g: generator({ shape: 'square', hertz: 10, volts: 2, middle: 1 }), r: ohms(1000) };
    const b = wire(parts, ['g:OUT r:1', 'r:2 g:GND']);
    b.run(0.07);
    b.setHands(new Map());
    b.look();
    b.run(0.01);
    expect(b.look().volts('r', '1')).toBeCloseTo(0, 3);
    b.run(0.03);
    b.look();
    expect(b.look().volts('r', '1')).toBeCloseTo((2 * 1000) / 1050, 3);
  });
});

describe('a supply that limits its current', () => {
  it('holds its voltage as long as it can', () => {
    const b = wire({ s: supply(5, 100), r: ohms(100) }, ['s:+ r:1', 'r:2 s:-']);
    b.run(0.001);
    const seen = b.look();
    expect(seen.volts('r', '1')).toBeCloseTo(5, 1);
    expect(seen.overloads).toEqual([]);
  });

  it('lets no more through than it was told, and says so', () => {
    const b = wire({ s: supply(5, 20), r: ohms(100) }, ['s:+ r:1', 'r:2 s:-']);
    b.run(0.001);
    const seen = b.look();
    expect(seen.volts('r', '1')).toBeCloseTo(2, 3);
    expect(seen.overloads).toEqual([{ kind: 'limited', uid: 's', pin: '+', value: expect.closeTo(2, 2), max: 5 }]);
    const light = wire({ s: supply(9, 15), l: 'generic/led-5mm' }, ['s:+ l:A', 'l:K s:-']);
    light.run(0.001);
    expect(light.look().light('l', 'A')).toBeCloseTo(0.015, 4);
    // It does the work of the resistor, as long as the limit is low enough.
    const rules = (milliamps: number) => {
      const { project, items } = build({ s: supply(9, milliamps), l: 'generic/led-5mm' }, ['s:+ l:A', 'l:K s:-']);
      return checkProject(project, items).map((f) => f.rule);
    };
    expect(rules(15)).toEqual([]);
    expect(rules(500)).toContain('led-no-resistor');
  });

  it('survives a short and a battery behind it', () => {
    const b = wire({ s: supply(12, 500), r: ohms(1) }, ['s:+ r:1', 'r:2 s:-', 's:+ s:-']);
    b.run(0.001);
    expect(b.look().short).toBeUndefined();
    const full = wire({ s: supply(5, 100), b: 'generic/battery-9v', r: ohms(100) }, ['s:+ r:1', 'r:2 b:+', 'b:- s:-']);
    full.run(0.001);
    expect(full.look().volts('s', '+')).toBeCloseTo(9, 1);
  });
});
