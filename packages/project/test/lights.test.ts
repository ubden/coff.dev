import { describe, expect, it } from 'vitest';
import { checkProject, type Hands, type PinHand } from '../src/index.ts';
import { lamp, mostInPulse } from '../src/lights.ts';
import { build, Desk, wire } from './desk.ts';

const UNO = 'arduino/uno-r3';
const ohm = (ohms: number): [string, Record<string, number>] => ['generic/resistor', { ohms }];
/** Resistors r0, r1 and so on from these pins of the board to these legs of the part `d`. */
const through = (pins: readonly string[], legs: readonly string[], ohms = 330) => ({
  parts: Object.fromEntries(pins.map((_, i) => [`r${i}`, ohm(ohms)])),
  wires: pins.flatMap((pin, i) => [`u:${pin} r${i}:1`, `r${i}:2 d:${legs[i]}`]),
});
const BARS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP'];
const BAR_PINS = ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9'];
const low = (...pins: string[]): Record<string, PinHand> => Object.fromEntries(pins.map((p) => [p, 'low']));
const high = (...pins: string[]): Record<string, PinHand> => Object.fromEntries(pins.map((p) => [p, 'high']));

describe('four digits that share the legs of their bars', () => {
  const { parts, wires } = through(BAR_PINS, BARS);
  const digits = ['D10', 'D11', 'D12', 'D13'].map((pin, i) => `u:${pin} d:DIG${i + 1}`);
  const desk = (item = 'kingbright/cc56-12') => new Desk(wire({ u: UNO, d: item, ...parts }, [...wires, ...digits]));
  const lit = (d: ReturnType<Desk['set']>, count = 4) => Array.from({ length: count }, (_, i) => [...'abcdefg'].filter((b) => d.light('d', `${i}${b}`)! > 1e-3).join('')).join(' ');

  it('lights the bars of the digit whose leg is low', () => {
    const desk1 = desk();
    const one = desk1.set({ ...low(...BAR_PINS, 'D10'), ...high('D11', 'D12', 'D13', 'D3', 'D4') });
    expect(lit(one)).toBe('bc   ');
    // 5 V, two pins with some ohms, the resistor and a light.
    expect(one.light('d', '0b')! * 1000).toBeCloseTo(7.7, 0);
    expect(one.light('d', '1b')).toBeLessThan(1e-8);
    const two = desk1.set({ ...high('D10'), ...low('D11') });
    expect(lit(two)).toBe(' bc  ');
  });

  it('lights them the other way round with a common plus', () => {
    const all = desk('kingbright/ca56-12').set({ ...high(...BAR_PINS, 'D10'), ...low('D11', 'D12', 'D13', 'D3', 'D4') });
    expect(lit(all)).toBe('bc   ');
  });

  it('adds up at the leg of the digit, and a pin of the board cannot take that', () => {
    const eight = desk().set({ ...high(...BAR_PINS, 'D11', 'D12', 'D13'), ...low('D10') });
    const sum = [...'abcdefg', 'dp'].reduce((n, b) => n + eight.light('d', `0${b}`)!, 0);
    expect(-eight.amps('d', 'DIG1')).toBeCloseTo(sum, 6);
    expect(sum * 1000).toBeGreaterThan(40);
    expect(eight.overloads.map((o) => `${o.kind} ${o.uid} ${o.pin}`)).toEqual(['pin u D10']);
  });

  it('has the dots of a clock at the turns of two digits', () => {
    const clock = desk('kingbright/cc56-21');
    const third = clock.set({ ...low(...BAR_PINS, 'D12'), ...high('D10', 'D11', 'D13', 'D9') });
    expect([third.light('d', 'colon1')! > 1e-3, third.light('d', 'colon2')! > 1e-3]).toEqual([true, false]);
  });
});

