import { describe, expect, it } from 'vitest';
import { solveCircuit, variedOhms, type Hands } from '../src/index.ts';
import { load, made, wire } from './desk.ts';
import { build, catalogue } from './fixtures.ts';

const ohms = (value: number) => ({ item: 'resistor', props: { ohms: value } });
const solve = (parts: Parameters<typeof build>[0], wires: string, hands: Record<string, Hands> = {}) => {
  const project = build(parts, wires);
  return { project, ...solveCircuit(project, catalogue, new Map(Object.entries(hands))) };
};
const high = (...pins: string[]): Hands => ({ pins: Object.fromEntries(pins.map((p) => [p, 'high'])) });

describe('solveCircuit', () => {
  it('divides a voltage as the formula says', () => {
    const s = solve({ u: 'uno', a: ohms(1000), b: ohms(2000) }, 'u.5V-a.1 a.2-b.1 b.2-u.GND1');
    expect(s.volts('b', '1')).toBeCloseTo((5 * 2000) / 3000, 3);
    expect(s.amps('a', '1') * 1000).toBeCloseTo(5 / 3, 3);
    // What comes out of the supply is what flows through the resistors.
    expect(s.amps('u', '5V')).toBeCloseTo(-s.amps('a', '1'), 9);
    expect(s.overloads).toEqual([]);
  });

  it('knows no voltage where a leg hangs in the air', () => {
    const s = solve({ u: 'uno', a: ohms(1000), d: 'led' }, 'u.5V-a.1 u.GND1-d.K u.D2-u.D3');
    // No current flows, so the free leg has the voltage of the other one.
    expect(s.volts('a', '2')).toBeCloseTo(5, 5);
    expect(s.volts('d', 'A')).toBeUndefined();
    expect(s.volts('u', 'D2')).toBeUndefined();
    expect(solve({ r: ohms(100) }, '').volts('r', '1')).toBeUndefined();
  });

  it('lights an LED when the pin is 1 and only then', () => {
    const wires = 'u.D2-r.1 r.2-d.A d.K-u.GND1';
    const on = solve({ u: 'uno', r: ohms(220), d: 'led' }, wires, { u: high('D2') });
    expect(on.light('d', 'A')! * 1000).toBeGreaterThan(12);
    expect(on.light('d', 'A')! * 1000).toBeLessThan(14);
    expect(on.light('d', 'K')).toBe(on.light('d', 'A'));
    const off = solve({ u: 'uno', r: ohms(220), d: 'led' }, wires, { u: { pins: { D2: 'low' } } });
    expect(off.light('d', 'A')).toBeCloseTo(0, 6);
    expect(solve({ u: 'uno', r: ohms(220), d: 'led' }, wires).light('d', 'A')).toBeCloseTo(0, 6);
    expect(solve({ u: 'uno', r: ohms(220), d: 'led' }, 'u.D2-r.1 r.2-d.K d.A-u.GND1', { u: high('D2') }).light('d', 'A')).toBeCloseTo(0, 6);
  });

  it('says what is too much', () => {
    const s = solve({ u: 'uno', d: 'led' }, 'u.D2-d.A d.K-u.GND1', { u: high('D2') });
    expect(s.overloads.map((o) => o.kind).sort()).toEqual(['light', 'pin']);
    expect(solve({ u: 'uno', m: 'spin' }, 'u.3V3-m.1 m.2-u.GND1').overloads).toMatchObject([{ kind: 'rail', uid: 'u', pin: '3V3', max: 50 }]);
    expect(solve({ m: 'mains', s: 'spin' }, 'm.PLUS-s.1 s.2-m.MINUS').overloads).toMatchObject([{ kind: 'volts', uid: 's' }]);
  });

  it('switches everything off at a short', () => {
    const s = solve({ u: 'uno', r: ohms(220) }, 'u.5V-u.GND1 u.3V3-r.1 r.2-u.GND2');
    expect(s.short).toEqual({ uid: 'u', pin: '5V' });
    expect(s.volts('u', '5V')).toBeUndefined();
  });

  it('a supply made for more is not short at five amperes', () => {
    const cell = load('generic/battery-holder-18650');
    /** So many resistors of 1 Ω side by side. */
    const amps = (id: string, count: number) => {
      const all = Array.from({ length: count }, (_, i) => `r${i}`);
      return wire({ p: id, ...Object.fromEntries(all.map((r) => [r, ['generic/resistor', { ohms: 1 }]])) }, all.flatMap((r) => [`p:+ ${r}:1`, `${r}:2 p:-`])).rest();
    };
    for (const [id, value] of [['test/weak-cell', 1000], ['test/strong-cell', 10_000]] as const) made.set(id, { ...cell, id, limits: { ...cell.limits, railMilliampsMax: { value, source: 'x' } } } as typeof cell);
    expect(amps('test/weak-cell', 2).short).toEqual({ uid: 'p', pin: '+' });
    expect(amps('test/strong-cell', 2).short).toBeUndefined();
    expect(amps('test/strong-cell', 2).amps('r0', '1')).toBeGreaterThan(3);
    expect(amps('test/strong-cell', 6).short).toEqual({ uid: 'p', pin: '+' });
  });

  it('keeps the supply when a pin that comes first in the drawing sits on it', () => {
    expect(solve({ u: 'uno', r: ohms(220) }, 'u.D2-u.5V u.5V-r.1 r.2-u.GND2').volts('r', '1')).toBeCloseTo(5, 1);
    expect(wire({ u: 'arduino/uno-r3' }, ['u:GND1 u:5V']).rest().short).toEqual({ uid: 'u', pin: '5V' });
  });

  it('follows a button with the resistor inside the chip', () => {
    const wires = 'u.D2-b.1 b.3-u.GND1';
    const up: Hands = { pins: { D2: 'up' } };
    expect(solve({ u: 'uno', b: 'press' }, wires, { u: up }).volts('u', 'D2')).toBeCloseTo(5, 3);
    expect(solve({ u: 'uno', b: 'press' }, wires, { u: up, b: { closed: [0] } }).volts('u', 'D2')).toBeCloseTo(0, 3);
    expect(solve({ u: 'uno', b: 'press' }, wires).volts('u', 'D2')).toBeUndefined();
    const way = 'u.5V-s.1 u.GND1-s.3 s.2-u.D2';
    expect(solve({ u: 'uno', s: 'slide' }, way).volts('u', 'D2')).toBeCloseTo(5, 3);
    expect(solve({ u: 'uno', s: 'slide' }, way, { s: { closed: [1] } }).volts('u', 'D2')).toBeCloseTo(0, 3);
  });

  it('turns a knob and dims a light sensor', () => {
    const wires = 'u.5V-k.1 u.GND1-k.3 k.2-u.A0';
    expect(solve({ u: 'uno', k: 'knob' }, wires).volts('u', 'A0')).toBeCloseTo(2.5, 3);
    expect(solve({ u: 'uno', k: 'knob' }, wires, { k: { turned: 0.2 } }).volts('u', 'A0')).toBeCloseTo(4, 2);
    expect(solve({ u: 'uno', k: 'knob' }, wires, { k: { turned: 1 } }).volts('u', 'A0')).toBeCloseTo(0, 2);
    expect(variedOhms([{ ohms: 1e6 }, { ohms: 1e4 }, { ohms: 100 }], 0.25)).toBeCloseTo(1e5, 3);
    const s = solve({ u: 'uno', l: 'light', r: ohms(10_000) }, 'u.5V-l.1 l.2-u.A0 u.A0-r.1 r.2-u.GND1', { l: { turned: 0.5 } });
    expect(s.volts('u', 'A0')).toBeCloseTo(2.5, 3);
  });

  it('switches a motor with a transistor and stops the kick with a diode', () => {
    const parts = { u: 'uno', q: 'npn', r: ohms(1000), m: 'spin', d: 'diode' };
    const wires = 'u.D2-r.1 r.2-q.B q.E-u.GND1 q.C-m.2 m.1-u.5V d.K-m.1 d.A-m.2';
    const on = solve(parts, wires, { u: high('D2') });
    expect(on.volts('q', 'C')).toBeLessThan(0.3);
    expect(on.volts('q', 'B')).toBeCloseTo(0.75, 1);
    expect(on.amps('m', '1')).toBeCloseTo(4.8 / 20, 1);
    expect(on.amps('d', 'A')).toBeCloseTo(0, 6);
    expect(on.overloads).toEqual([]);
    expect(solve(parts, wires, { u: { pins: { D2: 'low' } } }).amps('m', '1')).toBeCloseTo(0, 6);
    // 10 kΩ at the base let too little through: the transistor is only half open.
    expect(solve({ ...parts, r: ohms(47_000) }, wires, { u: high('D2') }).volts('q', 'C')).toBeGreaterThan(2);
  });

  it('opens a MOSFET', () => {
    const parts = { u: 'uno', q: 'mosfet', m: 'spin' };
    const wires = 'u.D2-q.G q.S-u.GND1 q.D-m.2 m.1-u.5V';
    expect(solve(parts, wires, { u: high('D2') }).amps('m', '1')).toBeCloseTo(0.25, 2);
    expect(solve(parts, wires, { u: { pins: { D2: 'low' } } }).amps('m', '1')).toBeCloseTo(0, 6);
  });

  it('holds a voltage with a Zener diode', () => {
    const s = solve({ m: 'mains', r: ohms(1000), z: 'zener' }, 'm.PLUS-r.1 r.2-z.K z.A-m.MINUS');
    expect(s.volts('z', 'K')).toBeGreaterThan(5);
    expect(s.volts('z', 'K')).toBeLessThan(5.2);
    expect(s.amps('z', 'A') * 1000).toBeCloseTo(-6.9, 1);
  });

  it('works out regulators', () => {
    const seven = solve({ m: 'mains', g: 'regulator', r: ohms(100) }, 'm.PLUS-g.IN g.GND-m.MINUS g.OUT-r.1 r.2-m.MINUS');
    expect(seven.volts('r', '1')).toBeCloseTo(5, 2);
    // The rest becomes heat.
    expect(seven.amps('m', 'PLUS')).toBeCloseTo(-0.05, 3);
    const set = solve({ m: 'mains', a: 'adjust', r: ohms(240), s: ohms(720), l: ohms(100) }, 'm.PLUS-a.IN a.OUT-r.1 r.2-a.ADJ a.ADJ-s.1 s.2-m.MINUS a.OUT-l.1 l.2-m.MINUS');
    expect(set.volts('l', '1')).toBeCloseTo(5, 1);
    const low = solve({ u: 'uno', a: 'adjust', r: ohms(240), s: ohms(720) }, 'u.5V-a.IN a.OUT-r.1 r.2-a.ADJ a.ADJ-s.1 s.2-u.GND1');
    expect(low.volts('a', 'OUT')).toBeCloseTo(2, 1);
    const screw = solve({ m: 'mains', s: 'screw', r: ohms(100) }, 'm.PLUS-s.IN m.MINUS-s.GND s.OUT-r.1 r.2-m.MINUS');
    expect(screw.volts('r', '1')).toBeCloseTo(5, 1);
    expect(screw.amps('m', 'PLUS')).toBeCloseTo((-0.05 * 5) / 12 / 0.9, 3);
  });

  it('pulls a relay that a pin switches', () => {
    const wires = 'u.5V-r.VCC u.GND1-r.GND u.D2-r.IN b.PLUS-r.COM r.NO-l.1 l.2-b.MINUS';
    const parts = { u: 'uno', r: 'relay', b: 'mains', l: ohms(1000) };
    expect(solve(parts, wires, { u: high('D2') }).amps('l', '1') * 1000).toBeCloseTo(12, 1);
    expect(solve(parts, wires, { u: high('D2') }).closed('r')).toHaveLength(1);
    expect(solve(parts, wires, { u: { pins: { D2: 'low' } } }).amps('l', '1')).toBeCloseTo(0, 6);
  });

  it('passes a signal through an optocoupler', () => {
    const s = solve({ u: 'uno', r: ohms(220), o: 'opto', m: 'mains', p: ohms(10_000) }, 'u.D2-r.1 r.2-o.A o.K-u.GND1 m.PLUS-p.1 p.2-o.C o.E-m.MINUS', { u: high('D2') });
    expect(s.volts('o', 'C')).toBeLessThan(0.3);
    expect(s.light('o', 'A')! * 1000).toBeGreaterThan(10);
    // Only light goes from one side to the other. With a small resistor half of its current is not enough to pull the pin down.
    const weak = solve({ u: 'uno', r: ohms(220), o: 'opto', m: 'mains', p: ohms(1000) }, 'u.D2-r.1 r.2-o.A o.K-u.GND1 m.PLUS-p.1 p.2-o.C o.E-m.MINUS', { u: high('D2') });
    expect(weak.volts('o', 'C')).toBeCloseTo(12 - weak.light('o', 'A')! * 0.5 * 1000, 1);
  });

  it('knows that a pin is no power supply', () => {
    const s = solve({ u: 'uno', r: ohms(100) }, 'u.D2-r.1 r.2-u.GND1 u.D3-u.GND2', { u: high('D2', 'D3') });
    // 25 ohms inside the chip: 4 V are left at 40 mA, and a pin on ground gives 200 mA at most.
    expect(s.volts('u', 'D2')).toBeCloseTo(4, 2);
    expect(s.amps('u', 'D3')).toBeCloseTo(-0.2, 3);
    expect(s.overloads.filter((o) => o.kind === 'pin').map((o) => o.pin)).toContain('D3');
    expect(s.short).toBeUndefined();
  });

  it('gives every wire its share', () => {
    const s = solve({ u: 'uno', a: ohms(1000), b: ohms(1000) }, 'u.5V-a.1 a.1-b.1 a.2-u.GND1 b.2-u.GND2 u.5V-a.1');
    const [first, onward, , , twin] = s.project.wires.map((w) => s.wire(w.id) * 1000);
    expect(onward).toBeCloseTo(5, 2);
    // Two wires side by side carry half each.
    expect(first).toBeCloseTo(5, 2);
    expect(twin).toBeCloseTo(5, 2);
  });

  it('brings the current back through any ground pin of the board', () => {
    const s = solve({ u: 'uno', a: ohms(1000), b: ohms(1000) }, 'u.5V-a.1 a.2-u.GND2 u.5V-b.1 b.2-u.GND1');
    expect(s.project.wires.map((w) => Math.round(s.wire(w.id) * 1e5) / 100)).toEqual([5, 5, 5, 5]);
  });

  it('keeps circuits without a common ground apart', () => {
    const s = solve({ u: 'uno', m: 'mains', r: ohms(1200) }, 'm.PLUS-r.1 r.2-m.MINUS u.5V-u.D2');
    expect(s.amps('r', '1') * 1000).toBeCloseTo(10, 2);
    expect(s.volts('u', 'D2')).toBeCloseTo(5, 3);
  });

  it('counts chips only with the current they need', () => {
    const s = solve({ u: 'uno', s: 'sonar', x: 'expander' }, 'u.5V-s.VCC u.GND1-s.GND u.5V-x.VCC u.GND1-x.GND');
    expect(s.amps('u', '5V') * 1000).toBeCloseTo(-15, 2);
    expect(s.skipped).toContain('s');
  });
});
