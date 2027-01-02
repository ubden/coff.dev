import type { Text } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { AC_SECONDS, type Bench, Catcher, Coupler, cut, divFor, emptyProject, leftOut, measureOf, mix, readProject, readScope, stepFrom, Strip, Trace, voltsAt, VOLT_STEPS, writeProject, type Overlay, type Rule, type Scope } from '../src/index.ts';
import { load, wire } from './desk.ts';

/** A recording of one line: a point each `step` seconds. */
function film(seconds: number, step: number, volts: (t: number) => number): Trace {
  const trace = new Trace([0]);
  const v = new Float64Array(1);
  for (let i = 0; i <= Math.round(seconds / step); i++) {
    v[0] = volts(i * step);
    trace.add(i * step, v);
  }
  return trace;
}
const read = (trace: Trace) => (i: number) => trace.volts(0, i);
/** 1 for the first `high` seconds of every `period`. */
const square = (period: number, high: number, top = 5) => (t: number) => (((t / period) % 1) + 1e-9 < high / period ? top : 0);

describe('the settings of the oscilloscope', () => {
  const full: Scope = {
    leads: [['u1', '13'], null, ['r1', 'A'], ['r1', 'B']],
    black: ['u1', 'GND'],
    span: 0.002,
    channels: [{ div: 2, shift: 1.5, ac: true }, null, { turned: true }],
    math: { does: 'less', of: [0, 2], div: 0.5 },
    trigger: { place: 2, level: 1.5, edge: 'both', mode: 'normal', hold: 0.01, pulse: { way: 'longer', seconds: 1e-3 } },
    cursors: { times: [0.25, 0.75], volts: [-1, 2], of: 'math' },
    glow: 2,
    table: true,
    logic: { pins: [['u1', '2']], span: 0.01 },
  };
  it('stay with the project', () => {
    const project = { ...emptyProject('x'), scope: full };
    expect(readProject(writeProject(project)).scope).toEqual(full);
    expect(readScope({})).toEqual({});
  });
  it('are read with care when somebody else wrote them', () => {
    const wrong: unknown[] = [[], 'x', { leads: [['a']] }, { leads: [1, 2, 3, 4, 5] }, { span: -1 }, { span: 1e9 }, { channels: [{ div: 0 }] }, { channels: [{ shift: 99 }] }, { math: { does: 'plus', of: [0, 1] } }, { math: { does: 'less', of: [0, 7] } }, { trigger: { place: 0.5, level: 0, edge: 'up', mode: 'auto' } }, { trigger: { place: 0, level: Number.NaN, edge: 'up', mode: 'auto' } }, { cursors: { times: [0, 2] } }, { logic: { pins: Array.from({ length: 40 }, () => ['a', 'b']) } }];
    for (const w of wrong) expect(() => readScope(w), JSON.stringify(w)).toThrow('structure');
    // The circuit still opens, and a person hears what was left out.
    const text = JSON.stringify({ ...emptyProject('x'), scope: wrong[0], drive: 7, scene: 'moon' });
    const broken: Text[] = [];
    expect(readProject(text, broken)).toEqual(emptyProject('x'));
    expect(leftOut(broken).en).toMatch(/left out: .*\(drive\), .*\(scene\), .*\(scope\)/);
    expect(() => readProject(text)).toThrow();
    expect(readScope({ leads: [], strange: 'x' })).toEqual({ leads: [] });
  });
  it('have steps of 1, 2 and 5', () => {
    expect(VOLT_STEPS).toHaveLength(15);
    expect(stepFrom(VOLT_STEPS, 1, 1)).toBe(2);
    expect(stepFrom(VOLT_STEPS, 1, -1)).toBe(0.5);
    expect(stepFrom(VOLT_STEPS, 50, 1)).toBe(50);
    expect(divFor(0, 5)).toBe(2);
    expect(divFor(-0.01, 0.01)).toBe(0.005);
  });
});

