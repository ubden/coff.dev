import { itemLights, type Item } from '@coff/catalog';
import { ledsOf, litFrom, readLight, type Placed, type Solved } from '@coff/project';
import { bars14 } from './libraries/glow-letters.ts';
import type { Rig } from './rig.ts';

/** A light as an eye sees it: how strong, and its color where it can have several. */
interface Light {
  strong: number;
  color?: number | undefined;
}

/** What a field of digits or dots shows. */
export interface Shown {
  /** Digits from left to right: what each can be read as, the usual sign first, and whether its point is lit. */
  digits?: { signs: string; point: boolean }[];
  /** `half`: one of its two dots stays dark. */
  colon?: boolean | 'half';
  /** Rows of a field of dots from the top: `#` for a light, its letter where it has a color, `.` for a dark one. */
  rows?: string[];
}

/** A light with less than this share of the brightest one is a faint glow beside it, which nobody reads. */
const FAINT = 0.05;
const LIT_LEVEL = 0.01;

/** Signs of seven bars, `a` on top is bit 0. Some pictures stand for two signs, and some signs have two pictures. */
const SEVEN = new Map<number, string>([
  [0x00, ' '], [0x3f, '0OD'], [0x06, '1Il'], [0x30, '1Il'], [0x5b, '2Z'], [0x4f, '3'], [0x66, '4'], [0x6d, '5S'], [0x7d, '6G'], [0x7c, 'b6'], [0x07, '7'], [0x27, '7'], [0x7f, '8B'], [0x6f, '9gq'], [0x67, 'q9'],
  [0x77, 'AR'], [0x39, 'C['], [0x58, 'c'], [0x5e, 'd'], [0x79, 'E'], [0x7b, 'e'], [0x71, 'F'], [0x3d, 'G'], [0x76, 'HKX'], [0x74, 'h'], [0x10, 'i'], [0x04, 'i'], [0x1e, 'J'], [0x0e, 'J'], [0x38, 'L'], [0x54, 'n'], [0x37, 'NM'],
  [0x5c, 'o'], [0x63, '°*'], [0x73, 'P'], [0x50, 'r'], [0x78, 't'], [0x3e, 'UV'], [0x1c, 'uv'], [0x6e, 'yY'], [0x40, '-'], [0x08, '_'], [0x48, '='], [0x0f, ']'], [0x02, "'"], [0x20, "'"], [0x22, '"'], [0x53, '?'],
]);
const BARS7 = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
const BARS14 = ['a', 'b', 'c', 'd', 'e', 'f', 'g1', 'g2', 'h', 'j', 'k', 'l', 'm', 'n'];
let fourteen: Map<number, string> | undefined;
/** The signs of fourteen bars, from the letters that the displays of Adafruit use. */
const signs14 = (bits: number): string | undefined => {
  if (!fourteen) {
    fourteen = new Map();
    for (let c = 32; c < 127; c++) {
      const own = bars14(c) & 0x3fff;
      if (c === 32 || own) fourteen.set(own, (fourteen.get(own) ?? '') + String.fromCharCode(c));
    }
  }
  return fourteen.get(bits);
};

/** The lights of an item by the names in its drawing. `undefined` for one that nothing works out. */
function eye(rig: Rig, { uid }: Placed, item: Item, seen: Solved): (name: string) => Light | undefined {
  const device = rig.wiring.device(uid);
  const asleep = device ? undefined : rig.wiring.part(uid);
  const wired = ledsOf(item).length > 0;
  return (name) => {
    const glow = device?.light(name) ?? (asleep?.light(name) && { level: 0 });
    if (glow) return { strong: glow.level > LIT_LEVEL ? glow.level : 0, color: glow.color };
    const light = wired ? readLight((key) => seen.light(uid, key), name) : undefined;
    return light && { strong: light.amps > litFrom(item) ? light.amps : 0, color: light.parts && mixed(light.parts) };
  };
}

/** What the eye makes of two or three colors in one lens. */
export function mixed(parts: readonly number[]): number {
  const most = Math.max(...parts);
  return most > 0 ? parts.reduce((color, p) => color * 256 + Math.round(Math.sqrt(Math.max(0, p) / most) * 255), 0) : 0;
}

/** A letter for the color of a light: red, green, blue, yellow, cyan, magenta or white. */
function letterOf(color: number | undefined): string {
  if (color === undefined) return '#';
  const parts = [color >> 16, (color >> 8) & 255, color & 255];
  const most = Math.max(...parts);
  const [r, g, b] = parts.map((p) => p > most / 2);
  return r ? (g ? (b ? 'W' : 'Y') : b ? 'M' : 'R') : g ? (b ? 'C' : 'G') : 'B';
}

interface Plan {
  /** The digits from left to right, each with the names of its bars. */
  digits: { bars: string[]; point?: string }[];
  colon: string[];
  dots: (string | undefined)[][];
}
const plans = new WeakMap<Item, Plan>();

