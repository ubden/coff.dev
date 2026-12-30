import { describe, expect, it } from 'vitest';
import { checkProject } from '../src/index.ts';
import { build, Desk, wire } from './desk.ts';

const TI = 'texas-instruments/';
const uno = 'arduino/uno-r3';
const drv = 'adafruit/drv8871-breakout';
const [nine, six] = ['generic/battery-9v', 'generic/battery-aa-4'];
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];

describe('half bridges', () => {
  const l293 = ['b:+ h:VS', 'u:5V h:VSS', 'u:GND1 h:GND1', 'u:5V h:ENABLE1', 'u:D2 h:INPUT1', 'u:D3 h:INPUT2', 'h:OUTPUT1 m:M1', 'h:OUTPUT2 m:M2'];
  const sn = ['b:+ h:VCC2', 'u:5V h:VCC1', 'u:GND1 h:GND1', 'u:5V h:EN12', 'u:D2 h:1A', 'u:D3 h:2A', 'h:1Y m:M1', 'h:2Y m:M2'];
  it.each([
    ['stmicroelectronics/l293d', l293],
    [`${TI}sn754410ne`, sn],
  ])('%s holds a motor at 0 V when both of its outputs are 0', (chip, wires) => {
    const d = new Desk(wire({ u: uno, b: six, h: chip, m: 'generic/dc-motor-130' }, [...wires, 'b:- u:GND2']));
    const still = d.set({ D2: 'low', D3: 'low' });
    for (const leg of ['M1', 'M2']) expect(still.volts('m', leg)).toBeCloseTo(0, 1);
    expect(still.amps('m', 'M1')).toBeCloseTo(0, 5);
    const turns = d.set({ D2: 'high' });
    expect(turns.volts('m', 'M1')! - turns.volts('m', 'M2')!).toBeGreaterThan(2);
  });
});

describe('a supply that is too low', () => {
  const motor = (battery: string) => build({ u: uno, b: battery, h: drv, m: 'generic/dc-motor-130' }, ['b:+ h:VM', 'b:- h:GND', 'u:GND1 h:GND', 'u:D2 h:IN1', 'u:D3 h:IN2', 'h:OUT1 m:M1', 'h:OUT2 m:M2']);

  it('keeps the DRV8871 from turning a motor, and says why', () => {
    const run = (battery: string) => {
      const { project, items } = motor(battery);
      const s = new Desk(wire({ u: uno, b: battery, h: drv, m: 'generic/dc-motor-130' }, project.wires.map((w) => `${w.from.join(':')} ${w.to.join(':')}`))).set({ D2: 'high', D3: 'low' });
      return { amps: Math.abs(s.amps('m', 'M1')), rules: checkProject(project, items).map((f) => f.rule) };
    };
    expect(run(six).amps).toBeLessThan(1e-4);
    expect(run(six).rules).toContain('supply-low');
    expect(run(nine).amps).toBeGreaterThan(0.1);
    expect(run(nine).rules).not.toContain('supply-low');
  });

  it('stops the DRV8871 a little lower than it starts it', () => {
    const b = wire({ b: nine, k: ['generic/potentiometer', { ohms: 1000 }], h: drv, r: ohms(1_000_000) }, ['k:1 b:+', 'k:3 b:-', 'k:2 h:VM', 'b:- h:GND', 'h:IN1 k:2', 'h:IN2 b:-', 'h:OUT1 r:1', 'r:2 b:-']);
    /** Turns the knob slowly until the output changes, and tells the supply at that moment. */
    const until = (on: boolean): number => {
      for (let i = 0; i <= 400; i++) {
        b.setHands(new Map([['k', { turned: on ? 1 - i / 400 : i / 400 }]]));
        b.run(0.001);
        b.look();
        const s = b.look();
        if (s.volts('h', 'OUT1')! > 3 === on) return s.volts('h', 'VM')!;
      }
      return NaN;
    };
    // The values of its sheet.
    expect(until(true)).toBeCloseTo(6.3, 1);
    expect(until(false)).toBeCloseTo(6.1, 1);
  });

  it('lets time go on for a driver that its own motor starves', () => {
    // The motor pulls the battery down, the driver stops, the battery recovers, and the driver starts again.
    const b = wire({ u: uno, b: nine, s: ohms(20), c: ['generic/capacitor-ceramic', { nanofarads: 100 }], h: drv, m: 'generic/dc-motor-130' }, ['b:+ s:1', 's:2 h:VM', 'b:- h:GND', 'u:GND1 h:GND', 'u:5V h:IN1', 'u:GND2 h:IN2', 'h:OUT1 m:M1', 'h:OUT2 m:M2', 'c:1 h:VM', 'c:2 b:-']);
    expect(b.run(0.1, 5000)).toBeCloseTo(0.1, 6);
    const mean = Math.abs(b.look().amps('m', 'M1'));
    expect(mean).toBeGreaterThan(0.02);
    expect(mean).toBeLessThan(0.18);
  });

  it('does not switch off an amplifier that only names a high supply', () => {
    // The LM741 names 20 V as its lowest, and works on two 9 V batteries.
    const b = wire({ p: nine, n: nine, a: `${TI}lm741cn`, x: ohms(3300), y: ohms(1000), l: ohms(10_000) }, ['p:- n:+', 'p:+ a:V+', 'n:- a:V-', 'p:+ x:1', 'x:2 y:1', 'y:2 p:-', 'a:IN+ y:1', 'a:IN- a:OUT', 'a:OUT l:1', 'l:2 p:-']);
    b.run(0.001);
    const s = b.look();
    expect(s.volts('a', 'OUT')).toBeCloseTo(s.volts('y', '1')!, 2);
  });
});

