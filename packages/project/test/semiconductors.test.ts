import type { Item, LimitName } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import type { Solved } from '../src/index.ts';
import { Desk, load, made, wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const [nine, six] = ['generic/battery-9v', 'generic/battery-aa-4'];
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
type Parts = Parameters<typeof wire>[0];
const solve = (parts: Parts, wires: string[]): Solved => {
  const b = wire(parts, wires);
  b.run(0.001);
  return b.look();
};
const mA = (amps: number) => amps * 1000;

/** The same part without some of its values, as if its data sheet did not name them. */
const without = (id: string, ...names: LimitName[]): string => {
  const { ...item } = load(id) as Item;
  item.limits = Object.fromEntries(Object.entries(item.limits).filter(([name]) => !names.includes(name as LimitName)));
  made.set(`test/${id}`, item);
  return `test/${id}`;
};

describe('a MOSFET that is not fully open', () => {
  const load6 = (id: string, gate: string, r = 2) => solve({ u: uno, b: six, q: id, r: ohms(r) }, [`u:${gate} q:G`, 'u:GND1 q:S', 'b:- u:GND2', 'b:+ r:1', 'r:2 q:D']);

  it.each([
    ['infineon/irf520n', 1000, 2000],
    ['infineon/irf540n', 2500, 2900],
    ['infineon/irfz44n', 2500, 2900],
    ['infineon/irf3205', 2500, 2950],
    ['onsemi/bs170', 300, 700],
    ['onsemi/2n7000', 700, 1200],
  ])('%s carries some current with 5 V at the gate', (id, least, most) => {
    const amps = mA(load6(id, '5V').amps('q', 'D'));
    expect(amps).toBeGreaterThan(least);
    expect(amps).toBeLessThan(most);
  });

  it.each(['onsemi/bs170', 'onsemi/2n7000'])('%s lights an LED with 3.3 V at the gate', (id) => {
    const s = solve({ u: uno, q: id, r: ohms(330), d: 'generic/led-5mm' }, ['u:3V3 q:G', 'u:GND1 q:S', 'u:5V r:1', 'r:2 d:A', 'd:K q:D']);
    expect(mA(s.amps('q', 'D'))).toBeGreaterThan(8);
  });

  it('has the ohms of its own sheet when it is open', () => {
    const open = (id: string) => {
      const s = solve({ g: nine, b: six, q: id, r: ohms(4.7) }, ['g:+ q:G', 'g:- q:S', 'b:- q:S', 'b:+ r:1', 'r:2 q:D']);
      return s.volts('q', 'D')! / s.amps('q', 'D');
    };
    // 0.20 ohms at 10 V; the battery gives a little less than that.
    expect(open('infineon/irf520n')).toBeGreaterThan(0.2);
    expect(open('infineon/irf520n')).toBeLessThan(0.27);
    expect(open('infineon/irf3205')).toBeLessThan(0.012);
  });

  it('stays shut below its threshold and opens bit by bit above it', () => {
    const b = wire({ u: uno, k: 'generic/potentiometer', b: six, q: 'infineon/irf520n', r: ohms(2) }, ['u:5V k:1', 'u:GND1 k:3', 'k:2 q:G', 'q:S u:GND2', 'b:- u:GND3', 'b:+ r:1', 'r:2 q:D']);
    const at = (volts: number) => {
      b.setHands(new Map([['k', { turned: 1 - volts / 5 }]]));
      b.run(0.001);
      return mA(b.look().amps('q', 'D'));
    };
    expect(at(2.5)).toBeLessThan(0.1);
    const steps = [3.5, 4, 4.5, 5].map(at);
    expect(steps[0]).toBeGreaterThan(50);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]! * 1.5);
  });

  it('opens at half of turnOnVolts and has 0.1 ohms there when the file says no more', () => {
    const id = without('infineon/irlz44n', 'thresholdVolts', 'onOhms');
    const five = (volts: number) => {
      const item = load(id);
      made.set(id, { ...item, limits: { ...item.limits, turnOnVolts: { value: volts, source: 'test' } } });
      return load6(id, '5V');
    };
    const s = five(5);
    // A little more than that, because D is a little higher than S.
    const between = s.volts('q', 'D')! / s.amps('q', 'D');
    expect(between).toBeGreaterThan(0.1);
    expect(between).toBeLessThan(0.11);
    expect(mA(five(10.1).amps('q', 'D'))).toBeLessThan(0.1);
  });
});

