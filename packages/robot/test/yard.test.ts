import type { Item } from '@coff/catalog';
import type { Area, Drive, Find, Free, GroundKind, Items, Placed, Project, Ramp, Things, Wall } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fitRobot, Grounds, Life, placeFor, Rover, SOILS, thingsOf, type Fit, type Motors, type Place } from '../src/index.ts';

const items = new Map<string, Item>();
const load = (path: string): string => {
  const item = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
  items.set(item.id, item);
  return item.id;
};
const MOTOR = load('parts/dfrobot/fit0016-gearmotor/part.json');
const part = (id: string): string => load(`parts/${id}/part.json`);

const put = (uid: string, item: string, x: number): Placed => ({ uid, item, at: [x, 0], rot: 0 });
const NONE: Things = { walls: [], stripes: [], lamps: [] };
const circuit = (extra: string[] = [], things: Partial<Things> = {}, drive: Partial<Drive> = {}): Project => ({ format: 1, name: 't', items: [put('l', MOTOR, 0), put('r', MOTOR, 200), ...extra.map((id, i) => put(`s${i}`, id, 300 + 50 * i))], wires: [], drive: { place: 'room', things: { ...NONE, ...things }, ...drive } });
const fitOf = (p: Project): Fit => fitRobot(p, items as Items)!;
const turning = (left: number, right = left): Motors => ({ perMinute: (uid) => (uid === 'l' ? left : right), degrees: () => 90 });
const square = (kind: GroundKind, x1: number, y1: number, x2: number, y2: number): Area => ({ kind, points: [[x1, y1], [x2, y1], [x2, y2], [x1, y2]] });
const rover = (things: Partial<Things> = {}, start: Drive['start'] = [300, 750, 0]): Rover => {
  const p = circuit([], things, { start: start! });
  return new Rover(fitOf(p), placeFor(p.drive));
};
const go = (robot: Rover, seconds: number, motors: Motors): Rover => {
  for (let i = 0; i < Math.round(seconds / 5e-3); i++) robot.run(5e-3, motors);
  return robot;
};
/** Turns a minute for 300 mm a second. */
const QUICK = (300 / (65 * Math.PI)) * 60;

describe('other grounds on the floor', () => {
  it('knows what lies where, the last one on top', () => {
    const grounds = new Grounds([square('sand', 0, 0, 100, 100), square('ice', 50, 0, 200, 100)]);
    expect([grounds.kind(10, 50), grounds.kind(75, 50), grounds.kind(150, 50), grounds.kind(75, 101)]).toEqual(['sand', 'ice', 'ice', undefined]);
  });

  it('a robot gets going slowly on ice and stops late', () => {
    const [floor, ice] = [rover(), rover({ areas: [square('ice', 0, 0, 2000, 1500)] })];
    for (const r of [floor, ice]) go(r, 0.1, turning(QUICK));
    expect(floor.pace).toBeCloseTo(300, 0);
    // A tenth of its weight pushes it: 981 mm/s².
    expect(ice.pace).toBeGreaterThan(80);
    expect(ice.pace).toBeLessThan(105);
    expect(ice.slips).toBe(true);
    for (const r of [floor, ice]) go(r, 1, turning(QUICK));
    expect(ice.pace).toBeCloseTo(300, 0);
    const [a, b] = [floor.pose.x, ice.pose.x];
    for (const r of [floor, ice]) go(r, 1, turning(0));
    expect(floor.pose.x - a).toBeLessThan(2);
    // v² / 2a = 46 mm.
    expect(ice.pose.x - b).toBeGreaterThan(40);
    expect(ice.pose.x - b).toBeLessThan(50);
  });

  it('slides out of a curve on ice', () => {
    const ways = [undefined, [square('ice', 0, 0, 2000, 1500)]].map((areas) => {
      const r = go(rover(areas && { areas }), 1, turning(QUICK));
      go(r, 0.4, turning(-QUICK, QUICK));
      return r;
    });
    // On the floor it turns on the spot. On ice it goes on ahead while it turns.
    expect(ways[1]!.pose.x - ways[0]!.pose.x).toBeGreaterThan(-20);
    const before = ways.map((r) => r.pose.x);
    for (const r of ways) go(r, 0.2, turning(-QUICK, QUICK));
    expect(Math.abs(ways[0]!.pose.x - before[0]!)).toBeLessThan(1);
    expect(ways[1]!.spin).toBeLessThan(ways[0]!.spin + 0.01);
  });

  it('sand makes the motors work harder, and more on the side that is in it', () => {
    const load = (areas: Area[]) => {
      const r = go(rover({ areas }), 0.5, turning(60));
      return [r.loads.get('l')!, r.loads.get('r')!] as const;
    };
    const floor = go(rover(), 0.5, turning(60)).loads.get('l')!;
    const all = load([square('sand', 0, 0, 2000, 1500)]);
    expect(all[0]).toBe(all[1]);
    expect(all[0] / floor).toBeGreaterThan(SOILS.sand.rolls / 0.05 - 1);
    const left = load([square('sand', 0, 760, 2000, 1500)]);
    expect(left[0]).toBeGreaterThan(left[1] * 2);
  });

  it('changes next to nothing where there is none', () => {
    const [plain, beside] = [rover(), rover({ areas: [square('ice', 0, 0, 2000, 300)] })].map((r) => go(r, 2, turning(QUICK, QUICK * 0.9)));
    // Only the start takes the moment that wheels of rubber need.
    expect(Math.abs(beside!.pose.x - plain!.pose.x)).toBeLessThan(8);
    expect(beside!.loads).toEqual(plain!.loads);
  });

  it('a ball rolls far on the floor and is stopped by sand', () => {
    const ball: Free = { kind: 'ball', at: [500, 750], size: 40, tall: 40, grams: 50, look: 'red' };
    const way = (areas?: Area[]) => {
      const r = rover({ free: [ball], ...(areas && { areas }) }, [200, 200, 0]);
      r.heap!.kick(0, 400, 0);
      go(r, 3, turning(0));
      return r.heap!.things[0]!.x - 500;
    };
    expect(way()).toBeGreaterThan(300);
    expect(way([square('sand', 0, 0, 2000, 1500)])).toBeLessThan(40);
  });

  it('a sensor for lines sees other grounds, and a line that lies on them', () => {
    const r = rover({ areas: [square('grass', 0, 0, 500, 500)], stripes: [{ width: 20, points: [[0, 200], [1000, 200]] }] });
    expect([r.white(100, 400), r.white(700, 400), r.white(100, 200)]).toEqual([SOILS.grass.white, 90, 5]);
  });
});

