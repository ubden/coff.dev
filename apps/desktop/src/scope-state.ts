import { LOGIC_PINS, type End, type Project, type Scope } from '@coff/project';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { NO_LEADS, type Leads } from './leads.ts';
import { app, keepQuietly } from './store.ts';

/** Settings of the oscilloscope and the logic analyzer. They live in the project, so that they are there again the next time. */

export type Change = { [K in keyof Scope]?: Scope[K] | undefined };

/** Without what is undefined. Undefined when nothing is left. */
function scopeWith(scope: Scope | undefined, change: Change): Scope | undefined {
  const kept = Object.entries({ ...scope, ...change }).filter(([, v]) => v !== undefined);
  return kept.length ? (Object.fromEntries(kept) as Scope) : undefined;
}

export function setScope(change: Change): void {
  const { scope: old, ...rest } = app().history.now;
  const scope = scopeWith(old, change);
  // It is no step: who takes back a wire does not want to lose the leads.
  keepQuietly(scope ? { ...rest, scope } : rest);
}

/** `done` false: a finger is still moving it. It becomes part of the project when it lets go. */
export type SetScope = (change: Change, done?: boolean) => void;

export function useScope(project: Project): [Scope, SetScope] {
  const [moving, setMoving] = useState<Change>({});
  const latest = useRef(moving);
  const scope = useMemo(() => scopeWith(project.scope, moving) ?? {}, [project.scope, moving]);
  const set: SetScope = (change, done = true) => {
    latest.current = done ? {} : { ...latest.current, ...change };
    setMoving(latest.current);
    if (done) setScope(change);
  };
  return [scope, set];
}

const same = (a: End, b: End): boolean => a[0] === b[0] && a[1] === b[1];

/** The leads of the meter as the project knows them. */
export function useLeads(project: Project): [Leads, (leads: Leads) => void] {
  const { leads, black } = project.scope ?? {};
  const now = useMemo((): Leads => (leads || black ? { red: NO_LEADS.red.map((_, i) => leads?.[i] ?? null), black: black ?? null } : NO_LEADS), [leads, black]);
  return [now, ({ red, black }) => setScope({ leads: red.some(Boolean) ? red : undefined, black: black ?? undefined })];
}

let analyzing = false;
const watching = new Set<() => void>();
const say = (to: boolean) => {
  analyzing = to;
  for (const w of watching) w();
};
const watch = (w: () => void) => {
  watching.add(w);
  return () => watching.delete(w);
};
/** Called by the logic analyzer: from then on a click on a pin gives it that pin. */
export function useAnalyzing(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    say(true);
    return () => say(false);
  }, [on]);
}

const NO_PINS: readonly End[] = [];
/** The pins of the logic analyzer that are still on the desk. */
export const lanesOf = (project: Project): readonly End[] => project.scope?.logic?.pins.filter(([uid]) => project.items.some((i) => i.uid === uid)) ?? NO_PINS;
/** The same while it is open. */
export function useLanes(project: Project): readonly End[] | undefined {
  const on = useSyncExternalStore(watch, () => analyzing);
  return useMemo(() => (on ? lanesOf(project) : undefined), [on, project.scope, project.items]);
}

/** Gives the logic analyzer these pins. */
export function setLanes(pins: readonly End[]): void {
  const logic = app().history.now.scope?.logic;
  setScope({ logic: { ...logic, pins: pins.slice(0, LOGIC_PINS) } });
}

/** Puts a pin into the logic analyzer, or takes it out again. The last one leaves when there is no room. */
export const touchLane = (pins: readonly End[], end: End): void => setLanes(pins.some((p) => same(p, end)) ? pins.filter((p) => !same(p, end)) : [...pins.slice(0, LOGIC_PINS - 1), end]);
