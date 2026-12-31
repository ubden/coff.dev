import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type Lesson, type Project } from '@coff/project';
import { build, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { planSwap } from '../src/swap.ts';

const root = resolve(import.meta.dirname, '../../..');
const items = new Map<string, Item>();
const load = (id: string): Item => {
  if (!items.has(id)) items.set(id, JSON.parse(readFileSync([`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => resolve(root, f)).find(existsSync)!, 'utf8')) as Item);
  return items.get(id)!;
};
const RESISTOR = load('generic/resistor');
const ESP32 = load('espressif/esp32-devkitc-v4');
const lessons = readdirSync(resolve(root, 'content/lessons')).flatMap((file) => {
  const lesson = JSON.parse(readFileSync(resolve(root, 'content/lessons', file), 'utf8')) as Lesson;
  for (const { item } of lesson.project.items) load(item);
  const board = lesson.project.items.find((i) => load(i.item).kind === 'board');
  if (!board || !lesson.code) return [];
  const project: Project = { ...lesson.project, items: lesson.project.items.map((i) => (i === board ? { ...i, code: lesson.code!.en, ...(lesson.language && { language: lesson.language }) } : i)) };
  return [{ id: lesson.id, uid: board.uid, project, board: board.item }];
});

/** What a person is told for these lessons, and rightly so: pins that are worked out from other numbers or stand in a list, a blue LED at 3.3 V, a display that pulls a line up to 5 V, a joystick that gives 5 V. */
const TOLD: Record<string, { left?: number[]; fresh?: string[] }> = {
  'binary-counter': { left: [5, 11], fresh: ['led-dim'] },
  'breathing-light': { fresh: ['led-dim'] },
  'lcd-uptime': { fresh: ['bus-volts'] },
  'alarm-clock': { fresh: ['too-many-volts', 'bus-volts'] },
  'bike-speedometer': { fresh: ['bus-volts'] },
  'calm-night-light': { fresh: ['led-dim'] },
  'colour-menu': { fresh: ['bus-volts', 'led-dim'] },
  'foggy-window': { fresh: ['led-dim'] },
  'joystick-drawing': { fresh: ['too-many-volts', 'too-many-volts', 'too-many-volts'] },
  'pocket-calculator': { fresh: ['bus-volts'] },
  'remote-dimmer': { fresh: ['led-dim'] },
  'resistor-tester': { fresh: ['bus-volts'] },
  'two-tempos': { fresh: ['led-dim'] },
  'board-that-never-loses': { fresh: ['bus-volts'] },
  'machine-of-luck': { fresh: ['bus-volts'] },
  'times-table-trainer': { fresh: ['bus-volts'] },
  'water-tank-bar': { fresh: ['bus-volts'] },
  'drum-machine': { fresh: ['too-many-volts'] },
  'emergency-stop': { fresh: ['too-many-volts'] },
  'secret-knock': { fresh: ['too-many-volts'] },
  'floor-finder': { fresh: ['bus-volts', 'bus-volts'] },
  'wind-vane': { fresh: ['bus-volts', 'bus-volts'] },
  'hungry-lamp': { fresh: ['bus-volts', 'bus-volts', 'supply-low'] },
  'little-runner': { fresh: ['too-many-volts', 'too-many-volts', 'too-many-volts', 'too-many-volts'] },
  'score-board': { fresh: ['too-many-volts'] },
  'simon-says': { fresh: ['led-dim'] },
};

describe('the lessons on an ESP32', () => {
  for (const { id, uid, project } of lessons.filter((l) => l.board !== ESP32.id))
    it(`${id} keeps its circuit and its program`, () => {
      const plan = planSwap(project, items, uid, ESP32, 'en', RESISTOR);
      expect([plan.problem, plan.silent, plan.left.map((l) => l.line)]).toEqual([undefined, undefined, TOLD[id]?.left ?? []]);
      // Only the batteries that feed the board do not suit this one: 9 V of the robots and the lithium cell of the drones.
      expect(plan.lost.filter((l) => l.volts !== 9 && l.volts !== 3.7)).toEqual([]);
      expect(plan.fresh.filter((f) => f.rule !== 'weak-signal').map((f) => f.rule)).toEqual(TOLD[id]?.fresh ?? []);
    });

  it('blink there as they did before', () => {
    const { uid, project } = lessons.find((l) => l.id === 'first-light')!;
    const plan = planSwap(project, items, uid, ESP32, 'en', RESISTOR);
    const bench = new Bench(plan.project, items);
    const rig = new Rig(bench);
    rig.load(uid, build(plan.project.items.find((i) => i.uid === uid)!.code!, ESP32).program);
    const led = plan.project.items.find((i) => i.item.includes('led'))!.uid;
    const seen = new Set<boolean>();
    for (let i = 0; i < 60; i++) {
      rig.run(0.05);
      seen.add((bench.look().light(led, 'A') ?? 0) > 0);
    }
    expect([...seen].sort()).toEqual([false, true]);
  });
});

describe('the plan', () => {
  it('says when a board cannot run the program at all', () => {
    const python = lessons.find((l) => l.project.items.some((i) => i.language === 'python'))!;
    expect(planSwap(python.project, items, python.uid, load('arduino/uno-r3'), 'en', RESISTOR).silent).toBe('python');
    const sketch = lessons.find((l) => l.id === 'first-light')!;
    const plan = planSwap(sketch.project, items, sketch.uid, load('raspberry-pi/5'), 'en', RESISTOR);
    expect([plan.silent, plan.project.items.find((i) => i.uid === sketch.uid)!.code]).toEqual(['sketch', sketch.project.items.find((i) => i.uid === sketch.uid)!.code]);
  });
  it('names the part at the other end of a wire', () => {
    const { uid, project } = lessons.find((l) => l.id === 'servo')!;
    const plan = planSwap(project, items, uid, ESP32, 'en', RESISTOR);
    expect(plan.moves.find((m) => m.from === 'D9')!.part!.en).toMatch(/servo/i);
  });
});
