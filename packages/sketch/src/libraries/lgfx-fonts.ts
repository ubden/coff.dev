import { Ref } from '../machine.ts';
import { FONT } from './font.ts';
import { letterOf, lineOf, reach, READY } from './gfx-fonts.ts';
import { glyph, heightOf } from './tft-letters.ts';

/** A letter as pieces of its lines, counted from the upper left corner of its place. */
export interface Sign {
  /** Dots before its first column, and its columns. */
  left: number;
  wide: number;
  /** Dots to the next letter. */
  step: number;
  runs: readonly (readonly [x: number, y: number, length: number])[];
}

/** A font as LovyanGFX sees it: every one of them hangs below the cursor. */
export interface Face {
  tall: number;
  /** The line on which the letters stand. */
  base: number;
  /** Dots from line to line. */
  line: number;
  /** Undefined for letters that it does not have. */
  sign(c: number): Sign | undefined;
  /** It is not here. This one is shown in its place. */
  lacks?: string;
}

const kept = (face: Omit<Face, 'sign'>, make: (c: number) => Sign | undefined): Face => {
  const signs = new Map<number, Sign | undefined>();
  return {
    ...face,
    sign(c) {
      if (!signs.has(c)) signs.set(c, make(c));
      return signs.get(c);
    },
  };
};

/** The small letters with 6 x 8 dots. */
export const CLASSIC: Face = kept({ tall: 8, base: 7, line: 8 }, (c) => {
  if (c > 255) return undefined;
  // An old mistake of the font that programs count on: the upper characters are off by one.
  const at = c >= 176 ? Math.min(255, c + 1) : c;
  const runs: [number, number, number][] = [];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 5; x++) {
      const from = x;
      while (x < 5 && (FONT[at * 5 + x]! >> y) & 1) x++;
      if (x > from) runs.push([from, y, x - from]);
    }
  return { left: 0, wide: 6, step: 6, runs };
});

/** Font 2, 4, 6, 7 and 8. Our own letters in the sizes of theirs. */
const numbered = (font: number): Face => {
  const { tall, base } = heightOf(font);
  return kept({ tall, base, line: tall }, (c) => {
    if (c < 32 || c > 127) return undefined;
    const { wide, runs } = glyph(font, c);
    return { left: 0, wide, step: wide, runs };
  });
};
const NUMBERED = new Map<number, Face>();
/** The font with this number. Numbers that the library does not know mean the small one. */
export function numberedFace(font: number): Face {
  if (![2, 4, 6, 7, 8].includes(font)) return CLASSIC;
  let face = NUMBERED.get(font);
  if (!face) NUMBERED.set(font, (face = numbered(font)));
  return face;
}

const freeFaces = new WeakMap<object, Face>();
/** A font as the Adafruit library has them: one that is ready, or one of the program. */
export function freeFace(font: Ref): Face {
  const key = font.at[font.i] as object;
  let face = freeFaces.get(key);
  if (face) return face;
  const { up, down } = reach(font);
  face = kept({ tall: up + down, base: up, line: lineOf(font) }, (c) => {
    const g = letterOf(font, c);
    if (!g) return undefined;
    const lit = (bit: number): boolean => ((Number(g.bits.at[g.bits.i + g.offset + (bit >> 3)] ?? 0) >> (7 - (bit & 7))) & 1) === 1;
    const runs: [number, number, number][] = [];
    for (let y = 0; y < g.h; y++)
      for (let x = 0; x < g.w; x++) {
        const from = x;
        while (x < g.w && lit(y * g.w + x)) x++;
        if (x > from) runs.push([g.left + from, up + g.top + y, x - from]);
      }
    return { left: g.left, wide: g.w, step: g.step, runs };
  });
  freeFaces.set(key, face);
  return face;
}

const ready = (name: string): Face => freeFace(new Ref([READY[name]!()], 0));
const instead = (face: () => Face, lacks: string) => (): Face => ({ ...face(), lacks });
/** DejaVu by its height in dots, with the nearest font that is here. */
const DEJAVU: Record<number, string> = { 9: '', 12: '', 18: 'FreeSans9pt7b', 24: 'FreeSans12pt7b', 40: 'FreeSans18pt7b', 56: 'FreeSans24pt7b', 72: 'FreeSans24pt7b' };
/** Fonts for Japanese, Chinese and Korean, with their heights. */
const ASIAN = ['lgfxJapanMincho', 'lgfxJapanMinchoP', 'lgfxJapanGothic', 'lgfxJapanGothicP'].flatMap((name) => [8, 12, 16, 20, 24, 28, 32, 36, 40].map((n) => [`${name}_${n}`, n] as const));
const EFONTS = ['CN', 'JA', 'KR', 'TW'].flatMap((name) => [10, 12, 14, 16, 24].flatMap((n) => ['', '_b', '_bi', '_i'].map((way) => [`efont${name}_${n}${way}`, n] as const)));

/** Every font of `fonts::` by its name. */
export const FACES_BY_NAME: Record<string, () => Face> = {
  Font0: () => CLASSIC,
  ...Object.fromEntries([2, 4, 6, 7, 8].map((n) => [`Font${n}`, () => numberedFace(n)])),
  ...Object.fromEntries(Object.keys(READY).filter((name) => /^Free|TomThumb/.test(name)).map((name) => [name, () => ready(name)])),
  Font8x8C64: instead(() => CLASSIC, 'Font8x8C64'),
  AsciiFont8x16: instead(() => numberedFace(2), 'AsciiFont8x16'),
  AsciiFont24x48: instead(() => ready('FreeMono24pt7b'), 'AsciiFont24x48'),
  ...Object.fromEntries(Object.entries(DEJAVU).map(([n, name]) => [`DejaVu${n}`, instead(() => (name ? ready(name) : numberedFace(2)), `DejaVu${n}`)])),
  ...Object.fromEntries([['Orbitron_Light_24', 'FreeSans12pt7b'], ['Orbitron_Light_32', 'FreeSans18pt7b'], ['Roboto_Thin_24', 'FreeSans12pt7b'], ['Satisfy_24', 'FreeSerifItalic12pt7b'], ['Yellowtail_32', 'FreeSerifItalic18pt7b']].map(([own, name]) => [own!, instead(() => ready(name!), own!)])),
  ...Object.fromEntries([...ASIAN, ...EFONTS].map(([name, n]) => [name, instead(() => (n < 14 ? CLASSIC : n < 20 ? numberedFace(2) : numberedFace(4)), name)])),
};

/** The numbers of the letters in a text of bytes, as UTF-8 puts them together. */
export function lettersOf(bytes: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes.charCodeAt(i) & 255;
    const more = c < 0x80 ? 0 : c >= 0xc0 && c < 0xe0 ? 1 : c >= 0xe0 && c < 0xf0 ? 2 : -1;
    // Half a letter, or one that needs more than 16 bits: the library shows nothing for it.
    if (more < 0) continue;
    let code = more ? c & (more === 1 ? 31 : 15) : c;
    for (let k = 0; k < more; k++) code = code * 64 + ((bytes.charCodeAt(++i) || 0) & 63);
    out.push(code);
  }
  return out;
}
