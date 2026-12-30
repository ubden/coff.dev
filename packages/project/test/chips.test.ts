import type { Item } from '@coff/catalog';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Bench, type Hands, type PinHand, type Placed, type Project, type Solved } from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
const load = (id: string): Item => {
  const part = new URL(`parts/${id}/part.json`, root);
  return JSON.parse(readFileSync(existsSync(part) ? part : new URL(`boards/${id}/board.json`, root), 'utf8')) as Item;
};
const TI = 'texas-instruments/';

/** A circuit of real parts from the catalogue, wires written as "u:D2 r:1". */
function wire(parts: Record<string, string | [string, Placed['props']]>, wires: string[]): Bench {
  const items = new Map<string, Item>();
  const placed = Object.entries(parts).map(([uid, p], i): Placed => {
    const [id, props] = typeof p === 'string' ? [p, undefined] : p;
    if (!items.has(id)) items.set(id, load(id));
    return { uid, item: id, at: [i * 200, 0], rot: 0, ...(props ? { props } : {}) };
  });
  const project: Project = {
    format: 1,
    name: 'test',
    items: placed,
    wires: wires.map((w, i) => {
      const gap = w.indexOf(' ');
      const [from, to] = [w.slice(0, gap), w.slice(gap + 1)].map((e) => [e.slice(0, e.indexOf(':')), e.slice(e.indexOf(':') + 1)] as [string, string]);
      for (const [uid, pin] of [from!, to!]) if (!items.get(typeof parts[uid] === 'string' ? (parts[uid] as string) : parts[uid]![0])!.pins.some((p) => p.id === pin)) throw new Error(`no pin ${uid}:${pin}`);
      return { id: `w${i}`, from: from!, to: to!, color: 'green' };
    }),
  };
  return new Bench(project, items);
}

/** A bench whose pins are set by name, a moment at a time. */
class Desk {
  readonly bench: Bench;
  private pins: Record<string, PinHand> = {};
  constructor(bench: Bench) {
    this.bench = bench;
  }
  set(change: Record<string, PinHand>, seconds = 0.001): Solved {
    this.pins = { ...this.pins, ...change };
    this.bench.setHands(new Map<string, Hands>([['u', { pins: this.pins }]]));
    this.bench.run(seconds);
    this.bench.look();
    return this.bench.look();
  }
  /** The mean of a longer time. */
  mean(change: Record<string, PinHand>, seconds: number): Solved {
    this.set(change);
    this.bench.run(seconds);
    return this.bench.look();
  }
  pulse(pin: string): Solved {
    this.set({ [pin]: 'high' });
    return this.set({ [pin]: 'low' });
  }
}
const uno = 'arduino/uno-r3';
const fed = (chip: string, plus = 'VCC', minus = 'GND') => [`u:5V ${chip}:${plus}`, `u:GND1 ${chip}:${minus}`];
const ones = (s: Solved, uid: string, pins: string[]) => pins.map((p) => ((s.volts(uid, p) ?? 0) > 2.5 ? 1 : 0)).join('');

