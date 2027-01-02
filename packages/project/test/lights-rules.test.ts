import { describe, expect, it } from 'vitest';
import { checkProject, powerBudget } from '../src/index.ts';
import { litFrom } from '../src/lights.ts';
import { build, load } from './desk.ts';

const UNO = 'arduino/uno-r3';
const ohm = (ohms: number): [string, Record<string, number>] => ['generic/resistor', { ohms }];
const BARS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP'];
const TURNS = [1, 2, 3, 4];
type Parts = Parameters<typeof build>[0];
const find = (rule: string, parts: Parts, wires: string[]) => {
  const { project, items } = build(parts, wires);
  return checkProject(project, items).filter((f) => f.rule === rule);
};

describe('the pins of a board that feed a field of lights', () => {
  const show = (ohms: number) => find('board-current', { u: UNO, d: 'kingbright/cc56-12', ...Object.fromEntries(BARS.map((_, i) => [`r${i}`, ohm(ohms)])) },
    [...BARS.flatMap((b, i) => [`u:D${i + 2} r${i}:1`, `r${i}:2 d:${b}`]), ...TURNS.map((n) => `u:D${n + 9} d:DIG${n}`)]);
  it('carry the current of the shared resistors once, not once for each digit', () => {
    // Eight bars with 9.4 mA are 75 mA, however many digits are on. Four times as much would be too much for the board.
    expect(show(330)).toEqual([]);
    expect(show(120)[0]!.text.en).toMatch(/about 2[01]\d mA/);
  });
});

describe('the loose TM1637', () => {
  const wires = ['u:5V t:VDD', 'u:GND1 t:GND', 'u:D2 t:CLK', 'u:D3 t:DIO', ...BARS.map((b, i) => `t:SEG${i + 1} d:${b}`), ...TURNS.map((n) => `t:GRID${n} d:DIG${n}`)];
  const parts = { u: UNO, t: 'titan-micro/tm1637', d: 'kingbright/ca56-12' };
  it('needs a resistor on both of its wires, because the program only lets go of them', () => {
    expect(find('no-pull-up', parts, wires).map((f) => /the line (\w+) of/.exec(f.text.en)![1])).toEqual(['CLK', 'DIO']);
    const with10k = { ...parts, p: ohm(10000), q: ohm(10000) };
    expect(find('no-pull-up', with10k, [...wires, 'u:5V p:1', 'p:2 t:CLK', 'u:5V q:1', 'q:2 t:DIO'])).toEqual([]);
  });
  it('is not asked for them on a module, which has its own', () => {
    expect(find('no-pull-up', { u: UNO, m: 'generic/tm1637-4-digit' }, ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D2 m:CLK', 'u:D3 m:DIO'])).toEqual([]);
  });
});

describe('the loose MAX7219', () => {
  const chip = (uid: string, r: string) => [`u:5V ${uid}:V+`, `u:GND1 ${uid}:GND1`, `u:GND2 ${uid}:GND2`, `${uid}:ISET ${r}:1`, `${r}:2 u:5V`, `u:D10 ${uid}:CS`];
  const pair = (ohms: number): Parts => ({ u: UNO, m: 'analog-devices/max7219cng', n: 'analog-devices/max7219cng', i: ohm(ohms), j: ohm(ohms) });
  const wires = [...chip('m', 'i'), ...chip('n', 'j'), 'u:D11 m:DIN', 'u:D13 m:CLK', 'm:DOUT n:DIN'];
  it('says that the clock of the second chip is loose', () => {
    expect(find('loose-input', pair(27000), wires)[0]!.text.en).toMatch(/^CLK of .* is not connected/);
    expect(find('loose-input', pair(27000), [...wires, 'u:D13 n:CLK'])).toEqual([]);
  });
  it('takes as much from the supply as its resistor lets through', () => {
    const most = (ohms: number) => {
      const { project, items } = build(pair(ohms), wires);
      return powerBudget(project, items)[0]!.total;
    };
    // Eight times 20 mA and the 8 mA of the chip are well below the 330 mA of the sheet, which stand for 40 mA.
    expect(most(27000)).toBeGreaterThan(320);
    expect(most(27000)).toBeLessThan(380);
    expect(most(11000)).toBe(660);
  });
});

describe('the current from which on a light is lit', () => {
  it('is less for lights that take turns', () => {
    expect(litFrom(load('generic/matrix-8x8-1088as'))).toBeLessThan(8e-5);
    expect(litFrom(load('generic/led-5mm'))).toBe(2e-4);
    expect(litFrom(undefined)).toBe(2e-4);
  });
});
