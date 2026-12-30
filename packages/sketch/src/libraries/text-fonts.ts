import { FACES, letterIn } from './faces.ts';
import { FONT } from './font.ts';
import { drawn } from './strokes.ts';

/**
 * A font of U8g2 by its name. The dots of those fonts have licences of their own, so only their names and
 * sizes are known here. Small letters come from the classic 5x7 font, big ones from our own faces.
 */
export interface Letters {
  name: string;
  /** Height of a capital letter in dots. */
  tall: number;
  /** Dots from one letter to the next. Without it every letter is as wide as it needs. */
  cell?: number | undefined;
  /** Narrower or wider than the classic letters. */
  narrow: number;
  /** f: 32 to 255, r: 32 to 127, n: digits and what belongs to a date, e: also ş, ğ, ı and others, s: small pictures. */
  set: 'f' | 'r' | 'n' | 'e' | 's';
}

/** A letter as rectangles: from the left edge and up from the line on which it stands. */
export interface Glyph {
  width: number;
  boxes: [x: number, up: number, w: number, h: number][];
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const ALL = 'tf tr te tn mf mr me mn';
const MOST = 'tf tr tn mf mr mn';
const FEW = 'tf tr tn';
const EXTENDED = 'tf tr te tn';
const FIXED = 'mf mr mn';

export const FONTS: ReadonlyMap<string, Letters> = new Map<string, Letters>();

/** Fonts with the same end of their names. `sizes`: name, height of a capital letter and width of the cell, where all letters are equally wide. */
function family(names: string, versions: string, sizes: Record<string, number | [tall: number, cell: number]>, narrow = 1): void {
  for (const begin of names.split(' '))
    for (const [size, is] of Object.entries(sizes))
      for (const version of versions.split(' ')) {
        const name = `u8g2_font_${begin}${size}_${version}`;
        const [tall, cell] = typeof is === 'number' ? [is, undefined] : is;
        (FONTS as Map<string, Letters>).set(name, { name, tall, cell, narrow, set: version[1] as Letters['set'] });
      }
}
/** The same number as size and as height. */
const equal = (...sizes: number[]): Record<string, number> => Object.fromEntries(sizes.map((n) => [n, n]));
const square = (sizes: Record<string, number>): Record<string, [number, number]> => Object.fromEntries(Object.entries(sizes).map(([n, tall]) => [n, [tall, Math.round(tall * 0.8)]]));

// The heights are those of the font list in the wiki of U8g2.
family('', MOST, { '4x6': [5, 4], '5x7': [6, 5], '5x8': [6, 5], '6x10': [7, 6], '6x13B': [9, 6], '6x13O': [9, 6], '7x13B': [9, 7], '7x13O': [9, 7], '7x14': [10, 7], '7x14B': [10, 7], '8x13B': [10, 8], '8x13O': [9, 8], '9x15B': [10, 9], '9x18': [10, 9], '9x18B': [10, 9] });
family('', ALL, { '6x12': [7, 6], '6x13': [9, 6], '7x13': [9, 7], '8x13': [9, 8], '9x15': [10, 9], '10x20': [13, 10], tom_thumb_4x6: [5, 4] });
family('', EXTENDED, { unifont: [10, 8] });
family('', 'tf tr hf hr', { u8glib_4: 4 });
family('', 'tr tn mr mn', { micro: [5, 4] });
family('profont', MOST, { 10: [6, 5], 11: [7, 6], 12: [8, 6], 15: [9, 7], 17: [11, 9], 22: [14, 12], 29: [19, 16] });
family('courB', FEW, { '08': [6, 5], 10: [9, 6], 12: [10, 7], 14: [11, 9], 18: [15, 11], 24: [20, 15] });
family('courR', FEW, { '08': [6, 5], 10: [9, 6], 12: [10, 7], 14: [11, 9], 18: [14, 11], 24: [19, 15] });
family('helvB helvR', EXTENDED, { '08': 8, 10: 11, 12: 12, 14: 14, 18: 19, 24: 25 });
family('ncenB ncenR', EXTENDED, { '08': 8, 10: 11, 12: 12, 14: 14, 18: 18, 24: 25 });
family('timB timR', FEW, { '08': 7, 10: 10, 12: 11, 14: 13, 18: 17, 24: 23 });
family('luBS luRS luIS luBIS', EXTENDED, { '08': 8, 10: 10, 12: 12, 14: 14, 18: 18, 19: 19, 24: 25 });
family('lubB lubR lubI lubBI', EXTENDED, { '08': 9, 10: 10, 12: 13, 14: 15, 18: 18, 19: 19, 24: 25 });
family('fub fur', FEW, equal(11, 14, 17, 20, 25, 30, 35, 42));
family('fub', 'tn', { 49: 50 });
family('fur', 'tn', equal(49));
family('logisoso', FEW, equal(16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 38, 42, 46, 50, 54, 58), 0.75);
family('logisoso', 'tn', equal(62, 78, 92), 0.75);
family('inb', FIXED, square(equal(16, 19, 21, 24, 27, 30, 33, 38, 42, 46, 49, 53)));
family('inb', 'mn', square(equal(57, 63)));
family('inr', FIXED, square({ ...equal(16, 19, 27, 30, 33, 42, 46, 49, 53), 21: 22, 24: 25, 38: 39 }));
family('inr', 'mn', square({ 57: 57, 62: 61 }));

// Fonts with small pictures in place of letters, or behind them.
const pictures = (name: string, tall: number, cell: number): void => void (FONTS as Map<string, Letters>).set(name, { name, tall, cell, narrow: 1, set: 's' });
for (const group of 'all app arrow check email embedded gui human mime other play text thing weather www'.split(' ')) for (const n of [1, 2, 4, 6, 8]) pictures(`u8g2_font_open_iconic_${group}_${n}x_t`, n * 8, n * 8);
for (const group of ['symbols', 'emoticons', 'extended']) pictures(`u8g2_font_unifont_t_${group}`, 10, 8);

/** Whether a font has this sign. */
export const has = ({ set }: Letters, code: number): boolean => code >= 32 && (set === 's' || (set === 'r' ? code < 128 : set === 'f' ? code < 256 : set === 'e' ? code < 0x2be : code === 32 || (code > 41 && code < 59)));

/** Order of the upper signs in the classic font. */
const UPPER = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»';
const MATHS: Record<string, number> = { ß: 225, µ: 230, '±': 241, '÷': 246, '°': 248, '·': 250, '²': 253 };
/** Rows of the letters that the classic font does not have, from top to bottom. The last row is below the line. */
const OWN: Record<string, string[]> = {
  ğ: ['.#.#.', '..#..', '.####', '#...#', '#...#', '.####', '....#', '.###.'],
  Ğ: ['.#.#.', '..#..', '.###.', '#....', '#..##', '#...#', '.###.', '.....'],
  ş: ['.....', '.....', '.####', '#....', '.###.', '....#', '####.', '..#..'],
  Ş: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.', '..#..'],
  ı: ['.....', '.....', '.##..', '..#..', '..#..', '..#..', '.###.', '.....'],
  İ: ['..#..', '.....', '.###.', '..#..', '..#..', '..#..', '.###.', '.....'],
};

/** Own letters of 4 x 6 dots for the small fonts: 0x20 to 0x7E and the degree sign, 24 side by side. The last row is below the line. */
const SMALL = [
  '.... .#.. #.#. .... .#.. #..# .#.. .#.. ..#. .#.. .... .... .... .... .... ...# .##. ..#. .##. ###. ..#. #### .##. ####',
  '.... .#.. #.#. #.#. ###. ...# #.#. .#.. .#.. ..#. #.#. .... .... .... .... ...# #..# .##. #..# ...# .##. #... #... ...#',
  '.... .#.. .... #### ##.. ..#. .#.. .... .#.. ..#. .#.. .#.. .... .... .... ..#. #.## ..#. ...# .##. #.#. ###. ###. ..#.',
  '.... .#.. .... #.#. .##. .#.. #.## .... .#.. ..#. ###. ###. .... ###. .... .#.. ##.# ..#. ..#. ...# #### ...# #..# ..#.',
  '.... .... .... #### ###. #... #.#. .... .#.. ..#. .#.. .#.. .#.. .... .... #... #..# ..#. .#.. ...# ..#. #..# #..# .#..',
  '.... .#.. .... #.#. .#.. #..# .#.# .... ..#. .#.. #.#. .... .#.. .... .#.. #... .##. .### #### ###. ..#. .##. .##. .#..',
  '.... .... .... .... .... .... .... .... .... .... .... .... #... .... .... .... .... .... .... .... .... .... .... ....',
  '.##. .##. .... .... .... .... .... .##. .##. .##. ###. .##. ###. #### #### .##. #..# ###. ..## #..# #... #..# #..# .##.',
  '#..# #..# .... .... ..#. .... #... #..# #..# #..# #..# #..# #..# #... #... #..# #..# .#.. ...# #.#. #... #### ##.# #..#',
  '.##. #..# .#.. .#.. .#.. ###. .#.. ..#. #.## #..# ###. #... #..# ###. ###. #... #### .#.. ...# ##.. #... #### ##.# #..#',
  '#..# .### .... .... #... .... ..#. .#.. #.## #### #..# #... #..# #... #... #.## #..# .#.. ...# ##.. #... #..# #.## #..#',
  '#..# ...# .... .#.. .#.. ###. .#.. .... #... #..# #..# #..# #..# #... #... #..# #..# .#.. #..# #.#. #... #..# #.## #..#',
  '.##. .##. .#.. .#.. ..#. .... #... .#.. .##. #..# ###. .##. ###. #### #... .### #..# ###. .##. #..# #### #..# #..# .##.',
  '.... .... .... #... .... .... .... .... .... .... .... .... .... .... .... .... .... .... .... .... .... .... .... ....',
  '###. .##. ###. .### ###. #..# #..# #..# #..# #.#. #### .##. #... .##. .#.. .... .#.. .... #... .... ...# .... ..#. ....',
  '#..# #..# #..# #... .#.. #..# #..# #..# #..# #.#. ...# .#.. #... ..#. #.#. .... ..#. .... #... .... ...# .... .#.. ....',
  '#..# #..# #..# .##. .#.. #..# #..# #..# .##. #.#. ..#. .#.. .#.. ..#. .... .... .... .### ###. .### .### .##. ###. .###',
  '###. #..# ###. ...# .#.. #..# #..# #### .##. .#.. .#.. .#.. ..#. ..#. .... .... .... #..# #..# #... #..# #.## .#.. #..#',
  '#... #.## #.#. ...# .#.. #..# .##. #### #..# .#.. #... .#.. ...# ..#. .... .... .... #.## #..# #... #..# ##.. .#.. .###',
  '#... .##. #..# ###. .#.. .##. .##. #..# #..# .#.. #### .##. ...# .##. .... .... .... .#.# ###. .### .### .##. .#.. ...#',
  '.... ...# .... .... .... .... .... .... .... .... .... .... .... .... .... #### .... .... .... .... .... .... .... .##.',
  '#... .#.. ..#. #... ##.. .... .... .... .... .... .... .... .#.. .... .... .... .... .... .... ..#. .#.. #... .... .#..',
  '#... .... .... #... .#.. .... .... .... .... .... .... .... .#.. .... .... .... .... .... .... .#.. .#.. .#.. .... #.#.',
  '###. ##.. ..#. #.#. .#.. #.#. ###. .##. ###. .### #.## .### ###. #..# #..# #..# #..# #..# #### .#.. .#.. .#.. .#.# .#..',
  '#..# .#.. ..#. ##.. .#.. #### #..# #..# #..# #..# ##.. ##.. .#.. #..# #..# #### .##. #..# ..#. #... .#.. ..#. #.#. ....',
  '#..# .#.. ..#. #.#. .#.. #### #..# #..# #..# #..# #... ..## .#.. #..# #.#. #### .##. .### .#.. .#.. .#.. .#.. .... ....',
  '#..# ###. #.#. #..# ###. #..# #..# .##. ###. .### #... ###. ..#. .### .#.. .##. #..# ...# #### ..#. .#.. #... .... ....',
  '.... .... .#.. .... .... .... .... .... #... ...# .... .... .... .... .... .... .... .##. .... .... .... .... .... ....',
];

/** Own letters of 3 x 5 dots for the smallest ones, in the same order. */
const TINY = [
  '... .#. #.# #.# .## #.# .#. .#. ..# #.. ... ... ... ... ... ..# ### .#. ##. ##. #.# ### .## ###',
  '... .#. #.# ### ##. ..# #.# .#. .#. .#. #.# .#. ... ... ... ..# #.# ##. ..# ..# #.# #.. #.. ..#',
  '... .#. ... #.# .## .#. .#. ... .#. .#. .#. ### ... ### ... .#. #.# .#. .#. .#. ### ##. ### .#.',
  '... ... ... ### ##. #.. #.# ... .#. .#. #.# .#. ... ... ... #.. #.# .#. #.. ..# ..# ..# #.# .#.',
  '... .#. ... #.# .#. #.# .## ... ..# #.. ... ... .#. ... .#. #.. ### ### ### ##. ..# ##. ### .#.',
  '... ... ... ... ... ... ... ... ... ... ... ... #.. ... ... ... ... ... ... ... ... ... ... ...',
  '### ### ... ... ..# ... #.. ##. .#. .#. ##. .## ##. ### ### .## #.# ### ..# #.# #.. #.# ### .#.',
  '#.# #.# .#. .#. .#. ### .#. ..# #.# #.# #.# #.. #.# #.. #.. #.. #.# .#. ..# #.# #.. ### #.# #.#',
  '### ### ... ... #.. ... ..# .#. ### ### ##. #.. #.# ##. ##. #.# ### .#. ..# ##. #.. ### #.# #.#',
  '#.# ..# .#. .#. .#. ### .#. ... #.. #.# #.# #.. #.# #.. #.. #.# #.# .#. #.# #.# #.. #.# #.# #.#',
  '### ##. ... #.. ..# ... #.. .#. .## #.# ##. .## ##. ### #.. .## #.# ### .#. #.# ### #.# #.# .#.',
  '... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ...',
  '##. .#. ##. .## ### #.# #.# #.# #.# #.# ### ##. #.. .## .#. ... #.. ... #.. ... ..# ... ..# ...',
  '#.# #.# #.# #.. .#. #.# #.# #.# #.# #.# ..# #.. #.. ..# #.# ... .#. ##. ##. .## .## .#. .#. .##',
  '##. #.# ##. .#. .#. #.# #.# ### .#. .#. .#. #.. .#. ..# ... ... ... .## #.# #.. #.# #.# ### #.#',
  '#.. ##. #.# ..# .#. #.# #.# ### #.# .#. #.. #.. ..# ..# ... ... ... #.# #.# #.. #.# ##. .#. .##',
  '#.. .## #.# ##. .#. ### .#. #.# #.# .#. ### ##. ..# .## ... ... ... ### ##. .## .## .## .#. ..#',
  '... ... ... ... ... ... ... ... ... ... ... ... ... ... ... ### ... ... ... ... ... ... ... ##.',
  '#.. .#. ..# #.. ##. ... ... ... ... ... ... ... .#. ... ... ... ... ... ... .## .#. ##. ... .#.',
  '##. ... ... #.# .#. ### ##. .#. ##. .## .## .## ### #.# #.# #.# #.# #.# ### .#. .#. .#. .## #.#',
  '#.# ##. ..# ##. .#. ### #.# #.# #.# #.# #.. ##. .#. #.# #.# ### .#. #.# ..# #.. .#. ..# ##. .#.',
  '#.# .#. ..# ##. .#. ### #.# #.# #.# #.# #.. .## .#. #.# #.# ### .#. .## #.. .#. .#. .#. ... ...',
  '#.# ### #.# #.# ### #.# #.# .#. ##. .## #.. ##. .## .## .#. ### #.# ..# ### .## .#. ##. ... ...',
  '... ... .#. ... ... ... ... ... #.. ..# ... ... ... ... ... ... ... ##. ... ... ... ... ... ...',
];

/** Other letters with an accent are drawn without it. */
const plainOf = (sign: string): number => (sign === 'ı' ? 105 : sign.normalize('NFD').charCodeAt(0));

/** The dots of a sign: rows from top to bottom. The last one is below the line on which the letters stand. */
function dots(code: number, tall: number): boolean[][] {
  const sign = String.fromCodePoint(code);
  if (tall < 7) {
    const [list, rows] = tall < 6 ? [TINY, 6] : [SMALL, 7];
    const place = sign === '°' ? 95 : plainOf(sign) - 32;
    return Array.from({ length: rows }, (_, y) => Array.from(list[Math.floor(place / 24) * rows + y]?.split(' ')[place % 24] ?? '...', (c) => c === '#'));
  }
  const own = OWN[sign];
  if (own) return own.map((row) => Array.from(row, (c) => c === '#'));
  const upper = UPPER.indexOf(sign);
  const base = plainOf(sign);
  const at = code < 128 ? code : upper >= 0 ? 128 + upper : (MATHS[sign] ?? (base < 128 ? base : 0));
  return Array.from({ length: 8 }, (_, y) => Array.from({ length: 5 }, (_, x) => ((FONT[at * 5 + x]! >> y) & 1) === 1));
}
const flip = (lines: boolean[][]): boolean[][] => lines[0]!.map((_, x) => lines.map((l) => l[x]!));

/** Spreads `size` dots over `count` lines. Where some have to be thicker, those in `first` come first. */
function spread(size: number, count: number, first: readonly number[]): number[] {
  const list = new Array<number>(count).fill(Math.floor(size / count));
  for (const i of first.slice(0, size % count)) list[i]!++;
  return list;
}
const COLUMNS = [[], [2], [1, 3], [1, 2, 3], [0, 1, 3, 4]] as const;

const known = new WeakMap<Letters, Map<number, Glyph>>();
/** A letter of this font. */
export function glyph(font: Letters, code: number): Glyph {
  let map = known.get(font);
  if (!map) known.set(font, (map = new Map()));
  let g = map.get(code);
  if (!g) map.set(code, (g = draw(font, code)));
  return g;
}

/** Our own small pictures, eight rows of eight dots from top to bottom. */
const PICTURES = {
  cloud: '........ ..##.... .####... .#####.. #######. ######## .######. ........',
  sunCloud: '....##.# ...####. ..#####. .##..### ####..#. ######.. ######.. ........',
  moon: '..###... .##..... ##...... ##...... ##.....# .##...## ..#####. ........',
  rain: '..###... .#####.. ######## ######## ........ .#.#.#.. #.#.#... ........',
  star: '...##... ...##... ######## .######. ..####.. .##..##. .#....#. ........',
  sun: '#..##..# .#....#. ..####.. #.####.# #.####.# ..####.. .#....#. #..##..#',
  flash: '...###.. ..###... ..##.... .######. ....##.. ...##... ..##.... ..#.....',
  heart: '.##..##. ######## ######## ######## .######. ..####.. ...##... ........',
};
/** Where the best known ones stand in their fonts. */
const SIGNS: Record<string, keyof typeof PICTURES> = { weather64: 'cloud', weather65: 'sunCloud', weather66: 'moon', weather67: 'rain', weather68: 'star', weather69: 'sun', embedded67: 'flash', symbols9728: 'sun', symbols9729: 'cloud', symbols9733: 'star', symbols9789: 'moon', symbols9790: 'moon', symbols9829: 'heart', symbols9889: 'flash' };
const signOf = ({ name }: Letters, code: number): keyof typeof PICTURES | undefined => SIGNS[`${/([a-z]+)(_\dx_t)?$/.exec(name)![1]}${code}`];
/** False for a small picture that is not drawn here. A box stands in its place. */
export const drawable = (font: Letters, code: number): boolean => font.set !== 's' || (code < 256 && font.cell! < font.tall) || code === 32 || signOf(font, code) !== undefined;

function picture(font: Letters, code: number): Glyph {
  const size = Math.max(16, font.cell === font.tall ? font.tall : 16) / (font.tall === 8 ? 2 : 1);
  const n = size / 8;
  const sign = signOf(font, code);
  const boxes: Glyph['boxes'] = sign
    ? PICTURES[sign].split(' ').flatMap((row, y) => Array.from(row).flatMap((c, x): Glyph['boxes'] => (c === '#' ? [[x * n, (7 - y) * n, n, n]] : [])))
    : [[1, 1, size - 2, 1], [1, size - 2, size - 2, 1], [1, 1, 1, size - 2], [size - 2, 1, 1, size - 2]];
  return { width: size, boxes: code === 32 ? [] : boxes, left: 0, right: size, top: size, bottom: 0 };
}

/** Which of our own faces comes nearest to a font. */
function faceOf(name: string): string {
  const begin = name.slice('u8g2_font_'.length);
  const italic = /^lub?B?I/.test(begin);
  const bold = /^(helv|cour|ncen|tim|lub?)B|^(fub|inb)|^\d+x\d+B/.test(begin);
  if (begin.startsWith('cour')) return bold ? 'FreeMonoBold' : 'FreeMono';
  if (/^(ncen|tim|lub)/.test(begin)) return `FreeSerif${bold ? 'Bold' : ''}${italic ? 'Italic' : ''}`;
  return `FreeSans${bold ? 'Bold' : ''}${italic ? 'Oblique' : ''}`;
}

/** Big letters are drawn with a pen. */
function big({ name, tall, cell, narrow }: Letters, sign: string): Glyph {
  const face = FACES[faceOf(name)]!;
  const { step, runs } = letterIn(face, sign, (tall / face.tall) * narrow, tall, cell);
  const boxes = runs.map(([x, up, n]): [number, number, number, number] => [x, up, n, 1]);
  if (!boxes.length) return { width: step, boxes, left: 0, right: step, top: 0, bottom: 0 };
  return { width: step, boxes, left: Math.min(...boxes.map((b) => b[0])), right: Math.max(...boxes.map((b) => b[0] + b[2])), top: Math.max(...boxes.map((b) => b[1] + 1)), bottom: Math.min(...boxes.map((b) => b[1])) };
}

function draw(font: Letters, code: number): Glyph {
  const { tall, cell, narrow } = font;
  const sign = String.fromCodePoint(code);
  if (font.set === 's' && (code > 255 || cell === tall)) return picture(font, code);
  if (tall > 9 && (sign === ' ' || drawn(sign))) return big(font, sign);
  const rows = dots(code, tall);
  const above = rows.length - 1;
  const small = above < 7;
  const heights = [...spread(tall, above, small ? [0, 1, 2, 4] : [1, 5, 3, 0, 2, 4]), Math.max(1, Math.round(tall / 7))];
  let columns = flip(rows);
  const wide = small ? columns.length : Math.max(5, Math.min(cell === undefined ? Infinity : cell - 1, Math.round((5 * tall * narrow) / 7)));
  let widths = small ? columns.map(() => 1) : spread(wide, 5, COLUMNS[wide % 5]!);
  const gap = Math.max(1, Math.round((tall * narrow) / 9));
  if (cell === undefined && (code < 48 || code > 57)) {
    // Letters stand as close as their shapes allow. Digits are all equally wide, so that a clock does not jump about.
    const used = columns.flatMap((c, i) => (c.includes(true) ? [i] : []));
    const [from, to] = used.length ? [used[0]!, used.at(-1)! + 1] : [0, 2];
    [columns, widths] = [columns.slice(from, to), widths.slice(from, to)];
  }
  const boxes: Glyph['boxes'] = [];
  let x = cell === undefined ? 0 : Math.max(0, Math.floor((cell - gap - wide) / 2));
  const left = x;
  columns.forEach((column, i) => {
    let up = tall;
    column.forEach((lit, y) => {
      up -= heights[y]!;
      if (lit) boxes.push([x, up, widths[i]!, heights[y]!]);
    });
    x += widths[i]!;
  });
  const top = Math.max(0, ...boxes.map(([, up, , h]) => up + h));
  return { width: cell ?? x + gap, boxes, left, right: x, top, bottom: Math.min(top, ...boxes.map(([, up]) => up)) };
}
