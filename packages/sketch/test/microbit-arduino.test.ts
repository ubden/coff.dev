import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { build } from '../src/rig.ts';
import { Trial } from './show.ts';

const board = { u: 'bbc/microbit-v2' };
const made = (source: string, seconds = 0.1, parts: Record<string, string> = {}, wires: string[] = []) => new Trial({ ...board, ...parts }, wires, source).run(seconds);
/** The 25 lights, 1 for each that is on. */
const lights = (t: Trial): string[] => {
  const grid = t.rig.wiring.device('u')!;
  return Array.from({ length: 5 }, (_, y) => Array.from({ length: 5 }, (_, x) => ((grid.light(`${y},${x}`)?.level ?? 0) > 0.5 ? 1 : 0)).join(''));
};
const lines = (t: Trial): string[] => t.text.split(/\r?\n/);
const MATRIX = '#include <Adafruit_Microbit.h>\nAdafruit_Microbit_Matrix microbit;\n';

describe('the lights of the micro:bit in an Arduino program', () => {
  it('has no light on LED_BUILTIN, and says so', () => {
    const { program, problem } = build('void setup() { pinMode(LED_BUILTIN, OUTPUT); }\nvoid loop() { digitalWrite(LED_BUILTIN, HIGH); }\n', load('bbc/microbit-v2'));
    expect(problem).toBeUndefined();
    expect(program!.warnings.map((w) => [w.line, w.text.en])).toEqual([[1, expect.stringMatching(/pin 13.*no light/)]]);
  });
  it('light one dot with a row and a column', () => {
    const t = made('void setup() { pinMode(21, OUTPUT); pinMode(4, OUTPUT); digitalWrite(4, LOW); digitalWrite(21, HIGH); }\nvoid loop() {}');
    expect([lights(t), t.notes]).toEqual([['10000', '00000', '00000', '00000', '00000'], []]);
  });

  it('show a picture when the program goes through the rows itself', () => {
    const t = made(`
const byte rows[] = {21, 22, 23, 24, 25};
const byte cols[] = {4, 7, 3, 6, 10};
const byte heart[] = {B01010, B11111, B11111, B01110, B00100};
void setup() {
  for (byte pin : rows) pinMode(pin, OUTPUT);
  for (byte pin : cols) pinMode(pin, OUTPUT);
}
void loop() {
  for (int y = 0; y < 5; y++) {
    for (int x = 0; x < 5; x++) digitalWrite(cols[x], bitRead(heart[y], 4 - x) ? LOW : HIGH);
    digitalWrite(rows[y], HIGH);
    delay(2);
    digitalWrite(rows[y], LOW);
  }
}`, 0.3);
    expect(lights(t)).toEqual(['01010', '11111', '11111', '01110', '00100']);
  });

  it('show pictures of the library and own ones', () => {
    const t = made(`${MATRIX}
const uint8_t smile[] = { B00000, B01010, B00000, B10001, B01110 };
void setup() {
  microbit.begin();
  microbit.show(microbit.HEART); delay(1000);
  microbit.show(microbit.NO); delay(1000);
  microbit.show(microbit.YES); delay(1000);
  microbit.show(smile); delay(1000);
  microbit.clear();
  microbit.drawPixel(4, 0, LED_ON);
  microbit.drawLine(0, 4, 4, 4, LED_ON);
}
void loop() {}`);
    expect(lights(t)).toEqual(['01010', '11111', '11111', '01110', '00100']);
    expect(lights(t.run(1))).toEqual(['10001', '01010', '00100', '01010', '10001']);
    expect(lights(t.run(1))).toEqual(['00000', '00001', '00010', '10100', '01000']);
    expect(lights(t.run(1))).toEqual(['00000', '01010', '00000', '10001', '01110']);
    expect(lights(t.run(1))).toEqual(['00001', '00000', '00000', '00000', '11111']);
    expect(t.notes).toEqual([]);
  });

  it('let a text run past while the program waits', () => {
    const t = made(`${MATRIX}
void setup() {
  Serial.begin(115200);
  microbit.begin();
  microbit.print("HI");
  Serial.println(millis() / 10);
  microbit.print("A");
  Serial.println(millis() / 10);
  microbit.print(7);
  delay(200);
  microbit.print(3.1415, 2);
}
void loop() {}`, 0.5);
    // Ten steps of 150 milliseconds for two letters: from 5 to -4.
    expect(t.rig.wiring.device('u')?.written()?.join(' ')).toMatch(/HI$/);
    expect(lines(t.run(1.1))).toEqual(['150', '150']);
    expect(lights(t)).not.toEqual(['00000', '00000', '00000', '00000', '00000']);
    t.run(0.5);
    // The library writes a number with a point to the computer too.
    expect(lines(t)).toEqual(['150', '150', '3.14']);
  });

  it('say what is missing and where the pins are taken', () => {
    expect(made(`${MATRIX}void setup() { microbit.show(microbit.HEART); }\nvoid loop() {}`).notes).toEqual(['The lights stay dark because microbit.begin(); is missing in setup.']);
    const t = made(`${MATRIX}void setup() { microbit.begin(); }\nvoid loop() {}`, 0.1, { led: 'generic/led-5mm' }, ['u:P3 led:A', 'led:K u:GND']);
    expect(t.notes[0]).toMatch(/the pins 3 go on and off all the time/);
    expect(() => new Trial({ u: 'arduino/uno-r3' }, [], `${MATRIX}void setup() {}\nvoid loop() {}`)).toThrow(/only works on the BBC micro:bit/);
  });
});

