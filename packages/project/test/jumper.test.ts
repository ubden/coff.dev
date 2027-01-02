import { describe, expect, it } from 'vitest';
import { checkProject } from '../src/index.ts';
import { build, Desk, wire } from './desk.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
type Parts = Parameters<typeof build>[0];
const findings = (parts: Parts, wires: string[]) => ((d) => checkProject(d.project, d.items))(build(parts, wires));

describe('a relay board whose coils can have a supply of their own', () => {
  const MODULE = 'generic/relay-module-5v-2';
  const set = (jumper: 'on' | 'off'): Parts[string] => [MODULE, { jumper }];
  const load = { b: 'generic/battery-9v', r: ['generic/resistor', { ohms: 90 }] } as Parts;
  const contact = ['b:+ m:COM1', 'm:NO1 r:1', 'r:2 b:-'];
  const control = ['u:5V m:VCC', 'u:GND1 m:GND1', 'u:D7 m:IN1'];
  const own = ['p:+ m:JD-VCC', 'p:- m:GND2'];
  const supply = { p: ['korad/ka3005d', { volts: 5 }] } as Parts;

  it('takes the coil from the board while the jumper is on', () => {
    const d = new Desk(wire({ u: UNO, m: set('on'), ...load }, [...control, ...contact]));
    expect(d.set({ D7: 'high' }).amps('r', '1')).toBeCloseTo(0, 4);
    const on = d.set({ D7: 'low' });
    expect(on.amps('r', '1')).toBeGreaterThan(0.08);
    // The coil and the two lights of the input.
    expect(Math.abs(on.amps('m', 'VCC'))).toBeCloseTo(0.0735, 2);
    expect(Math.abs(on.amps('m', 'IN1'))).toBeCloseTo(0.002, 3);
    // Nobody drives the input: no light, no relay.
    expect(new Desk(wire({ u: UNO, m: set('on'), ...load }, ['u:5V m:VCC', 'u:GND1 m:GND1', ...contact])).set({}).amps('r', '1')).toBeCloseTo(0, 4);
  });

  it('takes it from the other supply without the jumper, and stays off when there is none', () => {
    const none = new Desk(wire({ u: UNO, m: set('off'), ...load }, [...control, ...contact]));
    expect(none.set({ D7: 'low' }).amps('r', '1')).toBeCloseTo(0, 4);
    expect(findings({ u: UNO, m: set('off') }, control).filter((f) => f.rule === 'no-supply').map((f) => f.pins)).toEqual([[['m', 'JD-VCC']]]);
    expect(findings({ u: UNO, m: set('on') }, control).filter((f) => f.rule === 'no-supply')).toEqual([]);
    // Both sides are apart: the minus of the coils does not go to the board.
    const d = new Desk(wire({ u: UNO, m: set('off'), ...load, ...supply }, ['u:5V m:VCC', 'u:D7 m:IN1', ...own, ...contact]));
    const grounds = (wires: string[]) => findings({ u: UNO, m: set('off'), ...supply }, ['u:5V m:VCC', 'u:D7 m:IN1', ...wires]).filter((f) => f.rule === 'no-common-ground').length;
    expect(grounds(own)).toBe(0);
    // A second supply at an input of the same module does need the ground of the board.
    expect(grounds(['p:+ m:IN2', 'p:- m:COM1'])).toBe(1);
    expect(d.set({ D7: 'high' }).amps('r', '1')).toBeCloseTo(0, 4);
    const on = d.set({ D7: 'low' });
    expect(on.amps('r', '1')).toBeGreaterThan(0.08);
    expect(Math.abs(on.amps('m', 'VCC'))).toBeCloseTo(0.002, 3);
    expect(Math.abs(on.amps('m', 'JD-VCC'))).toBeCloseTo(0.0715, 2);
    // The relays alone, without VCC for the lights of the inputs, never switch.
    const dark = new Desk(wire({ u: UNO, m: set('off'), ...load, ...supply }, ['u:GND1 m:GND1', 'u:D7 m:IN1', ...own, ...contact]));
    expect(dark.set({ D7: 'low' }).amps('r', '1')).toBeCloseTo(0, 4);
  });

  it('works with the 3.3 V of a board at VCC and 5 V for the coils, without an alarm', () => {
    const parts = { u: ESP, m: set('off'), ...load, ...supply };
    const wires = ['u:3V3 m:VCC', 'u:GND1 m:GND1', 'u:GPIO25 m:IN1', ...own, ...contact];
    const d = new Desk(wire(parts, wires));
    expect(d.set({ GPIO25: 'high' }).amps('r', '1')).toBeCloseTo(0, 4);
    expect(d.set({ GPIO25: 'low' }).amps('r', '1')).toBeGreaterThan(0.08);
    expect(d.set({ GPIO25: 'low' }).overloads.filter((o) => o.uid === 'm')).toEqual([]);
    expect(findings(parts, wires).filter((f) => f.level !== 'info').map((f) => f.title.en)).toEqual([]);
    // With the jumper on the coils get the 3.3 V as well, and that is too little.
    const weak = { u: ESP, m: set('on') };
    expect(findings(weak, wires.slice(0, 3)).map((f) => f.rule)).toContain('supply-low');
  });
});

describe('the supply that sits on the end of a breadboard', () => {
  /** Volts on both lines, each with a small load, for the two jumpers and the button. */
  const lines = (props: Record<string, string>): [number, number] => {
    const d = new Desk(wire({ a: 'generic/battery-9v', m: ['generic/mb102-supply', props], l: ['generic/resistor', { ohms: 1000 }], r: ['generic/resistor', { ohms: 1000 }] }, ['a:+ m:VIN', 'a:- m:GND', 'm:L+1 l:1', 'l:2 m:L-1', 'm:R+1 r:1', 'r:2 m:R-1']));
    const now = d.set({});
    return [now.amps('l', '1') * 1000, now.amps('r', '1') * 1000];
  };

  it('follows its two jumpers and its button', () => {
    const near = (props: Record<string, string>, left: number, right: number) => lines(props).forEach((volts, i) => expect(volts).toBeCloseTo([left, right][i]!, 1));
    near({}, 5, 3.3);
    near({ left: '3.3', right: '5' }, 3.3, 5);
    near({ left: '0' }, 0, 3.3);
    near({ button: 'off' }, 0, 0);
  });

  it('says that its button is off, and knows the volts of a moved jumper', () => {
    const parts = (props: Record<string, string>): Parts => ({ a: 'generic/battery-9v', m: ['generic/mb102-supply', props], s: 'generic/aht20-bmp280' });
    const wires = ['a:+ m:VIN', 'a:- m:GND', 'm:R+1 s:VDD', 'm:R-1 s:GND'];
    expect(findings(parts({}), wires).filter((f) => f.level !== 'info')).toEqual([]);
    expect(findings(parts({ button: 'off' }), wires).map((f) => f.rule)).toContain('switched-off');
    expect(findings(parts({ right: '5' }), wires).map((f) => f.rule)).toContain('supply-high');
  });
});