describe('ramps', () => {
  const ramp: Ramp = { at: [1000, 750], size: [900, 300], tall: 60 };

  it('go up, along and down', () => {
    const r = rover({ ramps: [ramp] });
    expect([500, 549, 707.5, 1000, 1292.5, 1451].map((x) => Math.round(r.ground(x, 750)))).toEqual([0, 0, 30, 60, 30, 0]);
    expect(r.ground(1000, 950)).toBe(0);
  });

  it('a robot drives over one', () => {
    const r = rover({ ramps: [ramp] });
    go(r, 1.4, turning(QUICK));
    expect(r.z).toBeGreaterThan(15);
    expect(r.up[0]).toBeGreaterThan(0.1);
    go(r, 4, turning(QUICK));
    expect(r.pose.x).toBeGreaterThan(1500);
    expect(r.z).toBe(0);
  });

  it('has rails: nobody drives through it from the side', () => {
    const r = go(rover({ ramps: [ramp] }, [1000, 300, 90]), 4, turning(QUICK));
    expect(r.pose.y).toBeLessThan(750 - 150 - 100);
  });

  it('a steep one throws the robot back on ice', () => {
    const steep: Ramp = { at: [1000, 750], size: [900, 300], tall: 90 };
    const over = (areas?: Area[]) => go(rover({ ramps: [steep], ...(areas && { areas }) }), 8, turning(QUICK)).pose.x;
    expect(over()).toBeGreaterThan(1400);
    expect(over([square('ice', 0, 0, 2000, 1500)])).toBeLessThan(900);
  });
});