describe('the other parts of the micro:bit in an Arduino program', () => {
  it('feel the buttons and the logo', () => {
    const t = made(`
void setup() { Serial.begin(115200); pinMode(PIN_BUTTON_A, INPUT); pinMode(PIN_BUTTON_B, INPUT); pinMode(26, INPUT); }
void loop() { Serial.print(digitalRead(5)); Serial.print(digitalRead(11)); Serial.println(digitalRead(26)); delay(100); }`, 0.05);
    const now = (hands: object): string => {
      t.rig.bench.setHands(new Map([['u', hands]]));
      return lines(t.run(0.2)).at(-1)!;
    };
    expect([now({}), now({ pressed: ['P5'] }), now({ pressed: ['P11'] }), now({ touched: ['LOGO'] })]).toEqual(['111', '011', '101', '110']);
  });

  it('beep and listen', () => {
    const t = made(`
void setup() { Serial.begin(115200); tone(27, 440); pinMode(28, OUTPUT); digitalWrite(28, HIGH); }
void loop() { int low = 1023, high = 0; for (int i = 0; i < 200; i++) { int v = analogRead(A6); low = min(low, v); high = max(high, v); } Serial.println(high - low); delay(20); }`, 0.2);
    expect(t.rig.bench.sound('u')?.hertz).toBeCloseTo(440, 0);
    const quiet = Number(lines(t).at(-1));
    t.rig.bench.setHands(new Map([['u', { sense: { loudness: 90 } }]]));
    expect(Number(lines(t.run(0.3)).at(-1))).toBeGreaterThan(quiet + 20);
  });

  it('read the motion chip over the inner wires with the library of its maker', () => {
    const t = made(`
#include <Wire.h>
#include <LSM303AGR_ACC_Sensor.h>
#include <LSM303AGR_MAG_Sensor.h>
LSM303AGR_ACC_Sensor Acc(&Wire1);
LSM303AGR_MAG_Sensor Mag(&Wire1);
void setup() {
  Serial.begin(115200);
  Wire1.begin();
  Acc.begin(); Acc.Enable();
  Mag.begin(); Mag.Enable();
  uint8_t id;
  Acc.ReadID(&id); Serial.println(id, HEX);
  Mag.ReadID(&id); Serial.println(id, HEX);
}
void loop() {
  delay(200);
  int32_t a[3], m[3];
  Acc.GetAxes(a);
  Mag.GetAxes(m);
  Serial.print(a[0]); Serial.print(' '); Serial.print(a[1]); Serial.print(' '); Serial.print(a[2]); Serial.print(' ');
  Serial.println((int)sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]));
}`, 0.5);
    expect(lines(t).slice(0, 2)).toEqual(['33', '40']);
    const [x, y, z, field] = lines(t).at(-1)!.split(' ').map(Number) as [number, number, number, number];
    // It lies flat: one g through the board. The field of the earth is about half a gauss.
    expect([Math.abs(x) < 60, Math.abs(y) < 60, Math.abs(Math.abs(z) - 1000) < 60, field > 300 && field < 700]).toEqual([true, true, true, true]);
    expect(t.notes).toEqual([]);
  });

  it('read it with the library for its sister chip', () => {
    const t = made(`
#include <Wire.h>
#include <Adafruit_LIS3DH.h>
Adafruit_LIS3DH lis(&Wire1);
void setup() { Serial.begin(115200); Serial.println(lis.begin(0x19)); }
void loop() { delay(100); lis.read(); Serial.println(abs(lis.z_g) > 0.9); }`, 0.5);
    expect([lines(t)[0], lines(t).at(-1)]).toEqual(['1', '1']);
  });
});
