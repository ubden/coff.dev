import type { Bench, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const PULL: [string, { ohms: number }] = ['generic/resistor', { ohms: 4700 }];
const LINES = ['r1:2 u:5V', 'r2:2 u:5V', 'r1:1 c:SDA', 'r2:1 c:SCL', 'u:A4 c:SDA', 'u:A5 c:SCL'];

/** Pulls the wire that feeds the chip out, or puts it back. */
function power(t: Trial, on: boolean, full: Project = t.rig.bench.project): Project {
  const Table = t.rig.bench.constructor as typeof Bench;
  t.rig.move(new Table({ ...full, wires: on ? full.wires : full.wires.filter((w) => !['VCC', 'VDD'].includes(w.to[1])) }, t.rig.bench.items, new Map(), t.rig.bench));
  return full;
}
/** Seconds of the clock, once a second. */
const ticks = (kind: string): string => `#include "RTClib.h"
${kind} rtc;
void setup() {
  Serial.begin(9600); rtc.begin();
  ${kind === 'RTC_DS1307' ? 'if (!rtc.isrunning()) { Serial.print("new "); rtc.adjust(DateTime(2027, 1, 2, 10, 20, 30)); }' : 'if (rtc.lostPower()) { Serial.print("new "); rtc.adjust(DateTime(2027, 1, 2, 10, 20, 30)); rtc.start(); }'}
}
void loop() { Serial.print(rtc.now().second()); Serial.print(" "); delay(1000); }`;

describe('a clock chip without its module', () => {
  const ds = (crystal: string | undefined, cell: boolean) =>
    new Trial(
      { u: UNO, c: 'analog-devices/ds1307', r1: PULL, r2: PULL, ...(crystal && { q: crystal }), ...(cell && { b: 'generic/battery-cr2032' }) },
      ['u:5V c:VCC', 'u:GND1 c:GND', ...LINES, ...(crystal ? ['q:1 c:X1', 'q:2 c:X2'] : []), ...(cell ? ['b:+ c:VBAT', 'b:- c:GND'] : ['u:GND2 c:VBAT'])],
      ticks('RTC_DS1307'),
    );

  it('counts with the watch crystal and goes on with the coin cell', () => {
    const t = ds('generic/crystal-32768hz', true).run(3.5);
    expect(t.text).toBe('new 30 31 32 33');
    expect(t.notes).toEqual([]);
    const full = power(t, false);
    t.run(5);
    power(t, true, full);
    t.board.reset();
    t.run(0.5);
    expect(Number(t.text.trim().split(' ').at(-1))).toBeGreaterThanOrEqual(38);
  });

  it('stands still without a crystal or with the wrong one, and says so', () => {
    const none = ds(undefined, true).run(3.5);
    expect(none.text).toBe('new 30 30 30 30');
    expect(none.notes.join()).toMatch(/none between X1 and X2/);
    const wrong = ds('generic/crystal-16mhz', true).run(3.5);
    expect(wrong.text).toBe('new 30 30 30 30');
    expect(wrong.notes.join()).toMatch(/does not fit/);
  });

  it('forgets everything when the supply goes off and no coin cell is there', () => {
    const t = ds('generic/crystal-32768hz', false).run(2.5);
    expect(t.text).toBe('new 30 31 32');
    const full = power(t, false);
    t.run(5);
    power(t, true, full);
    t.board.reset();
    t.run(0.5);
    expect(t.text.endsWith('new 30')).toBe(true);
  });

  it('runs a PCF8563 with its crystal; the chip has no leg for a battery and forgets', () => {
    const wires = ['u:5V c:VDD', 'u:GND1 c:VSS', ...LINES];
    const t = new Trial({ u: UNO, c: 'nxp/pcf8563p', q: 'generic/crystal-32768hz', r1: PULL, r2: PULL }, [...wires, 'q:1 c:OSCI', 'q:2 c:OSCO'], ticks('RTC_PCF8563')).run(2.5);
    expect(t.text).toBe('new 30 31 32');
    const full = power(t, false);
    t.run(5);
    power(t, true, full);
    t.board.reset();
    t.run(0.5);
    expect(t.text.endsWith('new 30')).toBe(true);
    const still = new Trial({ u: UNO, c: 'nxp/pcf8563p', r1: PULL, r2: PULL }, wires, ticks('RTC_PCF8563')).run(2.5);
    expect(still.text).toBe('new 30 30 30');
    expect(still.notes.join()).toMatch(/none between OSCI and OSCO/);
  });
});
