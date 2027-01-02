import { describe, expect, it } from 'vitest';
import { max7219Milliamps } from '../../project/src/scan.ts';
import { checkProject } from '@coff/project';
import { build, load } from '../../project/test/desk.ts';
import { asText, shownOn } from '../src/shown.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const CHIP = 'analog-devices/max7219cng';
type Parts = ConstructorParameters<typeof Trial>[0];
const ohm = (ohms: number): [string, Record<string, number>] => ['generic/resistor', { ohms }];
const SEGS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP'];
const leg = (s: string) => (s === 'DP' ? 'DP' : `SEG${s.toUpperCase()}`);
/** The chip with its supply, the resistor that sets the current, and its three wires to the board. */
const chip = (uid = 'm', data = 'u:D11', r = 'i') => [`u:5V ${uid}:V+`, `u:GND1 ${uid}:GND1`, `u:GND2 ${uid}:GND2`, `${uid}:ISET ${r}:1`, `${r}:2 ${uid}:V+`, `${data} ${uid}:DIN`, `u:D13 ${uid}:CLK`, `u:D10 ${uid}:CS`];
const digitWires = (uid = 'd', count = 4, m = 'm') => [...SEGS.map((s) => `${m}:${leg(s)} ${uid}:${s}`), ...Array.from({ length: count }, (_, i) => `${m}:DIG${i} ${uid}:DIG${i + 1}`)];
/** A matrix on the chip: rows take turns, and the column on the left is bit 7. */
const dotWires = (uid = 'd', m = 'm') => ['DP', 'a', 'b', 'c', 'd', 'e', 'f', 'g'].flatMap((s, i) => [`${m}:${leg(s)} ${uid}:C${i + 1}`, `${m}:DIG${i} ${uid}:R${i + 1}`]);

const look = (t: Trial, uid = 'd', seconds = 0.02) => {
  t.rig.bench.look();
  t.run(seconds);
  const placed = t.rig.bench.project.items.find((i) => i.uid === uid)!;
  return shownOn(t.rig, placed, load(placed.item), t.rig.bench.look())!;
};

describe('the loose MAX7219 with four digits', () => {
  const show = (setup: string, ohms = 27000, more: Parts = {}, wires = [...chip(), ...digitWires()]) =>
    new Trial({ u: UNO, m: CHIP, i: ohm(ohms), d: 'kingbright/cc56-12', ...more }, wires, `
#include <LedControl.h>
LedControl lc = LedControl(11, 13, 10, 1);
void setup() { Serial.begin(9600); ${setup} }
void loop() {}`).run(0.1);
  const on = 'lc.shutdown(0, false); lc.setScanLimit(0, 3); lc.setIntensity(0, 8); lc.clearDisplay(0);';

  it('stays dark until the program wakes it up', () => {
    expect(asText(look(show('lc.setDigit(0, 0, 8, false);')))).toBe('    ');
  });
  it('shows numbers that the circuit lights up', () => {
    const t = show(`${on} for (int i = 0; i < 4; i++) lc.setDigit(0, i, i + 1, i == 1);`);
    expect(asText(look(t))).toBe('12.34');
    expect(t.notes).toEqual([]);
    expect(t.rig.bench.look().overloads).toEqual([]);
  });
  it('gives the current that the resistor sets, in turns', () => {
    const t = show(`${on} lc.setIntensity(0, 15); for (int i = 0; i < 4; i++) lc.setDigit(0, i, 8, true);`);
    look(t);
    const seen = t.rig.bench.look();
    t.run(0.02);
    const now = t.rig.bench.look();
    // 27 kΩ with lights of 2 V is a little more than 20 mA, and each of four digits is on for 31/32 of a quarter.
    expect(now.light('d', '0a')! * 1000).toBeGreaterThan(4.6);
    expect(now.light('d', '0a')! * 1000).toBeLessThan(5.3);
    expect(Math.abs(now.amps('m', 'DIG0')) / now.light('d', '0a')!).toBeCloseTo(8, 1);
    expect(seen.settled).toBe(true);
  });
  it('gets darker with a lower intensity', () => {
    const level = (n: number) => {
      const t = show(`${on} lc.setIntensity(0, ${n}); lc.setDigit(0, 0, 8, false);`);
      look(t);
      t.run(0.02);
      return t.rig.bench.look().light('d', '0a')!;
    };
    expect(level(15) / level(0)).toBeGreaterThan(25);
    expect(level(15) / level(7)).toBeCloseTo(31 / 15, 1);
  });
  it('says what to do when the resistor is missing or too small for a few digits', () => {
    const none = show(`${on} lc.setDigit(0, 0, 8, false); lc.setDigit(0, 1, 8, false);`, 27000, {}, [...chip().filter((w) => !w.includes('i:')), ...digitWires()]);
    expect(asText(look(none))).toBe('    ');
    expect(none.notes.join()).toMatch(/ISET has no resistor/);
    const few = show(`lc.shutdown(0, false); lc.setScanLimit(0, 1); lc.setDigit(0, 0, 8, false); lc.setDigit(0, 1, 8, false);`, 12000);
    expect(few.notes.join()).toMatch(/only 2 digits take turns.*30 kΩ/);
  });
});