describe('switches in a chip', () => {
  const far = 1_000_000;
  /** Ohms of the closed switch between two of its pins, and the supply it has. */
  function closed(chip: string, supply: string, [plus, minus]: readonly [string, string], [from, to]: readonly [string, string], ground: readonly string[], on: readonly string[]): [volts: number, ohms: number] {
    const [up, down] = supply === uno ? ['b:5V', 'b:GND1'] : supply === 'esp' ? ['b:3V3', 'b:GND1'] : ['b:+', 'b:-'];
    const b = wire({ b: supply === 'esp' ? 'espressif/esp32-devkitc-v4' : supply, c: TI + chip, r: ohms(1000), f: ohms(far) }, [`${up} c:${plus}`, `${down} c:${minus}`, `${up} c:${from}`, `c:${to} r:1`, `r:2 ${down}`, ...ground.map((pin) => `c:${pin} ${down}`), ...on.map((pin) => `c:${pin} ${up}`), `f:1 ${up}`, `f:2 ${down}`]);
    b.run(0.001);
    const s = b.look();
    const [v, load] = [s.volts('c', plus)!, s.volts('r', '1')!];
    return [v, ((v - load) / load) * 1000];
  }
  /** On a straight line between two pairs of the sheet. */
  const between = (v: number, [a, x]: readonly [number, number], [b, y]: readonly [number, number]) => x + ((y - x) * (v - a)) / (b - a);

  it.each([
    ['cd4051be', ['VDD', 'VSS'], ['CH0', 'COM'], ['A', 'B', 'C', 'INH', 'VEE'], []],
    ['cd4052be', ['VDD', 'VSS'], ['X CH 0', 'X COM'], ['A', 'B', 'INH', 'VEE'], []],
    ['cd4053be', ['VDD', 'VSS'], ['AX', 'AX OR AY'], ['A', 'B', 'C', 'INH', 'VEE'], []],
    ['cd4066be', ['VDD', 'VSS'], ['SIG A IN/OUT', 'SIG A OUT/IN'], [], ['CONTROL A']],
  ] as const)('%s conducts better the more volts it gets', (chip, feet, way, ground, on) => {
    const [five, at5] = closed(chip, uno, feet, way, ground, on);
    expect(five).toBeCloseTo(5, 1);
    expect(at5 / 470).toBeCloseTo(1, 2);
    const [v, at9] = closed(chip, nine, feet, way, ground, on);
    expect(v).toBeGreaterThan(8.5);
    expect(at9 / between(v, [5, 470], [10, 180])).toBeCloseTo(1, 2);
  });

  it('knows the SN74HC4066N at three supplies', () => {
    const at = (supply: string) => closed('sn74hc4066n', supply, ['VCC', 'GND'], ['1A', '1B'], [], ['1C']);
    const [low, much] = at('esp');
    expect(low).toBeCloseTo(3.3, 1);
    expect(much / between(low, [2, 150], [4.5, 50])).toBeCloseTo(1, 1);
    const [five, less] = at(uno);
    expect(less / between(five, [4.5, 50], [6, 30])).toBeCloseTo(1, 1);
  });
});

describe('outputs that are not like the others', () => {
  it('makes legs 9 and 10 of the CD4060BE weaker', () => {
    const b = wire({ u: uno, c: `${TI}cd4060be`, x: ohms(10_000), y: ohms(10_000), z: ohms(10_000) }, ['u:5V c:VDD', 'u:GND1 c:VSS', 'u:GND2 c:φI', 'u:5V c:RESET', 'c:Q4 x:1', 'x:2 u:5V', 'c:φO y:1', 'y:2 u:5V', 'c:/φO z:1', 'z:2 u:GND3']);
    b.run(0.001);
    const s = b.look();
    const lost = [s.volts('c', 'Q4')!, s.volts('c', 'φO')!, s.volts('c', 'VDD')! - s.volts('c', '/φO')!];
    // 0.4 V are lost at 1 mA, but at legs 9 and 10 already at 0.35 mA.
    expect(lost[0]).toBeCloseTo(0.19, 1);
    for (const weak of lost.slice(1)) expect(weak / lost[0]!).toBeGreaterThan(2.3);
  });

  it('hands the bits of a TPIC6B595N on to a second one without a resistor', () => {
    const both = ['p', 'q'].flatMap((c, i) => [`u:5V ${c}:VCC`, `u:GND1 ${c}:GND1`, `u:5V ${c}:SRCLR`, `u:GND2 ${c}:G`, `u:D3 ${c}:SRCK`, `u:D4 ${c}:RCK`, `${c}:DRAIN0 ${'xy'[i]}:1`, `${'xy'[i]}:2 u:5V`]);
    const d = new Desk(wire({ u: uno, p: `${TI}tpic6b595n`, q: `${TI}tpic6b595n`, x: ohms(1000), y: ohms(1000) }, [...both, 'u:D2 p:SER IN', 'p:SER OUT q:SER IN']));
    d.set({ D2: 'low', D3: 'low', D4: 'low' });
    for (const bit of '100000001') (d.set({ D2: bit === '1' ? 'high' : 'low' }), d.pulse('D3'));
    // The eighth bit waits at the end of the first chip; the ninth pulse gave the first one to the second chip.
    const s = d.pulse('D4');
    expect(s.volts('q', 'DRAIN0')).toBeLessThan(0.5);
    expect(s.volts('p', 'DRAIN0')).toBeLessThan(0.5);
    expect(d.set({ D2: 'high' }).volts('p', 'SER OUT')).toBeCloseTo(0, 1);
    for (let i = 0; i < 7; i++) d.pulse('D3');
    expect(d.set({}).volts('p', 'SER OUT')).toBeGreaterThan(4.9);
  });
});
