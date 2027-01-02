import type { Project } from '@coff/project';
import { Far, Watch, type Asked } from '@coff/sketch';
import { useSyncExternalStore } from 'react';
import { leaveDevice } from './home.ts';
import { carrier } from './net-carrier.ts';
import { Served, type Apology } from './net-served.ts';
import type { Run } from './run.ts';
import { ask, installed } from './shell.ts';
import { WireError, wires, type WireTrouble } from './wires.ts';

/** The ways between the network of the lab and the real world. All of them are shut until the person opens one. */

/** The one way of this window to the internet. Another project on the desk finds it shut. */
export const far = new Far(carrier());
// What an earlier page of this window opened belongs to nobody any more.
if (installed()) void ask('net_rest').catch(() => undefined);

export type NetTab = 'who' | 'packets' | 'internet' | 'page' | 'device';
interface State {
  /** The window of the network is open. */
  open: boolean;
  tab: NetTab;
  /** The board whose page stands behind a door of this computer. */
  served: Served | null;
  /** A door is being opened. */
  opening: boolean;
  /** Why there is none. */
  trouble: WireTrouble | null;
}

const START: State = { open: false, tab: 'who', served: null, opening: false, trouble: null };
let state = START;
const listeners = new Set<() => void>();
const set = (next: Partial<State>): void => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};
export const useWays = (): State =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );

export const openNetwork = (open: boolean, tab: NetTab = state.tab): void => void ((open !== state.open || tab !== state.tab) && set({ open, tab }));

/** Counts the projects that were on the desk. */
let desks = 0;
/** Another project is on the desk: whatever was allowed to the last one is over. */
export function shutWays(): void {
  desks++;
  far.forget();
  closeDoor();
  leaveDevice();
  set(START);
}

/** Lets the circuit know of the ways, and has everything written down that goes through its air. */
export function hitch(run: Run): void {
  const { net } = run;
  net.far = far;
  net.watch ??= new Watch(net.clock);
}

/** Opens or shuts the way to the internet. Only a click of the person comes here. */
export function setInternet(on: boolean): void {
  far.on = on;
  if (on) far.opened();
  far.version++;
  set({});
}

/** What runs in a project, without where its parts stand. */
const programs = (p: Project): string => JSON.stringify([p.libraries, p.items.flatMap((i) => (i.code !== undefined || i.files || i.stored ? [[i.uid, i.item, i.language, i.code, i.files, i.stored]] : []))]);
/**
 * An assistant changes the project. The person opened the ways for the programs as they were, so new ones find them shut
 * until the person has read them. Says whether something was open.
 */
export function shutForNew(before: Project, after: Project): boolean {
  if ((!far.on && !far.byHand.size) || programs(before) === programs(after)) return false;
  far.byHand.clear();
  setInternet(false);
  return true;
}

/** Programs write addresses in the home network in different ways. This is how the list has them. */
export const keyOf = (a: Pick<Asked, 'host' | 'port'>): string => `${a.host}:${a.port}`;

/** Allows one address in the home network. The installed program has the system ask once more. */
export async function allowHome(host: string, port: number, turkish: boolean): Promise<boolean> {
  const desk = desks;
  const yes = (await wires()?.allow(host, port, turkish).catch(() => false)) ?? true;
  // Another project may be on the desk by now.
  if (!yes || desk !== desks) return false;
  far.byHand.add(`${host}:${port}`);
  far.opened();
  set({});
  return true;
}
export function forbidHome(key: string): void {
  far.byHand.delete(key);
  far.version++;
  set({});
}

// ---- The page of a board in the browser of this computer

export function closeDoor(): void {
  state.served?.close();
  if (state.served || state.trouble || state.opening) set({ served: null, trouble: null, opening: false });
}

let turn = 0;
/** `lan`: also for others in the same network. The system asks the person about that. */
export async function openDoor(run: Run, uid: string, lan: boolean, turkish: boolean, say: Apology, name: string): Promise<void> {
  const lines = wires();
  if (!lines || state.opening) return;
  closeDoor();
  const mine = ++turn;
  set({ opening: true });
  const served = new Served(run, uid, lan, say, name);
  try {
    const door = await lines.serve(lan, turkish, served.hear);
    if (door) served.opened(door);
    if (!door || mine !== turn || !state.opening) return served.close(), set({ opening: mine === turn ? false : state.opening });
    set({ served, opening: false });
  } catch (e) {
    served.close();
    set({ opening: false, trouble: e instanceof WireError ? e.why : 'failed' });
  }
}
