import type { End, Project } from '@coff/project';

/** Leads of the meter: which pins they sit on. */
export interface Leads {
  /** The place in the list is the colour, so taking one off does not repaint the others. */
  red: readonly (End | null)[];
  /** Nothing: measured against ground. */
  black: End | null;
}

export const NO_LEADS: Leads = { red: [null, null, null], black: null };

const same = (a: End | null, b: End): boolean => !!a && a[0] === b[0] && a[1] === b[1];

/** Puts a lead on a pin, or takes off the one that is there. The last one moves when all are used. */
export function touch(leads: Leads, end: End, black: boolean): Leads {
  if (black) return { red: leads.red.map((r) => (same(r, end) ? null : r)), black: same(leads.black, end) ? null : end };
  if (same(leads.black, end)) return { ...leads, black: null };
  const at = leads.red.findIndex((r) => same(r, end));
  const free = leads.red.indexOf(null);
  const place = at >= 0 ? at : free >= 0 ? free : leads.red.length - 1;
  return { ...leads, red: leads.red.map((r, i) => (i === place ? (at >= 0 ? null : end) : r)) };
}

/** Leads whose pins are still on the desk. */
export function onDesk(leads: Leads, project: Project): Leads {
  const there = (e: End | null) => (e && project.items.some((i) => i.uid === e[0]) ? e : null);
  return leads.red.every((e) => there(e) === e) && there(leads.black) === leads.black ? leads : { red: leads.red.map(there), black: there(leads.black) };
}

export const endsOf = (leads: Leads): End[] => [...leads.red, leads.black].filter((e): e is End => !!e);
