import { describe, expect, it } from 'vitest';
import { from565, pack565, packMono, toCode, toMono, type Picture } from '../src/bitmap.ts';

const picture = (width: number, points: [number, number, number, number?][]): Picture => ({ width, height: points.length / width, data: Uint8ClampedArray.from(points.flatMap(([r, g, b, a = 255]) => [r, g, b, a])) });
const plain = { threshold: 128, dither: false, invert: false };

describe('pictures for a screen', () => {
  it('light the bright points, or the dark ones', () => {
    const p = picture(2, [[255, 255, 255], [0, 0, 0], [200, 200, 200], [255, 255, 255, 0]]);
    expect(toMono(p, plain)).toEqual([true, false, true, false]);
    // What is clear stays dark either way.
    expect(toMono(p, { ...plain, invert: true })).toEqual([false, true, false, false]);
  });

  it('keep the brightness of a grey field with points', () => {
    const p = picture(32, Array.from({ length: 1024 }, () => [64, 64, 64]));
    const lit = toMono(p, { ...plain, dither: true }).filter(Boolean).length;
    expect(lit / 1024).toBeCloseTo(0.25, 1);
  });

  it('are packed row by row, the left point in the highest bit', () => {
    const row = [true, false, false, false, false, false, false, true, true, false];
    expect([...packMono([...row, ...row], 10)]).toEqual([0x81, 0x80, 0x81, 0x80]);
  });

  it('become 16 bit colours', () => {
    expect([...pack565(picture(3, [[255, 0, 0], [0, 255, 0], [0, 0, 255]]))]).toEqual([0xf800, 0x07e0, 0x001f]);
    expect(from565(0xffff)).toEqual([255, 255, 255]);
    expect(from565(0xf800)).toEqual([255, 0, 0]);
  });

  it('are written as an array', () => {
    expect(toCode(new Uint8Array([1, 255]), 'logo', 16, 1)).toBe('// 16 x 1, 2 bytes\nconst uint8_t logo[] PROGMEM = {\n  0x01, 0xff\n};\n');
    expect(toCode(new Uint16Array([0xf800]), 'logo', 1, 1)).toContain('const uint16_t logo[] PROGMEM = {\n  0xf800\n};');
  });
});