describe('the capacitor of an input set to AC', () => {
  /** A steady 3 V that comes at once: 3 V · e^(-t / τ) is left of it, τ = 1 / (2π · 5 Hz) = 31.8 ms. */
  it('takes a steady voltage away, slowly', () => {
    const coupler = new Coupler();
    const trace = film(0.0005, 0.0005, () => 0);
    coupler.follow(trace, read(trace), 0.0005);
    const v = new Float64Array(1);
    for (let i = 2; i <= 1000; i++) {
      v[0] = 3;
      trace.add(i * 0.0005, v);
    }
    coupler.follow(trace, read(trace), 1);
    const out = coupler.behind(cut(trace, read(trace), 0, 1));
    const at = (t: number) => voltsAt(out, out.read, t);
    expect(at(0.001)).toBeCloseTo(3, 1);
    expect(at(0.001 + AC_SECONDS)).toBeCloseTo(3 / Math.E, 1);
    expect(Math.abs(at(0.4))).toBeLessThan(0.001);
  });
  it('lets a fast wave through and loses its mean', () => {
    const trace = film(0.001, 1e-4, () => 2.5);
    const coupler = new Coupler();
    coupler.follow(trace, read(trace), 0.001);
    const v = new Float64Array(1);
    for (let i = 11; i <= 6000; i++) {
      v[0] = 2.5 + Math.sin(2 * Math.PI * 200 * i * 1e-4);
      trace.add(i * 1e-4, v);
      // It follows a little at a time, as the screen does.
      if (i % 300 === 0) coupler.follow(trace, read(trace), i * 1e-4);
    }
    const out = coupler.behind(cut(trace, read(trace), 0.4, 0.6));
    const wave = measureOf(out, out.read, 0.5, 0.6)!;
    expect(wave.mean).toBeCloseTo(0, 2);
    expect(wave.high).toBeCloseTo(1, 2);
    expect(wave.hertz).toBeCloseTo(200, 0);
  });
  it('shows what was before as it was', () => {
    const trace = film(0.01, 1e-3, () => 4);
    const coupler = new Coupler();
    coupler.follow(trace, read(trace), 0.01);
    expect(coupler.behind(cut(trace, read(trace), 0, 0.01)).volts[3]).toBe(4);
  });
});

describe('what the screen waits for', () => {
  const catches = (trace: Trace, rule: Rule, to = 1): number[] => {
    const c = new Catcher(rule, 0);
    const all: number[] = [];
    // A little more of the recording each time.
    for (let t = 0; t <= to; t += 0.0007) {
      const at = c.follow(trace, read(trace), t);
      if (at !== undefined && at !== all.at(-1)) all.push(at);
    }
    return all;
  };
  it('an edge upwards, downwards or both', () => {
    const trace = film(0.052, 1e-4, square(0.01, 0.003));
    expect(catches(trace, { level: 2.5, edge: 'up' }, 0.052).map((t) => Math.round(t * 1000))).toEqual([10, 20, 30, 40, 50]);
    expect(catches(trace, { level: 2.5, edge: 'down' }, 0.052).map((t) => Math.round(t * 1000))).toEqual([3, 13, 23, 33, 43]);
    expect(catches(trace, { level: 2.5, edge: 'both' }, 0.021).map((t) => Math.round(t * 1000))).toEqual([3, 10, 13, 20]);
    expect(catches(trace, { level: 6, edge: 'up' }, 0.052)).toEqual([]);
  });
  it('a time in which nothing counts', () => {
    const trace = film(0.052, 1e-4, square(0.01, 0.003));
    expect(catches(trace, { level: 2.5, edge: 'up', hold: 0.015 }, 0.052).map((t) => Math.round(t * 1000))).toEqual([10, 30, 50]);
  });
  it('a pulse that was too short or too long', () => {
    // Every third pulse is 4 ms instead of 1 ms.
    const trace = film(0.092, 1e-4, (t) => square(0.01, Math.floor(t / 0.01 + 1e-9) % 3 === 2 ? 0.004 : 0.001)(t));
    const ms = (rule: Rule) => catches(trace, rule, 0.092).map((t) => Math.round(t * 1000));
    expect(ms({ level: 2.5, edge: 'up', pulse: { way: 'longer', seconds: 0.002 } })).toEqual([24, 54, 84]);
    expect(ms({ level: 2.5, edge: 'up', pulse: { way: 'shorter', seconds: 0.002 } })).toEqual([11, 31, 41, 61, 71, 91]);
    // The low times are 9 ms, and 6 ms after the long ones.
    expect(ms({ level: 2.5, edge: 'down', pulse: { way: 'shorter', seconds: 0.008 } })).toEqual([30, 60, 90]);
  });
  it('the first one only', () => {
    const trace = film(0.052, 1e-4, square(0.01, 0.003));
    const c = new Catcher({ level: 2.5, edge: 'up' }, 0.012);
    expect(c.follow(trace, read(trace), 0.05, true)).toBeCloseTo(0.02, 4);
    // And then the next one.
    expect(c.follow(trace, read(trace), 0.05, true)).toBeCloseTo(0.03, 4);
  });
});

describe('what is measured', () => {
  /** A sine of 2 V around 1 V: RMS = √(1² + 2²/2) = 1.732 V; from 10 to 90 % it takes 2·asin(0.8) / 2πf. */
  it('of a sine', () => {
    const trace = film(0.1, 1e-5, (t) => 1 + 2 * Math.sin(2 * Math.PI * 100 * t));
    const m = measureOf(trace, read(trace), 0.02, 0.1)!;
    expect(m.low).toBeCloseTo(-1, 2);
    expect(m.high).toBeCloseTo(3, 2);
    expect(m.height).toBeCloseTo(4, 2);
    expect(m.mean).toBeCloseTo(1, 2);
    expect(m.rms).toBeCloseTo(Math.sqrt(3), 2);
    expect(m.hertz).toBeCloseTo(100, 1);
    expect(m.duty).toBeCloseTo(0.5, 2);
    expect(m.rise! * 1000).toBeCloseTo(((2 * Math.asin(0.8)) / (2 * Math.PI * 100)) * 1000, 2);
  });
  /** RC: from 10 to 90 % it takes ln(9) · τ = 2.197 · τ. */
  it('of a capacitor that is charged', () => {
    const trace = film(0.02, 1e-5, (t) => 5 * (1 - Math.exp(-t / 0.001)));
    expect(measureOf(trace, read(trace), 0, 0.02)!.rise! * 1000).toBeCloseTo(Math.log(9), 2);
    expect(measureOf(trace, () => 5, 0, 0.02)!.rise).toBeUndefined();
  });
});

