import { OWN } from '@coff/catalog';
import { CHIP_FILE, chipName, nameAmong, readChip, sameChip, stampOf, withChip, withoutChip, writeChip, zipChip, type ChipFiles, type Items, type NamedChip, type Project } from '@coff/project';
import { useReducer, useSyncExternalStore } from 'react';
import { itemsFor } from './chip-items.ts';
import { handOver } from './save.ts';
import { app, edit, say, useApp } from './store.ts';
import { CHIPS } from './texts-chips.ts';

// Chips of one's own in the app: those that are kept on this computer, and the one that is being written.

const KEY = 'coff.chips';
/** More chips than this are never kept. */
const MOST = 200;

interface Here {
  /** "My chips". */
  mine: readonly NamedChip[];
  /** Name of the chip in the project whose program is open. */
  open: string | null;
  /** The window for a new chip. */
  asking: boolean;
}

function stored(): NamedChip[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return !Array.isArray(list)
      ? []
      : list.slice(0, MOST).flatMap((c: { name?: unknown; chip?: unknown } | null) => {
          try {
            return typeof c?.name === 'string' ? [{ name: c.name, chip: readChip(c.name, c.chip) }] : [];
          } catch {
            return [];
          }
        });
  } catch {
    return [];
  }
}

let here: Here = { mine: stored(), open: null, asking: false };
const listeners = new Set<() => void>();
const set = (next: Partial<Here>): void => {
  here = { ...here, ...next };
  for (const l of listeners) l();
};
window.addEventListener('storage', (e) => e.key === KEY && set({ mine: stored() }));

export const useChips = (): Here =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => here,
  );

export const openChip = (name: string | null): void => (name === here.open ? undefined : set({ open: name }));
export const askChip = (asking: boolean): void => set({ asking });

/** The items with the chips of a project that is not on the desk. */
export function useItemsFor(project: Project | undefined): Items {
  const items = useApp((s) => s.items);
  const lang = useApp((s) => s.lang);
  const [, again] = useReducer((n: number) => n + 1, 0);
  return project?.chips ? itemsFor(items, project, lang, again) : items;
}

/** False when there is no room for them. */
function keepAll(mine: readonly NamedChip[]): boolean {
  try {
    if (mine.length > MOST) return false;
    localStorage.setItem(KEY, JSON.stringify(mine));
  } catch {
    return false;
  }
  set({ mine });
  return true;
}

/** Puts a chip into "My chips", over the one with the same name. */
export const keepChip = (named: NamedChip): boolean => keepAll([named, ...stored().filter((c) => c.name !== named.name)]);

/** Puts chips from a file into "My chips". Another one with the same name stays there, and the new one gets its own. */
export function keepNew(list: readonly NamedChip[]): boolean {
  const mine = stored();
  const fresh: NamedChip[] = [];
  for (const { name, chip } of list) {
    const all = [...fresh, ...mine];
    if (nameAmong(all, { name, chip }) === undefined) fresh.push({ name: all.some((c) => c.name === name) ? chipName(name, all.map((c) => c.name)) : name, chip });
  }
  return keepAll([...fresh, ...mine]);
}

export const dropChip = (name: string): boolean => keepAll(stored().filter((c) => c.name !== name));

/** Whether "My chips" has this very chip, an older one, or none. */
export function keptAs(mine: readonly NamedChip[], { name, chip }: NamedChip): 'same' | 'other' | undefined {
  const known = mine.find((c) => c.name === name);
  return known && (sameChip(known.chip, chip) ? 'same' : 'other');
}

let count = 0;
/** Puts a chip into the project on the desk. What is done next in the `group` is one undo step with it. */
export function bringToDesk(named: NamedChip): { id: string; name: string; group: string } | undefined {
  const made = withChip(app().history.now, named);
  if (!made) return void say(CHIPS.noRoom);
  const group = `chip.${++count}`;
  edit(made.project, group);
  return { id: OWN + made.name, name: made.name, group };
}

/** Takes a chip out of the project, with everything on the desk that is one. */
export function takeAway(name: string): void {
  if (here.open === name) openChip(null);
  edit(withoutChip(app().history.now, name));
}

export const saveChip = (named: NamedChip): void => handOver(new Blob([writeChip(named)], { type: 'application/json' }), named.name + CHIP_FILE);
export const saveZip = (named: NamedChip): void => handOver(new Blob([zipChip(named)], { type: 'application/zip' }), `${named.name}.zip`);

const DRAFTS = 'coff.chip-drafts';
function storedDrafts(): [string, string][] {
  try {
    const list = JSON.parse(localStorage.getItem(DRAFTS) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((d): d is [string, string] => Array.isArray(d) && d.length === 2 && d.every((x) => typeof x === 'string')) : [];
  } catch {
    return [];
  }
}
const drafts = new Map(storedDrafts());
/** A description with a mistake, by project and chip. A project cannot hold it, so it waits here until it is right, also over a new start. */
export const draftOf = (key: string): string | undefined => drafts.get(key);
export function keepDraft(key: string, text: string | undefined): void {
  if (text === drafts.get(key)) return;
  // Another window may have kept one in the meantime.
  const others = storedDrafts().filter(([k]) => k !== key);
  if (text === undefined) drafts.delete(key);
  else drafts.set(key, text);
  try {
    localStorage.setItem(DRAFTS, JSON.stringify([...others, ...(text === undefined ? [] : [[key, text]])].slice(-20)));
  } catch {
    // There is no room. It stays until the window is closed.
  }
}

/** Another word for every other content of a chip. */
export const chipKey = ({ name, chip }: { name: string; chip: ChipFiles }): string => `${name}.${stampOf(chip)}`;
