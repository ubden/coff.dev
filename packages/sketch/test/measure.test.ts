import type { SenseName } from '@coff/catalog';
import { isPulse, type PinHand } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import type { Site } from '../src/devices/device.ts';
import { Mcp3008 } from '../src/devices/measure-volts.ts';
import { Hx711 } from '../src/devices/measure-weight.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const PICO = 'raspberry-pi/pico';
/** The four wires of a chip on the Uno and on the ESP32. */
const five = (plus: string, ground = 'GND') => [`u:5V d:${plus}`, `u:GND1 d:${ground}`, 'u:A4 d:SDA', 'u:A5 d:SCL'];
const three = (plus: string) => [`u:3V3 d:${plus}`, 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'];
const lines = (t: Trial) => t.text.split('\n').map((l) => l.trim());
/** The last line that is complete. */
const last = (t: Trial) => t.board.text.split('\n').at(-2)?.trim() ?? '';

describe('MPU-6050', () => {
  const adafruit = `
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <Wire.h>
Adafruit_MPU6050 mpu;
void setup(void) {
  Serial.begin(115200);
  while (!Serial) delay(10);
  if (!mpu.begin()) {
    Serial.println("Failed to find MPU6050 chip");
    while (1) { delay(10); }
  }
  Serial.println(millis());
  mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
  switch (mpu.getAccelerometerRange()) {
    case MPU6050_RANGE_2_G: Serial.println("+-2G"); break;
    case MPU6050_RANGE_8_G: Serial.println("+-8G"); break;
    default: Serial.println("?");
  }
  mpu.setGyroRange(MPU6050_RANGE_500_DEG);
  mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);
  delay(100);
}
void loop() {
  sensors_event_t a, g, temp;
  mpu.getEvent(&a, &g, &temp);
  Serial.print(a.acceleration.x); Serial.print(", ");
  Serial.print(a.acceleration.y); Serial.print(", ");
  Serial.print(a.acceleration.z); Serial.print(" | ");
  Serial.print(g.gyro.x); Serial.print(", ");
  Serial.print(g.gyro.y); Serial.print(", ");
  Serial.print(g.gyro.z); Serial.print(" | ");
  Serial.println(temp.temperature);
  delay(500);
}`;

  it('gives acceleration, turning and temperature with the library of Adafruit', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, five('VCC'), adafruit).sense('d', { roll: 0, pitch: 0, spin: 0, celsius: 22 }).run(0.5);
    const [ready, range, flat] = lines(t);
    // Two waits after the reset, 210 ms together.
    expect(Number(ready)).toBeGreaterThanOrEqual(210);
    expect(Number(ready)).toBeLessThan(220);
    expect(range).toBe('+-8G');
    expect(flat).toBe('0.00, 0.00, 9.81 | 0.00, 0.00, 0.00 | 22.00');
    t.sense('d', { roll: 30, spin: 90 }).run(0.5);
    expect(last(t)).toBe('0.00, 4.90, 8.49 | 0.00, 0.00, 1.57 | 22.00');
    expect(t.notes).toEqual([]);
  });

  const plain = (wake: string, address = '0x68') => `
#include <Wire.h>
const int MPU_addr = ${address};
int16_t AcX, AcY, AcZ, Tmp, GyX, GyY, GyZ;
void setup() {
  Wire.begin();
  ${wake}
  Serial.begin(9600);
}
void loop() {
  Wire.beginTransmission(MPU_addr);
  Wire.write(0x3B);
  Wire.endTransmission(false);
  Wire.requestFrom(MPU_addr, 14, true);
  AcX = Wire.read() << 8 | Wire.read();
  AcY = Wire.read() << 8 | Wire.read();
  AcZ = Wire.read() << 8 | Wire.read();
  Tmp = Wire.read() << 8 | Wire.read();
  GyX = Wire.read() << 8 | Wire.read();
  GyY = Wire.read() << 8 | Wire.read();
  GyZ = Wire.read() << 8 | Wire.read();
  Serial.print(AcX); Serial.print(" "); Serial.print(AcY); Serial.print(" "); Serial.print(AcZ);
  Serial.print(" "); Serial.print(Tmp / 340.00 + 36.53);
  Serial.print(" "); Serial.println(GyZ);
  delay(333);
}`;
  const WAKE = 'Wire.beginTransmission(MPU_addr); Wire.write(0x6B); Wire.write(0); Wire.endTransmission(true);';

  it('can be read with Wire alone', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, five('VCC'), plain(WAKE)).sense('d', { pitch: 90, roll: 0, spin: 10, celsius: 25 }).run(0.1);
    const [x, y, z, warm, turn] = last(t).split(' ').map(Number);
    expect(Math.abs(x!)).toBe(16384);
    expect([y, z]).toEqual([0, 0]);
    expect(warm).toBeCloseTo(25, 1);
    expect(turn).toBe(1310);
  });

  it('feels how fast somebody tilts it, and that he stopped', () => {
    const code = plain(WAKE).replace('Serial.println(GyZ);', 'Serial.print(GyX); Serial.print(" "); Serial.println(GyY);').replace('delay(333)', 'delay(20)');
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, five('VCC'), code).sense('d', { roll: 0, pitch: 0 }).run(0.2);
    // 100 degrees a second to one side, 50 back.
    for (let i = 1; i <= 30; i++) t.sense('d', { roll: i, pitch: -i / 2 }).run(0.01);
    const [x, y] = last(t).split(' ').slice(-2).map((v) => Number(v) / 131);
    expect(x).toBeGreaterThan(90);
    expect(x).toBeLessThan(110);
    expect(y! / x!).toBeCloseTo(-0.5, 1);
    t.run(0.2);
    expect(last(t)).toMatch(/ 0 0$/);
  });

  it('sleeps until the program wakes it up', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, five('VCC'), plain('')).run(0.1);
    expect(last(t)).toMatch(/^0 0 0 .* 0$/);
  });

  it('has its other address when AD0 is connected to plus', () => {
    const wires = [...five('VCC'), 'd:AD0 d:VCC'];
    expect(last(new Trial({ u: UNO, d: 'generic/gy-521' }, wires, plain(WAKE, '0x69')).sense('d', { roll: 0, pitch: 0 }).run(0.1))).toMatch(/^0 0 16384/);
    const wrong = new Trial({ u: UNO, d: 'generic/gy-521' }, wires, adafruit).run(0.3);
    expect(wrong.text).toBe('Failed to find MPU6050 chip');
    expect(wrong.notes.join()).toMatch(/0x69/);
  });

  it('gives plain counts with the library MPU6050', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, five('VCC'), `
#include "I2Cdev.h"
#include "MPU6050.h"
#include "Wire.h"
MPU6050 accelgyro;
int16_t ax, ay, az;
int16_t gx, gy, gz;
void setup() {
  Wire.begin();
  Serial.begin(38400);
  accelgyro.initialize();
  Serial.println(accelgyro.testConnection() ? "MPU6050 connection successful" : "MPU6050 connection failed");
}
void loop() {
  accelgyro.getMotion6(&ax, &ay, &az, &gx, &gy, &gz);
  Serial.print(ax); Serial.print("\\t"); Serial.print(ay); Serial.print("\\t"); Serial.print(az); Serial.print("\\t"); Serial.println(gz);
  delay(100);
}`).sense('d', { roll: 90, pitch: 0, spin: 100 }).run(0.05);
    expect(lines(t)).toEqual(['MPU6050 connection successful', '0\t16384\t0\t13100']);
  });

  it('works out angles with MPU6050_light', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, five('VCC'), `
#include "Wire.h"
#include <MPU6050_light.h>
MPU6050 mpu(Wire);
unsigned long timer = 0;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  byte status = mpu.begin();
  Serial.println(status);
  while (status != 0) { }
  delay(1000);
  mpu.calcOffsets(true, true);
}
void loop() {
  mpu.update();
  if (millis() - timer > 1000) {
    Serial.print(mpu.getAngleX()); Serial.print("\\t"); Serial.println(mpu.getAngleY());
    timer = millis();
  }
}`).sense('d', { roll: 0, pitch: 0, spin: 0 }).run(2.4).sense('d', { roll: 40, pitch: 0 }).run(2.5);
    expect(lines(t)[0]).toBe('0');
    const [x, y] = last(t).split('\t').map(Number);
    expect(x).toBeCloseTo(40, 0);
    expect(y).toBeCloseTo(0, 0);
  });
});

