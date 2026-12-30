import { Desk } from '@coff/canvas';
import type { Item } from '@coff/catalog';
import { deskBox, freshId, WIRE_COLORS, type Items, type Project } from '@coff/project';
import { World } from '@coff/world3d';
import { entries, load } from 'virtual:catalogue';
import { SampleSource } from './sample.ts';

/**
 * Measures how fast a full desk is drawn. Open /bench.html?items=200 while `npm run dev` runs.
 * Not part of the program: the build only takes index.html.
 */
const count = Number(new URLSearchParams(location.search).get('items') ?? 200);
const stage = document.getElementById('stage')!;

const items: Items = new Map<string, Item>((await Promise.all(entries.map((e) => load[e.id]!()))).map((m) => [m.default.id, m.default]));
await Promise.all(['500 20px "Instrument Sans Variable"', '500 20px "JetBrains Mono"'].map((f) => document.fonts.load(f)));

/** Boards and parts in rows, each part wired to the item before it. */
function scene(): Project {
  const all = [...items.values()];
  let project: Project = { format: 1, name: 'bench', items: [], wires: [] };
  let [x, y, row] = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const item = all[i % all.length]!;
    if (x > Math.sqrt(count) * 62) [x, y, row] = [0, y + row + 14, 0];
    const placed = { uid: `i${i}`, item: item.id, at: [x, y] as [number, number], rot: 0 as const };
    const before = project.items.at(-1);
    project = { ...project, items: [...project.items, placed] };
    if (before) {
      const from = items.get(before.item)!.pins;
      for (let w = 0; w < 2; w++) {
        const wire = { id: freshId(project, 'w'), from: [before.uid, from[(i * 7 + w) % from.length]!.id] as [string, string], to: [placed.uid, item.pins[(i * 3 + w) % item.pins.length]!.id] as [string, string], color: WIRE_COLORS[(i + w) % WIRE_COLORS.length]! };
        project = { ...project, wires: [...project.wires, wire] };
      }
    }
    const box = deskBox(placed, item);
    x += box[2] + 14;
    row = Math.max(row, box[3]);
  }
  return project;
}

/** Draws as often as the screen allows and returns the frame times. The graphics card is waited for. */
async function measure(draw: (i: number) => void, seconds = 4): Promise<{ fps: number; slow: number; script: number }> {
  const frames: number[] = [];
  let script = 0;
  const start = performance.now();
  let last = start;
  for (let i = 0; last - start < seconds * 1000; i++) {
    const now = await new Promise<number>((r) => requestAnimationFrame(r));
    const t = performance.now();
    draw(i);
    script += performance.now() - t;
    if (i > 5) frames.push(now - last);
    last = now;
  }
  frames.sort((a, b) => a - b);
  return { fps: 1000 / (frames.reduce((a, b) => a + b, 0) / frames.length), slow: frames[Math.floor(frames.length * 0.95)]!, script: script / frames.length };
}

const lines: string[] = [];
const say = (s: string) => {
  lines.push(s);
  document.getElementById('out')!.textContent = lines.join('\n');
};
const show = (name: string, m: Awaited<ReturnType<typeof measure>>) => say(`${name}: ${m.fps.toFixed(0)} fps, 95% of frames under ${m.slow.toFixed(1)} ms, script ${m.script.toFixed(2)} ms per frame`);

const project = scene();
const live = new SampleSource();
live.show(project, items);

show('Empty page', await measure(() => {}, 1.5));
let t = performance.now();
const desk = await Desk.create(stage, { pick: () => {}, edit: () => {}, hover: () => {}, wiring: () => {} });
desk.show(project, items);
desk.fit();
desk.renderNow();
say(`${project.items.length} items, ${project.wires.length} wires, ${window.innerWidth}x${window.innerHeight} at ${devicePixelRatio}x. 2D ready after ${(performance.now() - t).toFixed(0)} ms`);
await new Promise((r) => setTimeout(r, 1200));
desk.setLive(live);
show('2D zooming', await measure((i) => desk.zoomBy(i % 120 < 60 ? 1.02 : 1 / 1.02)));
const moved = project.items[Math.floor(count / 2)]!;
show('2D dragging one item', await measure((i) => desk.show({ ...project, items: project.items.map((p) => (p === moved ? { ...p, at: [p.at[0] + Math.sin(i / 20) * 40, p.at[1]] } : p)) }, items)));
desk.destroy();

t = performance.now();
const world = new World(stage, () => {});
world.show(project, items);
world.renderNow();
say(`3D ready after ${(performance.now() - t).toFixed(0)} ms`);
world.setLive(live);
show('3D zooming', await measure((i) => world.zoomBy(i % 120 < 60 ? 1.015 : 1 / 1.015)));
document.title = 'done';
