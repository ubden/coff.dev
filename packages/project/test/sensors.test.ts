import { describe, expect, it } from 'vitest';
import type { Bench, Hands } from '../src/index.ts';
import { load, made, wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const hands = (h: Record<string, Hands>) => new Map(Object.entries(h));
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
/** A sensor on 5 V or 3.3 V with its outputs at the first inputs of the board. */
const alone = (id: string, [plus, minus]: [string, string], outs: string[], supply = '5V') => wire({ u: uno, s: id }, [`u:${supply} s:${plus}`, `u:GND1 s:${minus}`, ...outs.map((pin, i) => `u:A${i} s:${pin}`)]);
const feel = (b: Bench, sense: Record<string, number>, seconds = 0.001) => {
  b.setHands(hands({ s: { sense } }));
  b.run(seconds);
};
const volts = (b: Bench, pin: string) => b.probe('s', pin, 'GND')!;

describe('sensors whose voltage follows what is around them', () => {
  it('the soil sensor SEN0193 gives less voltage the wetter the soil is', () => {
    const b = alone('dfrobot/sen0193', ['VCC', 'GND'], ['A']);
    const at = (moisture: number) => (feel(b, { moisture }), volts(b, 'A'));
    // The wiki reads 520 in air and 260 in water with a Uno.
    expect((at(0) / 5) * 1023).toBeCloseTo(520, -1);
    expect((at(100) / 5) * 1023).toBeCloseTo(260, -1);
    expect(at(50)).toBeCloseTo(1.9, 1);
  });

  it('the voltage of the soil sensor does not follow its supply', () => {
    const b = alone('dfrobot/sen0193', ['VCC', 'GND'], ['A'], '3V3');
    feel(b, { moisture: 0 });
    expect(volts(b, 'A')).toBeCloseTo(2.54, 1);
  });

  it('the water sensor rises quickly at first and then slowly', () => {
    const b = wire({ u: uno, s: 'generic/water-level-sensor' }, ['u:5V s:+', 'u:GND1 s:-', 'u:A0 s:S']);
    const at = (water: number) => (feel(b, { water }), (b.probe('s', 'S', '-')! / 5) * 1023);
    expect(at(0)).toBeCloseTo(0, 0);
    expect(at(10)).toBeCloseTo(330, -1);
    expect(at(40)).toBeCloseTo(520, -1);
  });

  it('the gas sensor MQ-2 passes its limit at 1000 parts in a million', () => {
    const b = alone('generic/mq-2-module', ['VCC', 'GND'], ['AO', 'DO']);
    b.setHands(new Map([['s', { warm: true }]]));
    b.run(0.001);
    // Clean air, as long as nobody changes anything.
    expect(volts(b, 'AO')).toBeCloseTo(0.1, 1);
    expect(volts(b, 'DO')).toBeCloseTo(5, 1);
    feel(b, { gas: 1000 });
    expect(volts(b, 'AO')).toBeCloseTo(1.25, 1);
    expect(volts(b, 'DO')).toBeLessThan(0.1);
  });

  it('the infrared pair TCRT5000 tells white from black', () => {
    const b = alone('generic/tcrt5000-module', ['VCC', 'GND'], ['AO', 'DO']);
    feel(b, { white: 100 });
    expect(volts(b, 'AO')).toBeLessThan(0.5);
    expect(volts(b, 'DO')).toBeLessThan(0.1);
    feel(b, { white: 0 });
    expect(volts(b, 'AO')).toBeGreaterThan(4);
    expect(volts(b, 'DO')).toBeCloseTo(5, 1);
  });

  it('the flame sensor pulls DO to ground when it sees a flame', () => {
    const b = alone('generic/flame-sensor-module', ['VCC', 'GND'], ['AO', 'DO']);
    b.run(0.001);
    expect(volts(b, 'AO')).toBeCloseTo(5, 1);
    expect(volts(b, 'DO')).toBeCloseTo(5, 1);
    feel(b, { flame: 80 });
    expect(volts(b, 'AO')).toBeLessThan(2);
    expect(volts(b, 'DO')).toBeLessThan(0.1);
  });

  it('an output that only pulls to ground can take a current, but hardly gives one', () => {
    // An LED from plus to DO shines while there is a flame. One from DO to ground gets almost nothing.
    const b = wire({ u: uno, s: 'generic/flame-sensor-module', r: ohms(1000), l: 'generic/led-5mm' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:5V r:1', 'r:2 l:A', 'l:K s:DO']);
    feel(b, { flame: 100 });
    expect(b.look().light('l', 'A')!).toBeGreaterThan(2e-3);
    const c = wire({ u: uno, s: 'generic/flame-sensor-module', r: ohms(1000), l: 'generic/led-5mm' }, ['u:5V s:VCC', 'u:GND1 s:GND', 's:DO r:1', 'r:2 l:A', 'l:K u:GND2']);
    feel(c, { flame: 0 });
    expect(c.look().light('l', 'A')!).toBeLessThan(5e-4);
  });

  it('nothing comes out of them without power', () => {
    const b = wire({ u: uno, s: 'generic/tcrt5000-module' }, ['u:GND1 s:GND', 'u:A0 s:AO', 'u:A1 s:DO']);
    feel(b, { white: 0 });
    expect(volts(b, 'AO') ?? 0).toBeCloseTo(0, 2);
  });
});

describe('a sensor with a part that takes its share', () => {
  it('stays below its supply by what that part needs', () => {
    const soil = load('dfrobot/sen0193');
    const [out] = Object.values(soil.works!.gives!);
    made.set('test/bright', { ...soil, id: 'test/bright', works: { ...soil.works!, gives: { A: { ...out!, at: [[0, 0], [100, 9]], below: 0.4 } } } });
    const b = alone('test/bright', ['VCC', 'GND'], ['A']);
    const at = (moisture: number) => (feel(b, { moisture }), volts(b, 'A'));
    expect(at(20)).toBeCloseTo(1.8, 1);
    expect(at(100)).toBeCloseTo(4.6, 1);
  });

  it('takes the current of its heater all the time', () => {
    const b = wire({ a: ['korad/ka3005d', { volts: 5, milliamps: 5000 }], s: 'seeed/grove-gas-mq2' }, ['a:+ s:VCC', 'a:- s:GND']);
    b.run(0.005);
    expect(-b.look().amps('a', '+') * 1000).toBeGreaterThan(180);
  });
});

describe('sensors that notice something', () => {
  it('the touch module is 1 as long as a finger is on it', () => {
    const b = alone('generic/ttp223-touch-module', ['VCC', 'GND'], ['SIG'], '3V3');
    feel(b, { touch: 0 });
    expect(volts(b, 'SIG')).toBeLessThan(0.1);
    feel(b, { touch: 1 });
    expect(volts(b, 'SIG')).toBeCloseTo(3.3, 1);
    feel(b, { touch: 0 });
    expect(volts(b, 'SIG')).toBeLessThan(0.1);
  });

  describe('motion sensor HC-SR501', () => {
    const desk = () => {
      const b = alone('generic/hc-sr501', ['VCC', 'GND'], ['OUT']);
      // Its restless first minute has tests of its own.
      b.setHands(new Map([['s', { warm: true }]]));
      b.run(0.001);
      return b;
    };
    const sees = (b: Bench) => volts(b, 'OUT') > 3;

    it('gives 3.3 V and keeps it for 3 seconds after the movement', () => {
      const b = desk();
      feel(b, { motion: 0 });
      expect(volts(b, 'OUT')).toBeCloseTo(0, 2);
      feel(b, { motion: 1 }, 0.01);
      expect(volts(b, 'OUT')).toBeCloseTo(3.3, 1);
      feel(b, { motion: 0 }, 2.9);
      expect(sees(b)).toBe(true);
      b.run(0.2);
      expect(sees(b)).toBe(false);
      b.run(3);
      expect(b.still).toBe(true);
    });

    it('stays 1 as long as somebody moves, and counts anew each time', () => {
      const b = desk();
      feel(b, { motion: 1 }, 10);
      expect(sees(b)).toBe(true);
      feel(b, { motion: 0 }, 2);
      feel(b, { motion: 1 }, 0.1);
      feel(b, { motion: 0 }, 2);
      expect(sees(b)).toBe(true);
    });

    it('notices nothing for 3 seconds after its output went back to 0', () => {
      const b = desk();
      feel(b, { motion: 1 }, 0.1);
      feel(b, { motion: 0 }, 3.5);
      expect(sees(b)).toBe(false);
      feel(b, { motion: 1 }, 1);
      expect(sees(b)).toBe(false);
      // Whoever still moves then is seen.
      b.run(2);
      expect(sees(b)).toBe(true);
    });
  });

  it('a microphone swings to both sides of its rest', () => {
    const b = alone('adafruit/max4466-mic', ['VCC', 'GND'], ['OUT'], '3V3');
    feel(b, { loudness: 100 });
    let [low, high] = [9, 0];
    for (let i = 0; i < 40; i++) {
      b.run(0.0003);
      [low, high] = [Math.min(low, volts(b, 'OUT')), Math.max(high, volts(b, 'OUT'))];
    }
    expect([low / 3.3, high / 3.3].map((x) => Math.round(x * 10) / 10)).toEqual([0.1, 0.9]);
  });

  describe('sound sensor KY-037', () => {
    const swing = (loudness: number) => {
      const b = alone('generic/sound-sensor-ky-037', ['VCC', 'GND'], ['AO', 'DO']);
      feel(b, { loudness });
      let [low, high] = [9, 0];
      for (let i = 0; i < 100; i++) {
        b.run(0.0003);
        const now = volts(b, 'AO');
        [low, high] = [Math.min(low, now), Math.max(high, now)];
      }
      return { b, size: high - low, middle: (low + high) / 2 };
    };

    it('its AO goes to and fro, more the louder it is', () => {
      const [quiet, voice, clap] = [swing(5), swing(20), swing(90)];
      expect(quiet.size).toBeLessThan(0.001);
      expect(voice.size).toBeGreaterThan(0.005);
      expect(voice.size).toBeLessThan(0.05);
      expect(clap.size).toBeGreaterThan(0.5);
      expect(clap.middle).toBeCloseTo(2.5, 1);
      // Nothing has to be worked out while it is quiet.
      expect(quiet.b.still).toBe(true);
    });

    it('its DO is 1 during a loud sound', () => {
      expect(volts(swing(20).b, 'DO')).toBeLessThan(0.1);
      expect(volts(swing(80).b, 'DO')).toBeCloseTo(5, 1);
    });
  });
});

describe('parts that follow the light and the heat', () => {
  it('the photodiode BPW34 lets a current through that grows with the light', () => {
    // As in its guide: against its direction, with 47 kΩ to ground.
    const b = wire({ u: uno, s: 'vishay/bpw34', r: ohms(47_000) }, ['u:5V s:K', 's:A r:1', 'r:2 u:GND1', 's:A u:A0']);
    const at = (lux: number) => (feel(b, { lux }), b.probe('s', 'A', 'K')! + 5);
    expect(at(1000)).toBeCloseTo(3.5, 1);
    expect(at(100)).toBeCloseTo(0.35, 2);
    // Then it ends: all of the supply and the small voltage that the diode makes itself.
    expect(at(10_000)).toBeGreaterThan(5);
    expect(at(10_000)).toBeLessThan(5.5);
  });

  it('the photodiode makes a small voltage of its own in the light', () => {
    const b = wire({ u: uno, s: 'vishay/bpw34', r: ohms(1_000_000) }, ['s:A r:1', 'r:2 s:K', 's:K u:GND1']);
    feel(b, { lux: 1000 });
    expect(b.probe('s', 'A', 'K')!).toBeCloseTo(0.35, 1);
  });

  it('the solar panel P123 gives what its curves say', () => {
    const load = (ohm: number, lux: number) => {
      const b = wire({ u: uno, s: 'voltaic/p123-solar-panel', r: ohms(ohm) }, ['s:+ r:1', 'r:2 s:-', 's:- u:GND1']);
      feel(b, { lux });
      return b.probe('s', '+', '-')!;
    };
    // Bright sun: nearly nothing connected, then its best point of 6 V and 100 mA, then nearly a short circuit.
    expect(load(1_000_000, 120_000)).toBeCloseTo(6.92, 1);
    expect(load(60, 120_000)).toBeCloseTo(6, 0);
    expect(load(1, 120_000)).toBeCloseTo(0.1175, 2);
    // Half of the light gives half of the current, but nearly the whole voltage.
    expect(load(1, 60_000)).toBeCloseTo(0.059, 2);
    expect(load(1_000_000, 60_000)).toBeGreaterThan(6);
    expect(load(1000, 0)).toBeCloseTo(0, 2);
  });

  it.each([['generic/ldr-5mm'], ['vishay/ntc-10k']])('%s changes its resistance from one end to the other', (id) => {
    const b = wire({ u: uno, s: id, r: ohms(10_000) }, ['u:5V s:1', 's:2 r:1', 'r:2 u:GND1', 's:2 u:A0']);
    const at = (turned: number) => {
      b.setHands(hands({ s: { turned } }));
      b.run(0.001);
      return b.probe('r', '1', '2')!;
    };
    const seen = [0, 0.5, 1].map(at);
    expect(seen[0]).toBeLessThan(seen[1]!);
    expect(seen[1]).toBeLessThan(seen[2]!);
    expect(seen[2]! - seen[0]!).toBeGreaterThan(2);
  });
});
