import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

describe('wires that belong together', () => {
  it('sends a byte once when two holes of the board are the same pin', () => {
    // On a Nucleo D13 is PA5, and both names stand next to a hole of their own.
    const t = new Trial({ u: 'stmicroelectronics/nucleo-f446re', d: 'generic/max7219-8x8' }, ['u:5V d:VCC', 'u:GND_1 d:GND', 'u:D11 d:DIN', 'u:D13 d:CLK', 'u:D10 d:CS'], `
#include <SPI.h>
void send(byte place, byte value) { digitalWrite(10, LOW); SPI.transfer(place); SPI.transfer(value); digitalWrite(10, HIGH); }
void setup() { pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); send(0x0F, 0); send(0x0C, 1); send(0x0B, 7); send(0x0A, 15); for (int r = 1; r < 9; r++) send(r, 0); send(1, 0x80); }
void loop() {}`).run(0.1);
    let count = 0;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if ((t.rig.wiring.device('d')!.light(`${r},${c}`)?.level ?? 0) > 0) count++;
    expect(t.notes).toEqual([]);
    expect(count).toBe(1);
  });

  it('resets the sensors that listen to the address for everybody', () => {
    const t = new Trial({ u: 'arduino/uno-r3', d: 'adafruit/sht40-breakout' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'], `
#include <Wire.h>
void setup() { Serial.begin(9600); Wire.begin(); delay(10);
Wire.beginTransmission(0x00); Wire.write(0x06); Serial.println(Wire.endTransmission());
Wire.beginTransmission(0x00); Wire.write(0x99); Serial.println(Wire.endTransmission()); }
void loop() {}`).run(0.2);
    expect(t.text.split('\n').map((l) => l.trim())).toEqual(['0', '2']);
  });
});
