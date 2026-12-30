import { describe, expect, it } from 'vitest';
import { Bench, type Hands } from '../src/index.ts';
import { build, Desk, wire } from './desk.ts';

const TI = 'texas-instruments/';
const uno = 'arduino/uno-r3';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const farads = (value: number): [string, { nanofarads: number }] => ['generic/capacitor-ceramic', { nanofarads: value * 1e9 }];
const button = 'generic/push-button-6mm';

/** Seconds from one rise of this voltage to the next, and how far it swings. The computer gets `slack` times as much time as goes by in the circuit. */
function blinks(b: Bench, pin: [string, string], seconds: number, line = 2.5, slack = 1): { period: number; low: number; high: number } {
  const trace = b.record([pin]);
  expect(b.run(seconds, seconds * 1000 * slack)).toBeCloseTo(seconds, 6);
  const at: number[] = [];
  for (let i = 1; i < trace.length; i++) if (trace.volts(0, i - 1) < line && trace.volts(0, i) >= line) at.push(trace.time(i));
  expect(at.length).toBeGreaterThan(4);
  const all = Array.from({ length: trace.length }, (_, i) => trace.volts(0, i));
  return { period: (at.at(-1)! - at[1]!) / (at.length - 2), low: Math.min(...all), high: Math.max(...all) };
}

