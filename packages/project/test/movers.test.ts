import { drawTurning, itemLights, itemTurning } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { Bench, itemGrips, type Hands, type PinHand } from '../src/index.ts';
import { build, Desk, load, made, wire } from './desk.ts';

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

it('a light barrier takes the beam for cut while its sending half has no power', () => {
  const seen = (more: string[]) => {
    const b = wire({ u: uno, x: 'adafruit/2168-break-beam' }, ['u:5V x:VCC', 'u:GND1 x:GND', 'u:D2 x:OUT', ...more]);
    const at = (touch: number) => {
      b.setHands(hands({ u: { pins: { D2: 'up' } }, x: { sense: { touch } } }));
      b.run(0.01);
      return b.probe('u', 'D2', 'GND1')! > 2.5;
    };
    return [at(0), at(1), at(0)];
  };
  expect(seen(['u:5V x:LED+', 'u:GND1 x:LED-'])).toEqual([true, false, true]);
  expect(seen([])).toEqual([false, false, false]);
});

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

  it('hears no signal without a common ground', () => {
    const b = wire({ u: uno, s: 'towerpro/sg90', p: 'generic/battery-aa-4' }, ['p:+ s:VCC', 'p:- s:GND', 'u:D9 s:Signal']);
    expect(go(b, 500, 0.5).shows).toBe(90);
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

describe('knob with clicks', () => {
  it.each([
    ['generic/rotary-encoder-ky-040', 'CLK', 'DT', 'GND', ['u:5V k:VCC']],
    ['bourns/pec11r-4220f-s0024', 'A', 'B', 'C', []],
  ])('gives two pulses, one after the other, and the order tells the direction: %s', (id, first, second, ground, more) => {
    const b = wire({ u: uno, k: id }, [...more, `u:GND1 k:${ground}`, `u:D2 k:${first}`, `u:D3 k:${second}`]);
    const turn = (notches: number) => {
      b.setHands(hands({ u: { pins: { D2: 'up', D3: 'up' } }, k: { sense: { notches } } }));
      let seen = '';
      for (let i = 0; i < 60; i++) {
        b.run(0.0005);
        const now = [first, second].map((p) => (b.probe('k', p, ground)! > 2.5 ? 1 : 0)).join('');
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

  it('says when it does not keep up', () => {
    const lost = (places: number[], seconds: number) => {
      const b = new Bench(project, items);
      let ever = false;
      for (const place of places) {
        step(b, place, seconds);
        ever ||= b.turn('m')!.lost === true;
      }
      return ever;
    };
    const count = (n: number, of: (i: number) => number) => Array.from({ length: n }, (_, i) => of(i));
    // Half steps and full steps at a usual speed, also there and back again.
    expect(lost(count(64, (i) => i), 0.002)).toBe(false);
    expect(lost(count(64, (i) => 2 * i), 0.003)).toBe(false);
    expect(lost(count(64, (i) => 2 * (i < 32 ? i : 64 - i)), 0.003)).toBe(false);
    // Too fast, and two wires changed over.
    expect(lost(count(400, (i) => i), 0.0002)).toBe(true);
    expect(lost(count(64, (i) => [0, 4, 2, 6][i % 4]!), 0.004)).toBe(true);
  });
});

describe('servo FS90R, which turns without end', () => {
  const desk = () => wire({ u: uno, s: 'feetech/fs90r', p: 'generic/battery-aa-4' }, ['p:+ s:VCC', 'p:- s:GND', 'u:GND1 p:-', 'u:D9 s:Signal']);
  const go = (b: Bench, us: number, seconds: number, load = 0) => {
    b.setHands(hands({ u: { pins: { D9: { hertz: 50, duty: us / 20_000 } } }, s: { sense: { load } } }));
    b.run(seconds);
    return b.turn('s')!.perMinute!;
  };
  const milliamps = (b: Bench) => Math.abs(b.look().amps('s', 'VCC')!) * 1000;

  it('takes its speed and its way round from the pulse', () => {
    const b = desk();
    expect(go(b, 1500, 0.5)).toBe(0);
    // Four cells give 6 V, so it is quicker than the 80 turns a minute at 4.8 V.
    const fast = go(b, 2300, 1);
    expect(fast).toBeGreaterThan(90);
    expect(fast).toBeLessThan(105);
    expect(go(b, 700, 1)).toBeCloseTo(-fast, 0);
    const slow = go(b, 1700, 1);
    expect(slow).toBeGreaterThan(0.1 * fast);
    expect(slow).toBeLessThan(0.4 * fast);
  });

  it('stands still within its dead band, where write(90) of the library is', () => {
    const b = desk();
    expect(go(b, 1472, 0.5)).toBe(0);
    expect(go(b, 1540, 0.5)).toBe(0);
    expect(go(b, 1560, 0.5)).toBeGreaterThan(0);
  });

  it('keeps turning past a full turn, and stops when the pulses end', () => {
    const b = desk();
    go(b, 2300, 0.5);
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      b.run(0.05);
      seen.add(Math.floor(b.turn('s')!.shows / 90));
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
    b.setHands(hands({ u: { pins: { D9: 'low' } } }));
    b.run(1.5);
    expect(b.turn('s')!.perMinute).toBe(0);
  });

  it('takes little when it stands, more when it turns and the most when it is held', () => {
    const b = desk();
    go(b, 1500, 0.5);
    expect(milliamps(b)).toBeCloseTo(6, 0);
    go(b, 2300, 0.02);
    b.run(0.02);
    expect(milliamps(b)).toBeGreaterThan(400);
    go(b, 2300, 1);
    expect(milliamps(b)).toBeGreaterThan(110);
    expect(milliamps(b)).toBeLessThan(170);
    expect(go(b, 2300, 1, 100)).toBeCloseTo(0, 0);
    expect(milliamps(b)).toBeGreaterThan(650);
  });
});

describe('big servo MG996R', () => {
  it('has its own pulses and its own speed', () => {
    const b = wire({ u: uno, s: 'towerpro/mg996r', p: 'generic/battery-aa-4' }, ['p:+ s:VCC', 'p:- s:GND', 'u:GND1 p:-', 'u:D9 s:Signal']);
    const go = (us: number, seconds: number) => {
      b.setHands(hands({ u: { pins: { D9: { hertz: 50, duty: us / 20_000 } } } }));
      b.run(seconds);
      return b.turn('s')!.shows;
    };
    expect(go(1500, 0.3)).toBeCloseTo(90, 0);
    // 0.19 s for 60 degrees, and up to 20 ms until the first pulse is over.
    const soon = go(2500, 0.1);
    expect(soon).toBeGreaterThan(110);
    expect(soon).toBeLessThan(125);
    expect(go(2500, 0.4)).toBeCloseTo(180, 0);
    expect(go(1000, 0.6)).toBeCloseTo(45, 0);
  });
});

describe('motors that run', () => {
  const spin = (b: Bench) => {
    const { turn, perMinute = 0 } = b.turn('m')!;
    return { turn, perMinute };
  };

  describe('small motor 130', () => {
    const desk = () => wire({ b: 'generic/battery-aa-4', m: 'generic/dc-motor-130', k: 'generic/toggle-switch' }, ['b:+ k:2', 'k:1 m:M1', 'm:M2 b:-']);
    const desk0 = (yes: boolean) => {
      const b = desk();
      b.setHands(hands({ k: { closed: yes ? [] : [1] } }));
      return b;
    };
    const on = (b: Bench, yes: boolean, seconds: number) => {
      b.setHands(hands({ k: { closed: yes ? [] : [1] } }));
      b.run(seconds);
      return spin(b).perMinute;
    };

    it('runs up quickly, and rolls on for a while when its wire is cut', () => {
      const b = desk();
      const soon = on(b, true, 0.03);
      const full = on(b, true, 1);
      expect(soon).toBeGreaterThan(full * 0.2);
      expect(soon).toBeLessThan(full * 0.6);
      // 8300 turns a minute at 3 V without a load, and more than twice as many at 6 V.
      expect(full).toBeGreaterThan(16_000);
      expect(full).toBeLessThan(18_000);
      const slower = on(b, false, 0.1);
      expect(slower).toBeGreaterThan(full * 0.7);
      expect(slower).toBeLessThan(full * 0.95);
      expect(on(b, false, 1.5)).toBe(0);
      // It rests, and there is nothing left to work out.
      expect(b.still).toBe(true);
      const at = spin(b).turn;
      b.run(1);
      expect(spin(b).turn).toBe(at);
    });

    it('is shown so slowly that the eye can follow', () => {
      const b = desk();
      on(b, true, 2);
      // Between two pictures it must not turn by half a round or more.
      let last = spin(b).turn;
      for (let i = 0; i < 20; i++) {
        b.run(0.03);
        const now = spin(b).turn;
        const far = (((now - last) % 360) + 360) % 360;
        expect(far).toBeGreaterThan(20);
        expect(far).toBeLessThan(45);
        last = now;
      }
    });

    /** The mean of the next moment. */
    const amps = (b: Bench) => (b.look(), b.run(0.01), Math.abs(b.look().amps('m', 'M1')) * 1000);
    const loaded = (b: Bench, load: number, seconds = 1) => (b.setHands(hands({ k: { closed: [] }, m: { sense: { load } } })), b.run(seconds));

    it('takes a lot while it starts and little once it runs', () => {
      const b = desk();
      on(b, true, 0);
      b.run(0.002);
      // 0.9 A at 3 V with the shaft held, so nearly twice that at 6 V.
      const first = Math.abs(b.look().amps('m', 'M1')) * 1000;
      expect(first).toBeGreaterThan(1300);
      expect(first).toBeLessThan(1850);
      on(b, true, 1);
      expect(amps(b)).toBeCloseTo(110, -1);
      // The same without going there step by step.
      expect(Math.abs(desk0(true).rest().amps('m', 'M1')) * 1000).toBeCloseTo(110, -1);
    });

    it('slows down under a load and takes more, until it stands still and gets hot', () => {
      const b = desk();
      const full = on(b, true, 1);
      loaded(b, 40);
      const [half, more] = [spin(b).perMinute, amps(b)];
      expect(half).toBeLessThan(full * 0.9);
      expect(half).toBeGreaterThan(full * 0.6);
      // 40 of 100 parts of what lies between 0.11 A and 0.9 A.
      expect(more).toBeCloseTo(110 + 0.4 * 790, -1);
      // Twice the voltage of its maker is twice as strong, so a hand that holds it at 3 V only slows it down here.
      loaded(b, 100);
      expect(spin(b).perMinute).toBeGreaterThan(0);
      loaded(b, 0);
      expect(spin(b).perMinute).toBeCloseTo(full, -2);
    });

    it('stops at once when its own two wires touch, and not when they hang in the air', () => {
      const after = (...wires: string[]) => {
        const b = wire({ b: 'generic/battery-aa-4', m: 'generic/dc-motor-130', k: 'generic/toggle-switch' }, ['b:+ k:1', 'k:2 m:M1', 'm:M2 b:-', ...wires]);
        const full = on(b, true, 1);
        return on(b, false, 0.15) / full;
      };
      expect(after()).toBeGreaterThan(0.6);
      expect(after('k:3 m:M2')).toBeLessThan(0.1);
    });
  });

  it('pulls the speed wire of a fan to ground twice in a turn', () => {
    const fan = (...wires: string[]) => wire({ a: 'mean-well/gst25a12-p1j', u: uno, f: 'noctua/nf-a4x10-flx', r: ['generic/resistor', { ohms: 10000 }] }, ['a:- u:GND1', 'u:5V r:1', 'r:2 f:RPM', 'f:RPM u:D2', ...wires]);
    const b = fan('a:+ f:VCC', 'a:- f:GND');
    b.run(1);
    let [falls, was] = [0, true];
    for (let i = 0; i < 10_000; i++) {
      b.run(1e-4);
      const volts = b.probe('u', 'D2', 'GND1')!;
      if (was && volts < 1) falls++;
      if (volts < 1 || volts > 4) was = volts > 4;
    }
    expect(falls).toBeGreaterThan(146);
    expect(falls).toBeLessThan(154);
    // Without 12 V it stands still and lets go of the wire.
    const off = fan('a:- f:GND');
    off.run(0.5);
    expect(off.probe('u', 'D2', 'GND1')).toBeCloseTo(5, 1);
  });

  describe('gear motor with an encoder', () => {
    const three = { b: 'generic/battery-aa-4', c: 'generic/battery-aa-4', u: uno, m: 'pololu/4865-gearmotor-encoder' };
    const desk = (plus: string, minus: string, more = ['u:5V m:VCC']) => wire(three, ['b:- c:+', `b:+ ${plus}`, `c:- ${minus}`, 'u:GND1 m:GND', 'c:- u:GND2', 'm:A u:D2', 'm:B u:D3', ...more]);
    const edges = (b: Bench, seconds: number) => {
      const seen: string[] = [];
      let was = '';
      const end = b.time + seconds;
      while (b.time < end) {
        b.run(2e-5);
        const now = ['D2', 'D3'].map((pin) => ((b.probe('u', pin, 'GND1') ?? 0) > 2.5 ? 1 : 0)).join('');
        if (was && now !== was) seen.push(was + now);
        was = now;
      }
      return seen;
    };

    it('counts 2249 changes for one turn of the shaft, in the order that tells which way it goes', () => {
      const b = desk('m:M1', 'm:M2');
      b.run(1);
      expect(spin(b).perMinute).toBeCloseTo(170, -1);
      const seen = edges(b, 0.1);
      expect(seen.length / 0.1).toBeCloseTo((spin(b).perMinute / 60) * 2248.86, -2);
      // A goes up first, then B.
      expect(new Set(seen)).toEqual(new Set(['0010', '1011', '1101', '0100']));
      const back = desk('m:M2', 'm:M1');
      back.run(1);
      expect(new Set(edges(back, 0.02))).toEqual(new Set(['0001', '0111', '1110', '1000']));
    });

    it('pulls its load on pulses as on the voltage that they are on average', () => {
      const pulses = (duty: number, load: number) => {
        const d = new Desk(wire({ u: uno, b: ['korad/ka3005d', { volts: 6, milliamps: 5000 }], d: 'pololu/max14870-carrier', m: 'pololu/4865-gearmotor-encoder' }, ['b:+ d:VIN', 'b:- d:GND2', 'u:GND1 d:GND1', 'u:D9 d:PWM', 'u:D8 d:DIR', 'd:M1 m:M1', 'd:M2 m:M2']));
        d.bench.setHands(hands({ u: { pins: { D9: { hertz: 490, duty }, D8: 'high' } }, m: { sense: { load } } }));
        d.bench.run(1.5);
        return Math.abs(spin(d.bench).perMinute);
      };
      const steady = (volts: number, load: number) => {
        const b = wire({ a: ['korad/ka3005d', { volts, milliamps: 5000 }], m: 'pololu/4865-gearmotor-encoder' }, ['a:+ m:M1', 'a:- m:M2']);
        b.setHands(hands({ m: { sense: { load } } }));
        b.run(1.5);
        return Math.abs(spin(b).perMinute);
      };
      // Too little to move it at all.
      expect([pulses(96 / 255, 30), steady((6 * 96) / 255, 30)].map((v) => Math.round(v))).toEqual([0, 0]);
      const [fast, slow] = [pulses(0.8, 0), pulses(0.8, 30)];
      expect(slow).toBeLessThan(fast * 0.9);
      expect(Math.abs(slow - steady(4.8, 30)) / fast).toBeLessThan(0.08);
    });

    it('turns without counting when the encoder has no supply', () => {
      const b = desk('m:M1', 'm:M2', []);
      b.run(1);
      expect(spin(b).perMinute).toBeGreaterThan(150);
      expect(edges(b, 0.02)).toEqual([]);
    });
  });

  it('a driver whose sleep pin only stands in an empty column of the breadboard is awake', () => {
    const d = new Desk(wire({ u: uno, b: 'generic/battery-aa-4', h: 'pololu/drv8833-carrier', x: 'generic/breadboard-400', m: 'dfrobot/fit0016-gearmotor' }, ['b:+ h:VIN', 'b:- h:GND1', 'u:GND1 h:GND1', 'x:a5 h:SLP', 'u:D7 h:AIN1', 'u:D8 h:AIN2', 'h:AOUT1 m:M1', 'h:AOUT2 m:M2']));
    d.set({ D7: 'high', D8: 'low' }, 1);
    expect(spin(d.bench).perMinute).toBeGreaterThan(100);
  });

  it('a driver turns the gear motor both ways, and half the time gives about half the speed', () => {
    const d = new Desk(wire({ u: uno, b: 'generic/battery-aa-4', h: 'pololu/tb6612fng-carrier', m: 'dfrobot/fit0016-gearmotor' }, ['b:+ h:VMOT', 'u:5V h:VCC', 'u:GND1 h:GND1', 'u:5V h:STBY', 'b:- u:GND2', 'u:D9 h:PWMA', 'u:D7 h:AIN1', 'u:D8 h:AIN2', 'h:AO1 m:M1', 'h:AO2 m:M2']));
    const speed = (pins: Record<string, PinHand>) => {
      d.set(pins);
      d.bench.run(1);
      return spin(d.bench).perMinute;
    };
    const forward = speed({ D9: 'high', D7: 'high', D8: 'low' });
    expect(forward).toBeGreaterThan(145);
    expect(forward).toBeLessThan(165);
    // What is shown is what it does: 160 turns a minute are 960 degrees a second.
    const from = spin(d.bench).turn;
    d.bench.run(0.1);
    expect((((spin(d.bench).turn - from) % 360) + 360) % 360).toBeCloseTo(forward * 0.6, 0);
    const half = speed({ D9: { duty: 0.5, hertz: 490 } });
    expect(half / forward).toBeGreaterThan(0.4);
    expect(half / forward).toBeLessThan(0.7);
    expect(speed({ D9: 'high', D7: 'low', D8: 'high' })).toBeCloseTo(-forward, 0);
    // So little is not enough to start it.
    expect(speed({ D9: { duty: 0.03, hertz: 490 } })).toBeCloseTo(0, 5);
  });
});

describe('step motor 17HS13 with a driver', () => {
  const boards = {
    a4988: { id: 'pololu/a4988-carrier', wires: ['u:5V d:VDD', 'd:1A m:A+', 'd:1B m:A-', 'd:2A m:B+', 'd:2B m:B-', 'd:RST d:SLP'], size: ['MS1', 'MS2', 'MS3'] },
    drv8825: { id: 'pololu/drv8825-carrier', wires: ['d:A1 m:A+', 'd:A2 m:A-', 'd:B1 m:B+', 'd:B2 m:B-', 'u:5V d:RST', 'u:5V d:SLP'], size: ['M0', 'M1', 'M2'] },
  };
  type Board = keyof typeof boards;
  /** `size`: the pins for smaller steps that are tied to plus. 9 V alone could not push the whole 0.4 A through 30 Ω. */
  const desk = (board: Board, size: string[] = [], more: string[] = []) => {
    const { id, wires } = boards[board];
    const d = new Desk(wire({ u: uno, b: 'generic/battery-9v', c: 'generic/battery-9v', d: id, m: 'stepperonline/17hs13-0404s1' }, ['b:+ d:VMOT', 'b:- c:+', 'c:- d:GND1', 'u:GND1 d:GND2', 'u:D3 d:STEP', 'u:D4 d:DIR', ...wires, ...size.map((pin) => `u:5V d:${pin}`), ...more]));
    d.set({ D3: 'low', D4: 'high' }, 0.02);
    return d;
  };
  const walk = (d: Desk, steps: number, seconds = 0.002) => {
    const from = d.bench.turn('m')!.turn;
    for (let i = 0; i < steps; i++) {
      d.set({ D3: 'high' }, seconds / 2);
      d.set({ D3: 'low' }, seconds / 2);
    }
    return d.bench.turn('m')!.turn - from;
  };

  it.each(['a4988', 'drv8825'] as const)('%s turns it by 1.8 degrees at each pulse, both ways', (board) => {
    const d = desk(board);
    expect(Math.abs(walk(d, 50))).toBeCloseTo(90, 0);
    const there = walk(d, 10);
    d.set({ D4: 'low' });
    expect(walk(d, 10)).toBeCloseTo(-there, 1);
  });

  it.each([
    ['a4988', ['MS1'], 2],
    ['a4988', ['MS2'], 4],
    ['a4988', ['MS1', 'MS2'], 8],
    ['a4988', ['MS1', 'MS2', 'MS3'], 16],
    ['drv8825', ['M0'], 2],
    ['drv8825', ['M1'], 4],
    ['drv8825', ['M0', 'M1'], 8],
    ['drv8825', ['M2'], 16],
    ['drv8825', ['M0', 'M1', 'M2'], 32],
  ] as const)('%s makes smaller steps with %s: 1/%i', (board, size, parts) => {
    const d = desk(board, [...size]);
    expect(Math.abs(walk(d, 2 * parts))).toBeCloseTo(3.6, 1);
    // One small step is seen as well.
    expect(Math.abs(walk(d, 1))).toBeCloseTo(1.8 / parts, 2);
  });

  it('gives no more than the current that is set at it', () => {
    for (const [id, power, ground] of [['pololu/a4988-carrier', 'VMOT', 'GND1'], ['adafruit/a4988-stepper-driver', 'M+', 'M-']] as const) {
      const d = new Desk(wire({ u: uno, b: 'mean-well/gst25a12-p1j', d: id, m: 'stepperonline/17hs13-0404s1' }, [`b:+ d:${power}`, `b:- d:${ground}`, `u:GND1 d:${ground === 'M-' ? 'GND' : 'GND2'}`, 'u:5V d:VDD', 'u:D3 d:STEP', 'u:D4 d:DIR', 'd:RST d:SLP', 'd:1A m:A+', 'd:1B m:A-', 'd:2A m:B+', 'd:2B m:B-']));
      const at = (amps: number) => {
        d.bench.setHands(hands({ u: { pins: { D3: 'low', D4: 'high' } }, d: { sense: { amps } } }));
        d.bench.run(0.05);
        return Math.abs(d.bench.look().amps('m', 'A+'));
      };
      const [little, more] = [at(0.1), at(0.3)];
      expect(more / little, id).toBeGreaterThan(2.5);
      expect(more, id).toBeLessThan(0.31);
    }
  });

  it('A4988 stands still when RST and SLP are not joined, and when EN is 1', () => {
    const wires = boards.a4988.wires.filter((w) => w !== 'd:RST d:SLP');
    const open = new Desk(wire({ u: uno, b: 'generic/battery-9v', d: 'pololu/a4988-carrier', m: 'stepperonline/17hs13-0404s1' }, ['b:+ d:VMOT', 'b:- d:GND1', 'u:GND1 d:GND2', 'u:D3 d:STEP', 'u:D4 d:DIR', 'u:GND2 d:RST', ...wires]));
    open.set({ D3: 'low', D4: 'high' });
    expect(walk(open, 5)).toBe(0);
    const off = desk('a4988', [], ['u:D5 d:EN']);
    off.set({ D5: 'high' });
    expect(walk(off, 5)).toBeCloseTo(0, 5);
    off.set({ D5: 'low' });
    expect(Math.abs(walk(off, 5))).toBeGreaterThan(5);
  });

  it('TB6600 hears its signals through small lights, with no ground in common', () => {
    const wires = ['b:+ d:VCC', 'b:- d:GND', 'u:D3 d:PUL+', 'u:GND1 d:PUL-', 'u:D4 d:DIR+', 'u:GND1 d:DIR-', 'm:A+ d:A+', 'm:A- d:A-', 'm:B+ d:B+', 'm:B- d:B-'];
    const d = new Desk(wire({ u: uno, b: 'mean-well/gst25a12-p1j', d: 'dfrobot/tb6600-driver', m: 'stepperonline/17hs13-0404s1' }, wires));
    d.set({ D3: 'low', D4: 'high' }, 0.02);
    expect(Math.abs(walk(d, 50))).toBeCloseTo(90, 0);
    // Without the way back nothing shines.
    const open = new Desk(wire({ u: uno, b: 'mean-well/gst25a12-p1j', d: 'dfrobot/tb6600-driver', m: 'stepperonline/17hs13-0404s1' }, wires.filter((w) => !w.includes('PUL-'))));
    open.set({ D3: 'low', D4: 'high' }, 0.02);
    expect(walk(open, 5)).toBeCloseTo(0, 5);
  });

  it('starts beside the large capacitor that belongs to its supply', () => {
    const d = new Desk(wire({ u: uno, b: 'mean-well/gst25a12-p1j', c: 'generic/capacitor-electrolytic', d: 'pololu/a4988-carrier', m: 'stepperonline/17hs13-0404s1' }, ['b:+ d:VMOT', 'b:- d:GND1', 'c:+ d:VMOT', 'c:- d:GND1', 'u:GND1 d:GND2', 'u:D3 d:STEP', 'u:D4 d:DIR', ...boards.a4988.wires]));
    d.set({ D3: 'low', D4: 'high' }, 0.02);
    expect(d.bench.look().settled).toBe(true);
    expect(Math.abs(walk(d, 50))).toBeCloseTo(90, 0);
  });

  it('needs more current for a large motor, and too much makes a small one hot', () => {
    const large = new Desk(wire({ u: uno, b: 'mean-well/gst25a12-p1j', d: 'pololu/a4988-carrier', m: 'stepperonline/17hs19-2004s1' }, ['b:+ d:VMOT', 'b:- d:GND1', 'u:GND1 d:GND2', 'u:D3 d:STEP', 'u:D4 d:DIR', ...boards.a4988.wires]));
    large.set({ D3: 'low', D4: 'high' }, 0.02);
    const weak = Math.abs(walk(large, 50));
    large.bench.setHands(hands({ u: { pins: { D3: 'low', D4: 'high' } }, d: { sense: { amps: 1.5 } } }));
    large.bench.run(0.05);
    const pins = { D4: 'high' } as const;
    const from = large.bench.turn('m')!.turn;
    for (let i = 0; i < 50; i++) for (const D3 of ['high', 'low'] as const) (large.bench.setHands(hands({ u: { pins: { ...pins, D3 } }, d: { sense: { amps: 1.5 } } })), large.bench.run(0.001));
    expect(Math.abs(large.bench.turn('m')!.turn - from)).toBeCloseTo(90, 0);
    expect(large.bench.look().overloads.filter((o) => o.kind === 'coil')).toEqual([]);
    expect(weak).toBeCloseTo(0, 5);

    const small = desk('a4988');
    expect(small.bench.look().overloads.filter((o) => o.kind === 'coil')).toEqual([]);
    small.bench.setHands(hands({ u: { pins: { D3: 'low', D4: 'high' } }, d: { sense: { amps: 1 } } }));
    small.bench.run(0.05);
    expect(small.bench.look().overloads.some((o) => o.kind === 'coil' && o.uid === 'm' && o.max === 400)).toBe(true);
  });

  it('gives each coil its share of 0.4 A, also while the motor stands', () => {
    const d = desk('a4988');
    walk(d, 1);
    // Between two steps both coils get 71 percent.
    for (const pin of ['A+', 'B+']) expect(Math.abs(d.bench.look().amps('m', pin)) * 1000).toBeCloseTo(283, -1);
  });

  it('cannot follow pulses that come too fast', () => expect(Math.abs(walk(desk('a4988'), 200, 0.0002))).toBeLessThan(300));
});

describe('switches and relays', () => {
  const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
  const lit = (b: Bench, uid: string) => b.look().light(uid, 'A')! > 1e-3;

  it('each slider of the DIP switch joins the two legs that face each other', () => {
    const b = wire({ u: uno, s: 'generic/dip-switch-8', r: ohms(330), q: ohms(330), l: 'generic/led-5mm', m: 'generic/led-5mm' }, ['u:5V s:1A', 's:1B r:1', 'r:2 l:A', 'l:K u:GND1', 'u:5V s:8A', 's:8B q:1', 'q:2 m:A', 'm:K u:GND2']);
    const grips = itemGrips(load('generic/dip-switch-8'));
    expect(grips.map((g) => [g.does, g.contact]).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((i) => ['flip', i]));
    const at = (...closed: number[]) => {
      b.setHands(hands({ s: { closed } }));
      b.run(0.001);
      return [lit(b, 'l'), lit(b, 'm')];
    };
    expect(at()).toEqual([false, false]);
    expect(at(0)).toEqual([true, false]);
    expect(at(1, 7)).toEqual([false, true]);
    expect(at(0, 7)).toEqual([true, true]);
  });

  it('the emergency stop conducts until somebody hits it', () => {
    const b = wire({ u: uno, s: 'schneider-electric/xb4bs8442', r: ohms(330), l: 'generic/led-5mm' }, ['u:5V s:21', 's:22 r:1', 'r:2 l:A', 'l:K u:GND1']);
    const at = (...closed: number[]) => {
      b.setHands(hands({ s: { closed } }));
      b.run(0.001);
      return lit(b, 'l');
    };
    expect([at(), at(0), at()]).toEqual([true, false, true]);
    expect(b.reach('u', '5V').some(([uid]) => uid === 'r')).toBe(false);
  });

  it('the toggle switch chooses one of two ways', () => {
    const b = wire({ u: uno, s: 'generic/toggle-switch', r: ohms(330), q: ohms(330), l: 'generic/led-5mm', m: 'generic/led-5mm' }, ['u:5V s:2', 's:1 r:1', 'r:2 l:A', 'l:K u:GND1', 's:3 q:1', 'q:2 m:A', 'm:K u:GND2']);
    expect(itemGrips(load('generic/toggle-switch'))).toMatchObject([{ does: 'flip' }]);
    const at = (closed: number[]) => {
      b.setHands(hands({ s: { closed } }));
      b.run(0.001);
      return [lit(b, 'l'), lit(b, 'm')];
    };
    expect(at([])).toEqual([true, false]);
    expect(at([1])).toEqual([false, true]);
  });

  it('the relay module switches a motor when IN is 1, and only while it has its supply', () => {
    const wires = ['u:GND1 y:DC-', 'u:D8 y:IN', 'b:+ y:COM', 'y:NO m:M1', 'm:M2 b:-'];
    const parts = { u: uno, y: 'generic/relay-module-5v-1', b: 'generic/battery-aa-4', m: 'generic/dc-motor-130' };
    const d = new Desk(wire(parts, ['u:5V y:DC+', ...wires]));
    d.set({ D8: 'high' }, 1);
    expect(d.bench.turn('m')!.perMinute).toBeGreaterThan(10_000);
    d.set({ D8: 'low' }, 1);
    expect(d.bench.turn('m')!.perMinute).toBe(0);
    const without = new Desk(wire(parts, wires));
    without.set({ D8: 'high' }, 1);
    expect(without.bench.turn('m')!.perMinute).toBe(0);
  });

  it('a relay takes the current of its coil only while it pulls', () => {
    const one = new Desk(wire({ u: uno, y: 'seeed/grove-relay' }, ['u:5V y:VCC', 'u:GND1 y:GND', 'u:D8 y:SIG']));
    expect(one.set({ D8: 'low' }, 0.1).amps('y', 'VCC')).toBeCloseTo(0, 4);
    expect(one.set({ D8: 'high' }, 0.1).amps('y', 'VCC')).toBeCloseTo(0.1, 2);
    const two = new Desk(wire({ u: uno, y: 'seeed/grove-relay-2-channel' }, ['u:5V y:VCC', 'u:GND1 y:GND', 'u:D7 y:SIG1', 'u:D8 y:SIG2']));
    expect(two.set({ D7: 'low', D8: 'low' }, 0.1).amps('y', 'VCC')).toBeCloseTo(0, 4);
    expect(two.set({ D8: 'high' }, 0.1).amps('y', 'VCC')).toBeCloseTo(0.0895, 3);
    expect(two.set({ D7: 'high' }, 0.1).amps('y', 'VCC')).toBeCloseTo(0.179, 2);
  });

  it('the contact at rest stays closed without power', () => {
    const lamp: [string, { ohms: number }] = ['generic/resistor', { ohms: 1000 }];
    const wires = ['b:+ y:COM1', 'y:NC1 r:1', 'y:NO1 q:1', 'r:2 b:-', 'q:2 b:-', 'u:GND1 b:-'];
    const parts = { u: uno, y: 'seeed/grove-relay-2-channel', b: 'generic/battery-aa-4', r: lamp, q: lamp };
    const s = new Desk(wire(parts, wires)).set({}, 0.01);
    expect(s.volts('r', '1')! - s.volts('b', '-')!).toBeGreaterThan(5);
    expect(s.volts('q', '1')! - s.volts('b', '-')!).toBeLessThan(0.1);
  });
});

describe('bars that light by their legs', () => {
  const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
  /** Signals of the bars in the drawing that get a current. */
  const shines = (b: Bench, uid: string, id: string) => itemLights(load(id)).flatMap(({ signal }) => ((b.look().light(uid, signal!.slice(4)) ?? 0) > 1e-3 ? [signal!] : []));

  it('SC56-11 shows a 1 with the bars b and c', () => {
    const b = wire({ u: uno, d: 'kingbright/sc56-11', r: ohms(330), q: ohms(330) }, ['u:5V r:1', 'r:2 d:b', 'u:5V q:1', 'q:2 d:c', 'd:K1 u:GND1']);
    b.run(0.001);
    expect(shines(b, 'd', 'kingbright/sc56-11')).toEqual(['pin:b', 'pin:c']);
  });

  it('LED bar: each bar has its own two legs, and lights as a whole', () => {
    const b = wire({ u: uno, d: 'kingbright/led-bar-10', r: ohms(330), q: ohms(330) }, ['u:5V r:1', 'r:2 d:1', 'd:20 u:GND1', 'u:5V q:1', 'q:2 d:10', 'd:11 u:GND2']);
    b.run(0.001);
    expect(shines(b, 'd', 'kingbright/led-bar-10')).toEqual(['pin:1', 'pin:10']);
    const [first] = itemLights(load('kingbright/led-bar-10'));
    expect(first!.to![1] - first!.at[1] + 2 * first!.r).toBeCloseTo(5.08, 2);
  });
});

describe('shafts that can be seen to turn', () => {
  it.each(['towerpro/sg90', 'towerpro/mg996r', 'generic/stepper-28byj-48', 'stepperonline/17hs13-0404s1', 'generic/dc-motor-130', 'generic/coreless-motor-8520', 'dfrobot/fit0016-gearmotor', 'generic/rotary-encoder-ky-040'])('%s', (id) => {
    const item = load(id);
    const [piece, more] = itemTurning(item);
    expect(piece?.slides).toBeUndefined();
    expect(more).toBeUndefined();
    // Something on it is not round, or nobody would see it turn.
    expect(drawTurning(piece!).length).toBeGreaterThan(1);
  });
});

describe('a motor behind a transistor on its board', () => {
  it('turns while its signal is 1, slower with less of the time, and takes a current only then', () => {
    const { ...fan } = load('sunon/mf40100v1-1000u-a99');
    const pins = [...fan.pins, { ...fan.pins[0]!, id: 'SIG', kind: 'input' as const }];
    made.set('test/fan', { ...fan, id: 'test/fan', pins, works: { ...fan.works!, pins: { plus: '+', minus: '-', in: 'SIG' } } } as typeof fan);
    const d = new Desk(wire({ u: uno, m: 'test/fan' }, ['u:5V m:+', 'u:GND1 m:-', 'u:D9 m:SIG']));
    const speed = (D9: PinHand) => (d.set({ D9 }, 5), d.bench.turn('m')!.perMinute!);
    expect(speed('low')).toBe(0);
    expect(d.set({ D9: 'low' }).amps('m', '+')).toBeCloseTo(0, 5);
    expect(speed('high')).toBeGreaterThan(6500);
    expect(d.set({ D9: 'high' }).amps('m', '+')).toBeGreaterThan(0.05);
    const slow = speed({ hertz: 490, duty: 0.85 });
    expect(slow).toBeGreaterThan(4900);
    expect(slow).toBeLessThan(6500);
    expect(speed('low')).toBe(0);
  });
});
