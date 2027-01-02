import { useEffect } from 'react';
import type { Placed } from '@coff/project';
import type { Run } from './run.ts';
import { withSaved } from './saved.ts';
import { app, edit, keepQuietly } from './store.ts';

// What boards and cards save while they run goes into the project, where the person wants that. It is no step that could be undone.

/** Milliseconds between two looks at what was saved. */
const OFTEN = 2000;

/** Writes down what the boards and cards of this desk saved, all the time and once more before it is over. */
export function useKept(run: Run | null, id: string): void {
  useEffect(() => {
    if (!run) return;
    const look = () => app().id === id && keepQuietly(withSaved(app().history.now, (uid) => run.saved(uid)));
    const timer = setInterval(look, OFTEN);
    window.addEventListener('coff:leaving', look);
    return () => {
      clearInterval(timer);
      window.removeEventListener('coff:leaving', look);
      look();
    };
  }, [run, id]);
}

/** Switches it on or off for one board or card. What is in the project stays there until somebody empties it. */
export function setKeeps(uid: string, on: boolean): void {
  const { now } = app().history;
  edit({ ...now, items: now.items.map((p) => (p.uid !== uid ? p : (({ keeps: _, ...rest }) => (on ? { ...rest, keeps: true as const } : rest))(p))) });
}

/** What the project keeps for one of them. */
type Lot = Pick<Placed, 'kept' | 'stored'>;

const withLot = (uid: string, lot: Lot) => {
  const { now } = app().history;
  keepQuietly({ ...now, items: now.items.map((p) => (p.uid === uid ? (({ kept: _, stored: __, ...rest }) => ({ ...rest, ...lot }))(p) : p)) });
};

/** As new: nothing in the board, and nothing in the project. Returns what was there, because undo does not bring it back. */
export function emptyKept(run: Run | null, uid: string): Lot {
  const { kept, stored } = app().history.now.items.find((p) => p.uid === uid) ?? {};
  run?.empty(uid);
  withLot(uid, {});
  return { ...(kept && { kept }), ...(stored && { stored }) };
}

/** Takes the emptying back. */
export function fillKept(run: Run | null, uid: string, lot: Lot): void {
  run?.giveBack(uid, lot.stored ?? lot.kept ?? []);
  withLot(uid, lot);
}
