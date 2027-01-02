import { readDrive, type Drive, type Things } from '@coff/project';
import { placeFor, PLACES } from '@coff/robot';
import { useSyncExternalStore } from 'react';
import { KINDS, ROOM } from './plan.ts';

// Floors of one's own: those that are kept on this computer, and a file with one of them.

const KEY = 'coff.floors';
export const FLOOR_FILE = '.coffplace';
/** More floors than this are never kept, and no file with one is bigger. */
const MOST = 60;
export const FILE_ROOM = 2_000_000;
const LETTERS = 60;
/** All corners of all lines together. Nobody draws as many, and sensors look at each of them many times a second. */
const CORNERS = 20_000;

export interface OwnFloor {
  name: string;
  /** The ready place whose room it is. */
  place: string;
  start?: NonNullable<Drive['start']>;
  things: Things;
}

const clean = (name: string): string => name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, LETTERS).trim();

const clamp = (v: number, most: number): number => Math.max(0, Math.min(most, v));

/** Nothing on a floor is smaller than nothing, or as tall as a house. */
function sane({ walls, stripes, lamps, cubes = [], goals = [], hills = [], targets = [] }: Things): boolean {
  const fits = (...sizes: number[]) => sizes.every((v) => v > 0 && v <= 20_000);
  return (
    walls.every(({ size, tall }) => fits(...size, tall)) &&
    stripes.every(({ width, points }) => fits(width) && points.length > 0) &&
    stripes.reduce((sum, { points }) => sum + points.length, 0) <= CORNERS &&
    lamps.every(({ candela }) => candela >= 0) &&
    [...cubes, ...goals, ...targets].every(({ size }) => fits(size)) &&
    targets.every(({ tall }) => fits(tall)) &&
    hills.every(({ radius, tall }) => fits(radius) && Math.abs(tall) <= 1000)
  );
}

/** Reads what may come from anywhere. Throws when it is something else. */
export function readFloor(data: unknown): OwnFloor {
  const fail = (): never => {
    throw new Error('structure');
  };
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return fail();
  const { name, place, start, things } = data as Record<string, unknown>;
  const title = typeof name === 'string' ? clean(name) : '';
  const drive = readDrive({ place, things, ...(start !== undefined && { start }) });
  if (!title || !drive.things || !PLACES.some((p) => p.id === drive.place)) return fail();
  if (KINDS.some((k) => (drive.things![k]?.length ?? 0) > ROOM[k]) || !sane(drive.things)) return fail();
  const [w, h] = placeFor({ place: drive.place }).size;
  const [x, y, turned] = drive.start ?? [0, 0, 0];
  return { name: title, place: drive.place, things: drive.things, ...(drive.start && { start: [clamp(x, w), clamp(y, h), turned % 360] as const }) };
}

/** A file with one floor. Throws when it is none, or broken, or too large. */
export async function openFloor(file: Blob): Promise<OwnFloor> {
  if (file.size > FILE_ROOM) throw new Error('structure');
  const data = JSON.parse((await file.text()).replace(/^\uFEFF/, '')) as { floor?: unknown } | null;
  return readFloor(data?.floor);
}

export const writeFloor = (floor: OwnFloor): string => `${JSON.stringify({ format: 1, floor }, null, 1)}\n`;
export const fileOfFloor = (floor: OwnFloor): string => `${floor.name.replace(/[\\/:*?"<>|]/g, ' ')}${FLOOR_FILE}`;

function stored(): readonly OwnFloor[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return !Array.isArray(list)
      ? []
      : list.slice(0, MOST).flatMap((f) => {
          try {
            return [readFloor(f)];
          } catch {
            return [];
          }
        });
  } catch {
    return [];
  }
}

let mine: readonly OwnFloor[] = globalThis.localStorage ? stored() : [];
const listeners = new Set<() => void>();
const tell = (next: readonly OwnFloor[]): void => {
  mine = next;
  for (const l of listeners) l();
};
globalThis.window?.addEventListener('storage', (e) => e.key === KEY && tell(stored()));

export const useFloors = (): readonly OwnFloor[] =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => mine,
  );

/** False when there is no room for them. */
function keepAll(next: readonly OwnFloor[]): boolean {
  try {
    if (next.length > MOST) return false;
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  tell(next);
  return true;
}

/** A name that no other floor has: "Yol", "Yol 2". */
export function freeName(name: string, taken: readonly string[]): string {
  const short = clean(name);
  for (let i = 1; ; i++) {
    const next = i > 1 ? `${short.slice(0, LETTERS - 4)} ${i}` : short;
    if (!taken.includes(next)) return next;
  }
}

/** Keeps a floor, over the one with the same name. */
export const keepFloor = (floor: OwnFloor): boolean => keepAll([floor, ...stored().filter((f) => f.name !== floor.name)]);
export const dropFloor = (name: string): boolean => keepAll(stored().filter((f) => f.name !== name));
