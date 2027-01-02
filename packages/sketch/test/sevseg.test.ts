import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { asText, shownOn } from '../src/shown.ts';
import { Trial } from './show.ts';

const BARS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP'];
/** Four digits on a board: bars on D2 to D9, digits on D10 to D13. The resistors stand at the bars or at the digits. */
const show = (setup: string, loop = '', { item = 'kingbright/cc56-12', kind = 'COMMON_CATHODE', atBars = true, more = '', first = '' } = {}) => {
  const ohm: [string, Record<string, number>] = ['generic/resistor', { ohms: 330 }];
  const legs: [string, string][] = [...BARS.map((b, i): [string, string] => [`u:D${i + 2}`, `d:${b}`]), ...[1, 2, 3, 4].map((n): [string, string] => [`u:D${n + 9}`, `d:DIG${n}`])];
  const over = legs.slice(atBars ? 0 : 8, atBars ? 8 : 12);
  const wires = legs.flatMap(([a, b]) => (over.some(([x]) => x === a) ? [`${a} r${a.slice(3)}:1`, `r${a.slice(3)}:2 ${b}`] : [`${a} ${b}`]));
  return new Trial({ u: 'arduino/uno-r3', d: item, ...Object.fromEntries(over.map(([a]) => [`r${a.slice(3)}`, ohm])) }, wires, `
#include "SevSeg.h"
SevSeg sevseg;
${first}
void setup() {
  Serial.begin(9600);
  byte digitPins[] = {10, 11, 12, 13};
  byte segmentPins[] = {2, 3, 4, 5, 6, 7, 8, 9};
  sevseg.begin(${kind}, 4, digitPins, segmentPins, ${atBars}${more});
  ${setup}
}
void loop() { ${loop} sevseg.refreshDisplay(); }`);
};
const look = (t: Trial) => {
  t.rig.bench.look();
  t.run(0.04);
  return asText(shownOn(t.rig, t.rig.bench.project.items.find((i) => i.uid === 'd')!, load(t.rig.bench.project.items.find((i) => i.uid === 'd')!.item), t.rig.bench.look())!);
};
const shows = (setup: string, loop?: string, how?: Parameters<typeof show>[2]) => look(show(setup, loop, how).run(0.1));

describe('SevSeg', () => {
  it('shows numbers with a point', () => {
    expect(shows('sevseg.setNumber(3141, 3);')).toBe('3.141');
    expect(shows('sevseg.setNumberF(3.14159f, 2);')).toBe(' 3.14');
    expect(shows('sevseg.setNumber(-7);')).toBe('-  7');
    expect(shows('sevseg.setNumber(5, 1);')).toBe('  0.5');
  });
  it('shows hexadecimal numbers, zeros on the left and numbers that are too long', () => {
    expect(shows('sevseg.setNumber(0xBEEF, -1, true);')).toBe('bEEF');
    expect(shows('sevseg.setNumber(42);', '', { more: ', false, true' })).toBe('0042');
    expect(shows('sevseg.setNumber(10000);')).toBe('----');
    expect(shows('sevseg.setNumber(-1000);')).toBe('----');
  });
  it('shows letters and shapes of the program', () => {
    expect(shows('sevseg.setChars("H1.2");')).toBe('H1.2 ');
    expect(shows('uint8_t s[4] = {0, 0x5B, 0x6D, 0x3F}; sevseg.setSegments(s); sevseg.setSegmentsDigit(0, 0x06);')).toBe('1250');
    expect(show('sevseg.setNumber(12); uint8_t s[4]; sevseg.getSegments(s); Serial.println(s[3], HEX); Serial.println(sevseg.getNumDigits());').run(0.1).text).toBe('5B\n4');
  });
  it('works with a common plus, with resistors at the digits and with waits', () => {
    expect(shows('sevseg.setNumber(1234);', '', { item: 'kingbright/ca56-12', kind: 'COMMON_ANODE' })).toBe('1234');
    expect(shows('sevseg.setNumber(1234);', '', { atBars: false })).toBe('1234');
    expect(shows('sevseg.setNumber(1234);', '', { more: ', true' })).toBe('1234');
  });
  it('gets darker below zero', () => {
    const level = (b: number) => {
      const t = show(`sevseg.setBrightness(${b}); sevseg.setNumber(8888);`).run(0.1);
      t.rig.bench.look();
      t.run(0.1);
      return t.rig.bench.look().light('d', '0a')!;
    };
    expect(level(90)).toBeGreaterThan(level(-90) * 10);
  });
  it('says why the digits flicker', () => {
    const t = show('sevseg.setNumber(1234);', 'delay(200);').run(2);
    expect(t.notes.join()).toMatch(/refreshDisplay\(\), and only one digit is lit/);
    expect(show('sevseg.setNumber(1234);').run(2).notes).toEqual([]);
  });
  it('says when a list is too short', () => {
    expect(() => show('byte few[] = {2, 3, 4, 5, 6, 7, 8}; sevseg.begin(COMMON_CATHODE, 4, digitPins, few);').run(0.1)).toThrow(/segmentPins has 7 pins, but 8 are read/);
  });
});
