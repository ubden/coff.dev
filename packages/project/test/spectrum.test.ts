import { describe, expect, it } from 'vitest';
import { distortionOf, spectrumOf, toVcd, Trace, waveOf } from '../src/index.ts';
import { wire } from './desk.ts';

/** A recording of a line that is given as a formula. */
function record(at: (t: number) => number, seconds: number, steps: number, jumps: number[] = []): { trace: Trace; read: (i: number) => number } {
  const trace = new Trace([0]);
  const times = [...Array.from({ length: steps + 1 }, (_, i) => (i * seconds) / steps), ...jumps.flatMap((t) => [t - 1e-9, t])].sort((a, b) => a - b);
  for (const t of times) trace.add(t, new Float64Array([at(t)]));
  return { trace, read: (i) => trace.volts(0, i) };
}
const loudest = (volts: Float64Array) => volts.reduce((best, v, i) => (i > 0 && v > (volts[best] ?? 0) ? i : best), 1);

describe('the frequencies of a recording', () => {
  it('finds two waves and the steady part with their volts', () => {
    const { trace, read } = record((t) => 2 + 3 * Math.sin(2 * Math.PI * 50 * t) + 0.1 * Math.sin(2 * Math.PI * 1000 * t), 0.2, 40_000);
    const s = spectrumOf(trace, read, 0, 0.2)!;
    expect(s.step).toBeCloseTo(5, 6);
    expect(s.volts[0]).toBeCloseTo(2, 3);
    expect(s.volts[50 / 5]).toBeCloseTo(3 / Math.SQRT2, 3);
    expect(s.volts[1000 / 5]).toBeCloseTo(0.1 / Math.SQRT2, 3);
    expect(s.volts[500 / 5]).toBeLessThan(1e-4);
  });

  it('shows a square wave as its odd waves, and nothing that is not there', () => {
    const hertz = 1000;
    const jumps = Array.from({ length: 39 }, (_, i) => (i + 1) / (2 * hertz));
    const { trace, read } = record((t) => (Math.floor(t * 2 * hertz + 1e-7) % 2 ? 0 : 5), 0.02, 1, jumps);
    const s = spectrumOf(trace, read, 0, 0.02)!;
    const of = (n: number) => s.volts[Math.round((n * hertz) / s.step)]!;
    const base = (4 / Math.PI) * 2.5 / Math.SQRT2;
    expect(s.volts[0]).toBeCloseTo(2.5, 2);
    for (const n of [1, 3, 5, 9]) expect(of(n)).toBeCloseTo(base / n, 2);
    for (const n of [2, 4, 1.5]) expect(of(n)).toBeLessThan(0.01);
    expect(loudest(s.volts) * s.step).toBeCloseTo(hertz, 0);
  });

  it('works on a wave out of the circuit, whose moments lie anywhere', () => {
    const b = wire({ g: ['uni-t/utg932e', { shape: 'square', hertz: 490, volts: 4, middle: 0 }], r: ['generic/resistor', { ohms: 1000 }] }, ['g:CH1 r:1', 'r:2 g:GND1']);
    const trace = b.record([['r', '1']]);
    b.run(0.05);
    const read = (i: number) => trace.volts(0, i);
    const wave = waveOf(trace, read, 0, 0.05)!;
    expect(wave.hertz! / 490).toBeCloseTo(1, 4);
    expect(wave.rms / wave.high).toBeCloseTo(1, 3);
    const s = spectrumOf(trace, read, wave.rises.at(-11)!, wave.rises.at(-1)!)!;
    expect((loudest(s.volts) * s.step) / 490).toBeCloseTo(1, 3);
    expect(distortionOf(trace, read, wave.rises)).toBeCloseTo(Math.sqrt(Math.PI ** 2 / 8 - 1), 3);
  });

  it('says how far a wave is from a pure sine', () => {
    const of = (at: (t: number) => number, jumps: number[] = []) => {
      const { trace, read } = record(at, 0.1, 4800, jumps);
      return distortionOf(trace, read, waveOf(trace, read, 0, 0.1)!.rises)!;
    };
    const turn = 2 * Math.PI * 100;
    expect(of((t) => 1 + 2 * Math.sin(turn * t))).toBeLessThan(0.01);
    expect(of((t) => Math.sin(turn * t) + 0.1 * Math.sin(3 * turn * t))).toBeCloseTo(0.1, 2);
    expect(of((t) => Math.abs(((t * 100) % 1) - 0.5))).toBeCloseTo(Math.sqrt(Math.PI ** 4 / 96 - 1), 2);
  });

  it('has nothing to say about nothing', () => {
    const empty = new Trace([0]);
    expect(spectrumOf(empty, () => 0, 0, 1)).toBeUndefined();
    expect(distortionOf(empty, () => 0, [])).toBeUndefined();
  });
});

describe('a VCD file', () => {
  it('has every wire with its volts and as 0 and 1, and only what changed', () => {
    const { trace, read } = record((t) => (t < 0.001 ? 0 : t < 0.002 ? 5 : 1), 0.003, 3);
    const file = toVcd(trace, [{ name: 'A Kapasitör +', read }, { name: '', read: () => 3.3 }], 0, 0.003);
    expect(file).toBe(
      [
        '$version Coff.dev $end',
        '$timescale 1 ns $end',
        '$scope module coff $end',
        '$var real 64 ! A_Kapasitor_V $end',
        '$var wire 1 " A_Kapasitor $end',
        '$var real 64 # pin_V $end',
        '$var wire 1 $ pin $end',
        '$upscope $end',
        '$enddefinitions $end',
        '#0',
        'r0 !',
        '0"',
        'r3.3 #',
        '1$',
        '#1000000',
        'r5 !',
        '1"',
        '#2000000',
        'r1 !',
        '0"',
        '#3000000',
        '',
      ].join('\n'),
    );
  });
});
