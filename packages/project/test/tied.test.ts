import { describe, expect, it } from 'vitest';
import { wire } from './desk.ts';

const micro = (microfarads: number): [string, Record<string, number>] => ['generic/capacitor-electrolytic', { microfarads }];
const ohm = (ohms: number): [string, Record<string, number>] => ['generic/resistor', { ohms }];

describe('a capacitor right across a supply', () => {
  const FED = { u: 'arduino/uno-r3', r: ohm(220), d: 'generic/led-5mm' } as const;
  const WIRES = ['u:D9 r:1', 'r:2 d:A', 'd:K u:GND1'];
  const wave = { hertz: 1000, duty: 0.5 };
  const run = (parts: Parameters<typeof wire>[0], wires: string[], looks = false) => {
    const b = wire({ ...FED, ...parts }, [...WIRES, ...wires]);
    if (looks) b.record([['u', '5V']]);
    b.drive('u', 'D9', wave);
    // Between two edges, where the number of steps is known.
    b.run(0.0502);
    const [from] = [b.changed, b.look()];
    b.run(0.2);
    return { steps: b.changed - from, seen: b.look(), b };
  };

  it('costs no steps once it is full, and changes nothing', () => {
    const [bare, held] = [run({}, []), run({ c: micro(10) }, ['u:5V c:+', 'u:GND2 c:-'])];
    expect(held.steps).toBe(bare.steps);
    expect(held.seen.light('d', 'A')).toBeCloseTo(bare.seen.light('d', 'A')!, 6);
    expect(held.seen.volts('c', '+')).toBeCloseTo(5, 2);
  });
  it('is followed step by step while an oscilloscope looks', () => {
    expect(run({ c: micro(10) }, ['u:5V c:+', 'u:GND2 c:-'], true).steps).toBeGreaterThan(2 * run({}, []).steps);
  });
  it('is followed where a resistor fills it', () => {
    const { b, steps } = run({ c: micro(100), k: ohm(1000) }, ['u:5V k:1', 'k:2 c:+', 'u:GND2 c:-']);
    expect(steps).toBeGreaterThan(run({}, []).steps);
    // 0.25 s of a time constant of 0.1 s.
    expect(b.look().volts('c', '+')).toBeGreaterThan(4);
  });
});
