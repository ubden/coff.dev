import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type Lesson } from '@coff/project';
import { Arm, Balancer, Belt, Biped, degrees, fitRobot, Hand, Legs, Life, LOOK, placeFor, type Rover, type Sign, Turret } from '@coff/robot';
import { build, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';

const read = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8'));

const file = (id: string, name: string) => resolve(import.meta.dirname, '../../..', name === 'board' ? 'boards' : 'parts', id, `${name}.json`);

/** Drives the robot of a lesson with its own program. `look` sees every moment. */
function drive(id: string, seconds: number, look: (life: Life, bench: Bench, rig: Rig) => void = () => undefined): Life {
  const { project, code } = read(`content/lessons/${id}.json`) as Lesson;
  const items = new Map<string, Item>(project.items.map(({ item }) => [item, JSON.parse(readFileSync(file(item, existsSync(file(item, 'board')) ? 'board' : 'part'), 'utf8')) as Item]));
  const board = project.items.find((i) => items.get(i.item)!.kind === 'board')!;
  const life = new Life(fitRobot(project, items)!, placeFor(project.drive));
  const bench = new Bench(project, items, life.hands(new Map()));
  const rig = new Rig(bench);
  const { program, problem } = build(code!.en, items.get(board.item)!);
  expect(problem).toBeUndefined();
  rig.load(board.uid, program);
  while (bench.time < seconds) {
    // A program that talks to a chip can go a little further than asked.
    const went = rig.run(LOOK);
    expect(went).toBeGreaterThan(0);
    if (life.follow(bench, went)) bench.setHands(life.hands(new Map()));
    look(life, bench, rig);
  }
  expect([bench.short, rig.controllers[0]!.problem]).toEqual([undefined, undefined]);
  return life;
}

// A robot that drives for half a minute takes its time on a busy computer.
describe('the robots of the lessons', { timeout: 120_000 }, () => {
  it('robot-drive goes straight and turns a corner', () => {
    const { robot: rover } = drive('robot-drive', 2.1);
    expect(rover.pose.x - rover.start.x).toBeGreaterThan(400);
    expect(Math.abs(degrees(rover.pose.a) + 90)).toBeLessThan(5);
  });

  it('robot-line stays on its line', () => {
    let seen = 0;
    const { robot: rover } = drive('robot-line', 6, (life) => [...life.readings.values()].some((r) => r.sense!.white! < 40) && seen++);
    expect(rover.way).toBeGreaterThan(1500);
    expect(seen / (6 / LOOK)).toBeGreaterThan(0.7);
  });

  it('robot-avoid turns away from the box in front of it', () => {
    const { robot: rover } = drive('robot-avoid', 8);
    expect(rover.way).toBeGreaterThan(500);
    expect(rover.bumped).toBe(-Infinity);
  });

  it('robot-light finds the lamp and stops', () => {
    const { robot: rover } = drive('robot-light', 5);
    const [lamp] = rover.place.lamps;
    expect(Math.hypot(rover.pose.x - lamp!.at[0], rover.pose.y - lamp!.at[1])).toBeLessThan(700);
    expect(rover.pace).toBeCloseTo(0);
  });

  it('robot-arm puts the cube on the square', () => {
    let held = 0;
    const { robot } = drive('robot-arm', 6.5, (life) => (life.robot as Arm).holds && held++);
    expect(held).toBeGreaterThan(100);
    expect((robot as Arm).holds).toBeUndefined();
    expect(robot.done).toBe(1);
  });

  it('robot-tank stays between the walls, crosses the hill and comes back', () => {
    let far = 0;
    let highest = 0;
    const { robot } = drive('robot-tank', 12, ({ robot }) => ([far, highest] = [Math.max(far, robot.pose.y), Math.max(highest, robot.z)]));
    expect(robot.bumped).toBe(-Infinity);
    expect(far).toBeGreaterThan(1900);
    expect(highest).toBeGreaterThan(20);
    expect(robot.pose.y).toBeLessThan(1400);
  });

  it('robot-belt sends every colour into its own box', () => {
    const { robot } = drive('robot-belt', 17);
    const { tallies } = robot as Belt;
    expect(tallies.map((t) => Object.keys(t))).toEqual([['red'], ['blue'], ['green']]);
    expect(tallies.flatMap((t) => Object.values(t)).reduce((a, b) => a + b)).toBeGreaterThan(5);
  });

  it('robot-turret keeps its laser on the target that moves', () => {
    const { robot } = drive('robot-turret', 9);
    const { beam, aims } = robot as Turret;
    expect(beam?.meets).toBe(0);
    expect(aims[0]!.y).toBeLessThan(690);
  });

  it('robot-balls knocks all targets over', () => {
    const { robot } = drive('robot-balls', 10);
    const { downs, shots } = robot as Turret;
    expect([downs, shots]).toEqual([3, 3]);
  });

  it('robot-phone does what the phone says and stops when the phone is gone', () => {
    // When the phone does what, in seconds, and where the robot is then.
    const seen: number[][] = [];
    const orders: [number, string][] = [[2, '/ahead'], [3, '/left'], [3.5, '/ahead'], [4.5, '/back'], [5.5, 'gone']];
    let next = 0;
    const { robot } = drive('robot-phone', 7, (life, bench, { net }) => {
      if (bench.time > 0.5 && !net.phone.wish && next === 0) net.joins(net.phone, 'Coff-Robot', 'your-password', bench.time, 0.5);
      const [at, order] = orders[next] ?? [Infinity, ''];
      if (bench.time < at) return;
      next++;
      seen.push([life.robot.pose.x, life.robot.pose.y, degrees(life.robot.pose.a)]);
      if (order === 'gone') net.parts(net.phone);
      else net.ask(net.phone, { address: `http://192.168.4.1${order}` }, bench.time);
    });
    expect(next).toBe(orders.length);
    const [begin, ahead, turned] = seen as [number[], number[], number[]];
    expect(ahead[0]! - begin[0]!).toBeGreaterThan(200);
    expect(turned[2]! - ahead[2]!).toBeGreaterThan(40);
    expect((robot as Rover).pace).toBeCloseTo(0);
  });

  it('robot-walk walks and never falls', () => {
    let lies = 0;
    const { robot } = drive('robot-walk', 6, (life) => (life.robot as Legs).lies && life.robot.time > 1 && lies++);
    expect(lies).toBe(0);
    expect(robot.pose.x - robot.start.x).toBeGreaterThan(350);
    expect(Math.abs(robot.pose.y - robot.start.y)).toBeLessThan(80);
  });

  it('robot-maze finds the black circle in the far corner', () => {
    const { robot } = drive('robot-maze', 32);
    expect(Math.hypot(robot.pose.x - 1800, robot.pose.y - 1400)).toBeLessThan(180);
    expect((robot as Rover).pace).toBeCloseTo(0);
  });

  it('robot-balance stands, and stands again after a push', () => {
    let most = 0;
    const { robot } = drive('robot-balance', 7, (life, bench) => {
      const it = life.robot as Balancer;
      if (bench.time > 3 && bench.time - LOOK <= 3) it.nudge(1);
      if (bench.time > 3) most = Math.max(most, Math.abs(degrees(it.lean)));
    });
    expect([(robot as Balancer).held, (robot as Balancer).fallen]).toEqual([false, false]);
    expect(most).toBeGreaterThan(1.5);
    expect(Math.abs(robot.pose.x - robot.start.x)).toBeLessThan(300);
  });

  it('robot-biped walks ahead like a penguin', () => {
    let lies = 0;
    const { robot } = drive('robot-biped', 9, (life) => (life.robot as Biped).lies && life.robot.time > 1 && lies++);
    expect(lies).toBe(0);
    expect(robot.pose.x - robot.start.x).toBeGreaterThan(80);
  });

  it('robot-hexapod walks on three legs at a time', () => {
    let least = 6;
    const { robot } = drive('robot-hexapod', 6, (life) => life.robot.time > 2 && (least = Math.min(least, (life.robot as Legs).feet[0])));
    expect(least).toBeGreaterThanOrEqual(3);
    expect(robot.pose.x - robot.start.x).toBeGreaterThan(300);
  });

  it('robot-hand plays rock, paper, scissors', () => {
    const seen = new Set<Sign | undefined>();
    drive('robot-hand', 24, (life) => seen.add((life.robot as Hand).sign));
    expect(seen.size).toBeGreaterThan(2);
    expect(seen.has('rock')).toBe(true);
  });
});