describe('gain and base of a transistor', () => {
  const low = (id: string, base: number, r: number) => solve({ u: uno, b: six, q: id, r: ohms(base), l: ohms(r) }, ['u:5V r:1', 'r:2 q:B', 'u:GND1 q:E', 'b:- u:GND2', 'b:+ l:1', 'l:2 q:C']);

  it('TIP122 drives a motor from 0.8 mA, and starts at two base voltages', () => {
    const s = low('onsemi/tip122', 4700, 4.7);
    expect(mA(s.amps('q', 'C'))).toBeGreaterThan(1000);
    expect(s.volts('q', 'B')).toBeGreaterThan(1.2);
    expect(s.volts('q', 'B')).toBeLessThan(1.6);
    // One of the two transistors inside stays at its base voltage.
    expect(s.volts('q', 'C')).toBeGreaterThan(0.6);
    expect(s.volts('q', 'C')).toBeLessThan(1);
  });

  it('TIP127 does the same below plus', () => {
    const s = solve({ b: six, q: 'onsemi/tip127', r: ohms(1000), l: ohms(10) }, ['b:+ q:E', 'q:B r:1', 'r:2 b:-', 'q:C l:1', 'l:2 b:-']);
    expect(s.volts('q', 'E')! - s.volts('q', 'B')!).toBeGreaterThan(1.2);
    expect(-mA(s.amps('q', 'C'))).toBeGreaterThan(500);
  });

  it('a power transistor needs more base current than a small one', () => {
    const s = low('onsemi/tip31c', 220, 10);
    expect(s.amps('q', 'C') / s.amps('q', 'B')).toBeCloseTo(25, 0);
    expect(low('onsemi/2n3904', 1000, 100).volts('q', 'C')).toBeLessThan(0.3);
  });

  it('counts with a gain of 100 and 0.7 V when the file says no more', () => {
    const s = low(without('onsemi/tip122', 'currentGain', 'baseVolts'), 4700, 4.7);
    expect(s.amps('q', 'C') / s.amps('q', 'B')).toBeCloseTo(100, 0);
    expect(s.volts('q', 'B')).toBeLessThan(0.9);
  });
});

describe('a Zener diode', () => {
  const behind = (id: string, r: number) => solve({ b: nine, r: ohms(r), z: id }, ['b:+ r:1', 'r:2 z:K', 'z:A b:-']).volts('z', 'K')!;
  it('has its voltage at the current of its sheet and less below it', () => {
    // 53 mA
    expect(behind('vishay/1n4732a', 82)).toBeCloseTo(4.7, 1);
    expect(behind('vishay/1n4732a', 560)).toBeGreaterThan(3.7);
    expect(behind('vishay/1n4732a', 560)).toBeLessThan(4.3);
    // 5 mA
    expect(behind('vishay/bzx55c5v1', 820)).toBeCloseTo(5.1, 1);
  });
  it('is given 5 mA when the file says no more', () => expect(behind(without('vishay/1n4732a', 'zenerMilliamps', 'zenerOhms'), 820)).toBeCloseTo(4.7, 1));
});

describe('an optocoupler', () => {
  const share = (id: string, r = 330) => {
    const s = solve({ u: uno, o: id, r: ohms(r), l: ohms(100) }, ['u:5V r:1', 'r:2 o:A', 'o:K u:GND1', 'u:5V l:1', 'l:2 o:C', 'o:E u:GND2']);
    return s.amps('o', 'C') / s.amps('o', 'A');
  };
  it.each([
    ['vishay/4n25', 0.5],
    ['vishay/4n35', 1],
    ['sharp/pc817', 0.5],
  ])('%s passes on its share of the light current, whatever that is', (id, part) => {
    for (const r of [330, 1000, 3300]) expect(share(id, r)).toBeCloseTo(part, 1);
  });
  it('that feeds its own light finds a state', () => {
    const s = solve({ b: nine, o: 'vishay/4n35', r: ohms(1000) }, ['b:+ r:1', 'r:2 o:A', 'o:K o:C', 'o:E b:-']);
    expect(s.settled).toBe(true);
  });
  it('passes on half when the file says no more', () => expect(share(without('vishay/4n35', 'transferPercent'))).toBeCloseTo(0.5, 1));
});

