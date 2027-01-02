import type { Point } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { addCorner, bendsOf, bent, deskBox, emptyProject, laid, linesOf, moveItems, MOST_BENDS, pullCorner, pullLine, readProject, removeCorner, tidied, toDesk, turnItems, wayOf, waysOf, waysWhile, wayTo, withCopy, writeProject, joinWires, type Bends, type Items, type Placed, type Project } from '../src/index.ts';
import { build as real } from './desk.ts';
import { build, catalogue, item, pin } from './fixtures.ts';

const ends = { from: [0, 0] as Point, to: [40, 20] as Point };
const square = (points: readonly Point[]): boolean => points.every((p, i) => !i || Math.abs(p[0] - points[i - 1]![0]) < 0.01 || Math.abs(p[1] - points[i - 1]![1]) < 0.01);

describe('corners that somebody set by hand', () => {
  const step: Bends = ['h', 10];

  it('lie at right angles wherever the ends are', () => {
    expect(bent([0, 0], step, [40, 20])).toEqual([[0, 0], [10, 0], [10, 20], [40, 20]]);
    expect(bent([5, 7], step, [40, -3])).toEqual([[5, 7], [10, 7], [10, -3], [40, -3]]);
    expect(bent([0, 0], ['v'], [40, 20])).toEqual([[0, 0], [0, 20], [40, 20]]);
  });

  it('come back from their points', () => {
    for (const bends of [['h'], ['v'], ['h', 10], ['v', 5, 12], ['h', 10, 30, 25, 6]] as Bends[]) expect(bendsOf(bent(ends.from, bends, ends.to))).toEqual(bends);
    // A straight wire can take a step in its middle, a slanted line gets a corner, and a point in the middle of a line none.
    expect(bendsOf([[0, 0], [40, 0]])).toEqual(['h', 20]);
    expect(bendsOf([[0, 0], [40, 20]])).toEqual(['h']);
    expect(bendsOf([[0, 0], [5, 0], [10, 0], [10, 20], [40, 20]])).toEqual(['h', 10]);
  });

  it('move with the line that is pulled', () => {
    expect(pullLine(['h', 10], 1, 4, ends)).toEqual(['h', 14]);
    // The first line hangs on its pin. It leaves it with a short line, in the direction of the pin, or goes away at once.
    expect(bent(ends.from, pullLine(step, 0, -6, { ...ends, outFrom: 0 }), ends.to)).toEqual([[0, 0], [2.54, 0], [2.54, -6], [10, -6], [10, 20], [40, 20]]);
    expect(bent(ends.from, pullLine(step, 0, -6, ends), ends.to)).toEqual([[0, 0], [0, -6], [10, -6], [10, 20], [40, 20]]);
    expect(bent(ends.from, pullLine(step, 2, 5, { ...ends, outTo: 180 }), ends.to)).toEqual([[0, 0], [10, 0], [10, 25], [37.46, 25], [37.46, 20], [40, 20]]);
    expect(bent(ends.from, pullLine(step, 2, 5, ends), ends.to)).toEqual([[0, 0], [10, 0], [10, 25], [40, 25], [40, 20]]);
  });

  it('a corner takes both of its lines along', () => {
    const long: Bends = ['h', 10, 8, 30];
    expect(pullCorner(long, 1, [2, 3], ends)).toEqual(['h', 12, 11, 30]);
    expect(square(bent(ends.from, pullCorner(['h'], 0, [-5, -4], ends), ends.to))).toBe(true);
    expect(bent(ends.from, pullCorner(['h'], 0, [-5, -4], ends), ends.to)).toContainEqual([35, -4]);
  });

  it('a new one changes nothing until it is pulled, and goes away again', () => {
    const before = bent(ends.from, ['h', 10, 8, 30], ends.to);
    for (const line of [0, 1, 2, 3, 4]) {
      const at: Point = [(before[line]![0] + before[line + 1]![0]) / 2, (before[line]![1] + before[line + 1]![1]) / 2];
      const more = addCorner(['h', 10, 8, 30], line, at, ends);
      expect(more).toHaveLength(6);
      const points = bent(ends.from, more, ends.to);
      expect(bendsOf(points)).toEqual(['h', 10, 8, 30]);
      expect(points).toContainEqual(at);
      const back = removeCorner(more, line, ends);
      expect(bent(ends.from, back!, ends.to)).toEqual(before);
    }
  });

  it('the shorter line goes with a corner, and the last corner with all of them', () => {
    expect(removeCorner(['h', 10, 8, 30], 1, ends)).toEqual(['h', 30]);
    expect(removeCorner(['h'], 0, ends)).toBeUndefined();
    expect(removeCorner(['h', 10], 0, ends)).toBeUndefined();
  });
});

