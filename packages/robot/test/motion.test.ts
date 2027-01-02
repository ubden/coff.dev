import type { Item } from '@coff/catalog';
import { Bench, type Drive, type Free, type Placed, type Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chance, wobble } from '../src/chance.ts';
import { Cells, degrees, fitRobot, Heap, Life, placeFor, radians, Rover, Tilt, weigh, type Motors } from '../src/index.ts';

const items = new Map<string, Item>();
const load = (path: string): string => {
  const item = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
  items.set(item.id, item);
  return item.id;
};
const MOTOR = load('parts/dfrobot/fit0016-gearmotor/part.json');
const SONAR = load('parts/generic/hc-sr04/part.json');
const LUNA = load('parts/benewake/tf-luna/part.json');
const CELLS = load('parts/generic/battery-aa-4/part.json');

type Wires = [[uid: string, pin: string], [uid: string, pin: string]][];
const put = (uid: string, item: string, x: number, y = 0): Placed => ({ uid, item, at: [x, y], rot: 0 });
const project = (placed: Placed[], wires: Wires = [], drive?: Drive): Project => ({ format: 1, name: 't', items: placed, wires: wires.map(([from, to], i) => ({ id: `w${i}`, from, to, color: 'red' })), ...(drive && { drive }) });
const car = (drive?: Drive, extra: Placed[] = []) => project([put('l', MOTOR, 0), put('r', MOTOR, 200), ...extra], [], drive);
const rover = (drive?: Drive, extra: Placed[] = []) => new Rover(fitRobot(car(drive, extra), items)!, placeFor(drive));
/** Motors that turn so many times a minute, and get slower under a load as the gear motors do. */
const wheels = (l: number, r: number, robot?: Rover): Motors => {
  const at = (uid: string) => (uid === 'l' ? l : r);
  return { degrees: () => 90, perMinute: (uid) => at(uid) * (1 - (robot?.loads.get(uid) ?? 0) / 100) };
};
const go = (robot: Rover, motors: Motors, seconds: number) => {
  for (let i = 0; i < Math.round(seconds / 5e-3); i++) robot.run(5e-3, motors);
};
const thing = (kind: Free['kind'], x: number, y: number, size: number, grams: number): Free => ({ kind, at: [x, y], size, tall: size, grams, look: 'red' });

describe('things that roll and slide', () => {
  const roll = (heap: Heap, seconds: number, steps = 5e-3) => {
    for (let i = 0; i < Math.round(seconds / steps); i++) heap.run(steps, [], [], [2000, 2000], false, undefined);
  };

  it('lets a ball roll much further than a box slides', () => {
    const heap = new Heap([thing('ball', 300, 500, 60, 50), thing('box', 300, 1000, 60, 50)]);
    heap.kick(0, 600, 0);
    heap.kick(1, 600, 0);
    roll(heap, 6);
    const [ball, box] = heap.things;
    // The way until it stops is the square of the speed over twice what slows it down.
    expect(ball!.x - 300).toBeCloseTo(600 ** 2 / (2 * 9810 * 0.02), -1.5);
    expect(box!.x - 300).toBeCloseTo(600 ** 2 / (2 * 9810 * 0.35), -0.4);
    expect(heap.moves).toBe(false);
  });

  it('passes the push on and loses none of it', () => {
    const heap = new Heap([thing('ball', 300, 500, 60, 50), thing('ball', 400, 500, 60, 50), thing('box', 1000, 500, 80, 200)]);
    heap.kick(0, 800, 0);
    roll(heap, 0.1);
    const [a, b] = heap.things;
    expect(a!.vx + b!.vx).toBeGreaterThan(770);
    expect(b!.vx).toBeGreaterThan(a!.vx * 2);
    roll(heap, 3);
    expect(heap.things[2]!.x).toBeGreaterThan(1000);
    // Nothing lies in anything else.
    expect(heap.things[2]!.x - heap.things[1]!.x).toBeGreaterThan(69);
  });

  it('turns a box that is pushed beside its middle', () => {
    const heap = new Heap([thing('ball', 300, 525, 40, 100), thing('box', 400, 500, 80, 100)]);
    heap.kick(0, 1000, 0);
    roll(heap, 2);
    expect(Math.abs(degrees(heap.things[1]!.a))).toBeGreaterThan(3);
    expect(heap.things[1]!.cos ** 2 + heap.things[1]!.sin ** 2).toBeCloseTo(1, 9);
  });

  it('ends at the same place to the last digit, at every start and with looks of any length', () => {
    const start = () => {
      const heap = new Heap([thing('ball', 300, 500, 60, 50), thing('can', 420, 515, 66, 120), thing('box', 560, 480, 80, 90), { ...thing('box', 690, 520, 50, 40), turned: 30 }]);
      heap.kick(0, 1700, 90);
      return heap;
    };
    const ends = [5e-3, 2.5e-3, 0.02].map((steps) => {
      const heap = start();
      roll(heap, 3, steps);
      return heap.things.map((t) => [t.x, t.y, t.cos]);
    });
    expect(ends[1]).toEqual(ends[0]);
    expect(ends[2]).toEqual(ends[0]);
    // These numbers are the same on every computer.
    expect(ends[0]!.map((t) => t.map((v) => v.toFixed(6)).join(' '))).toMatchInlineSnapshot(`
      [
        "323.418988 395.140010 0.667456",
        "497.590687 530.351893 0.999974",
        "564.432354 478.761120 0.992076",
        "690.000000 520.000000 0.866025",
      ]
    `);
  });

  it('rolls down a slope and off a table', () => {
    const heap = new Heap([thing('ball', 300, 500, 60, 50)]);
    for (let i = 0; i < 400; i++) heap.run(5e-3, [], [], [400, 1000], true, () => [-0.1, 0]);
    expect(heap.things[0]!.fell).toBeGreaterThan(0.5);
  });
});