it('shares the current when several lights hang on one resistor', () => {
  const desk = new Desk(wire({ u: UNO, d: 'kingbright/dc03-11', r0: ohm(330) }, ['u:D2 d:a', 'u:D3 d:b', 'u:D4 d:c', 'd:DIG1 r0:1', 'r0:2 u:GND1']));
  const one = desk.set({ D2: 'high', D3: 'low', D4: 'low' }).light('d', '0a')!;
  const three = desk.set({ D2: 'high', D3: 'high', D4: 'high' });
  expect(three.light('d', '0b')!).toBeCloseTo(one / 3, 3);
  expect(three.light('d', '1a')).toBeLessThan(1e-9);
});

describe('two colors on two legs', () => {
  const desk = (item: string) => new Desk(wire({ u: UNO, d: item, r: ohm(330) }, ['u:D9 r:1', 'r:2 d:2', 'd:1 u:D10']));
  it.each(['kingbright/wp57egw', 'kingbright/wp937egw'])('%s is red one way and green the other', (item) => {
    const led = desk(item);
    const red = led.set({ D9: 'high', D10: 'low' });
    expect([red.light('d', 'R')! > 5e-3, red.light('d', 'G')! > 1e-4]).toEqual([true, false]);
    const green = led.set({ D9: 'low', D10: 'high' });
    expect([green.light('d', 'R')! > 1e-4, green.light('d', 'G')! > 5e-3]).toEqual([false, true]);
    // The green one needs a little more voltage, so less flows.
    expect(green.light('d', 'G')).toBeLessThan(red.light('d', 'R')!);
    const none = led.set({ D9: 'high', D10: 'high' });
    expect([none.light('d', 'R')! > 1e-4, none.light('d', 'G')! > 1e-4]).toEqual([false, false]);
  });
  it('is on both ways half of the time', () => {
    const led = desk('kingbright/wp57egw');
    const mixed = led.mean({ D9: { hertz: 490, duty: 0.5 }, D10: 'low' }, 0.1);
    const turned = led.mean({ D9: 'low', D10: { hertz: 490, duty: 0.25 } }, 0.1);
    expect(mixed.light('d', 'R')! * 1000).toBeCloseTo(4.2, 0);
    expect(turned.light('d', 'G')! * 1000).toBeCloseTo(1.9, 0);
  });
});

