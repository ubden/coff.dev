import { describe, expect, it } from 'vitest';
import { checkProject, pluggedHoles, toDesk } from '../src/index.ts';
import { build, Desk, load, wire } from './desk.ts';

const UNO = 'arduino/uno-r3';
const CUT = 'sparkfun/breadboard-full-size';
type Parts = Parameters<typeof build>[0];
const findings = (parts: Parts, wires: string[]) => ((d) => checkProject(d.project, d.items))(build(parts, wires)).filter((f) => f.rule === 'no-supply' || f.rule === 'no-ground');

describe('a breadboard whose power lines are cut in the middle', () => {
  const sensor: Parts = { u: UNO, b: CUT, s: 'generic/hc-sr04' };
  const onTheLeft = ['u:5V b:L+1', 'u:GND1 b:L-1'];
  const onTheRight = ['b:L+40 s:VCC', 'b:L-40 s:GND', 'u:D7 s:Trig', 'u:D8 s:Echo'];

  it('carries nothing over the cut until two short wires join the halves', () => {
    const light = ['b:L+40 r:1', 'r:2 b:L-40'];
    const parts: Parts = { u: UNO, b: CUT, r: ['generic/resistor', { ohms: 1000 }] };
    expect(new Desk(wire(parts, [...onTheLeft, ...light])).set({}).amps('r', '1')).toBeCloseTo(0, 6);
    expect(new Desk(wire(parts, [...onTheLeft, ...light, 'b:L+25 b:L+26'])).set({}).amps('r', '1')).toBeCloseTo(0, 6);
    expect(new Desk(wire(parts, [...onTheLeft, ...light, 'b:L+25 b:L+26', 'b:L-25 b:L-26'])).set({}).amps('r', '1')).toBeCloseTo(0.005, 4);
  });

  it('names the two holes that have to be joined', () => {
    const found = findings(sensor, [...onTheLeft, ...onTheRight]);
    expect(found.map((f) => [f.rule, f.pins.slice(1)])).toEqual([['no-supply', [['b', 'L+26'], ['b', 'L+25']]], ['no-ground', [['b', 'L-26'], ['b', 'L-25']]]]);
    expect(found[0]!.text.en).toContain('cut in the middle: join the holes L+26 and L+25 with a short wire.');
    expect(found[0]!.text.tr).toContain('ortada kesiktir');
    expect(findings(sensor, [...onTheLeft, ...onTheRight, 'b:L+25 b:L+26', 'b:L-25 b:L-26'])).toEqual([]);
  });

  it('says nothing about a cut when the other half has no power either, or when the lines run through', () => {
    expect(findings(sensor, onTheRight).every((f) => !f.text.en.includes('cut'))).toBe(true);
    expect(findings({ ...sensor, b: 'generic/breadboard-830' }, [...onTheLeft, ...onTheRight])).toEqual([]);
  });
});

describe('a light on the half of a breadboard that has no power', () => {
  const parts: Parts = { u: UNO, b: CUT, l: 'generic/led-5mm', r: ['generic/resistor', { ohms: 220 }] };
  const light = ['u:5V b:L+1', 'u:GND1 b:L-1', 'b:L+40 r:1', 'r:2 l:A', 'l:K b:L-40'];
  const says = (wires: string[], more: Parts = {}) => ((d) => checkProject(d.project, d.items))(build({ ...parts, ...more }, wires)).filter((f) => ['empty-half', 'loose-end'].includes(f.rule));

  it('is told with the holes to join, and not as loose legs of the light', () => {
    const found = says(light);
    expect(found.map((f) => [f.rule, f.pins])).toEqual([['empty-half', [['b', 'L+26'], ['b', 'L+25']]], ['empty-half', [['b', 'L-26'], ['b', 'L-25']]]]);
    expect(found[0]!.text.en).toContain('no power gets to the holes L+26 to L+50');
    expect(found[1]!.text.tr).toContain("L-26 ile L-50 arasındaki delikler GND'ye gitmiyor");
    expect(says([...light, 'b:L+25 b:L+26', 'b:L-25 b:L-26'])).toEqual([]);
  });

  it('is nothing to talk about when a switch, a pin or a supply of its own feeds that half', () => {
    const minus = 'b:L-25 b:L-26';
    expect(says([...light, minus, 'b:L+2 s:1', 's:2 b:L+45'], { s: 'generic/toggle-switch' })).toEqual([]);
    expect(says([...light, minus, 'u:D7 b:L+45'])).toEqual([]);
    expect(says([...light, minus, 'p:+ b:L+45', 'p:- b:L-45'], { p: 'generic/battery-9v' })).toEqual([]);
  });
});

describe('a breadboard for soldering', () => {
  for (const id of ['adafruit/perma-proto-half', 'busboard/sb400'])
    it(`${id} takes the legs of a chip in its holes`, () => {
      const [board, chip] = [load(id), load('texas-instruments/sn74hc595n')];
      const e5 = board.pins.find((p) => p.id === 'e5')!.at;
      const stands = ([0, 90, 180, 270] as const).some((rot) => {
        const spot = { uid: 'c', item: chip.id, at: [0, 0] as [number, number], rot };
        // The first leg goes into e5.
        const [x, y] = toDesk(spot, chip, chip.pins[0]!.at);
        const legs = pluggedHoles({ ...spot, at: [e5[0] - x, e5[1] - y] }, chip, { uid: 'b', item: board.id, at: [0, 0], rot: 0 }, board);
        return legs.length === 16 && legs.every(([, hole]) => 'ef'.includes(hole[0]!));
      });
      expect(stands).toBe(true);
    });
});
