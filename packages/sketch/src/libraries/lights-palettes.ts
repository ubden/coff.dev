import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { byte, each, mixed, NAMES, part, unpack, type Color } from './lights-colors.ts';

/** Sixteen colors that a program takes the ones in between from. Here it is a struct with one list. */
type Palette = [Color[]];

/**
 * The ready palettes of FastLED: which colors they are and in which order.
 * From FastLED 3.6.0, Copyright (c) 2013 FastLED, MIT, https://github.com/FastLED/FastLED/blob/3.6.0/LICENSE
 */
const READY = `
CloudColors_p Blue DarkBlue DarkBlue DarkBlue DarkBlue DarkBlue DarkBlue DarkBlue Blue DarkBlue SkyBlue SkyBlue LightBlue White LightBlue SkyBlue
LavaColors_p Black Maroon Black Maroon DarkRed DarkRed Maroon DarkRed DarkRed DarkRed Red Orange White Orange Red DarkRed
OceanColors_p MidnightBlue DarkBlue MidnightBlue Navy DarkBlue MediumBlue SeaGreen Teal CadetBlue Blue DarkCyan CornflowerBlue Aquamarine SeaGreen Aqua LightSkyBlue
ForestColors_p DarkGreen DarkGreen DarkOliveGreen DarkGreen Green ForestGreen OliveDrab Green SeaGreen MediumAquamarine LimeGreen YellowGreen LightGreen LawnGreen MediumAquamarine ForestGreen
RainbowColors_p FF0000 D52A00 AB5500 AB7F00 ABAB00 56D500 00FF00 00D52A 00AB55 0056AA 0000FF 2A00D5 5500AB 7F0081 AB0055 D5002B
RainbowStripeColors_p FF0000 000000 AB5500 000000 ABAB00 000000 00FF00 000000 00AB55 000000 0000FF 000000 5500AB 000000 AB0055 000000
PartyColors_p 5500AB 84007C B5004B E5001B E81700 B84700 AB7700 ABAB00 AB5500 DD2200 F2000E C2003E 8F0071 5F00A1 2F00D0 0007F9
HeatColors_p 000000 330000 660000 990000 CC0000 FF0000 FF3300 FF6600 FF9900 FFCC00 FFFF00 FFFF33 FFFF66 FFFF99 FFFFCC FFFFFF`;

export const PRESETS: NonNullable<Library['objects']> = Object.fromEntries(
  READY.trim()
    .split('\n')
    .map((line): [string, [string, () => Palette]] => {
      const [name, ...list] = line.split(' ') as [string, ...string[]];
      return [name, ['CRGBPalette16', () => [list.map((c) => unpack(NAMES.get(c) ?? parseInt(c, 16)))]]];
    }),
);

const sixteen = (f: (i: number) => string): string => Array.from({ length: 16 }, (_, i) => f(i)).join(' ');

/** An own palette is a list of sixteen numbers, which is why the way to make one from such a list comes first. */
export const PALETTE_CODE = `
enum TBlendType { NOBLEND = 0, LINEARBLEND = 1, LINEARBLEND_NOWRAP = 2 };
struct CRGBPalette16 {
  CRGB entries[16];
  CRGBPalette16() {}
  CRGBPalette16(const uint32_t* list) { for (int i = 0; i < 16; i++) entries[i] = CRGB(list[i]); }
  CRGBPalette16(CRGB a) { fill_solid(entries, 16, a); }
  CRGBPalette16(CRGB a, CRGB b) { fill_gradient_RGB(entries, 16, a, b); }
  CRGBPalette16(CRGB a, CRGB b, CRGB c) { fill_gradient_RGB(entries, 16, a, b, c); }
  CRGBPalette16(CRGB a, CRGB b, CRGB c, CRGB d) { fill_gradient_RGB(entries, 16, a, b, c, d); }
  CRGBPalette16(${sixteen((i) => `CRGB c${i}`).replaceAll(' C', ', C')}) { ${sixteen((i) => `entries[${i}] = c${i};`)} }
};
typedef uint32_t TProgmemPalette16[16];
typedef uint32_t TProgmemRGBPalette16[16];
typedef CRGBPalette16 CRGBPalette32;
typedef CRGBPalette16 CRGBPalette256;`;

