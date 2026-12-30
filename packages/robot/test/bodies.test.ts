import type { Item } from '@coff/catalog';
import type { Placed, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { Arm, anglesFor, degrees, fitRobot, Legs, PLACES, placeFor, placeOf, placeSuiting, Rover, SCRUB, type Fit, type Joint, type Motors, type Place } from '../src/index.ts';

const STEP = 0.005;
const only = (id: string, role: Joint['role'], leg?: number): Joint => ({ uid: id, role, flipped: false, ...(leg !== undefined && { leg }) });
const hold = (at: Record<string, number>): Motors => ({ perMinute: () => 0, degrees: (uid) => at[uid] ?? 90 });

const servo = { id: 'x/servo', kind: 'part', size: [30, 60], pins: [], works: { as: 'servo' } } as unknown as Item;
const motor = { id: 'x/motor', kind: 'part', size: [30, 60], pins: [], works: { as: 'motor', spins: [[6, 200]] } } as unknown as Item;
const all = new Map([[servo.id, servo], [motor.id, motor]]);
const desk = (items: Placed[], drive?: Project['drive']): Project => ({ format: 1, name: '', items, wires: [], ...(drive && { drive }) });
const at = (uid: string, x: number, y: number, item = servo): Placed => ({ uid, item: item.id, at: [x, y], rot: 0 });

describe('which robot a circuit is', () => {
  it('reads four servos as an arm, from left to right', () => {
    const fit = fitRobot(desk([at('d', 120, 4), at('b', 40, 0), at('a', 0, 10), at('c', 80, 6)]), all)!;
    expect(fit.body).toBe('arm');
    expect(fit.joints.map((j) => `${j.uid} ${j.role}`)).toEqual(['a base', 'b shoulder', 'c elbow', 'd claw']);
    expect(placeSuiting(fit)).toBe('table');
  });
  it('reads twelve servos as four legs, row by row', () => {
    const fit = fitRobot(desk(Array.from({ length: 12 }, (_, i) => at(`s${i}`, (i % 6) * 40, Math.floor(i / 6) * 80))), all)!;
    expect(fit.body).toBe('legs');
    expect(fit.joints.filter((j) => j.leg === 2).map((j) => `${j.uid} ${j.role}`)).toEqual(['s6 hip', 's7 thigh', 's8 knee']);
  });
  it('takes wheels or tracks when two motors are there, however many servos', () => {
    const items = [at('l', 0, 0, motor), at('r', 200, 0, motor), ...['a', 'b', 'c', 'd'].map((u, i) => at(u, i * 40, 100))];
    expect(fitRobot(desk(items), all)!.body).toBe('wheels');
    expect(fitRobot(desk(items, { place: 'room', build: 'tracks' }), all)!.body).toBe('tracks');
  });
});

describe('arm', () => {
  const fit: Fit = { body: 'arm', wheels: [], eyes: [], joints: [only('base', 'base'), only('shoulder', 'shoulder'), only('elbow', 'elbow'), only('claw', 'claw')] };
  const go = (arm: Arm, to: Record<string, number>, seconds = 1) => {
    // As quick as a small servo turns.
    const from = { ...arm.angles } as Record<string, number>;
    for (let t = STEP; t <= seconds; t += STEP) {
      const now = Object.fromEntries(Object.entries(from).map(([k, v]) => [k, v + Math.sign((to[k] ?? v) - v) * Math.min(Math.abs((to[k] ?? v) - v), 300 * t)]));
      arm.run(STEP, hold(now));
    }
  };
  const above = (place: { ahead: number; left: number }, z: number, claw: number) => ({ ...anglesFor(place.ahead, place.left, z)!, claw });
  const cube = { ahead: 160, left: 0 };
  const goal = { ahead: 0, left: 160 };

  it('brings its fingers where the sum of its angles says', () => {
    const arm = new Arm(fit, placeOf('table'));
    go(arm, above({ ahead: 150, left: 80 }, 60, 80));
    expect(arm.tip[0] - arm.pose.x).toBeCloseTo(150, 1);
    expect(arm.tip[1] - arm.pose.y).toBeCloseTo(80, 1);
    expect(arm.reach.z).toBeCloseTo(60, 1);
    expect(anglesFor(400, 0, 15)).toBeUndefined();
  });
  it('carries the cube to the square', () => {
    const arm = new Arm(fit, placeOf('table'));
    for (const [place, z, claw] of [[cube, 75, 80], [cube, 15, 80], [cube, 15, 55], [cube, 75, 55]] as const) go(arm, above(place, z, claw));
    expect(arm.holds).toBe(arm.cubes[0]);
    expect(arm.cubes[0]!.z).toBeCloseTo(60, 0);
    for (const [place, z, claw] of [[goal, 75, 55], [goal, 16, 55], [goal, 16, 80], [goal, 75, 80]] as const) go(arm, above(place, z, claw));
    expect(arm.holds).toBeUndefined();
    expect(arm.done).toBe(1);
    expect([arm.cubes[0]!.x, arm.cubes[0]!.y].map(Math.round)).toEqual([330, 440]);
    arm.reset();
    expect(arm.done).toBe(0);
  });
  it('lets a cube fall that it opens for in the air, and puts one on another', () => {
    const place: Place = { ...placeOf('table'), cubes: [{ at: [490, 280], size: 30, look: 'red' }, { at: [330, 440], size: 30, look: 'blue' }] };
    const arm = new Arm(fit, place);
    for (const [where, z, claw] of [[cube, 75, 80], [cube, 15, 80], [cube, 15, 55], [cube, 75, 55], [goal, 75, 55], [goal, 48, 55], [goal, 48, 80], [goal, 90, 80]] as const) go(arm, above(where, z, claw));
    const [red, blue] = arm.cubes;
    expect(red!.z).toBe(30);
    expect(blue!.z).toBe(0);
  });
  it('stops on the table', () => {
    const arm = new Arm(fit, placeOf('table'));
    go(arm, { base: 90, shoulder: 150, elbow: 0, claw: 20 }, 2);
    expect(arm.stands).toBe(true);
    expect(arm.reach.z).toBeGreaterThan(4);
  });
  it('pushes a cube away that its fingers meet from the side', () => {
    const arm = new Arm(fit, placeOf('table'));
    go(arm, { ...anglesFor(150, 75, 12)!, claw: 20 });
    go(arm, { ...anglesFor(150, -40, 12)!, claw: 20 });
    expect(arm.cubes[0]!.y).toBeLessThan(270);
    expect(arm.holds).toBeUndefined();
  });
});

describe('legs', () => {
  const joints = (legs: number, roles: readonly Joint['role'][]) => Array.from({ length: legs }, (_, leg) => roles.map((role) => only(`${role}${leg}`, role, leg))).flat();
  const fit: Fit = { body: 'legs', wheels: [], eyes: [], joints: joints(4, ['hip', 'thigh', 'knee']) };
  const PERIOD = 1.6;
  const AIR = 0.15;
  /** One leg after the other: front left, back left, front right, back right. */
  const gait = (t: number) => {
    const now: Record<string, number> = {};
    [0, 0.5, 0.25, 0.75].forEach((when, leg) => {
      const p = (((t / PERIOD + when) % 1) + 1) % 1;
      now[`hip${leg}`] = 90 + (p < AIR ? -30 + (60 * p) / AIR : 30 - (60 * (p - AIR)) / (1 - AIR));
      now[`thigh${leg}`] = 110 + (p < AIR ? 30 * Math.sin((Math.PI * p) / AIR) : 0);
      now[`knee${leg}`] = 105;
    });
    return now;
  };
  const stance = Object.fromEntries(fit.joints.map(({ uid, role }) => [uid, role === 'thigh' ? 110 : role === 'knee' ? 105 : 90]));

  it('stands on four feet with its centre of gravity in the middle', () => {
    const legs = new Legs(fit, placeOf('walk'));
    legs.run(1, hold(stance));
    expect(legs.feet).toEqual([4, 4]);
    expect(legs.lies).toBe(false);
    expect(legs.balance).toBeGreaterThan(80);
    expect(legs.up[2]).toBeCloseTo(1, 6);
  });
  it('walks straight ahead without falling, and back when the same steps run backwards', () => {
    for (const way of [1, -1]) {
      const legs = new Legs(fit, { ...placeOf('walk'), start: [700, 400, 0] });
      let least = Infinity;
      for (let t = 0; t < 6; t += STEP) {
        legs.run(STEP, hold(gait(t * way)));
        if (t > PERIOD) least = Math.min(least, legs.balance);
      }
      expect(least).toBeGreaterThan(3);
      expect(way * (legs.pose.x - legs.start.x)).toBeGreaterThan(350);
      expect(Math.abs(legs.pose.y - legs.start.y)).toBeLessThan(40);
      expect(Math.abs(degrees(legs.pose.a))).toBeLessThan(8);
    }
  });
  it('stays where it is when it only bends its knees', () => {
    const legs = new Legs(fit, placeOf('walk'));
    for (let t = 0; t < 2; t += STEP) legs.run(STEP, hold({ ...stance, ...Object.fromEntries([0, 1, 2, 3].map((n) => [`thigh${n}`, 110 + 15 * Math.sin(t * 5)])) }));
    expect(Math.hypot(legs.pose.x - legs.start.x, legs.pose.y - legs.start.y)).toBeLessThan(1);
    expect(legs.up[2]).toBeGreaterThan(0.999);
  });
  it('tips over when both front legs leave the floor', () => {
    const legs = new Legs(fit, placeOf('walk'));
    legs.run(0.5, hold(stance));
    for (let t = 0; t < 1; t += STEP) legs.run(STEP, hold({ ...stance, thigh0: 160, thigh1: 160 }));
    expect(legs.up[0]).toBeLessThan(-0.1);
    expect(legs.lies).toBe(true);
  });
  it('also stands on six legs and on legs with two servos', () => {
    for (const [count, roles] of [[6, ['hip', 'thigh', 'knee']], [4, ['hip', 'thigh']]] as const) {
      const legs = new Legs({ ...fit, joints: joints(count, roles) }, placeOf('walk'));
      legs.run(0.5, hold({}));
      expect(legs.feet).toEqual([count, count]);
    }
  });
});

describe('tracks, hills and cubes', () => {
  const fit = (body: 'wheels' | 'tracks'): Fit => ({ body, joints: [], eyes: [], wheels: [{ uid: 'l', side: 'left', x: 0, flipped: false }, { uid: 'r', side: 'right', x: 0, flipped: false }] });
  const spin = (left: number, right: number): Motors => ({ degrees: () => 90, perMinute: (uid) => (uid === 'l' ? left : right) });
  const drive = (rover: Rover, left: number, right: number, seconds: number) => {
    for (let t = 0; t < seconds; t += STEP) rover.run(STEP, spin(left, right));
  };

  it('turns more slowly on tracks', () => {
    const [wheels, tracks] = (['wheels', 'tracks'] as const).map((body) => new Rover(fit(body), { ...placeOf('room'), start: [1000, 750, 0] }));
    for (const rover of [wheels!, tracks!]) drive(rover, -20, 20, 1);
    expect(wheels!.pose.a / tracks!.pose.a).toBeCloseTo(SCRUB, 2);
  });
  it('goes up and down over a hill and leans with it', () => {
    const rover = new Rover(fit('tracks'), { ...placeOf('corridor'), start: [400, 700, 90] });
    let highest = 0;
    let steepest = 0;
    for (let t = 0; t < 3; t += STEP) {
      rover.run(STEP, spin(60, 60));
      highest = Math.max(highest, rover.z);
      steepest = Math.max(steepest, Math.abs(degrees(Math.asin(rover.up[0]))));
    }
    expect(highest).toBeGreaterThan(30);
    expect(steepest).toBeGreaterThan(8);
    expect(steepest).toBeLessThan(15);
    // At first it goes up, and up is then behind it.
    rover.put(400, 850, Math.PI / 2);
    expect(rover.up[0]).toBeGreaterThan(0.1);
  });
  it('pushes cubes in front of it, but not through a wall', () => {
    const rover = new Rover(fit('wheels'), { ...placeOf('room'), start: [400, 750, 0], cubes: [{ at: [700, 750], size: 30, look: 'red' }] });
    drive(rover, 100, 100, 1.5);
    expect(rover.cubes[0]!.x).toBeGreaterThan(780);
    drive(rover, 100, 100, 6);
    expect(rover.cubes[0]!.x).toBeLessThanOrEqual(1985.001);
    rover.reset();
    expect(rover.cubes[0]!.x).toBe(700);
  });
  it('keeps what the person moved', () => {
    const place = placeFor({ place: 'table', things: { walls: [], stripes: [], lamps: [], cubes: [{ at: [400, 100], size: 30, look: 'blue' }] } });
    expect(place.cubes).toEqual([{ at: [400, 100], size: 30, look: 'blue' }]);
    expect(place.goals).toBe(PLACES.find((p) => p.id === 'table')!.goals);
  });
});