describe('the way of a wire in a project', () => {
  it('follows the desk, or is its own', () => {
    const p = build({ u: 'uno', r: 'resistor' }, 'u.D2-r.1 u.D3-r.2');
    expect(p.wires.map((w) => wayOf(p, w))).toEqual(['curve', 'curve']);
    const one = laid(p, 'square', new Set(['w1']));
    expect(one.wires.map((w) => wayOf(one, w))).toEqual(['square', 'curve']);
    const all = laid(one, 'square');
    expect(all.way).toBe('square');
    expect(all.wires.every((w) => w.way === undefined)).toBe(true);
    const curved = laid(all, 'curve', new Set(['w2']));
    expect(curved.wires.map((w) => wayOf(curved, w))).toEqual(['square', 'curve']);
    // Back to how every project was before.
    expect(laid(curved, 'curve')).toEqual(p);
  });

  it('keeps what was pulled by hand, until somebody tidies up', () => {
    const p = { ...laid(build({ u: 'uno', r: 'resistor' }, 'u.D2-r.1'), 'square') };
    const hand: Project = { ...p, wires: [{ ...p.wires[0]!, bends: ['h', -20] }] };
    expect(laid(hand, 'square')).toEqual(hand);
    expect(laid(hand, 'curve').wires[0]!.bends).toBeUndefined();
    expect(tidied(hand)).toEqual(p);
  });

  it('goes into a file and comes back checked', () => {
    const p: Project = { ...build({ u: 'uno', r: 'resistor' }, 'u.D2-r.1 u.D3-r.2'), way: 'square' };
    const full: Project = { ...p, wires: [{ ...p.wires[0]!, bends: ['h', 1.5, -2] }, { ...p.wires[1]!, way: 'curve' }] };
    expect(readProject(writeProject(full))).toEqual(full);
    const broken = (wire: object) => () => readProject(JSON.stringify({ ...p, wires: [{ ...p.wires[0]!, ...wire }] }));
    for (const bends of [7, [], ['x'], ['h', 'a'], ['h', 1e9], ['h', null], ['h', ...Array(MOST_BENDS + 1).fill(1)]]) expect(broken({ bends })).toThrow('structure');
    expect(broken({ way: 'round' })().wires[0]!.way).toBeUndefined();
    expect(readProject(JSON.stringify({ ...p, way: 'round' })).way).toBeUndefined();
  });

  it('corners go along when both ends move, turn or are copied', () => {
    const p = build({ u: 'uno', r: 'resistor' }, 'u.D2-r.1');
    const hand: Project = { ...p, way: 'square', wires: [{ ...p.wires[0]!, bends: ['h', -20, 60] }] };
    expect(moveItems(hand, catalogue, ['u', 'r'], [5, 7]).wires[0]!.bends).toEqual(['h', -15, 67]);
    expect(moveItems(hand, catalogue, ['u'], [5, 7]).wires[0]!.bends).toEqual(['h', -20, 60]);
    const way = (q: Project) => waysOf(q, catalogue).get(q.wires.at(-1)!.id)!;
    const turned = turnItems(hand, catalogue, ['u', 'r']);
    const long = (points: readonly Point[]) => linesOf(points).map((l) => Math.round(l.long));
    expect(long(way(turned))).toEqual(long(way(hand)));
    expect(square(way(turned))).toBe(true);
    const { project: twice } = withCopy(hand, hand, catalogue);
    expect(long(way(twice))).toEqual(long(way(hand)));
    // On a desk with curves the copy still looks as it did.
    const { project: among } = withCopy({ ...emptyProject('b') }, hand, catalogue);
    expect(wayOf(among, among.wires[0]!)).toBe('square');
  });

  it('a wire that ends on another one cuts it, and its corners with it', () => {
    const p = build({ u: 'uno', r: 'resistor' }, 'u.D2-r.1');
    const hand: Project = { ...p, wires: [{ ...p.wires[0]!, way: 'square', bends: ['h', -20, 60] }] };
    const joined = joinWires(hand, item('joint', { pins: [pin('J', 'passive', [1, 1])] }), ['r', '2'], 'w1', [-20, 30]);
    expect(joined.wires.map((w) => [w.way, w.bends])).toEqual([['square', undefined], ['square', undefined], ['square', undefined]]);
  });
});