/** The color at a place from 0 to 255. Every entry has 16 of them, and after the last one comes the first again. */
function pick(m: Machine, palette: Ref, place: number, bright: number, blend: number): Color {
  takes(m, 6);
  const [entries] = palette.at[palette.i] as Palette;
  const [at, rest] = [(place >> 4) & 15, place & 15];
  const last = blend === 2 && at === 15;
  const color = blend && rest && !last ? mixed(entries[at]!, entries[(at + 1) & 15]!, rest * 16) : entries[at]!;
  return color.map((v) => part(v, bright)) as Color;
}

export const PALETTES: Functions = {
  'CRGB& operator[](CRGBPalette16& p, int i)': (_m: Machine, p: Ref, i: number) => new Ref((p.at[p.i] as unknown[][])[0]!, i & 15),
  'CRGB ColorFromPalette(const CRGBPalette16& palette, uint8_t place, uint8_t bright = 255, int blend = 1)': pick,
  'void fill_palette(CRGB* leds, uint16_t count, uint8_t place, uint8_t step, const CRGBPalette16& palette, uint8_t bright = 255, int blend = 1)': (m: Machine, leds: Ref, count: number, place: number, step: number, palette: Ref, bright: number, blend: number) => each(m, leds, count, (_, i) => pick(m, palette, (place + i * step) & 255, bright, blend)),
  'void fill_solid(CRGBPalette16& palette, int count, CRGB color)': (m: Machine, palette: Ref, count: number, color: Color) => each(m, new Ref((palette.at[palette.i] as Palette)[0], 0), count, () => color),
  // Changes at most so many of the 48 numbers, each by one or two, so a change of the palette is not seen as a jump.
  'void nblendPaletteTowardPalette(CRGBPalette16& now, const CRGBPalette16& then, uint8_t most = 24)': (m: Machine, now: Ref, then: Ref, most: number) => {
    const [from] = now.at[now.i] as Palette;
    const [to] = then.at[then.i] as Palette;
    takes(m, 20);
    for (const [i, c] of from.entries())
      for (let k = 0; k < 3 && most > 0; k++) {
        const way = to[i]![k]! - c[k]!;
        if (!way) continue;
        c[k] = c[k]! + (way > 0 ? 1 : Math.max(-2, way));
        most--;
      }
  },
};

/** A number that looks thrown, always the same one for the same place. */
const thrown = (x: number, y: number, z: number): number => {
  let n = Math.imul(x & 255, 374761393) ^ Math.imul(y & 255, 668265263) ^ Math.imul(z & 255, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1103515245);
  return n ^ (n >>> 16);
};
const soft = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);

/** Noise after Ken Perlin: near places get similar numbers. A grid point every 256 steps leans to a side, and between them the values are mixed. */
function noise(m: Machine, x: number, y = 0, z = 0): number {
  takes(m, 12);
  const [i, j, k] = [x >> 8, y >> 8, z >> 8];
  const [u, v, w] = [(x & 255) / 256, (y & 255) / 256, (z & 255) / 256];
  const lean = (a: number, b: number, c: number): number => {
    const h = thrown(i + a, j + b, k + c);
    return (h & 1 ? u - a : a - u) * (h & 8 ? 1 : 0.5) + (h & 2 ? v - b : b - v) * (h & 16 ? 1 : 0.5) + (h & 4 ? w - c : c - w) * 0.5;
  };
  const between = (a: number, b: number, t: number): number => a + (b - a) * soft(t);
  const side = (c: number): number => between(between(lean(0, 0, c), lean(1, 0, c), u), between(lean(0, 1, c), lean(1, 1, c), u), v);
  return byte(128 + 127 * 1.3 * between(side(0), side(1), w));
}

export const NOISE: Functions = {
  'uint8_t inoise8(uint16_t x)': noise,
  'uint8_t inoise8(uint16_t x, uint16_t y)': noise,
  'uint8_t inoise8(uint16_t x, uint16_t y, uint16_t z)': noise,
};
