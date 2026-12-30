import { describe, expect, it } from 'vitest';
import type { AllHands, Bench } from '../src/index.ts';
import { wire as build } from './desk.ts';

const uno = 'arduino/uno-r3';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const nano = (value: number): [string, { nanofarads: number }] => ['generic/capacitor-ceramic', { nanofarads: value }];
const pins = (d: Record<string, unknown>): AllHands => new Map([['u', { pins: d }]]) as AllHands;
/** The coil of the catalogue: 100 µH, and the wire it is made of. */
const COIL = 'generic/inductor-100uh';
const [HENRIES, WIRE] = [100e-6, 0.28];
function wire(parts: Parameters<typeof build>[0], wires: string[], hands?: AllHands): Bench {
  const b = build(parts, wires);
  if (hands) b.setHands(hands);
  return b;
}
/** The highest and the lowest voltage of a pin during some seconds. */
function span(b: Bench, uid: string, pin: string, seconds: number): [low: number, high: number] {
  const trace = b.record([[uid, pin]]);
  b.run(seconds);
  const all = Array.from({ length: trace.length }, (_, i) => trace.volts(0, i));
  return [Math.min(...all), Math.max(...all)];
}

describe('a coil over time', () => {
  it('lets the current grow, and keeps it for a moment', () => {
    const b = wire({ u: uno, l: COIL, r: ohms(10) }, ['u:5V l:1', 'l:2 r:1', 'r:2 u:GND1']);
    const [resistance, seconds] = [10 + WIRE + 0.05, 5e-6];
    b.run(seconds);
    b.look();
    b.run(1e-9);
    expect(b.look().amps('r', '1') / ((5 / resistance) * (1 - Math.exp((-seconds * resistance) / HENRIES)))).toBeCloseTo(1, 1);
    b.run(1e-3);
    b.look();
    b.run(1e-4);
    const now = b.look();
    expect(now.amps('r', '1')).toBeCloseTo(5 / resistance, 3);
    expect(b.still).toBe(true);
    // Only its wire gets warm.
    expect(now.watts('l')).toBeCloseTo((5 / resistance) ** 2 * WIRE, 3);
  });

  it('swings with a capacitor at the speed of the formula', () => {
    const b = wire({ u: uno, r: ohms(100), l: COIL, c: nano(100) }, ['u:D9 r:1', 'r:2 l:1', 'l:1 c:1', 'l:2 u:GND1', 'c:2 u:GND2'], pins({ D9: 'high' }));
    b.run(1e-3);
    b.setHands(new Map());
    const trace = b.record([['c', '1']]);
    b.run(1e-4);
    const ups: number[] = [];
    for (let i = 1; i < trace.length; i++) if (trace.volts(0, i - 1) < 0 && trace.volts(0, i) >= 0) ups.push(trace.time(i));
    const turn = 2 * Math.PI * Math.sqrt(HENRIES * 100e-9);
    expect(ups.length).toBeGreaterThan(4);
    expect((ups.at(-1)! - ups[0]!) / (ups.length - 1) / turn).toBeCloseTo(1, 1);
  });

  it('kicks when its current is cut, and a diode catches that', () => {
    const parts = { u: uno, l: COIL, r: ohms(100), g: ohms(220), q: 'onsemi/2n3904' };
    const wires = ['u:5V r:1', 'r:2 l:1', 'l:2 q:C', 'q:E u:GND1', 'u:D9 g:1', 'g:2 q:B'];
    const cut = (more: Record<string, string> = {}, extra: string[] = []) => {
      const b = wire({ ...parts, ...more }, [...wires, ...extra], pins({ D9: 'high' }));
      b.run(1e-3);
      b.setHands(pins({ D9: 'low' }));
      return span(b, 'l', '2', 1e-4)[1];
    };
    expect(cut()).toBeGreaterThan(40);
    expect(cut({ d: 'vishay/1n4148' }, ['d:A l:2', 'd:K u:5V'])).toBeLessThan(6.5);
  });

  it('makes more volts than it gets', () => {
    const b = wire(
      { u: uno, l: COIL, g: ohms(220), q: 'onsemi/2n3904', d: 'vishay/1n4148', c: ['generic/capacitor-electrolytic', { microfarads: 10 }], r: ohms(1000) },
      ['u:5V l:1', 'l:2 q:C', 'q:E u:GND1', 'u:D9 g:1', 'g:2 q:B', 'l:2 d:A', 'd:K c:+', 'c:- u:GND2', 'r:1 c:+', 'r:2 u:GND3'],
      pins({ D9: { duty: 0.5, hertz: 62_500 } }),
    );
    b.run(0.02);
    b.look();
    b.run(1e-3);
    const { volts } = b.look();
    // Twice the supply less the two junctions would be the least; with little load it goes higher.
    expect(volts('c', '+')).toBeGreaterThan(8);
    expect(volts('c', '+')).toBeLessThan(40);
  });
});
