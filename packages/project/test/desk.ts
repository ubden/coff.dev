import type { Item } from '@coff/catalog';
import { existsSync, readFileSync } from 'node:fs';
import { Bench, type Hands, type PinHand, type Placed, type Project, type Solved } from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
/** Items of a test that are not in the catalogue. */
export const made = new Map<string, Item>();
export const load = (id: string): Item => {
  if (made.has(id)) return made.get(id)!;
  const part = new URL(`parts/${id}/part.json`, root);
  return JSON.parse(readFileSync(existsSync(part) ? part : new URL(`boards/${id}/board.json`, root), 'utf8')) as Item;
};

/** A project of real parts from the catalogue, wires written as "u:D2 r:1". The contact of a button rests at once unless a test wants it to bounce. */
export function build(parts: Record<string, string | [string, Placed['props']]>, wires: string[]): { project: Project; items: Map<string, Item> } {
  const items = new Map<string, Item>();
  const placed = Object.entries(parts).map(([uid, p], i): Placed => {
    const [id, props] = typeof p === 'string' ? [p, undefined] : p;
    if (!items.has(id)) items.set(id, load(id));
    const all = items.get(id)!.props?.bounce ? { bounce: 'no', ...props } : props;
    return { uid, item: id, at: [i * 200, 0], rot: 0, ...(all ? { props: all } : {}) };
  });
  const project: Project = {
    format: 1,
    name: 'test',
    items: placed,
    wires: wires.map((w, i) => {
      // Some pins have a space in their name.
      const [from, to] = w.split(/ (?=[^ :]+:)/).map((e) => [e.slice(0, e.indexOf(':')), e.slice(e.indexOf(':') + 1)] as [string, string]);
      for (const [uid, pin] of [from!, to!]) if (!items.get(typeof parts[uid] === 'string' ? (parts[uid] as string) : parts[uid]![0])!.pins.some((p) => p.id === pin)) throw new Error(`no pin ${uid}:${pin}`);
      return { id: `w${i}`, from: from!, to: to!, color: 'green' };
    }),
  };
  return { project, items };
}

export function wire(parts: Record<string, string | [string, Placed['props']]>, wires: string[]): Bench {
  const { project, items } = build(parts, wires);
  return new Bench(project, items);
}

/** A bench whose pins are set by name, a moment at a time. The board is "u". */
export class Desk {
  readonly bench: Bench;
  private pins: Record<string, PinHand> = {};
  constructor(bench: Bench) {
    this.bench = bench;
  }
  set(change: Record<string, PinHand>, seconds = 0.001): Solved {
    this.pins = { ...this.pins, ...change };
    this.bench.setHands(new Map<string, Hands>([['u', { pins: this.pins }]]));
    this.bench.run(seconds);
    this.bench.look();
    return this.bench.look();
  }
  /** The mean of a longer time. */
  mean(change: Record<string, PinHand>, seconds: number): Solved {
    this.set(change);
    this.bench.run(seconds);
    return this.bench.look();
  }
  pulse(pin: string): Solved {
    this.set({ [pin]: 'high' });
    return this.set({ [pin]: 'low' });
  }
}
