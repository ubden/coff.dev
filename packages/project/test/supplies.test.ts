import { describe, expect, it } from 'vitest';
import { Bench, type Placed } from '../src/index.ts';
import { build, wire } from './desk.ts';

const r = (ohms: number): [string, Placed['props']] => ['generic/resistor', { ohms }];
const lab = (volts: number, milliamps = 5000): [string, Placed['props']] => ['korad/ka3005d', { volts, milliamps }];
const seen = (b: Bench, seconds = 0.005) => {
  b.run(seconds);
  return b.look();
};

describe('supplies', () => {
  it('of the lab show their volts with nothing to feed', () => {
    const s = seen(wire({ a: lab(5), b: lab(9), r: r(120), l: r(470) }, ['a:+ r:1', 'b:+ l:1', 'a:- b:-']));
    expect([s.settled, s.volts('r', '2'), s.volts('l', '2')].map((x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : x))).toEqual([true, 5, 9]);
  });

  it('of the lab stop at their current', () => {
    const s = seen(wire({ a: lab(5, 100), l: r(10) }, ['a:+ l:1', 'l:2 a:-']));
    expect(s.amps('l', '1') * 1000).toBeCloseTo(100, 1);
    expect(s.volts('a', '+')).toBeCloseTo(1, 3);
  });

  it('keep a part open that light has opened, after the light is gone', () => {
    const b = wire({ a: lab(5), b: lab(9), t: 'fairchild/4n39', k: 'generic/push-button-6mm', r: r(120), l: r(470) }, ['a:+ r:1', 'r:2 t:A', 't:K k:1', 'k:3 a:-', 'b:+ l:1', 'l:2 t:ANODE', 't:CATHODE b:-']);
    const loads = [[], [0], []].map((closed) => {
      b.setHands(new Map([['k', { closed }]]));
      return Math.round(seen(b).amps('l', '1') * 1000);
    });
    expect(loads).toEqual([0, 17, 17]);
  });

  it('on a module show their volts on a pin that feeds nothing', () => {
    const { project, items } = build({ a: lab(5), m: 'adafruit/adxl345-breakout' }, ['a:+ m:VIN', 'a:- m:GND']);
    const s = seen(new Bench(project, items, new Map(), undefined, { touched: new Set(['m 3Vo']) }));
    expect(s.volts('m', '3Vo')).toBeCloseTo(3.3, 2);
  });
});

describe('a bridge of diodes', () => {
  it('has volts behind it in every moment, also while all of them are shut', () => {
    const b = wire({ s: ['uni-t/utg932e', { shape: 'sine', hertz: 50, volts: 20 }], g: 'vishay/w06g', c: ['generic/capacitor-electrolytic', { microfarads: 100 }], l: r(1000) }, ['s:CH1 g:AC1', 's:GND1 g:AC2', 'g:+ c:+', 'g:- c:-', 'g:+ l:1', 'g:- l:2']);
    seen(b, 0.2);
    for (let i = 0; i < 24; i++) {
      const s = seen(b, 0.001);
      const volts = (s.volts('l', '1') ?? NaN) - (s.volts('l', '2') ?? NaN);
      expect(volts).toBeGreaterThan(6.5);
      expect(volts).toBeCloseTo(s.amps('l', '1') * 1000, 1);
      expect(b.probe('g', '+', '-')).toBeCloseTo(volts, 0);
    }
  });
});
