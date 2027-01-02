import { useSyncExternalStore } from 'react';

/** Blocks that are not in the program: those that lie beside it for a while, and those that a person keeps for later. Both stay in this app. The program does not know about them, so nothing in it changes when somebody puts a block aside. */

export interface Loose {
  id: string;
  /** As it would stand in the program. */
  text: string;
  /** It is a value, not a line. */
  value?: true;
}
export interface Mine extends Loose {
  name: string;
  /** Of an Arduino program or of Python. */
  python?: true;
}

/** Programs, pieces beside each of them, pieces that are kept, letters in a piece. */
const MOST = { programs: 40, beside: 24, kept: 60, letters: 6000, name: 60 };
export const isTooLong = (text: string): boolean => text.length > MOST.letters;

const pieceIn = (raw: unknown): Loose | undefined => {
  const r = raw as Partial<Record<keyof Loose, unknown>> | null;
  return typeof r?.id === 'string' && r.id.length < 40 && typeof r.text === 'string' && r.text.trim() && !isTooLong(r.text) ? { id: r.id, text: r.text, ...(r.value === true && { value: true as const }) } : undefined;
};
const listIn = <T>(raw: unknown, most: number, one: (raw: unknown) => T | undefined): T[] => (Array.isArray(raw) ? raw.slice(0, most).flatMap((r) => one(r) ?? []) : []);
const parsed = (json: string | null): unknown => {
  try {
    return JSON.parse(json ?? 'null');
  } catch {
    return null;
  }
};

/** What was kept from the last time. Everything that makes no sense is left out. */
export function readLoose(json: string | null): Map<string, readonly Loose[]> {
  const raw = parsed(json);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return new Map();
  return new Map(Object.entries(raw).slice(-MOST.programs).flatMap(([key, list]) => {
    const all = listIn(list, MOST.beside, pieceIn);
    return all.length ? [[key, all] as const] : [];
  }));
}
export const readMine = (json: string | null): readonly Mine[] =>
  listIn(parsed(json), MOST.kept, (raw) => {
    const piece = pieceIn(raw);
    const { name, python } = (raw ?? {}) as Partial<Record<keyof Mine, unknown>>;
    return piece && typeof name === 'string' && name.trim() ? { ...piece, name: name.slice(0, MOST.name), ...(python === true && { python: true as const }) } : undefined;
  });

const [LOOSE, MINE] = ['coff.loose', 'coff.pieces'];
const kept = (key: string): string | null => globalThis.localStorage?.getItem(key) ?? null;
const NONE: readonly Loose[] = [];
let loose = readLoose(kept(LOOSE));
let mine = readMine(kept(MINE));
const listeners = new Set<() => void>();
function tell(key: string, what: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(what));
  } catch {
    // Storage can be full or switched off. Then it holds until the window is closed.
  }
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** `key`: the name of the program, as the editor knows it. */
export const looseOf = (key: string): readonly Loose[] => loose.get(key) ?? NONE;
export const useLoose = (key: string): readonly Loose[] => useSyncExternalStore(subscribe, () => looseOf(key), () => NONE);

/** False: there is no place for so many. */
export function setLoose(key: string, list: readonly Loose[]): boolean {
  if (list === looseOf(key)) return true;
  if (list.length > MOST.beside) return false;
  // The one that was used last stands last, and the first ones go when there are too many.
  const next = new Map(loose);
  next.delete(key);
  if (list.length) next.set(key, list);
  for (const old of next.keys()) if (next.size > MOST.programs) next.delete(old);
  loose = next;
  tell(LOOSE, Object.fromEntries(loose));
  return true;
}

export const useMine = (): readonly Mine[] => useSyncExternalStore(subscribe, () => mine, () => mine);
export const isFull = (): boolean => mine.length >= MOST.kept;
export function setMine(list: readonly Mine[]): void {
  mine = list.slice(0, MOST.kept);
  tell(MINE, mine);
}

let last = 0;
/** A name that no other piece has, also after the window was closed in between. */
export const newPiece = (): string => `${Date.now().toString(36)}${(last++).toString(36)}`;

// ---- Undo

/** A step that took a block out of the program and put it beside it, or the other way round. The undo of the editor only knows the program, so what lay beside it has to come along. */
interface Turn {
  key: string;
  before: string;
  after: string;
  came: readonly Loose[];
  went: readonly Loose[];
}
let turns: readonly Turn[] = [];

export function remember(key: string, before: string, after: string, was: readonly Loose[], now: readonly Loose[]): void {
  if (before === after) return;
  const same = (a: Loose) => (b: Loose) => a.id === b.id && a.text === b.text;
  const [came, went] = [now.filter((l) => !was.some(same(l))), was.filter((l) => !now.some(same(l)))];
  if (came.length || went.length) turns = [...turns, { key, before, after, came, went }].slice(-60);
}

/** The program went from one state to another by itself. When that was one of the steps above, back or again, its blocks go with it. */
export function follow(key: string, from: string, to: string): void {
  const back = turns.findLast((t) => t.key === key && t.before === to && t.after === from);
  const again = back ? undefined : turns.findLast((t) => t.key === key && t.before === from && t.after === to);
  const turn = back ?? again;
  if (!turn) return;
  const [out, into] = back ? [turn.came, turn.went] : [turn.went, turn.came];
  const left = looseOf(key).filter((l) => !out.some((o) => o.id === l.id));
  setLoose(key, [...left, ...into.filter((l) => !left.some((x) => x.id === l.id))]);
}
