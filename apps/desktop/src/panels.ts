import { useSyncExternalStore } from 'react';

// How the window is divided, apart from the code window, which has cm-room.ts. It is the same the next time.

export interface Panels {
  /** Pixels for the parts on the left and for the values on the right, and below the drawing. 0: as wide as usual. */
  shelf: number;
  info: number;
  low: number;
  /** The panel with the values is there. */
  values: boolean;
  /** Everything is large, for people far away from the screen. */
  big: boolean;
  /** Files of a program as a tree beside it. */
  tree: boolean;
  /** Part of the code window for the first of two files next to each other. */
  split: number;
  /** What the left side showed, and for which project. */
  side?: { id: string; side: 'parts' | 'program' | null; only: boolean };
}

export const USUAL_PANELS: Panels = { shelf: 0, info: 0, low: 0, values: true, big: false, tree: false, split: 0.5 };

/** Least and most pixels of a panel. */
export const SPAN = { shelf: [180, 460], info: [240, 560], low: [110, 620] } as const;

const between = (n: number, least: number, most: number): number => Math.max(least, Math.min(most, n));
export const spanOf = (name: keyof typeof SPAN, pixels: number): number => Math.round(between(pixels, SPAN[name][0], SPAN[name][1]));

/** What was kept from the last time. Everything that makes no sense is as usual. */
export function readPanels(json: string | null): Panels {
  try {
    const r = (JSON.parse(json ?? '{}') ?? {}) as Partial<Record<keyof Panels, unknown>>;
    const pixels = (name: keyof typeof SPAN): number => (typeof r[name] === 'number' && Number.isFinite(r[name]) && r[name] ? spanOf(name, r[name]) : 0);
    const was = r.side as Partial<NonNullable<Panels['side']>> | undefined;
    const side = was && typeof was.id === 'string' && (was.side === null || was.side === 'parts' || was.side === 'program') ? { id: was.id, side: was.side, only: was.only === true } : undefined;
    return { shelf: pixels('shelf'), info: pixels('info'), low: pixels('low'), values: r.values !== false, big: r.big === true, tree: r.tree === true, split: typeof r.split === 'number' && Number.isFinite(r.split) ? between(r.split, 0.2, 0.8) : 0.5, ...(side && { side }) };
  } catch {
    return USUAL_PANELS;
  }
}

const KEY = 'coff.panels';
const listeners = new Set<() => void>();
let panels = readPanels(globalThis.localStorage?.getItem(KEY) ?? null);

/** Large letters are a matter of the whole window, so the style asks the document. */
const dress = (): void => void (globalThis.document && (document.documentElement.dataset.size = panels.big ? 'big' : 'usual'));
dress();

export const panelsNow = (): Panels => panels;

export function setPanels(change: Partial<Panels>): void {
  panels = { ...panels, ...change };
  dress();
  try {
    localStorage.setItem(KEY, JSON.stringify(panels));
  } catch {
    // Storage can be full or switched off. Then it holds until the window is closed.
  }
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const usePanels = (): Panels => useSyncExternalStore(subscribe, () => panels, () => panels);
