import { describe, expect, it } from 'vitest';
import { fold, mended, slips, vocabularyOf } from '../src/index.ts';

const texts = ['Arduino Uno R3', 'HC-SR04 ultrasonik mesafe sensörü', 'Potansiyometre 10k', 'BMP180 basınç sensörü', 'BMP280 basınç sensörü', 'servo motor SG90', 'direnç 220 Ω', 'Potentiometer', '2N2222 transistör', 'Arduino Mega'];
const known = vocabularyOf(texts);
const all = texts.map(fold);
const mend = (query: string) => mended(query, known, (w) => all.some((t) => t.includes(w)));

it('counts slips', () => {
  expect(slips('servo', 'servo', 2)).toBe(0);
  expect(slips('srevo', 'servo', 2)).toBe(1);
  expect(slips('sevo', 'servo', 2)).toBe(1);
  expect(slips('serrvo', 'servo', 2)).toBe(1);
  expect(slips('potansiom', 'potansiyometre', 2)).toBe(1);
  expect(slips('xyz', 'servo', 1)).toBe(2);
});

describe('a search with a slip in it', () => {
  it.each([
    ['potansiometre', 'Potansiyometre'],
    ['potansiom', 'Potansiyometre'],
    ['ardunio uno', 'Arduino uno'],
    ['hcsr04', 'HC-SR04'],
    ['hc-sr40', 'HC-SR04'],
    ['arduinouno', 'Arduino Uno'],
    ['srevo', 'servo'],
    ['ultrsonik sensor', 'ultrasonik sensor'],
    ['tranzistor', 'transistör'],
  ])('%s', (typed, right) => expect(mend(typed)).toBe(right));
  it('stays alone when it is right, hopeless or too short', () => {
    for (const q of ['servo motor', 'direnc', 'POTANSİYO', 'qwertyuiop', 'srv', '']) expect([q, mend(q)]).toEqual([q, undefined]);
  });
  it('does not turn one model into another', () => expect(mend('BMP380')).toBeUndefined());
});
