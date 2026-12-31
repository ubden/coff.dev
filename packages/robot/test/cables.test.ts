import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { buildNets, type End, type Placed, type Project, type WireColor } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { cablesOf } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const load = (id: string, kind: 'boards/board' | 'parts/part'): Item => {
  const [folder, file] = kind.split('/') as [string, string];
  return JSON.parse(readFileSync(resolve(root, folder, id, `${file}.json`), 'utf8')) as Item;
};
const UNO = 'arduino/uno-r3';
const BED = 'generic/breadboard-400';
const SONAR = 'generic/hc-sr04';
const all = new Map([load(UNO, 'boards/board'), load(BED, 'parts/part'), load(SONAR, 'parts/part')].map((i) => [i.id, i]));
const at = (uid: string, item: string, x = 0, y = 0): Placed => ({ uid, item, at: [x, y], rot: 0 });
const wire = (id: string, from: string, to: string, color: WireColor = 'green') => ({ id, from: from.split(':') as unknown as End, to: to.split(':') as unknown as End, color });
const desk = (items: Placed[], ...wires: ReturnType<typeof wire>[]): Project => ({ format: 1, name: '', items, wires });
const seen = (...uids: string[]) => new Map<string, string | undefined>(uids.map((uid) => [uid, undefined]));
const ends = (all: ReturnType<typeof cablesOf>) => all.map((c) => `${c.from.join(':')} ${c.to.join(':')} ${c.color}`).sort();

describe('cables of a robot', () => {
  const board = at('u', UNO, 0, 200);
  const bed = at('bed', BED, 300, 0);
  const sonar = at('e', SONAR, 0, 0);

  it('are the wires between the items on it', () => {
    const project = desk([board, sonar, bed], wire('a', 'u:D3', 'e:Trig', 'blue'), wire('b', 'u:GND1', 'bed:a1', 'black'));
    expect(cablesOf(project, all, seen('u', 'e', 'bed'))).toEqual([
      { id: 'a', from: ['u', 'D3'], to: ['e', 'Trig'], color: 'blue' },
      { id: 'b', from: ['u', 'GND1'], to: ['bed', 'a1'], color: 'black' },
    ]);
  });
  it('leave out a wire to a pin that no longer exists', () => {
    expect(cablesOf(desk([board, sonar], wire('a', 'u:D99', 'e:Trig')), all, seen('u', 'e'))).toEqual([]);
  });

  it('go past a breadboard that has no place on it', () => {
    // The third wire of the last row ends on a pin that the board itself joins with its 5 V pin.
    const project = desk([board, sonar, bed], wire('a', 'u:D3', 'bed:a5', 'blue'), wire('b', 'bed:c5', 'e:Trig', 'blue'), wire('c', 'u:5V', 'bed:a9', 'red'), wire('d', 'bed:b9', 'e:VCC', 'red'), wire('e', 'bed:c9', 'u:IOREF', 'orange'));
    const cables = cablesOf(project, all, seen('u', 'e'));
    const nets = buildNets(project, all);
    for (const { from, to } of cables) expect(nets.of(...from)).toBe(nets.of(...to));
    expect(ends(cables)).toEqual(['u:5V e:VCC red', 'u:D3 e:Trig blue']);
  });
  it('take the shortest way past it and close no ring', () => {
    const two = at('f', SONAR, 100, 0);
    const project = desk([board, sonar, two, bed], wire('a', 'u:5V', 'bed:a9', 'red'), wire('b', 'bed:b9', 'e:VCC', 'red'), wire('c', 'bed:c9', 'f:VCC', 'red'));
    const place: Record<string, number> = { u: 0, e: 10, f: 15 };
    const cables = cablesOf(project, all, seen('u', 'e', 'f'), ([a], [b]) => Math.abs(place[a]! - place[b]!));
    expect(ends(cables)).toEqual(['e:VCC f:VCC red', 'u:5V e:VCC red']);
  });

  it('lead back to the breadboard that a sensor was plugged into', () => {
    // Its four pins stand in holes of one row of the breadboard.
    const { pins } = all.get(SONAR)!;
    const holes = all.get(BED)!.pins;
    const [a, b] = [pins[0]!, holes.find((p) => p.id === 'a10')!];
    const plugged = at('e', SONAR, 300 + b.at[0] - a.at[0], b.at[1] - a.at[1]);
    const project = desk([board, plugged, bed], wire('a', 'u:D3', 'bed:c11', 'blue'), wire('b', 'u:5V', 'bed:c10', 'red'));
    const cables = cablesOf(project, all, seen('u', 'e', 'bed'));
    expect(cables).toHaveLength(2 + 4);
    const own = ends(cables).filter((c) => c.startsWith('e:'));
    expect(own).toHaveLength(4);
    expect(own.find((c) => c.startsWith('e:VCC'))).toBe('e:VCC bed:a10 red');
    expect(own.find((c) => c.startsWith('e:GND'))).toMatch(/black$/);
    expect(own.find((c) => c.startsWith('e:Trig'))).toBe('e:Trig bed:a11 blue');
    // One that still stands on it needs none.
    expect(cablesOf(project, all, new Map([['u', undefined], ['bed', undefined], ['e', 'bed']]))).toHaveLength(2);
    // Without the breadboard the board and the sensor are joined.
    expect(ends(cablesOf(project, all, seen('u', 'e')))).toEqual(['u:5V e:VCC red', 'u:D3 e:Trig blue']);
  });
});