describe('AS5600', () => {
  const source = `
#include "AS5600.h"
AS5600 as5600;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  as5600.begin();
  as5600.setDirection(AS5600_CLOCK_WISE);
  Serial.println(as5600.isConnected());
}
void loop() {
  Serial.print(as5600.readAngle()); Serial.print("\\t");
  Serial.print(as5600.rawAngle() * AS5600_RAW_TO_DEGREES); Serial.print("\\t");
  Serial.print(as5600.detectMagnet()); Serial.print("\\t");
  Serial.println(analogRead(34));
  delay(1000);
}`;
  it('gives the angle of the magnet over I2C and as a voltage on an ESP32', () => {
    const t = new Trial({ u: ESP, d: 'generic/as5600-module' }, [...three('VCC'), 'd:OUT u:GPIO34'], source).sense('d', { magnet: 90 }).run(0.1);
    const [here, line] = lines(t);
    expect(here).toBe('1');
    const [angle, degrees, magnet, volts] = line!.split('\t').map(Number);
    expect([angle, degrees, magnet]).toEqual([1024, 90, 1]);
    // A quarter of the supply.
    expect(volts).toBeGreaterThan(1000);
    expect(volts).toBeLessThan(1050);
  });
  it('says that it is not there when it is not connected', () => {
    const t = new Trial({ u: ESP, d: 'generic/as5600-module' }, three('VCC').slice(0, 3), source).run(0.1);
    expect(lines(t)[0]).toBe('0');
    expect(t.notes.length).toBeGreaterThan(0);
  });
});

describe('VL53L0X', () => {
  const adafruit = (begin: string) => `
#include "Adafruit_VL53L0X.h"
Adafruit_VL53L0X lox = Adafruit_VL53L0X();
void setup() {
  Serial.begin(115200);
  while (! Serial) { delay(1); }
  ${begin}
  Serial.println(F("VL53L0X API Simple Ranging example"));
}
void loop() {
  VL53L0X_RangingMeasurementData_t measure;
  unsigned long start = millis();
  lox.rangingTest(&measure, false);
  unsigned long took = millis() - start;
  if (measure.RangeStatus != 4) {
    Serial.print("Distance (mm): "); Serial.print(measure.RangeMilliMeter);
  } else {
    Serial.print("out of range "); Serial.print(measure.RangeStatus);
  }
  Serial.print(" "); Serial.print(took); Serial.print(" "); Serial.println(lox.readRange());
  delay(100);
}`;
  const BEGIN = 'if (!lox.begin()) { Serial.println(F("Failed to boot VL53L0X")); while (1); }';

  it('measures in about 35 ms and has nothing to say about 2 m and more', () => {
    const t = new Trial({ u: UNO, d: 'pololu/vl53l0x-carrier' }, five('VIN'), adafruit(BEGIN)).sense('d', { centimetres: 45.6 }).run(0.35);
    const [, first] = lines(t);
    expect(first).toMatch(/^Distance \(mm\): 456 \d+ 456$/);
    const took = Number(first!.split(' ')[3]);
    expect(took).toBeGreaterThanOrEqual(33);
    expect(took).toBeLessThan(40);
    t.sense('d', { centimetres: 210 }).run(0.4);
    expect(last(t)).toMatch(/^out of range 4 \d+ 8190$/);
    expect(t.notes).toEqual([]);
  });

  it('measures on and on when the program wants it', () => {
    const source = adafruit(`${BEGIN} lox.startRangeContinuous();`);
    const t = new Trial({ u: UNO, d: 'pololu/vl53l0x-carrier' }, five('VIN'), `${source.slice(0, source.indexOf('void loop'))}
void loop() {
  if (lox.isRangeComplete()) {
    Serial.print("Distance in mm: ");
    Serial.println(lox.readRange());
  }
}`).sense('d', { centimetres: 80 }).run(1.1);
    expect(last(t)).toBe('Distance in mm: 800');
    // One every 50 ms.
    expect(lines(t).length).toBeGreaterThan(17);
    expect(lines(t).length).toBeLessThan(22);
  });

  it('works in pairs once each has an address of its own', () => {
    const both = ['a', 'b'].flatMap((d) => five('VIN').map((w) => w.replace('d:', `${d}:`)));
    const t = new Trial({ u: UNO, a: 'pololu/vl53l0x-carrier', b: 'pololu/vl53l0x-carrier' }, [...both, 'u:D7 a:XSHUT', 'u:D6 b:XSHUT'], `
#include <Adafruit_VL53L0X.h>
Adafruit_VL53L0X left, right;
void setup() {
  Serial.begin(9600);
  pinMode(7, OUTPUT); pinMode(6, OUTPUT);
  digitalWrite(7, LOW); digitalWrite(6, LOW); delay(10);
  digitalWrite(7, HIGH); delay(10); Serial.println(left.begin(0x30));
  digitalWrite(6, HIGH); delay(10); Serial.println(right.begin(0x31));
  VL53L0X_RangingMeasurementData_t m;
  left.rangingTest(&m); Serial.println(m.RangeMilliMeter);
  right.rangingTest(&m); Serial.println(m.RangeMilliMeter);
}
void loop() {}`).sense('a', { centimetres: 12 }).sense('b', { centimetres: 34 }).run(0.6);
    expect(lines(t)).toEqual(['1', '1', '120', '340']);
  });

  it('tells about a forgotten begin()', () => {
    const t = new Trial({ u: UNO, d: 'pololu/vl53l0x-carrier' }, five('VIN'), adafruit('')).run(0.2);
    expect(t.notes.join()).toContain('begin()');
  });

  const pololu = `
#include <Wire.h>
#include <VL53L0X.h>
VL53L0X sensor;
void setup() {
  Serial.begin(9600);
  Wire.begin();
  sensor.setTimeout(500);
  if (!sensor.init()) {
    Serial.println("Failed to detect and initialize sensor!");
    while (1) {}
  }
  sensor.startContinuous();
}
void loop() {
  Serial.print(sensor.readRangeContinuousMillimeters());
  if (sensor.timeoutOccurred()) { Serial.print(" TIMEOUT"); }
  Serial.println();
}`;
  it('measures on and on with the library of Pololu', () => {
    const t = new Trial({ u: UNO, d: 'pololu/vl53l0x-carrier' }, five('VIN'), pololu).sense('d', { centimetres: 12.3 }).run(1.1);
    expect(new Set(lines(t))).toEqual(new Set(['123']));
    // One value every 33 ms, after 90 ms to get ready.
    expect(lines(t).length).toBeGreaterThan(26);
    expect(lines(t).length).toBeLessThan(32);
    const none = new Trial({ u: UNO, d: 'pololu/vl53l0x-carrier' }, five('VIN').slice(0, 3), pololu).run(0.2);
    expect(none.text).toBe('Failed to detect and initialize sensor!');
  });
  it('gives single values and says when the time is over', () => {
    const source = pololu.replace('sensor.startContinuous();', '').replace('readRangeContinuousMillimeters', 'readRangeSingleMillimeters').replace('setTimeout(500)', 'setTimeout(20)');
    const t = new Trial({ u: UNO, d: 'pololu/vl53l0x-carrier' }, five('VIN'), source).run(0.2);
    expect(lines(t)[0]).toBe('65535 TIMEOUT');
  });
});

