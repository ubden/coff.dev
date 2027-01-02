import { expect, it } from 'vitest';
import { flipsOf } from '../../project/src/tremble.ts';
import { Trial } from './show.ts';

/** A button between D2 and ground, as in most first circuits. */
const button = (source: string) => new Trial({ u: 'arduino/uno-r3', b: ['generic/push-button-6mm', { bounce: 'yes' }] }, ['u:D2 b:1', 'b:4 u:GND1'], source);
/** Ten presses, each a fifth of a second long. */
const press = (t: Trial) => {
  for (let i = 0; i < 10; i++) {
    t.hold('b', { closed: [0] });
    t.run(0.2);
    t.hold('b', { closed: [] });
    t.run(0.2);
  }
  return Number(t.text.trim().split(/\s+/).at(-1));
};
const SETUP = 'void setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); ';

it('lets a program without patience count one press several times', () => {
  const t = button(`volatile int n = 0; void hit() { n++; } ${SETUP} attachInterrupt(digitalPinToInterrupt(2), hit, FALLING); } void loop() { Serial.println(n); delay(50); }`);
  t.run(0.3);
  expect(t.text.trim().split(/\s+/).at(-1)).toBe('0');
  expect(press(t)).toBeGreaterThan(12);
});

it('is counted right by a program that waits a little', () => {
  const t = button(`int n = 0, was = HIGH; ${SETUP} } void loop() { int now = digitalRead(2); if (now != was) { delay(10); was = digitalRead(2); if (was == LOW) Serial.println(++n); } }`);
  t.run(0.3);
  expect(press(t)).toBe(10);
});

it('rests within the time of the maker, and where the hand has put it', () => {
  for (const closes of [true, false])
    for (let n = 0; n < 200; n++) {
      const flips = flipsOf('b', n, closes, 0.005);
      expect(flips.length % 2).toBe(0);
      expect(flips.length).toBeGreaterThan(1);
      expect(flips.at(-1)).toBeLessThan(0.005);
      expect(flips).toEqual([...flips].sort((a, b) => a - b));
    }
});
