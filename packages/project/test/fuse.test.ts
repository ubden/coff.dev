import { describe, expect, it } from 'vitest';
import type { Hands } from '../src/index.ts';
import { wire } from './desk.ts';

describe('fuse MF-R050, which recovers', () => {
  /** Two loads at a 12 V supply behind the fuse, the second one behind a switch. */
  const desk = (ohms: number, more = 1000) =>
    wire(
      { p: 'mean-well/gst25a12-p1j', f: 'bourns/mf-r050', r: ['generic/resistor', { ohms }], s: 'generic/slide-switch', q: ['generic/resistor', { ohms: more }] },
      ['p:+ f:1', 'f:2 r:1', 'r:2 p:-', 'f:2 s:2', 's:3 q:1', 'q:2 p:-'],
    );
  const add = (on: boolean) => new Map<string, Hands>([['s', { closed: on ? [1] : [] }]]);
  const amps = (b: ReturnType<typeof desk>) => (b.look(), b.run(0.02), Math.abs(b.look().amps('f', '1')));
  const tells = (b: ReturnType<typeof desk>) => b.look().overloads.some((o) => o.uid === 'f' && o.kind === 'tripped');

  it('holds half an ampere for as long as you like', () => {
    const b = desk(24);
    b.run(200);
    expect(amps(b)).toBeCloseTo(12 / 24.77, 1);
    expect(tells(b)).toBe(false);
  });

  it('trips after some seconds with a lot of current, and much later with an ampere', () => {
    const when = (ohms: number) => {
      const b = desk(ohms);
      let t = 0;
      while (t < 200 && amps(b) > 0.4) (b.run(0.2), (t += 0.22));
      return t;
    };
    const quick = when(4);
    expect(quick).toBeGreaterThan(2);
    expect(quick).toBeLessThan(6);
    const slow = when(11.2);
    expect(slow).toBeGreaterThan(15);
    expect(slow).toBeLessThan(60);
  });

  it('then only lets through what keeps it hot, tells so, and works again when the load is gone', () => {
    const b = desk(1000, 2);
    b.setHands(add(true));
    b.run(10);
    // 0.75 W at 12 V.
    expect(amps(b)).toBeCloseTo(0.75 / 12, 2);
    b.run(0.1);
    expect(tells(b)).toBe(true);
    b.setHands(add(false));
    b.run(60);
    expect(amps(b)).toBeCloseTo(12 / 1000, 3);
    expect(tells(b)).toBe(false);
  });
});
