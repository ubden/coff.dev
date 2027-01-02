import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const last = (t: Trial): number[] => t.text.split(/\s*\n/).at(-1)!.split(' ').map(Number);

describe('chips inside of a board', () => {
  const motion = (sda: number, scl: number) => `#include <Wire.h>
int16_t word16() { int16_t high = Wire1.read(); return high << 8 | Wire1.read(); }
void set(uint8_t at, uint8_t value) { Wire1.beginTransmission(0x68); Wire1.write(at); Wire1.write(value); Wire1.endTransmission(); }
void setup() {
  Serial.begin(115200);
  Wire1.begin(${sda}, ${scl});
  Wire1.beginTransmission(0x68); Wire1.write(0x75); Wire1.endTransmission(false); Wire1.requestFrom(0x68, 1);
  Serial.println(Wire1.read(), HEX);
  set(0x6B, 0x00); set(0x1C, 0x08); set(0x1B, 0x10);
}
void loop() {
  Wire1.beginTransmission(0x68); Wire1.write(0x3B); Wire1.endTransmission(false); Wire1.requestFrom(0x68, 14);
  int16_t x = word16(), y = word16(), z = word16(), t = word16(), a = word16(), b = word16(), c = word16();
  Serial.printf("%d %d %d %d %d %d %d\\n", x, y, z, t, a, b, c);
  delay(100);
}`;

  it.each([['m5stack/atoms3', 38, 39], ['m5stack/stickc-plus2', 21, 22]])('the MPU-6886 of %s answers over its own wires', (board, sda, scl) => {
    const t = new Trial({ u: board }, [], motion(sda, scl)).sense('u', { celsius: 25 }).run(0.5);
    expect([t.notes, t.text.split(/\s*\n/)[0]]).toEqual([[], '19']);
    // 4 g: 8192 for each. 0 stands for 25 degrees.
    expect(last(t).slice(0, 4)).toEqual([0, 0, 8192, 0]);
    // The right side goes down by a quarter: X points upwards then, and it turned around the long way of the picture.
    t.sense('u', { roll: 90 }).run(1.5);
    expect([Math.abs(last(t)[0]!), Math.abs(last(t)[2]!)]).toEqual([expect.closeTo(8192, -2), expect.closeTo(0, -2)]);
    t.sense('u', { roll: 0, pitch: 90 }).run(1.5);
    expect(Math.abs(last(t)[1]!)).toBeCloseTo(8192, -2);
    // 1000 degrees per second: 32.8 for each.
    t.sense('u', { pitch: 0, spin: 50, celsius: 35 }).run(2);
    expect([last(t)[6], last(t)[3]]).toEqual([expect.closeTo(1640, -1), expect.closeTo(3268, -2)]);
  });

  it('the motion chip sleeps until a program wakes it up', () => {
    const t = new Trial({ u: 'm5stack/atoms3' }, [], motion(38, 39).replace('set(0x6B, 0x00);', '')).run(0.4);
    expect(last(t).slice(0, 3)).toEqual([0, 0, 0]);
  });

  it('the clock of the StickC Plus2 goes on while the chip sleeps', () => {
    const t = new Trial({ u: 'm5stack/stickc-plus2' }, [], `#include <Wire.h>
#include "esp_sleep.h"
RTC_DATA_ATTR int starts = 0;
void setup() {
  Serial.begin(115200); Wire1.begin(21, 22);
  if (!starts++) { Wire1.beginTransmission(0x51); Wire1.write(0x02); Wire1.write(0x50); Wire1.write(0x59); Wire1.write(0x23); Wire1.endTransmission(); esp_sleep_enable_timer_wakeup(12000000); esp_deep_sleep_start(); }
  Wire1.beginTransmission(0x51); Wire1.write(0x02); Wire1.endTransmission(false); Wire1.requestFrom(0x51, 3);
  int s = Wire1.read() & 0x7F, m = Wire1.read() & 0x7F, h = Wire1.read() & 0x3F;
  Serial.printf("%x:%x:%x\\n", h, m, s);
}
void loop() {}`).run(13);
    expect([t.notes, t.text]).toEqual([[], '0:0:2']);
  });
});

describe('the speaker on a board', () => {
  const sound = (board: string, setup: string, loop = '') => new Trial({ u: board }, [], `void setup() { ${setup} }\nvoid loop() { ${loop} }`).run(0.3).rig.bench.sound('u');

  it('sounds with tone, with PWM and when a program switches its pin by hand', () => {
    expect(sound('m5stack/core-basic', 'tone(25, 440);')).toEqual({ hertz: 440, volume: 1 });
    for (const [board, pin] of [['cytron/maker-pi-rp2040', 22], ['cytron/motion-2350-pro', 22], ['cytron/maker-nano-rp2040', 22], ['cytron/maker-uno-rp2040', 8]] as const) expect(sound(board, `tone(${pin}, 440);`)?.hertz, board).toBeCloseTo(440, 0);
    expect(sound('m5stack/stickc-plus2', 'ledcAttach(2, 2000, 8); ledcWrite(2, 128);')).toMatchObject({ hertz: 2000, volume: 1 });
    const own = sound('m5stack/stickc-plus2', 'pinMode(2, OUTPUT);', 'digitalWrite(2, HIGH); delay(1); digitalWrite(2, LOW); delay(1);');
    expect(own!.hertz).toBeGreaterThan(450);
    expect(own!.hertz).toBeLessThan(510);
  });

  it('is softer when the pin is on for a short part of the time, and silent otherwise', () => {
    const heard = (duty: number) => sound('m5stack/core-basic', `ledcAttach(25, 1000, 8); ledcWrite(25, ${duty});`);
    const volume = (duty: number) => heard(duty)?.volume ?? 0;
    expect([volume(8) < volume(32), volume(32) < volume(128), volume(0)]).toEqual([true, true, 0]);
    // All the time on is no tone, only the click when it began.
    expect(heard(256)).toMatchObject({ hertz: undefined });
    expect(sound('m5stack/core-basic', 'tone(26, 440);')).toBeUndefined();
    // The speaker of the MacroPad has a switch that a program must not forget.
    expect(sound('adafruit/macropad-rp2040', 'tone(16, 440);')).toBeUndefined();
    expect(sound('adafruit/macropad-rp2040', 'pinMode(14, OUTPUT); digitalWrite(14, HIGH); tone(16, 440);')?.hertz).toBeCloseTo(440, 0);
    expect(sound('m5stack/atoms3', 'tone(2, 440);')).toBeUndefined();
  });

  it('is among the parts that a check can listen to', () => {
    expect(new Trial({ u: 'm5stack/core-basic' }, [], 'void setup() {} void loop() {}').rig.bench.sounding).toEqual(['u']);
  });
});
