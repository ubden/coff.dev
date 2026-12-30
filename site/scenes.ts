// The mistakes on the front page. Each is a real project, and what the page says comes from the checks of the program.
import { existsSync, readFileSync } from 'node:fs';
import { drawSheet } from '../packages/canvas/src/sheet.ts';
import { toSvg, type Item, type Text } from '../packages/catalog/src/index.ts';
import { checkProject, toDesk, type Placed, type Project } from '../packages/project/src/index.ts';

const root = new URL('../', import.meta.url);
export const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, root), 'utf8')) as T;
const itemOf = (id: string): Item => read(existsSync(new URL(`boards/${id}/board.json`, root)) ? `boards/${id}/board.json` : `parts/${id}/part.json`);
const cents = (v: number) => Math.round(v * 100) / 100;

const items = new Map<string, Item>();
const load = (id: string): Item => items.get(id) ?? items.set(id, itemOf(id)).get(id)!;

/** A circuit put together by names: this pin into that hole, a wire from here to there. */
class Circuit {
  readonly project: Project = { format: 1, name: '', items: [], wires: [] };
  put(uid: string, id: string, at: [number, number] = [0, 0], rot: Placed['rot'] = 0, props?: Placed['props']): this {
    load(id);
    this.project.items.push({ uid, item: id, at, rot, ...(props && { props }) });
    return this;
  }
  plug(uid: string, id: string, pin: string, hole: string, props?: Placed['props']): this {
    const [x, y] = this.place('bb', hole);
    const [px, py] = toDesk({ uid, item: id, at: [0, 0], rot: 0 }, load(id), pinOf(load(id), pin).at);
    return this.put(uid, id, [cents(x - px), cents(y - py)], 0, props);
  }
  wire(from: string, to: string, color: Project['wires'][number]['color']): this {
    const end = (e: string): [string, string] => [e.slice(0, e.indexOf(':')), e.slice(e.indexOf(':') + 1)];
    for (const e of [from, to]) this.place(...end(e));
    this.project.wires.push({ id: `w${this.project.wires.length + 1}`, from: end(from), to: end(to), color });
    return this;
  }
  place(uid: string, pin: string): [number, number] {
    const placed = this.project.items.find((i) => i.uid === uid)!;
    return toDesk(placed, load(placed.item), pinOf(load(placed.item), pin).at);
  }
}
function pinOf(item: Item, id: string): Item['pins'][number] {
  const pin = item.pins.find((p) => p.id === id);
  if (!pin) throw new Error(`${item.id} has no pin ${id}`);
  return pin;
}

const ground = () => new Circuit().put('uno', 'arduino/uno-r3').put('bb', 'generic/breadboard-400', [88, -0.5]);
const led = () => ground().plug('led', 'generic/led-5mm', 'A', 'e18', { color: 'red' }).wire('bb:a19', 'bb:L-16', 'black').wire('uno:GND2', 'bb:L-1', 'black');
const rails = () => ground().wire('uno:5V', 'bb:L+1', 'red').wire('uno:GND2', 'bb:L-1', 'black').wire('bb:L+12', 'bb:a16', 'red');
const distance = () => ground().put('sr', 'generic/hc-sr04', [96, 64], 180).wire('uno:5V', 'bb:L+1', 'red').wire('bb:L+12', 'sr:VCC', 'red').wire('uno:D9', 'sr:Trig', 'yellow').wire('uno:D8', 'sr:Echo', 'green');

const SCENES: { id: string; title: Text; wrong: Circuit; right: Circuit }[] = [
  {
    id: 'led',
    title: { tr: 'LED’i dirençsiz bağla', en: 'Connect an LED without a resistor' },
    wrong: led().wire('uno:D8', 'bb:a18', 'green'),
    right: led().plug('r', 'generic/resistor', '1', 'c14', { ohms: 330 }).wire('uno:D8', 'bb:a14', 'green'),
  },
  {
    id: 'short',
    title: { tr: 'Artıyı eksiye değdir', en: 'Let plus touch minus' },
    wrong: rails().wire('bb:d16', 'bb:L-17', 'black'),
    right: rails().wire('bb:a20', 'bb:L-17', 'black'),
  },
  {
    id: 'ground',
    title: { tr: 'GND kablosunu unut', en: 'Forget the GND wire' },
    wrong: distance(),
    right: distance().wire('bb:L-15', 'sr:GND', 'black').wire('uno:GND2', 'bb:L-1', 'black'),
  },
];

export const VIEW: [x: number, y: number, w: number, h: number] = [-10, -12, 188, 98];
type Drawing = ReturnType<typeof drawSheet>['ops'];
const inner = (ops: Drawing, key: string) => toSvg(ops, VIEW, key).replace(/^<svg [^>]*>/, '').replace(/<\/svg>$/, '');
const sheet = (project: Project) => drawSheet(project, items, { lang: 'en', ground: 'none', named: false }).ops;

/** Only what lies on top of the board and the breadboard: those two are the same in every scene. */
function above(project: Project, key: string): string {
  const back = (p: Placed) => Number(load(p.item).category === 'breadboard');
  const drawn = [...project.items].sort((a, b) => back(b) - back(a));
  return inner(sheet(project).filter((_, i) => i >= drawn.length || !['uno', 'bb'].includes(drawn[i]!.uid)), key);
}

export interface Scene {
  id: string;
  title: Text;
  finding: { title: Text; text: Text };
}

/** The drawing of all scenes in one picture, and what the program says about each. */
export function scenes(): { list: Scene[]; layers: string } {
  const list: Scene[] = [];
  const layers = [inner(sheet(ground().project), 'z')];
  for (const { id, title, wrong, right } of SCENES) {
    const [finding] = checkProject(wrong.project, items).filter((f) => f.level !== 'info');
    const left = checkProject(right.project, items).filter((f) => f.level !== 'info');
    if (!finding || left.length) throw new Error(`Scene ${id}: ${finding ? left.map((f) => f.title.en).join(', ') : 'nothing is found'}`);
    const spots = finding.pins.map(([uid, pin]) => wrong.place(uid, pin)).map(([x, y]) => `<circle class="spot" cx="${cents(x)}" cy="${cents(y)}" r="3"/>`);
    layers.push(`<g class="state" data-on="${id}-wrong">${above(wrong.project, `${id}w`)}${spots.join('')}</g><g class="state" data-on="${id}-right">${above(right.project, `${id}r`)}</g>`);
    list.push({ id, title, finding: { title: finding.title, text: finding.text } });
  }
  return { list, layers: layers.join('') };
}
