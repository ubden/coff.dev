import { describe, expect, it } from 'vitest';
import { Desk, wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const mA = (amps: number) => Math.abs(amps) * 1000;

describe('loose parts in real circuits', () => {
  it('LD1117V33 makes 3.3 V out of 5 V and needs a little current itself', () => {
    const s = new Desk(wire({ u: uno, r: 'stmicroelectronics/ld1117v33', l: ohms(100) }, ['u:5V r:IN', 'u:GND1 r:GND', 'r:OUT l:1', 'l:2 u:GND2'])).set({});
    expect(s.volts('r', 'OUT')).toBeCloseTo(3.3, 1);
    expect(mA(s.amps('r', 'IN')) - mA(s.amps('l', '1'))).toBeCloseTo(10, 0);
  });

  it('IRF9540N switches plus, with a small transistor that pulls its gate', () => {
    const parts = { u: uno, q: 'infineon/irf9540n', b: 'generic/battery-9v', m: ohms(100), g: ohms(10_000), n: 'onsemi/2n3904', r: ohms(1000) };
    const d = new Desk(wire(parts, ['b:+ q:S', 'q:D m:1', 'm:2 b:-', 'b:- u:GND1', 'g:1 b:+', 'g:2 q:G', 'n:C q:G', 'n:E u:GND2', 'u:D8 r:1', 'r:2 n:B']));
    expect(mA(d.set({ D8: 'high' }).amps('m', '1'))).toBeGreaterThan(85);
    const off = d.set({ D8: 'low' });
    expect(mA(off.amps('m', '1'))).toBeLessThan(0.01);
    expect(off.volts('q', 'G')).toBeCloseTo(9, 1);
  });

  it('BD139 carries a motor that is too much for a pin', () => {
    const parts = { u: uno, q: 'onsemi/bd139', b: 'generic/battery-aa-4', m: 'generic/dc-motor-130', r: ohms(220), k: 'vishay/1n4007' };
    const d = new Desk(wire(parts, ['b:+ m:M1', 'm:M2 q:C', 'q:E b:-', 'b:- u:GND1', 'u:D8 r:1', 'r:2 q:B', 'k:A q:C', 'k:K b:+']));
    const on = d.set({ D8: 'high' }, 0.5);
    expect(on.volts('q', 'C')).toBeLessThan(0.5);
    expect(mA(on.amps('u', 'D8'))).toBeLessThan(20);
    expect(mA(d.set({ D8: 'low' }).amps('m', 'M1'))).toBeLessThan(0.01);
  });

  it('a relay without a board of its own closes when a transistor feeds its coil', () => {
    const parts = { u: uno, y: 'songle/srd-05vdc-sl-c', q: 'onsemi/2n3904', r: ohms(1000), k: 'vishay/1n4007', l: 'generic/led-5mm', s: ohms(220) };
    const d = new Desk(wire(parts, ['u:5V y:COIL1', 'y:COIL2 q:C', 'q:E u:GND1', 'u:D8 r:1', 'r:2 q:B', 'k:A q:C', 'k:K u:5V', 'u:5V y:COM', 'y:NO s:1', 's:2 l:A', 'l:K u:GND2']));
    const on = d.set({ D8: 'high' }, 0.05);
    expect(mA(on.amps('y', 'COIL1'))).toBeCloseTo(70, -1);
    expect(mA(on.amps('l', 'A'))).toBeGreaterThan(10);
    expect(mA(d.set({ D8: 'low' }, 0.05).amps('l', 'A'))).toBeLessThan(0.01);
  });

  it('a strong infrared light has the voltage of its datasheet at small and large currents', () => {
    const at = (value: number) => new Desk(wire({ u: uno, l: 'vishay/tsal6200', r: ohms(value) }, ['u:5V r:1', 'r:2 l:A', 'l:K u:GND1'])).set({});
    const [weak, strong] = [at(190), at(36.5)];
    expect(mA(weak.amps('l', 'A'))).toBeCloseTo(20, 0);
    expect(weak.volts('l', 'A')).toBeCloseTo(1.2, 1);
    expect(mA(strong.amps('l', 'A'))).toBeCloseTo(100, 0);
    expect(strong.volts('l', 'A')).toBeCloseTo(1.35, 2);
  });
});
