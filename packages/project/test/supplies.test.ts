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

describe('a converter with a coil', () => {
  it('that gives less than comes in takes less current too', () => {
    const s = seen(wire({ a: lab(12), m: ['generic/lm2596-module', { volts: 5 }], l: r(10) }, ['a:+ m:IN+', 'a:- m:IN-', 'm:OUT+ l:1', 'l:2 m:OUT-']));
    expect(s.volts('m', 'OUT+')).toBeCloseTo(5, 1);
    expect(s.amps('l', '1')).toBeCloseTo(0.5, 2);
    // 2.5 W go out, a fifth is lost on the way.
    expect(-s.amps('a', '+')).toBeCloseTo(2.5 / 0.8 / 12, 2);
  });

  it('is off while its enable leg is at ground, and works with nothing on it', () => {
    const b = wire({ a: lab(12), m: 'pololu/d24v50f5', k: 'generic/push-button-6mm', l: r(10) }, ['a:+ m:VIN', 'a:- m:GND1', 'm:OUT l:1', 'l:2 m:GND2', 'm:EN k:1', 'k:3 m:GND1']);
    const volts = [[], [0], []].map((closed) => {
      b.setHands(new Map([['k', { closed }]]));
      return Math.round(seen(b).volts('l', '1')! * 10) / 10;
    });
    expect(volts).toEqual([5, 0, 5]);
  });

  it('whose input is cut off comes to rest at nothing, also with a relay behind it', () => {
    const b = wire({ a: 'mean-well/gst25a12-p1j', s: 'generic/toggle-switch', m: 'generic/lm2596-module', l: 'joy-it/ky-019' }, ['a:+ s:2', 's:1 m:IN+', 'a:- m:IN-', 'm:OUT+ l:+', 'm:OUT+ l:S', 'm:OUT- l:-']);
    for (const on of [true, false, true, false]) {
      b.setHands(new Map([['s', { closed: on ? [] : [0] }]]));
      const s = seen(b, 0.02);
      expect(s.settled).toBe(true);
      expect(s.volts('m', 'OUT+')).toBeCloseTo(on ? 5 : 0, 1);
    }
  });

  it('that gives more than comes in takes more current, and gives up when too little comes', () => {
    const { project, items } = build({ a: lab(3.7), m: 'generic/lm2596-module', l: r(50) }, ['a:+ m:IN+', 'a:- m:IN-', 'm:OUT+ l:1', 'l:2 m:OUT-']);
    const module = items.get('generic/lm2596-module')!;
    const up = { ...module, limits: { supplyVoltsMin: { ...module.limits.supplyVoltsMin!, value: 2 } }, pins: module.pins.map((p) => (p.kind === 'rail' ? { ...p, converts: 'up' as const } : p)) };
    const at = (volts: number) => {
      const own = { ...project, items: project.items.map((p) => (p.uid === 'a' ? { ...p, props: { ...p.props, volts } } : p)) };
      const s = seen(new Bench(own, new Map(items).set(module.id, up)));
      return [s.volts('m', 'OUT+')!, -s.amps('a', '+')] as const;
    };
    const [volts, amps] = at(3.7);
    expect(volts).toBeCloseTo(5, 1);
    expect(amps).toBeCloseTo((volts * volts) / 50 / 0.9 / 3.7, 2);
    expect(at(1)[0]).toBeLessThan(0.8);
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

describe('a relay with a described behaviour', () => {
  it('moves its contacts once, also when they are listed', () => {
    const module = build({ m: 'sunfounder/relay-module' }, []).items.get('sunfounder/relay-module')!;
    const { project, items } = build({ a: lab(5), m: 'sunfounder/relay-module', n: r(1000), c: r(1000) }, ['a:+ m:VCC', 'a:- m:GND', 'a:+ m:COM', 'm:NO n:1', 'n:2 a:-', 'm:NC c:1', 'c:2 a:-']);
    const both = new Map(items).set(module.id, { ...module, contacts: [['COM', 'NC'], ['COM', 'NO']] });
    // Nothing at SIG: the relay rests.
    const s = seen(new Bench(project, both), 0.05);
    expect([s.volts('n', '1'), s.volts('c', '1')].map((v) => Math.round(v!))).toEqual([0, 5]);
  });
});