describe('a field of lights', () => {
  const pins = ['D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9'];
  const columns = through(pins, pins.map((_, i) => `C${i + 1}`));
  const rows = (d: ReturnType<Desk['set']>, name = (y: number, x: number) => `${y},${x}`) => Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => (d.light('d', name(y, x))! > 1e-3 ? '#' : '.')).join('')).filter((r) => r.includes('#'));

  it('lights where the chosen row and the columns meet', () => {
    const desk = new Desk(wire({ u: UNO, d: 'generic/matrix-8x8-1088as', ...columns.parts }, [...columns.wires, 'u:D10 d:R1', 'u:D11 d:R2', 'u:D12 d:R3']));
    const second = desk.set({ ...low(...pins, 'D11'), ...high('D10', 'D12', 'D2', 'D5') });
    expect(rows(second)).toEqual(['#..#....']);
    expect(second.light('d', '1,0')! > 1e-3).toBe(true);
    // Two rows at once share what comes through the resistor of the column.
    const both = desk.set({ D10: 'low' });
    expect(rows(both)).toEqual(['#..#....', '#..#....']);
    expect((both.light('d', '0,0')! + both.light('d', '1,0')!) / second.light('d', '1,0')!).toBeCloseTo(1.05, 1);
  });

  it('works the other way round in its twin', () => {
    const desk = new Desk(wire({ u: UNO, d: 'generic/matrix-8x8-1088bs', ...columns.parts }, [...columns.wires, 'u:D10 d:R1', 'u:D11 d:R2']));
    expect(rows(desk.set({ ...high(...pins, 'D11'), ...low('D10', 'D2', 'D5') }))).toEqual(['#..#....']);
  });

  it('has its rows behind a ULN2803 and its columns behind a 74HC595', () => {
    const q = ['QA', 'QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH'];
    const r = Object.fromEntries(q.map((_, i) => [`r${i}`, ohm(560)]));
    const desk = new Desk(
      wire({ u: UNO, s: 'texas-instruments/sn74hc595n', n: 'stmicroelectronics/uln2803a', d: 'generic/matrix-8x8-1088as', ...r }, [
        'u:5V s:VCC', 'u:GND1 s:GND', 'u:5V s:SRCLR', 'u:GND1 s:OE', 'u:D2 s:SER', 'u:D3 s:SRCLK', 'u:D4 s:RCLK',
        ...q.flatMap((pin, i) => [`s:${pin} r${i}:1`, `r${i}:2 d:C${i + 1}`]),
        'u:GND1 n:GND', 'u:D5 n:IN1', 'u:D6 n:IN2', 'n:OUT1 d:R1', 'n:OUT2 d:R2',
      ]),
    );
    desk.set(low('D2', 'D3', 'D4', 'D5', 'D6'));
    // The last column goes in first.
    for (const bit of [...'01100101'].reverse()) desk.set({ D2: bit === '1' ? 'high' : 'low' }), desk.pulse('D3');
    desk.pulse('D4');
    const first = desk.set({ D5: 'high' });
    expect(rows(first)).toEqual(['.##..#.#']);
    expect(first.light('d', '0,1')! * 1000).toBeCloseTo(3.5, 0);
    expect(rows(desk.set({ D5: 'low' }))).toEqual([]);
  });

  it('has two colors in each dot, with rows that a driver feeds with plus', () => {
    const wires = ['u:5V p:VCC', 'u:GND1 p:GND', 'u:D2 p:I1', 'u:D3 p:I2', 'p:O1 d:R1', 'p:O2 d:R2', 'd:C1R r0:1', 'r0:2 u:D4', 'd:C1G r1:1', 'r1:2 u:D5', 'd:C2G r2:1', 'r2:2 u:D6'];
    const desk = new Desk(wire({ u: UNO, p: 'toshiba/tbd62783apg', d: 'kingbright/tbc15-11', r0: ohm(330), r1: ohm(330), r2: ohm(330) }, wires));
    const at = (d: ReturnType<Desk['set']>) => ['0,0:R', '0,0:G', '0,1:G', '1,0:R', '1,1:G'].filter((n) => d.light('d', n)! > 1e-3);
    expect(at(desk.set({ ...high('D2', 'D6'), ...low('D3', 'D4', 'D5') }))).toEqual(['0,0:R', '0,0:G']);
    expect(at(desk.set({ ...high('D3', 'D4', 'D5'), ...low('D2', 'D6') }))).toEqual(['1,1:G']);
  });
});

it('lights one of six lights on three pins', () => {
  const pairs = [['D2', 'D3'], ['D3', 'D2'], ['D3', 'D4'], ['D4', 'D3'], ['D2', 'D4'], ['D4', 'D2']] as const;
  const legs: Record<string, string> = { D2: 'r0:2', D3: 'r1:2', D4: 'r2:2' };
  const parts = { u: UNO, r0: ohm(220), r1: ohm(220), r2: ohm(220), ...Object.fromEntries(pairs.map((_, i) => [`l${i}`, 'generic/led-5mm'])) };
  const desk = new Desk(wire(parts, ['u:D2 r0:1', 'u:D3 r1:1', 'u:D4 r2:1', ...pairs.flatMap(([a, k], i) => [`${legs[a]} l${i}:A`, `l${i}:K ${legs[k]}`])]));
  for (const [i, [a, k]] of pairs.entries()) {
    const free = ['D2', 'D3', 'D4'].find((p) => p !== a && p !== k)!;
    desk.bench.setHands(new Map<string, Hands>([['u', { pins: { [a]: 'high', [k]: 'low' } }]]));
    desk.bench.run(0.001);
    desk.bench.look();
    desk.bench.run(0.001);
    const seen = desk.bench.look();
    expect(pairs.map((_, j) => j).filter((j) => seen.light(`l${j}`, 'A')! > 2e-4)).toEqual([i]);
    expect(seen.light(`l${i}`, 'A')! * 1000).toBeGreaterThan(5);
    expect(free).toBeDefined();
  }
});