describe('a robot that pushes', () => {
  const push = (grams: number) => {
    const robot = rover({ place: 'room', things: { walls: [], stripes: [], lamps: [], free: [thing('box', 600, 750, 100, grams)] } });
    go(robot, wheels(60, 60, robot), 2);
    return robot;
  };

  it('needs strength for it, and slips when the thing is too heavy', () => {
    const [light, heavy, stuck] = [push(50), push(900), push(3000)];
    expect(light!.heap!.things[0]!.x).toBeGreaterThan(780);
    // 900 g take 3.1 N, and 4.1 N is what the wheels can hold.
    expect(heavy!.pushes).toBeCloseTo(0.9 * 9.81 * 0.35, 0);
    expect(heavy!.loads.get('l')).toBeGreaterThan(light!.loads.get('l')! + 30);
    expect(heavy!.heap!.things[0]!.x).toBeGreaterThan(600);
    expect(heavy!.heap!.things[0]!.x).toBeLessThan(light!.heap!.things[0]!.x - 50);
    expect(stuck!.heap!.things[0]!.x).toBeLessThan(602);
    expect(stuck!.slips).toBe(true);
    expect(light!.slips).toBe(false);
  });

  it('feels cubes as well', () => {
    const cubes = [0, 1, 2, 3].map((i) => ({ at: [600 + i * 81, 750] as [number, number], size: 80, look: 'wood' as const }));
    const one = rover({ place: 'room', things: { walls: [], stripes: [], lamps: [], cubes: cubes.slice(0, 1) } });
    go(one, wheels(60, 60, one), 1.5);
    expect(one.pushes).toBeCloseTo((80 ** 3 * 6e-4 * 9.81 * 0.35) / 1000, 2);
    expect(one.cubes[0]!.x).toBeGreaterThan(640);
  });

  it('is kicked by nothing that stands still, and sees what rolls', () => {
    const drive: Drive = { place: 'room', things: { walls: [], stripes: [], lamps: [], free: [thing('ball', 800, 750, 100, 60)] } };
    const robot = rover(drive, [put('s', SONAR, 100)]);
    go(robot, wheels(0, 0), 1);
    expect([robot.pose.x, robot.heap!.things[0]!.x]).toEqual([400, 800]);
    // From its front at 515 to the side of the ball at 750.
    expect(robot.feel(() => 90).get('s')!.sense!.centimetres).toBeCloseTo(23.5, 0);
  });
});

