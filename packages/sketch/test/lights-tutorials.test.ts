import { describe, expect, it } from 'vitest';
import { asText, shownOn } from '../src/shown.ts';
import { load } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

// Programs and mistakes as they stand in courses about displays that are lit in turns.

const UNO = 'arduino/uno-r3';
type Parts = ConstructorParameters<typeof Trial>[0];
const ohm = (ohms: number): [string, Record<string, number>] => ['generic/resistor', { ohms }];
const BARS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP'];
const look = (t: Trial, uid = 'd') => {
  t.rig.bench.look();
  t.run(0.04);
  const placed = t.rig.bench.project.items.find((i) => i.uid === uid)!;
  return shownOn(t.rig, placed, load(placed.item), t.rig.bench.look())!;
};

describe('a matrix on a loose MAX7219', () => {
  const columns = ['DP', 'SEGA', 'SEGB', 'SEGC', 'SEGD', 'SEGE', 'SEGF', 'SEGG'];
  const wires = ['u:5V m:V+', 'u:GND1 m:GND1', 'u:GND2 m:GND2', 'm:ISET i:1', 'i:2 m:V+', 'u:D11 m:DIN', 'u:D13 m:CLK', 'u:D10 m:CS', ...columns.flatMap((leg, i) => [`m:${leg} d:C${i + 1}`, `m:DIG${i} d:R${i + 1}`])];
  const parts = (ohms: number): Parts => ({ u: UNO, m: 'analog-devices/max7219cng', i: ohm(ohms), d: 'generic/matrix-8x8-1088as' });
  it('can be read at the lowest intensity, which many programs begin with', () => {
    const t = new Trial(parts(27000), wires, `
#include <MD_Parola.h>
#include <MD_MAX72xx.h>
#include <SPI.h>
MD_Parola screen = MD_Parola(MD_MAX72XX::FC16_HW, 10, 1);
void setup() { screen.begin(); screen.setIntensity(0); screen.displayClear(); screen.setTextAlignment(PA_CENTER); screen.print("H"); }
void loop() {}`).run(0.2);
    expect(look(t).rows!.slice(0, 7)).toEqual(['.#...#..', '.#...#..', '.#...#..', '.#####..', '.#...#..', '.#...#..', '.#...#..']);
  });
  it('gives advice that does not lead into the next warning', () => {
    const with12 = (ohms: number) => new Trial(parts(ohms), wires, `
#include <LedControl.h>
LedControl lc = LedControl(11, 13, 10, 1);
void setup() { lc.shutdown(0, false); lc.setIntensity(0, 4); lc.clearDisplay(0); lc.setRow(0, 0, 255); }
void loop() {}`).run(0.1).notes.join();
    expect(with12(6800)).toMatch(/Use 12 kΩ or more at ISET/);
    expect(with12(12000)).toBe('');
  });
});

describe('lights that share three pins', () => {
  const pairs = [[2, 3], [3, 2], [3, 4], [4, 3], [2, 4], [4, 2]] as const;
  const t = (loop: string) => new Trial(
    { u: UNO, a2: ohm(150), a3: ohm(150), a4: ohm(150), ...Object.fromEntries(pairs.map((_, i) => [`l${i}`, 'generic/led-5mm'])) },
    ['u:D2 a2:1', 'u:D3 a3:1', 'u:D4 a4:1', ...pairs.flatMap(([plus, minus], i) => [`a${plus}:2 l${i}:A`, `a${minus}:2 l${i}:K`])],
    `void setup() { for (int p = 2; p < 5; p++) pinMode(p, INPUT); }\nvoid loop() { ${loop} }`,
  ).run(0.1);
  it('may be let go of with INPUT and LOW without a word about pinMode', () => {
    const all = 'for (int p = 2; p < 5; p++) { pinMode(p, INPUT); digitalWrite(p, LOW); }';
    const on = (plus: number, minus: number) => `${all} pinMode(${plus}, OUTPUT); pinMode(${minus}, OUTPUT); digitalWrite(${plus}, HIGH); delay(2);`;
    const s = t(on(2, 3) + on(4, 3) + on(4, 2));
    expect(s.notes).toEqual([]);
    const seen = s.rig.bench.look();
    expect(pairs.flatMap((_, i) => (seen.light(`l${i}`, 'A')! > 1e-3 ? [i] : []))).toEqual([0, 3, 5]);
  });
  it('still hears about a HIGH that only switches the weak resistor on', () => {
    expect(t('digitalWrite(2, HIGH); delay(5);').notes.join()).toMatch(/pinMode\(2, OUTPUT\); is missing/);
  });
});

describe('the two dots of a clock', () => {
  it('are a colon only when both are lit', () => {
    const show = (text: string) => asText(look(new Trial(
      { u: UNO, d: 'kingbright/cc56-21', ...Object.fromEntries(BARS.map((_, i) => [`r${i}`, ohm(1500)])) },
      [...BARS.flatMap((b, i) => [`u:D${i + 2} r${i}:1`, `r${i}:2 d:${b}`]), ...[1, 2, 3, 4].map((n) => `u:D${n + 9} d:DIG${n}`)],
      `#include <SevSeg.h>
SevSeg s;
void setup() { byte ends[] = {10, 11, 12, 13}; byte bars[] = {2, 3, 4, 5, 6, 7, 8, 9}; s.begin(COMMON_CATHODE, 4, ends, bars, true); s.setChars("${text}"); }
void loop() { s.refreshDisplay(); }`,
    ).run(0.1)));
    expect(show('123.4.')).toBe('12:34');
    expect(show('12.3.4')).toBe('12·34');
    expect(show('1234')).toBe('1234');
  });
});

describe('libraries for displays that are not here', () => {
  it('are not taken for a slip of the pen', () => {
    for (const name of ['TM1637.h', 'SevenSeg.h', 'SevSegShift.h']) expect(() => new Trial({ u: UNO }, [], `#include <${name}>\nvoid setup() {}\nvoid loop() {}`)).toThrow('is not here yet');
  });
});
