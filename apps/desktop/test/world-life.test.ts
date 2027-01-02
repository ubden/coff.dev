import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Bench, type AllHands, type Project } from '@coff/project';
import { LOOK } from '@coff/robot';
import { build, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { readAnswer } from '../src/worlds/answer.ts';
import { wholeProgram } from '../src/worlds/cell.ts';
import { worldFor, WORLDS } from '../src/worlds/templates.ts';
import { WorldLife, worldParts, WORLD_LATE } from '../src/worlds/world-life.ts';
import { pretended } from './worlds.ts';

const root = resolve(import.meta.dirname, '../../..');
const items = new Map<string, Item>();
const use = (id: string): string => {
  const file = [`boards/${id}/board.json`, `parts/${id}/part.json`].find((f) => existsSync(resolve(root, f)))!;
  items.set(id, JSON.parse(readFileSync(resolve(root, file), 'utf8')) as Item);
  return id;
};
const UNO = use('arduino/uno-r3');
const SONAR = use('generic/hc-sr04');
const LDR = use('generic/ldr-5mm');
const at = (uid: string, item: string, name?: string) => ({ uid, item, at: [0, 0], rot: 0, ...(name && { name }) });
const circuit = (code: string): Project =>
  ({
    format: 1,
    name: 'World',
    items: [at('uno', UNO), at('eye', SONAR), at('ldr', LDR, 'Light sensor')],
    wires: [
      ['uno:5V', 'eye:VCC'], ['uno:GND', 'eye:GND'], ['uno:9', 'eye:TRIG'], ['uno:8', 'eye:ECHO'],
    ].map(([from, to], i) => ({ id: `w${i}`, from: from!.split(':'), to: to!.split(':'), color: 'red', points: [] })),
    drive: { place: 'room', world: { code } },
  }) as unknown as Project;

/** Runs a circuit with its world, as `Run` does it. */
function go(project: Project, seconds: number, { later, sketch, look, patience }: { later?: (() => void)[]; sketch?: string; look?: (w: WorldLife, bench: Bench) => unknown; patience?: number } = {}) {
  WorldLife.open = pretended(later, patience);
  const world = new WorldLife(project, items);
  const person: AllHands = new Map();
  const bench = new Bench(project, items, world.hands(person));
  const rig = new Rig(bench);
  if (sketch) {
    const { program, problem } = build(sketch, items.get(UNO)!);
    expect(problem).toBeUndefined();
    rig.load('uno', program);
  }
  const shown: string[] = [];
  let waits = 0;
  if (world.fresh) bench.setHands(world.hands(person));
  for (let n = 0; n < Math.round(seconds / LOOK); ) {
    if (!world.ready) {
      // A slow computer: one answer comes after every third look at the clock.
      if (waits++ % 3 === 2) later!.shift()?.();
      if (waits > 1e5) throw new Error('waits for ever');
      continue;
    }
    n++;
    rig.run(LOOK);
    if (world.follow(bench)) bench.setHands(world.hands(person));
    look?.(world, bench);
    shown.push(JSON.stringify([...world.toys.values()]));
  }
  return { world, bench, rig, shown };
}

const BALL = `
let ball;
function setup(world) {
  world.size(800, 600, 'sand');
  ball = world.ball({ x: 10, size: 40, color: 'red' });
  world.label({ x: 50, text: 'Hi' });
}
function click(world, thing) {
  if (thing === ball) ball.color = '#00ff00';
}
function step(world, time, seconds) {
  ball.x = 10 + time * 100;
  ball.y = Math.random() * 10;
  ball.glow = world.pin('13') / 5;
  world.sense('Distance sensor (HC-SR04)', 'centimetres', 20 + time * 10);
  world.sense('Light sensor', 0.25);
  if (time === 0.1) world.say('one tenth', { a: 1 });
}
`;
const BLINK = 'void setup() { pinMode(13, OUTPUT); } void loop() { digitalWrite(13, HIGH); delay(200); digitalWrite(13, LOW); delay(200); }';

describe('a world of one\'s own', () => {
  it('builds, moves, reads pins and gives values to sensors', () => {
    const glows = new Set<number>();
    const { world, bench } = go(circuit(BALL), 1, { sketch: BLINK, look: (w) => glows.add([...w.toys.values()][0]!.glow) });
    expect(world.trouble).toBeUndefined();
    expect(world.floor).toMatchObject({ width: 800, depth: 600, color: '#e3cf9c' });
    const [ball, label] = [...world.toys.values()];
    // What is shown is a little old.
    expect(ball!.x).toBeCloseTo(10 + (1 - WORLD_LATE) * 100, 6);
    expect(label).toMatchObject({ kind: 'label', text: 'Hi', size: [30, 30, 30] });
    expect([...glows].sort()).toEqual([0, 1]);
    expect(bench.sense('eye', 'centimetres')).toBeCloseTo(20 + (1 - WORLD_LATE) * 10, 3);
    expect(world.readings.get('ldr')).toEqual({ turned: 0.25 });
    expect(world.says).toEqual(['one tenth {"a":1}']);
  });

  it('gives the same run on a fast and on a slow computer', () => {
    const fast = go(circuit(BALL), 1, { sketch: BLINK });
    const slow = go(circuit(BALL), 1, { sketch: BLINK, later: [] });
    expect(slow.shown.at(-1)).toContain('"glow":0');
    expect(slow.shown).toEqual(fast.shown);
  });

  it('hears a click', () => {
    let clicked = false;
    const { world } = go(circuit(BALL), 0.2, {
      look: (w) => {
        if (!clicked) w.click([...w.toys.keys()][0]!);
        clicked = true;
      },
    });
    expect([...world.toys.values()][0]!.color).toBe('#00ff00');
  });

  it.each([
    ['let x = ;', 1, /./],
    ['function setup(world) {\n  world.boxx({});\n}', 2, /boxx/],
    ['function setup(world) {\n\n  const b = world.box({});\n  b.colour = 1;\n}', 4, /colour/],
    ['function setup(world) {\n  world.box({ wide: 1 });\n}', 2, /A box has no "wide"\. It has: x, y/],
    ['function setup(world) {\n  world.pin("77");\n}', 2, /no pin "77" on .*Uno/],
    ['function setup(world) {\n  world.sense("nobody", 1);\n}', 2, /no part called "nobody"/],
    ['function setup(world) {\n  world.sense("Distance sensor (HC-SR04)", "lux", 1);\n}', 2, /It takes: centimetres/],
    ['function setup(world) {\n  setTimeout(() => 1, 5);\n}', 2, /setTimeout does not exist here/],
    ['function setup(world) {\n  fetch("https://example.org");\n}', 2, /fetch does not exist here/],
    ['function setup(world) {\n  postMessage("hello");\n}', 2, /postMessage/],
    ['function setup(world) {\n  world.box({ x: "left" });\n}', undefined, /box: "x" has to be a number/],
    ['function setup(world) {\n  world.box({ color: "blau" });\n}', undefined, /"blau" is no color/],
    ['function setup(world) {\n  for (let i = 0; i < 301; i++) world.box();\n}', undefined, /300 shapes at most/],
    ['async function setup(world) {\n  await world.box({ wide: 1 });\n}', undefined, /async and await do not work here/],
    ['function setup() {}\nasync function step() {}', undefined, /async and await/],
    ['const nothing = 1;', undefined, /no setup\(world\)/],
  ])('says what is wrong: %s', (code, line, what) => {
    const { world, bench } = go(circuit(code), 0.1);
    expect(world.trouble?.text.en).toMatch(what);
    expect(world.trouble?.text.tr).toBeTruthy();
    expect(world.trouble?.line).toBe(line);
    // The circuit goes on without it.
    expect(bench.time).toBeCloseTo(0.1, 6);
  });

  it('stops a program that never ends, and the circuit goes on', () => {
    const { world, bench } = go(circuit('function step(world, time) {\n  while (time > 0.05);\n}'), 0.3, { patience: 300 });
    expect(world.trouble?.text.en).toMatch(/gave no answer and was stopped/);
    expect(bench.time).toBeCloseTo(0.3, 6);
  });

  it('believes nothing that an answer says', () => {
    const good = { no: 1, toys: [], gone: [], senses: [], says: [] };
    expect(readAnswer(JSON.stringify(good))).toMatchObject({ no: 1 });
    const box = { x: 0, y: 0, z: 0, width: 1, depth: 1, height: 1, turned: 0, tilted: 0, color: 'red', glow: 9, seen: true };
    expect(readAnswer(JSON.stringify({ ...good, toys: [[1, 'box', { ...box, x: 1e300 }]] }))).toMatchObject({ toys: [{ x: 100_000, glow: 1, color: '#d9382c' }] });
    const bad: unknown[] = ['', '5', '[]', '{}', { ...good, no: 1.5 }, { ...good, toys: {} }, { ...good, toys: [[1, 'script', box]] }, { ...good, toys: [[1, 'box', { ...box, color: 'url(x)' }]] }, { ...good, toys: [[1, 'box', { ...box, color: '__proto__' }]] }, { ...good, toys: [[1, 'box', { ...box, x: null }]] }, { ...good, says: [{}] }, { ...good, senses: [['a', 'b']] }, { ...good, gone: ['x'] }, { ...good, toys: Array(2000).fill([1, 'box', box]) }, { ...good, floor: [1e9, 'x', 'red'] }, { why: 'own', words: [{}], lines: [] }];
    for (const b of bad) expect(readAnswer(typeof b === 'string' ? b : JSON.stringify(b)), JSON.stringify(b).slice(0, 80)).toHaveProperty('text');
    // Words from outside stay words.
    expect(readAnswer(JSON.stringify({ why: 'own', words: ['<img src=x> {} $&'], lines: [1e9] }))).toMatchObject({ text: { en: 'JavaScript says: <img src=x> {} $&' } });
  });

  it('believes only answers that it has asked for', () => {
    const project = circuit(BALL);
    for (const no of [0, 1, -1]) {
      let say: (w: string) => void = () => undefined;
      WorldLife.open = (_, heard) => ((say = heard), { send: () => undefined, close: () => undefined });
      const world = new WorldLife(project, items);
      const told = (n: number) => say(JSON.stringify({ no: n, toys: [], gone: [], senses: [], says: [] }));
      told(0);
      expect(world.built).toBe(true);
      told(no);
      expect(world.trouble).toBeDefined();
    }
  });

  it('calls two of the same one and two, and puts nothing of the prelude in the way', () => {
    const p = circuit(BALL);
    const parts = worldParts({ ...p, items: [...p.items, at('eye2', SONAR)] } as Project, items);
    expect(parts.map((x) => x.names.at(-1))).toEqual(['Arduino Uno R3', expect.stringContaining('HC-SR04'), 'Light sensor', expect.stringMatching(/HC-SR04.* 2$/)]);
    expect(wholeProgram('a')).toMatch(/^'use strict';/);
  });

  it('finds a part by a piece of its name', () => {
    const code = `function setup(world) { world.say(world.parts.map((p) => p.name).join()); }\nfunction step(world, time) { world.sense('hc-sr04', 50); world.sense('HC-SR04 2', time < 0.1 ? 20 : 30); }`;
    const p = circuit(code);
    const { world } = go({ ...p, items: [...p.items, at('eye2', SONAR)] } as Project, 0.5);
    expect(world.trouble).toBeUndefined();
    expect([world.readings.get('eye')?.sense, world.readings.get('eye2')?.sense]).toEqual([{ centimetres: 50 }, { centimetres: 30 }]);
  });

  it.each(WORLDS.flatMap((w) => (['tr', 'en'] as const).map((lang) => [w.id, lang] as const)))('the beginning "%s" works in %s', (id, lang) => {
    const project = circuit('');
    const code = worldFor(id, lang, worldParts(project, items), ['9']);
    expect(code).not.toMatch(/[<{]\w+[>}]|undefined/);
    const { world } = go({ ...project, drive: { ...project.drive!, world: { code } } }, 1, { sketch: BLINK.replaceAll('13', '9').replaceAll('200', '900') });
    expect(world.trouble).toBeUndefined();
    expect(world.readings.size).toBe(1);
    expect(world.toys.size).toBeGreaterThan(3);
  });
});