describe('a piece of a recording', () => {
  const rows = (strip: Strip) => Array.from(strip.times, (t, i) => [Number((t * 1000).toFixed(3)), Number(strip.volts[i]!.toFixed(2))]);
  it('stays when the recording goes on', () => {
    const trace = film(0.01, 1e-3, (t) => t * 1000);
    const strip = cut(trace, read(trace), 0.0025, 0.0055);
    expect(rows(strip)).toEqual([[2, 2], [3, 3], [4, 4], [5, 5], [6, 6]]);
    trace.add(0.011, new Float64Array([99]));
    expect(strip.read(1)).toBeCloseTo(3);
    expect(voltsAt(strip, strip.read, 0.0035)).toBeCloseTo(3.5);
  });
  it('has the edges of a fast line in it', () => {
    const trace = film(0.01, 1e-3, () => 1);
    const over: Overlay = { from: 0.0031, to: 0.0034, times: [0.0031, 0.0032, 0.0032, 0.0033, 0.0033, 0.0034], volts: [5, 5, 0, 0, 5, 5] };
    expect(rows(cut(trace, read(trace), 0.002, 0.005, [over]))).toEqual([[1, 1], [2, 1], [3, 1], [3.1, 1], [3.1, 5], [3.2, 5], [3.2, 0], [3.3, 0], [3.3, 5], [3.4, 5], [3.4, 1], [4, 1], [5, 1]]);
  });
  it('works two lines into one', () => {
    const [a, b] = [new Strip(Float64Array.from([0, 1, 1, 2]), Float32Array.from([4, 4, 6, 6])), new Strip(Float64Array.from([0, 2]), Float32Array.from([0, 2]))];
    expect(rows(mix(a, b, 'less'))).toEqual([[0, 4], [1000, 3], [1000, 5], [2000, 4]]);
    expect(rows(mix(a, b, 'times'))).toEqual([[0, 0], [1000, 4], [1000, 6], [2000, 12]]);
  });
});

describe('what holds an I2C line up', () => {
  const wires = (...modules: string[]) => modules.flatMap((m) => [`u:5V ${m}:VCC`, `u:GND1 ${m}:GND`, `u:A4 ${m}:SDA`, `u:A5 ${m}:SCL`]);
  const parallel = (...ohms: number[]) => 1 / ohms.reduce((sum, o) => sum + 1 / o, 0);
  it('the resistors of the circuit and those on the modules, all side by side', () => {
    const uno = 'arduino/uno-r3';
    const r: [string, { ohms: number }] = ['generic/resistor', { ohms: 4700 }];
    // The catalogue knows the resistors of one module, and takes 10 kΩ for another.
    const known = load('generic/gy-291').i2c!.ohms!;
    expect(known).toBe(4700);
    expect(load('generic/tiny-rtc-ds1307').i2c!.ohms).toBeUndefined();
    const ohms = (bench: Bench) => bench.pull('u', 'A4')!.ohms;
    const near = (got: number, hoped: number) => expect(Math.abs(got / hoped - 1)).toBeLessThan(0.02);
    near(ohms(wire({ u: uno, a: 'generic/gy-291' }, wires('a'))), known);
    near(ohms(wire({ u: uno, a: 'generic/tiny-rtc-ds1307', r }, [...wires('a'), 'u:5V r:1', 'r:2 u:A4'])), parallel(10_000, 4700));
    near(ohms(wire({ u: uno, a: 'generic/tiny-rtc-ds1307', b: 'generic/tiny-rtc-ds1307' }, wires('a', 'b'))), 5000);
  });
  it('more legs and longer wires are more to fill', () => {
    const one = wire({ u: 'arduino/uno-r3', a: 'generic/tiny-rtc-ds1307' }, wires('a')).pull('u', 'A4')!;
    const two = wire({ u: 'arduino/uno-r3', a: 'generic/tiny-rtc-ds1307', b: 'generic/tiny-rtc-ds1307' }, wires('a', 'b')).pull('u', 'A4')!;
    // Ten picofarads for each leg, and the wires.
    expect(two.stray - one.stray).toBeGreaterThan(10e-12);
    expect(one.stray).toBeLessThan(400e-12);
  });
});
