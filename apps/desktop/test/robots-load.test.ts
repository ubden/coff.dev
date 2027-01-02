import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Bench, type AllHands, type Lesson, type Motion } from '@coff/project';
import { fitRobot, Life, LOOK, placeFor, type Rover } from '@coff/robot';
import { build, Rig } from '@coff/sketch';
import { afterEach, describe, expect, it } from 'vitest';
import { load } from '../../../packages/project/test/desk.ts';
import { openFrame } from '../src/worlds/cell.ts';
import { WorldLife } from '../src/worlds/world-life.ts';
import { pretended } from './worlds.ts';

// The two examples in which a robot has weight and batteries get empty, and in which a world is written by hand.

const lessonOf = (id: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../../content/lessons/${id}.json`), 'utf8')) as Lesson;

describe('robot-waiter', () => {
  const lesson = lessonOf('robot-waiter');
  const items = new Map(lesson.project.items.map(({ item }) => [item, load(item)]));
  /** Drives with this program and these settings, and gives back the robot and how fast it was in the last second. */
  function go(seconds: number, { code = lesson.code!.en, motion }: { code?: string; motion?: Motion } = {}) {
    const project = { ...lesson.project, drive: { ...lesson.project.drive!, motion: { ...lesson.project.drive!.motion, ...motion } } };
    const life = new Life(fitRobot(project, items)!, placeFor(project.drive));
    const bench = new Bench(project, items, life.hands(new Map()));
    const rig = new Rig(bench);
    const { program, problem } = build(code, items.get('arduino/uno-r3')!);
    expect(problem).toBeUndefined();
    rig.load('uno', program);
    let paces = 0;
    let count = 0;
    while (bench.time < seconds) {
      if (life.follow(bench, rig.run(LOOK))) bench.setHands(life.hands(new Map()));
      if (bench.time > seconds - 1) [paces, count] = [paces + life.robot.pace, count + 1];
    }
    return { robot: life.robot as Rover, pace: paces / count, said: rig.controllers[0]!.text, left: life.cells?.left.get('cells') };
  }
  const swapped = (from: string, to: string): string => {
    expect(lesson.code!.en.split(from)).toHaveLength(2);
    return lesson.code!.en.replace(from, to);
  };

  it('carries the tray there and back', () => {
    const { robot, said, left } = go(11);
    expect(robot.tilt.lies).toBe(false);
    const far = Math.max(...robot.trail.map(([x]) => x));
    expect(far - robot.place.start[0]).toBeGreaterThan(700);
    expect(far - robot.pose.x).toBeGreaterThan(600);
    expect(said).toMatch(/^Battery \(V\): 8\.\d+/);
    expect(left).toBeLessThan(90);
  });

  it('tips over when it suddenly goes back, but not with a low load', () => {
    const quick = swapped('constrain(target - speed, -0.03, 0.03)', 'constrain(target - speed, -2, 2)');
    expect(go(7, { code: quick }).robot.tilt.lies).toBe(true);
    expect(go(7, { code: quick, motion: { load: { grams: 800, high: 20 } } }).robot.tilt.lies).toBe(false);
  });

  it('is nearly as quick with tired batteries, because it measures them', () => {
    const fixed = swapped('WANTED / (battery() - LOST)', '0.7');
    const at = (left: number, code?: string) => go(2.4, { ...(code && { code }), motion: { cells: { left, faster: 1 } } }).pace;
    const [fresh, tired] = [at(100), at(25)];
    expect(fresh).toBeGreaterThan(330);
    expect(tired / fresh).toBeGreaterThan(0.9);
    // The same share of a tired battery is less.
    expect(at(25, fixed) / at(100, fixed)).toBeLessThan(0.85);
  });

  it('stops and says so before the batteries are empty', () => {
    const { robot, said } = go(4, { motion: { cells: { left: 4, faster: 1 } } });
    expect(said).toContain('too weak');
    expect(robot.pace).toBeCloseTo(0);
  });

  it('does the same after every start', () => {
    const noisy: Motion = { noise: 2, unlike: 6 };
    const [a, b] = [go(5, { motion: noisy }), go(5, { motion: noisy })];
    expect(b.robot.pose).toEqual(a.robot.pose);
    expect(b.left).toBe(a.left);
    expect(a.robot.pose).not.toEqual(go(5).robot.pose);
  });
});

describe('ball-on-the-wind', () => {
  afterEach(() => void (WorldLife.open = openFrame));
  const lesson = lessonOf('ball-on-the-wind');
  const items = new Map(lesson.project.items.map(({ item }) => [item, load(item)]));
  /** Lets the circuit run in its world. `knob`: how the person has turned it at this time. Gives the height of the ball in centimetres for each 20 ms. */
  function go(seconds: number, knob: (time: number) => number, click?: number) {
    WorldLife.open = pretended();
    const world = new WorldLife(lesson.project, items);
    const person = (time: number): AllHands => new Map([['knob', { turned: knob(time) }]]);
    const bench = new Bench(lesson.project, items, world.hands(person(0)));
    const rig = new Rig(bench);
    const { program, problem } = build(lesson.code!.en, items.get('arduino/uno-r3')!);
    expect(problem).toBeUndefined();
    rig.load('uno', program);
    const ball = () => [...world.toys.values()].find((t) => t.kind === 'ball')!;
    const heights: number[] = [];
    for (let n = 1; bench.time < seconds; n++) {
      rig.run(LOOK);
      const turned = person(bench.time);
      if (world.follow(bench) || turned.get('knob')!.turned !== person(bench.time - LOOK).get('knob')!.turned) bench.setHands(world.hands(turned));
      if (click && Math.abs(bench.time - click) < LOOK / 2) world.click(ball().id);
      if (n % 4 === 0) heights.push((ball().z - 40) / 10);
    }
    expect([world.trouble, bench.short, rig.controllers[0]!.problem]).toEqual([undefined, undefined, undefined]);
    return heights;
  }

  it('holds the ball where the knob says, and finds the place again', () => {
    const heights = go(16, (t) => (t < 6 ? 0.5 : 0.85), 11);
    const mean = (from: number, to: number) => heights.slice(from * 50, to * 50).reduce((a, b) => a + b, 0) / ((to - from) * 50);
    const spread = (from: number, to: number) => Math.max(...heights.slice(from * 50, to * 50)) - Math.min(...heights.slice(from * 50, to * 50));
    // The knob at a half is 22 cm, at 0.85 it is 34 cm.
    expect(Math.abs(mean(5, 6) - 22)).toBeLessThan(1.5);
    expect(Math.abs(mean(10, 11) - 34)).toBeLessThan(1.5);
    expect(spread(5, 6)).toBeLessThan(1);
    // A click lets it drop, and the program brings it back.
    expect(Math.min(...heights.slice(11 * 50, 13 * 50))).toBeLessThan(30);
    expect(Math.abs(mean(15, 16) - 34)).toBeLessThan(1.5);
  }, 60_000);

  it('does the same after every start', () => {
    expect(go(2, () => 0.3)).toEqual(go(2, () => 0.3));
  });
});
