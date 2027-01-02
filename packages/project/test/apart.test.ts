import { describe, expect, it } from 'vitest';
import { checkProject } from '../src/index.ts';
import { build, Desk, wire } from './desk.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
type Parts = Parameters<typeof build>[0];

/** A load of 120 Ω on a 12 V supply of its own, behind the switch `s`. */
const load = { p: 'mean-well/gst25a12-p1j', r: ['generic/resistor', { ohms: 120 }] } as Parts;

describe('switches whose input has its own minus', () => {
  for (const id of ['generic/lr7843-mosfet-module', 'generic/d4184-isolated-module']) {
    const wires = ['p:+ s:+', 'p:- s:-', 's:+ r:1', 'r:2 s:LOAD', 'u:D9 s:PWM'];
    it(`${id} works although the two minus sides are not joined`, () => {
      const d = new Desk(wire({ u: UNO, s: id, ...load }, [...wires, 'u:GND1 s:GND']));
      expect(d.set({ D9: 'low' }).amps('r', '1')).toBeCloseTo(0, 4);
      expect(d.set({ D9: 'high' }).amps('r', '1')).toBeCloseTo(0.1, 2);
      const { project, items } = build({ u: UNO, s: id, ...load }, [...wires, 'u:GND1 s:GND']);
      expect(checkProject(project, items).filter((f) => f.level !== 'info').map((f) => f.title.en)).toEqual([]);
    });
    it(`${id} stays off without the way back for the signal, and below the lowest supply`, () => {
      expect(new Desk(wire({ u: UNO, s: id, ...load }, wires)).set({ D9: 'high' }).amps('r', '1')).toBeCloseTo(0, 4);
      const weak = new Desk(wire({ u: UNO, s: id, r: load['r']! }, ['u:5V s:+', 'u:GND2 s:-', 's:+ r:1', 'r:2 s:LOAD', 'u:D9 s:PWM', 'u:GND1 s:GND']));
      expect(weak.set({ D9: 'high' }).amps('r', '1')).toBeCloseTo(0, 4);
    });
  }

  it('a relay for direct current opens with 5 V, not with 3.3 V, and never closes when it is the wrong way round', () => {
    const wires = (up: string, down: string) => ['p:+ s:' + up, `s:${down} r:1`, 'r:2 p:-', 'u:GND1 s:4'];
    const uno = new Desk(wire({ u: UNO, s: 'crydom/d1d07', ...load }, [...wires('2', '1'), 'u:D9 s:3']));
    expect(uno.set({ D9: 'low' }).amps('r', '1')).toBeCloseTo(0, 4);
    expect(uno.set({ D9: 'high' }).amps('r', '1')).toBeCloseTo(0.1, 2);
    const esp = [...wires('2', '1'), 'u:GPIO25 s:3'];
    expect(new Desk(wire({ u: ESP, s: 'crydom/d1d07', ...load }, esp)).set({ GPIO25: 'high' }).amps('r', '1')).toBeCloseTo(0, 4);
    const { project, items } = build({ u: ESP, s: 'crydom/d1d07', ...load }, esp);
    expect(checkProject(project, items).some((f) => f.level !== 'info' && f.pins.some(([uid, pin]) => uid === 's' && pin === '3'))).toBe(true);
    const turned = new Desk(wire({ u: UNO, s: 'crydom/d1d07', ...load }, [...wires('1', '2'), 'u:D9 s:3']));
    expect(turned.set({ D9: 'low' }).amps('r', '1')).toBeGreaterThan(0.08);
  });

  it('a relay with a light and transistors needs a few milliamps and lets the current go either way', () => {
    const ohms = (ohms: number, way: [string, string]) =>
      new Desk(wire({ u: UNO, s: 'panasonic/aqy212eh', o: ['generic/resistor', { ohms }], ...load }, ['u:D9 o:1', 'o:2 s:1', 's:2 u:GND1', `p:+ s:${way[0]}`, `s:${way[1]} r:1`, 'r:2 p:-']));
    for (const way of [['3', '4'], ['4', '3']] as [string, string][]) {
      const d = ohms(470, way);
      expect(d.set({ D9: 'low' }).amps('r', '1')).toBeCloseTo(0, 4);
      expect(d.set({ D9: 'high' }).amps('r', '1')).toBeCloseTo(0.1, 2);
      expect(d.set({ D9: 'high' }).amps('o', '1')).toBeCloseTo(0.008, 3);
    }
    expect(ohms(10_000, ['3', '4']).set({ D9: 'high' }).amps('r', '1')).toBeCloseTo(0, 4);
    const { project, items } = build({ u: UNO, s: 'panasonic/aqy212eh' }, ['u:D9 s:1', 's:2 u:GND1']);
    expect(checkProject(project, items).map((f) => f.rule)).toContain('led-no-resistor');
  });
});

describe('an input that is a small light', () => {
  const half = (parts: Parts, wires: string[]) => ((d) => checkProject(d.project, d.items))(build(parts, wires)).filter((f) => f.rule === 'one-wire-input');
  it('is named with the end that hangs loose', () => {
    const module = (wires: string[]) => half({ u: UNO, s: 'generic/d4184-isolated-module', ...load }, ['p:+ s:+', 'p:- s:-', ...wires]);
    const [found, ...more] = module(['u:D9 s:PWM']);
    expect(more).toEqual([]);
    expect(found?.pins).toEqual([['s', 'GND'], ['s', 'PWM']]);
    expect(found?.text.en).toContain('PWM of ');
    expect(found?.text.en).toContain('Connect GND to GND of the board');
    expect(module(['u:D9 s:PWM', 'u:GND1 s:GND'])).toEqual([]);
    expect(module([])).toEqual([]);
    expect(module(['u:GND1 s:GND'])).toEqual([]);
    for (const wire of ['u:D9 s:3', 'u:GND1 s:4']) expect(half({ u: UNO, s: 'crydom/d1d07' }, [wire])).toHaveLength(1);
  });

  it('hangs on the plus of the board where a low level switches it on', () => {
    const relays = { u: UNO, s: ['generic/relay-module-5v-2', { jumper: 'off' }] as [string, Record<string, string>], ...load };
    const [found, ...more] = half(relays, ['u:D7 s:IN1', 'u:D8 s:IN2', 'u:GND1 s:GND1', 'p:+ s:JD-VCC', 'p:- s:GND2']);
    expect(more).toEqual([]);
    expect(found?.text.en).toContain('Connect VCC to the plus of the board');
    expect(half(relays, ['u:5V s:VCC', 'u:D7 s:IN1', 'u:GND1 s:GND1'])).toEqual([]);
  });
});
