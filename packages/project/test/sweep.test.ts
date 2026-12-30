import { describe, expect, it } from 'vitest';
import { bandOf, Bench, decades, decibels, type Curve, type End, type Sweep } from '../src/index.ts';
import { build, load, made, wire } from './desk.ts';

const TI = 'texas-instruments/';
const uno = 'arduino/uno-r3';
const nine = 'generic/battery-9v';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const nano = (value: number): [string, { nanofarads: number }] => ['generic/capacitor-ceramic', { nanofarads: value }];
const both = { p: nine, n: nine };
const feed = (chip = 'a') => ['p:- n:+', `p:+ ${chip}:V+`, `n:- ${chip}:V-`];

function sweep(b: Bench, input: End, outputs: End[], black: End | null = null, hertz = decades(1, 1e6, 40)): Sweep {
  const s = b.sweep(input, outputs, black, hertz);
  if (typeof s === 'string') throw new Error(s);
  return s;
}
const one = (b: Bench, input: End, output: End, black: End | null = null, hertz?: number[]): Curve & { hertz: readonly number[] } => {
  const s = sweep(b, input, [output], black, hertz);
  return { ...s.curves[0]!, hertz: s.hertz };
};
/** The place in the list that is closest to this frequency. */
const near = (hertz: readonly number[], f: number) => hertz.reduce((best, h, i) => (Math.abs(Math.log(h / f)) < Math.abs(Math.log(hertz[best]! / f)) ? i : best), 0);