describe('too much for a light', () => {
  /** A dot between plus and a transistor that is on for a share of the time. */
  const dot = (ohms: number, duty: number, hertz = 500) => {
    const desk = new Desk(wire({ u: UNO, t: 'diotec/2n2222a', b: ohm(220), r: ohm(ohms), d: 'generic/matrix-8x8-1088as' }, ['u:5V r:1', 'r:2 d:C1', 'd:R1 t:C', 't:E u:GND1', 'u:D9 b:1', 'b:2 t:B']));
    return desk.mean({ D9: { hertz, duty } }, 0.1);
  };
  it('tells pulses that are too strong from a light that is always too bright', () => {
    expect(dot(220, 0.125).overloads).toEqual([]);
    // 60 mA for an eighth of the time is less than the sheet allows, and would be too much all the time.
    expect(dot(39, 0.125).overloads).toEqual([]);
    expect(dot(39, 0.9).overloads.map((o) => o.kind)).toEqual(['light']);
    const pulse = dot(15, 0.08, 100).overloads.find((o) => o.uid === 'd')!;
    expect(pulse).toMatchObject({ kind: 'pulse', pin: '0,0', max: 100 });
    expect(pulse.value).toBeGreaterThan(110);
  });
  it('goes from the one limit to the other', () => {
    expect([mostInPulse(20, 100, 0.01), mostInPulse(20, 100, 0.1), mostInPulse(20, 100, 1)]).toEqual([100, 100, 20]);
    expect(mostInPulse(30, 160, 0.25)).toBeLessThan(160);
    expect(mostInPulse(30, 160, 0.25)).toBeGreaterThan(60);
  });
});

it('draws a light with its resistance as one curve', () => {
  const pass = lamp(1.9, 0.01, 0.05, 5);
  expect(pass(1.9 + 0.05) * 1000).toBeCloseTo(10, 1);
  expect(pass(-5)).toBeLessThan(0);
  expect(pass(-5)).toBeGreaterThan(-1e-9);
  // Far above its voltage only the resistance is left.
  expect(pass(7)).toBeGreaterThan(0.8);
  for (let v = 0; v < 3; v += 0.01) expect(pass(v + 0.01)).toBeGreaterThanOrEqual(pass(v));
});

describe('rules for lights in rows and columns', () => {
  const rulesOf = (parts: Parameters<typeof build>[0], wires: string[]) => {
    const { project, items } = build(parts, wires);
    return checkProject(project, items).filter((f) => f.level !== 'info').map((f) => f.rule).sort();
  };
  const digits = ['D10', 'D11', 'D12', 'D13'].map((pin, i) => `u:${pin} d:DIG${i + 1}`);
  it('says once that the resistors are missing', () => {
    expect(rulesOf({ u: UNO, d: 'kingbright/cc56-12' }, [...BARS.map((b, i) => `u:${BAR_PINS[i]} d:${b}`), ...digits])).toEqual(['led-no-resistor']);
  });
  it('has nothing to say about a display that is wired well', () => {
    const { parts, wires } = through(BAR_PINS, BARS, 1500);
    expect(rulesOf({ u: UNO, d: 'kingbright/cc56-12', ...parts }, [...wires, ...digits])).toEqual([]);
  });
  it('does not call a light with two colors reversed', () => {
    expect(rulesOf({ u: UNO, d: 'kingbright/wp57egw', r: ohm(330) }, ['u:5V r:1', 'r:2 d:1', 'd:2 u:GND1'])).toEqual([]);
    expect(rulesOf({ u: UNO, d: 'kingbright/wp57egw', r: ohm(330) }, ['u:5V r:1', 'r:2 d:2', 'd:1 u:GND1'])).toEqual([]);
  });
});
