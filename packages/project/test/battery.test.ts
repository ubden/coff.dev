import { describe, expect, it } from 'vitest';
import { Batteries, Bench, cellAt, cellKind, chargeOf, lasts, giveUps, Supply, type AllHands, type CellKind } from '../src/index.ts';
import { build } from './desk.ts';

const kind = (id: string): CellKind => cellKind(`generic/${id}`)!;
/** Hours until the volts at this load fall to `end`. `pulls`: amperes at these volts. */
function hours(k: CellKind, pulls: (volts: number) => number, end: number): number {
  let [used, time, volts] = [0, 0, k.volts[0]! * k.cells];
  for (const step = 30; used < 1.05; time += step) {
    const { volts: e, ohms } = cellAt(k, used);
    for (let i = 0; i < 20; i++) volts = e - pulls(volts) * ohms;
    if (volts < end) break;
    used += (pulls(volts) * step) / chargeOf(k, pulls(volts));
  }
  return time / 3600;
}
const near = (value: number, target: number, share: number) => expect(Math.abs(value / target - 1), `${value} ~ ${target}`).toBeLessThan(share);

describe('batteries against their data sheets', () => {
  it('four AA cells (Varta 4006)', () => {
    const k = kind('battery-aa-4');
    // 50 mA down to 1.0 V for each cell: 52 h. 250 mA down to 0.9 V: 9.2 h. 3.9 ohms for each down to 0.9 V: 475 min.
    near(hours(k, () => 0.05, 4.0), 52, 0.03);
    near(hours(k, () => 0.25, 3.6), 9.2, 0.04);
    near(hours(k, (v) => v / (4 * 3.9), 3.6), 475 / 60, 0.06);
  });
  it('three AAA cells (Varta 4003) and flat cells of lithium (PKCELL)', () => {
    // 1142 mAh at 50 mA down to 0.9 V for each cell.
    near(hours(kind('battery-aaa-3'), () => 0.05, 2.7) * 50, 1142, 0.05);
    // The nominal capacity at a fifth of it in an hour, down to 3.0 V.
    near(hours(cellKind('adafruit/1578-lipo-500mah')!, () => 0.1, 3) * 100, 500, 0.06);
    near(hours(cellKind('adafruit/2011-lipo-2000mah')!, () => 0.4, 3) * 400, 2000, 0.06);
  });
  it('a 9 V block (Energizer 522)', () => {
    const k = kind('battery-9v');
    // The chart down to 4.8 V: about 600, 565 and 440 mAh at 10, 25 and 50 mA.
    near(hours(k, () => 0.01, 4.8) * 10, 600, 0.04);
    near(hours(k, () => 0.025, 4.8) * 25, 565, 0.04);
    near(hours(k, () => 0.05, 4.8) * 50, 440, 0.04);
    // The curve "Radio", 620 ohms: 8.1 V after 10 hours, 7.7 V after 20, 7.35 V after 30, 6.75 V after 40, 5 V after 49.5.
    near(hours(k, (v) => v / 620, 5), 49.5, 0.06);
    for (const [volts, h] of [[7.7, 20], [7.35, 30], [6.75, 40]] as const) near(hours(k, (v) => v / 620, volts), h, 0.13);
  });
  it('a lithium cell (Samsung 26F)', () => {
    const k = kind('battery-holder-18650');
    for (const [amps, share] of [[0.52, 1], [1.3, 0.95], [2.6, 0.9]] as const) near(hours(k, () => amps, 2.75) * amps, 2.6 * share, 0.05);
    // 3.7 V in the mean.
    near(k.volts.slice(0, -1).reduce((sum, v, i) => sum + (v + k.volts[i + 1]!) / 2, 0) / 10, 3.75, 0.02);
  });
  it('a coin cell (Ansmann CR2032)', () => {
    const k = kind('battery-cr2032');
    // Down to 2.0 V: at least 1200 hours at 15 kilo-ohms, 1250 on the curve; 155 hours at 2 kilo-ohms; 12.5 hours at 10 mA.
    near(hours(k, (v) => v / 15000, 2), 1250, 0.03);
    near(hours(k, (v) => v / 2000, 2), 155, 0.03);
    near(hours(k, () => 0.01, 2), 12.5, 0.1);
    for (const [volts, h] of [[2.9, 690], [2.8, 860], [2.6, 1080], [2.4, 1180]] as const) near(hours(k, (v) => v / 15000, volts), h, 0.06);
  });
  it('batteries of lead (Yuasa NP)', () => {
    const [big, small] = [cellKind('yuasa/np7-12')!, cellKind('yuasa/np4-6')!];
    // The chart: by parts of the capacity, the hours until the line in dashes, and the volts of a 12 V battery there.
    for (const [rate, h, volts] of [[0.05, 20, 10.6], [0.1, 9.5, 10.5], [0.2, 3.9, 10.25], [0.4, 1.77, 9.95], [0.6, 1, 9.6], [1, 0.533, 9.2], [2, 0.202, 8.15]] as const) {
      near(hours(big, () => 7 * rate, volts), h, 0.05);
      near(hours(small, () => 4 * rate, volts / 2), h, 0.05);
    }
    // At the rate of ten hours: 12.3 V after two hours, 12.06 V after four, 11.35 V after eight.
    for (const [volts, h] of [[12.06, 4], [11.35, 8]] as const) near(hours(big, () => 0.7, volts), h, 0.1);
  });
});