describe('NewPing', () => {
  const WIRES = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D12 d:Trig', 'u:D11 d:Echo'];
  const source = (body: string) => `
#include <NewPing.h>
#define TRIGGER_PIN  12
#define ECHO_PIN     11
#define MAX_DISTANCE 200
NewPing sonar(TRIGGER_PIN, ECHO_PIN, MAX_DISTANCE);
void setup() { Serial.begin(115200); }
void loop() { delay(50); ${body} }`;

  it('gives centimetres, and 0 when nothing is near enough', () => {
    const t = new Trial({ u: UNO, d: 'generic/hc-sr04' }, WIRES, source('Serial.print("Ping: "); Serial.print(sonar.ping_cm()); Serial.println("cm");')).sense('d', { centimetres: 50 }).run(0.2);
    // The library counts 57 microseconds for each centimetre, a little less than sound needs.
    expect(last(t)).toMatch(/^Ping: 5[01]cm$/);
    t.sense('d', { centimetres: 250 }).run(0.2);
    expect(last(t)).toBe('Ping: 0cm');
    expect(t.notes).toEqual([]);
  });

  it('turns microseconds into centimetres and takes the middle one of five', () => {
    const t = new Trial({ u: UNO, d: 'generic/hc-sr04' }, WIRES, source('unsigned int uS = sonar.ping(); unsigned long start = millis(); unsigned int mid = sonar.ping_median(5); Serial.print(millis() - start); Serial.print(" "); Serial.print(uS - mid); Serial.print(" "); Serial.print(uS / US_ROUNDTRIP_CM == NewPing::convert_cm(mid)); Serial.print(" "); Serial.println(sonar.convert_cm(5700));')).sense('d', { centimetres: 30 }).run(0.3);
    const [took, apart, same, hundred] = last(t).split(' ').map(Number);
    // Four pauses of 30 ms and the last sound.
    expect(took).toBeGreaterThanOrEqual(120);
    expect(took).toBeLessThan(130);
    expect(Math.abs((apart! << 16) >> 16)).toBeLessThan(10);
    expect([same, hundred]).toEqual([1, 100]);
  });

  it('says that the pins are swapped', () => {
    const t = new Trial({ u: UNO, d: 'generic/hc-sr04' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D11 d:Trig', 'u:D12 d:Echo'], source('Serial.println(sonar.ping_cm());')).run(0.2);
    expect(last(t)).toBe('0');
    expect(t.notes.join()).toContain('pin 12 for Trig and pin 11 for Echo');
  });
});

describe('light and color', () => {
  it('reads colors with a TCS34725', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/tcs34725-breakout' }, five('VIN'), `
#include <Wire.h>
#include "Adafruit_TCS34725.h"
Adafruit_TCS34725 tcs = Adafruit_TCS34725(TCS34725_INTEGRATIONTIME_50MS, TCS34725_GAIN_4X);
void setup(void) {
  Serial.begin(9600);
  if (tcs.begin()) { Serial.println("Found sensor"); } else { Serial.println("No TCS34725 found ... check your connections"); while (1); }
}
void loop(void) {
  uint16_t r, g, b, c, colorTemp, lux;
  tcs.getRawData(&r, &g, &b, &c);
  colorTemp = tcs.calculateColorTemperature_dn40(r, g, b, c);
  lux = tcs.calculateLux(r, g, b);
  float red, green, blue;
  tcs.getRGB(&red, &green, &blue);
  Serial.print(r); Serial.print(" "); Serial.print(g); Serial.print(" "); Serial.print(b); Serial.print(" "); Serial.print(c); Serial.print(" ");
  Serial.print(colorTemp); Serial.print(" "); Serial.print(lux); Serial.print(" "); Serial.println(int(red));
  tcs.setGain(TCS34725_GAIN_16X);
}`).sense('d', { red: 100, green: 100, blue: 100, lux: 300 }).run(0.6);
    const [found, first, , later] = lines(t);
    expect(found).toBe('Found sensor');
    const [r, g, b, c, warm, lux, red] = first!.split(' ').map(Number) as [number, number, number, number, number, number, number];
    expect([g, b]).toEqual([r, r]);
    expect(Math.abs(c - 3 * r)).toBeLessThan(3);
    expect(warm).toBeGreaterThan(4000);
    expect(lux).toBeCloseTo(0.5218 * r, -1);
    expect(red).toBe(85);
    // Four times the gain, four times the number.
    expect(Number(later!.split(' ')[0]) / r).toBeCloseTo(4, 1);
    t.sense('d', { red: 100, green: 10, blue: 10 }).run(0.4);
    const [r2, g2] = last(t).split(' ').map(Number);
    expect(r2! / g2!).toBeGreaterThan(5);
  });

  it('feels a hand and colors with an APDS-9960 on an ESP32', () => {
    const t = new Trial({ u: ESP, d: 'sparkfun/apds9960-breakout' }, three('VCC'), `
#include "Adafruit_APDS9960.h"
Adafruit_APDS9960 apds;
void setup() {
  Serial.begin(115200);
  if (!apds.begin()) { Serial.println("failed to initialize device! Please check your wiring."); }
  else Serial.println("Device initialized!");
  apds.enableProximity(true);
  apds.enableColor(true);
}
void loop() {
  uint16_t r, g, b, c;
  while (!apds.colorDataReady()) { delay(5); }
  apds.getColorData(&r, &g, &b, &c);
  Serial.print(apds.readProximity()); Serial.print(" "); Serial.print(r); Serial.print(" "); Serial.print(b); Serial.print(" "); Serial.println(c);
  uint8_t gesture = apds.readGesture();
  if (gesture == APDS9960_DOWN) Serial.println("v");
  delay(100);
}`).sense('d', { centimetres: 2, red: 100, green: 50, blue: 0 }).run(0.25);
    expect(lines(t)[0]).toBe('Device initialized!');
    const [near, r, b, c] = last(t).split(' ').map(Number) as [number, number, number, number];
    expect(r).toBeGreaterThan(b);
    expect(c).toBeGreaterThan(r);
    t.sense('d', { centimetres: 8 }).run(0.25);
    const [far] = last(t).split(' ').map(Number) as [number];
    expect(near).toBeGreaterThan(5 * far);
    expect(t.notes.join()).toContain('Gestures are off');
  });
});

describe('MAX30102', () => {
  const WIRES = five('VIN', 'GND1');
  const START = `
  if (!particleSensor.begin(Wire, I2C_SPEED_FAST)) { Serial.println("MAX30105 was not found. Please check wiring/power. "); while (1); }`;

  it('finds the pulse of a finger', () => {
    const t = new Trial({ u: UNO, d: 'generic/max30102-module' }, WIRES, `
#include <Wire.h>
#include "MAX30105.h"
#include "heartRate.h"
MAX30105 particleSensor;
const byte RATE_SIZE = 4;
byte rates[RATE_SIZE];
byte rateSpot = 0;
long lastBeat = 0;
float beatsPerMinute;
int beatAvg;
void setup() {
  Serial.begin(115200);${START}
  particleSensor.setup();
  particleSensor.setPulseAmplitudeRed(0x0A);
  particleSensor.setPulseAmplitudeGreen(0);
}
void loop() {
  long irValue = particleSensor.getIR();
  if (checkForBeat(irValue) == true) {
    long delta = millis() - lastBeat;
    lastBeat = millis();
    beatsPerMinute = 60 / (delta / 1000.0);
    if (beatsPerMinute < 255 && beatsPerMinute > 20) {
      rates[rateSpot++] = (byte)beatsPerMinute;
      rateSpot %= RATE_SIZE;
      beatAvg = 0;
      for (byte x = 0 ; x < RATE_SIZE ; x++) beatAvg += rates[x];
      beatAvg /= RATE_SIZE;
    }
  }
  Serial.print("IR="); Serial.print(irValue); Serial.print(", Avg BPM="); Serial.print(beatAvg);
  if (irValue < 50000) Serial.print(" No finger?");
  Serial.println();
}`).sense('d', { touch: 0, pulse: 72 }).run(0.5);
    expect(last(t)).toMatch(/Avg BPM=0 No finger\?$/);
    const beats = () => Number(/BPM=(\d+)$/.exec(last(t))![1]);
    // The library needs some seconds to get used to the finger, and four beats for the mean.
    t.sense('d', { touch: 1 }).run(8);
    expect(Math.abs(beats() - 72)).toBeLessThanOrEqual(2);
    t.sense('d', { pulse: 110 }).run(5);
    expect(Math.abs(beats() - 110)).toBeLessThanOrEqual(3);
  });

  it('works out pulse and oxygen from 100 samples', () => {
    const t = new Trial({ u: ESP, d: 'generic/max30102-module' }, ['u:3V3 d:VIN', 'u:GND1 d:GND1', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `
#include <Wire.h>
#include "MAX30105.h"
#include "spo2_algorithm.h"
MAX30105 particleSensor;
uint32_t irBuffer[100];
uint32_t redBuffer[100];
int32_t bufferLength;
int32_t spo2;
int8_t validSPO2;
int32_t heartRate;
int8_t validHeartRate;
void setup() {
  Serial.begin(115200);${START}
  byte ledBrightness = 60; byte sampleAverage = 4; byte ledMode = 2; byte sampleRate = 100; int pulseWidth = 411; int adcRange = 4096;
  particleSensor.setup(ledBrightness, sampleAverage, ledMode, sampleRate, pulseWidth, adcRange);
}
void loop() {
  bufferLength = 100;
  for (byte i = 0 ; i < bufferLength ; i++) {
    while (particleSensor.available() == false) particleSensor.check();
    redBuffer[i] = particleSensor.getFIFORed();
    irBuffer[i] = particleSensor.getFIFOIR();
    particleSensor.nextSample();
  }
  maxim_heart_rate_and_oxygen_saturation(irBuffer, bufferLength, redBuffer, &spo2, &validSPO2, &heartRate, &validHeartRate);
  Serial.print(millis()); Serial.print(" "); Serial.print(heartRate); Serial.print(" "); Serial.print(validHeartRate); Serial.print(" "); Serial.print(spo2); Serial.print(" "); Serial.println(validSPO2);
}`).sense('d', { touch: 1, pulse: 80, oxygen: 92 }).run(4.3);
    const [time, rate, rateOk, oxygen, oxygenOk] = last(t).split(' ').map(Number) as [number, number, number, number, number];
    // 25 samples a second.
    expect(time).toBeGreaterThan(3900);
    expect(time).toBeLessThan(4200);
    expect([rateOk, oxygenOk]).toEqual([1, 1]);
    expect(Math.abs(rate - 80)).toBeLessThanOrEqual(3);
    expect(Math.abs(oxygen - 92)).toBeLessThanOrEqual(1);
  });
});

describe('ADS1115', () => {
  const source = (body: string) => `
#include <Adafruit_ADS1X15.h>
Adafruit_ADS1115 ads;
void setup(void) {
  Serial.begin(9600);
  if (!ads.begin()) { Serial.println("Failed to initialize ADS."); while (1); }
}
void loop(void) { ${body} delay(1000); }`;
  const POT = ['p:2 d:A0'];

  it('measures one input with all gains in 8 ms', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/ads1115-breakout', p: 'generic/potentiometer' }, [...five('VIN'), 'u:5V p:1', 'u:GND2 p:3', ...POT], source(`
  int16_t adc0; float volts0;
  unsigned long start = millis();
  adc0 = ads.readADC_SingleEnded(0);
  Serial.println(millis() - start);
  volts0 = ads.computeVolts(adc0);
  Serial.println(adc0); Serial.println(volts0, 3);
  ads.setGain(GAIN_ONE); Serial.println(ads.readADC_SingleEnded(0));
  ads.setGain(GAIN_TWO); Serial.println(ads.readADC_SingleEnded(0));
  ads.setGain(GAIN_TWOTHIRDS);`)).run(0.2);
    const [took, counts, volts, one, two] = lines(t).map(Number) as [number, number, number, number, number];
    expect(took).toBeGreaterThanOrEqual(7);
    expect(took).toBeLessThanOrEqual(10);
    // 2.5 V with a range of 6.144 V and of 4.096 V. With 2.048 V it is too much.
    expect(Math.abs(counts - 13333)).toBeLessThan(5);
    expect(volts).toBeCloseTo(2.5, 2);
    expect(Math.abs(one - 20000)).toBeLessThan(5);
    expect(two).toBe(32767);
    expect(t.notes).toEqual([]);
  });

  it('pulls its alarm pin down above a limit, for a program that talks to the chip itself', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/ads1115-breakout', p: 'generic/potentiometer' }, [...five('VIN'), 'u:5V p:3', 'u:GND2 p:1', ...POT, 'u:D3 d:ALRT'], `
#include <Wire.h>
void put(byte place, unsigned int value) { Wire.beginTransmission(0x48); Wire.write(place); Wire.write(value >> 8); Wire.write(value & 255); Wire.endTransmission(); }
void setup() {
  Serial.begin(9600); Wire.begin(); pinMode(3, INPUT_PULLUP);
  put(2, 8000); put(3, 16000);  // 1.5 V and 3 V with a range of 6.144 V
  put(1, 0x40E0);               // A0 against ground, on and on, 860 times a second, alarm after one result
}
void loop() { Serial.println(digitalRead(3)); delay(50); }`);
    const shows = (turned: number) => (t.hold('p', { turned }).run(0.3), lines(t).at(-1) || lines(t).at(-2));
    // Between the limits the alarm stays as it was.
    expect([0.4, 0.8, 0.4, 0.1, 0.4].map(shows)).toEqual(['1', '0', '0', '1', '1']);
  });

  it('measures the difference of two inputs on a Pico', () => {
    const t = new Trial({ u: PICO, d: 'adafruit/ads1115-breakout', p: 'generic/potentiometer' }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GP4 d:SDA', 'u:GP5 d:SCL', 'u:3V3 p:1', 'u:GND2 p:3', ...POT, 'u:3V3 d:A1'], source('Serial.println(ads.readADC_Differential_0_1()); Serial.println(ads.readADC_SingleEnded(1));')).run(0.1);
    const [apart, plus] = lines(t).map(Number) as [number, number];
    expect(Math.abs(apart + 8800)).toBeLessThan(10);
    expect(Math.abs(plus - 17600)).toBeLessThan(10);
  });

  it('listens at the address that its ADDR pin chooses', () => {
    const begin = (address: string, ...to: string[]) => new Trial({ u: UNO, d: 'adafruit/ads1115-breakout' }, [...five('VIN'), ...to.map((pin) => `d:ADDR d:${pin}`)], source('').replace('begin()', `begin(${address})`)).run(0.1);
    for (const [pin, address] of [['VIN', '0x49'], ['SDA', '0x4A'], ['SCL', '0x4B'], ['GND', '0x48']] as const) expect(begin(address, pin).text).toBe('');
    expect(begin('').text).toBe('');
    const wrong = begin('', 'VIN');
    expect(wrong.text).toBe('Failed to initialize ADS.');
    expect(wrong.notes.join()).toContain('0x49');
  });

  it('tells about an open input and one that does not exist', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/ads1115-breakout' }, five('VIN'), source('ads.readADC_SingleEnded(2); Serial.println(ads.readADC_SingleEnded(4));')).run(0.1);
    expect(t.text).toBe('0');
    expect(t.notes.join()).toContain('Nothing is connected to A2');
    expect(t.notes.join()).toContain('no input 4');
  });
});

describe('INA219', () => {
  const source = `
#include <Wire.h>
#include <Adafruit_INA219.h>
Adafruit_INA219 ina219;
void setup(void) {
  Serial.begin(115200);
  while (!Serial) { delay(1); }
  if (! ina219.begin()) { Serial.println("Failed to find INA219 chip"); while (1) { delay(10); } }
}
void loop(void) {
  float shuntvoltage = 0; float busvoltage = 0; float current_mA = 0; float loadvoltage = 0; float power_mW = 0;
  shuntvoltage = ina219.getShuntVoltage_mV();
  busvoltage = ina219.getBusVoltage_V();
  current_mA = ina219.getCurrent_mA();
  power_mW = ina219.getPower_mW();
  loadvoltage = busvoltage + (shuntvoltage / 1000);
  Serial.print(busvoltage); Serial.print(" "); Serial.print(shuntvoltage); Serial.print(" "); Serial.print(loadvoltage); Serial.print(" "); Serial.print(current_mA); Serial.print(" "); Serial.println(power_mW);
  delay(2000);
}`;
  it('measures the current through a resistor', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/ina219-breakout', r: ['generic/resistor', { ohms: 100 }] }, [...five('VCC'), 'u:5V d:VIN+', 'd:VIN- r:1', 'r:2 u:GND2'], source).run(0.1);
    const [bus, shunt, load, current, power] = last(t).split(' ').map(Number) as [number, number, number, number, number];
    expect(bus).toBeCloseTo(5, 1);
    expect(shunt).toBeCloseTo(5, 0);
    expect(load).toBeCloseTo(5, 1);
    expect(Math.abs(current - 49.9)).toBeLessThan(0.3);
    // The chip counts power in steps of 2 mW.
    expect(Math.abs(power - 249)).toBeLessThanOrEqual(2);
    expect(t.notes).toEqual([]);
  });
  it('shows a minus when the current goes the other way, and tells when nothing is connected', () => {
    const back = new Trial({ u: UNO, d: 'adafruit/ina219-breakout', r: ['generic/resistor', { ohms: 100 }] }, [...five('VCC'), 'u:5V d:VIN-', 'd:VIN+ r:1', 'r:2 u:GND2'], source).run(0.1);
    expect(Number(last(back).split(' ')[3])).toBeCloseTo(-49.9, 0);
    const open = new Trial({ u: UNO, d: 'adafruit/ina219-breakout' }, [...five('VCC'), 'u:5V d:VIN+'], source).run(0.1);
    const [bus, , , current] = last(open).split(' ').map(Number);
    expect(bus).toBeCloseTo(5, 1);
    expect(current).toBe(0);
    expect(open.notes.join()).toContain('VIN+');
  });
});

/** The surroundings of a part without a circuit. Time and voltages are set by hand. */
function alone(id: string, pins: Record<string, string | string[]>, senses: Partial<Record<SenseName, number>> = {}) {
  const item = { ...load(id), works: { as: 'hx711', pins, source: 'datasheet' } } as unknown as Site['item'];
  const state = { now: 0, volts: {} as Record<string, number>, hand: undefined as PinHand | undefined, since: 0 };
  const site: Site = {
    uid: 'd', item, props: undefined, now: () => state.now, world: () => 0, sense: (name) => senses[name] ?? 0, fingers: () => [], turns: () => 0, finger: () => undefined, load: () => undefined,
    volts: (pin) => state.volts[pin], level: (pin) => (state.volts[pin] ?? 0) / 5, drive: (_pin, hand) => void Object.assign(state, { hand, since: state.now }), others: () => [], say: () => undefined, near: () => [], slide: () => undefined, swing: () => undefined, play: () => undefined,
  };
  /** What its output shows now. A pulse begins with a 1. */
  const wire = () => (isPulse(state.hand) ? Number(state.now - state.since < state.hand.duty / state.hand.hertz) : Number(state.hand === 'high'));
  return { state, site, senses, wire };
}

describe('pins with real volts', () => {
  it('reads the quiet alarm pin of an MPU6050 as 0', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL', 'u:D2 d:INT'], `
void setup() { Serial.begin(9600); pinMode(2, INPUT); }
void loop() { Serial.print(digitalRead(2)); delay(7); }`).run(0.5);
    expect(t.text).toMatch(/^0{40,}$/);
  });

  it('measures the flat voltage of a DAC', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4' }, ['u:GPIO25 u:GPIO34'], `
void setup() { Serial.begin(115200); dacWrite(25, 128); delay(1); for (int i = 0; i < 3; i++) Serial.println(analogReadMilliVolts(34)); }
void loop() {}`).run(0.1);
    const volts = t.text.split('\n').map(Number);
    expect(new Set(volts).size).toBe(1);
    expect(volts[0]! / 1000).toBeCloseTo((128 / 255) * 3.3, 1);
    const r4 = new Trial({ u: 'arduino/uno-r4-minima' }, ['u:A0 u:A1'], 'void setup() { Serial.begin(9600); analogWrite(A0, 64); delay(1); Serial.println(analogRead(A1)); }\nvoid loop() {}').run(0.1);
    expect(Number(r4.text)).toBeCloseTo((64 / 255) * 1023, -1);
  });
});

describe('MCP3008', () => {
  it.each([['microchip/mcp3004-i-p', 1023], ['microchip/mcp3204-ci-p', 4095]] as const)('has a small brother %s that takes channel 5 for channel 1', (chip, most) => {
    const t = new Trial({ u: UNO, d: chip }, ['u:5V d:VDD', 'u:5V d:VREF', 'u:GND1 d:AGND', 'u:GND1 d:DGND', 'u:D13 d:CLK', 'u:D12 d:DOUT', 'u:D11 d:DIN', 'u:D10 d:CS', 'u:5V d:CH1', 'u:GND1 d:CH0', 'u:GND1 d:CH2', 'u:GND1 d:CH3'], `
#include <SPI.h>
int get(int channel) {
  digitalWrite(10, LOW);
  ${most > 1023 ? 'SPI.transfer(0x06 | channel >> 2); int high = SPI.transfer((channel & 3) << 6) & 15;' : 'SPI.transfer(1); int high = SPI.transfer((8 + channel) << 4) & 3;'}
  int all = high << 8 | SPI.transfer(0);
  digitalWrite(10, HIGH);
  return all;
}
void setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); for (int i = 0; i < 8; i++) { Serial.print(get(i)); Serial.print(" "); } }
void loop() {}`).run(0.2);
    expect(t.text.trim().split(' ').map(Number)).toEqual([0, most, 0, 0, 0, most, 0, 0]);
  });

  it('measures knobs for a board without analog pins', () => {
    const t = new Trial({ u: UNO, d: 'microchip/mcp3008', p: 'generic/potentiometer' }, ['u:5V d:VDD', 'u:5V d:VREF', 'u:GND1 d:AGND', 'u:GND1 d:DGND', 'u:D13 d:SCLK', 'u:D12 d:DOUT', 'u:D11 d:DIN', 'u:D10 d:CS', 'u:5V p:3', 'u:GND1 p:1', 'p:2 d:CH2', 'u:5V d:CH0', 'u:GND1 d:CH1'], `
#include <Adafruit_MCP3008.h>
Adafruit_MCP3008 adc;
void setup() { Serial.begin(9600); adc.begin(); }
void loop() { for (int i = 0; i < 3; i++) { Serial.print(adc.readADC(i)); Serial.print(" "); } Serial.println(); delay(100); }`).hold('p', { turned: 0.25 }).run(0.15);
    const [all, none, knob] = lines(t)[0]!.split(' ').map(Number);
    expect([all, none]).toEqual([1023, 0]);
    expect(Math.abs(knob! - 256)).toBeLessThanOrEqual(2);
    expect(t.notes).toEqual([]);
  });
});

describe('HX711', () => {
  const CELL = ['c:E+ d:E+', 'c:E- d:E-', 'c:A+ d:A+', 'c:A- d:A-'];
  it('can be read by hand', () => {
    const source = (loop: string) => `
void setup() { Serial.begin(9600); pinMode(3, OUTPUT); pinMode(2, INPUT); }
void loop() { ${loop} Serial.println(count); }`;
    const read = (loop: string) => Number(lines(new Trial({ u: UNO, d: 'generic/hx711-module', c: 'generic/load-cell-5kg' }, WIRES, source(loop)).sense('c', { grams: 1000 }).run(0.7))[1]);
    const bits = read('long count = 0; while (digitalRead(2)); for (int i = 0; i < 24; i++) { digitalWrite(3, HIGH); count = count << 1 | digitalRead(2); digitalWrite(3, LOW); } digitalWrite(3, HIGH); digitalWrite(3, LOW);');
    const bytes = read('while (digitalRead(2)); long count = 0; for (int i = 0; i < 3; i++) count = count << 8 | shiftIn(2, 3, MSBFIRST); digitalWrite(3, HIGH); digitalWrite(3, LOW);');
    expect(bits).toBeGreaterThan(400_000);
    expect(bytes).toBe(bits);
  });

  const WIRES = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D2 d:DT', 'u:D3 d:SCK', ...CELL];
  const START = `
#include "HX711.h"
const int LOADCELL_DOUT_PIN = 2;
const int LOADCELL_SCK_PIN = 3;
HX711 scale;`;

  it('takes the weight away with tare() and gives grams', () => {
    const t = new Trial({ u: UNO, d: 'generic/hx711-module', c: 'generic/load-cell-5kg' }, WIRES, `${START}
void setup() {
  Serial.begin(57600);
  scale.begin(LOADCELL_DOUT_PIN, LOADCELL_SCK_PIN);
  Serial.println(scale.read());
  scale.set_scale(429.5f);
  scale.tare();
  Serial.println(millis());
}
void loop() { Serial.println(scale.get_units(), 1); }`).sense('c', { grams: 0 }).run(1.6);
    const [empty, ready, ...units] = lines(t).map(Number) as [number, number, number];
    expect(Math.abs(empty)).toBeGreaterThan(1000);
    // The first result after 400 ms, then ten more, 100 ms each.
    expect(ready).toBeGreaterThanOrEqual(1390);
    expect(ready).toBeLessThan(1430);
    expect(units[0]).toBe(0);
    t.sense('c', { grams: 500 }).run(1);
    expect(Number(last(t))).toBeCloseTo(500, 0);
    expect(lines(t).length).toBeLessThan(16);
    expect(t.notes).toEqual([]);
  });

  it('is not ready between two results and when the pins are swapped', () => {
    const loop = `void setup() { Serial.begin(57600); scale.begin(LOADCELL_DOUT_PIN, LOADCELL_SCK_PIN); }
void loop() { if (scale.is_ready()) { Serial.println(scale.read()); Serial.println(scale.is_ready()); } else { Serial.println("HX711 not found."); } delay(1000); }`;
    const t = new Trial({ u: UNO, d: 'generic/hx711-module', c: 'generic/load-cell-5kg' }, WIRES, `${START}\n${loop}`).run(1.5);
    expect(lines(t)[0]).toBe('HX711 not found.');
    expect(lines(t)[2]).toBe('0');
    const swapped = new Trial({ u: UNO, d: 'generic/hx711-module', c: 'generic/load-cell-5kg' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D3 d:DT', 'u:D2 d:SCK'], `${START}\n${loop}`).run(1.5);
    expect(new Set(lines(swapped))).toEqual(new Set(['HX711 not found.']));
    expect(swapped.notes.join()).toContain('the wrong way round');
  });

  it('reads the load cell as it is wired', () => {
    const source = `${START}
void setup() { Serial.begin(9600); scale.begin(LOADCELL_DOUT_PIN, LOADCELL_SCK_PIN); }
void loop() { Serial.println(scale.read()); }`;
    const weigh = (cell: string[], grams: number) => {
      const t = new Trial({ u: UNO, d: 'generic/hx711-module', c: 'generic/load-cell-5kg' }, [...WIRES.slice(0, 4), ...cell], source).sense('c', { grams }).run(1);
      return { value: Number(lines(t)[1]), told: t.rig.wiring.device('d')?.advice?.en ?? '' };
    };
    // 1 mV for each volt at 5 kg, and the whole range is 0.5 V divided by 128.
    const [empty, full] = [weigh(CELL, 0), weigh(CELL, 5000)];
    expect((full.value - empty.value) / ((1e-3 / (0.5 / 128)) * 2 ** 23)).toBeCloseTo(1, 3);
    expect(full.told).toBe('');
    // With the signal wires swapped the number falls instead.
    expect(weigh([...CELL.slice(0, 2), 'c:A+ d:A-', 'c:A- d:A+'], 5000).value).toBeCloseTo(-full.value, -1);
    // Without its supply the cell gives nothing, and without a signal wire anything.
    const without = CELL.map((wire) => weigh(CELL.filter((w) => w !== wire), 5000));
    expect(without.map((w) => w.told.includes('Connect all four wires'))).toEqual([true, true, true, true]);
    expect(without.map((w) => Math.abs(w.value) < 10)).toEqual([true, true, false, false]);
  });

  it('reads the load cell on the terminals of other modules', () => {
    const source = `${START}
void setup() { Serial.begin(9600); scale.begin(LOADCELL_DOUT_PIN, LOADCELL_SCK_PIN); }
void loop() { Serial.println(scale.read()); }`;
    const read = (grams: number) =>
      Number(lines(new Trial({ u: UNO, d: 'adafruit/hx711-breakout', c: 'generic/load-cell-5kg' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D2 d:DATA', 'u:D3 d:SCK', ...CELL], source).sense('c', { grams }).run(1))[1]);
    expect((read(5000) - read(0)) / ((1e-3 / (0.5 / 128)) * 2 ** 23)).toBeCloseTo(1, 3);
  });

  it('gives its bits out one after the other', () => {
    const { state, site, senses, wire } = alone('adafruit/hx711-breakout', { data: 'DATA', clock: 'SCK' }, { grams: 100 });
    const chip = new Hx711(site);
    chip.start();
    expect(wire()).toBe(1);
    const read = (pulses: number) => {
      let value = 0;
      for (let i = 0; i < pulses; i++) {
        state.now += 1e-6;
        chip.edge('SCK', true);
        if (i < 24) value = value * 2 + wire();
        state.now += 1e-6;
        chip.edge('SCK', false);
      }
      return (value << 8) >> 8;
    };
    state.now = 0.41;
    expect(wire()).toBe(0);
    const full = read(27);
    expect(full).toBeGreaterThan(0);
    // The line stays 1 until the next result. 27 pulses choose half the gain, and the change takes 400 ms.
    expect(wire()).toBe(1);
    state.now += 0.3;
    expect(wire()).toBe(1);
    state.now += 0.11;
    expect(wire()).toBe(0);
    expect(Math.abs(read(25) - full / 2)).toBeLessThanOrEqual(1);
    // With the clock line at 1 it goes to sleep.
    chip.edge('SCK', true);
    state.now += 1;
    expect(chip.out).toBe(true);
    senses.grams = 0;
    chip.edge('SCK', false);
    state.now += 0.41;
    expect(wire()).toBe(0);
    expect(read(25)).toBeLessThan(full);
  });
});

describe('MCP3008', () => {
  it('gives ten bits in the three bytes that every program sends', () => {
    const inputs = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => `CH${n}`);
    const { state, site } = alone('microchip/mcp3008', { in: inputs, reference: 'VREF' });
    Object.assign(state.volts, { VDD: 5, VREF: 5, CH0: 1.25, CH1: 5, CH2: 0.5 });
    const chip = new Mcp3008(site);
    chip.start();
    const port = chip.ports[0]!;
    const read = (order: number) => {
      chip.edge(port.select!, false);
      const [, high, low] = [1, order << 4, 0].map((byte) => chip.swap(byte, port));
      chip.edge(port.select!, true);
      return ((high! & 3) << 8) | low!;
    };
    expect([8, 9, 10, 11].map(read)).toEqual([256, 1023, 102, 0]);
    // CH1 against CH0, and the other way round: less than nothing is 0.
    expect([1, 0].map(read)).toEqual([768, 0]);
  });
});

describe('MPU-6050 with its own processor (DMP)', () => {
  const wires = [...five('VCC'), 'u:D2 d:INT'];
  const program = (begin: string, header = 'MPU6050_6Axis_MotionApps20.h') => `
#include "I2Cdev.h"
#include "${header}"
#include "Wire.h"
MPU6050 mpu;
uint8_t buffer[64];
Quaternion q; VectorInt16 aa, aaReal; VectorFloat gravity;
float ypr[3];
volatile bool ready = false;
volatile int calls = 0;
void dmpDataReady() { ready = true; calls++; }
void setup() {
  Wire.begin();
  Wire.setClock(400000);
  Serial.begin(115200);
  mpu.initialize();
  pinMode(2, INPUT);
  Serial.println(mpu.testConnection() ? F("MPU6050 connection successful") : F("MPU6050 connection failed"));
  ${begin}
  attachInterrupt(digitalPinToInterrupt(2), dmpDataReady, RISING);
}
void loop() {
  if (!mpu.dmpGetCurrentFIFOPacket(buffer)) return;
  mpu.dmpGetQuaternion(&q, buffer);
  mpu.dmpGetGravity(&gravity, &q);
  mpu.dmpGetYawPitchRoll(ypr, &q, &gravity);
  Serial.print(ypr[1] * 180 / M_PI); Serial.print(" "); Serial.print(ypr[2] * 180 / M_PI); Serial.print(" "); Serial.print(q.getMagnitude()); Serial.print(" "); Serial.println(calls);
}`;

  it('gives the angles of the example that comes with the library', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, wires, program('if (mpu.dmpInitialize() == 0) { mpu.CalibrateGyro(6); mpu.setDMPEnabled(true); }'));
    t.sense('d', { roll: 30, pitch: 0, spin: 0 }).run(1.2);
    expect(t.text).toContain('MPU6050 connection successful');
    const [pitch, roll, long, calls] = last(t).split(' ').map(Number) as [number, number, number, number];
    expect(Math.abs(pitch)).toBeLessThan(1);
    expect(Math.abs(roll - 30)).toBeLessThan(1);
    expect(long).toBeCloseTo(1, 1);
    // The pin INT has called the program for the packets.
    expect(calls).toBeGreaterThan(20);
    expect(t.notes).toEqual([]);
  });

  it('says what is missing when no packet comes', () => {
    const off = new Trial({ u: UNO, d: 'generic/gy-521' }, wires, program('mpu.dmpInitialize();')).run(0.8);
    expect(off.notes).toEqual([expect.stringContaining('mpu.setDMPEnabled(true); is missing')]);
    const never = new Trial({ u: UNO, d: 'generic/gy-521' }, wires, program('mpu.setDMPEnabled(true);', 'MPU6050_6Axis_MotionApps612.h')).run(0.3);
    expect(never.notes).toEqual([expect.stringContaining('mpu.dmpInitialize(); is missing')]);
  });

  it('notices a movement with the motion interrupt', () => {
    const t = new Trial({ u: UNO, d: 'generic/gy-521' }, five('VCC'), `
#include <Adafruit_MPU6050.h>
Adafruit_MPU6050 mpu;
void setup(void) {
  Serial.begin(115200);
  if (!mpu.begin()) Serial.println("Failed to find MPU6050 chip");
  mpu.setHighPassFilter(MPU6050_HIGHPASS_0_63_HZ);
  mpu.setMotionDetectionThreshold(1);
  mpu.setMotionDetectionDuration(20);
  mpu.setInterruptPinLatch(true);
  mpu.setInterruptPinPolarity(true);
  mpu.setMotionInterrupt(true);
}
void loop() {
  if (mpu.getMotionInterruptStatus()) {
    sensors_event_t a, g, temp;
    mpu.getEvent(&a, &g, &temp);
    Serial.println(a.acceleration.z);
  }
  delay(10);
}`).sense('d', { roll: 0, pitch: 0 }).run(0.5);
    expect(t.text).toBe('');
    t.sense('d', { roll: 60 }).run(0.3);
    expect(lines(t)).toHaveLength(1);
    expect(Number(t.text)).toBeCloseTo(9.81 / 2, 0);
  });
});

describe('sensors that work beside the program', () => {
  it('takes turns with two distance sensors through ping_timer()', () => {
    const t = new Trial({ u: 'arduino/mega-2560-rev3', a: 'generic/hc-sr04', b: 'generic/hc-sr04' }, ['u:5V1 a:VCC', 'u:GND1 a:GND', 'u:5V1 b:VCC', 'u:GND1 b:GND', 'u:D41 a:Trig', 'u:D42 a:Echo', 'u:D43 b:Trig', 'u:D44 b:Echo'], `
#include <NewPing.h>
#define SONAR_NUM 2
#define PING_INTERVAL 33
unsigned long pingTimer[SONAR_NUM], loops = 0;
unsigned int cm[SONAR_NUM];
uint8_t currentSensor = 0;
NewPing sonar[SONAR_NUM] = { NewPing(41, 42, 200), NewPing(43, 44, 200) };
void setup() {
  Serial.begin(115200);
  pingTimer[0] = millis() + 75;
  for (uint8_t i = 1; i < SONAR_NUM; i++) pingTimer[i] = pingTimer[i - 1] + PING_INTERVAL;
}
void loop() {
  loops++;
  for (uint8_t i = 0; i < SONAR_NUM; i++) {
    if (millis() >= pingTimer[i]) {
      pingTimer[i] += PING_INTERVAL * SONAR_NUM;
      if (i == 0 && currentSensor == SONAR_NUM - 1) oneSensorCycle();
      sonar[currentSensor].timer_stop();
      currentSensor = i;
      cm[currentSensor] = 0;
      sonar[currentSensor].ping_timer(echoCheck);
    }
  }
}
void echoCheck() {
  if (sonar[currentSensor].check_timer()) cm[currentSensor] = sonar[currentSensor].ping_result / US_ROUNDTRIP_CM;
}
void oneSensorCycle() {
  Serial.print(cm[0]); Serial.print(" "); Serial.print(cm[1]); Serial.print(" "); Serial.println(loops > 200);
  loops = 0;
}`);
    t.sense('a', { centimetres: 25 }).sense('b', { centimetres: 300 }).run(0.4);
    // The second one sees nothing within 200 cm, and the program has not waited for either.
    expect(last(t)).toBe('25 0 1');
    t.sense('b', { centimetres: 60 }).run(0.3);
    const [near, far] = last(t).split(' ').map(Number) as [number, number];
    expect(near).toBe(25);
    expect(Math.abs(far - 60)).toBeLessThanOrEqual(1);
  });

  it('calls a function when an ADS1115 has a result, and when it is too high', () => {
    const board = { u: UNO, d: 'adafruit/ads1115-breakout', p: 'generic/potentiometer' };
    const wires = [...five('VIN'), 'u:D3 d:ALRT', 'u:3V3 d:A0'];
    const source = (start: string) => `
#include <Adafruit_ADS1X15.h>
Adafruit_ADS1115 ads;
volatile bool new_data = false;
int count = 0;
void onAlert() { new_data = true; }
void setup() {
  Serial.begin(115200);
  ads.begin();
  pinMode(3, INPUT);
  attachInterrupt(digitalPinToInterrupt(3), onAlert, FALLING);
  ${start}
}
void loop() {
  if (!new_data) return;
  new_data = false;
  count++;
  Serial.print(count); Serial.print(" "); Serial.println(ads.computeVolts(ads.getLastConversionResults()), 2);
}`;
    const on = new Trial(board, wires, source('ads.startADCReading(MUX_BY_CHANNEL[0], /*continuous=*/true);')).run(0.51);
    // 128 results in a second.
    expect(lines(on).length).toBeGreaterThan(58);
    expect(lines(on).length).toBeLessThan(66);
    expect(last(on)).toMatch(/ 3\.30$/);
    expect(new Trial(board, wires, source('ads.startComparator_SingleEnded(0, 10000);')).run(0.1).text).toContain('1 3.30');
    // 20000 counts are 3.75 V.
    expect(new Trial(board, wires, source('ads.startComparator_SingleEnded(0, 20000);')).run(0.1).text).toBe('');
  });

  it('says why the pulse is wrong when samples get lost', () => {
    const t = new Trial({ u: ESP, d: 'generic/max30102-module' }, ['u:3V3 d:VIN', 'u:GND1 d:GND1', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `
#include "MAX30105.h"
MAX30105 particleSensor;
void setup() { Serial.begin(115200); particleSensor.begin(Wire, I2C_SPEED_FAST); particleSensor.setup(60, 4, 2, 100, 411, 4096); }
void loop() {
  while (particleSensor.available() == false) particleSensor.check();
  long red = particleSensor.getRed(), infrared = particleSensor.getIR();
  particleSensor.nextSample();
}`).sense('d', { touch: 1 }).run(0.5);
    expect(t.notes).toEqual([expect.stringContaining('getFIFORed()')]);
  });

  it('knows the line that slows an ESP32 down for the HX711', () => {
    const t = new Trial({ u: ESP }, [], `
#include "HX711.h"
#include "soc/rtc.h"
HX711 scale;
void setup() { Serial.begin(115200); rtc_clk_cpu_freq_set(RTC_CPU_FREQ_80M); scale.begin(16, 4); Serial.println("HX711 Demo"); }
void loop() { delay(100); }`).run(0.1);
    expect(t.text).toBe('HX711 Demo');
  });
});