describe('currents that are too much for a chip', () => {
  const TI = 'texas-instruments/';
  const about = (s: Solved, uid: string) => s.overloads.filter((o) => o.uid === uid).map(({ kind, pin, max }) => ({ kind, pin, max }));
  const outs = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];
  /** Eight lights at a shift register, all of them on. */
  const eight = (r: number): Solved => {
    const parts: Parts = { u: uno, s: `${TI}sn74hc595n` };
    const wires = ['u:5V s:VCC', 'u:GND1 s:GND', 'u:5V s:SRCLR', 'u:GND2 s:OE', 'u:D2 s:SER', 'u:D3 s:SRCLK', 'u:D4 s:RCLK'];
    outs.forEach((q, i) => {
      parts[`r${i}`] = ohms(r);
      parts[`d${i}`] = 'generic/led-5mm';
      wires.push(`s:${q} r${i}:1`, `r${i}:2 d${i}:A`, `d${i}:K u:GND3`);
    });
    const d = new Desk(wire(parts, wires));
    d.set({ D2: 'high', D3: 'low', D4: 'low' });
    for (const _ of outs) d.pulse('D3');
    d.pulse('D4');
    return d.mean({}, 0.01);
  };

  it('adds up the outputs of a 74HC595', () => {
    const s = eight(150);
    expect(Math.abs(mA(s.amps('s', 'VCC')))).toBeGreaterThan(100);
    // No output is overloaded by itself.
    expect(about(s, 's')).toEqual([{ kind: 'pin', pin: 'VCC', max: 70 }]);
    expect(about(eight(560), 's')).toEqual([]);
  });

  it('looks at legs that are inputs and outputs too', () => {
    const at = (r: number) => about(solve({ u: uno, t: `${TI}sn74hc245n`, r: ohms(r) }, ['u:5V t:VCC', 'u:GND1 t:GND', 'u:5V t:DIR', 'u:GND2 t:OE', 'u:5V t:A1', 't:B1 r:1', 'r:2 u:GND3']), 't');
    expect(at(100)).toMatchObject([{ kind: 'pin', pin: 'B1' }]);
    expect(at(470)).toEqual([]);
  });

  it('looks at the switches of a 74HC4066', () => {
    const at = (r: number) => about(solve({ u: uno, x: `${TI}sn74hc4066n`, r: ohms(r) }, ['u:5V x:VCC', 'u:GND1 x:GND', 'u:5V x:1C', 'u:5V x:1A', 'x:1B r:1', 'r:2 u:GND3']), 'x');
    expect(at(100)).toMatchObject([{ kind: 'pin', pin: '1A' }, { kind: 'pin', pin: '1B' }]);
    expect(at(1000)).toEqual([]);
  });

  it('adds up the pins of a board', () => {
    const pins = Array.from({ length: 11 }, (_, i) => `D${i + 2}`);
    const all = (r: number) => {
      const d = new Desk(wire({ u: uno, ...Object.fromEntries(pins.map((p) => [`r${p}`, ohms(r)])) }, pins.flatMap((p) => [`u:${p} r${p}:1`, `r${p}:2 u:GND1`])));
      return about(d.set(Object.fromEntries(pins.map((p) => [p, 'high' as const]))), 'u');
    };
    expect(load(uno).limits.ioMilliampsTotal?.value).toBe(200);
    expect(all(180)).toEqual([{ kind: 'pin', pin: pins.join(' + '), max: 200 }]);
    expect(all(1000)).toEqual([]);
  });
});
