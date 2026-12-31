import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import type { Placed } from '../src/index.ts';
import { Desk, load, made, wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const generator = 'uni-t/utg932e';
const r = (ohms: number): [string, Placed['props']] => ['generic/resistor', { ohms }];
const limits = (all: Record<string, number>) => Object.fromEntries(Object.entries(all).map(([k, value]) => [k, { value, source: 'x' }]));
/** A part that only exists here. */
function part(name: string, legs: string[], more: object, numbers: Record<string, number>): string {
  const id = `test/${name}`;
  const pins = legs.map((l) => ({ id: l.split('=')[0]!, kind: 'passive', at: [0, 0], ...(l.includes('=') && { functions: l.split('=')[1]!.split('+') }) }));
  made.set(id, { ...load('vishay/1n4007'), id, pins, limits: limits(numbers), ...more } as unknown as Item);
  return id;
}
const scr = part('scr', ['K', 'A', 'G'], { works: { as: 'thyristor', pins: { gate: 'G', anode: 'A', cathode: 'K' }, source: 'x' } }, { forwardVolts: 1.5, forwardMilliamps: 4000, gateVolts: 0.7, gateMilliamps: 0.2, holdMilliamps: 3, switchMilliampsMax: 100 });
const triac = part('triac', ['MT1', 'MT2', 'G'], { works: { as: 'thyristor', pins: { gate: 'G', anode: 'MT2', cathode: 'MT1' }, both: true, source: 'x' } }, { forwardVolts: 1.4, forwardMilliamps: 5000, gateVolts: 0.7, gateMilliamps: 5, holdMilliamps: 5 });
const bridge = part('bridge', ['+', 'AC1', 'AC2', '-'], { diodes: [['AC1', '+'], ['AC2', '+'], ['-', 'AC1'], ['-', 'AC2']] }, { forwardVolts: 1, forwardMilliamps: 1000, forwardMilliampsMax: 100 });

describe('thyristors and triacs', () => {
  it('a thyristor stays open after a short pulse until its current ends', () => {
    const d = new Desk(wire({ u: uno, t: scr, l: r(220), g: r(1000), b: ['generic/push-button-6mm', undefined] }, ['u:5V l:1', 'l:2 b:1', 'b:3 t:A', 't:K u:GND1', 'u:D8 g:1', 'g:2 t:G']));
    const press = (closed: number[], pin: 'high' | 'low') => {
      d.bench.setHands(new Map([['u', { pins: { D8: pin } }], ['b', { closed }]]));
      d.bench.run(0.001);
      d.bench.look();
      return d.bench.look().amps('t', 'A')! * 1000;
    };
    expect(press([0], 'low')).toBeCloseTo(0, 3);
    expect(press([0], 'high')).toBeGreaterThan(17);
    expect(press([0], 'low')).toBeGreaterThan(17);
    expect(press([], 'low')).toBeCloseTo(0, 3);
    expect(press([0], 'low')).toBeCloseTo(0, 3);
  });

  it('it closes by itself where the current is too small to hold it', () => {
    const d = new Desk(wire({ u: uno, t: scr, l: r(4700), g: r(1000) }, ['u:5V l:1', 'l:2 t:A', 't:K u:GND1', 'u:D8 g:1', 'g:2 t:G']));
    expect(d.set({ D8: 'high' }).amps('t', 'A')! * 1000).toBeCloseTo(0.92, 1);
    expect(d.set({ D8: 'low' }).amps('t', 'A')! * 1000).toBeCloseTo(0, 3);
  });

  it('it does not open with too little current at the gate, or the wrong way round', () => {
    const weak = new Desk(wire({ u: uno, t: scr, l: r(220), g: r(100_000) }, ['u:5V l:1', 'l:2 t:A', 't:K u:GND1', 'u:D8 g:1', 'g:2 t:G']));
    expect(weak.set({ D8: 'high' }).amps('t', 'A')! * 1000).toBeCloseTo(0, 2);
    const turned = new Desk(wire({ u: uno, t: scr, l: r(220), g: r(1000) }, ['u:5V l:1', 'l:2 t:K', 't:A u:GND1', 'u:D8 g:1', 'g:2 t:G']));
    expect(Math.abs(turned.set({ D8: 'high' }).amps('t', 'A')! * 1000)).toBeLessThan(0.1);
  });

  it('a triac passes both halves of a wave and closes where they meet', () => {
    const on = (pin: 'high' | 'low') => {
      const d = new Desk(wire({ u: uno, s: [generator, { shape: 'sine', hertz: 50, volts: 20 }], t: triac, l: r(1000), g: r(330) }, ['s:CH1 l:1', 'l:2 t:MT2', 't:MT1 u:GND1', 's:GND1 u:GND1', 'u:D8 g:1', 'g:2 t:G']));
      d.set({ D8: pin }, 0.02);
      const seen: number[] = [];
      for (let i = 0; i < 100; i++) seen.push((d.bench.run(0.0004), d.bench.probe('t', 'MT2', 'MT1') ?? 0));
      return [Math.min(...seen), Math.max(...seen)];
    };
    const [low, high] = on('high');
    expect(high).toBeLessThan(2);
    expect(low).toBeGreaterThan(-2);
    expect(high).toBeGreaterThan(0.7);
    expect(low).toBeLessThan(-0.7);
    const [under, over] = on('low');
    expect(over).toBeGreaterThan(8);
    expect(under).toBeLessThan(-8);
  });
});

describe('a part with resistors of its own', () => {
  it('lights its lamps with the current that they allow', () => {
    const lamps = part('lamps', ['G=PWM', 'R=PWM', 'GND'], { category: 'module', resistors: [['G', '.g', 330], ['R', '.r', 330]], leds: [['.g', 'GND'], ['.r', 'GND']] }, { forwardVolts: 2, forwardMilliampsMax: 20 });
    const d = new Desk(wire({ u: uno, m: lamps }, ['u:GND1 m:GND', 'u:D8 m:G', 'u:D9 m:R']));
    const s = d.set({ D8: 'high', D9: 'low' });
    expect(s.light('m', 'G')! * 1000).toBeCloseTo(8.4, 0);
    expect(s.light('m', 'R')! * 1000).toBeCloseTo(0, 3);
    expect(s.amps('m', 'G')).toBeCloseTo(s.light('m', 'G')!, 5);
    expect(s.overloads).toEqual([]);
    const strong = new Desk(wire({ p: 'generic/battery-9v', m: lamps }, ['p:- m:GND', 'p:+ m:G'])).set({});
    expect(strong.overloads.map((o) => [o.kind, o.pin])).toContainEqual(['light', 'G']);
  });

  it('a traffic light takes the current that its board allows', () => {
    const s = new Desk(wire({ u: uno, m: 'generic/traffic-light-module' }, ['u:GND1 m:GND', 'u:D8 m:G', 'u:D9 m:Y', 'u:D10 m:R'])).set({ D8: 'high', D9: 'low', D10: 'high' });
    expect(s.light('m', 'G')! * 1000).toBeGreaterThan(11);
    expect(s.light('m', 'R')! * 1000).toBeLessThan(15);
    expect(s.light('m', 'Y')! * 1000).toBeCloseTo(0, 3);
    expect(s.overloads).toEqual([]);
  });

  it('a button holds its pin down by itself', () => {
    const button = part('button', ['SIG', 'VCC', 'GND'], { category: 'switch', resistors: [['SIG', 'GND', 10_000]], contacts: [['SIG', 'VCC']] }, {});
    const b = wire({ u: uno, m: button }, ['u:GND1 m:GND', 'u:5V m:VCC', 'u:D8 m:SIG']);
    const press = (closed: number[]) => (b.setHands(new Map([['m', { closed }]])), b.run(0.001), b.look().volts('m', 'SIG'));
    expect(press([])).toBeCloseTo(0, 2);
    expect(press([0])).toBeCloseTo(5, 1);
  });
});

describe('light that carries a signal', () => {
  it('every channel follows its own light', () => {
    const two = part('coupler', ['A1', 'K1', 'A2', 'K2', 'E1', 'C1=SINK', 'E2', 'C2=SINK'], { leds: [['A1', 'K1'], ['A2', 'K2']], contacts: [['C1', 'E1'], ['C2', 'E2']] }, { forwardVolts: 1.2, forwardMilliampsMax: 50, transferPercent: 100 });
    const d = new Desk(wire({ u: uno, o: two, a: r(330), b: r(330), x: r(10_000), y: r(10_000) }, ['u:D8 a:1', 'a:2 o:A1', 'u:D9 b:1', 'b:2 o:A2', 'o:K1 u:GND1', 'o:K2 u:GND1', 'u:5V x:1', 'x:2 o:C1', 'u:5V y:1', 'y:2 o:C2', 'o:E1 u:GND2', 'o:E2 u:GND2']));
    const s = d.set({ D8: 'high', D9: 'low' });
    expect(s.volts('o', 'C1')).toBeLessThan(0.3);
    expect(s.volts('o', 'C2')).toBeGreaterThan(4.9);
    const t = d.set({ D8: 'low', D9: 'high' });
    expect(t.volts('o', 'C1')).toBeGreaterThan(4.9);
    expect(t.volts('o', 'C2')).toBeLessThan(0.3);
  });

  it('two lights back to back see either direction', () => {
    const both = part('ac', ['1', '2', 'E', 'C=SINK'], { leds: [['1', '2'], ['2', '1']], contacts: [['C', 'E']] }, { forwardVolts: 1.2, forwardMilliampsMax: 50, transferPercent: 100 });
    for (const [a, b] of [['1', '2'], ['2', '1']]) {
      const s = new Desk(wire({ u: uno, o: both, a: r(330), x: r(10_000) }, ['u:5V a:1', `a:2 o:${a}`, `o:${b} u:GND1`, 'u:5V x:1', 'x:2 o:C', 'o:E u:GND2'])).set({});
      expect(s.volts('o', 'C')).toBeLessThan(0.3);
    }
  });

  it('a light opens a triac, which then stays open', () => {
    const moc = part('moc', ['A', 'K', 'MT1', 'MT2'], { leds: [['A', 'K']], works: { as: 'thyristor', pins: { anode: 'MT2', cathode: 'MT1' }, both: true, source: 'x' } }, { forwardVolts: 1.2, forwardMilliampsMax: 60, gateMilliamps: 8, holdMilliamps: 0.1 });
    const d = new Desk(wire({ u: uno, o: moc, a: r(270), l: r(1000), p: 'generic/battery-9v' }, ['u:D8 a:1', 'a:2 o:A', 'o:K u:GND1', 'p:+ l:1', 'l:2 o:MT2', 'o:MT1 p:-', 'p:- u:GND2']));
    expect(d.set({ D8: 'low' }).amps('o', 'MT2')! * 1000).toBeCloseTo(0, 3);
    expect(d.set({ D8: 'high' }).amps('o', 'MT2')! * 1000).toBeGreaterThan(7);
    expect(d.set({ D8: 'low' }).amps('o', 'MT2')! * 1000).toBeGreaterThan(7);
  });
});

describe('several diodes in one case', () => {
  it('a bridge gives plus at + whichever way it is fed', () => {
    for (const [a, b] of [['AC1', 'AC2'], ['AC2', 'AC1']]) {
      const s = new Desk(wire({ p: 'generic/battery-aa-4', d: bridge, l: r(1000) }, [`p:+ d:${a}`, `p:- d:${b}`, 'd:+ l:1', 'l:2 d:-'])).set({});
      const volts = s.volts('l', '1')! - s.volts('l', '2')!;
      expect(volts).toBeGreaterThan(4);
      expect(volts).toBeLessThan(5.4);
      expect(s.overloads).toEqual([]);
    }
    const heavy = new Desk(wire({ p: 'generic/battery-aa-4', d: bridge, l: r(10) }, ['p:+ d:AC1', 'p:- d:AC2', 'd:+ l:1', 'l:2 d:-'])).set({});
    expect(heavy.overloads.filter((o) => o.uid === 'd').map((o) => o.kind)).toContain('switch');
  });
});

describe('field effect transistors that are open by themselves', () => {
  const jfet = part('jfet', ['D=SINK', 'S', 'G=GATE'], {}, { openMilliamps: 10, closeVolts: 4 });
  it('follows the square law', () => {
    const at = (gate: string) => new Desk(wire({ p: 'generic/battery-9v', n: 'generic/battery-aa-4', q: jfet, l: r(100), a: r(10_000), b: r(10_000) }, ['p:+ l:1', 'l:2 q:D', 'q:S p:-', 'n:+ p:-', 'n:- a:1', 'a:2 b:1', 'b:2 p:-', `q:G ${gate}`])).set({}).amps('q', 'D')! * 1000;
    expect(at('p:-')).toBeCloseTo(10, 1);
    // Half of the 6 V of the battery: 10 mA × (1 − 3/4)².
    expect(at('a:2')).toBeCloseTo(0.625, 1);
    expect(at('n:-')).toBeCloseTo(0, 3);
  });
});
