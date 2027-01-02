/** How the window is shared between the program and the drawing. */

/** Below this width there is no room for both: they are two tabs. */
export const NARROW = 900;
/** A line of a program fits into this. */
export const LEAST = 460;
/** The drawing keeps at least this much. */
const STAGE = 380;
/** With this much beside the program, the values of a part stand next to the drawing. Otherwise below it. */
const BESIDE = 900;
const SHARE = 0.45;
/** What the ready blocks take beside the program. */
const BLOCKS = 340;

export interface Room {
  /** Part of the window that the program gets. */
  share: number;
  /** Part of the code window that problems, serial monitor and variables get. */
  dock: number;
  folded: boolean;
  /** Pixels of the letters. */
  letters: number;
  /** Keyboard of the computer that a board writes to. Missing: the American one. */
  keys?: 'us' | 'tr';
}

export const USUAL: Room = { share: SHARE, dock: 0.26, folded: false, letters: 14 };
export const LETTERS = [12, 13, 14, 16, 18, 20, 24] as const;

const between = (n: number, least: number, most: number): number => Math.max(least, Math.min(most, n));

export interface Plan {
  shape: 'tabs' | 'under' | 'beside';
  /** Pixels for the program. */
  code: number;
}

/** The blocks get their own place, so that the lines stay as wide as they were. In a small window they lie over the program. */
const moreFor = (width: number, blocks: boolean): number => (blocks && width >= LEAST + BLOCKS + STAGE ? BLOCKS : 0);

export function planOf(width: number, share: number, blocks = false): Plan {
  if (width < NARROW) return { shape: 'tabs', code: width };
  const more = moreFor(width, blocks);
  const code = Math.round(between(width * share, LEAST, Math.max(LEAST, width - STAGE - more)) + more);
  return { shape: width - code >= BESIDE ? 'beside' : 'under', code };
}

/** The share that puts the divider at a place. */
export function shareAt(x: number, width: number, blocks = false): number {
  const more = moreFor(width, blocks);
  return (planOf(width, (x - more) / width, blocks).code - more) / width;
}

/** Heights of the dock leave some lines of the program and some of the dock. */
export const dockAt = (part: number, height: number): number => between(part, Math.min(0.5, 120 / Math.max(1, height)), 0.75);

/** What was kept from the last time. Everything that makes no sense is as usual. */
export function readRoom(json: string | null): Room {
  try {
    const r = (JSON.parse(json ?? '{}') ?? {}) as Partial<Record<keyof Room, unknown>>;
    const number = (n: unknown, least: number, most: number, usual: number): number => (typeof n === 'number' && Number.isFinite(n) ? between(n, least, most) : usual);
    return { share: number(r.share, 0.15, 0.9, USUAL.share), dock: number(r.dock, 0.08, 0.75, USUAL.dock), folded: r.folded === true, letters: number(r.letters, LETTERS[0], LETTERS.at(-1)!, USUAL.letters), ...(r.keys === 'tr' && { keys: 'tr' }) };
  } catch {
    return USUAL;
  }
}