describe('chips that hold each other', () => {
  const nor = { chip: 'sn74hc02n', feet: ['VCC', 'GND'], set: '1A', reset: '2B', q: '2Y', not: '1Y', loops: ['g:1Y g:2A', 'g:2Y g:1B'] };
  const old = { chip: 'cd4001be', feet: ['VDD', 'VSS'], set: 'A', reset: 'D', q: 'K', not: 'J', loops: ['g:J g:C', 'g:K g:B'] };

  it.each([
    ['SN74HC02N', nor, false],
    ['SN74HC02N next to 100 nF', nor, true],
    ['CD4001BE', old, false],
    ['CD4001BE next to 100 nF', old, true],
  ] as const)('%s remembers which button was pressed last', (_, m, near) => {
    const wires = [`u:5V g:${m.feet[0]}`, `u:GND1 g:${m.feet[1]}`, ...m.loops, `x:1 g:${m.set}`, 'x:2 u:GND2', `y:1 g:${m.reset}`, 'y:2 u:GND2', `s:1 g:${m.set}`, 's:3 u:5V', `r:1 g:${m.reset}`, 'r:3 u:5V'];
    const b = wire({ u: uno, g: TI + m.chip, x: ohms(10_000), y: ohms(10_000), s: button, r: button, ...(near ? { c: farads(100e-9) } : {}) }, [...wires, ...(near ? ['c:1 u:5V', 'c:2 u:GND3'] : [])]);
    const now = (...pressed: string[]) => {
      b.setHands(new Map(pressed.map((uid): [string, Hands] => [uid, { closed: [0] }])));
      expect(b.run(0.02, 1000)).toBeCloseTo(0.02, 6);
      b.look();
      return [m.q, m.not].map((pin) => Math.round(b.look().volts('g', pin)!)).join(' ');
    };
    // Which side it falls to at first is chance, but it falls to one.
    const first = now();
    expect(['5 0', '0 5']).toContain(first);
    expect(now()).toBe(first);
    expect(['s', '', 'r', '', 'r', '', 's', ''].map((uid) => now(...(uid ? [uid] : [])))).toEqual(['5 0', '5 0', '0 5', '0 5', '0 5', '0 5', '5 0', '5 0']);
  });

  it('two inverters blink as the formula says', () => {
    const b = wire({ u: uno, g: `${TI}cd4069ube`, r: ohms(220_000), p: ohms(1_000_000), c: farads(1e-6) }, ['u:5V g:VDD', 'u:GND1 g:VSS', 'g:A p:1', 'p:2 c:1', 'r:1 c:1', 'r:2 g:G', 'g:G g:B', 'g:H c:2']);
    // The capacitor charges from half the supply above the end it goes to, to half the supply: twice ln 3.
    expect(blinks(b, ['g', 'H'], 5).period / (2 * Math.log(3) * 220_000 * 1e-6)).toBeCloseTo(1, 1);
  });

  it('a single Schmitt gate blinks as the formula says', () => {
    const b = wire({ u: uno, g: `${TI}sn74hc14n`, r: ohms(100_000), c: farads(1e-6) }, ['u:5V g:VCC', 'u:GND1 g:GND', 'r:1 g:1Y', 'r:2 g:1A', 'c:1 g:1A', 'c:2 u:GND2']);
    const { up, down } = { up: 0.55, down: 0.36 };
    expect(blinks(b, ['g', '1Y'], 2).period / (Math.log(((1 - down) / (1 - up)) * (up / down)) * 100_000 * 1e-6)).toBeCloseTo(1, 2);
  });

  it('three inverters with equal parts switch one after the other, not all at once', () => {
    const [foot, gates] = [['VCC', 'GND'], [['1A', '1Y'], ['2A', '2Y'], ['3A', '3Y']]] as const;
    const parts = Object.fromEntries([0, 1, 2].flatMap((i) => [[`r${i}`, ohms(10_000)], [`c${i}`, farads(100e-9)]]));
    const b = wire({ u: uno, g: `${TI}sn74hc04n`, ...parts }, [`u:5V g:${foot[0]}`, `u:GND1 g:${foot[1]}`, ...gates.flatMap(([, out], i) => [`g:${out} r${i}:1`, `r${i}:2 g:${gates[(i + 1) % 3]![0]}`, `c${i}:1 r${i}:2`, `c${i}:2 u:GND2`])]);
    // Every stage lags by 0.481 RC, six of them make a period. The rounded steps of real gates add a little.
    const share = blinks(b, ['g', '1Y'], 0.05, 2.5, 200).period / (6 * 0.481 * 10_000 * 100e-9);
    expect(share).toBeGreaterThan(1);
    expect(share).toBeLessThan(1.15);
  });

  it('a 555 next to 100 nF blinks as the formula says', () => {
    const parts = { u: uno, t: `${TI}ne555p`, a: ohms(10_000), z: ohms(68_000), c: farads(1e-6), n: farads(100e-9) };
    const b = wire(parts, ['u:5V t:VCC', 'u:GND1 t:GND', 'u:5V t:RESET', 'a:1 u:5V', 'a:2 t:DISCH', 'z:1 t:DISCH', 'z:2 t:THRES', 't:THRES t:TRIG', 'c:1 t:TRIG', 'c:2 u:GND2', 'n:1 u:5V', 'n:2 u:GND3']);
    expect(blinks(b, ['t', 'OUT'], 2, 2).period / (Math.LN2 * 146_000 * 1e-6)).toBeCloseTo(1, 1);
  });

  it.each([1, 3, 5])('a ring of %i inverters without a capacitor does not stop the time', (count) => {
    const gates = [['A', 'G'], ['B', 'H'], ['C', 'I'], ['D', 'J'], ['E', 'K']].slice(0, count) as [string, string][];
    const ring = gates.map(([, out], i) => `g:${out} g:${gates[(i + 1) % count]![0]}`);
    // The light and the button have nothing to do with the ring and work as always.
    const b = wire({ u: uno, g: `${TI}cd4069ube`, c: farads(100e-9), r: ohms(220), d: 'generic/led-5mm' }, ['u:5V g:VDD', 'u:GND1 g:VSS', 'c:1 u:5V', 'c:2 u:GND2', ...ring, 'u:D3 r:1', 'r:2 d:A', 'd:K u:GND3']);
    const d = new Desk(b);
    d.set({ D3: 'high' });
    expect(b.run(1, 1000)).toBeCloseTo(1, 6);
    expect(b.still).toBe(false);
    expect(b.look().light('d', 'A')).toBeGreaterThan(0.005);
    expect(d.set({ D3: 'low' }).light('d', 'A')).toBeCloseTo(0, 5);
  });
});

