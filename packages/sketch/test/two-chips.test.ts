import { describe, expect, it } from 'vitest';
import { checkProject } from '@coff/project';
import { build } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const SCAN = `#include <Wire.h>
void setup() {
  Serial.begin(115200);
  Wire.begin();
  // The direction sensor gives no answer in its first moments.
  delay(700);
  for (int a = 1; a < 127; a++) { Wire.beginTransmission(a); if (!Wire.endTransmission()) { Serial.print(a, HEX); Serial.print(' '); } }
}
void loop() {}`;

/** The four wires of a part on an ESP32. */
const esp = (plus: string, sda = 'SDA', scl = 'SCL', supply = '3V3') => [`u:${supply} s:${plus}`, 'u:GND1 s:GND', `u:GPIO21 s:${sda}`, `u:GPIO22 s:${scl}`];
const scan = (id: string, wires: string[], props?: Record<string, string>): string => new Trial({ u: ESP, s: props ? [id, props] : id }, wires, SCAN).run(1).text;

describe('boards with two chips', () => {
  it('answer at both addresses, and a bridge changes one of them', () => {
    expect(scan('sparkfun/ens160-bme280-qwiic', esp('3V3'))).toBe('53 77');
    expect(scan('sparkfun/ens160-bme280-qwiic', esp('3V3'), { address: '0x52' })).toBe('52 77');
    expect(scan('sparkfun/ens160-bme280-qwiic', esp('3V3'), { weather: '0x76' })).toBe('53 76');
    expect(scan('sparkfun/ccs811-bme280-qwiic', esp('3V3'))).toBe('5B 77');
    expect(scan('dfrobot/sen0335', esp('3V3'))).toBe('53 76');
    expect(scan('dfrobot/sen0253', esp('VCC'))).toBe('28 76');
    expect(scan('m5stack/unit-env-iv', esp('5V', 'SDA', 'SCL', '5V'))).toBe('44 76');
    expect(scan('generic/aht20-bmp280', esp('VDD'))).toBe('38 77');
    expect(scan('generic/aht20-bmp280', esp('VDD'), { pressure: '0x76' })).toBe('38 76');
  });

  it('change both addresses with one leg where the board joins them', () => {
    expect(scan('generic/gy-91', esp('VIN'))).toBe('68 76');
    expect(scan('generic/gy-91', [...esp('VIN'), 's:3V3 s:SAO'])).toBe('69 77');
  });

  it('give what is set around the one part, each through its own library', () => {
    const t = new Trial({ u: ESP, s: 'generic/aht20-bmp280' }, esp('VDD'), `#include <Adafruit_AHTX0.h>
#include <Adafruit_BMP280.h>
Adafruit_AHTX0 aht;
Adafruit_BMP280 bmp;
void setup() {
  Serial.begin(115200);
  Serial.println(aht.begin());
  Serial.println(bmp.begin(0x77));
}
void loop() {
  delay(500);
  sensors_event_t humidity, temp;
  aht.getEvent(&humidity, &temp);
  Serial.print(temp.temperature, 1); Serial.print(' '); Serial.print(humidity.relative_humidity, 0); Serial.print(' ');
  Serial.print(bmp.readTemperature(), 1); Serial.print(' '); Serial.println(bmp.readPressure() / 100, 0);
}`);
    t.sense('s', { celsius: 21, humidity: 40, hectopascal: 1000 }).run(0.9);
    expect(t.text).toBe('1\n1\n21.0 40 21.0 1000');
    t.sense('s', { celsius: 30, hectopascal: 950 }).run(0.5);
    expect(t.text.split('\n').at(-1)).toBe('30.0 40 30.0 950');
  });

  it('join motion and height of a board with ten axes', () => {
    const t = new Trial({ u: UNO, s: 'generic/gy-91' }, ['u:5V s:VIN', 'u:GND1 s:GND', 'u:A4 s:SDA', 'u:A5 s:SCL'], `#include <MPU9250_asukiaaa.h>
#include <Adafruit_BMP280.h>
MPU9250_asukiaaa motion;
Adafruit_BMP280 bmp;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  motion.setWire(&Wire);
  motion.beginAccel();
  Serial.println(bmp.begin(0x76));
  motion.accelUpdate();
  Serial.println(motion.accelZ(), 1);
  Serial.println(bmp.readAltitude(1013.25), 0);
}
void loop() {}`);
    t.sense('s', { hectopascal: 1000 }).run(1);
    expect(t.text).toBe('1\n-1.0\n111');
  });

  it('let the clock stand beside its memory', () => {
    expect(new Trial({ u: UNO, s: 'generic/ds3231-zs-042' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:A4 s:SDA', 'u:A5 s:SCL'], SCAN).run(1).text).toBe('57 68');
    expect(new Trial({ u: UNO, s: ['generic/ds3231-zs-042', { memory: '0x50' }] }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:A4 s:SDA', 'u:A5 s:SCL'], SCAN).run(1).text).toBe('50 68');
  });

  it('say so when the second chip has the address of another part', () => {
    const wires = [...esp('VDD'), 'u:3V3 p:VDD', 'u:GND1 p:GND', 'u:GPIO21 p:SDA', 'u:GPIO22 p:SCL'];
    const found = (props: Record<string, string>) => {
      const { project, items } = build({ u: ESP, s: 'generic/aht20-bmp280', p: ['generic/aht20-bmp280', props] }, wires);
      return checkProject(project, items).filter((f) => f.rule === 'same-address').length;
    };
    // The AHT20 has one address only, so two of these boards never fit on the same lines.
    expect(found({})).toBeGreaterThan(found({ pressure: '0x76' }));
    expect(found({ pressure: '0x76' })).toBe(1);
  });
});

describe('the small board on the back of a character display', () => {
  const ROW = ['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D4', 'D5', 'D6', 'D7', 'A', 'K'].map((pin) => `b:${pin} d:${pin}`);
  const HELLO = `#include <Wire.h>
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
void setup() {
  lcd.init();
  lcd.backlight();
  lcd.print("Merhaba");
  lcd.setCursor(3, 1);
  lcd.print("42");
}
void loop() {
  delay(1000);
  lcd.noBacklight();
  delay(1000);
  lcd.backlight();
}`;
  const made = (props: Record<string, string> = {}) => new Trial({ u: UNO, b: ['generic/lcd-i2c-backpack', props], d: 'generic/lcd1602-parallel' }, ['u:5V b:VCC', 'u:GND1 b:GND', 'u:A4 b:SDA', 'u:A5 b:SCL', ...ROW], HELLO);
  const color = (t: Trial): number => [...t.screen('d')!.pixels.slice(0, 3)].reduce((a, b) => a + b);

  it('writes to a display with sixteen pins', () => {
    const t = made().run(1.4);
    expect(t.rig.wiring.device('d')!.written()).toEqual(['Merhaba', '   42']);
  });

  it('answers with 3.3 V too, where only the display has too little', () => {
    const scan = `#include <Wire.h>
void setup() {
  Serial.begin(9600);
  Wire.begin();
  for (byte a = 8; a < 120; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) Serial.println(a, HEX);
  }
}
void loop() {}`;
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', b: 'generic/lcd-i2c-backpack', d: 'generic/lcd1602-parallel' }, ['u:3V3 b:VCC', 'u:GND1 b:GND', 'u:GPIO21 b:SDA', 'u:GPIO22 b:SCL', ...ROW], scan).run(0.5);
    expect(t.text).toBe('27');
    expect(t.rig.bench.look().overloads.filter((o) => o.kind === 'weak').map((o) => [o.uid, o.max])).toEqual([['d', 4.5]]);
  });

  it('says how to turn the screw while nobody can read the text', () => {
    const notes = (turned: number) => made().hold('b', { turned }).run(1.4).notes.filter((n) => n.includes('cannot be seen'));
    expect(notes(0.5)).toEqual(['The text cannot be seen because there are 2.5 V at V0 of the display. Turn the screw of the board on its back until about 0.5 V are left there.']);
    expect(notes(0.1)).toEqual([]);
  });

  it('switches the light with its transistor, and only while the jumper is on', () => {
    const t = made().run(1.4);
    const on = color(t);
    expect(color(t.run(1))).toBeLessThan(on / 2);
    expect(color(t.run(1))).toBeCloseTo(on, -1);
    expect(color(made({ light: 'off' }).run(1.4))).toBeLessThan(on / 2);
  });

  it('shows the letters as strongly as the screw is turned', () => {
    const t = made().run(1.4);
    const dots = (turned: number): number => {
      const p = t.hold('b', { turned }).run(0.1).screen('d')!;
      const shades = new Set<number>();
      for (let i = 0; i < p.pixels.length; i += 4) shades.add(p.pixels[i]! * 65536 + p.pixels[i + 1]! * 256 + p.pixels[i + 2]!);
      return Math.max(...shades) - Math.min(...shades);
    };
    expect(dots(0.5)).toBe(0);
    expect(dots(0.1)).toBeGreaterThan(1_000_000);
  });
});
