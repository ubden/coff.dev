import type { Point } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { bent, fromWokwi, readWokwi, spotOf, toWokwi, waysOf, wokwiItems, type Project } from '../src/index.ts';
import { bendsFromSteps, stepsFor } from '../src/wokwi-ways.ts';
import { load } from './desk.ts';

const MM = 25.4 / 96;
const mm = (x: number, y: number): Point => [Math.round(x * MM * 1000) / 1000, Math.round(y * MM * 1000) / 1000];
const near = (points: readonly Point[]) => points.map((p) => [Math.round(p[0] * 20) / 20, Math.round(p[1] * 20) / 20]);

describe('corners of Wokwi wires', () => {
  it('go from the first pin, and behind the star from the second one', () => {
    // The example of their description: 10 down and 5 to the right, and from the other end 10 to the right and 15 up.
    const [from, to] = [mm(100, 100), mm(200, 300)];
    const way = bent(from, bendsFromSteps(['v10', 'h5', '*', 'v-15', 'h10'], from, to)!, to);
    const corners = near(way);
    expect(corners.slice(0, 2)).toEqual(near([mm(100, 100), mm(100, 110)]));
    expect(corners.slice(-3)).toEqual(near([mm(210, 285), mm(210, 300), mm(200, 300)]));
  });

  it('without steps a wire finds its way, and nonsense is left out', () => {
    for (const path of [[], ['*'], undefined, 'v10', ['$bb'], ['x5', 'hh', 7, null], Array(200).fill('v1')]) expect(bendsFromSteps(path, [0, 0], [40, 20])).toBeUndefined();
    expect(bendsFromSteps(['h1e999', 'v20'], [0, 0], [40, 20])).toBeDefined();
  });

  it('come out as they went in', () => {
    for (const bends of [['h', 10], ['v', 5, 12], ['h', 10, 30, 25, 6]] as const) {
      const way = bent([0, 0], bends, [40, 20]);
      const steps = stepsFor(way);
      expect(steps).toContain('*');
      expect(near(bent([0, 0], bendsFromSteps(steps, [0, 0], [40, 20])!, [40, 20]))).toEqual(near(way));
    }
    expect(stepsFor([[0, 0], [40, 0]])).toEqual([]);
  });

  const parts = [{ id: 'uno', type: 'wokwi-arduino-uno', top: 0, left: 0 }, { id: 'led1', type: 'wokwi-led', top: -120, left: 380, attrs: { color: 'red' } }, { id: 'r1', type: 'wokwi-resistor', top: 40, left: 400, attrs: { value: '220' } }];
  const open = (connections: unknown[]) => {
    const d = readWokwi(JSON.stringify({ version: 1, parts, connections }))!;
    const items = new Map(wokwiItems(d).map((id) => [id, load(id)]));
    return { items, project: fromWokwi(d, items).project };
  };

  it('a project of theirs keeps its corners there and back', () => {
    const { project, items } = open([['uno:13', 'led1:A', 'green', ['v-38.4', 'h192', '*', 'v19.2']], ['led1:C', 'uno:GND.1', 'black', []]]);
    expect(project.way).toBe('square');
    const [one, two] = project.wires;
    expect(two!.bends).toBeUndefined();
    const at = new Map(project.items.map((p) => [p.uid, p]));
    const [a, b] = [spotOf(at, items, one!.from)!.at, spotOf(at, items, one!.to)!.at];
    const way = bent(a, one!.bends!, b);
    expect(way[1]![0]).toBeCloseTo(a[0], 2);
    expect(way[1]![1]).toBeCloseTo(a[1] - 38.4 * MM, 2);
    const back = JSON.parse(toWokwi(project, items, () => false).files.get('diagram.json') as string) as { connections: [string, string, string, string[]][] };
    const steps = back.connections.find((c) => c[2] === 'green')![3];
    const again = fromWokwi(readWokwi(JSON.stringify(back))!, items).project;
    expect(steps.length).toBeGreaterThan(2);
    expect(near(waysOf(again, items).get(again.wires[0]!.id)!)).toEqual(near(waysOf(project, items).get(one!.id)!));
  });

  it('without corners it hangs its wires as before', () => {
    const { project } = open([['uno:13', 'led1:A', 'green', []], ['led1:C', 'uno:GND.1', 'black']]);
    expect(project.way).toBeUndefined();
    expect(project.wires.every((w) => !('bends' in w) && !('way' in w))).toBe(true);
  });

  it('wires that find their way themselves take it along, curves do not', () => {
    const { project, items } = open([['uno:13', 'r1:1', 'green', []]]);
    const steps = (p: Project) => (JSON.parse(toWokwi(p, items, () => false).files.get('diagram.json') as string) as { connections: unknown[][] }).connections[0]![3];
    expect(steps(project)).toEqual([]);
    expect(steps({ ...project, way: 'square' })).toContain('*');
  });
});
