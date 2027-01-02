import { CHANNELS, type End, type Project } from '@coff/project';

/** Leads of the meter: which pins they sit on. */
export interface Leads {
  /** The place in the list is the colour, so taking one off does not repaint the others. */
  red: readonly (End | null)[];
  /** Nothing: measured against ground. */
  black: End | null;
}

export const NO_LEADS: Leads = { red: Array.from({ length: CHANNELS }, () => null), black: null };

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

/** As many wires as the meter has room for. */
const MOST = 4;

/** Puts the ammeter into a wire, or takes it out again. The first one leaves when there is no room. */
export const clampOn = (clamps: readonly string[], wire: string): string[] => (clamps.includes(wire) ? clamps.filter((c) => c !== wire) : [...clamps, wire].slice(-MOST));

/** Less than this is no current for an ammeter. */
export const LEAST = 5e-8;

/** Three digits: 1.2 A, 15 mA or 40 µA. */
export function ampsText(amps: number, number: (n: number) => string): string {
  const [size, unit] = amps >= 0.9995 ? [1, 'A'] : amps >= 0.9995e-3 ? [1e-3, 'mA'] : [1e-6, 'µA'];
  const n = amps / size;
  return n < 0.05 ? '0 mA' : `${number(Number(n.toPrecision(3)))} ${unit}`;
}
