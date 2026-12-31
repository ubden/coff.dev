import type { Item } from '@coff/catalog';
import type { Placed, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { AXLES, degrees, Drone, fitRobot, PEN, placeOf, placesFor, PLOTTER, Plotter, placeSuiting, Rover, STEERS, Turret, WHEEL, type Fit, type Motors, type Place, type Robot } from '../src/index.ts';

const STEP = 0.005;
const part = (id: string, works: unknown, senses: string[] = []) => ({ id, kind: 'part', size: [30, 30], pins: [], works, senses: senses.map((s) => ({ id: s })) }) as unknown as Item;
const motor = part('x/motor', { as: 'motor', spins: [[6, 200]] });
const stepper = part('x/stepper', { as: 'stepper' });
const quick = part('x/quick', { as: 'motor', spins: [[3.2, 45_000]] });
const servo = part('x/servo', { as: 'servo' });
const sonar = part('x/sonar', { as: 'ranger' }, ['centimetres']);
const gyro = part('x/gyro', { as: 'mpu6050' }, ['roll', 'pitch', 'spin']);
const line = part('x/line', { as: 'sensor' }, ['white']);
const colour = part('x/colour', { as: 'tcs34725' }, ['red', 'green', 'blue', 'lux']);
const flame = part('x/flame', { as: 'sensor' }, ['flame']);
const light = part('x/light', { as: 'photocell' }, ['lux']);
const cell = part('x/cell', { as: 'solar', pins: { plus: '+', minus: '-' } }, ['lux']);
const all = new Map([motor, stepper, quick, servo, sonar, gyro, line, colour, flame, light, cell].map((i) => [i.id, i]));
const at = (uid: string, item: Item, x: number, y = 0): Placed => ({ uid, item: item.id, at: [x, y], rot: 0 });
const fit = (build: string | undefined, ...items: Placed[]): Fit => fitRobot({ format: 1, name: '', items, wires: [], ...(build && { drive: { place: 'room', build } }) } as Project, all)!;
const four = (item: Item): Placed[] => [at('fl', item, 0, 0), at('bl', item, 0, 100), at('fr', item, 100, 0), at('br', item, 100, 100)];
const pair = [at('l', motor, 0), at('r', motor, 100)];
const run = (robot: Robot, seconds: number, speed: Record<string, number> = {}, angle: Record<string, number> = {}, every?: () => void) => {
  const motors: Motors = { perMinute: (uid) => speed[uid] ?? 0, degrees: (uid) => angle[uid] ?? 90 };
  for (let i = Math.round(seconds / STEP); i > 0; i--) {
    every?.();
    robot.run(STEP, motors);
  }
};
const sees = (robot: Robot, uid: string, bearing: (uid: string) => number = () => 90) => robot.feel(bearing).get(uid)!.sense!;
/** Millimetres that a wheel rolls in a second at so many turns a minute. */
const pace = (perMinute: number) => (perMinute / 60) * Math.PI * WHEEL.across;

describe('wheels that also go sideways', () => {
  const body = fit('mecanum', ...four(motor));
  const go = (speeds: [fl: number, fr: number, bl: number, br: number]) => {
    const robot = new Rover(body, placeOf('room'));
    const { x, y } = robot.pose;
    run(robot, 1, Object.fromEntries(body.wheels.map((w) => [w.uid, speeds[(w.x > 0 ? 0 : 2) + (w.side === 'left' ? 0 : 1)]!])));
    return [robot.pose.x - x, robot.pose.y - y, degrees(robot.pose.a)].map(Math.round);
  };

  it('goes ahead, to its left and in place', () => {
    const far = Math.round(pace(60));
    expect(go([60, 60, 60, 60])).toEqual([far, 0, 0]);
    expect(go([-60, 60, 60, -60])).toEqual([0, far, 0]);
    expect(go([60, -60, -60, 60])).toEqual([0, -far, 0]);
    const [x, y, turned] = go([-30, 30, -30, 30]);
    expect([x, y]).toEqual([0, 0]);
    expect(turned).toBeGreaterThan(20);
  });
});

describe('a car that is steered', () => {
  const body = fit('car', at('m', motor, 0), at('s', servo, 60));

  it('is one motor and one servo, when somebody says so', () => {
    expect([body.body, body.joints[0]!.role, body.builds]).toEqual(['car', 'steer', ['belt', 'car']]);
    expect(fit(undefined, at('m', motor, 0), at('s', servo, 60)).body).toBe('belt');
  });
  it('drives a circle around a point beside its back axle', () => {
    const robot = new Rover(body, { ...placeOf('room'), size: [4000, 4000], start: [2000, 2000, 0], open: true });
    const spots: number[][] = [];
    const radius = AXLES / Math.tan((25 * Math.PI) / 180);
    run(robot, (2 * Math.PI * radius) / pace(100), { m: 100 }, { s: 115 }, () => spots.push([robot.pose.x, robot.pose.y]));
    expect(robot.steered).toBe(25);
    expect(Math.abs((degrees(robot.pose.a) % 360) - 0) % 360).toBeLessThan(3);
    // The middle is half an axle distance ahead of the back axle.
    const wide = Math.max(...spots.map((s) => s[1]!)) - Math.min(...spots.map((s) => s[1]!));
    expect(wide / 2).toBeCloseTo(Math.hypot(radius, AXLES / 2), -1);
  });
  it('turns its wheels only so far', () => {
    const robot = new Rover(body, placeOf('room'));
    run(robot, 0.1, {}, { s: 10 });
    expect(robot.steered).toBe(-STEERS);
  });
});

describe('a machine that draws', () => {
  const body = fit('plotter', at('x', stepper, 0), at('y', stepper, 60), at('p', servo, 120));

  it('is made of two step motors and a servo', () => {
    expect([body.body, body.pen, body.wheels.map((w) => w.uid), placeSuiting(body)]).toEqual(['plotter', 'p', ['x', 'y'], 'paper']);
    expect(fit(undefined, at('x', stepper, 0), at('y', stepper, 60)).body).toBe('wheels');
    expect(fit('plotter', ...pair).body).toBe('wheels');
  });
  it('moves its pen by 40 mm for each turn and only draws while the pen is down', () => {
    const robot = new Plotter(body, placeOf('paper'));
    run(robot, 1, { x: 60, y: 30 }, { p: 60 });
    expect(robot.at.map(Math.round)).toEqual([PLOTTER.turn, PLOTTER.turn / 2]);
    expect([robot.ink, robot.trail.length]).toEqual([0, 0]);
    run(robot, 1, { x: 60 }, { p: PEN });
    expect(robot.ink).toBeCloseTo(40);
    const [from, to] = [robot.trail[0]!, robot.trail.at(-1)!];
    expect(to[0] - from[0]).toBeGreaterThan(39);
    expect(to[1] - from[1]).toBeCloseTo(0);
    // The pen is lifted, moved, and put down again: a second line.
    run(robot, 0.5, { y: 60 }, { p: 60 });
    run(robot, 0.5, { x: -60 }, { p: 120 });
    expect(robot.trail.filter((t) => t[2])).toHaveLength(2);
    robot.reset();
    expect([robot.ink, robot.at.map(Math.round)]).toEqual([0, [60, 40]]);
  });
  it('stops at the end of its rails', () => {
    const robot = new Plotter(body, placeOf('paper'));
    run(robot, 1, { x: -60 });
    expect([robot.at[0], robot.stuck]).toEqual([-PLOTTER.spare, true]);
  });
});

describe('a drone', () => {
  const body = fit(undefined, ...four(quick), at('g', gyro, 50, 50), at('u', sonar, 50, 160));
  /** What its motors reach with their propellers. */
  const TOP = 45_000 * 0.68;
  const WAYS: Record<string, number> = { fl: 1, fr: -1, bl: -1, br: 1 };
  const spin = (share: Record<string, number>) => Object.fromEntries(Object.entries(WAYS).map(([uid, way]) => [uid, way * TOP * share[uid]!]));
  const same = (share: number) => spin({ fl: share, fr: share, bl: share, br: share });
  /** Half of its lift carries it. */
  const HOVER = Math.sqrt(0.5);

  it('has four quick motors and a gyroscope', () => {
    expect([body.body, body.wheels.map((w) => `${w.uid} ${w.side} ${w.x}`), placeSuiting(body)]).toEqual(['drone', ['fl left 1', 'fr right 1', 'bl left -1', 'br right -1'], 'sky']);
    expect(body.eyes.find((e) => e.uid === 'u')!.down).toBe(true);
    expect(fit(undefined, ...four(quick))).toBeUndefined();
  });
  it('stays on the floor until its lift is more than its weight', () => {
    const robot = new Drone(body, placeOf('sky'));
    run(robot, 1, same(HOVER * 0.9));
    expect([robot.z, sees(robot, 'u').centimetres]).toEqual([0, 2]);
    run(robot, 0.7, same(HOVER * 1.1));
    expect(robot.z).toBeGreaterThan(100);
    expect(sees(robot, 'u').centimetres).toBeCloseTo((robot.z + 20) / 10, 1);
    expect(Math.round(robot.pose.x)).toBe(1200);
  });
  it('falls over without somebody who corrects it, and flies on after it was put back', () => {
    const robot = new Drone(body, placeOf('sky'));
    run(robot, 3, spin({ fl: 0.8, fr: 0.79, bl: 0.8, br: 0.8 }));
    expect(robot.crashed).toBe(true);
    robot.reset();
    expect([robot.crashed, robot.z, robot.highest]).toEqual([false, 0, 0]);
  });
  it('leans to the side with less lift and turns against the propellers that turn more quickly', () => {
    const tip = (share: Record<string, number>) => {
      const robot = new Drone(body, placeOf('sky'));
      run(robot, 0.12, same(0.8));
      run(robot, 0.1, spin(share));
      return [robot.pitch, robot.roll, robot.pose.a];
    };
    expect(tip({ fl: 0.75, fr: 0.75, bl: 0.8, br: 0.8 })[0]).toBeGreaterThan(0.02);
    expect(tip({ fl: 0.75, fr: 0.8, bl: 0.75, br: 0.8 })[1]).toBeGreaterThan(0.02);
    expect(tip({ fl: 0.75, fr: 0.8, bl: 0.8, br: 0.75 })[2]).toBeGreaterThan(0.005);
  });
  it('can be held in the air by a simple controller', () => {
    const robot = new Drone(body, placeOf('sky'));
    const speed: Record<string, number> = {};
    let [was, sum, high] = [{ pitch: 0, roll: 0, z: 0, a: 0 }, 0, 0];
    run(robot, 8, speed, {}, () => {
      const now = { pitch: robot.pitch, roll: robot.roll, z: robot.z, a: robot.pose.a };
      const d = (k: keyof typeof now) => (now[k] - was[k]) / STEP;
      const error = (300 - now.z) / 1000;
      sum = Math.max(-0.2, Math.min(0.2, sum + error * STEP * 0.2));
      const gas = HOVER + error * 0.5 + sum - (d('z') / 1000) * 0.35;
      const [p, r, y] = [now.pitch * 0.5 + d('pitch') * 0.06, now.roll * 0.5 + d('roll') * 0.06, d('a') * 0.1];
      Object.assign(speed, spin({ fl: gas + p + r - y, fr: gas + p - r + y, bl: gas - p + r + y, br: gas - p - r - y }));
      was = now;
      if (robot.time > 5) high = Math.max(high, Math.abs(now.z - 300));
    });
    expect(robot.crashed).toBe(false);
    expect(high).toBeLessThan(40);
  });
});

describe('things to do for a robot with wheels', () => {
  const small = (id: string, more: Partial<Place> = {}): Place => ({ ...placeOf(id), ...more });

  it('takes the dust with it', () => {
    const robot = new Rover(fit(undefined, ...pair), small('dusty', { walls: [] }));
    expect(robot.cover!.share).toBeLessThan(0.02);
    run(robot, 3, { l: 100, r: 100 });
    // A strip as wide as its brush.
    expect(robot.cover!.share).toBeCloseTo((pace(100) * 3 * 150 + 17_000) / (1600 * 1200), 1);
    expect(new Set(robot.cover!.cleared).size).toBe(robot.cover!.cleared.length);
    robot.reset();
    expect(robot.cover!.share).toBeLessThan(0.02);
  });
  it('falls from a table whose edge it did not see', () => {
    const body = fit(undefined, ...pair, at('a', line, 40), at('b', line, 60));
    const robot = new Rover(body, small('edge', { start: [1200, 450, 0] }));
    expect(sees(robot, 'a').white).toBe(90);
    run(robot, 0.5, { l: 100, r: 100 });
    expect([sees(robot, 'a').white, robot.falls]).toEqual([0, undefined]);
    run(robot, 2, { l: 100, r: 100 });
    expect(robot.falls).toBeDefined();
    expect(robot.z).toBeLessThan(-100);
    robot.put(500, 450);
    expect([robot.falls, robot.z]).toEqual([undefined, 0]);
  });
  it('pushes boxes out of the ring', () => {
    const robot = new Rover(fit(undefined, ...pair), placeOf('ring'));
    expect([robot.done, robot.tasks]).toEqual([0, 5]);
    run(robot, 4, { l: 60, r: 60 });
    expect(robot.done).toBe(1);
  });
  it('sees the boxes that it can push, as long as they are high enough', () => {
    const robot = new Rover(fit(undefined, ...pair, at('u', sonar, 40)), small('ring', { cubes: [{ at: [1180, 850], size: 70, look: 'red' }] }));
    const eye = robot.eye(robot.fit.eyes[0]!, () => 90);
    expect(sees(robot, 'u').centimetres!).toBeCloseTo((1145 - eye.x) / 10, 0);
    // The sensor sits 55 mm above the floor: a low box close by lies below what it notices, further away it does not.
    const low = (x: number) => new Rover(robot.fit, small('ring', { cubes: [{ at: [x, 850], size: 30, look: 'red' }] }));
    expect(sees(low(eye.x + 60), 'u').centimetres!).toBeGreaterThan(50);
    expect(sees(low(eye.x + 160), 'u').centimetres!).toBeCloseTo(14.5, 0);
  });
  it('keeps a box in front of its flat front, also one that it did not hit in the middle', () => {
    const push = (off: number, turned: number) => {
      const robot = new Rover(fit(undefined, ...pair), small('room', { cubes: [{ at: [700, 750 + off], size: 70, look: 'red', turned }] }));
      run(robot, 4, { l: 60, r: 60 });
      const [box] = robot.cubes;
      return { ahead: Math.round(box!.x - robot.pose.x), aside: box!.y - 750, turned: degrees(box!.a) };
    };
    expect(push(0, 0)).toEqual({ ahead: 127 + 35, aside: 0, turned: 0 });
    // One that stands askew comes to lie flat on the way.
    expect(push(40, 30)).toEqual({ ahead: 127 + 35, aside: 40, turned: expect.closeTo(0) });
    // The corner turns this one aside.
    const lost = push(76, 0);
    expect(lost.aside).toBeGreaterThan(95);
    expect(lost.ahead).toBeLessThan(120);
  });
  it('sees no black line where something coloured lies on it', () => {
    const body = fit(undefined, ...pair, at('a', line, 40));
    const black = { width: 20, points: [[0, 750], [2000, 750]] as [number, number][] };
    const sheet = { width: 90, points: [[900, 750], [1000, 750]] as [number, number][], look: 'green' as const };
    const white = (stripes: Place['stripes']) => [500, 950].map((x) => new Rover(body, small('room', { stripes })).white(x, 750));
    expect(white([black, sheet])).toEqual([5, 90]);
    expect(white([sheet, black])).toEqual([5, 5]);
  });
  it('counts only the grass inside of the border', () => {
    const garden = (more: Partial<Place> = {}) => new Rover(fit(undefined, ...pair), small('garden', { start: [85, 300, 90], walls: [], ...more }));
    const outside = garden();
    run(outside, 3, { l: 100, r: 100 });
    expect(outside.cover!.cleared.length).toBeGreaterThan(150);
    expect(outside.cover!.share).toBe(0);
    const inside = garden({ start: [500, 750, 0] });
    run(inside, 3, { l: 100, r: 100 });
    expect(inside.cover!.share).toBeCloseTo((pace(100) * 3 * 150 + 17_000) / (1700 * 1200), 2);
    // Without a border all of it counts.
    const open = garden({ stripes: [] });
    run(open, 3, { l: 100, r: 100 });
    expect(open.cover!.share).toBeGreaterThan(0.04);
  });
  it('blows a candle out when it is near and in front', () => {
    const body = fit(undefined, ...pair, at('f', flame, 40), at('fan', quick, 60));
    expect([body.fans, placeSuiting(body)]).toEqual([['fan'], 'fire']);
    const robot = new Rover(body, small('fire', { walls: [], start: [1000, 1100, 0] }));
    run(robot, 1, { fan: 9000 });
    expect(robot.dark.size).toBe(0);
    robot.put(1250, 1100);
    const before = sees(robot, 'f').flame!;
    run(robot, 1, { fan: 800 });
    expect(robot.dark.size).toBe(0);
    run(robot, 1, { fan: 9000 });
    expect([...robot.dark]).toEqual([0]);
    expect(sees(robot, 'f').flame!).toBeLessThan(before / 5);
    robot.reset();
    expect(robot.dark.size).toBe(0);
  });
  it('draws on the floor with its pen', () => {
    const body = fit(undefined, ...pair, at('p', servo, 40));
    expect(body.pen).toBe('p');
    const robot = new Rover(body, placeOf('room'));
    run(robot, 1, { l: 60, r: 60 }, { p: 40 });
    expect(robot.trail).toHaveLength(0);
    run(robot, 1, { l: 60, r: 60 }, { p: 120 });
    expect(robot.trail.length).toBeGreaterThan(10);
  });
  it('sees the color of the field below it', () => {
    const body = fit(undefined, ...pair, at('c', colour, 40));
    expect(placeSuiting(body)).toBe('stops');
    const place = placeOf('stops');
    const robot = new Rover(body, place);
    const seen = (x: number, y: number) => {
      robot.put(x - 100, y, 0);
      const { red = 0, green = 0, blue = 0 } = sees(robot, 'c') as Record<string, number>;
      return red > 2 * Math.max(green, blue) ? 'red' : green > 1.2 * Math.max(red, blue) ? 'green' : blue > 1.2 * Math.max(red, green) ? 'blue' : 'none';
    };
    const ahead = robot.fit.eyes[0]!.at[0] - 100;
    expect(([[1790, 750 + 25], [1000 + 25, 1230], [210, 750 + 25], [1000, 750]] as const).map(([x, y]) => seen(x - ahead, y))).toEqual(['red', 'green', 'blue', 'none']);
  });
  it('measures the way to a board that goes away and comes back', () => {
    const robot = new Rover(fit(undefined, ...pair, at('u', sonar, 40)), placeOf('chase'));
    const near = sees(robot, 'u').centimetres!;
    run(robot, 12);
    expect(sees(robot, 'u').centimetres!).toBeGreaterThan(near + 100);
    robot.putTarget(0, [600, 750]);
    run(robot, 3);
    expect(sees(robot, 'u').centimetres!).toBeLessThan(near);
  });
});

describe('a head that turns', () => {
  it('is a radar with one servo', () => {
    const body = fit(undefined, at('pan', servo, 0), at('u', sonar, 60));
    expect([body.body, body.joints.map((j) => j.role), placeSuiting(body)]).toEqual(['turret', ['pan'], 'around']);
    const robot = new Turret(body, placeOf('around'));
    const far = (pan: number) => {
      run(robot, 0.1, {}, { pan });
      return Math.round(sees(robot, 'u', () => pan).centimetres!);
    };
    expect(far(90)).toBeLessThan(60);
    expect(far(90 + 66)).toBeLessThan(40);
    expect(far(20)).toBeGreaterThan(100);
  });
  it('follows the sun with four light sensors', () => {
    const lights = [at('a', light, 0, 0), at('b', light, 40, 0), at('c', light, 0, 60), at('d', light, 40, 60)];
    const body = fit(undefined, at('pan', servo, 100), at('tilt', servo, 160), ...lights, at('panel', cell, 240));
    expect([body.body, body.cell, placeSuiting(body), body.eyes.map((e) => `${e.uid} ${e.turned} ${e.raised}`)]).toEqual(['turret', 'panel', 'sun', ['a 30 30', 'b -30 30', 'c 30 -30', 'd -30 -30']]);
    const robot = new Turret(body, placeOf('sun'));
    const angle = { pan: 90, tilt: 90 };
    let least = 1;
    run(robot, 40, {}, angle, () => {
      const lux = (uid: string) => sees(robot, uid, (u) => angle[u as 'pan']).lux!;
      const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(lux) as [number, number, number, number];
      const all = a + b + c + d;
      angle.pan += ((a + c - b - d) / all) * 2;
      angle.tilt += ((a + b - c - d) / all) * 2;
      if (robot.time > 4) least = Math.min(least, robot.facing());
    });
    expect(least).toBeGreaterThan(0.9);
    expect(sees(robot, 'panel').lux!).toBeGreaterThan(30_000);
  });
});

it('has places of its own for each new body', () => {
  expect(placesFor('plotter').map((p) => p.id)).toEqual(['paper']);
  expect(placesFor('drone').map((p) => p.id)).toEqual(['sky']);
  expect(placesFor('mecanum').map((p) => p.id)).toContain('garden');
});
