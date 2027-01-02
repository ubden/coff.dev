import type { Drive, FindKind, GroundKind } from '@coff/project';
import { useSyncExternalStore } from 'react';
import type { Picked } from './plan.ts';

/** What the next press on the floor does. */
export type Tool = 'pick' | 'wall' | 'box' | 'ramp' | 'hill' | 'hollow' | 'flat' | 'track' | `on ${GroundKind}` | Spot;
/** Things that are put down with one press. */
export type Spot = 'lamp' | 'candle' | 'cube' | 'ball' | 'crate' | 'can' | 'goal' | 'target' | FindKind;

/** What the editor of the floor knows beside the project: the tool in the hand and what is picked. Nothing of it is saved. */
export interface Pen {
  on: boolean;
  tool: Tool;
  picks: readonly Picked[];
  /** The place where the robot starts is picked. */
  start: boolean;
  /** Everything stands on full centimetres. */
  grid: boolean;
  /** The round tool. */
  radius: number;
  tall: number;
  /** Width of a drawn line. */
  wide: number;
  /** An area gets the outline that the hand draws, no rectangle. */
  round: boolean;
}

const FIRST: Pen = { on: false, tool: 'pick', picks: [], start: false, grid: true, radius: 120, tall: 25, wide: 20, round: false };
let now = FIRST;
const listeners = new Set<() => void>();

export const pen = (): Pen => now;
export function setPen(change: Partial<Pen>): void {
  now = { ...now, ...change };
  for (const l of listeners) l();
}
export const closePen = (): void => setPen({ on: false, tool: 'pick', picks: [], start: false });
/** Picks these and nothing else. */
export const pickOnly = (picks: readonly Picked[], start = false): void => setPen({ picks, start });

const listen = (l: () => void) => (listeners.add(l), () => listeners.delete(l));
export const usePen = (): Pen => useSyncExternalStore(listen, pen);

/** What becomes undefined is as it was at first. */
export type SetDrive = (change: { [K in keyof Drive]?: Drive[K] | undefined }, name?: string) => void;