describe('signals of every frequency', () => {
  it('a resistor and a capacitor let the low ones through', () => {
    const b = wire({ u: uno, r: ohms(1600), c: nano(100) }, ['u:D9 r:1', 'r:2 c:1', 'c:2 u:GND1']);
    const c = one(b, ['r', '1'], ['r', '2']);
    const corner = 1 / (2 * Math.PI * 1600 * 100e-9);
    c.hertz.forEach((f, i) => {
      const x = f / corner;
      expect(c.times[i]! * Math.sqrt(1 + x * x)).toBeCloseTo(1, 2);
      expect(Math.abs(c.degrees[i]! + (Math.atan(x) * 180) / Math.PI)).toBeLessThan(0.2);
    });
    const band = bandOf(c.hertz, c.times)!;
    expect(band.from).toBeUndefined();
    expect(band.to! / corner).toBeCloseTo(1, 2);
    expect(decibels(band.top)).toBeCloseTo(0, 3);
  });

  it('turned round they let the high ones through, and two of each a piece in between', () => {
    const high = wire({ u: uno, r: ohms(1600), c: nano(100) }, ['u:D9 c:1', 'c:2 r:1', 'r:2 u:GND1']);
    const c = one(high, ['c', '1'], ['c', '2']);
    const corner = 1 / (2 * Math.PI * 1600 * 100e-9);
    expect(bandOf(c.hertz, c.times)!.from! / corner).toBeCloseTo(1, 2);
    expect(bandOf(c.hertz, c.times)!.to).toBeUndefined();
    expect(c.degrees[0]!).toBeCloseTo(90, 0);
    const middle = wire({ u: uno, r: ohms(1600), c: nano(1000), s: ohms(160_000), d: nano(1) }, ['u:D9 c:1', 'c:2 r:1', 'r:2 u:GND1', 'c:2 s:1', 's:2 d:1', 'd:2 u:GND2']);
    const m = one(middle, ['c', '1'], ['s', '2']);
    const band = bandOf(m.hertz, m.times)!;
    expect(band.from! / 99.5).toBeCloseTo(1, 0);
    expect(band.to! / 995).toBeCloseTo(1, 0);
  });

  it('needs no supply when the black lead says what ground is', () => {
    const b = wire({ r: ohms(1600), c: nano(100) }, ['r:2 c:1']);
    expect(b.sweep(['r', '1'], [['r', '2']], null, [1000])).toBe('groundless');
    const c = one(b, ['r', '1'], ['r', '2'], ['c', '2']);
    expect(bandOf(c.hertz, c.times)!.to! / 994.7).toBeCloseTo(1, 2);
  });

  it('says why it cannot answer', () => {
    const b = wire({ u: uno, r: ohms(1600), c: nano(100) }, ['u:D9 r:1', 'r:2 c:1', 'c:2 u:GND1']);
    expect(b.sweep(['u', 'GND2'], [['r', '2']], null, [1000])).toBe('same');
    expect(b.sweep(['r', '1'], [['r', '2']], ['u', 'D9'], [1000])).toBe('same');
    expect(b.sweep(['u', 'D3'], [['r', '2']], null, [1000])).toBe('loose');
    const short = wire({ u: uno, r: ohms(220) }, ['u:5V u:GND1', 'u:D9 r:1', 'r:2 u:GND2']);
    expect(short.sweep(['r', '1'], [['r', '2']], null, [1000])).toBe('unsettled');
  });

  it('a pin that nothing reaches stays silent', () => {
    const b = wire({ u: uno, r: ohms(1000), s: ohms(1000), x: ohms(1000) }, ['u:D9 r:1', 'r:2 u:GND1', 'u:D3 s:1', 's:2 x:1', 'x:2 u:GND2']);
    const c = one(b, ['r', '1'], ['x', '1']);
    expect(bandOf(c.hertz, c.times)).toBeUndefined();
  });

  it('a coil and a capacitor ring', () => {
    const b = wire({ u: uno, l: 'generic/inductor-100uh', c: nano(100), r: ohms(1000) }, ['u:D9 l:1', 'l:2 c:1', 'c:2 u:GND1', 'r:1 c:1', 'r:2 u:GND2']);
    const c = one(b, ['l', '1'], ['l', '2'], null, decades(1000, 1e6, 400));
    const at = 1 / (2 * Math.PI * Math.sqrt(100e-6 * 100e-9));
    const band = bandOf(c.hertz, c.times)!;
    expect(band.at / at).toBeCloseTo(1, 2);
    // As high as the resistor lets it ring: R / √(L / C), a little less for the wire of the coil.
    const root = Math.sqrt(100e-6 / 100e-9);
    expect(band.top / (1 / (root / 1000 + 0.28 / root))).toBeCloseTo(1, 1);
    expect(c.degrees[near(c.hertz, at)]! / -90).toBeCloseTo(1, 0);
  });

  it('the bench it looks at goes on as if nothing had happened', () => {
    const b = wire({ u: uno, r: ohms(1600), c: nano(100) }, ['u:D9 r:1', 'r:2 c:1', 'c:2 u:GND1']);
    b.setHands(new Map([['u', { pins: { D9: { duty: 0.5, hertz: 490 } } }]]));
    b.run(0.01);
    const before = [b.time, b.probe('c', '1', '2')];
    sweep(b, ['r', '1'], [['r', '2']]);
    expect([b.time, b.probe('c', '1', '2')]).toEqual(before);
  });
});

describe('the range it chooses', () => {
  const rc = (r: number, n: number) => wire({ u: uno, r: ohms(r), c: nano(n) }, ['u:D9 r:1', 'r:2 c:1', 'c:2 u:GND1']);
  const range = (b: Bench) => {
    const { hertz } = b.sweep(['r', '1'], [['r', '2']], null) as Sweep;
    return [hertz[0]!, hertz.at(-1)!];
  };

  it('shows at least four decades around where something happens', () => {
    expect(range(rc(1600, 100))).toEqual([10, 100_000]);
    expect(range(rc(1_000_000, 1000))).toEqual([0.1, 1000]);
  });

  it('and the usual ones where nothing does', () => {
    expect(range(wire({ u: uno, r: ohms(1000), s: ohms(1000) }, ['u:D9 r:1', 'r:2 s:1', 's:2 u:GND1']))).toEqual([1, 1e6]);
  });
});

