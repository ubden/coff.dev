import { describe, expect, it } from 'vitest';
import { Bench, type Hands } from '../src/index.ts';
import { build, Desk, wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const hands = (h: Record<string, Hands>) => new Map(Object.entries(h));
/** Times of the changes of a pin in microseconds, seen every `step` microseconds. */
function watch(b: Bench, uid: string, pin: string, seconds: number, step = 1): number[] {
  const seen: number[] = [];
  const start = b.time;
  let was: boolean | undefined;
  while (b.time < start + seconds) {
    b.run(step * 1e-6);
    const now = (b.probe(uid, pin, 'GND') ?? 0) > 2.5;
    if (was !== undefined && now !== was) seen.push((b.time - start) * 1e6);
    was = now;
  }
  return seen;
}

describe('servo SG90', () => {
  const desk = () => wire({ u: uno, s: 'towerpro/sg90', p: 'generic/battery-aa-4' }, ['p:+ s:VCC', 'p:- s:GND', 'u:GND1 p:-', 'u:D9 s:Signal']);
  const go = (b: Bench, us: number, seconds: number) => {
    b.setHands(hands({ u: { pins: { D9: { hertz: 50, duty: us / 20_000 } } } }));
    b.run(seconds);
    return b.turn('s')!;
  };

  it('goes to the angle of the pulse, not at once', () => {
    const b = desk();
    expect(b.turn('s')).toEqual({ turn: 0, shows: 90 });
    // 0.12 s for 60 degrees: 90 degrees take 0.18 s after the first pulse.
    expect(go(b, 500, 0.1).shows).toBeCloseTo(90 - 49, -1);
    expect(go(b, 500, 0.15).shows).toBeCloseTo(0, 0);
    expect(go(b, 2400, 0.5).shows).toBeCloseTo(180, 0);
    expect(go(b, 1450, 0.5)).toMatchObject({ turn: expect.closeTo(0, 0), shows: expect.closeTo(90, 0) });
  });

  it('takes much more current while it moves', () => {
    const b = desk();
    go(b, 500, 0.6);
    b.look();
    b.run(0.1);
    expect(Math.abs(b.look().amps('s', 'VCC')!)).toBeCloseTo(0.006, 3);
    go(b, 2400, 0.2);
    expect(Math.abs(b.look().amps('s', 'VCC')!)).toBeGreaterThan(0.2);
  });

  it('stops where it is when the pulses end', () => {
    const b = desk();
    go(b, 500, 0.5);
    go(b, 2400, 0.08);
    b.setHands(hands({ u: { pins: { D9: 'low' } } }));
    b.run(0.5);
    const at = b.turn('s')!.shows;
    expect(at).toBeGreaterThan(20);
    expect(at).toBeLessThan(80);
    b.run(0.5);
    expect(b.turn('s')!.shows).toBe(at);
  });

  it('stands still without its supply', () => {
    const b = wire({ u: uno, s: 'towerpro/sg90' }, ['u:GND1 s:GND', 'u:D9 s:Signal']);
    expect(go(b, 500, 0.5).shows).toBe(90);
  });
});

describe('distance sensor HC-SR04', () => {
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D7 d:Trig', 'u:D8 d:Echo'];
  const measure = (cm: number, trigger = 10) => {
    const b = wire({ u: uno, d: 'generic/hc-sr04' }, wires);
    const set = (D7: 'high' | 'low') => b.setHands(hands({ u: { pins: { D7 } }, d: { sense: { centimetres: cm } } }));
    set('low');
    b.run(0.001);
    set('high');
    b.run(trigger * 1e-6);
    set('low');
    const [up, down] = watch(b, 'd', 'Echo', 0.045, 5);
    return up === undefined ? undefined : down! - up;
  };

  it('answers with a pulse as long as the sound takes', () => {
    expect(measure(10)! / 58).toBeCloseTo(10, 0);
    expect(measure(200)! / 58).toBeCloseTo(201, -1);
  });
  it('gives up after 38 ms when nothing is there', () => expect(measure(400)).toBeCloseTo(38_000, -2));
  it('does not hear a trigger that is too short', () => expect(measure(10, 4)).toBeUndefined());
});

describe('sensors with a voltage', () => {
  it('LM35 gives 10 mV for each degree', () => {
    const b = wire({ u: uno, t: 'texas-instruments/lm35dz' }, ['u:5V t:+VS', 'u:GND1 t:GND', 'u:A0 t:VOUT']);
    const at = (celsius?: number) => {
      b.setHands(hands(celsius === undefined ? {} : { t: { sense: { celsius } } }));
      b.run(0.001);
      return b.probe('t', 'VOUT', 'GND');
    };
    expect(at(80)).toBeCloseTo(0.8, 3);
    expect(at(25)).toBeCloseTo(0.25, 3);
  });

  it('a joystick shares the supply', () => {
    const b = wire({ u: uno, j: 'generic/joystick-ky-023' }, ['u:3V3 j:5V', 'u:GND1 j:GND', 'u:A0 j:VRx', 'u:A1 j:VRy']);
    b.setHands(hands({ j: { sense: { across: 100, along: -50 } } }));
    b.run(0.001);
    expect(b.probe('j', 'VRx', 'GND')).toBeCloseTo(3.3, 2);
    expect(b.probe('j', 'VRy', 'GND')).toBeCloseTo(0.825, 2);
  });

  it('is silent without power', () => {
    const b = wire({ u: uno, t: 'texas-instruments/lm35dz' }, ['u:GND1 t:GND', 'u:A0 t:VOUT']);
    b.run(0.001);
    expect(b.probe('t', 'VOUT', 'GND')).toBeUndefined();
  });
});

describe('knob with clicks KY-040', () => {
  it('gives two pulses, one after the other, and the order tells the direction', () => {
    const b = wire({ u: uno, k: 'generic/rotary-encoder-ky-040' }, ['u:5V k:VCC', 'u:GND1 k:GND', 'u:D2 k:CLK', 'u:D3 k:DT']);
    const turn = (notches: number) => {
      b.setHands(hands({ u: { pins: { D2: 'up', D3: 'up' } }, k: { sense: { notches } } }));
      let seen = '';
      for (let i = 0; i < 60; i++) {
        b.run(0.0005);
        const now = ['CLK', 'DT'].map((p) => (b.probe('k', p, 'GND')! > 2.5 ? 1 : 0)).join('');
        if (!seen.endsWith(now)) seen += ` ${now}`;
      }
      return seen.trim();
    };
    expect(turn(1)).toBe('11 01 00 10 11');
    expect(turn(0)).toBe('11 10 00 01 11');
    // Two clicks are two rounds.
    expect(turn(2).split(' ')).toHaveLength(9);
  });
});

describe('level shifter', () => {
  const desk = () => wire({ u: uno, l: 'sparkfun/logic-level-converter', r: ['generic/resistor', { ohms: 100_000 }], q: ['generic/resistor', { ohms: 100_000 }] }, ['u:5V l:HV', 'u:3V3 l:LV', 'u:GND1 l:GND', 'u:D2 l:HV1', 'u:D3 l:LV2', 'l:LV1 r:1', 'r:2 u:GND2', 'l:HV2 q:1', 'q:2 u:GND2']);
  it('carries a signal both ways, each side at its own voltage', () => {
    const d = new Desk(desk());
    const volts = (pin: string) => d.bench.probe('l', pin, 'GND')!;
    d.set({ D2: 'low', D3: 'low' });
    expect([volts('LV1') < 0.8, volts('HV2') < 0.4]).toEqual([true, true]);
    d.set({ D2: 'high', D3: 'up' });
    // 100 kΩ on 10 kΩ take a little of it.
    expect(volts('LV1')).toBeCloseTo(3, 1);
    expect(volts('HV2')).toBeGreaterThan(4.5);
  });
});

describe('small stepper 28BYJ-48', () => {
  const four = [['D8'], ['D8', 'D9'], ['D9'], ['D9', 'D10'], ['D10'], ['D10', 'D11'], ['D11'], ['D11', 'D8']];
  const parts = { u: uno, d: 'generic/uln2003-stepper-driver', m: 'generic/stepper-28byj-48' };
  const wires = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D8 d:IN1', 'u:D9 d:IN2', 'u:D10 d:IN3', 'u:D11 d:IN4', 'd:A m:A', 'd:B m:B', 'd:C m:C', 'd:D m:D', 'd:VIN m:+'];
  const { project, items } = build(parts, wires.map((w) => w));
  const step = (b: Bench, place: number, seconds: number) => {
    const on = four[((place % 8) + 8) % 8]!;
    b.setHands(hands({ u: { pins: Object.fromEntries(['D8', 'D9', 'D10', 'D11'].map((p) => [p, on.includes(p) ? 'high' : 'low'])) } }));
    b.run(seconds);
  };
  const turned = (from: number, to: number, seconds: number) => {
    const b = new Bench(project, items);
    step(b, from, 0.05);
    const start = b.turn('m')!.turn;
    for (let i = from; i !== to; ) step(b, (i += Math.sign(to - i)), seconds);
    return b.turn('m')!.turn - start;
  };

  it('turns by one step for every change', () => {
    // Half steps: 4096 for a round.
    expect(turned(0, 64, 0.002)).toBeCloseTo((64 * 360) / 4096, 2);
    expect(turned(64, 0, 0.002)).toBeCloseTo((-64 * 360) / 4096, 2);
  });
  it('cannot follow when the steps come too fast', () => expect(Math.abs(turned(0, 256, 0.0002))).toBeLessThan(((256 * 360) / 4096) * 0.6));
});
