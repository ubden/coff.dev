import type { Library } from '../library.ts';
import { Ref } from '../machine.ts';
import { FACES, letterIn } from './faces.ts';
import { strokes, type Run } from './strokes.ts';

/** The two structures from which Adafruit GFX and TFT_eSPI make a font. Programs can bring their own. */
export const FONT_CODE = `
struct GFXglyph { uint16_t bitmapOffset; uint8_t width; uint8_t height; uint8_t xAdvance; int8_t xOffset; int8_t yOffset; };
struct GFXfont { uint8_t *bitmap; GFXglyph *glyph; uint16_t first; uint16_t last; uint8_t yAdvance; };`;

/** One letter of such a font. */
export interface Letter {
  /** Its bits lie one after the other in `bits`, line by line. */
  bits: Ref;
  offset: number;
  w: number;
  h: number;
  /** Dots to the next letter, and from the cursor to the upper left corner. */
  step: number;
  left: number;
  top: number;
}

/** Fonts are lists of numbers here, as they are for the program. */
type Font = readonly [bits: Ref, letters: Ref, first: number, last: number, line: number];
type Entry = readonly [offset: number, w: number, h: number, step: number, left: number, top: number];

export const lineOf = (font: Ref): number => (font.at[font.i] as Font)[4];

/** The letter with this number. Undefined for signs that the font does not have. */
export function letterOf(font: Ref, c: number): Letter | undefined {
  const [bits, letters, first, last] = font.at[font.i] as Font;
  const entry = c >= first && c <= last && letters instanceof Ref ? (letters.at[letters.i + c - first] as Entry | undefined) : undefined;
  if (!entry || !(bits instanceof Ref)) return undefined;
  const [offset, w, h, step, left, top] = entry;
  return { bits, offset, w, h, step, left, top };
}

/** Dots from line to line at 9, 12, 18 and 24 points. */
const LINES = [22, 29, 42, 56];
const LINES_MONO = [18, 24, 35, 47];
/** The fonts were made for a display with 141 dots on an inch. */
const dotsOf = (points: number): number => (points * 141) / 72;

/** How far the letters of a font go up from their line and down below it. */
export function reach(font: Ref): { up: number; down: number } {
  let [up, down] = [0, 0];
  for (const [, , h, , , top] of ((font.at[font.i] as Font)[1] as Ref).at as Entry[]) [up, down] = [Math.max(up, -top), Math.max(down, h + top)];
  return { up, down };
}

/** Packs letters the way the tool of the library does. */
function pack(line: number, letter: (c: number) => { step: number; runs: readonly Run[] }): Font {
  const bits: number[] = [];
  const letters: Entry[] = [];
  for (let c = 32; c < 127; c++) {
    const { step, runs } = letter(c);
    if (!runs.length) {
      letters.push([bits.length, 0, 0, step, 0, 1]);
      continue;
    }
    const [left, right] = [Math.min(...runs.map((r) => r[0])), Math.max(...runs.map((r) => r[0] + r[2]))];
    const [low, high] = [Math.min(...runs.map((r) => r[1])), Math.max(...runs.map((r) => r[1]))];
    const [w, h] = [right - left, high - low + 1];
    letters.push([bits.length, w, h, step, left, -high]);
    const own = new Array<number>(Math.ceil((w * h) / 8)).fill(0);
    for (const [x, up, n] of runs)
      for (let i = 0; i < n; i++) {
        const bit = (high - up) * w + x - left + i;
        own[bit >> 3]! |= 0x80 >> (bit & 7);
      }
    bits.push(...own);
  }
  return [new Ref(bits, 0), new Ref(letters, 0), 32, 126, line];
}

/** To draw one takes a while, and the editor reads the program again after every pause in the writing. */
const made = new Map<string, Font>();
function make(face: string, size: number): Font {
  const name = `${face}${size}`;
  const font = made.get(name) ?? pack((face.startsWith('FreeMono') ? LINES_MONO : LINES)[size]!, (c) => letterIn(FACES[face]!, String.fromCharCode(c), dotsOf([9, 12, 18, 24][size]!)));
  made.set(name, font);
  return font;
}

/** A font for small places: capital letters are five dots high. */
const small = (line: number, step: number): Font => pack(line, (c) => ({ step, runs: strokes(String.fromCharCode(c), 0, step - 1, { tall: 5, thick: 1 }) }));

/** Every ready font by its name. They are drawn when a program uses them. */
export const READY: Record<string, () => Font> = {
  ...Object.fromEntries(Object.keys(FACES).flatMap((face) => [9, 12, 18, 24].map((points, i) => [`${face}${points}pt7b`, () => make(face, i)]))),
  Org_01: () => small(7, 6),
  Picopixel: () => small(7, 4),
  TomThumb: () => small(6, 4),
};

/** Fonts that a program names without asking for a header of their own. */
export const fontObjects = (names: readonly string[] = Object.keys(READY)): Required<Library>['objects'] => Object.fromEntries(names.map((name) => [name, ['GFXfont', READY[name]!] as [string, () => unknown]]));

/** `#include <Fonts/FreeSans9pt7b.h>` */
export const FONT_HEADERS: Record<string, Library> = Object.fromEntries(Object.keys(READY).map((name) => [`Fonts/${name}.h`, { objects: fontObjects([name]), needs: ['Adafruit_GFX.h'] }]));
