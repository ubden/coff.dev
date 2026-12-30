import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type AllHands, type Lesson } from '@coff/project';
import { fitRobot, Life, LOOK, placeFor } from '@coff/robot';
import { build, Rig } from '@coff/sketch';
import { expect } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const itemOf = (id: string): Item => read([`boards/${id}/board.json`, `parts/${id}/part.json`].find((f) => existsSync(resolve(root, f)))!) as Item;

/**
 * Drives the robot of a lesson with its own program. `look` sees every moment. When it gives a map back, that is what a
 * person does from then on: turns a knob, presses a button, holds a remote control.
 */
export function drive(id: string, seconds: number, look: (life: Life, bench: Bench, rig: Rig) => unknown = () => undefined): Life {
  const { project, code, language } = read(`content/lessons/${id}.json`) as Lesson;
  const items = new Map<string, Item>(project.items.map(({ item }) => [item, itemOf(item)]));
  const board = project.items.find((i) => items.get(i.item)!.kind === 'board')!;
  const life = new Life(fitRobot(project, items)!, placeFor(project.drive));
  let person: AllHands = new Map();
  const bench = new Bench(project, items, life.hands(person));
  const rig = new Rig(bench);
  const { program, problem } = build(code!.en, items.get(board.item)!, language);
  expect(problem).toBeUndefined();
  rig.load(board.uid, program);
  while (bench.time < seconds) {
    // A program that talks to a chip can go a little further than asked.
    const went = rig.run(LOOK);
    expect(went).toBeGreaterThan(0);
    if (life.follow(bench, went)) bench.setHands(life.hands(person));
    const does = look(life, bench, rig);
    if (does instanceof Map) bench.setHands(life.hands((person = does)));
  }
  expect([bench.short, rig.controllers[0]!.problem]).toEqual([undefined, undefined]);
  return life;
}
