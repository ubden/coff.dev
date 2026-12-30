import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';
const parts = { u: 'arduino/uno-r3', d: 'generic/apa102-strip-8' } as const;
const go = (add: string, data = 'D11', clock = 'D13') => new Trial(parts, ['u:5V d:5V', 'u:GND1 d:GND', `u:${data} d:DI`, `u:${clock} d:CI`], `
#include <FastLED.h>
#define NUM_LEDS 8
CRGB leds[NUM_LEDS];
void setup() { FastLED.addLeds<${add}>(leds, NUM_LEDS); FastLED.setBrightness(128); leds[0] = CRGB::Red; leds[1] = CRGB(0, 255, 0); leds[7] = CRGB::Blue; FastLED.show(); }
void loop() { }`).run(0.2);
const color = (t: Trial, i: number) => { const l = t.rig.wiring.device('d')!.light(String(i)) as { level: number; color?: number }; return l.level > 0 ? l.color!.toString(16).padStart(6, '0') : '-'; };
describe('FastLED with APA102', () => {
  it.each([['APA102, 11, 13, BGR'], ['APA102, 7, 6, BGR'], ['APA102, BGR'], ['SK9822, 11, 13, BGR'], ['DOTSTAR, 11, 13, BGR']])('%s', (add) => {
    const own = add.includes('7, 6');
    const t = go(add, own ? 'D7' : 'D11', own ? 'D6' : 'D13');
    expect(t.notes).toEqual([]);
    expect([0, 1, 2, 7].map((i) => color(t, i))).toEqual(['ff0000', '00ff00', '-', '0000ff']);
  });
  it.each([['APA102, 11, 13'], ['APA102'], ['APA102, RGB']])('%s mixes up red and blue and says so', (add) => {
    const t = go(add);
    expect([0, 1, 7].map((i) => color(t, i))).toEqual(['0000ff', '00ff00', 'ff0000']);
    expect([...t.board.notes.keys()]).toContain('fastled order');
  });
});
