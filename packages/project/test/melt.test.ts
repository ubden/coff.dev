import { describe, expect, it } from 'vitest';
import { Desk, load, wire } from './desk.ts';

/** Seconds until the fuse opens the circuit with this many times its rated current, or Infinity after `most` seconds. */
function opens(id: string, amps: string, times: number, most: number): number {
  const cold = load(id).limits.coldOhms!.by!.values[amps]!;
  const bench = wire({ p: 'mean-well/gst25a12-p1j', f: [id, { amps }], r: ['generic/resistor', { ohms: 12 / (Number(amps) * times) - cold }] }, ['p:+ f:1', 'f:2 r:1', 'r:2 p:-']);
  const flows = (): boolean => Math.abs(bench.look().amps('r', '1')) > 1e-6;
  bench.run(1e-5);
  expect(Math.abs(bench.look().amps('f', '1'))).toBeCloseTo(Number(amps) * times, 1);
  let [step, time] = [most / 2000, 0];
  for (; time < most; time += step) {
    bench.run(step);
    if (!flows()) return time + step;
  }
  return Infinity;
}

describe('fuses that melt', () => {
  it('keep to the times that the sheet of the glass fuse names', () => {
    for (const [id, amps] of [['littelfuse/227', '0.5'], ['littelfuse/227', '0.2'], ['schurter/ogn', '0.315']] as const) {
      expect(opens(id, amps, 1.5, 3600)).toBe(Infinity);
      expect(opens(id, amps, 2.1, 1800)).toBeLessThan(1800);
      const [slow, quick] = [opens(id, amps, 2.75, 2), opens(id, amps, 4, 0.3)];
      expect(slow).toBeGreaterThan(0.05);
      expect(slow).toBeLessThan(2);
      expect(quick).toBeGreaterThan(0.01);
      expect(quick).toBeLessThan(0.3);
    }
    expect(opens('littelfuse/227', '0.1', 10, 0.04)).toBeLessThan(0.02);
  });

  it('keep to the times of the very fast one and of the one for cars', () => {
    expect(opens('littelfuse/251', '0.5', 1, 4 * 3600)).toBe(Infinity);
    expect(opens('littelfuse/251', '0.5', 2, 2)).toBeLessThan(1);
    expect(opens('littelfuse/251', '0.5', 2.75, 0.6)).toBeLessThan(0.3);
    expect(opens('littelfuse/251', '0.5', 4, 0.06)).toBeLessThan(0.03);
    expect(opens('littelfuse/atof-287', '1', 1.1, 360_000)).toBe(Infinity);
    const [slow, quick] = [opens('littelfuse/atof-287', '1', 1.35, 600), opens('littelfuse/atof-287', '1', 2, 5)];
    expect(slow).toBeGreaterThan(0.35);
    expect(slow).toBeLessThan(600);
    expect(quick).toBeGreaterThan(0.1);
    expect(quick).toBeLessThan(5);
  });

  it('stay open after the current is gone, until a new one is put in', () => {
    const parts = { p: 'generic/battery-9v', s: 'generic/toggle-switch', f: ['littelfuse/251', { amps: '0.125' }] as [string, Record<string, string>], r: ['generic/resistor', { ohms: 18 }] as [string, Record<string, number>] };
    const pins = load('generic/toggle-switch').contacts![0]!;
    const wires = ['p:+ f:1', 'f:2 r:1', `r:2 s:${pins[0]}`, `s:${pins[1]} p:-`];
    const d = new Desk(wire(parts, wires));
    const turn = (on: boolean) => (d.bench.setHands(new Map([['s', { closed: on ? [0] : [] }]])), d.bench.run(0.5), Math.abs(d.bench.look().amps('r', '1')));
    turn(true);
    expect(turn(true)).toBeLessThan(1e-6);
    turn(false);
    expect(turn(true)).toBeLessThan(1e-6);
    expect(d.bench.look().overloads.filter((o) => o.kind === 'blown').map((o) => [o.uid, o.max])).toEqual([['f', 125]]);
  });

  it('do not melt at the start of a motor when only the end counts, but do when it is jammed', () => {
    const d = new Desk(wire({ p: 'mean-well/gst25a12-p1j', f: ['schurter/ogn', { amps: '0.5' }], m: 'generic/jgb37-520-12v' }, ['p:+ f:1', 'f:2 m:M1', 'm:M2 p:-']));
    expect(d.bench.rest().overloads).toEqual([]);
    expect(Math.abs(d.bench.look().amps('f', '1'))).toBeLessThan(0.1);
    d.bench.setHands(new Map([['m', { sense: { load: 100 } }]]));
    expect(d.bench.rest().overloads.map((o) => [o.kind, o.uid])).toEqual([['blown', 'f']]);
    expect(Math.abs(d.bench.look().amps('f', '1'))).toBeLessThan(1e-6);
  });

  it('go one by one when only the end counts: behind a fuse that is gone the next one stays whole', () => {
    const d = new Desk(wire({ p: 'mean-well/gst25a12-p1j', a: ['littelfuse/227', { amps: '0.2' }], b: ['littelfuse/227', { amps: '0.2' }], r: ['generic/resistor', { ohms: 12 }] }, ['p:+ a:1', 'a:2 b:1', 'b:2 r:1', 'r:2 p:-']));
    expect(d.bench.rest().overloads.filter((o) => o.kind === 'blown')).toHaveLength(1);
  });
});
