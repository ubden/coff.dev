import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, readScene, type AllHands, type Lesson, type Project, type Scene } from '@coff/project';
import { LOOK, SceneLife } from '@coff/robot';
import { build, Rig, type Language } from '@coff/sketch';
import { expect } from 'vitest';
import { shinesOf } from '../src/shines.ts';

const root = resolve(import.meta.dirname, '../../..');
const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
export const itemOf = (id: string): Item => read([`boards/${id}/board.json`, `parts/${id}/part.json`].find((f) => existsSync(resolve(root, f)))!) as Item;
export const itemsOf = (project: Project): Map<string, Item> => new Map(project.items.map(({ item }) => [item, itemOf(item)]));

export interface Placelike {
  life: SceneLife;
  bench: Bench;
  rig: Rig;
  /** What a person does from now on with the parts themselves. */
  person(hands: AllHands): void;
  /** A hand moves the slider of a sensor. */
  push(uid: string, sense: Parameters<SceneLife['push']>[1], value: number): void;
}

/** Lets a circuit with its program run in an everyday place. `look` sees every moment. */
export function live(project: Project, code: string, seconds: number, look: (now: Placelike) => void = () => undefined, language?: Language): SceneLife {
  const items = itemsOf(project);
  const board = project.items.find((i) => items.get(i.item)!.kind === 'board')!;
  const life = new SceneLife(project, items);
  let person: AllHands = new Map();
  const bench = new Bench(project, items, life.hands(person));
  const rig = new Rig(bench);
  const shines = shinesOf(() => bench, () => rig);
  const { program, problem } = build(code, items.get(board.item)!, language);
  expect(problem).toBeUndefined();
  rig.load(board.uid, program);
  const now: Placelike = {
    life,
    bench,
    rig,
    person: (hands) => bench.setHands(life.hands((person = hands))),
    push: (uid, sense, value) => {
      life.push(uid, sense, value);
      life.feel();
      bench.setHands(life.hands(person));
    },
  };
  while (bench.time < seconds) {
    const went = rig.run(LOOK);
    expect(went).toBeGreaterThan(0);
    if (life.follow(bench, went, shines)) bench.setHands(life.hands(person));
    look(now);
  }
  expect([bench.short, rig.controllers[0]!.problem]).toEqual([undefined, undefined]);
  return life;
}

/** The same with a lesson that has a scene. */
export function liveLesson(id: string, seconds: number, look?: (now: Placelike) => void): SceneLife {
  const { project, code, language } = read(`content/lessons/${id}.json`) as Lesson;
  expect(readScene(project.scene)).toEqual(project.scene);
  return live(project, code!.en, seconds, look, language);
}

/** A project of some parts and wires, in a place. */
export const desk = (scene: Scene, parts: Record<string, string>, wires: string): Project => ({
  format: 1,
  name: '',
  items: Object.entries(parts).map(([uid, item], i) => ({ uid, item, at: [i * 100, 0], rot: 0 })),
  wires: wires
    .trim()
    .split(/\s*,\s*|\n\s*/)
    .map((w, i) => {
      const [from, to] = w.split(' ').map((e) => e.split('.') as [string, string]);
      return { id: `w${i}`, from: from!, to: to!, color: 'red' };
    }),
  scene,
});
