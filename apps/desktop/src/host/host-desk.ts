import { CIRCUIT_FILE, readProject } from '@coff/project';
import { useSyncExternalStore } from 'react';
import { follow } from '../assistant/follow-desk.ts';
import { app, edit, setLook } from '../store.ts';
import { hearHost, host, tellHost } from './host.ts';
import { HostFile } from './host-file.ts';

const file = host && new HostFile(host.name, tellHost, () => app().items);
/** `waiting`: the editor has not told yet what is in the file. `none`: that is no circuit. `opening`: it is on its way to the desk. `open`: it was there, and when there is another one now, the person has opened that. */
type State = 'waiting' | 'none' | 'opening' | 'open';
let state: State = 'waiting';
const listeners = new Set<() => void>();
const become = (next: State): void => {
  state = next;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const hadFile = (): boolean => state === 'open';
export const useFile = (): State => useSyncExternalStore(subscribe, () => state, () => state);
/** Programs that the circuit in the file speaks of and that are missing. */
export const lostNow = (): readonly string[] => file!.lost();

/** Puts the circuit of the file back onto the desk. */
export async function backToFile(): Promise<void> {
  if (state === 'opening') return;
  become('opening');
  file!.again();
  let done = false;
  // What comes in while the parts are on their way may be the circuit that was missing.
  while (!done && file!.unread) done = await follow.open(file!);
  become(done ? 'open' : 'none');
}

/** Puts what is on the desk into the file. What was in there is one undo step away. */
export async function intoFile(): Promise<void> {
  const mine = app().history.now;
  await backToFile();
  if (hadFile()) edit(mine);
}

/** Nothing is lost when something else goes into this file. */
export function fileIsEmpty(): boolean {
  try {
    const { items, libraries, chips } = readProject(file!.text);
    return !items.length && !libraries?.length && !Object.keys(chips ?? {}).length;
  } catch {
    return false;
  }
}

/** Ties the desk to the file of the editor around this window. */
export function startHost(): void {
  // VS Code gives every window its own font and margins. We bring ours.
  document.getElementById('_defaultStyles')?.remove();
  hearHost((message) => {
    if (message.type === 'look') return setLook(message.look);
    file!.hear(message);
    again();
    if (message.type !== 'files') return;
    if (state === 'waiting' || state === 'none') void backToFile();
    else if (state === 'open') void follow.look();
  });
  // VS Code takes a tab away without a question. Whoever goes there leaves this window before, or uses the keys.
  const leave = () => void follow.flush();
  window.addEventListener('blur', leave);
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', leave);
  document.documentElement.addEventListener('mouseleave', leave);
  window.addEventListener('keydown', (e) => (e.ctrlKey || e.metaKey) && leave(), true);
  // The editor stops every link, and opens those to other pages in the browser. Those to our own screens are left to us.
  document.addEventListener('click', (e) => {
    const to = (e.target as Element | null)?.closest?.('a')?.getAttribute('href');
    if (to?.startsWith('#/') && !e.defaultPrevented) location.hash = to;
  });
  tellHost({ type: 'ready' });
  // Only a circuit with its programs as files has places to show mistakes at.
  if (host!.name === CIRCUIT_FILE) void import('./host-troubles.ts').then((m) => (again = m.watchTroubles(file!)));
}
/** Looks for mistakes once more, because the files may have other places now. */
let again = (): void => undefined;
