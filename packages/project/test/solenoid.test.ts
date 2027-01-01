import { itemTurning } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import type { Hands } from '../src/index.ts';
import { Desk, load, wire } from './desk.ts';

describe('solenoid, a coil that moves a rod', () => {
  /** The 12 V one behind a MOSFET with its diode, as in the guide of the part. */
  const desk = () =>
    new Desk(
      wire(
        { u: 'arduino/uno-r3', s: 'adafruit/412-solenoid-12v', m: 'infineon/irlz44n', d: 'vishay/1n4007', p: 'mean-well/gst25a12-p1j' },
        ['p:+ s:+', 's:- m:D', 'm:S p:-', 'u:D9 m:G', 'u:GND1 p:-', 'd:K s:+', 'd:A s:-'],
      ),
    );

  it('moves its rod with full power and holds it with much less, which alone would not move it', () => {
    const d = desk();
    expect(d.bench.pulled('s')).toBe(false);
    d.set({ D9: { duty: 0.4, hertz: 490 } }, 0.2);
    expect(d.bench.pulled('s')).toBe(false);
    d.set({ D9: 'high' }, 0.002);
    expect(d.bench.pulled('s')).toBe(false);
    d.set({ D9: 'high' }, 0.1);
    expect(d.bench.pulled('s')).toBe(true);
    const held = d.mean({ D9: { duty: 0.4, hertz: 490 } }, 0.3);
    expect(d.bench.pulled('s')).toBe(true);
    expect(held.closed('s')).toEqual([0]);
    expect(Math.abs(held.amps('s', '+'))).toBeCloseTo(0.12, 2);
    d.set({ D9: 'low' }, 0.1);
    expect(d.bench.pulled('s')).toBe(false);
  });

  it('lets go behind a switch that leaks a little, without a diode', () => {
    const d = new Desk(
      wire({ u: 'arduino/uno-r3', s: 'generic/door-lock-12v', m: 'generic/lr7843-mosfet-module', p: 'mean-well/gst25a12-p1j' }, ['p:+ m:+', 'p:- m:-', 'u:D9 m:PWM', 'u:GND1 m:GND', 's:+ p:+', 's:- m:LOAD']),
    );
    const turn = (level: 'high' | 'low') => (d.set({ D9: level }, 0.1), d.bench.pulled('s'));
    expect([turn('low'), turn('high'), turn('low'), turn('high'), turn('low')]).toEqual([false, true, false, true, false]);
  });

  it('works either way round, and a relay tells the same of its coil', () => {
    const b = wire({ p: 'mean-well/gst25a12-p1j', s: 'adafruit/412-solenoid-12v', k: 'generic/slide-switch' }, ['p:- s:+', 's:- k:2', 'k:3 p:+']);
    const turn = (on: boolean) => (b.setHands(new Map<string, Hands>([['k', { closed: on ? [1] : [] }]])), b.run(0.1), b.pulled('s'));
    expect([turn(false), turn(true), turn(false)]).toEqual([false, true, false]);
    expect(b.pulled('p')).toBeUndefined();
    const d = new Desk(wire({ u: 'arduino/uno-r3', r: 'generic/relay-module-5v-1' }, ['u:5V r:DC+', 'u:GND1 r:DC-', 'u:D7 r:IN']));
    const on = [d.set({ D7: 'high' }, 0.05), d.bench.pulled('r')][1];
    const off = [d.set({ D7: 'low' }, 0.05), d.bench.pulled('r')][1];
    expect(on).toBe(!off);
  });

  it('has shapes that go with the rod', () => {
    for (const id of ['adafruit/412-solenoid-12v', 'adafruit/2776-solenoid-5v']) {
      const pieces = itemTurning(load(id)).filter((t) => t.slides);
      expect(pieces.some((t) => t.slides!.by[1] !== 0)).toBe(true);
      expect(pieces.every((t) => t.slides!.contact === 0)).toBe(true);
      // The frame and its label hide the rod that goes in. They are one piece without a body of its own.
      expect(pieces.filter((t) => t.slides!.by.every((n) => n === 0)).map((t) => t.solids.length)).toEqual(id.includes('412') ? [0] : []);
    }
  });
});