describe('amplifiers at high frequencies', () => {
  it.each([
    ['lm358p', 700e3, 11],
    ['tl072cp', 5.25e6, 101],
    ['lm741cn', 1.17e6, 2],
  ] as const)('%s times its bandwidth is always the same', (id, speed, times) => {
    const [plus, minus, out] = id === 'lm741cn' ? ['IN+', 'IN-', 'OUT'] : id === 'lm358p' ? ['IN1+', 'IN1-', 'OUT1'] : ['1IN+', '1IN-', '1OUT'];
    const [up, down] = load(TI + id).pins.some((p) => p.id === 'V+') ? ['V+', 'V-'] : ['VCC+', 'VCC-'];
    const b = wire({ ...both, a: TI + id, g: ohms(1000), f: ohms(1000 * (times - 1)), i: ohms(10_000), l: ohms(10_000) }, ['p:- n:+', `p:+ a:${up}`, `n:- a:${down}`, `i:1 a:${plus}`, 'i:2 p:-', `a:${out} f:1`, `f:2 a:${minus}`, `g:1 a:${minus}`, 'g:2 p:-', `l:1 a:${out}`, 'l:2 p:-']);
    const s = sweep(b, ['i', '1'], [['a', out]], null, decades(10, 1e7, 40));
    const c = s.curves[0]!;
    const band = bandOf(s.hertz, c.times)!;
    expect(band.top / times).toBeCloseTo(1, 2);
    expect(band.to! / (speed / times)).toBeCloseTo(1, 1);
    expect(s.stuck).toEqual([]);
  });

  it('LM386N makes everything up to 300 kHz twenty times larger', () => {
    const b = wire({ b: nine, a: `${TI}lm386n`, i: ohms(10_000) }, ['b:+ a:VS', 'b:- a:GND', 'a:-INPUT b:-', 'i:1 a:+INPUT', 'i:2 b:-']);
    const s = sweep(b, ['i', '1'], [['a', 'VOUT']], null, decades(10, 1e7, 40));
    const band = bandOf(s.hertz, s.curves[0]!.times)!;
    expect(band.top).toBeCloseTo(20, 1);
    expect(band.to! / 300e3).toBeCloseTo(1, 1);
    expect(s.gaps).toEqual([{ uid: 'a', what: 'noise' }]);
  });

  it('a filter of the second order falls twice as steeply', () => {
    // Two equal resistors, one capacitor twice the other: no ringing, half the power at the corner. The large one holds the input while no signal comes.
    const b = wire({ ...both, a: `${TI}tl072cp`, r: ohms(10_000), s: ohms(10_000), c: nano(20), d: nano(10), i: ohms(100_000) }, ['p:- n:+', 'p:+ a:VCC+', 'n:- a:VCC-', 'r:2 s:1', 's:2 a:1IN+', 'd:1 a:1IN+', 'd:2 p:-', 'c:1 r:2', 'c:2 a:1OUT', 'a:1OUT a:1IN-', 'i:1 r:1', 'i:2 p:-']);
    const c = one(b, ['r', '1'], ['a', '1OUT'], null, decades(1, 1e5, 40));
    const corner = 1 / (2 * Math.PI * 10_000 * Math.sqrt(20e-9 * 10e-9));
    for (const f of [100, corner, 10 * corner]) {
      const i = near(c.hertz, f);
      expect(c.times[i]! * Math.sqrt(1 + (c.hertz[i]! / corner) ** 4)).toBeCloseTo(1, 1);
    }
    expect(decibels(c.times[near(c.hertz, 10 * corner)]!)).toBeCloseTo(-40, 0);
  });

  it('tells which one cannot move', () => {
    const b = wire({ ...both, a: `${TI}lm358p`, i: ohms(10_000), l: ohms(10_000) }, [...feed(), 'i:1 p:+', 'i:2 a:IN1+', 'a:IN1- p:-', 'a:OUT1 l:1', 'l:2 p:-']);
    const s = sweep(b, ['a', 'IN1+'], [['a', 'OUT1']]);
    expect(s.stuck).toEqual(['a']);
    expect(Math.max(...s.curves[0]!.times)).toBeLessThan(0.1);
  });

  it('a transistor amplifies as the formula says', () => {
    // 4.7 kΩ at the collector, 1 kΩ at the emitter: about 4.7 times and upside down.
    const b = wire({ b: nine, t: 'onsemi/2n3904', x: ohms(47_000), y: ohms(10_000), c: ohms(4700), e: ohms(1000), k: nano(1000) }, ['b:+ x:1', 'x:2 t:B', 'y:1 t:B', 'y:2 b:-', 'b:+ c:1', 'c:2 t:C', 't:E e:1', 'e:2 b:-', 'k:2 t:B']);
    const c = one(b, ['k', '1'], ['t', 'C'], null, decades(1, 1e5, 20));
    const i = near(c.hertz, 10_000);
    const amps = b.rest().volts('e', '1')! / 1000;
    expect(c.times[i]! / (4700 / (1000 + 0.026 / amps))).toBeCloseTo(1, 1);
    expect(Math.abs(c.degrees[i]!)).toBeCloseTo(180, 0);
    // The capacitor in front of it holds the low ones back.
    expect(bandOf(c.hertz, c.times)!.from!).toBeGreaterThan(5);
  });
});

