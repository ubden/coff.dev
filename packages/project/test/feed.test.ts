import { describe, expect, it } from 'vitest';
import { Bench, feedersOf, feedOf, hasSource, readProject, Supply, writeProject, type Feed, type Project, type Solved } from '../src/index.ts';
import { build } from './desk.ts';

const LED = ['u:D9 r:1', 'r:2 d:A', 'd:K u:GND1'];
const PARTS = { u: 'arduino/uno-r3', r: 'generic/resistor', d: 'generic/led-5mm' };

/** Lets the circuit settle the way the app does. */
function settle({ project, items }: ReturnType<typeof build>, hands = new Map()): { supply: Supply; solved: Solved; bench: Bench } {
  const supply = new Supply(project, items);
  let bench = new Bench(project, items, hands, undefined, { fed: supply.fed });
  const look = (): Solved => (bench.run(0.001), bench.look(), bench.look());
  for (let i = 0; i < 5 && supply.look(look(), (uid, amps) => bench.load(uid, amps)); i++) bench = new Bench(project, items, hands, bench, { fed: supply.fed });
  for (let i = 0; i < 5; i++) supply.look(look(), (uid, amps) => bench.load(uid, amps));
  return { supply, solved: look(), bench };
}
const withFeed = (circuit: ReturnType<typeof build>, feed: Feed): ReturnType<typeof build> => ({ ...circuit, project: { ...circuit.project, items: circuit.project.items.map((i) => (i.uid === 'u' ? { ...i, feed } : i)) } });
const fed = ({ project, items }: { project: Project; items: Parameters<typeof feedOf>[1] }, uid = 'u'): Feed => feedOf(project, items, project.items.find((i) => i.uid === uid)!);

describe('where a board has its power from', () => {
  it('is the cable of a computer as long as nothing else leads to it', () => {
    expect(fed(build(PARTS, LED))).toBe('computer');
    for (const pi of ['4-model-b', '3-model-b', 'zero']) expect(fed(build({ u: `raspberry-pi/${pi}` }, []))).toBe('charger');
  });

  it('is the battery that is wired to its input, also over a switch', () => {
    const straight = build({ ...PARTS, b: 'generic/battery-9v' }, [...LED, 'b:+ u:VIN', 'b:- u:GND2']);
    expect(fed(straight)).toBe('none');
    expect(feedersOf(straight.project, straight.items, 'u')).toEqual([{ uid: 'b', pin: 'VIN' }]);
    expect(fed(build({ ...PARTS, b: 'generic/battery-9v', s: 'generic/slide-switch' }, [...LED, 'b:+ s:1', 's:2 u:VIN', 'b:- u:GND2']))).toBe('none');
  });

  it('is not a part that the board feeds itself', () => {
    // The plus of a battery on a motor driver says nothing about the board.
    expect(fed(build({ u: 'arduino/uno-r3', b: 'generic/battery-9v', m: 'dfrobot/fit0016-gearmotor' }, ['b:+ m:M1', 'b:- u:GND1', 'm:M2 u:GND2']))).toBe('computer');
  });

  it('can be chosen, and the choice is kept in the file', () => {
    const unplugged = withFeed(build(PARTS, LED), 'none');
    expect(fed(unplugged)).toBe('none');
    expect(readProject(writeProject(unplugged.project)).items[0]!.feed).toBe('none');
    expect(() => readProject(writeProject({ ...unplugged.project, items: [{ ...unplugged.project.items[0]!, feed: 'sun' as Feed }] }))).toThrow('structure');
  });

  it('tells whether there is any at all', () => {
    const { project, items } = build(PARTS, LED);
    expect(hasSource(project, items)).toBe(true);
    expect(hasSource(withFeed({ project, items }, 'none').project, items)).toBe(false);
    expect(hasSource({ ...project, items: project.items.slice(1) }, items)).toBe(false);
  });
});

describe('a board without a cable', () => {
  const high = new Map([['u', { pins: { D9: 'high' as const } }]]);

  it('is off when nothing arrives', () => {
    const { supply, solved } = settle(withFeed(build({ ...PARTS }, [...LED]), 'none'), high);
    expect(supply.has('u')).toBe(false);
    expect(solved.light('d', 'A') ?? 0).toBeCloseTo(0, 6);
  });

  it('runs on 9 volts at VIN, and the battery pays for everything', () => {
    const { supply, solved } = settle(build({ ...PARTS, b: 'generic/battery-9v' }, [...LED, 'b:+ u:VIN', 'b:- u:GND2']), high);
    expect(supply.fed.get('u')).toMatchObject({ pin: 'VIN' });
    expect(solved.volts('u', 'D9')).toBeGreaterThan(4.5);
    const light = solved.light('d', 'A')!;
    expect(light).toBeGreaterThan(0.005);
    expect(-solved.amps('b', '+')).toBeCloseTo((0.045 + light), 1);
  });

  it('stays off with a single lithium cell at VIN', () => {
    expect(settle(build({ ...PARTS, b: 'generic/battery-holder-18650' }, [...LED, 'b:+ u:VIN', 'b:- u:GND2']), high).supply.has('u')).toBe(false);
  });

  it('takes only 5 volts at its 5V pin', () => {
    const { supply, solved } = settle(build({ ...PARTS, w: 'arduino/uno-r3' }, [...LED, 'w:5V u:VIN', 'w:GND1 u:GND2']), high);
    // 5 V are less than an Uno wants at VIN.
    expect(supply.has('w')).toBe(true);
    expect(supply.has('u')).toBe(false);
    expect(solved.volts('u', 'VIN')).toBeCloseTo(5, 1);
  });
});