/** Where the lights of an item stand, as digits or as dots. */
function planOf(item: Item, props: Placed['props']): Plan {
  const known = plans.get(item);
  if (known) return known;
  const plan: Plan = { digits: [], colon: [], dots: [] };
  const groups = new Map<string, { x: number; names: Map<string, string> }>();
  for (const { signal, at } of itemLights(item, props)) {
    const name = signal?.replace(/^(light|pin):/, '');
    if (!name || name === signal) continue;
    const dot = /^(\d+),(\d+)$/.exec(name);
    // "0a" and "4:0a" on most parts, "a1" where each bar has a leg of its own, "a" on a single digit.
    const bar = /^((?:\w+:)?\d+)([a-n][12]?|dp)$/.exec(name);
    const leg = bar ? undefined : /^([a-g]|DP)(\d?)$/.exec(name);
    if (dot) (plan.dots[Number(dot[1])] ??= [])[Number(dot[2])] = name;
    else if (name.startsWith('colon')) plan.colon.push(name);
    else if (bar || leg) {
      const [digit, part] = bar ? [bar[1]!, bar[2]!] : [leg![2]!, leg![1]!.toLowerCase()];
      const group = groups.get(digit) ?? { x: Infinity, names: new Map() };
      group.x = Math.min(group.x, at[0]);
      group.names.set(part, name);
      groups.set(digit, group);
    }
  }
  for (const { names } of [...groups.values()].sort((a, b) => a.x - b.x)) {
    const order = names.has('g1') ? BARS14 : BARS7;
    if (order.some((b) => !names.has(b))) continue;
    plan.digits.push({ bars: order.map((b) => names.get(b)!), ...(names.has('dp') && { point: names.get('dp')! }) });
  }
  plans.set(item, plan);
  return plan;
}

/** What stands on a display of bars or dots. Nothing for an item that has neither. */
export function shownOn(rig: Rig, placed: Placed, item: Item, seen: Solved): Shown | undefined {
  const plan = planOf(item, placed.props);
  if (!plan.digits.length && !plan.dots.length) return undefined;
  const look = eye(rig, placed, item, seen);
  const all = new Map([...plan.digits.flatMap((d) => [...d.bars, ...(d.point === undefined ? [] : [d.point])]), ...plan.colon, ...plan.dots.flat()].map((name) => [name!, look(name!)]));
  if ([...all.values()].every((l) => l === undefined)) return undefined;
  const faint = FAINT * Math.max(...[...all.values()].map((l) => l?.strong ?? 0));
  const on = (name: string | undefined): boolean => name !== undefined && (all.get(name)?.strong ?? 0) > faint;
  return {
    ...(plan.digits.length && {
      digits: plan.digits.map(({ bars, point }) => {
        const bits = bars.reduce((sum, name, i) => sum | (on(name) ? 1 << i : 0), 0);
        return { signs: (bars.length === 14 ? signs14(bits) : SEVEN.get(bits)) ?? '?', point: on(point) };
      }),
    }),
    ...(plan.colon.length && { colon: plan.colon.every(on) || (plan.colon.some(on) && 'half') }),
    ...(plan.dots.length && { rows: plan.dots.map((row) => Array.from(row, (name) => (on(name) ? letterOf(all.get(name!)?.color) : '.')).join('')) }),
  };
}

/** Digits as a text: `12:34`, `3.14`. The colon stands in the middle, `12·34` has only one of its dots. */
export function asText({ digits = [], colon }: Shown): string {
  return digits.map((d, i) => `${colon && i * 2 === digits.length ? (colon === 'half' ? '·' : ':') : ''}${d.signs[0]}${d.point ? '.' : ''}`).join('');
}

/** Whether a display shows this text. Dark digits at the edges may be left out, large and small letters are the same. */
export function reads({ digits = [], colon }: Shown, text: string): boolean {
  const cells: { sign: string; point: boolean; colon: boolean }[] = [];
  for (const c of text) {
    const last = cells.at(-1);
    if (c === '.' && last && !last.point) last.point = true;
    else if (c === ':' && last) last.colon = true;
    else cells.push({ sign: c === '.' ? ' ' : c, point: c === '.', colon: false });
  }
  const fits = (from: number): boolean =>
    digits.every((d, i) => {
      const cell = cells[i - from] ?? { sign: ' ', point: false, colon: false };
      return d.point === cell.point && ((i + 1) * 2 === digits.length && (colon ?? false)) === cell.colon && (d.signs.includes(cell.sign) || d.signs.toLowerCase().includes(cell.sign.toLowerCase()));
    });
  for (let from = 0; from + cells.length <= digits.length; from++) if (fits(from)) return true;
  return false;
}

/** Whether a field of dots shows this picture. `#` is any color, a dark one may be a dot or a space. */
export const sameRows = (rows: readonly string[], want: readonly string[]): boolean =>
  rows.length === want.length && rows.every((row, y) => [...row].every((c, x) => (c === '.') === /^[. ]?$/.test(want[y]![x] ?? '') && (c === '.' || want[y]![x] === '#' || want[y]![x] === c)) && want[y]!.length <= row.length);

/** Names of the single lights that an item shows as digits or dots. They are told in one go. */
export const lightsInFields = (item: Item, props: Placed['props']): ReadonlySet<string> => {
  const plan = planOf(item, props);
  return new Set([...plan.digits.flatMap((d) => [...d.bars, ...(d.point === undefined ? [] : [d.point])]), ...plan.colon, ...plan.dots.flat().filter((n) => n !== undefined)]);
};