/** How much of a way lies over things that it does not belong to, in millimetres. */
function across(project: Project, items: Items, id: string, points: readonly Point[]): number {
  const wire = project.wires.find((w) => w.id === id)!;
  let sum = 0;
  for (const p of project.items) {
    const thing = items.get(p.item)!;
    if (thing.category === 'breadboard' || p.uid === wire.from[0] || p.uid === wire.to[0]) continue;
    const [x, y, w, h] = deskBox(p, thing);
    for (const { a, b } of linesOf(points)) {
      const [x0, x1, y0, y1] = [Math.max(x, Math.min(a[0], b[0])), Math.min(x + w, Math.max(a[0], b[0])), Math.max(y, Math.min(a[1], b[1])), Math.min(y + h, Math.max(a[1], b[1]))];
      if (x1 >= x0 && y1 >= y0) sum += x1 - x0 + (y1 - y0);
    }
  }
  return sum;
}

describe('wires that find their way', () => {
  it('go around a part that lies between their ends', () => {
    const p: Project = { ...build({ u: { item: 'uno', at: [0, 0] }, big: { item: 'uno', at: [80, -10] }, r: { item: 'resistor', at: [180, 15] } }, 'u.D2-r.1 u.D3-r.2'), way: 'square' };
    const ways = waysOf(p, catalogue);
    for (const w of p.wires) {
      const way = ways.get(w.id)!;
      expect(square(way)).toBe(true);
      expect(across(p, catalogue, w.id, way)).toBe(0);
      // It begins and ends exactly at its pins.
      const at = ([uid, id]: readonly [string, string]) => {
        const placed = p.items.find((i) => i.uid === uid)!;
        const thing = catalogue.get(placed.item)!;
        return toDesk(placed, thing, thing.pins.find((x) => x.id === id)!.at);
      };
      expect([way[0], way.at(-1)]).toEqual([at(w.from), at(w.to)]);
    }
  });

  it('lie side by side and not on each other', () => {
    const p: Project = { ...build({ u: { item: 'uno', at: [0, 0] }, e: { item: 'esp', at: [140, 60] } }, 'u.D2-e.IO4 u.D3-e.IO5 u.A4-e.SDA u.A5-e.SCL'), way: 'square' };
    const lines = [...waysOf(p, catalogue).values()].map((w) => linesOf(w));
    lines.forEach((one, i) =>
      lines.slice(i + 1).forEach((two) => {
        for (const a of one)
          for (const b of two)
            for (const k of [0, 1] as const) {
              const m = (1 - k) as 0 | 1;
              if (Math.abs(a.a[k] - a.b[k]) > 0.01 || Math.abs(b.a[k] - b.b[k]) > 0.01) continue;
              const shared = Math.min(Math.max(a.a[m], a.b[m]), Math.max(b.a[m], b.b[m])) - Math.max(Math.min(a.a[m], a.b[m]), Math.min(b.a[m], b.b[m]));
              if (shared > 2) expect(Math.abs(a.a[k] - b.a[k])).toBeGreaterThan(1.2);
            }
      }),
    );
  });

  it('run between the holes of a breadboard', () => {
    const { project, items } = real({ bb: 'generic/breadboard-400' }, ['bb:a3 bb:a20', 'bb:b5 bb:i25', 'bb:L+1 bb:R+1']);
    const p: Project = { ...project, way: 'square' };
    const holes = items.get('generic/breadboard-400')!.pins.map((h) => h.at);
    for (const [id, way] of waysOf(p, items)) {
      const wire = p.wires.find((w) => w.id === id)!;
      const own = [wire.from[1], wire.to[1]].map((h) => items.get('generic/breadboard-400')!.pins.find((x) => x.id === h)!.at);
      const covered = holes.filter((h) => !own.some((o) => Math.hypot(o[0] - h[0], o[1] - h[1]) < 0.1) && linesOf(way).some(({ a, b }) => h[0] > Math.min(a[0], b[0]) - 0.5 && h[0] < Math.max(a[0], b[0]) + 0.5 && h[1] > Math.min(a[1], b[1]) - 0.5 && h[1] < Math.max(a[1], b[1]) + 0.5));
      // Only on the short pieces at its ends and where it crosses a row.
      expect(covered.length, id).toBeLessThan(8);
    }
  });

  it('leave a pin to the side where it is', () => {
    const sided = item('sided', { size: [20, 20], pins: [pin('L', 'io', [1, 10], { side: 'left' }), pin('R', 'io', [19, 10], { side: 'right' })] });
    const items: Items = new Map([...catalogue, ['sided', sided]]);
    const p: Project = { ...build({ a: 'sided', b: 'sided' }, 'a.L-b.R'), way: 'square' };
    const way = waysOf(p, items).get('w1')!;
    expect(way[1]![0]).toBeLessThan(0);
    expect(way.at(-2)![0]).toBeGreaterThan(120);
    expect(across(p, items, 'w1', way)).toBe(0);
  });

  it('a new wire moves none of those before it, and one in another colour changes nothing', () => {
    const wires = 'u.D2-e.IO4 u.D3-e.IO5 u.A4-e.SDA u.A5-e.SCL';
    const before: Project = { ...build({ u: 'uno', e: 'esp' }, wires), way: 'square' };
    const old = waysOf(before, catalogue);
    const more: Project = { ...build({ u: 'uno', e: 'esp' }, `${wires} u.5V-e.5V`), way: 'square' };
    const now = waysOf({ ...more, items: before.items }, catalogue);
    for (const [id, way] of old) expect(now.get(id)).toEqual(way);
    const red = waysOf({ ...before, wires: before.wires.map((w) => ({ ...w, color: 'red' as const })) }, catalogue);
    expect([...red]).toEqual([...old]);
    // What was laid one by one is what comes out when the file is opened again.
    const fresh = waysOf({ ...more, items: more.items.map((i) => ({ ...i, at: [i.at[0] + 2540, i.at[1]] as Point })) }, catalogue);
    for (const [id, way] of now) expect(fresh.get(id)!.map(([x, y]) => [Math.round((x - 2540) * 100) / 100, Math.round(y * 100) / 100])).toEqual(way.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]));
  });

  it('follow a part while it is dragged, and only those at it', () => {
    const p: Project = { ...build({ u: 'uno', e: 'esp', r: 'resistor', l: 'led' }, 'u.D2-e.IO4 r.1-l.A'), way: 'square' };
    const before = waysOf(p, catalogue);
    const now: Project = { ...p, items: p.items.map((i) => (i.uid === 'e' ? { ...i, at: [120, 33] as Point } : i)) };
    const ways = waysWhile(p, now, catalogue, new Set(['e']));
    expect(ways.get('w2')).toEqual(before.get('w2'));
    expect(ways.get('w1')!.at(-1)).toEqual([121, 43]);
    expect(square(ways.get('w1')!)).toBe(true);
    // Nothing of that stays behind.
    expect([...waysOf(p, catalogue)]).toEqual([...before]);
  });

  it('look the same while a part is pulled far out of the desk as after it is let go', () => {
    const sided = item('sided', { size: [40, 20], pins: [pin('U', 'io', [20, 1], { side: 'top' })] });
    const items: Items = new Map([...catalogue, ['sided', sided]]);
    const p: Project = { ...build({ a: 'sided', r: 'resistor' }, 'a.U-r.1'), way: 'square' };
    for (const at of [[30, 190], [-260, 40], [700, -500]] as Point[]) {
      const now: Project = { ...p, items: p.items.map((i) => (i.uid === 'r' ? { ...i, at } : i)) };
      const way = waysWhile(p, now, items, new Set(['r'])).get('w1')!;
      // Up and away from the pin, and not through the part that it belongs to.
      expect(way[1]![1]).toBeLessThan(way[0]![1]);
      expect(way).toEqual(waysOf(now, items).get('w1'));
      // The same for a wire that is being drawn to this place.
      const draft = wayTo({ ...p, wires: [] }, items, ['a', 'U'], at);
      expect(draft[1]![1]).toBeLessThan(draft[0]![1]);
      expect(draft.at(-1)).toEqual(at);
    }
  });

  it('show the way to the pointer', () => {
    const p = build({ u: 'uno', e: 'esp' });
    const way = wayTo(p, catalogue, ['u', 'D2'], [80, 70]);
    expect([way[0], way.at(-1)]).toEqual([[1, 13], [80, 70]]);
    expect(square(way)).toBe(true);
    expect(wayTo(p, catalogue, ['u', 'D2'], ['e', 'IO4']).at(-1)).toEqual([101, 10]);
    expect(wayTo(p, catalogue, ['u', 'gone'], [0, 0])).toEqual([]);
  });

  it('things far apart still get their wires', () => {
    const p: Project = { ...build({ u: { item: 'uno', at: [0, 0] }, e: { item: 'esp', at: [90_000, 70_000] } }, 'u.D2-e.IO4'), way: 'square' };
    expect(square(waysOf(p, catalogue).get('w1')!)).toBe(true);
  });
});

