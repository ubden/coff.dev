import { expect, it } from 'vitest';
import { checkProject } from '../src/index.ts';
import { build, wire } from './desk.ts';

const LED = 'kingbright/wp56bhd';
const BATTERY = 'generic/battery-9v';

/** How often the light comes on in this time, and the milliamperes while it is on. */
function watch(parts: Parameters<typeof wire>[0], wires: string[], seconds: number): { times: number; milliamps: number } {
  const bench = wire(parts, wires);
  let [times, was, milliamps] = [0, false, 0];
  for (let t = 0; t < seconds; t += 0.01) {
    bench.run(0.01);
    const amps = bench.look().light('d', 'A')!;
    if (amps > 1e-3 && !was) times++;
    was = amps > 1e-3;
    // The light of a look is the mean since the last one.
    milliamps = Math.max(milliamps, amps * 1000);
  }
  return { times, milliamps };
}

it('blinks by itself, slower at a higher voltage', () => {
  const five = watch({ u: 'arduino/uno-r3', d: LED }, ['u:5V d:A', 'd:K u:GND1'], 10);
  expect(five.times).toBeGreaterThanOrEqual(27);
  expect(five.times).toBeLessThanOrEqual(29);
  expect(five.milliamps).toBeCloseTo(22, 0);
  const nine = watch({ b: BATTERY, d: LED }, ['b:+ d:A', 'd:K b:-'], 10);
  expect(nine.times).toBeGreaterThanOrEqual(21);
  expect(nine.times).toBeLessThanOrEqual(24);
  expect(nine.milliamps).toBeGreaterThan(28);
});

it('stays dark the wrong way round and below its voltage', () => {
  expect(watch({ u: 'arduino/uno-r3', d: LED }, ['u:5V d:K', 'd:A u:GND1'], 2).times).toBe(0);
  expect(watch({ b: 'generic/battery-aa-1', d: LED }, ['b:+ d:A', 'd:K b:-'], 2).times).toBe(0);
});

it('needs no resistor, but more than a small pin may give', () => {
  const findings = (wires: string[], board = 'arduino/uno-r3') => {
    const { project, items } = build({ u: board, d: LED }, wires);
    return checkProject(project, items).map((f) => f.rule);
  };
  expect(findings(['u:5V d:A', 'd:K u:GND1'])).toEqual([]);
  expect(findings(['u:D9 d:A', 'd:K u:GND1'])).toContain('pin-current');
  expect(findings(['u:3V3 d:A', 'd:K u:GND1'])).toContain('supply-low');
});