it('shows a text on two loose matrices in a chain', () => {
  const t = new Trial({ u: UNO, m: CHIP, n: CHIP, i: ohm(27000), j: ohm(27000), d: 'generic/matrix-8x8-1088as', e: 'generic/matrix-8x8-1088as' }, [...chip(), ...chip('n', 'm:DOUT', 'j'), ...dotWires(), ...dotWires('e', 'n')], `
#include <MD_Parola.h>
#include <MD_MAX72xx.h>
#include <SPI.h>
MD_Parola p = MD_Parola(MD_MAX72XX::FC16_HW, 10, 2);
void setup() { p.begin(); p.setIntensity(2); p.print("Hi"); }
void loop() { }`).run(0.3);
  const right = look(t).rows!;
  // The second chip of the chain is on the left.
  expect(look(t, 'e').rows!.map((r, y) => r + right[y])).toEqual(['...#...#..#.....', '...#...#........', '...#...#.##.....', '...#####..#.....', '...#...#..#.....', '...#...#..#.....', '...#...#.###....', '................']);
});

it('drives four digits with a common plus from a TM1637', () => {
  const wires = ['u:5V m:VDD', 'u:GND1 m:GND', 'u:D2 m:CLK', 'u:D3 m:DIO', 'i:1 u:5V', 'i:2 m:CLK', 'j:1 u:5V', 'j:2 m:DIO', ...SEGS.map((s, i) => `m:SEG${i + 1} d:${s}`), ...[1, 2, 3, 4].map((n) => `m:GRID${n} d:DIG${n}`)];
  const parts: Parts = { u: UNO, m: 'titan-micro/tm1637', i: ohm(10000), j: ohm(10000), d: 'kingbright/ca56-12' };
  const t = new Trial(parts, wires, `
#include <TM1637Display.h>
TM1637Display display(2, 3);
void setup() { display.setBrightness(4); display.showNumberDecEx(1234, 0b01000000); }
void loop() {}`).run(0.1);
  expect(asText(look(t))).toBe('12.34');
  t.run(0.02);
  const seen = t.rig.bench.look();
  // One digit in seven turns, on for 11/16 of its turn, with at most 50 mA for each light.
  expect(seen.light('d', '0b')! * 1000).toBeGreaterThan(2.5);
  expect(seen.light('d', '0b')! * 1000).toBeLessThan(5);
  const { project, items } = build(parts, wires);
  expect(checkProject(project, items).filter((f) => f.level !== 'info').map((f) => f.rule)).toEqual([]);
});

describe('rules for the loose chip', () => {
  const rulesOf = (wires: string[]) => {
    const { project, items } = build({ u: UNO, m: CHIP, i: ohm(27000), d: 'kingbright/cc56-12' }, wires);
    return checkProject(project, items).filter((f) => f.level !== 'info').map((f) => f.rule);
  };
  it('does not ask for a resistor at every light', () => {
    expect(rulesOf([...chip(), ...digitWires()])).toEqual([]);
  });
});

it('takes the current from the table of the sheet', () => {
  const at = (kilohms: number, lights: number) => max7219Milliamps(kilohms * 1000, 5 - lights);
  for (const [kilohms, lights, mA] of [[9.69, 3.5, 40], [11.8, 2, 40], [17.1, 2, 30], [25.9, 2.5, 20], [66.7, 1.5, 10]] as const) expect(at(kilohms, lights)).toBeCloseTo(mA, 0);
  expect(at(47, 2)).toBeGreaterThan(10);
  expect(at(47, 2)).toBeLessThan(20);
  expect([max7219Milliamps(Infinity, 3), max7219Milliamps(10000, 0)]).toEqual([0, 0]);
});