describe('transistors that hold each other', () => {
  const nine = 'generic/battery-9v';
  const led = 'generic/led-5mm';
  /** Holds these buttons down for a moment and tells what the circuit shows then. */
  const touch = <T>(b: Bench, show: (b: Bench) => T) => (...pressed: string[]): T => {
    b.setHands(new Map(pressed.map((uid): [string, Hands] => [uid, { closed: [0] }])));
    expect(b.run(0.02, 1000)).toBeCloseTo(0.02, 6);
    b.look();
    expect(b.lost).toBe(false);
    return show(b);
  };
  const crossed = (chip: string, [foot, input, out]: [string, string, string], near: boolean) => {
    const parts = { b: nine, p: chip, q: chip, x: ohms(1000), y: ohms(1000), v: ohms(22_000), w: ohms(22_000), s: button, r: button, ...(near ? { c: farads(100e-9) } : {}) };
    const wires = [`b:- p:${foot}`, `b:- q:${foot}`, 'b:+ x:1', `x:2 p:${out}`, 'b:+ y:1', `y:2 q:${out}`, `p:${out} v:1`, `v:2 q:${input}`, `q:${out} w:1`, `w:2 p:${input}`, `s:1 p:${input}`, 's:3 b:-', `r:1 q:${input}`, 'r:3 b:-', ...(near ? ['c:1 b:+', 'c:2 b:-'] : [])];
    return touch(wire(parts, wires), (b) => ['p', 'q'].map((uid) => (b.look().volts(uid, out)! > 4 ? 1 : 0)).join(''));
  };

  it.each([
    ['BC547', 'onsemi/bc547b', ['E', 'B', 'C'], false],
    ['BC547 next to 100 nF', 'onsemi/bc547b', ['E', 'B', 'C'], true],
    ['2N7000', 'onsemi/2n7000', ['S', 'G', 'D'], false],
  ] as [string, string, [string, string, string], boolean][])('two %s remember which button was pressed last', (_, chip, legs, near) => {
    const now = crossed(chip, legs, near);
    const first = now();
    expect(['01', '10']).toContain(first);
    expect(now()).toBe(first);
    expect(['s', '', 'r', '', 's', '', 's', '', 'r', ''].map((uid) => now(...(uid ? [uid] : [])))).toEqual(['10', '10', '01', '01', '10', '10', '10', '10', '01', '01']);
  });

  it('an NPN and a PNP keep a light on after a touch', () => {
    const parts = { b: nine, n: 'onsemi/bc547b', p: 'diotec/bc557b', d: led, r: ohms(470), i: ohms(10_000), j: ohms(10_000), g: ohms(10_000), h: ohms(10_000), z: ohms(1000), s: button, t: button };
    const wires = ['b:- n:E', 'b:+ p:E', 'p:C r:1', 'r:2 d:A', 'd:K b:-', 'n:C i:1', 'i:2 p:B', 'p:C j:1', 'j:2 n:B', 'g:1 p:B', 'g:2 b:+', 'h:1 n:B', 'h:2 b:-', 's:1 z:1', 'z:2 n:B', 's:3 b:+', 't:1 n:B', 't:3 b:-'];
    const now = touch(wire(parts, wires), (b) => Math.round((b.look().light('d', 'A') ?? 0) * 1000));
    expect(now()).toBe(0);
    const lit = now('s');
    expect(lit).toBeGreaterThan(10);
    expect(now()).toBe(lit);
    expect(now('t')).toBe(0);
    expect(now()).toBe(0);
  });

  it('two transistors keep their side while something else changes on the desk', () => {
    const legs: [string, string, string] = ['E', 'B', 'C'];
    const parts = { b: nine, p: 'onsemi/bc547b', q: 'onsemi/bc547b', x: ohms(1000), y: ohms(1000), v: ohms(22_000), w: ohms(22_000), s: button, r: button };
    const wires = [`b:- p:${legs[0]}`, `b:- q:${legs[0]}`, 'b:+ x:1', 'x:2 p:C', 'b:+ y:1', 'y:2 q:C', 'p:C v:1', 'v:2 q:B', 'q:C w:1', 'w:2 p:B', 's:1 p:B', 's:3 b:-', 'r:1 q:B', 'r:3 b:-'];
    for (const [uid, high] of [['s', 'p'], ['r', 'q']] as const) {
      const b = wire(parts, wires);
      touch(b, () => 0)(uid);
      touch(b, () => 0)();
      const { project, items } = build({ ...parts, d: led, e: ohms(1000) }, [...wires, 'b:+ e:1', 'e:2 d:A', 'd:K b:-']);
      const next = new Bench(project, items, undefined, b);
      next.run(0.01);
      expect(next.look().volts(high, 'C')).toBeGreaterThan(8);
    }
  });

  it.each([
    [10, 10],
    [10, 22],
  ])('two BC547 with %i µF and %i µF blink as the formula says', (one, two) => {
    const cap = (microfarads: number): [string, { microfarads: number }] => ['generic/capacitor-electrolytic', { microfarads }];
    const parts = { b: nine, p: 'onsemi/bc547b', q: 'onsemi/bc547b', x: ohms(470), y: ohms(470), d: led, e: led, v: ohms(47_000), w: ohms(47_000), c: cap(one), k: cap(two) };
    const b = wire(parts, ['b:- p:E', 'b:- q:E', 'b:+ d:A', 'd:K x:1', 'x:2 p:C', 'b:+ e:A', 'e:K y:1', 'y:2 q:C', 'b:+ v:1', 'v:2 q:B', 'b:+ w:1', 'w:2 p:B', 'c:+ p:C', 'c:- q:B', 'k:+ q:C', 'k:- p:B']);
    const { period, low, high } = blinks(b, ['p', 'C'], 8, 4);
    expect(low).toBeLessThan(0.3);
    // The light takes about 1.5 V of the 9 V, so the base starts this much higher than -9 V and gets there sooner.
    const swing = high - low;
    expect(period / (47_000 * (one + two) * 1e-6 * Math.log((9 - 0.7 + swing) / (9 - 0.7)))).toBeCloseTo(1, 1);
  });
});

