import { describe, expect, it } from 'vitest';
import { Bench, feedersOf, feedOf, hasSource, readProject, Supply, takenBy, writeProject, type ChipState, type Feed, type Project, type Solved } from '../src/index.ts';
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

  it('is not the battery behind a relay that only switches it', () => {
    const wires = ['u:5V k:VCC', 'u:GND1 k:GND', 'u:D2 k:D', 'b:+ k:COM', 'k:NO m:M1', 'm:M2 b:-'];
    expect(fed(build({ u: 'arduino/uno-r3', k: 'dfrobot/dfr0473', b: 'generic/battery-9v', m: 'dfrobot/fit0016-gearmotor' }, wires))).toBe('computer');
    // With the board behind its contact it is.
    expect(fed(build({ u: 'arduino/uno-r3', k: 'dfrobot/dfr0473', b: 'generic/battery-9v' }, ['b:+ k:COM', 'k:NO u:VIN', 'b:- u:GND1']))).toBe('none');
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

describe('what a board takes for itself', () => {
  const own = (id: string, does?: ChipState) => {
    const { project, items } = build({ u: id }, []);
    const { amps, known } = takenBy(items.get(id)!, 'u', new Bench(project, items, new Map(), undefined, {}).look(), undefined, does);
    return [Math.round(amps * 1e7) / 1e4, known];
  };

  it('is what its chip needs for what it does', () => {
    expect(own('espressif/esp32-c3-devkitm-1')).toEqual([23, 'chip']);
    expect((['idle', 'light', 'deep', 'wifi', 'bluetooth'] as const).map((s) => own('espressif/esp32-c3-devkitm-1', s)[0])).toEqual([16, 0.13, 0.005, 84, 86]);
    expect(own('sparkfun/pro-mini-5v')).toEqual([9.2, 'chip']);
    expect(own('sparkfun/pro-mini-3v3', 'light')).toEqual([0.0042, 'chip']);
  });

  it('takes the next state when the maker names no number, and adds the radio chip next to it', () => {
    expect(own('raspberry-pi/pico', 'deep')).toEqual(own('raspberry-pi/pico', 'light'));
    expect(own('raspberry-pi/pico-w', 'wifi')[0]).toBeCloseTo(62.45, 2);
    expect(own('arduino/uno-r4-wifi', 'wifi')[0]).toBeCloseTo(8.3 + 88, 2);
  });

  it('is the number of its maker when there is one, less what the chip saves', () => {
    expect(own('arduino/nano')).toEqual([19, 'board']);
    expect(own('arduino/nano', 'light')).toEqual([9.8066, 'board']);
    expect(own('raspberry-pi/4-model-b')).toEqual([600, 'board']);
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
