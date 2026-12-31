import type { Item } from '@coff/catalog';
import type { Placed, Project } from '@coff/project';
import { expect, it } from 'vitest';
import { closeUp } from '../src/close-up.ts';

const part = (category: Item['category'], width: number, height: number) => ({ category, size: [width, height] }) as unknown as Item;
const items = new Map([
  ['board', part('board', 70, 50)],
  ['bread', part('breadboard', 160, 55)],
  ['led', part('led', 6, 12)],
  ['motor', part('motor', 30, 25)],
  ['battery', part('power', 60, 60)],
]);
const desk = (...all: [item: string, x: number, y: number][]): Project => ({ format: 1, name: '', wires: [], items: all.map(([item, ...at], i): Placed => ({ uid: `u${i}`, item, at, rot: 0 })) });
const inside = ([x, y, w, h]: number[], [a, b, c, d]: number[]) => x! >= a! && y! >= b! && x! + w! <= a! + c! + 1e-6 && y! + h! <= b! + d! + 1e-6;

it('goes near the light and stays on the desk', () => {
  const whole = [0, 0, 260, 60] as [number, number, number, number];
  const box = closeUp(desk(['board', 0, 0], ['bread', 90, 0], ['led', 240, 20]), items, whole, 2)!;
  expect(box[2] / box[3]).toBeCloseTo(2);
  expect(box[2]).toBeLessThan(120);
  expect(inside([240, 20, 6, 12], box)).toBe(true);
  expect(box[0] + box[2]).toBeCloseTo(260);
});

it('keeps the whole desk where nothing would be gained', () => {
  expect(closeUp(desk(['bread', 0, 0]), items, [0, 0, 160, 55], 2)).toBeUndefined();
  expect(closeUp(desk(['bread', 0, 0], ['led', 5, 20], ['led', 150, 20]), items, [0, 0, 160, 55], 2)).toBeUndefined();
});

it('does not show a battery instead of a motor', () => {
  const whole = [0, 0, 300, 100] as [number, number, number, number];
  expect(closeUp(desk(['motor', 150, 30]), items, whole, 2)).toBeDefined();
  expect(closeUp(desk(['motor', 150, 30], ['battery', 182, 20]), items, whole, 2)).toBeUndefined();
});
