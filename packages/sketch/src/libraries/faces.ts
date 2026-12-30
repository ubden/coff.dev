import { strokes, type Pen, type Run } from './strokes.ts';

/** Widths of the signs from the space to ~ in thousandths of the size of the font, as the typefaces have them. */
const widths = (text: string): number[] => text.split(' ').flatMap((w) => (w.includes('*') ? new Array<number>(Number(w.split('*')[1])).fill(Number(w.split('*')[0])) : [Number(w)]));
const SANS = widths('278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556*10 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584');
const SANS_BOLD = widths('278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556*10 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584');
const SERIF = widths('250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500*10 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 500 722 500 500 444 480 200 480 541');
const SERIF_BOLD = widths('250 333 555 500 500 1000 833 278 333 333 500 570 250 333 250 278 500*10 333 333 570 570 570 500 930 722 667 722 722 667 611 778 778 389 500 778 667 944 722 778 611 778 722 556 667 722 722 1000 722 722 667 333 278 333 581 500 333 500 556 444 556 444 333 500 556 278 333 556 278 833 556 500 556 556 444 389 333 556 500 722 500 500 444 394 220 394 520');
const SERIF_ITALIC = widths('250 333 420 500 500 833 778 214 333 333 500 675 250 333 250 278 500*10 333 333 675 675 675 500 920 611 611 667 722 611 611 722 722 333 444 667 556 833 667 722 611 722 611 500 556 722 611 833 611 556 556 389 278 389 422 500 333 500 500 444 500 444 278 500 500 278 278 444 278 722 500 500 500 500 389 389 278 500 444 667 444 444 389 400 275 400 541');
const SERIF_BOLD_ITALIC = widths('250 389 555 500 500 833 778 278 333 333 500 570 250 333 250 278 500*10 333 333 570 570 570 500 832 667 667 667 722 667 667 722 778 389 500 667 611 889 722 722 611 722 667 556 611 722 667 889 667 611 611 333 278 333 570 500 333 500 500 444 500 444 333 500 556 278 278 500 278 778 556 500 500 500 389 389 278 556 444 667 500 444 389 348 220 348 570');
const MONO = widths('600*95');

export interface Face {
  widths: number[];
  /** Height of a capital letter and widths of the lines, as shares of the size of the font. */
  tall: number;
  thick: number;
  flat?: number;
  slant?: number;
  feet?: true;
}
export const FACES: Record<string, Face> = {
  FreeSans: { widths: SANS, tall: 0.73, thick: 0.085 },
  FreeSansBold: { widths: SANS_BOLD, tall: 0.73, thick: 0.14 },
  FreeSansOblique: { widths: SANS, tall: 0.73, thick: 0.085, slant: 0.2 },
  FreeSansBoldOblique: { widths: SANS_BOLD, tall: 0.73, thick: 0.14, slant: 0.2 },
  FreeSerif: { widths: SERIF, tall: 0.67, thick: 0.1, flat: 0.035, feet: true },
  FreeSerifBold: { widths: SERIF_BOLD, tall: 0.67, thick: 0.13, flat: 0.05, feet: true },
  FreeSerifItalic: { widths: SERIF_ITALIC, tall: 0.67, thick: 0.08, flat: 0.035, slant: 0.27 },
  FreeSerifBoldItalic: { widths: SERIF_BOLD_ITALIC, tall: 0.67, thick: 0.13, flat: 0.05, slant: 0.27 },
  FreeMono: { widths: MONO, tall: 0.58, thick: 0.045, feet: true },
  FreeMonoBold: { widths: MONO, tall: 0.58, thick: 0.11, feet: true },
  FreeMonoOblique: { widths: MONO, tall: 0.58, thick: 0.045, slant: 0.2, feet: true },
  FreeMonoBoldOblique: { widths: MONO, tall: 0.58, thick: 0.11, slant: 0.2, feet: true },
};

/** Signs without a letter to go by. */
const OTHERS: Record<string, number> = { ı: 0x69, ß: 0x62, µ: 0x75, '±': 0x2b, '÷': 0x2b, '°': 0x2a, '·': 0x2e, '²': 0x2a };

/** A letter in one of these faces. `dots`: size of the font. `cell`: letters are all this wide, or stay as wide as they are. */
export function letterIn(face: Face, sign: string, dots: number, tall = Math.round(face.tall * dots), cell?: number): { step: number; runs: Run[] } {
  const code = OTHERS[sign] ?? sign.normalize('NFD').charCodeAt(0);
  const step = cell ?? Math.round(((face.widths[code - 32] ?? 0) * dots) / 1000);
  const pen: Pen = { tall, thick: face.thick * dots, flat: face.flat && face.flat * dots, slant: face.slant, feet: !!face.feet && /\p{L}/u.test(sign) && (tall > 12 || !face.flat) };
  // Narrow letters cannot give much room away. Feet of neighbours nearly touch.
  const beside = Math.min((pen.feet ? 0.03 : 0.055) * dots, step * 0.22);
  return { step, runs: strokes(sign, beside, step - beside, pen) };
}