describe('noise', () => {
  it('a resistor hisses as Nyquist worked out, 4 nV/√Hz for each root of a kiloohm', () => {
    const b = wire({ u: uno, r: ohms(1000), s: ohms(100_000) }, ['u:D9 r:1', 'r:2 s:1', 's:2 u:GND1']);
    // The signal source holds one end, so both resistors lie side by side.
    const c = one(b, ['r', '1'], ['r', '2']);
    expect(c.noise[0]! / Math.sqrt(4 * 1.380649e-23 * 298.15 * (1e8 / 101_000))).toBeCloseTo(1, 3);
    expect(c.noise[0]! * 1e9).toBeCloseTo(4.04, 1);
    expect(c.makers.map((m) => m.uid)).toEqual(['r', 's']);
    expect(c.makers[0]!.share).toBeCloseTo(0.99, 2);
  });

  it('a capacitor lets only so much of it through, whatever the resistor: √(kT / C)', () => {
    for (const r of [1000, 100_000]) {
      const b = wire({ u: uno, r: ohms(r), c: nano(1) }, ['u:D9 r:1', 'r:2 c:1', 'c:2 u:GND1']);
      const c = one(b, ['r', '1'], ['r', '2'], null, decades(1, 1e9, 40));
      expect(c.hum / Math.sqrt((1.380649e-23 * 298.15) / 1e-9)).toBeCloseTo(1, 1);
    }
  });

  it('an amplifier adds its own, as many times larger as the signal', () => {
    const parts = { ...both, a: `${TI}lm358p`, g: ohms(100), f: ohms(9900), i: ohms(100) };
    const b = wire(parts, [...feed(), 'i:1 a:IN1+', 'i:2 p:-', 'a:OUT1 f:1', 'f:2 a:IN1-', 'g:1 a:IN1-', 'g:2 p:-']);
    const c = one(b, ['i', '1'], ['a', 'OUT1'], null, decades(10, 1e4, 20));
    const heat = 4 * 1.380649e-23 * 298.15;
    const all = Math.sqrt((100 * 40e-9) ** 2 + heat * 100 * 99 ** 2 + heat * 9900);
    expect(c.noise[0]! / all).toBeCloseTo(1, 2);
    expect(c.makers[0]!.uid).toBe('a');
  });

  it('a junction hisses with the current through it', () => {
    const b = wire({ b: nine, r: ohms(10_000), d: 'vishay/1n4148' }, ['b:+ r:1', 'r:2 d:A', 'd:K b:-']);
    const { project, items } = build({ b: nine }, []);
    expect(new Bench(project, items).sweep(['b', '+'], [['b', '+']], null, [1000])).not.toBe('unsettled');
    const c = one(b, ['r', '1'], ['d', 'A'], null, [1000, 2000]);
    const amps = (9 - b.rest().volts('d', 'A')!) / 10_000;
    const slope = 0.052 / amps;
    const way = (slope * 10_000) / (slope + 10_000);
    expect(c.noise[0]! / (way * Math.sqrt(2 * 1.602176634e-19 * amps + (4 * 1.380649e-23 * 298.15) / 10_000))).toBeCloseTo(1, 2);
  });
});

