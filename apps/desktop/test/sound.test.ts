import { describe, expect, it } from 'vitest';
import { gainOf, Strip } from '../src/sound.ts';

/** A tone cut into pieces of a few samples, as an amplifier gives it. */
const pieces = (hertz: number, rate: number, count: number, size: number) =>
  Array.from({ length: count }, (_, k) => ({ at: (k * size) / rate, rate, samples: Float32Array.from({ length: size }, (_, i) => Math.sin((2 * Math.PI * hertz * (k * size + i)) / rate)) }));

describe('the samples of an amplifier', () => {
  it('keep their pitch in the beat of the computer, without a seam between two pieces', () => {
    const strip = new Strip();
    const out = pieces(440, 16_000, 250, 64).flatMap((p) => [...strip.turn(p, 48_000)]);
    // One second, less the last sample that waits for the one behind it.
    expect(Math.abs(out.length - 48_000)).toBeLessThan(4);
    const steepest = (2 * Math.PI * 440) / 48_000;
    out.slice(1).forEach((v, i) => expect(Math.abs(v - out[i]!)).toBeLessThan(steepest * 1.05));
    expect(out.filter((v, i) => i > 0 && v >= 0 && out[i - 1]! < 0).length).toBeGreaterThanOrEqual(439);
  });

  it('also come down to a slower beat', () => {
    const strip = new Strip();
    const out = pieces(440, 96_000, 100, 64).flatMap((p) => [...strip.turn(p, 44_100)]);
    expect(Math.abs(out.length - (6400 * 44_100) / 96_000)).toBeLessThan(3);
  });

  it('know how long nothing was played', () => {
    const strip = new Strip();
    const [a, b, c] = pieces(440, 16_000, 3, 64);
    expect([strip.gap(a!), strip.gap(b!)]).toEqual([0, 0]);
    expect(strip.gap({ ...c!, at: c!.at + 0.5 })).toBeCloseTo(0.5, 6);
  });
});

it('a tone is louder the further the cone moves', () => {
  expect(gainOf({ hertz: 440, volume: 1 })).toBeGreaterThan(gainOf({ hertz: 440, volume: 0.2 }));
  expect(gainOf({ hertz: undefined, volume: 1 })).toBe(0);
});
