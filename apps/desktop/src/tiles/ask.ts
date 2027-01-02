import { codeOf, fieldOf, namesFor as fitting, sites, type Blank, type Step, type Tile } from '@coff/tiles';
import { colorOf } from './TileView.tsx';
import { atOf, plainBlank, spotOf, type Sheet, type Spot } from './walk.ts';

/** A blank that somebody wants to fill in, and the step that does it. */
export interface Ask {
  sheet: Sheet;
  spot: Spot;
  tile: Tile;
  field: string;
  blank: Blank;
  /** What stands there, as a person writes it. */
  now: string;
  /** A value stands in a blank of another block: that blank, and its name. */
  around?: { tile: Tile; field: string; blank: Blank };
  /** The step, where it is another one than writing into the blank. */
  step?: (to: string) => Step;
}

/** What a press on this place asks for. Undefined: it is a block, and not something to type or to choose. */
export function askAt(sheet: Sheet, spot: Spot): Ask | undefined {
  const { tile: id, field, hollow } = atOf(spot);
  const site = sites(sheet.tree).get(id);
  if (!site || hollow) return undefined;
  const { tile, parent } = site;
  const name = field ?? plainBlank(sheet.tree, tile);
  const blank = name === undefined ? undefined : sheet.tree.kinds.get(tile.kind)?.blanks?.[name.split('.')[0]!];
  const now = name === undefined ? undefined : fieldOf(tile, name);
  if (!blank || !now || name === undefined) return undefined;
  const isWhole = blank.is === 'typed' && blank.as === 'code' && !tile.mouth && tile.fields.code === now;
  // Only a value that is nothing but this one blank goes as a whole: whoever picks another sign for `a < b` keeps the rest.
  const over = parent && site.field !== undefined && name === plainBlank(sheet.tree, tile) ? sheet.tree.kinds.get(parent.kind)?.blanks?.[site.field.split('.')[0]!] : undefined;
  return { sheet, spot, tile, field: name, blank, now: isWhole ? (codeOf(sheet.tree, id) ?? now.text) : now.text, ...(over && { around: { tile: parent!, field: site.field!, blank: over } }) };
}

/** The comment of a block. Nothing in it takes it away. */
export function askNote(sheet: Sheet, id: string, where?: 'above' | 'behind'): Ask | undefined {
  const tile = sites(sheet.tree).get(id)?.tile;
  if (!tile) return undefined;
  const note = tile.notes?.find((n) => (where ? n.where === where : n.where !== 'end'));
  const at = where ?? (note?.where === 'behind' ? 'behind' : 'above');
  return { sheet, spot: spotOf({ sheet: sheet.id, tile: id }), tile, field: '', blank: { is: 'typed', as: 'note', first: '' }, now: note?.text ?? '', step: (text) => ({ do: 'note', tile: id, where: at, text }) };
}
/** A whole block as the letters of the program. */
export function askText(sheet: Sheet, id: string): Ask | undefined {
  const [tile, text] = [sites(sheet.tree).get(id)?.tile, codeOf(sheet.tree, id)];
  return tile && text !== undefined ? { sheet, spot: spotOf({ sheet: sheet.id, tile: id }), tile, field: '', blank: { is: 'typed', as: 'code', first: '' }, now: text, step: (to) => ({ do: 'write', tile: id, text: to }) } : undefined;
}

/** The step that writes this into the blank. In a round blank `to` may be any value: then it takes the place of the number. */
export function fillWith({ tile, field, blank, around, step }: Ask, to: string): Step {
  if (step) return step(to);
  const isNumber = blank.is === 'typed' && blank.as === 'number';
  const isOther = around && ((isNumber && !/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(to.trim())) || (blank.is === 'name' && !/^\w+$/.test(to.trim())));
  return isOther ? { do: 'set', tile: around.tile.id, field: around.field, to } : { do: 'set', tile: tile.id, field, to };
}

/** The names for a blank, the nearest first. */
export const namesFor = ({ sheet, tile, blank }: Ask): string[] => fitting(sheet.tree, blank, tile.from).filter((n) => !/^(?:setup|loop)$/.test(n));

/** Three blanks next to each other that make one colour, with the letters they stand for. */
export function mixOf({ sheet, around }: Ask): { tile: Tile; fields: [string, string, string]; now: string } | undefined {
  if (!around) return undefined;
  const { tile } = around;
  const [r, g, b] = [['r', 'g', 'b'], ['red', 'green', 'blue']].find((names) => names.every((n) => Object.hasOwn(tile.fields, n))) ?? [];
  if (!r || !g || !b) return undefined;
  const numbers = [r, g, b].map((n) => Number(tile.fields[n]!.text));
  if (numbers.some((n) => !Number.isInteger(n) || n < 0 || n > 255) || !sheet) return undefined;
  return { tile, fields: [r, g, b], now: `#${numbers.map((n) => n.toString(16).padStart(2, '0')).join('')}` };
}

/** The colour that stands in the blank, and how the program writes another one. */
export function colorAsk(ask: Ask): { now: string; write: (color: string) => Step[] } | undefined {
  const mix = mixOf(ask);
  if (mix) return { now: mix.now, write: (c) => mix.fields.map((field, i) => ({ do: 'set', tile: mix.tile.id, field, to: String(parseInt(c.slice(1 + i * 2, 3 + i * 2), 16)) })) };
  const letters = ask.sheet.tree.text.slice(ask.tile.from, ask.tile.to);
  const now = colorOf(letters);
  if (!now || !ask.around) return undefined;
  const isText = ask.blank.is === 'typed' && ask.blank.as === 'text';
  return { now, write: (c) => [isText ? { do: 'set', tile: ask.tile.id, field: ask.field, to: c } : { do: 'set', tile: ask.around!.tile.id, field: ask.around!.field, to: `0x${c.slice(1).toUpperCase()}` }] };
}

/** The notes of two octaves with their numbers of swings in a second, as the tables for tone() have them. */
export const NOTES: readonly { tr: string; en: string; hz: number; black?: true }[] = [
  ['do', 'C4', 262], ['do♯', 'C♯4', 277], ['re', 'D4', 294], ['re♯', 'D♯4', 311], ['mi', 'E4', 330], ['fa', 'F4', 349], ['fa♯', 'F♯4', 370], ['sol', 'G4', 392], ['sol♯', 'G♯4', 415], ['la', 'A4', 440], ['la♯', 'A♯4', 466], ['si', 'B4', 494],
  ['do', 'C5', 523], ['do♯', 'C♯5', 554], ['re', 'D5', 587], ['re♯', 'D♯5', 622], ['mi', 'E5', 659], ['fa', 'F5', 698], ['fa♯', 'F♯5', 740], ['sol', 'G5', 784], ['sol♯', 'G♯5', 831], ['la', 'A5', 880], ['la♯', 'A♯5', 932], ['si', 'B5', 988], ['do', 'C6', 1047],
].map(([tr, en, hz]) => ({ tr: tr as string, en: en as string, hz: hz as number, ...(String(en).includes('♯') && { black: true as const }) }));
