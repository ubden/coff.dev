import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type Lesson } from '@coff/project';
import { degrees, fitRobot, Life, LOOK, placeFor } from '@coff/robot';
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
  for (let i = 0; i < seconds / LOOK; i++) {
    rig.run(LOOK);
    if (life.follow(bench, LOOK)) bench.setHands(life.hands(new Map()));
    look(life);
  }
  expect([bench.short, rig.controllers[0]!.problem]).toEqual([undefined, undefined]);
  expect(bench.time).toBeCloseTo(seconds, 2);
  return life;
}

describe('the robots of the lessons', () => {
  it('robot-drive goes straight and turns a corner', () => {
    const { rover } = drive('robot-drive', 2.1);
    expect(rover.pose.x - rover.start.x).toBeGreaterThan(400);
    expect(Math.abs(degrees(rover.pose.a) + 90)).toBeLessThan(5);
  });

  it('robot-line stays on its line', () => {
    let seen = 0;
    const { rover } = drive('robot-line', 6, (life) => [...life.readings.values()].some((r) => r.sense!.white! < 40) && seen++);
    expect(rover.way).toBeGreaterThan(1500);
    expect(seen / (6 / LOOK)).toBeGreaterThan(0.7);
  });

  it('robot-avoid turns away from the box in front of it', () => {
    const { rover } = drive('robot-avoid', 8);
    expect(rover.way).toBeGreaterThan(500);
    expect(rover.bumped).toBe(-Infinity);
  });

  it('robot-light finds the lamp and stops', () => {
    const { rover } = drive('robot-light', 5);
    const [lamp] = rover.place.lamps;
    expect(Math.hypot(rover.pose.x - lamp!.at[0], rover.pose.y - lamp!.at[1])).toBeLessThan(700);
    expect(rover.pace).toBeCloseTo(0);
  });
});