describe('chips of the catalogue', () => {
  it.each([
    ['sn74hc00n', '1110'],
    ['sn74hc08n', '0001'],
    ['sn74hc32n', '0111'],
    ['sn74hc86n', '0110'],
  ])('%s follows its truth table', (chip, table) => {
    const d = new Desk(wire({ u: uno, g: TI + chip }, [...fed('g'), 'u:D2 g:3A', 'u:D3 g:3B']));
    const out = [0, 1, 2, 3].map((n) => ones(d.set({ D2: n & 2 ? 'high' : 'low', D3: n & 1 ? 'high' : 'low' }), 'g', ['3Y'])).join('');
    expect(out).toBe(table);
  });

  it('SN74HC14N switches later than it switches back', () => {
    const b = wire({ u: uno, k: ['generic/potentiometer', {}], g: `${TI}sn74hc14n` }, [...fed('g'), 'u:5V k:1', 'u:GND2 k:3', 'k:2 g:1A']);
    const at = (volts: number) => {
      b.setHands(new Map([['k', { turned: 1 - volts / 5 }]]));
      b.run(0.001);
      return ones(b.look(), 'g', ['1Y']);
    };
    expect([1, 2.3, 3, 2.3, 1.5].map(at)).toEqual(['1', '1', '0', '0', '1']);
  });

  it('SN74HC595N shows a byte after the latch', () => {
    const d = new Desk(wire({ u: uno, s: `${TI}sn74hc595n` }, [...fed('s'), 'u:5V s:SRCLR', 'u:GND2 s:OE', 'u:D2 s:SER', 'u:D3 s:SRCLK', 'u:D4 s:RCLK']));
    const outs = [...'ABCDEFGH'].map((c) => `Q${c}`);
    d.set({ D2: 'low', D3: 'low', D4: 'low' });
    for (const bit of '10110010') (d.set({ D2: bit === '1' ? 'high' : 'low' }), d.pulse('D3'));
    expect(ones(d.set({}), 's', outs)).toBe('00000000');
    // The first bit has gone the longest way.
    expect(ones(d.pulse('D4'), 's', outs)).toBe('01001101');
    expect(ones(d.set({}), 's', ["QH'"])).toBe('1');
  });

  it('SN74HC165N reads eight inputs one after the other', () => {
    const d = new Desk(wire({ u: uno, s: `${TI}sn74hc165n` }, [...fed('s'), 'u:GND2 s:CLK INH', 'u:GND2 s:SER', 'u:D3 s:CLK', 'u:D4 s:SH/LD', 'u:5V s:A', 'u:5V s:C', 'u:5V s:H']));
    d.set({ D3: 'low', D4: 'low' });
    let read = ones(d.set({ D4: 'high' }), 's', ['QH']);
    for (let i = 0; i < 7; i++) read += ones(d.pulse('D3'), 's', ['QH']);
    // H comes first, A last.
    expect(read).toBe('10000101');
  });

  it('SN74HC138N pulls one output to ground', () => {
    const d = new Desk(wire({ u: uno, s: `${TI}sn74hc138n` }, [...fed('s'), 'u:5V s:G1', 'u:GND2 s:G2A', 'u:GND2 s:G2B', 'u:D2 s:A', 'u:D3 s:B', 'u:D4 s:C']));
    const outs = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => `Y${i}`);
    expect(ones(d.set({ D2: 'low', D3: 'high', D4: 'high' }), 's', outs)).toBe('11111101');
  });

  it('CD4017BE and NE555P run a light', () => {
    const b = wire(
      { b: 'generic/battery-9v', t: `${TI}ne555p`, n: `${TI}cd4017be`, r1: ['generic/resistor', { ohms: 10_000 }], r2: ['generic/resistor', { ohms: 68_000 }], c: ['generic/capacitor-electrolytic', { microfarads: 1 }], d: 'generic/led-5mm', e: 'generic/led-5mm', r3: ['generic/resistor', { ohms: 470 }] },
      ['b:+ t:VCC', 'b:- t:GND', 'b:+ t:RESET', 't:VCC r1:1', 'r1:2 t:DISCH', 't:DISCH r2:1', 'r2:2 t:THRES', 't:THRES t:TRIG', 't:TRIG c:+', 'c:- b:-', 't:OUT n:CLOCK', 'n:VDD b:+', 'n:VSS b:-', 'n:RESET b:-', 'b:- n:CLOCK INHIBIT', 'n:0 d:A', 'n:1 e:A', 'd:K r3:1', 'e:K r3:1', 'r3:2 b:-'],
    );
    const lit: string[] = [];
    // One pulse takes 0.1 s, a round of the counter ten times as long.
    for (let i = 0; i < 200; i++) {
      b.run(0.01);
      const s = b.look();
      const now = ['d', 'e'].filter((uid) => s.light(uid, 'A')! > 0.003).join('+');
      if (now !== lit.at(-1)) lit.push(now);
    }
    expect(lit.join(' ').replace(/d\+e /g, '')).toMatch(/^d e {2}d e/);
    expect(b.look().overloads).toEqual([]);
  });

  it('LM358P repeats and amplifies a voltage', () => {
    const b = wire(
      { u: uno, a: `${TI}lm358p`, k: ['generic/potentiometer', {}], r: ['generic/resistor', { ohms: 1000 }], f: ['generic/resistor', { ohms: 2000 }], b: 'generic/battery-9v', l: ['generic/resistor', { ohms: 4700 }] },
      ['b:+ a:V+', 'b:- a:V-', 'u:GND1 b:-', 'u:5V k:1', 'u:GND2 k:3', 'k:2 a:IN1+', 'a:OUT1 a:IN1-', 'a:OUT1 l:1', 'l:2 b:-', 'a:OUT1 a:IN2+', 'a:OUT2 f:1', 'f:2 a:IN2-', 'a:IN2- r:1', 'r:2 b:-'],
    );
    const at = (volts: number) => {
      b.setHands(new Map([['k', { turned: 1 - volts / 5 }]]));
      b.run(0.001);
      const s = b.look();
      return [s.volts('a', 'OUT1')!, s.volts('a', 'OUT2')!];
    };
    expect(at(2)[0]).toBeCloseTo(2, 2);
    expect(at(2)[1]).toBeCloseTo(6, 2);
    expect(at(1)[1]).toBeCloseTo(3, 2);
    // It does not reach its supply.
    expect(at(4)[1]).toBeLessThan(7.7);
    expect(at(4)[1]).toBeGreaterThan(7.2);
  });

  it('LM393P compares and needs a resistor to plus', () => {
    const d = new Desk(wire({ u: uno, a: `${TI}lm393p`, x: ['generic/resistor', { ohms: 10_000 }], y: ['generic/resistor', { ohms: 10_000 }], r: ['generic/resistor', { ohms: 10_000 }] }, [...fed('a'), 'u:5V x:1', 'x:2 y:1', 'y:2 u:GND2', 'x:2 a:1IN-', 'u:D3 a:1IN+', 'a:1OUT r:1', 'r:2 u:5V']));
    expect(d.set({ D3: 'high' }).volts('a', '1OUT')).toBeCloseTo(5, 1);
    expect(d.set({ D3: 'low' }).volts('a', '1OUT')).toBeLessThan(0.1);
  });

  it.each([
    ['stmicroelectronics/l293d', ['ENABLE1', 'INPUT1', 'INPUT2'], ['OUTPUT1', 'OUTPUT2'], ['b:+ h:VS', 'u:5V h:VSS', 'u:GND1 h:GND1'], 2],
    ['pololu/tb6612fng-carrier', ['PWMA', 'AIN1', 'AIN2'], ['AO1', 'AO2'], ['b:+ h:VMOT', 'u:5V h:VCC', 'u:GND1 h:GND1', 'u:5V h:STBY'], 0.3],
  ] as const)('%s turns a motor both ways', (id, [on, one, two], [a, b], power, lost) => {
    const d = new Desk(wire({ u: uno, b: 'generic/battery-aa-4', h: id, m: 'generic/dc-motor-130' }, [...power, 'b:- u:GND2', `u:D9 h:${on}`, `u:D7 h:${one}`, `u:D8 h:${two}`, `h:${a} m:M1`, `h:${b} m:M2`]));
    const across = (s: Solved) => s.volts('m', 'M1')! - s.volts('m', 'M2')!;
    const forward = across(d.set({ D9: 'high', D7: 'high', D8: 'low' }));
    expect(6 - forward).toBeGreaterThan(lost * 0.3);
    expect(6 - forward).toBeLessThan(lost + 0.3);
    expect(across(d.set({ D7: 'low', D8: 'high' }))).toBeCloseTo(-forward, 1);
    expect(Math.abs(d.set({ D9: 'low' }).amps('m', 'M1'))).toBeLessThan(1e-4);
    // Half the time gives about half the voltage.
    const half = across(d.mean({ D9: { duty: 0.5, hertz: 490 } }, 0.2));
    expect(half / -forward).toBeGreaterThan(0.4);
    expect(half / -forward).toBeLessThan(0.6);
  });

  it('CD4051BE connects the chosen channel', () => {
    const d = new Desk(wire({ u: uno, s: `${TI}cd4051be`, r: ['generic/resistor', { ohms: 100_000 }] }, ['u:5V s:VDD', 'u:GND1 s:VSS', 'u:GND2 s:VEE', 'u:GND2 s:INH', 'u:D2 s:A', 'u:D3 s:B', 'u:D4 s:C', 's:CH5 u:3V3', 's:COM r:1', 'r:2 u:GND2']));
    expect(d.set({ D2: 'high', D3: 'low', D4: 'high' }).volts('s', 'COM')).toBeCloseTo(3.3, 1);
    expect(d.set({ D3: 'high' }).volts('s', 'COM') ?? 0).toBeCloseTo(0, 2);
  });

  it('ULN2003AN switches a load that is too much for a pin', () => {
    const d = new Desk(wire({ u: uno, n: `${TI}uln2003an`, m: 'generic/dc-motor-130', b: 'generic/battery-aa-4' }, ['u:GND1 n:E', 'b:- u:GND2', 'b:+ n:COM', 'b:+ m:M1', 'm:M2 n:1C', 'u:D8 n:1B']));
    const s = d.set({ D8: 'high' });
    expect(Math.abs(s.amps('m', 'M1')) * 1000).toBeGreaterThan(150);
    expect(s.volts('n', '1C')).toBeGreaterThan(0.7);
    expect(s.volts('n', '1C')).toBeLessThan(1.3);
    expect(Math.abs(s.amps('u', 'D8')) * 1000).toBeCloseTo(1.3, 0);
    expect(Math.abs(d.set({ D8: 'low' }).amps('m', 'M1'))).toBeLessThan(1e-4);
  });
});
