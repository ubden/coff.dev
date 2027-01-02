import { describe, expect, it } from 'vitest';
import type { Bench, Hands } from '../src/index.ts';
import { wire } from './desk.ts';

const uno = 'arduino/uno-r3';
const hands = (h: Record<string, Hands>) => new Map(Object.entries(h));
const alone = (id: string, out: string, [plus, minus] = ['VCC', 'GND']) => wire({ u: uno, s: id }, [`u:5V s:${plus}`, `u:GND1 s:${minus}`, `u:A0 s:${out}`]);
const volts = (b: Bench, out: string, minus = 'GND') => b.probe('s', out, minus)!;

describe('a gas sensor that has just got its power', () => {
  const id = 'generic/mq-135-module';
  it('shows too much at first and sinks for minutes to what is there', () => {
    const b = alone(id, 'AO');
    b.setHands(hands({ s: { sense: { gas: 10 } } }));
    b.run(0.01);
    const seen = [volts(b, 'AO')];
    for (let i = 0; i < 6; i++) (b.run(30), seen.push(volts(b, 'AO')));
    for (const [i, v] of seen.entries()) if (i) expect(v).toBeLessThan(seen[i - 1]!);
    // Most of the way in the first half.
    expect(seen[0]! - seen[3]!).toBeGreaterThan(2 * (seen[3]! - seen[6]!));
    const end = seen[6]!;
    b.run(60);
    expect(volts(b, 'AO')).toBeCloseTo(end, 3);
    expect(b.still).toBe(true);
  });
  it('shows more than it did when there is more than it imagines', () => {
    const b = alone(id, 'AO');
    b.setHands(hands({ s: { warm: true, sense: { gas: 1000 } } }));
    b.run(0.01);
    const most = volts(b, 'AO');
    const cold = alone(id, 'AO');
    cold.setHands(hands({ s: { sense: { gas: 1000 } } }));
    cold.run(100);
    expect(volts(cold, 'AO')).toBeCloseTo(most, 3);
  });
  it('does not keep a person waiting who does not want to, and stays warm after that', () => {
    const b = alone(id, 'AO');
    b.setHands(hands({ s: { warm: true, sense: { gas: 10 } } }));
    b.run(0.01);
    const warm = volts(b, 'AO');
    expect(warm).toBeCloseTo(0.13, 2);
    b.setHands(hands({ s: { sense: { gas: 10 } } }));
    b.run(1);
    expect(volts(b, 'AO')).toBeCloseTo(warm, 3);
  });
});

describe('a motion sensor that has just got its power', () => {
  it('reports somebody although nobody is there, and is calm after its first minute', () => {
    const b = alone('generic/hc-sr501', 'OUT');
    b.setHands(hands({ s: { sense: { motion: 0 } } }));
    const seen: number[] = [];
    for (let i = 0; i < 70; i++) (b.run(1), volts(b, 'OUT') > 3 && seen.push(i));
    expect(seen.length).toBeGreaterThan(6);
    expect(seen.at(-1)).toBeLessThan(60);
    // Each time as long as its output stays on.
    expect(seen.filter((s, i) => s !== seen[i - 1]! + 1)).toHaveLength(3);
    b.run(200);
    expect(volts(b, 'OUT')).toBeLessThan(0.1);
  });
  it('is ready at once for somebody who skips that', () => {
    const b = alone('generic/hc-sr501', 'OUT');
    b.setHands(hands({ s: { warm: true } }));
    for (let i = 0; i < 70; i++) (b.run(1), expect(volts(b, 'OUT')).toBeLessThan(0.1));
  });
});
