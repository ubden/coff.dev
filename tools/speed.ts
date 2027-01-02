/**
 * Measures how fast circuits run: seconds in the circuit for each second on the clock.
 *
 *   node tools/speed.ts [--seconds 2] [--only <text in an id>] [--json <file>] [--long <seconds>]
 *
 * Every example runs for that long, then a large circuit with two boards. The table is Markdown, because the checks and
 * every release show it. `--long` lets the large circuit run for that many seconds, to see whether it slows down or grows.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isOwn, type Item } from '../packages/catalog/src/index.ts';
import type { Lesson, Placed, Project, Wire } from '../packages/project/src/index.ts';
import { boardOf, Trial } from '../packages/sketch/src/index.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: { seconds: { type: 'string', default: '2' }, only: { type: 'string', default: '' }, json: { type: 'string' }, long: { type: 'string', default: '0' } } });
/** Nobody waits longer than this for one circuit. */
const PATIENCE = 20_000;

const known = new Map<string, Item>();
function load(id: string): Item {
  const file = [`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => join(root, f)).find(existsSync);
  if (!file) throw new Error(`no item "${id}"`);
  if (!known.has(id)) known.set(id, JSON.parse(readFileSync(file, 'utf8')) as Item);
  return known.get(id)!;
}

/** Those of the catalogue. The run itself adds the chips that a circuit brings along. */
const listed = (project: Project): Item[] => project.items.filter((i) => !isOwn(i.item)).map((i) => load(i.item));

const GROUPS: Record<string, string> = { avr: 'Arduino (AVR)', esp32: 'ESP32', esp8266: 'ESP8266', rp2040: 'Raspberry Pi Pico', none: 'No board' };
const WRITTEN: Record<string, string> = { python: ', MicroPython', assembly: ', machine code' };
const groupOf = (project: Project, language: string | undefined): string => {
  const boards = listed(project).filter((i) => i.kind === 'board');
  if (boards.length > 1) return 'Several boards';
  const family = boards[0] ? (boardOf(boards[0])?.chip.family ?? 'other') : 'none';
  return `${GROUPS[family] ?? 'Other boards'}${WRITTEN[language ?? ''] ?? ''}`;
};

interface Run {
  id: string;
  group: string;
  /** Seconds in the circuit for each second on the clock. */
  speed: number;
}

function measure(id: string, lesson: Pick<Lesson, 'project' | 'code' | 'language'>, seconds: number): Run {
  const trial = new Trial(lesson, new Map(listed(lesson.project).map((i) => [i.id, i])), 'en', { patience: PATIENCE });
  // The start is not counted: the programs are translated once, not all the time.
  trial.run(0.05);
  const [from, start] = [trial.rig.bench.time, performance.now()];
  trial.run(seconds);
  return { id, group: groupOf(lesson.project, lesson.language), speed: (trial.rig.bench.time - from) / ((performance.now() - start) / 1000) };
}

/** An Uno and a Blue Pill, each with a program, and a ladder of resistors and capacitors that gives 200 nets. */
function large(): Pick<Lesson, 'project' | 'code'> {
  const code = 'void setup() { pinMode(PIN, OUTPUT); Serial.begin(9600); }\nvoid loop() { static int n = 0; digitalWrite(PIN, n % 2); Serial.println(analogRead(A0)); n++; delay(20); }';
  const items: Placed[] = [
    { uid: 'uno', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code: `#define PIN 9\n${code}` },
    { uid: 'pill', item: 'generic/blue-pill-f103c8', at: [0, 200], rot: 0, code: `#define PIN PA8\n${code}` },
  ];
  const wires: Wire[] = [];
  const wire = (from: [string, string], to: [string, string]) => wires.push({ id: `w${wires.length}`, from, to, color: 'green' });
  wire(['uno', 'GND1'], ['pill', 'GND1']);
  for (const [board, pin, ground, row] of [['uno', 'D9', 'GND2', 0], ['pill', 'PA8', 'GND2', 1]] as const) {
    let last: [string, string] = [board, pin];
    for (let i = 0; i < 100; i++) {
      const [r, c] = [`${board}r${i}`, `${board}c${i}`];
      items.push({ uid: r, item: 'generic/resistor', at: [200 + i * 20, row * 200], rot: 0, props: { ohms: 1000 } });
      wire(last, [r, '1']);
      last = [r, '2'];
      if (i % 10) continue;
      items.push({ uid: c, item: 'generic/capacitor-ceramic', at: [200 + i * 20, row * 200 + 30], rot: 0 });
      wire(last, [c, '1']);
      wire([c, '2'], [board, ground]);
    }
    wire(last, [board, board === 'uno' ? 'A0' : 'PA0']);
  }
  return { project: { format: 1, name: '', items, wires } };
}

const seconds = Number(values.seconds);
const runs = readdirSync(join(root, 'content/lessons'))
  .map((f) => JSON.parse(readFileSync(join(root, 'content/lessons', f), 'utf8')) as Lesson)
  .filter((l) => l.id.includes(values.only))
  .map((l) => measure(l.id, l, seconds));
const big = 'uno-and-blue-pill-with-200-nets';
if (big.includes(values.only)) runs.push({ ...measure(big, large(), seconds), group: 'Two boards, 200 nets' });

const middle = (list: number[]): number => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]!;
const times = (n: number): string => `${n >= 10 ? Math.round(n) : n.toFixed(1)}×`;
const names = [...new Set(runs.map((r) => r.group))];
const groups = names.map((name) => ({ name, list: runs.filter((r) => r.group === name) })).map(({ name, list }) => ({ name, count: list.length, middle: middle(list.map((r) => r.speed)), slowest: list.toSorted((a, b) => a.speed - b.speed)[0]! })).sort((a, b) => b.count - a.count);
const computer = `${cpus()[0]?.model.trim()}, Node.js ${process.version}`;
const megabytes = Math.round(process.memoryUsage().rss / 1e6);

console.log(`| Circuits | Number | Half of them are faster than | Slowest |\n|---|---:|---:|---|`);
for (const g of groups) console.log(`| ${g.name} | ${g.count} | ${times(g.middle)} | ${times(g.slowest.speed)} \`${g.slowest.id}\` |`);
console.log(`\n1× is the speed of the real thing. Measured on ${computer}, one core, ${megabytes} MB.`);
if (values.json) writeFileSync(values.json, `${JSON.stringify({ computer, seconds, megabytes, runs }, null, 1)}\n`);

if (Number(values.long) > 0) {
  const { project } = large();
  const trial = new Trial({ project }, new Map(project.items.map((i) => [i.item, load(i.item)])));
  console.log(`\n| Second | Speed | Memory |\n|---:|---:|---:|`);
  const step = Number(values.long) / 10;
  for (let i = 1; i <= 10; i++) {
    const start = performance.now();
    trial.run(step);
    globalThis.gc?.();
    console.log(`| ${Math.round(i * step)} | ${times(step / ((performance.now() - start) / 1000))} | ${Math.round(process.memoryUsage().heapUsed / 1e6)} MB |`);
  }
  for (const p of trial.problems) console.log(p);
}