describe('weight', () => {
  it('adds up the parts and a load', () => {
    const p = car({ place: 'room' }, [put('b', CELLS, 400)]);
    const weight = weigh(p, items, fitRobot(p, items)!);
    expect(weight.grams).toBe(600);
    expect(weight.high).toBeGreaterThan(35);
    expect(weight.high).toBeLessThan(60);
    const heavy = rover({ place: 'room', motion: { load: { grams: 600, high: 200 } } });
    expect(heavy.weight.grams).toBe(1200);
    expect(heavy.weight.high).toBeCloseTo((weight.high + 245) / 2, -1);
  });

  it('tips over in a quick curve only with a high load', () => {
    const curve = (drive: Drive) => {
      const robot = rover({ ...drive, start: [400, 400, 0] });
      go(robot, wheels(380, 560), 0.5);
      return robot;
    };
    const [flat, high] = [curve({ place: 'room' }), curve({ place: 'room', motion: { load: { grams: 900, high: 260 } } })];
    expect([flat.tilt.lies, flat.up]).toEqual([false, [0, 0, 1]]);
    expect(high.tilt.lies).toBe(true);
    // It goes over the outer wheel: the sky is to its left, and it goes no further.
    expect(high.up[1]).toBeGreaterThan(0.6);
    const at = { ...high.pose };
    go(high, wheels(380, 560), 0.3);
    expect(high.pose).toEqual(at);
    high.reset();
    expect([high.tilt.lies, high.up]).toEqual([false, [0, 0, 1]]);
  });

  it('falls over backwards on a ramp when the load sits high', () => {
    const climb = (grams: number) => {
      const robot = rover({ place: 'room', start: [300, 750, 0], things: { walls: [], stripes: [], lamps: [], hills: [{ at: [900, 750], radius: 400, tall: 130 }] }, motion: { load: { grams, high: 240, ahead: -40 } } });
      go(robot, wheels(50, 50), 2.5);
      return robot;
    };
    expect(climb(0).tilt.lies).toBe(false);
    expect(climb(0).pose.x).toBeGreaterThan(600);
    const fell = climb(900);
    expect(fell.tilt.lies).toBe(true);
    expect(fell.up[0]).toBeGreaterThan(0.7);
  });

  it('rocks back when it did not go over', () => {
    const tilt = new Tilt();
    const weight = { grams: 600, ahead: 0, left: 0, high: 100 };
    const corners: [number, number][] = [[60, 60], [-60, 60], [-60, -60], [60, -60]];
    for (let i = 0; i < 10; i++) tilt.step(5e-3, weight, corners, [0, 0.9]);
    expect(tilt.angle).toBeGreaterThan(0.01);
    for (let i = 0; i < 100; i++) tilt.step(5e-3, weight, corners, [0, 0]);
    expect([tilt.angle, tilt.lies]).toEqual([0, false]);
  });
});

describe('batteries that get empty', () => {
  const run = (cells: { left: number; faster: number } | undefined, seconds: number) => {
    const p = project([put('l', MOTOR, 0), put('r', MOTOR, 200), put('b', CELLS, 400)], [[['b', '+'], ['l', 'M1']], [['b', '-'], ['l', 'M2']], [['b', '+'], ['r', 'M1']], [['b', '-'], ['r', 'M2']]], { place: 'room', ...(cells && { motion: { cells } }) });
    const life = new Life(fitRobot(p, items)!, placeFor(p.drive));
    const bench = new Bench(p, items, life.hands(new Map()));
    let way = 0;
    while (bench.time < seconds - 1e-9) {
      bench.run(5e-3);
      if (life.follow(bench, 5e-3)) bench.setHands(life.hands(new Map()));
      way = Math.max(way, life.robot.pace);
    }
    return { life, bench, way };
  };

  it('make the motors slower the emptier they are', () => {
    const [ideal, full, old] = [run(undefined, 0.6), run({ left: 100, faster: 1 }, 0.6), run({ left: 10, faster: 1 }, 0.6)];
    expect(ideal.life.cells).toBeUndefined();
    expect(old.way).toBeLessThan(full.way * 0.85);
    expect(full.way).toBeGreaterThan(ideal.way * 0.9);
  });

  it('count what flows out of them', () => {
    const { life, bench } = run({ left: 100, faster: 1000 }, 1);
    const coulombs = bench.drawn('b', '+');
    expect(coulombs).toBeGreaterThan(0.1);
    // 2340 mAh come out at 250 mA, and less at the currents of two motors that start.
    const capacity = (100 * coulombs * 1000) / (3.6 * (100 - life.cells!.left.get('b')!));
    expect(capacity).toBeLessThan(2340);
    expect(capacity).toBeGreaterThan(1800);
    const next = new Cells(life.robot.fit.batteries!, { left: 100, faster: 1000 }, life.cells);
    expect(next.left.get('b')).toBe(life.cells!.left.get('b'));
    expect(new Cells(life.robot.fit.batteries!, { left: 50, faster: 1000 }, life.cells).left.get('b')).toBe(50);
  });

  it('do not get emptier because somebody changes the floor or a setting', () => {
    const { life, bench } = run({ left: 100, faster: 1000 }, 1);
    let now = life;
    // Somebody pulls a slider, and each step of it is a new floor.
    for (let i = 0; i < 5; i++) {
      now = new Life(life.robot.fit, placeFor({ place: 'room', motion: { cells: { left: 100, faster: 1000 }, load: { grams: i * 100, high: 50 } } }), now);
      bench.run(5e-3);
      now.follow(bench, 5e-3);
    }
    const [before, after] = [life.cells!.left.get('b')!, now.cells!.left.get('b')!];
    expect(before - after).toBeGreaterThan(0);
    expect(before - after).toBeLessThan((100 - before) / 10);
  });
});