/** A full desk: 200 parts in rows, 300 wires between neighbours and across. Also for the measurement in the notes. */
export function fullDesk(): Project {
  const items: Placed[] = Array.from({ length: 200 }, (_, i) => ({ uid: `p${i}`, item: ['uno', 'esp', 'led', 'resistor', 'sonar'][i % 5]!, at: [(i % 20) * 75, Math.floor(i / 20) * 70] as Point, rot: 0 as const }));
  const pinOf = (n: number, k: number) => [`p${n}`, catalogue.get(items[n]!.item)!.pins[k % catalogue.get(items[n]!.item)!.pins.length]!.id] as [string, string];
  const wires = Array.from({ length: 300 }, (_, i) => ({ id: `w${i}`, from: pinOf((i * 7) % 200, i), to: pinOf((i * 7 + [1, 20, 2, 21, 43, 5][i % 6]!) % 200, i + 3), color: 'green' as const }));
  return { ...emptyProject('full'), items, wires, way: 'square' };
}

describe('a desk with 300 wires and 200 parts', () => {
  it('is laid at once', () => {
    const p = fullDesk();
    waysOf(p, catalogue);
    const again: Project = { ...p, items: p.items.map((i) => ({ ...i, at: [i.at[0] + 1, i.at[1]] as Point })) };
    const start = performance.now();
    const ways = waysOf(again, catalogue);
    const took = performance.now() - start;
    expect(ways.size).toBe(300);
    for (const way of ways.values()) expect(square(way)).toBe(true);
    // Far more than it takes on any computer, so that a busy one does not fail here.
    expect(took).toBeLessThan(3000);
    console.log(`300 wires, 200 parts: ${took.toFixed(0)} ms`);
  });
});