it('a circuit with many parts takes no time to speak of', () => {
  const chain = Array.from({ length: 60 }, (_, i) => i);
  const parts = { u: uno, ...Object.fromEntries(chain.flatMap((i) => [[`r${i}`, ohms(1000)], [`c${i}`, nano(10)]])) };
  const b = wire(parts, chain.flatMap((i) => [i ? `r${i}:1 r${i - 1}:2` : 'u:D9 r0:1', `r${i}:2 c${i}:1`, `c${i}:2 u:GND1`]));
  const start = performance.now();
  sweep(b, ['r0', '1'], [['r59', '2']], null, decades(0.1, 1e7, 20));
  // It takes a fifth of a second. The limit leaves room for a computer that is busy.
  expect(performance.now() - start).toBeLessThan(3000);
  made.clear();
});

describe('real parts, which are never exactly what is printed on them', () => {
  it('moves a divider as far as the worst case by hand', () => {
    const b = wire({ u: uno, r: ohms(1000), s: ohms(2000) }, ['u:5V r:1', 'r:2 s:1', 's:2 u:GND1']);
    const [s] = b.spread([['r', '2']], null);
    const volts = (r: number, t: number) => (5 * t) / (r + t);
    expect(s!.value).toBeCloseTo(volts(1000, 2000), 2);
    expect(s!.low).toBeCloseTo(volts(1050, 1900), 2);
    expect(s!.high).toBeCloseTo(volts(950, 2100), 2);
    expect(['r', 's']).toContain(s!.most);
  });

  it('knows a voltage that no part can move, and a pin that hangs on nothing', () => {
    const b = wire({ u: uno, r: ohms(1000) }, ['u:5V r:1', 'r:2 u:GND1']);
    const [fixed, loose] = b.spread([['r', '1'], ['u', 'D3']], null);
    expect(fixed!.high - fixed!.low).toBeLessThan(1e-3);
    expect(fixed!.most).toBeUndefined();
    expect(loose).toBeUndefined();
  });

  it('leaves the circuit itself as it was', () => {
    const b = wire({ u: uno, r: ohms(1000), s: ohms(2000) }, ['u:5V r:1', 'r:2 s:1', 's:2 u:GND1']);
    const before = b.look().volts('r', '2');
    b.spread([['r', '2']], null);
    expect(b.look().volts('r', '2')).toBe(before);
  });

  it('moves the corner of a filter by what its resistor and its capacitor may be off', () => {
    const b = wire({ u: uno, r: ohms(1600), c: nano(100) }, ['u:D9 r:1', 'r:2 c:1', 'c:2 u:GND1']);
    const s = sweep(b, ['r', '1'], [['r', '2']]);
    const [fan] = b.sweepSpread(['r', '1'], [['r', '2']], null, s);
    const corner = 1 / (2 * Math.PI * 1600 * 100e-9);
    expect(fan!.to![0] / (corner / (1.05 * 1.1))).toBeCloseTo(1, 2);
    expect(fan!.to![1] / (corner * 1.05 * 1.1)).toBeCloseTo(1, 2);
    expect(fan!.from).toBeUndefined();
    expect(fan!.most).toBe('c');
    s.curves[0]!.times.forEach((t, i) => {
      expect(fan!.low[i]!).toBeLessThanOrEqual(t);
      expect(fan!.high[i]!).toBeGreaterThanOrEqual(t);
    });
  });
});
