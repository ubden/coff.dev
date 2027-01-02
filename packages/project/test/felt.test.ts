import { describe, expect, it } from 'vitest';
import { checkProject, type Bench, type Hands } from '../src/index.ts';
import { build, Desk, wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const hold = (b: Bench, uid: string, hand: Hands, seconds = 0.01) => (b.setHands(new Map([[uid, hand]])), b.run(seconds), b);

describe('LM335Z', () => {
  const fed = (by: number) => wire({ u: uno, r: ohms(by), s: 'texas-instruments/lm335z' }, ['u:5V r:1', 'r:2 s:+', 's:- u:GND1', 's:+ u:A0']);
  it('holds ten millivolts for each kelvin when a resistor feeds it', () => {
    const b = fed(2200);
    for (const [celsius, volts] of [[25, 2.98], [0, 2.73], [100, 3.73], [-40, 2.33]] as const) expect(hold(b, 's', { sense: { celsius } }).probe('s', '+', '-')).toBeCloseTo(volts, 1.9);
  });
  it('holds less when the current is too small for it', () => {
    expect(hold(fed(1_000_000), 's', { sense: { celsius: 25 } }).probe('s', '+', '-')!).toBeLessThan(2.5);
    expect(hold(fed(4700), 's', { sense: { celsius: 25 } }).probe('s', '+', '-')!).toBeCloseTo(2.98, 1);
  });
  it('only misses a supply when no resistor leads to one', () => {
    const missing = (end: string) => {
      const { project, items } = build({ u: uno, r: ohms(2200), q: ohms(1000), s: 'texas-instruments/lm335z' }, ['s:+ r:1', 's:+ q:1', 'q:2 u:A0', 's:- u:GND1', `r:2 u:${end}`]);
      return checkProject(project, items).some((f) => f.rule === 'no-supply');
    };
    expect([missing('5V'), missing('GND2')]).toEqual([false, true]);
  });
});

describe('contacts without a supply', () => {
  const pulled = (id: string) => wire({ u: uno, r: ohms(10_000), s: id }, ['u:5V r:1', 'r:2 s:1', 's:2 u:GND1', 's:1 u:D2']);
  const low = (b: Bench) => b.probe('s', '1', '2')! < 0.1;
  it('a ball switch is closed while it stands upright', () => {
    const b = pulled('generic/sw-520d');
    for (const [roll, closed] of [[0, true], [40, true], [60, false], [-60, false], [180, false], [0, true]] as const) expect(low(hold(b, 's', { sense: { roll } }))).toBe(closed);
  });
  it('a spring switch touches again and again for two milliseconds while it is shaken, and never at rest', () => {
    const b = pulled('generic/sw-18015p');
    hold(b, 's', {}, 1);
    expect(low(b)).toBe(false);
    b.setHands(new Map([['s', { sense: { shaking: 1 } }]]));
    let [touches, closed, was] = [0, 0, false];
    for (let i = 0; i < 3900; i++) {
      b.run(0.00025);
      if (low(b) && !was) touches++;
      was = low(b);
      closed += was ? 0.25 : 0;
    }
    expect(touches).toBe(20);
    expect(closed / touches).toBeCloseTo(2, 0);
    hold(b, 's', {}, 0.01);
    expect(low(b)).toBe(false);
    expect(b.still).toBe(true);
  });
  it('warns before a hand or a shake joins the supply with ground', () => {
    const found = (id: string, wires: string[]) => {
      const { project, items } = build({ u: uno, l: 'generic/led-5mm', s: id }, wires);
      return checkProject(project, items).filter((f) => f.level === 'danger').map((f) => f.text.en);
    };
    for (const id of ['generic/sw-520d', 'generic/sw-18015p']) {
      expect(found(id, ['u:5V s:1', 's:2 u:GND1'])[0]).toContain('When the button or switch closes: 5V');
      expect(found(id, ['u:5V s:1', 's:2 l:A', 'l:K u:GND1'])[0]).toContain('No resistor limits the current of LED 5 mm');
      expect(found(id, ['u:D2 s:1', 's:2 u:GND1'])).toEqual([]);
    }
  });
});

describe('MQ-7 without a board', () => {
  /** Its heater at so many volts, and 10 kilohms from its output to ground. */
  const heated = (volts: number) => wire({ p: ['korad/ka3005d', { volts, milliamps: 1000 }], u: uno, r: ohms(10_000), s: 'generic/mq-7-sensor' }, ['p:+ s:H1', 'p:- s:H2', 'u:5V s:A1', 's:B1 r:1', 'r:2 u:GND1']);
  const out = (b: Bench) => b.probe('r', '1', '2')!;
  it('tells carbon monoxide with 1.4 volts at the heater, and nothing at 5 volts', () => {
    const [cool, hot] = [heated(1.4), heated(5)];
    for (const [gas, volts] of [[10, 0.77], [100, 4.03], [300, 4.67]] as const) {
      expect(out(hold(cool, 's', { sense: { gas } }, 90))).toBeCloseTo(volts, 1);
      hold(hot, 's', { sense: { gas } }, 60);
      expect(out(hot)).toBeGreaterThan(2.5);
      expect(out(hot)).toBeLessThan(3.1);
    }
  });
  it('takes the current of its heater, and is no use while that is cold', () => {
    expect(heated(5).probe('s', 'H1', 'H2')).toBeCloseTo(5, 1);
    expect(out(hold(heated(0), 's', { sense: { gas: 300 } }, 60))).toBeLessThan(0.3);
  });
});

describe('a light barrier', () => {
  // The parts of a test stand 20 centimetres apart.
  const barrier = (kiloohms: number) => wire({ u: uno, l: 'vishay/tsal6200', q: 'vishay/bpw85a', r: ohms(220), up: ohms(kiloohms * 1000) }, ['u:D9 r:1', 'r:2 l:A', 'l:K u:GND1', 'u:5V up:1', 'up:2 q:C', 'q:E u:GND2', 'q:C u:A0']);
  const out = (b: Bench, led: 'high' | 'low', hand: Hands) => (b.setHands(new Map([['u', { pins: { D9: led } }], ['q', hand]])), b.run(0.01), b.probe('q', 'C', 'E')!);
  it('sees the infrared LED in the dark, and a thing in between', () => {
    const b = barrier(100);
    const dark = { lux: 1 };
    expect(out(b, 'high', { sense: dark })).toBeLessThan(0.8);
    expect(out(b, 'low', { sense: dark })).toBeGreaterThan(4.5);
    expect(out(b, 'high', { sense: { ...dark, covered: 1 } })).toBeGreaterThan(4.5);
    // Moved away by 80 centimetres there is hardly a twentieth of the light left.
    expect(out(b, 'high', { sense: { ...dark, away: 100 } })).toBeGreaterThan(4);
  });
  it('is blind in the light of a room with a large resistor', () => {
    expect(out(barrier(100), 'low', { sense: { lux: 300 } })).toBeLessThan(0.8);
    expect(out(barrier(1), 'low', { sense: { lux: 300 } })).toBeGreaterThan(3.5);
  });
});

describe('magnets and drivers', () => {
  it('DRV5033 answers to both poles, and lets go only when the magnet is clearly further away', () => {
    const b = wire({ u: uno, r: ohms(10_000), s: 'texas-instruments/drv5033ajqlpg' }, ['u:5V s:VCC', 's:GND u:GND1', 'u:5V r:1', 'r:2 s:OUT']);
    for (const [field, volts] of [[0, 5], [8, 0], [5, 0], [2, 5], [5, 5], [-5, 5], [-8, 0], [-5, 0], [-2, 5]] as const) expect(Math.round(hold(b, 's', { sense: { field } }).probe('s', 'OUT', 'GND')!)).toBe(volts);
  });
  it('ULN2004A takes less than half of the current of a ULN2003A from the pin', () => {
    const into = (id: string) => {
      const b = wire({ u: uno, m: ohms(1), c: `texas-instruments/${id}`, l: ohms(100) }, ['u:D2 m:1', 'm:2 c:1B', 'c:E u:GND1', 'u:5V l:1', 'l:2 c:1C']);
      b.setHands(new Map([['u', { pins: { D2: 'high' } }]]));
      b.run(0.01);
      return [b.probe('m', '1', '2')! * 1000, b.probe('c', '1C', 'E')!] as const;
    };
    const [[small, on], [large]] = [into('uln2004an'), into('uln2003an')];
    expect(on).toBeLessThan(1.2);
    expect(small).toBeGreaterThan(0.25);
    expect(small).toBeLessThan(0.45);
    expect(large / small).toBeGreaterThan(2);
  });
  it('TPIC6C595 drops its outputs at once with CLR, TPIC6B595 with the next pulse at RCK', () => {
    const lit = (id: string) => {
      const d = new Desk(wire({ u: uno, c: `texas-instruments/${id}`, r: ohms(1000) }, ['u:5V c:VCC', `${id === 'tpic6c595n' ? 'c:GND' : 'c:GND1'} u:GND1`, 'u:GND2 c:G', 'u:D2 c:SER IN', 'u:D3 c:SRCK', 'u:D4 c:RCK', `u:D5 c:${id === 'tpic6c595n' ? 'CLR' : 'SRCLR'}`, 'u:5V r:1', 'r:2 c:DRAIN0']));
      const low = () => d.bench.probe('c', 'DRAIN0', id === 'tpic6c595n' ? 'GND' : 'GND1')! < 1;
      d.set({ D2: 'high', D3: 'low', D4: 'low', D5: 'high' });
      d.set({ D3: 'high' });
      d.set({ D4: 'high' });
      const first = low();
      d.set({ D4: 'low' });
      d.set({ D5: 'low' });
      const cleared = low();
      d.set({ D4: 'high' });
      return [first, cleared, low()];
    };
    expect(lit('tpic6c595n')).toEqual([true, false, false]);
    expect(lit('tpic6b595n')).toEqual([true, true, false]);
  });
});
