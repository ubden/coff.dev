import { describe, expect, it } from 'vitest';
import { Bench, crossingOf, joinWires, solveCircuit, Trace } from '../src/index.ts';
import { build, load } from './desk.ts';

describe('the trigger of an oscilloscope', () => {
  const trace = new Trace([0]);
  for (let i = 0; i <= 40; i++) trace.add(i / 1000, Float64Array.of([0, 1, 2, 3, 4, 3, 2, 1][i % 8]!));
  const volts = (i: number) => trace.volts(0, i);

  it('finds the last crossing of a level in one direction', () => {
    expect(crossingOf(trace, volts, { level: 2.5, falls: false }, 0, 0.04)).toBeCloseTo(0.0345, 6);
    expect(crossingOf(trace, volts, { level: 2.5, falls: true }, 0, 0.04)).toBeCloseTo(0.0375, 6);
    expect(crossingOf(trace, volts, { level: 2.5, falls: false }, 0, 0.02)).toBeCloseTo(0.0185, 6);
  });

  it('finds nothing when the level is never reached, or not in this time', () => {
    expect(crossingOf(trace, volts, { level: 4.5, falls: false }, 0, 0.04)).toBeUndefined();
    expect(crossingOf(trace, volts, { level: 2.5, falls: false }, 0.035, 0.04)).toBeUndefined();
  });
});

describe('a lead on a pin without a wire', () => {
  it('shows what the board does there', () => {
    const { project, items } = build({ u: 'arduino/uno-r3', r: ['generic/resistor', { ohms: 1000 }] }, ['u:5V r:1', 'r:2 u:GND1']);
    const alone = new Bench(project, items);
    expect(alone.knows('u', 'D9')).toBe(false);
    expect(alone.knows('u', 'D9') || alone.look().volts('u', 'D9')).toBeUndefined();
    alone.drive('u', 'D9', 'high', 5);
    // The lead comes later, and the pin still is what the program made of it.
    const b = new Bench(project, items, new Map(), alone, { touched: new Set(['u D9', 'u 3V3', 'u GND3']) });
    b.run(0.001);
    expect(b.look().volts('u', 'D9')).toBeCloseTo(5, 2);
    expect(b.look().volts('u', '3V3')).toBeCloseTo(3.3, 2);
    expect(b.look().volts('u', 'GND3')).toBeCloseTo(0, 6);
    b.drive('u', 'D9', 'low', 5);
    b.run(0.001);
    expect(b.look().volts('u', 'D9')).toBeCloseTo(0, 2);
  });
});

describe('a wire that ends on another wire', () => {
  it('meets it in a joint, and the current is shared there', () => {
    const { project, items } = build({ u: 'arduino/uno-r3', a: ['generic/resistor', { ohms: 1000 }], b: ['generic/resistor', { ohms: 500 }] }, ['u:5V a:1', 'a:2 u:GND1', 'b:2 u:GND1']);
    const joint = load('generic/solder-joint');
    const [first] = project.wires;
    const next = joinWires(project, joint, ['b', '1'], first!.id, [30, 40]);
    const all = new Map([...items, [joint.id, joint]]);
    expect(next.items.at(-1)).toMatchObject({ item: joint.id, at: [27.3, 37.3] });
    expect(next.wires).toHaveLength(5);
    expect(new Set(next.wires.filter((w) => [w.from[0], w.to[0]].includes(next.items.at(-1)!.uid)).map((w) => w.color))).toEqual(new Set([first!.color]));
    const solved = solveCircuit(next, all, new Map());
    // 5 mA through the one and 10 mA through the other come through the wire before the joint.
    expect(Math.abs(solved.wire(first!.id))).toBeCloseTo(0.015, 4);
    expect(next.wires.slice(-2).map((w) => Math.round(solved.wire(w.id) * 1e4) / 10)).toEqual([5, 10]);
    // Nothing happens without the wire.
    expect(joinWires(project, joint, ['b', '1'], 'gone', [0, 0])).toBe(project);
  });
});
