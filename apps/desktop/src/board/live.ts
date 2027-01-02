import { emptyProject } from '@coff/project';
import { link } from '../link.ts';
import { app, go, openProject } from '../store.ts';

// From the window for real boards to the desk, where the pins of a board are seen live.

let wanted: boolean | 'python' = false;

/** The desk shows how to connect a real board as soon as it is there. Without the board on it a new desk is opened: `id` is then the board that lies there. `python`: the real one has MicroPython. */
export async function watchLive(uid: string | undefined, id: string | undefined, python = false): Promise<void> {
  // A board that is on the line already needs no steps.
  wanted = link.phase !== 'waiting' && link.phase !== 'on' && (python ? 'python' : true);
  if (uid && app().history.now.items.some((i) => i.uid === uid)) go({ screen: 'desk' });
  else await openProject({ ...emptyProject(''), items: id ? [{ uid: 'u', item: id, at: [0, 0], rot: 0 }] : [] });
  for (const l of listeners) l();
}

/** Says once whether it should show that. */
export const takeLive = (): boolean | 'python' => {
  const was = wanted;
  wanted = false;
  return was;
};

const listeners = new Set<() => void>();
/** The window can also be open over the desk itself, which then hears of it here. */
export const onLive = (heard: () => void): (() => void) => {
  listeners.add(heard);
  return () => void listeners.delete(heard);
};