describe('sensors with noise', () => {
  const said = (item: string, noise: number | undefined, seconds = 2) => {
    const p = car({ place: 'room', start: [400, 750, 180], ...(noise && { motion: { noise } }) }, [put('s', item, 100)]);
    const life = new Life(fitRobot(p, items)!, placeFor(p.drive));
    const all: number[] = [];
    const bench = new Bench(p, items);
    for (let i = 0; i < seconds / 5e-3; i++) {
      life.follow(bench, 5e-3);
      all.push(life.readings.get('s')!.sense!.centimetres!);
    }
    return all;
  };

  it('stay within what the data sheet promises, and are the same at every start', () => {
    const [exact, sonar] = [said(SONAR, undefined), said(SONAR, 1)];
    expect(new Set(exact).size).toBe(1);
    expect(Math.max(...sonar.map((v) => Math.abs(v - exact[0]!)))).toBeLessThanOrEqual(0.3);
    expect(Math.max(...sonar.map((v) => Math.abs(v - exact[0]!)))).toBeGreaterThan(0.15);
    // A new value with each of its measurements, not more often.
    expect(new Set(sonar).size).toBeLessThanOrEqual(34);
    expect(said(SONAR, 1)).toEqual(sonar);
    const mean = sonar.reduce((sum, v) => sum + v, 0) / sonar.length;
    expect(mean).toBeCloseTo(exact[0]!, 0);
  });

  it('a lidar sees a thin beam and is less exact close by', () => {
    const [exact, luna] = [said(LUNA, undefined)[0]!, said(LUNA, 1)];
    const most = Math.max(...luna.map((v) => Math.abs(v - exact)));
    expect(most).toBeGreaterThan(3);
    expect(most).toBeLessThanOrEqual(6);
  });

  it('chance is the same everywhere', () => {
    expect([chance(1, 0), chance(1, 1), chance(99, 7)].map((v) => v.toFixed(8))).toMatchInlineSnapshot(`
      [
        "0.62707394",
        "0.00273572",
        "0.10543650",
      ]
    `);
    const many = Array.from({ length: 4000 }, (_, i) => wobble(5, i));
    expect(many.reduce((s, v) => s + v, 0) / 4000).toBeCloseTo(0, 1);
    expect(Math.max(...many)).toBeLessThanOrEqual(2);
  });
});

describe('wheels that are not alike', () => {
  it('pull the robot to one side', () => {
    const drive = (unlike?: number) => {
      const robot = rover({ place: 'room', start: [300, 750, 0], ...(unlike && { motion: { unlike } }) });
      go(robot, wheels(60, 60, robot), 3);
      return robot;
    };
    expect(drive().pose.a).toBe(0);
    // The left one is slower, so it goes to the left.
    expect(drive(10).pose.a).toBeGreaterThan(radians(15));
  });
});