describe('amplifiers', () => {
  const both = { p: 'generic/battery-9v', n: 'generic/battery-9v' };
  const feet = ['p:- n:+', 'p:+ a:VCC+', 'n:- a:VCC-'];

  it.each([
    ['lm324n', [3, 4]],
    ['lm324n', [2, 3]],
    ['tl074cn', [3, 4]],
    ['tl074cn', [2, 3]],
    ['tl074cn', [1, 2]],
  ] as const)('%s compares with amplifiers %s while the others lie idle', (chip, used) => {
    const b = wire({ ...both, a: TI + chip, x: ohms(3300), y: ohms(1000) }, [...feet, 'p:+ x:1', 'x:2 y:1', 'y:2 p:-', ...used.flatMap((i) => [`a:${i}IN+ y:1`, `a:${i}IN- p:-`])]);
    b.run(0.001);
    const s = b.look();
    expect(s.settled).toBe(true);
    for (const i of used) expect(s.volts('a', `${i}OUT`)).toBeGreaterThan(7);
  });

  it.each(['lm324n', 'tl074cn'])('%s doubles a voltage, whichever amplifiers do it', (chip) => {
    for (const used of [[1], [3], [3, 4], [2, 3], [1, 4], [1, 2, 3, 4]]) {
      const loads = Object.fromEntries(used.flatMap((i) => [[`f${i}`, ohms(10_000)], [`h${i}`, ohms(10_000)]]));
      const b = wire({ ...both, a: TI + chip, x: ohms(3300), y: ohms(1000), ...loads }, [...feet, 'p:+ x:1', 'x:2 y:1', 'y:2 p:-', ...used.flatMap((i) => [`a:${i}IN+ y:1`, `a:${i}OUT f${i}:1`, `f${i}:2 a:${i}IN-`, `h${i}:1 a:${i}IN-`, `h${i}:2 p:-`])]);
      b.run(0.001);
      const s = b.look();
      for (const i of used) expect(s.volts('a', `${i}OUT`), `amplifiers ${used.join()}`).toBeCloseTo(2 * s.volts('y', '1')!, 2);
    }
  });

  it('blinks with a single amplifier as the formula says', () => {
    const parts = { b: 'generic/battery-9v', a: `${TI}lm358p`, x: ohms(100_000), y: ohms(100_000), f: ohms(100_000), g: ohms(100_000), r: ohms(47_000), c: farads(1e-6) };
    const b = wire(parts, ['b:+ a:V+', 'b:- a:V-', 'x:1 b:+', 'x:2 f:1', 'y:1 f:1', 'y:2 b:-', 'f:2 a:IN1+', 'g:1 a:OUT1', 'g:2 a:IN1+', 'r:1 a:OUT1', 'r:2 a:IN1-', 'c:1 a:IN1-', 'c:2 b:-']);
    const { period, low, high } = blinks(b, ['a', 'OUT1'], 2, 4);
    // The plus input sees 0.6 of the output and 0.4 of half the battery.
    const [turnsUp, turnsDown] = [low, high].map((out) => 0.6 * out + 0.4 * 4.5) as [number, number];
    expect(period / (47_000 * 1e-6 * Math.log(((high - turnsUp) / (high - turnsDown)) * ((turnsDown - low) / (turnsUp - low))))).toBeCloseTo(1, 1);
  });

  it('blinks on two batteries, where 0 V would be a point to rest on', () => {
    const b = wire({ ...both, a: `${TI}lm358p`, x: ohms(100_000), y: ohms(100_000), r: ohms(47_000), c: farads(1e-6) }, ['p:- n:+', 'p:+ a:V+', 'n:- a:V-', 'a:OUT1 x:1', 'x:2 a:IN1+', 'y:1 a:IN1+', 'y:2 p:-', 'r:1 a:OUT1', 'r:2 a:IN1-', 'c:1 a:IN1-', 'c:2 p:-']);
    expect(blinks(b, ['a', 'OUT1'], 2, 0, 20).period / (2 * Math.log(3) * 47_000 * 1e-6)).toBeCloseTo(1, 1);
  });

  it('two amplifiers make a triangle as the formula says', () => {
    const parts = { b: 'generic/battery-9v', a: `${TI}lm358p`, x: ohms(10_000), y: ohms(10_000), r: ohms(10_000), c: farads(100e-9), p: ohms(10_000), q: ohms(22_000) };
    const b = wire(parts, ['b:+ a:V+', 'b:- a:V-', 'b:+ x:1', 'x:2 y:1', 'y:2 b:-', 'a:IN1+ x:2', 'a:IN1- r:2', 'c:1 a:IN1-', 'c:2 a:OUT1', 'r:1 a:OUT2', 'a:OUT1 p:1', 'p:2 a:IN2+', 'q:1 a:IN2+', 'q:2 a:OUT2', 'a:IN2- x:2']);
    expect(blinks(b, ['a', 'OUT2'], 0.015, 4, 1000).period / (4 * (10 / 22) * 10_000 * 100e-9)).toBeCloseTo(1, 1);
  });

  it('time goes on when somebody forgot the plus of an amplifier', () => {
    // The capacitor lies on the desk without a wire. With one on the desk the circuit is followed step by step.
    const b = wire({ ...both, a: `${TI}lm358p`, e: `${TI}lm358p`, r: ohms(1_000_000), k: ohms(10_000), c: farads(100e-9) }, ['p:- n:+', 'a:V- n:-', 'e:V- n:-', 'a:IN1- p:-', 'e:IN1- a:V+', 'e:IN1+ n:-', 'e:V+ a:IN1-', 'r:1 e:IN1-', 'k:1 p:+']);
    let rounds = 0;
    const solver = b as unknown as { round(...all: unknown[]): number };
    const round = solver.round.bind(b);
    solver.round = (...all) => (rounds++, round(...all));
    expect(b.run(0.002, 20_000)).toBeCloseTo(0.002, 6);
    expect(rounds).toBeLessThan(20_000);
  });

  it('keeps an amplifier that drives its own plus input on its side', () => {
    const b = wire({ ...both, a: `${TI}lm358p`, r: ohms(10_000), q: ohms(10_000), k: 'generic/potentiometer' }, ['p:- n:+', 'p:+ a:V+', 'n:- a:V-', 'k:1 p:+', 'k:3 n:-', 'k:2 a:IN1-', 'a:OUT1 r:1', 'r:2 a:IN1+', 'q:1 a:IN1+', 'q:2 p:-']);
    const at = (volts: number) => {
      b.setHands(new Map([['k', { turned: 0.5 - volts / 18 }]]));
      b.run(0.001);
      b.look();
      return Math.sign(b.look().volts('a', 'OUT1')!);
    };
    // It only turns round when the voltage is past half of its own output.
    expect([8, 2, -2, -8, -2, 2, 8].map(at)).toEqual([-1, -1, -1, 1, 1, 1, -1]);
  });
});
