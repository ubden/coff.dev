import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type Lesson } from '@coff/project';
import { Arm, degrees, fitRobot, Legs, Life, LOOK, placeFor } from '@coff/robot';
import { build, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';

const read = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8'));

/** Drives the robot of a lesson with its own program. `look` sees every moment. */
function drive(id: string, seconds: number, look: (life: Life) => void = () => undefined): Life {
  const { project, code } = read(`content/lessons/${id}.json`) as Lesson;
  const items = new Map<string, Item>(project.items.map(({ item }) => [item, read(item === 'arduino/uno-r3' ? `boards/${item}/board.json` : `parts/${item}/part.json`)]));
  const life = new Life(fitRobot(project, items)!, placeFor(project.drive));
  const bench = new Bench(project, items, life.hands(new Map()));
  const rig = new Rig(bench);
  const { program, problem } = build(code!.en, items.get('arduino/uno-r3')!);
  expect(problem).toBeUndefined();
  rig.load('uno', program);
  while (bench.time < seconds) {
    // A program that talks to a chip can go a little further than asked.
    const went = rig.run(LOOK);
    expect(went).toBeGreaterThan(0);
    if (life.follow(bench, went)) bench.setHands(life.hands(new Map()));
    look(life);
  }
  expect([bench.short, rig.controllers[0]!.problem]).toEqual([undefined, undefined]);
  return life;
}

describe('the robots of the lessons', () => {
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

  it('robot-walk walks and never falls', () => {
    let lies = 0;
    const { robot } = drive('robot-walk', 6, (life) => (life.robot as Legs).lies && life.robot.time > 1 && lies++);
    expect(lies).toBe(0);
    expect(robot.pose.x - robot.start.x).toBeGreaterThan(350);
    expect(Math.abs(robot.pose.y - robot.start.y)).toBeLessThan(80);
  });
});