describe('how long a circuit runs', () => {
  const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
  it('counts what flows, also when it jumps', () => {
    const { project, items } = build({ b: 'generic/battery-aa-4', r: ohms(100), u: 'arduino/uno-r3' }, ['b:+ r:1', 'r:2 b:-']);
    const bench = new Bench(project, items);
    const batteries = new Batteries(project, items);
    bench.run(0);
    batteries.follow(bench, 0);
    for (let i = 0; i < 20; i++) (bench.run(0.5), batteries.follow(bench, 0.5));
    expect(batteries.amps('b')).toBeCloseTo(0.06, 3);
    // Nobody lets them get empty, so they stay new.
    expect(batteries.used('b')).toBe(0);
    expect(batteries.hands(new Map())).toEqual(new Map());
    // 2610 mAh at 50 mA, a little less at 60 mA: about 43 hours.
    near(lasts(kind('battery-aa-4'), 0, batteries.amps('b')).seconds / 3600, 42.8, 0.02);
  });
  it('averages over a program that sleeps', () => {
    const { project, items } = build({ b: 'generic/battery-aa-4', s: 'generic/toggle-switch', r: ohms(60) }, ['b:+ s:1', 's:2 r:1', 'r:2 b:-']);
    const bench = new Bench(project, items);
    const batteries = new Batteries(project, items);
    // On for one second out of ten, for a minute.
    for (let s = 0; s < 60; s++) {
      bench.setHands(new Map([['s', { closed: s % 10 ? [1] : [] }]]));
      bench.run(1);
      batteries.follow(bench, 1);
    }
    expect(batteries.amps('b')).toBeCloseTo(0.01, 2);
    near(batteries.amps('b'), 0.01, 0.12);
    expect(batteries.measured('b')).toBeGreaterThan(50);
    // After a change only the new counts, as soon as there is enough of it.
    batteries.changed(bench.time);
    bench.setHands(new Map([['s', { closed: [] }]]));
    for (let s = 0; s < 12; s++) (bench.run(1), batteries.follow(bench, 1));
    near(batteries.amps('b'), 0.1, 0.02);
  });
  it('lets a battery get empty faster, and the board gives up at its least voltage', () => {
    const { project, items } = build({ b: 'generic/battery-9v', u: 'arduino/uno-r3', r: ohms(220) }, ['b:+ u:VIN', 'b:- u:GND1', 'u:5V r:1', 'r:2 u:GND2']);
    const batteries = new Batteries(project, items);
    const supply = new Supply(project, items);
    let bench = new Bench(project, items, batteries.hands(new Map()), undefined, { fed: supply.fed });
    const follow = (seconds: number) => {
      bench.run(seconds);
      const look = bench.look();
      if (batteries.follow(bench, seconds)) bench.setHands(batteries.hands(new Map()));
      if (supply.look(look, (uid, amps) => bench.load(uid, amps))) bench = new Bench(project, items, batteries.hands(new Map()), bench, { fed: supply.fed });
    };
    for (let i = 0; i < 110; i++) follow(0.1);
    expect(supply.has('u')).toBe(true);
    const amps = batteries.amps('b');
    const solved = (bench.look(), bench.look());
    const [need] = giveUps(project, items, 'b', solved);
    // An Uno wants 7 V at VIN and gives up at 74 percent of it.
    expect(need).toMatchObject({ uid: 'u' });
    expect(need!.volts).toBeCloseTo(0.74 * 7, 1);
    const said = lasts(kind('battery-9v'), 0, amps, [need!]);
    expect(said.stops).toBe(need);
    // An hour in each second, until it goes off.
    batteries.faster = 3600;
    for (let i = 0; i < 400 && supply.has('u'); i++) follow(0.1);
    expect(supply.has('u')).toBe(false);
    near(batteries.age / said.seconds, 1, 0.08);
    expect(batteries.hands(new Map()).get('b')!.cell!.volts).toBeLessThan(6.5);
    // New cells, and it runs again.
    batteries.fresh();
    expect(batteries.used('b')).toBe(0);
    bench.setHands(batteries.hands(new Map()) as AllHands);
    bench.run(0.01);
    expect(supply.look(bench.look(), () => undefined)).toBe(true);
    expect(supply.has('u')).toBe(true);
  });
  it('knows what lies between the battery and the board', () => {
    const between = (part: string, wires: string[]) => {
      const { project, items } = build({ b: 'generic/battery-holder-18650', m: part, u: 'arduino/uno-r3' }, ['b:- u:GND1', 'u:5V m:VOUT', ...wires]);
      return giveUps(project, items, 'b')[0]?.volts;
    };
    // One that lifts to 5 V goes on far below 5 V: it gives up by its own least voltage.
    expect(between('pololu/u3v16f5', ['b:+ m:VIN', 'b:- m:GND'])).toBeLessThan(2.3);
    const { project, items } = build({ b: 'generic/battery-aa-4', d: 'generic/toggle-switch', u: 'arduino/uno-r3' }, ['b:+ d:1', 'd:2 u:5V', 'b:- u:GND1']);
    expect(giveUps(project, items, 'b')).toHaveLength(1);
  });
  it('ends by being empty when nothing gives up before', () => {
    expect(lasts(kind('battery-9v'), 0.5, 0.01)).toMatchObject({ seconds: expect.closeTo(0.5 * 60 * 3600, -3) });
    expect(lasts(kind('battery-9v'), 0, 0)).toEqual({ seconds: Infinity });
    expect(cellKind('generic/resistor')).toBeUndefined();
    expect(cellKind('constructor')).toBeUndefined();
  });
});
