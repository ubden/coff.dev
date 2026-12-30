import { itemLights } from '@coff/catalog';
import type { Device } from './device.ts';

/** The eye sees a light that is on for a quarter of the time about half as bright as one that is always on. */
export const seen = (share: number): number => Math.sqrt(Math.max(0, Math.min(1, share)));

/** Whether the supply of a part is on. Messages stop at one without. */
export const awake = ({ site }: Device): boolean => site.item.pins.some((p) => p.kind === 'supply' && (site.volts(p.id) ?? 0) > 2.5);

/** The names of the lights on a part, without "light:". */
export const lightNames = ({ site }: Device): string[] => itemLights(site.item, site.props).flatMap((l) => (l.signal?.startsWith('light:') ? l.signal.slice(6) : []));

/** The digits of a part from left to right, by how the names of their lights begin: "0", or "4:0" in a second block. */
export function digitsOf({ site }: Device): string[] {
  const all = itemLights(site.item, site.props).flatMap((l) => {
    const name = /^light:((?:\w+:)?\d+)a$/.exec(l.signal ?? '')?.[1];
    return name === undefined ? [] : [{ name, x: l.at[0] }];
  });
  return all.sort((a, b) => a.x - b.x).map((d) => d.name);
}

/** Columns and rows of the field of dots on a part. */
export function fieldOf(device: Device): { cols: number; rows: number } {
  let [cols, rows] = [0, 0];
  for (const name of lightNames(device)) {
    const [y, x] = name.split(',').map(Number);
    if (x === undefined || Number.isNaN(x)) continue;
    cols = Math.max(cols, x + 1);
    rows = Math.max(rows, y! + 1);
  }
  return { cols, rows };
}

/** Bars of a digit, in the order that most chips count them: bit 0 is the bar on top, bit 7 the point. */
export const BARS = 'abcdefg';
/** Which bit a light of a digit is: "3c" gives 2, "3dp" gives 7. */
export const barOf = (name: string): number => (name.endsWith('dp') ? 7 : BARS.indexOf(name.at(-1)!));
/** The digit that a light belongs to: "4:0" for "4:0c". */
export const digitOf = (name: string): string => name.slice(0, name.endsWith('dp') ? -2 : -1);
