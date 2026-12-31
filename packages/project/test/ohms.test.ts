import { describe, expect, it } from 'vitest';
import type { AllHands, End } from '../src/index.ts';
import { wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const r = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const hands = (h: Record<string, object>): AllHands => new Map(Object.entries(h)) as AllHands;

describe('an ohmmeter', () => {
  it('reads resistors, one behind the other and side by side', () => {
    const b = wire({ a: r(220), b: r(1000), c: r(1000) }, ['a:2 b:1', 'b:1 c:1', 'b:2 c:2']);
    expect(b.ohms(['a', '1'], ['a', '2'])!.ohms).toBeCloseTo(220, 3);
    expect(b.ohms(['a', '1'], ['b', '2'])!.ohms).toBeCloseTo(720, 3);
    expect(b.ohms(['b', '2'], ['a', '1'])!.ohms).toBeCloseTo(720, 3);
  });

  it('reads from one ohm to ten megaohms, and nothing where nothing leads', () => {
    for (const value of [1, 47, 4.7e6, 1e7]) expect(wire({ a: r(value) }, []).ohms(['a', '1'], ['a', '2'])!.ohms / value).toBeCloseTo(1, 2);
    const b = wire({ a: r(220), b: r(220) }, []);
    expect(b.ohms(['a', '1'], ['b', '1'])).toEqual({ ohms: Infinity });
    expect(b.ohms(['a', '1'], ['a', '1'])!.ohms).toBe(0);
  });

  it('does not mind that the circuit has power', () => {
    const b = wire({ u: uno, a: r(220), b: r(1000), p: 'generic/battery-9v' }, ['u:5V a:1', 'a:2 b:1', 'b:2 u:GND1', 'p:- u:GND2', 'p:+ u:D7', 'u:D8 a:1']);
    b.setHands(hands({ u: { pins: { D8: 'high' } } }));
    expect(b.ohms(['a', '1'], ['b', '1'])!.ohms).toBeCloseTo(220, 3);
    // Against ground when there is no black lead. The supply is off and does not lead back.
    expect(b.ohms(['a', '1'], null)!.ohms).toBeCloseTo(1220, 3);
    expect(b.ohms(['u', 'D7'], null)).toEqual({ ohms: Infinity });
    b.run(0.001);
    expect(b.look().volts('a', '1')).toBeCloseTo(5, 1);
  });

  it('finds the contact of a relay board that is closed at rest', () => {
    const b = wire({ y: 'seeed/grove-relay-2-channel', a: r(220) }, ['y:NC1 a:1']);
    expect(b.ohms(['y', 'COM1'], ['a', '2'])!.ohms).toBeCloseTo(220.1, 1);
    expect(b.ohms(['y', 'COM1'], ['y', 'NO1'])).toEqual({ ohms: Infinity });
  });

  it('needs a second end in a circuit without ground', () => {
    expect(wire({ a: r(220) }, []).ohms(['a', '1'], null)).toBeUndefined();
  });

  it('tells which way round a diode sits', () => {
    const [a, k]: End[] = [['d', 'A'], ['d', 'K']];
    const at = (id: string) => [wire({ d: id }, []).ohms(a!, k!)!, wire({ d: id }, []).ohms(k!, a!)!] as const;
    const [forward, back] = at('vishay/1n4148');
    expect(forward.ohms).toBe(Infinity);
    expect(forward.opens).toBeGreaterThan(0.5);
    expect(forward.opens).toBeLessThan(0.8);
    expect(back).toEqual({ ohms: Infinity });
    const [light, dark] = at('generic/led-5mm');
    expect(light.opens).toBeGreaterThan(1.6);
    expect(light.opens).toBeLessThan(2.1);
    expect(dark).toEqual({ ohms: Infinity });
    // A resistor behind the light does not count as a higher voltage.
    const b = wire({ d: 'generic/led-5mm', r: r(10_000) }, ['d:K r:1']);
    expect(b.ohms(a!, ['r', '2'])!.opens! / light.opens!).toBeGreaterThan(0.9);
  });

  it('follows the hands: a button, a knob, and the button on a board', () => {
    const b = wire({ s: 'generic/push-button-6mm', p: ['generic/potentiometer', { ohms: 10_000 }] }, []);
    const pins = [...b.items.get('generic/push-button-6mm')!.contacts![0]!];
    const press = (closed: number[], turned = 0.5) => (b.setHands(hands({ s: { closed }, p: { turned } })), b.ohms(['s', pins[0]!], ['s', pins[1]!])!.ohms);
    expect(press([])).toBe(Infinity);
    expect(press([0])).toBeLessThan(1);
    const [middle, end] = b.items.get('generic/potentiometer')!.contacts![0]!;
    press([], 0.25);
    expect(b.ohms(['p', middle!], ['p', end!])!.ohms).toBeCloseTo(2500, 0);
    const u = wire({ u: 'stmicroelectronics/nucleo-f401re' }, ['u:PC13 u:PC10']);
    expect(u.ohms(['u', 'PC13'], null)).toEqual({ ohms: Infinity });
    u.setHands(hands({ u: { pressed: ['PC13'] } }));
    expect(u.ohms(['u', 'PC13'], null)!.ohms).toBeLessThan(1);
  });

  it('sees the wire of a coil and a full capacitor as what they are', () => {
    const b = wire({ m: 'generic/stepper-28byj-48', c: ['generic/capacitor-ceramic', { nanofarads: 100 }] }, []);
    expect(b.ohms(['c', '1'], ['c', '2'])).toEqual({ ohms: Infinity });
    const m = b.items.get('generic/stepper-28byj-48')!;
    const coil = m.pins.slice(0, 2).map((p) => p.id);
    expect(b.ohms(['m', coil[0]!], ['m', coil[1]!])!.ohms).toBeGreaterThan(20);
  });
});