describe('what the parts of a robot feel', () => {
  const life = (id: string, things: Partial<Things>, start: Drive['start'] = [1000, 750, 0], more: string[] = []): Life => {
    const p = circuit([part(id), ...more.map(part)], things, { start: start! });
    return new Life(fitOf(p), placeFor(p.drive));
  };
  const wait = (l: Life, seconds: number): Life => {
    const bench = { turn: () => undefined, probe: () => 0 } as unknown as Parameters<Life['follow']>[0];
    for (let i = 0; i < seconds / 5e-3; i++) l.follow(bench, 5e-3);
    return l;
  };
  const sense = (l: Life, uid = 's0') => l.readings.get(uid)?.sense ?? {};
  const find = (kind: Find['kind'], x: number, y = 750): Partial<Things> => ({ finds: [{ kind, at: [x, y] }] });

  it('leaves everything to the person where the floor has nothing for it', () => {
    for (const id of ['aosong/dht22', 'generic/mq-2-module', 'generic/rfid-rc522', 'joy-it/ky-003', 'generic/water-level-sensor', 'adafruit/max4466-mic']) expect(life(id, {}).readings.has('s0')).toBe(false);
  });

  it('a heater warms it slowly, a wall keeps the warmth away', () => {
    const near = life('aosong/dht22', find('heater', 1500));
    expect(sense(near).celsius).toBe(22);
    wait(near, 2);
    const early = sense(near).celsius!;
    wait(near, 30);
    expect(early).toBeGreaterThan(24);
    expect(sense(near).celsius!).toBeGreaterThan(early + 5);
    // Warm air holds more water, so the same water is less of it.
    expect(sense(near).humidity!).toBeLessThan(40);
    const behind = wait(life('aosong/dht22', { ...find('heater', 1500), walls: [{ at: [1300, 750], size: [20, 400], tall: 120, look: 'wall' }] }), 30);
    expect(sense(behind).celsius).toBe(22);
  });

  it('a thermistor goes along with it', () => {
    const l = life('vishay/ntc-10k', find('heater', 1400));
    const cold = l.readings.get('s0')!.turned!;
    wait(l, 30);
    expect(l.readings.get('s0')!.turned!).toBeGreaterThan(cold);
  });

  it('gas is stronger nearer to the leak', () => {
    const ppm = [1150, 1500, 1900].map((x) => sense(wait(life('generic/mq-2-module', find('gas', x)), 15)).gas!);
    expect(ppm[0]).toBeGreaterThan(ppm[1]! * 1.5);
    expect(ppm[1]).toBeGreaterThan(ppm[2]!);
  });

  it('a microphone hears the loudspeaker, and less behind a wall', () => {
    const loud = (x: number, walls: Things['walls'] = []) => sense(life('adafruit/max4466-mic', { ...find('speaker', x), walls })).loudness!;
    expect(loud(1250)).toBeGreaterThan(loud(1900) + 10);
    expect(loud(1600, [{ at: [1300, 750], size: [20, 400], tall: 120, look: 'wall' }])).toBeLessThan(loud(1600) - 8);
  });

  it('a card reader finds a card below it and no other', () => {
    expect(sense(life('generic/rfid-rc522', find('card', 1107))).card).toBe(1);
    expect(sense(life('generic/rfid-rc522', find('card', 1200))).card).toBe(0);
  });

  it('a magnet closes a reed switch', () => {
    expect(life('generic/reed-switch', find('magnet', 1107)).readings.get('s0')!.closed).toEqual([0]);
    expect(life('generic/reed-switch', find('magnet', 1200)).readings.get('s0')!.closed).toEqual([]);
    expect(sense(life('joy-it/ky-003', find('magnet', 1107))).field).toBe(60);
  });

  it('feels water only in the puddle', () => {
    const areas = [square('water', 1050, 600, 1400, 900)];
    const id = 'generic/water-level-sensor';
    expect(sense(life(id, { areas })).water).toBe(6);
    expect(sense(life(id, { areas }, [300, 750, 0])).water).toBe(0);
  });

  it('a switch with a lever in front is pushed in by a wall, on the side that touches', () => {
    const two = ['omron/ss-5gl'];
    const away = life('omron/ss-5gl', {}, [1000, 750, 0], two);
    expect(away.readings.get('s0')!.closed).toEqual([]);
    const wall: Wall = { at: [1140, 750], size: [20, 600], tall: 120, look: 'wall' };
    const at = life('omron/ss-5gl', { walls: [wall] }, [1000, 750, 0], two);
    expect([...at.readings].filter(([, r]) => r.closed?.length).map(([uid]) => uid)).toEqual(['s0', 's1']);
    const corner = life('omron/ss-5gl', { walls: [{ ...wall, at: [1135, 800], size: [20, 60] }] }, [1000, 750, 0], two);
    expect(corner.readings.get('s0')!.closed).not.toEqual([]);
    expect(corner.readings.get('s1')!.closed).toEqual([]);
    // A finger of the person still works.
    expect(away.hands(new Map([['s0', { closed: [1] }]])).get('s0')!.closed).toEqual([1]);
  });

  it('an acceleration sensor feels the ramp', () => {
    const things: Partial<Things> = { ramps: [{ at: [1000, 750], size: [900, 300], tall: 60 }] };
    expect(sense(life('adafruit/adxl345-breakout', things, [300, 750, 0])).pitch).toBe(0);
    expect(Math.abs(sense(life('adafruit/adxl345-breakout', things, [710, 750, 0])).pitch!)).toBeGreaterThan(8);
  });

  it('a sensor for people is fooled by its own drive', () => {
    const p = circuit([part('adafruit/bs612-mini-pir')]);
    const l = new Life(fitOf(p), placeFor(p.drive));
    expect(l.readings.has('s0')).toBe(false);
    l.robot.run(0.05, turning(60));
    l.feel();
    expect(l.readings.get('s0')!.sense!.motion).toBe(1);
  });

  it('gives the same on every start', () => {
    const run = () => {
      const p = circuit([part('aosong/dht22'), part('adafruit/mics5524-gas-breakout')], { areas: [square('ice', 600, 0, 1400, 1500), square('sand', 1400, 0, 2000, 1500)], ramps: [{ at: [1000, 400], size: [700, 260], tall: 40 }], finds: [{ kind: 'gas', at: [1800, 300] }, { kind: 'heater', at: [200, 1300] }] });
      const robot = new Rover(fitOf(p), placeFor(p.drive));
      const told: string[] = [];
      for (let i = 0; i < 1200; i++) {
        robot.run(5e-3, turning(80 + (i % 300) / 10, 90 - (i % 200) / 10));
        if (i % 100 === 0) told.push(JSON.stringify([robot.pose, [...robot.loads]]));
      }
      return told;
    };
    expect(run()).toEqual(run());
  });
});

describe('a place with its things', () => {
  it('hands on what the person laid out', () => {
    const place = { ...placeFor({ place: 'room' }), areas: [square('ice', 0, 0, 10, 10)], ramps: [], finds: [] } as Place;
    expect(Object.keys(thingsOf(place))).toEqual(['walls', 'stripes', 'lamps', 'areas', 'ramps', 'finds']);
  });
});
