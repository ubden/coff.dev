import type { AllHands, FolderBrought } from '@coff/project';
import { useSyncExternalStore } from 'react';
import { askedAddress } from './arrive.ts';

/** What became of a project of Wokwi, for the person to read. */
export interface Report {
  /** The desk it lies on. */
  id: string;
  brought: FolderBrought;
}

interface State {
  /** The window for an address is open, with these words in its field. `asked`: a link brought them. */
  address: { words: string; asked: boolean } | null;
  report: Report | null;
}

let state: State = { address: askedAddress === null ? null : { words: askedAddress, asked: true }, report: null };
const listeners = new Set<() => void>();
const set = (next: Partial<State>): void => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};

export const useArrivals = (): State =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );

// A page that is loaded again does not ask a second time.
if (askedAddress !== null) {
  const url = new URL(location.href);
  url.searchParams.delete('open');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export const askAddress = (): void => set({ address: { words: '', asked: false } });
export const closeAddress = (): void => set({ address: null });
export const showReport = (report: Report | null): void => set({ report });

const NONE: AllHands = new Map();
let first: { id: string; hands: AllHands } | undefined;
/** What the attributes of the other tool say about the world around the parts: how warm it is, where a knob stands. */
export const keepHands = (id: string, hands: AllHands): void => void (first = { id, hands });
export const firstHands = (id: string): AllHands => (first?.id === id ? first.hands : NONE);
