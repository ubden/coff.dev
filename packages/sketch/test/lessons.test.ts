import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isOwn, type Item } from '@coff/catalog';
import { Bench, type Hands, type Lesson } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build, Rig, withChips, type Controller } from '../src/index.ts';
import { FACTS } from '../src/trial.ts';

const root = join(import.meta.dirname, '../../..');
const folder = join(root, 'content/lessons');
const read = (id: string): Lesson => JSON.parse(readFileSync(join(folder, `${id}.json`), 'utf8'));
const items = new Map<string, Item>();
const load = (id: string): Item => {
  if (!items.has(id)) items.set(id, JSON.parse(readFileSync([`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => join(root, f)).find(existsSync)!, 'utf8')));
  return items.get(id)!;
};

/** The circuit of a lesson with its program at work. */
class Desk {
  readonly rig: Rig;
  readonly board: Controller;
  private readonly hands = new Map<string, Hands>();
  constructor(lesson: Lesson, lang: 'tr' | 'en' = 'en') {
    const { project } = lesson;
    const known = withChips(new Map(project.items.filter((p) => !isOwn(p.item)).map((p) => [p.item, load(p.item)])), project);
    const board = project.items.find((p) => known.get(p.item)!.kind === 'board')!;
    const { program, problem } = build(lesson.code![lang], load(board.item), lesson.language, { files: lesson.files?.[lang], libraries: project.libraries, options: board.options });
    expect(problem).toBeUndefined();
    // Boards that this one talks to have a program of their own.
    const others = project.items.flatMap((p) => (p.code ? [[p.uid, build(p.code, load(p.item), p.language, { files: p.files, libraries: project.libraries, options: p.options }).program!] as const] : []));
    this.rig = new Rig(new Bench(project, known, this.hands), new Map([[board.uid, program!], ...others]));
    this.board = this.rig.controllers.find((c) => c.uid === board.uid)!;
  }
  hold(uid: string, hands: Hands): this {
    this.hands.set(uid, hands);
    this.rig.bench.setHands(new Map(this.hands));
    return this;
  }
  run(seconds: number): this {
    this.rig.run(seconds);
    return this;
  }
  get said(): string[] {
    return this.board.text.trim().split('\n');
  }
  /** Color of a dot of a display, from 0 to 1 across and down. */
  dot(uid: string, x: number, y: number): number[] {
    const p = this.rig.wiring.picture(uid)!;
    const at = (Math.floor(y * p.height) * p.width + Math.floor(x * p.width)) * 4;
    return [...p.pixels.slice(at, at + 3)];
  }
}

describe('the programs of the lessons', () => {
  const all = readdirSync(folder).map((f) => read(f.replace('.json', ''))).filter((l) => l.code);
  it.each(all.map((l) => [l.id, l] as const))('%s runs without a complaint', (_, lesson) => {
    const desk = new Desk(lesson).run(0.4);
    expect(desk.board.problem).toBeUndefined();
    // What a check of the lesson expects to be told is no complaint.
    const known = (lesson.check ?? []).flatMap((c) => c.noted ?? []);
    expect([...desk.board.notes].filter(([key]) => !FACTS.has(key)).map(([, n]) => n).filter((n) => !known.some((k) => n.text.en.includes(k)))).toEqual([]);
    expect(desk.rig.bench.short).toBeFalsy();
  }, 30_000);
});

describe('lessons with a display', () => {
  it('opens the car park barrier for a car and counts the places', () => {
    const desk = new Desk(read('parking')).hold('sonar', { sense: { centimetres: 100 } }).run(1.5);
    const gate = () => desk.rig.bench.turn('gate')!.turn;
    const closed = gate();
    expect(desk.said).toEqual(['Welcome, free: 5']);
    desk.hold('sonar', { sense: { centimetres: 15 } }).run(1);
    expect(Math.abs(gate() - closed)).toBeCloseTo(90, -1);
    desk.hold('sonar', { sense: { centimetres: 100 } }).run(2);
    expect(gate()).toBeCloseTo(closed, 0);
    expect(desk.said.slice(1)).toEqual(['You may pass, free: 5', 'Welcome, free: 4']);
    // The button on the board: a car leaves.
    desk.hold('esp', { pressed: ['GPIO0'] }).run(0.3).hold('esp', {}).run(0.3);
    expect(desk.said.at(-1)).toBe('Welcome, free: 5');
    // Nobody is counted twice, and a full car park stays shut.
    for (let i = 0; i < 5; i++) desk.hold('sonar', { sense: { centimetres: 15 } }).run(1).hold('sonar', { sense: { centimetres: 100 } }).run(2);
    expect(desk.said.at(-1)).toBe('Car park is full, free: 0');
    desk.hold('sonar', { sense: { centimetres: 15 } }).run(1);
    expect(gate()).toBeCloseTo(closed, 0);
  }, 60_000);

  it('plays the bar of the xylophone that the finger touches', () => {
    const desk = new Desk(read('touch-piano')).run(1);
    const middle = (key: number): [number, number] => [0.5, (48 + key * 34 + 14) / 320];
    for (let key = 0; key < 8; key++) {
      desk.hold('screen', { finger: middle(key) }).run(0.15);
      expect(desk.dot('screen', ...middle(key))).toEqual([255, 255, 255]);
      expect(desk.rig.bench.sound('buzzer')?.hertz).toBeCloseTo([523, 494, 440, 392, 349, 330, 294, 262][key]!, -1);
      desk.hold('screen', {}).run(0.15);
      expect(desk.dot('screen', ...middle(key))).not.toEqual([255, 255, 255]);
      expect(desk.rig.bench.sound('buzzer')?.hertz).toBeUndefined();
    }
    expect(desk.said).toEqual(['C', 'B', 'A', 'G', 'F', 'E', 'D', 'C']);
  }, 60_000);

  it('moves the bat with the joystick, and a missed ball ends the game', () => {
    const desk = new Desk(read('ball-game')).run(1);
    // The module lies with its pins at the top, so the picture has to be turned: the bat is far from the pins.
    const bat = () => Array.from({ length: 48 }, (_, i) => String(desk.dot('screen', i / 48, 0.965))).flatMap((c, i) => (c === '0,255,255' ? [i / 48] : []));
    const from = Math.min(...bat());
    desk.hold('stick', { sense: { across: 100 } }).run(1);
    expect(Math.min(...bat())).toBeGreaterThan(from + 0.2);
    desk.run(8);
    expect(desk.said[0]).toMatch(/^Score: \d+, best: \d+$/);
  }, 60_000);

  it('keeps the word on the door sign and knows it again', () => {
    const lesson = read('door-sign');
    const desk = new Desk(lesson).run(4);
    desk.hold('esp', { pressed: ['GPIO0'] }).run(0.2).hold('esp', {}).run(4);
    desk.board.reset();
    expect(desk.run(4).said).toEqual(['Enter', 'Quiet', 'Quiet']);
  }, 60_000);
});
