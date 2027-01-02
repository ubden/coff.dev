import type { Item } from '@coff/catalog';
import { expect, it } from 'vitest';
import { lampState, type PinState } from '../src/index.ts';

const board = { kind: 'board', pins: [] } as unknown as Item;
const shows = (signal: string, state: PinState | undefined) => lampState(board, signal, (name) => (name === 'power' ? { on: true } : state));

it('lights that shine while their pin is low are bright for the rest of the time', () => {
  expect(shows('pin-low:GP18', { on: false })).toMatchObject({ on: true, level: 1 });
  expect(shows('pin-low:GP18', { on: true })).toBeUndefined();
  expect(shows('pin-low:GP18', undefined)).toBeUndefined();
  // A pulse that is high for a quarter of the time. Brightness goes with the root of the time.
  expect(shows('pin-low:GP18', { on: true, level: 0.5 })!.level).toBeCloseTo(Math.sqrt(0.75));
  expect(shows('pin-low:GP18', { on: false, level: 0 })!.level).toBe(1);
  expect(shows('pin-low:GP18', { on: true, level: 1 })).toBeUndefined();
  expect(shows('pin:GP18', { on: true, level: 0.5 })!.level).toBe(0.5);
});
