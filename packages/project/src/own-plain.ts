import { chipSides } from './own-form.ts';
import { readJson, writeJson } from './own-json.ts';

// The documented form of chip.json knows less than ours: names in one language, one list of pins, and sliders as the only
// controls. A file for other tools has these fields in that form. What they were stands beside them under "coff", so that
// nothing is lost on the way back.

type Json = Record<string, unknown>;
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const FIELDS = ['name', 'pins', 'controls'] as const;

const oneWord = (v: unknown): unknown => (isJson(v) ? (v.en ?? v.tr) : v);

/** Down the left side, then up the right one. */
function oneList(pins: unknown): unknown {
  if (!isJson(pins)) return pins;
  const { left, right, top, bottom } = chipSides(pins);
  const [down, up] = [[...left, ...bottom], [...right, ...top]];
  const n = Math.max(down.length, up.length);
  const full = (list: string[]) => [...list, ...Array<string>(n - list.length).fill('')];
  return [...full(down), ...full(up).reverse()];
}

function asSlider(control: unknown): unknown {
  if (!isJson(control)) return control;
  const { options, ...c } = control;
  if (c.label !== undefined) c.label = oneWord(c.label);
  if (c.type !== 'switch' && c.type !== 'choice') return c;
  const values = Array.isArray(options) ? options.map((o, i) => (isJson(o) && typeof o.value === 'number' ? o.value : i)) : [0, 1];
  return { ...c, type: 'range', min: Math.min(...values), max: Math.max(...values), step: 1 };
}

const plain = (key: (typeof FIELDS)[number], v: unknown): unknown => (key === 'name' ? oneWord(v) : key === 'pins' ? oneList(v) : Array.isArray(v) ? v.map(asSlider) : v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A description as other tools read it. One that they can read already stays as it is, letter by letter. */
export function plainChip(description: string): string {
  const read = readJson(description);
  if (!('at' in read) || !isJson(read.value)) return description;
  const d = read.value;
  const ours = FIELDS.filter((key) => d[key] !== undefined && !same(plain(key, d[key]), d[key]));
  if (!ours.length) return description;
  return `${writeJson({ ...d, ...Object.fromEntries(ours.map((key) => [key, plain(key, d[key])])), coff: Object.fromEntries(ours.map((key) => [key, d[key]])) })}\n`;
}

/** The way back. A field that somebody changed in the plain form counts as it stands there. */
export function fullChip(description: string): string {
  const read = readJson(description);
  if (!('at' in read) || !isJson(read.value) || !isJson(read.value.coff)) return description;
  const { coff, ...d } = read.value;
  for (const key of FIELDS) if (coff[key] !== undefined && same(plain(key, coff[key]), d[key])) d[key] = coff[key];
  return `${writeJson(d)}\n`;
}
