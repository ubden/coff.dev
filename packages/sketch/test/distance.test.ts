import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const program = (us: number) => `
void setup() { Serial.begin(115200); pinMode(3, OUTPUT); }
void loop() { digitalWrite(3, HIGH); delayMicroseconds(${us}); digitalWrite(3, LOW); long t = pulseIn(2, HIGH, 60000); Serial.println(t / 58); delay(60); }`;
const at = (id: string, us = 20) => new Trial({ u: 'arduino/uno-r3', s: id }, [`u:5V s:${id.includes('jsn') ? '5V' : 'VCC'}`, 'u:GND1 s:GND', 'u:D3 s:Trig', 'u:D2 s:Echo'], program(us));
const last = (t: Trial) => Number(t.text.split(/\r?\n/).at(-1));

describe('distance sensors at the ends of their range', () => {
  it('a waterproof one cannot tell what is nearer than its blind zone', () => {
    const t = at('generic/jsn-sr04t');
    for (const [real, said] of [[100, 100], [25, 25], [10, 23], [590, 590]] as const) expect(Math.abs(last(t.sense('s', { centimetres: real }).run(0.4)) - said)).toBeLessThanOrEqual(1 + said / 100);
    // From here on nothing comes back. It gives up after 38 milliseconds, which would be 655 cm.
    expect(last(t.sense('s', { centimetres: 650 }).run(0.4))).toBeGreaterThan(640);
    expect(t.notes).toEqual([]);
  });
  it('a trigger that is too short starts nothing, and the program is told why', () => {
    const t = at('generic/jsn-sr04t', 10).run(0.4);
    expect(last(t)).toBe(0);
    expect(t.notes.join(' ')).toMatch(/wants a trigger of at least 20 microseconds to begin, and this one lasted 1\d/);
    expect(last(at('generic/hc-sr04', 10).sense('s', { centimetres: 80 }).run(0.3))).toBe(80);
    expect(at('generic/hc-sr04', 3).run(0.3).notes.join(' ')).toContain('at least 10 microseconds');
  });
  it('tells a MicroPython program as well', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', s: 'generic/jsn-sr04t' }, ['u:5V s:5V', 'u:GND1 s:GND', 'u:GPIO5 s:Trig', 'u:GPIO18 s:Echo'], `
from machine import Pin, time_pulse_us
from time import sleep_us
trig = Pin(5, Pin.OUT)
trig.on()
sleep_us(5)
trig.off()
print(time_pulse_us(Pin(18, Pin.IN), 1, 30000))
`, 'python').run(2);
    expect(t.text).toMatch(/^-2/);
    expect(t.notes.join(' ')).toContain('at least 20 microseconds');
  });
});
