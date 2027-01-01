import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';

/** The four wires of a module on I2C, for an Uno and for an ESP32. */
const four = (vcc = 'VCC', scl = 'SCL', sda = 'SDA', power = '5V') => [`u:${power} m:${vcc}`, 'u:GND1 m:GND', `u:A5 m:${scl}`, `u:A4 m:${sda}`];
const esp = (vcc = 'VCC', scl = 'SCL', sda = 'SDA') => [`u:3V3 m:${vcc}`, 'u:GND1 m:GND', `u:GPIO22 m:${scl}`, `u:GPIO21 m:${sda}`];
const lines = (t: Trial) => t.text.split('\n').map((l) => l.trim());
const last = (t: Trial) => lines(t).at(-1)!;

/** Reads places of a chip with plain Wire: get(at) for one byte, two(at) for a number with the low byte first, big(at) with the high one first. */
const plain = (address: string, setup: string, loop: string) => `
#include <Wire.h>
#define CHIP ${address}
void put(byte at, byte v) { Wire.beginTransmission(CHIP); Wire.write(at); Wire.write(v); Wire.endTransmission(); }
int get(byte at) { Wire.beginTransmission(CHIP); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(CHIP, 1); return Wire.read(); }
int two(byte at) { Wire.beginTransmission(CHIP); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(CHIP, 2); byte a = Wire.read(); byte b = Wire.read(); return (int16_t)(b << 8 | a); }
int big(byte at) { Wire.beginTransmission(CHIP); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(CHIP, 2); byte a = Wire.read(); byte b = Wire.read(); return (int16_t)(a << 8 | b); }
void setup() { Serial.begin(115200); Wire.begin(); ${setup} }
void loop() { ${loop} }`;

describe('ADXL345', () => {
  const adafruit = (address = '', more = '') => `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_ADXL345_U.h>
Adafruit_ADXL345_Unified accel = Adafruit_ADXL345_Unified(12345);
void setup() {
  Serial.begin(115200);
  if (!accel.begin(${address})) { Serial.println("none"); while (1); }
  accel.setRange(ADXL345_RANGE_16_G);
  ${more}
}
void loop() {
  sensors_event_t event;
  accel.getEvent(&event);
  Serial.print(event.acceleration.x); Serial.print(" "); Serial.print(event.acceleration.y); Serial.print(" "); Serial.println(event.acceleration.z);
  delay(200);
}`;

  it('feels where down is with the library of Adafruit', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-291' }, [...four(), 'm:SDO m:GND'], adafruit()).run(0.3);
    // It has nothing to tell in the first hundredth of a second. Then 256 steps of 0.004 g.
    expect(lines(t)[0]).toBe('0.00 0.00 0.00');
    expect(last(t)).toBe('0.00 0.00 10.04');
    t.sense('m', { roll: 90 }).run(0.3);
    expect(last(t)).toBe('0.00 10.04 0.00');
    t.sense('m', { roll: 0, pitch: 30 }).run(0.3);
    expect(last(t)).toBe('-5.02 0.00 8.71');
    expect(t.notes).toEqual([]);
  });

  it('has another address when SDO is high', () => {
    const wires = [...esp('VIN'), 'm:SDO m:3Vo'];
    expect(new Trial({ u: ESP, m: 'adafruit/adxl345-breakout' }, wires, adafruit('0x1D', 'delay(20);')).run(0.1).text).toBe('0.00 0.00 10.04');
    expect(new Trial({ u: ESP, m: 'adafruit/adxl345-breakout' }, wires, adafruit()).run(0.1).text).toBe('none');
  });

  it('answers a program that only uses Wire', () => {
    const read = 'Serial.print(two(0x32)); Serial.print(" "); Serial.print(two(0x34)); Serial.print(" "); Serial.println(two(0x36)); delay(100);';
    const wires = [...esp(), 'm:SDO m:GND', 'm:CS m:VCC'];
    const t = new Trial({ u: ESP, m: 'sparkfun/adxl345-breakout' }, wires, plain('0x53', 'Serial.println(get(0), HEX); put(0x2D, 8); delay(20);', read)).run(0.1);
    expect(lines(t)).toEqual(['E5', '0 0 256']);
    // 10 bits for 16 g: 32 steps for one g.
    const wide = new Trial({ u: ESP, m: 'sparkfun/adxl345-breakout' }, wires, plain('0x53', 'put(0x31, 3); put(0x2D, 8); delay(20);', read)).run(0.05);
    expect(last(wide)).toBe('0 0 32');
    expect(wide.notes).toEqual([]);
  });

  it('sleeps until somebody wakes it up', () => {
    const t = new Trial({ u: ESP, m: 'sparkfun/adxl345-breakout' }, [...esp(), 'm:SDO m:GND', 'm:CS m:VCC'], plain('0x53', '', 'Serial.println(two(0x36)); delay(100);')).run(0.15);
    expect(lines(t)).toEqual(['0', '0']);
    expect(t.notes.join()).toContain('sleeps after switching on');
  });

  it('works over SPI with the library of SparkFun', () => {
    const t = new Trial({ u: ESP, m: 'sparkfun/adxl345-breakout' }, ['u:3V3 m:VCC', 'u:GND1 m:GND', 'u:GPIO5 m:CS', 'u:GPIO18 m:SCL', 'u:GPIO23 m:SDA', 'u:GPIO19 m:SDO'], `
#include <SparkFun_ADXL345.h>
ADXL345 adxl = ADXL345(5);
void setup() { Serial.begin(115200); adxl.powerOn(); adxl.setRangeSetting(2); delay(20); }
void loop() {
  int x, y, z;
  adxl.readAccel(&x, &y, &z);
  Serial.print(x); Serial.print(", "); Serial.print(y); Serial.print(", "); Serial.println(z);
  delay(100);
}`).sense('m', { roll: 30 }).run(0.05);
    expect(t.text).toBe('0, 128, 222');
    expect(t.notes).toEqual([]);
  });

  it('counts taps and tells it on INT1', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-291' }, [...esp(), 'm:SDO m:GND', 'u:GPIO27 m:INT1'], `
#include <SparkFun_ADXL345.h>
ADXL345 adxl = ADXL345();
volatile int calls = 0;
void IRAM_ATTR hit() { calls++; }
void setup() {
  Serial.begin(115200);
  adxl.powerOn();
  adxl.setRangeSetting(16);
  adxl.setTapDetectionOnXYZ(0, 0, 1);
  adxl.setTapThreshold(50);
  adxl.setTapDuration(15);
  adxl.setImportantInterruptMapping(1, 1, 1, 1, 1);
  adxl.singleTapINT(1);
  attachInterrupt(digitalPinToInterrupt(27), hit, RISING);
}
void loop() {
  byte interrupts = adxl.getInterruptSource();
  if (adxl.triggered(interrupts, ADXL345_SINGLE_TAP)) { Serial.print("TAP "); Serial.println(calls); }
  delay(10);
}`).run(0.5);
    expect(t.text).toBe('');
    // A hand that shakes it knocks four times a second.
    t.sense('m', { shaking: 1 }).run(0.95);
    expect(lines(t)).toEqual(['TAP 1', 'TAP 2', 'TAP 3', 'TAP 4']);
    t.sense('m', { shaking: 0 }).run(1);
    expect(lines(t)).toHaveLength(4);
  });

  it('only tells about taps that a program has asked for', () => {
    const tap = (more: string) => plain('0x53', `put(0x2D, 8); put(0x1D, 40); put(0x21, 16); put(0x2A, 1); ${more}`, 'if (get(0x30) & 0x40) Serial.println("tap"); delay(10);');
    const wires = [...four(), 'm:SDO m:GND'];
    const deaf = new Trial({ u: UNO, m: 'generic/gy-291' }, wires, tap('')).sense('m', { shaking: 1 }).run(1);
    expect(deaf.text).toBe('');
    expect(deaf.notes.join()).toContain('0x2E');
    const t = new Trial({ u: UNO, m: 'generic/gy-291' }, wires, tap('put(0x2E, 0x40);')).sense('m', { shaking: 1 }).run(1);
    expect(lines(t).length).toBeGreaterThanOrEqual(3);
    expect(t.notes).toEqual([]);
  });

  it('is a spring that only touches for a moment: an interrupt sees each knock, a look now and then misses it', () => {
    const wires = ['m:S u:D2', 'm:+ u:5V', 'm:- u:GND1'];
    const counts = new Trial({ u: UNO, m: 'joy-it/ky-002' }, wires, 'volatile int n = 0;\nvoid hit() { n++; }\nvoid setup() { Serial.begin(9600); pinMode(2, INPUT); attachInterrupt(digitalPinToInterrupt(2), hit, FALLING); }\nvoid loop() { delay(500); Serial.println(n); }').run(0.6);
    expect(lines(counts)).toEqual(['0']);
    counts.sense('m', { shaking: 1 }).run(1);
    expect(lines(counts).at(-1)).toBe('4');
    counts.sense('m', { shaking: 0 }).run(1);
    expect(lines(counts).at(-1)).toBe('4');
    const looks = new Trial({ u: UNO, m: 'joy-it/ky-002' }, wires, 'void setup() { Serial.begin(9600); pinMode(2, INPUT); }\nvoid loop() { delay(200); if (digitalRead(2) == LOW) Serial.println("hit"); }').run(0.1);
    looks.sense('m', { shaking: 1 }).run(2);
    expect(lines(looks).length).toBeLessThan(4);
  });

  it('names the chip that is really on the module', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-521' }, four(), adafruit('0x68')).run(0.1);
    expect(t.text).toBe('none');
    expect(t.notes.join()).toContain('The chip on the module is MPU-6050, but the library looks for ADXL345');
  });

  it('says that begin() is missing', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-291' }, [...four(), 'm:SDO m:GND'], adafruit().replace(/if \(!accel[^\n]*\n[^\n]*\n/, '')).run(0.1);
    expect(t.notes.join()).toContain('begin()');
  });
});

describe('MPU-9250', () => {
  const asuki = (loop: string, setup = '') => `
#include <MPU9250_asukiaaa.h>
MPU9250_asukiaaa my;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  my.setWire(&Wire);
  my.beginAccel();
  my.beginGyro();
  my.beginMag();
  ${setup}
}
void loop() { ${loop} delay(200); }`;

  it('feels tilt and turning with the library of asukiaaa', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-9250' }, four(), asuki(`
  uint8_t id;
  if (my.readId(&id) == 0) { Serial.print(id, HEX); Serial.print(" "); }
  if (my.accelUpdate() == 0) { Serial.print(my.accelX()); Serial.print(" "); Serial.print(my.accelY()); Serial.print(" "); Serial.print(my.accelZ()); Serial.print(" "); Serial.print(my.accelSqrt()); }
  if (my.gyroUpdate() == 0) { Serial.print(" "); Serial.println(my.gyroZ()); }`)).sense('m', { roll: 30, spin: 100 }).run(0.3);
    // The library gives the values with the opposite sign.
    expect(last(t)).toBe('71 0.00 -0.50 -0.87 1.00 -100.10');
    expect(t.notes).toEqual([]);
  });

  it('finds north with the compass behind it', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-9250' }, esp(), asuki('if (my.magUpdate() == 0) Serial.println(my.magHorizDirection());')).sense('m', { heading: 0 }).run(0.4);
    expect(Number(last(t))).toBeCloseTo(0, 0);
    t.sense('m', { heading: 90 }).run(0.4);
    expect(Math.abs(Number(last(t)) - 90)).toBeLessThan(1);
    expect(t.notes).toEqual([]);
  });

  it('lets a program correct the compass', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-9250' }, esp(), asuki('my.magUpdate(); Serial.println(my.magX() - (my.magXOffset = 0, my.magX())); my.magXOffset = -50;', 'my.magXOffset = -50;')).run(0.3);
    expect(last(t)).toBe('-50.00');
  });

  it('works out how it lies with the library of Hideaki Tai', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-9250' }, esp(), `
#include "MPU9250.h"
MPU9250 mpu;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  delay(100);
  if (!mpu.setup(0x68)) { Serial.println("MPU connection failed."); while (1) delay(5000); }
  mpu.setMagneticDeclination(0);
}
void loop() {
  if (mpu.update()) {
    static uint32_t prev = millis();
    if (millis() > prev + 100) {
      Serial.print(mpu.getYaw(), 1); Serial.print(", "); Serial.print(mpu.getPitch(), 1); Serial.print(", "); Serial.println(mpu.getRoll(), 1);
      prev = millis();
    }
  }
}`).sense('m', { heading: 60, roll: 20, pitch: 0 }).run(1.5);
    const [yaw = 0, pitch = 0, roll = 0] = last(t).split(', ').map(Number);
    expect(Math.abs(yaw - 60)).toBeLessThan(1);
    expect(pitch).toBeCloseTo(0, 0);
    expect(Math.abs(roll - 20)).toBeLessThan(0.3);
    expect(t.notes).toEqual([]);
  });

  it('takes a slope for its zero when it is calibrated on one', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-9250' }, esp(), `
#include "MPU9250.h"
MPU9250 mpu;
void setup() {
  Serial.begin(115200); Wire.begin();
  MPU9250Setting setting; setting.accel_fs_sel = ACCEL_FS_SEL::A4G;
  if (!mpu.setup(0x68, setting)) { Serial.println("none"); while (1) delay(100); }
  mpu.calibrateAccelGyro();
  uint32_t end = millis() + 300; while (millis() < end) mpu.update();
  Serial.print(mpu.getAccX(), 2); Serial.print(" "); Serial.println(mpu.getAccZ(), 2);
}
void loop() {}`).sense('m', { pitch: 20 }).run(6);
    expect(last(t)).toMatch(/^-?0\.0\d -?1\.0\d$/);
    expect(t.notes.join()).toMatch(/flat|level/);
  });

  it('opens the door to its compass for plain Wire', () => {
    const more = `
int compass(byte at) { Wire.beginTransmission(0x0C); Wire.write(at); if (Wire.endTransmission(false)) return -1; Wire.requestFrom(0x0C, 1); return Wire.read(); }`;
    const t = new Trial({ u: ESP, m: 'generic/gy-9250' }, esp(), plain('0x68', 'Serial.println(get(0x75), HEX);', `Serial.println(compass(0)); delay(20); Serial.println(compass(0)); put(0x37, 2); Serial.println(compass(0), HEX); delay(5000);`).replace('void setup', `${more}\nvoid setup`)).run(0.2);
    expect(lines(t)).toEqual(['71', '-1', '-1', '48']);
    expect(t.notes.join()).toContain('Write 2 to register 0x37');
  });

  it('misses the compass on a module with an MPU-6500', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-6500' }, four(), asuki('uint8_t id; my.readId(&id); Serial.print(id, HEX); Serial.print(" "); my.accelUpdate(); Serial.print(my.accelZ()); Serial.print(" "); my.gyroUpdate(); Serial.print(my.gyroZ()); Serial.print(" "); Serial.println(my.magUpdate());')).sense('m', { spin: 50 }).run(0.5);
    expect(last(t)).toBe('70 -1.00 -50.05 2');
    expect(t.notes.join()).toContain('MPU-6500');
  });

  it('gives the compass values once until ST2 is read', () => {
    const program = plain('0x0C', `Wire.beginTransmission(0x68); Wire.write(0x37); Wire.write(2); Wire.endTransmission(); put(0x0A, 0x16); delay(50);`, 'Serial.println(two(3)); get(2); delay(100);');
    const t = new Trial({ u: ESP, m: 'generic/gy-9250' }, esp(), program).sense('m', { heading: 0 }).run(0.1);
    t.sense('m', { heading: 90 }).run(0.3);
    expect(new Set(lines(t)).size).toBe(1);
    expect(t.notes.join()).toContain('ST2 is not read');
  });

  it('works over SPI and tells on INT when a value is ready', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-9250' }, ['u:3V3 m:VCC', 'u:GND1 m:GND', 'u:GPIO18 m:SCL', 'u:GPIO23 m:SDA', 'u:GPIO19 m:AD0', 'u:GPIO5 m:NCS', 'u:GPIO27 m:INT'], `
#include <SPI.h>
byte one(byte at) { digitalWrite(5, LOW); SPI.transfer(at | 0x80); byte v = SPI.transfer(0); digitalWrite(5, HIGH); return v; }
void put(byte at, byte v) { digitalWrite(5, LOW); SPI.transfer(at); SPI.transfer(v); digitalWrite(5, HIGH); }
void setup() { Serial.begin(115200); pinMode(5, OUTPUT); digitalWrite(5, HIGH); pinMode(27, INPUT); SPI.begin(); put(0x37, 0x20); put(0x38, 1); Serial.println(one(0x75), HEX); delay(5); }
void loop() { Serial.print(digitalRead(27)); Serial.print(" "); one(0x3A); Serial.println((int16_t)(one(0x3F) << 8 | one(0x40))); delay(100); }`).run(0.05);
    expect(lines(t)).toEqual(['71', '1 16384']);
  });
});

describe('BNO055', () => {
  const wires = (more: string[] = []) => [...four('Vin'), ...more];
  const program = (loop: string, more = '') => `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BNO055.h>
#include <utility/imumaths.h>
Adafruit_BNO055 bno = Adafruit_BNO055(55, 0x28, &Wire);
void setup(void) {
  Serial.begin(115200);
  if (!bno.begin()) { Serial.print("Ooops, no BNO055 detected"); while (1); }
  delay(1000);
  bno.setExtCrystalUse(true);
  ${more}
}
void loop(void) { ${loop} delay(100); }`;

  it('gives angles in degrees', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/bno055-breakout' }, wires(), program(`
  sensors_event_t event;
  bno.getEvent(&event);
  Serial.print("X: "); Serial.print(event.orientation.x, 4);
  Serial.print(" Y: "); Serial.print(event.orientation.y, 4);
  Serial.print(" Z: "); Serial.println(event.orientation.z, 4);`))
      .sense('m', { heading: 90 })
      .run(3);
    expect(last(t)).toBe('X: 90.0000 Y: 0.0000 Z: 0.0000');
    t.sense('m', { heading: 200, roll: 30, pitch: -10 }).run(0.3);
    expect(last(t)).toBe('X: 200.0000 Y: -10.0000 Z: -30.0000');
    expect(t.notes).toEqual([]);
  });

  it('gives vectors, a quaternion and how well it is calibrated', () => {
    const t = new Trial({ u: ESP, m: 'adafruit/bno055-breakout' }, esp('Vin'), program(`
  imu::Vector<3> euler = bno.getVector(Adafruit_BNO055::VECTOR_EULER);
  imu::Vector<3> gravity = bno.getVector(Adafruit_BNO055::VECTOR_GRAVITY);
  imu::Quaternion quat = bno.getQuat();
  uint8_t system, gyro, accel, mag = 0;
  bno.getCalibration(&system, &gyro, &accel, &mag);
  Serial.print(euler.x()); Serial.print(" "); Serial.print(gravity.z()); Serial.print(" "); Serial.print(quat.w(), 3); Serial.print(" "); Serial.print(quat.z(), 3); Serial.print(" ");
  Serial.print(system); Serial.print(gyro); Serial.print(accel); Serial.print(mag); Serial.print(" "); Serial.println(bno.getTemp());`))
      .sense('m', { heading: 180, celsius: 24 })
      .run(4);
    expect(last(t)).toBe('180.00 9.81 0.000 -1.000 0300 24');
    // Whoever turns it to other sides sees how the numbers grow.
    for (const heading of [225, 270, 315]) t.sense('m', { heading }).run(0.2);
    expect(last(t)).toContain(' 3303 24');
    expect(t.notes).toEqual([]);
  });

  it('is told apart from a missing one and shows it with ADR', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/bno055-breakout' }, wires(['m:ADR m:3vo']), program('')).run(3);
    expect(t.text).toBe('Ooops, no BNO055 detected');
    expect(t.notes.join()).toContain('0x29');
  });

  it('waits in its setup mode for plain Wire', () => {
    const setup = 'Serial.println(get(0), HEX); delay(700); Serial.println(get(0), HEX);';
    const loop = 'two(0x1A); Serial.println(two(0x1A) / 16.0); put(0x3D, 0x0C); delay(20);';
    const t = new Trial({ u: UNO, m: 'adafruit/bno055-breakout' }, wires(), plain('0x28', setup, loop)).sense('m', { heading: 45 }).run(0.76);
    expect(lines(t).slice(0, 4)).toEqual(['FFFFFFFF', 'A0', '0.00', '45.00']);
    expect(t.notes.join()).toContain('Write delay(700)');
    expect(t.notes.join()).toContain('setup mode');
  });

  it('starts again when RST is low for a moment', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/bno055-breakout' }, wires(['u:D7 m:RST']), plain('0x28', 'pinMode(7, OUTPUT); digitalWrite(7, HIGH); delay(500); put(0x3D, 12); Serial.println(get(0x3D)); digitalWrite(7, LOW); delay(5); digitalWrite(7, HIGH); delay(100); Serial.println(get(0)); delay(700); Serial.println(get(0x3D));', 'delay(1000);')).run(1.5);
    expect(lines(t)).toEqual(['28', '-1', '16']);
  });
});

describe('Compass chips', () => {
  const qmc = (setup = 'compass.init();', loop = '') => `
#include <QMC5883LCompass.h>
QMC5883LCompass compass;
void setup() { Serial.begin(115200); ${setup} }
void loop() {
  compass.read();
  int a = compass.getAzimuth();
  char where[4] = "   ";
  compass.getDirection(where, a);
  ${loop || 'Serial.print(compass.getX()); Serial.print(" "); Serial.print(compass.getY()); Serial.print(" "); Serial.print(compass.getZ()); Serial.print(" "); Serial.print(a); Serial.print(" "); Serial.print(compass.getBearing(a)); Serial.println(where);'}
  delay(100);
}`;

  it('finds north with a QMC5883L', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-271' }, four(), qmc()).run(0.35);
    // 25.4 microtesla along the ground, 40.9 down, 3000 steps for 100 of them.
    expect(last(t)).toBe('762 0 -1227 0 0  N');
    t.sense('m', { heading: 90 }).run(0.3);
    expect(last(t)).toBe('0 762 -1227 90 4  E');
    t.sense('m', { heading: 250 }).run(0.3);
    // The library counts backwards west of north.
    expect(last(t)).toBe('-261 -716 -1227 -110 11WSW');
    // Tilted by 20 degrees it shows a wrong direction, like every compass without a second sensor.
    t.sense('m', { heading: 90, pitch: 20 }).run(0.3);
    expect(last(t).split(' ')[3]).toBe('61');
    expect(t.notes).toEqual([]);
  });

  it('corrects and smooths as the library does', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-271' }, four(), qmc('compass.init(); compass.setCalibration(-662, 862, -762, 762, -1227, 1227); compass.setSmoothing(4, false);', 'Serial.println(compass.getX());')).run(0.55);
    // The first reading comes too early and is 0. Then 662 steps times 1.2 with a quarter more each time.
    expect(lines(t)[0]).toBe('-30');
    expect(last(t)).toBe('796');
  });

  it('calibrates while somebody turns it', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-271' }, four(), qmc('compass.init(); compass.calibrate(); Serial.println(compass.getCalibrationOffset(0), 1); Serial.println(compass.getCalibrationScale(1), 2);', 'delay(1000);'));
    for (let i = 0; i < 9; i++) t.sense('m', { heading: i * 45, roll: i === 4 ? 180 : 0 }).run(1);
    t.run(2);
    expect(lines(t)[0]).toBe('0.0');
    expect(Number(lines(t)[1])).toBeGreaterThan(1);
  });

  it('answers plain Wire: waiting, two ranges, new values', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-271' }, [...esp(), 'u:GPIO4 m:DRDY'], plain('0x0D', 'pinMode(4, INPUT); Serial.println(get(0x0D)); two(0); two(0); Serial.println(two(0)); put(0x0B, 1); put(0x09, 0x01); delay(120); Serial.println(get(6)); Serial.println(digitalRead(4)); Serial.print(two(0)); two(2); two(4); Serial.println(); Serial.println(digitalRead(4)); put(0x09, 0x1D); delay(20); Serial.println(two(0)); put(0x0A, 0x80); Serial.println(get(9));', 'delay(100);')).run(0.5);
    expect(lines(t)).toEqual(['255', '0', '1', '1', '3048', '0', '762', '0']);
    expect(t.notes.join()).toContain('is waiting');
  });

  it('tells about the wrong library: two chips on modules that look the same', () => {
    const hmc = (loop = '') => `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_HMC5883_U.h>
Adafruit_HMC5883_Unified mag = Adafruit_HMC5883_Unified(12345);
void setup() { Serial.begin(115200); if (!mag.begin()) Serial.println("none"); delay(500); }
void loop() {
  sensors_event_t event;
  mag.getEvent(&event);
  ${loop}
  Serial.print(event.magnetic.x); Serial.print(" "); Serial.print(event.magnetic.y); Serial.print(" "); Serial.println(event.magnetic.z);
  delay(500);
}`;
    const wrong = new Trial({ u: UNO, m: 'generic/gy-271' }, four(), hmc()).run(0.8);
    expect(last(wrong)).toBe('-0.09 -0.09 -0.10');
    expect(wrong.notes.join()).toContain('this module carries a QMC5883L');
    const right = new Trial({ u: UNO, m: 'generic/gy-273' }, four(), hmc('Serial.print(atan2(event.magnetic.y, event.magnetic.x) * 180 / PI, 0); Serial.print(" ");')).sense('m', { heading: 45 }).run(0.8);
    // The library divides by 1100 and 980, the chip gives 1090 for each axis.
    expect(last(right)).toBe('45 17.82 17.82 -45.51');
    expect(right.notes).toEqual([]);
    const other = new Trial({ u: UNO, m: 'generic/gy-273' }, four(), qmc()).run(0.3);
    expect(last(other)).toBe('0 0 0 0 0  N');
    expect(other.notes.join()).toContain('this module carries an HMC5883L');
  });

  it('does not take a search for all addresses as a mistake', () => {
    const scan = 'for (byte a = 1; a < 127; a++) { Wire.beginTransmission(a); if (Wire.endTransmission() == 0) Serial.println(a, HEX); } delay(200);';
    const t = new Trial({ u: UNO, m: 'generic/gy-271' }, four(), plain('0', '', scan)).run(0.5);
    expect(lines(t)[0]).toBe('D');
    expect(t.notes).toEqual([]);
  });

  it('knows both chips with the library of DFRobot', () => {
    const code = (address: string) => `
#include <DFRobot_QMC5883.h>
DFRobot_QMC5883 compass(&Wire, ${address});
void setup() { Serial.begin(115200); if (!compass.begin()) Serial.println("none"); Serial.println(compass.isQMC()); delay(200); }
void loop() {
  compass.setDeclinationAngle(0);
  sVector_t mag = compass.readRaw();
  compass.getHeadingDegrees();
  Serial.print(mag.XAxis); Serial.print(" "); Serial.print(mag.YAxis); Serial.print(" "); Serial.println(mag.HeadingDegress);
  delay(100);
}`;
    const q = new Trial({ u: UNO, m: 'generic/gy-271' }, four(), code('QMC5883_ADDRESS')).sense('m', { heading: 200 }).run(0.6);
    expect(lines(q)[0]).toBe('1');
    expect(last(q)).toBe('-716 -261 200.03');
    const h = new Trial({ u: UNO, m: 'generic/gy-273' }, four(), code('HMC5883L_ADDRESS')).sense('m', { heading: 200 }).run(0.8);
    expect(lines(h)[0]).toBe('0');
    expect(last(h).split(' ')[0]).toBe('-260');
    expect(new Trial({ u: UNO, m: 'generic/gy-271' }, four(), code('0x0C')).run(0.3).notes.join()).toContain('QMC5883_ADDRESS');
  });

  it('measures once and then rests until the HMC5883L is told otherwise', () => {
    const t = new Trial({ u: ESP, m: 'generic/gy-273' }, esp(), plain('0x1E', 'Serial.print((char)get(10)); Serial.print((char)get(11)); Serial.println((char)get(12)); put(0, 0x71); put(1, 0xA0); put(2, 1); delay(10); big(3); big(5); big(7); put(2, 1); delay(10); Serial.println(big(3)); Serial.println(big(5)); big(7); put(0, 0x70); put(1, 0x20);', 'Serial.println(big(3)); big(5); big(7); delay(200);')).run(1.5);
    // The chip tests itself with 1.16 gauss at x and 1.08 at z.
    expect(lines(t).slice(0, 3)).toEqual(['H43', '452', '421']);
    expect(t.notes.join()).toContain('has measured once and stopped');
  });
});

describe('LIS3DH', () => {
  const adafruit = (make: string, setup = '', loop = 'lis.read(); Serial.print(lis.x_g, 3); Serial.print(" "); Serial.print(lis.y_g, 3); Serial.print(" "); Serial.println(lis.z_g, 3); delay(100);', begin = '') => `
#include <Wire.h>
#include <SPI.h>
#include <Adafruit_LIS3DH.h>
#include <Adafruit_Sensor.h>
Adafruit_LIS3DH lis = ${make};
void setup() { Serial.begin(115200); if (!lis.begin(${begin})) { Serial.println("none"); while (1) yield(); } ${setup} }
void loop() { ${loop} }`;
  const M = 'adafruit/lis3dh-breakout';

  it('feels where down is, over two wires and over four', () => {
    const t = new Trial({ u: UNO, m: M }, four('VIN'), adafruit('Adafruit_LIS3DH()', 'Serial.println(lis.getDeviceID(), HEX); lis.setRange(LIS3DH_RANGE_4_G); Serial.println(2 << lis.getRange());')).run(0.3);
    expect(lines(t).slice(0, 2)).toEqual(['33', '4']);
    expect(last(t)).toBe('0.000 0.000 1.000');
    // Half a g is 250 steps of 0.002 g.
    t.sense('m', { pitch: 30 }).run(0.2);
    expect(last(t)).toBe('-0.500 0.000 0.866');
    expect(t.notes).toEqual([]);
    const spi = ['u:5V m:VIN', 'u:GND1 m:GND', 'u:D13 m:SCL', 'u:D11 m:SDA', 'u:D12 m:SDO', 'u:D10 m:CS'];
    for (const make of ['Adafruit_LIS3DH(10)', 'Adafruit_LIS3DH(10, 11, 12, 13)']) expect(last(new Trial({ u: UNO, m: M }, spi, adafruit(make)).run(0.2))).toBe('0.000 0.000 1.000');
  });

  it('is a button that listens for two taps', () => {
    const loop = 'uint8_t c = lis.getClick(); if (c & 0x30) { Serial.println(c, HEX); } delay(10);';
    const t = new Trial({ u: UNO, m: M }, four('VIN'), adafruit('Adafruit_LIS3DH()', 'lis.setClick(2, 80);', loop)).run(0.3);
    expect(t.text).toBe('');
    t.sense('m', { shaking: 1 }).run(1);
    expect(lines(t)[0]).toMatch(/^6[1-9A-F]$/);
  });

  it('tells about a movement at its pin', () => {
    const wires = [...four('VIN'), 'm:INT1 u:D2'];
    // More than 0.5 g along X: 32 steps of 16 thousandths.
    const setup = 'put(0x20, 0x57); put(0x22, 0x40); put(0x30, 0x02); put(0x32, 32); put(0x24, 0x08);';
    const t = new Trial({ u: UNO, m: M }, wires, plain('0x18', setup, 'if (digitalRead(2)) Serial.println(get(0x31), HEX); delay(20);')).run(0.2);
    expect(t.text).toBe('');
    t.sense('m', { pitch: -60 }).run(0.1);
    expect(lines(t)[0]).toBe('42');
  });

  it('goes on to the next place only when asked to', () => {
    const t = new Trial({ u: UNO, m: M }, four('VIN'), plain('0x18', 'put(0x20, 0x57); delay(20);', 'Serial.print(two(0xAC)); Serial.print(" "); Serial.println(two(0x2D)); delay(100);')).run(0.05);
    // 256 steps of 4 thousandths at the left end of the number: 250 << 6. Without the highest bit the same byte comes twice.
    expect(t.text).toBe(`${250 << 6} ${0x3e3e}`);
    const asleep = new Trial({ u: UNO, m: M }, four('VIN'), plain('0x18', '', 'Serial.println(two(0xAC)); delay(100);')).run(0.15);
    expect(last(asleep)).toBe('0');
    expect(asleep.notes.join()).toContain('does not measure after switching on');
  });

  it('works with the library of SparkFun', () => {
    const code = (make: string) => `
#include "SparkFunLIS3DH.h"
#include "Wire.h"
#include "SPI.h"
LIS3DH myIMU${make};
void setup() { Serial.begin(115200); if (myIMU.begin() != IMU_SUCCESS) Serial.println("trouble"); delay(50); }
void loop() { Serial.print(myIMU.readFloatAccelX(), 2); Serial.print(" "); Serial.println(myIMU.readFloatAccelZ(), 2); delay(100); }`;
    const S = 'sparkfun/lis3dh-breakout';
    const t = new Trial({ u: ESP, m: S }, esp(), code('')).run(0.2);
    expect(last(t)).toBe('0.00 1.00');
    // The resistor on the board makes the address 0x19, ground at the pin 0x18.
    expect(new Trial({ u: ESP, m: S }, [...esp(), 'm:SDO m:GND'], code('')).run(0.06).text).toContain('trouble');
    expect(last(new Trial({ u: ESP, m: S }, [...esp(), 'm:SDO m:GND'], code('(I2C_MODE, 0x18)')).run(0.2))).toBe('0.00 1.00');
  });
});

describe('LSM6DS3 and its sisters', () => {
  const adafruit = (kind: string, begin = 'begin_I2C()', setup = '', loop = '') => `
#include <Adafruit_${kind}.h>
Adafruit_${kind} imu;
void setup() { Serial.begin(115200); if (!imu.${begin}) { Serial.println("none"); while (1) delay(10); } ${setup} }
void loop() {
  ${loop || `sensors_event_t accel, gyro, temp;
  imu.getEvent(&accel, &gyro, &temp);
  Serial.print(accel.acceleration.x); Serial.print(" "); Serial.print(accel.acceleration.z); Serial.print(" "); Serial.print(gyro.gyro.z); Serial.print(" "); Serial.println(temp.temperature);`}
  delay(100);
}`;
  const C = 'adafruit/lsm6ds3tr-c-breakout';
  const X = 'adafruit/lsm6dsox-breakout';
  const SPI = ['u:5V m:VIN', 'u:GND1 m:GND', 'u:D13 m:SCL', 'u:D11 m:SDA', 'u:D12 m:DO', 'u:D10 m:CS'];

  it('feels where down is and how fast it turns', () => {
    for (const [part, kind] of [[C, 'LSM6DS3TRC'], [X, 'LSM6DSOX']] as const) {
      const t = new Trial({ u: UNO, m: part }, four('VIN'), adafruit(kind)).sense('m', { celsius: 21.5, spin: 90 }).run(0.3);
      // 90 degrees a second are 1.57 radians.
      expect(last(t)).toBe('0.00 9.81 1.57 21.50');
      t.sense('m', { pitch: 30, spin: 0 }).run(0.2);
      expect(last(t)).toBe('-4.90 8.49 0.00 21.50');
      expect(t.notes).toEqual([]);
    }
  });

  it('speaks over four wires and has a second address', () => {
    for (const begin of ['begin_SPI(10)', 'begin_SPI(10, 13, 12, 11)']) expect(last(new Trial({ u: UNO, m: X }, SPI, adafruit('LSM6DSOX', begin)).run(0.3)).slice(0, 9)).toBe('0.00 9.81');
    const wires = [...four('VIN'), 'm:DO m:3Vo'];
    expect(last(new Trial({ u: UNO, m: C }, wires, adafruit('LSM6DS3TRC', 'begin_I2C(0x6B)')).run(0.3)).slice(0, 9)).toBe('0.00 9.81');
    expect(new Trial({ u: UNO, m: C }, wires, adafruit('LSM6DS3TRC')).run(0.3).text).toBe('none');
  });

  it('says which library fits the chip', () => {
    const t = new Trial({ u: UNO, m: C }, four('VIN'), adafruit('LSM6DS3')).run(0.3);
    expect(t.text).toBe('none');
    expect(t.notes.join()).toContain('LSM6DS3TR-C');
    expect(new Trial({ u: UNO, m: X }, four('VIN'), adafruit('LSM6DS3TRC')).run(0.3).notes.join()).toContain('Adafruit_LSM6DSOX.h');
    expect(last(new Trial({ u: UNO, m: 'generic/gy-lsm6ds3' }, four('VIN'), adafruit('LSM6DS3')).sense('m', { celsius: 30 }).run(0.3))).toBe('0.00 9.81 0.00 30.00');
  });

  it('wakes up when it is shaken', () => {
    const t = new Trial({ u: UNO, m: X }, four('VIN'), adafruit('LSM6DSOX', 'begin_I2C()', 'imu.setAccelDataRate(LSM6DS_RATE_12_5_HZ); imu.enableWakeup(true);', 'if (imu.shake()) Serial.println("shaken");')).run(0.5);
    expect(t.text).toBe('');
    t.sense('m', { shaking: 1 }).run(1);
    expect(last(t)).toBe('shaken');
  });

  it('tells by a pin that something new is there, and finds taps', () => {
    const wires = [...four('VIN'), 'm:INT1 u:D2'];
    const ready = new Trial({ u: UNO, m: C }, wires, plain('0x6A', 'put(0x0D, 1); put(0x10, 0x20);', 'if (digitalRead(2)) { Serial.println(two(0x2C)); }')).run(0.4);
    // 26 a second, one step is 0.061 thousandths of a g.
    expect(lines(ready).length).toBeGreaterThanOrEqual(9);
    expect(lines(ready).length).toBeLessThanOrEqual(11);
    expect(last(ready)).toBe('16393');
    // The values of ST for single taps: 416 a second, all three axes, the event on the first pin.
    const tap = new Trial({ u: UNO, m: C }, wires, plain('0x6A', 'put(0x10, 0x60); put(0x58, 0x8E); put(0x59, 0x89); put(0x5A, 0x06); put(0x5B, 0); put(0x5E, 0x40);', 'if (digitalRead(2)) { Serial.println("tap"); delay(100); }')).run(0.3);
    expect(tap.text).toBe('');
    tap.sense('m', { shaking: 1 }).run(1);
    expect(lines(tap).length).toBe(4);
  });

  it('counts steps while a hand shakes it, and stays honest about the TR-C', () => {
    const steps = (part: string, kind: string) => new Trial({ u: UNO, m: part }, four('VIN'), adafruit(kind, 'begin_I2C()', 'imu.enablePedometer(true);', 'Serial.println(imu.readPedometer());')).run(0.5).sense('m', { shaking: 1 }).run(2);
    const t = steps('generic/gy-lsm6ds3', 'LSM6DS3');
    expect(lines(t)[0]).toBe('0');
    expect(Number(last(t))).toBeGreaterThanOrEqual(3);
    expect(Number(last(t))).toBeLessThanOrEqual(5);
    // The library sets the bit of the older chip, and the TR-C has it somewhere else.
    const c = steps(C, 'LSM6DS3TRC');
    expect(last(c)).toBe('0');
    expect(c.notes.join()).toContain('0x19');
  });

  it('lets one program know two of the chips', () => {
    const t = new Trial({ u: ESP, m: X }, esp('VIN'), `
#include <Adafruit_LSM6DS3TRC.h>
#include <Adafruit_LSM6DSOX.h>
Adafruit_LSM6DS3TRC first;
Adafruit_LSM6DSOX second;
void setup() { Serial.begin(115200); Serial.print(first.begin_I2C()); Serial.println(second.begin_I2C()); Serial.println(second.getAccelRange() == LSM6DS_ACCEL_RANGE_4_G); }
void loop() {}`).run(0.3);
    expect(lines(t)[0]).toBe('01');
  });

  it('works with both libraries of SparkFun', () => {
    const old = `
#include "SparkFunLSM6DS3.h"
#include "Wire.h"
LSM6DS3 myIMU(I2C_MODE, 0x6A);
void setup() { Serial.begin(115200); Serial.println(myIMU.begin()); }
void loop() { Serial.print(myIMU.readFloatAccelX(), 2); Serial.print(" "); Serial.print(myIMU.readFloatAccelZ(), 2); Serial.print(" "); Serial.print(myIMU.readFloatGyroZ(), 1); Serial.print(" "); Serial.println(myIMU.readTempC(), 1); delay(100); }`;
    const t = new Trial({ u: ESP, m: 'generic/gy-lsm6ds3' }, esp('VIN'), old).sense('m', { roll: 60, spin: -50, celsius: 27 }).run(0.3);
    expect(lines(t)[0]).toBe('0');
    expect(last(t)).toBe('0.00 0.50 -50.0 27.0');
    const code = (more: string) => `
#include "SparkFunLSM6DSO.h"
#include "Wire.h"
LSM6DSO myIMU;
void setup() { Serial.begin(115200); Wire.begin(); if (myIMU.begin()) Serial.println("Ready."); else Serial.println("Freezing"); ${more} }
void loop() { Serial.print(myIMU.readFloatAccelX(), 3); Serial.print(" "); Serial.print(myIMU.readFloatAccelZ(), 3); Serial.print(" "); Serial.print(myIMU.readFloatGyroZ(), 2); Serial.print(" "); Serial.println(myIMU.readTempF(), 1); delay(100); }`;
    const S = 'sparkfun/lsm6dso-breakout';
    const n = new Trial({ u: ESP, m: S }, esp('3V3'), code('myIMU.initialize(BASIC_SETTINGS); Serial.println(myIMU.getAccelRange()); Serial.println(myIMU.getGyroDataRate());')).sense('m', { spin: 45, celsius: 25 }).run(0.3);
    expect(lines(n).slice(0, 3)).toEqual(['Ready.', '8', '416.00']);
    expect(last(n)).toBe('0.000 1.000 44.99 77.0');
    // Without initialize the chip goes on sleeping.
    const asleep = new Trial({ u: ESP, m: S }, esp('3V3'), code('')).run(0.3);
    expect(last(asleep).slice(0, 11)).toBe('0.000 0.000');
    expect(asleep.notes.join()).toContain('sleeps after switching on');
  });
});

describe('VL53L1X', () => {
  const P = 'pololu/vl53l1x-carrier';
  const wires = four('VIN');
  const pololu = (setup = 'sensor.startContinuous(50);', loop = 'Serial.println(sensor.read()); if (sensor.timeoutOccurred()) Serial.println("late");') => `
#include <Wire.h>
#include <VL53L1X.h>
VL53L1X sensor;
void setup() {
  Serial.begin(115200); Wire.begin(); Wire.setClock(400000);
  sensor.setTimeout(500);
  if (!sensor.init()) { Serial.println("Failed to detect and initialize sensor!"); while (1); }
  sensor.setDistanceMode(VL53L1X::Long);
  sensor.setMeasurementTimingBudget(50000);
  ${setup}
}
void loop() { ${loop} }`;

  it('measures with the library of Pololu', () => {
    const t = new Trial({ u: UNO, m: P }, wires, pololu()).run(1.02);
    // 50 thousandths of a second for each one.
    expect(lines(t).length).toBeGreaterThanOrEqual(17);
    expect(lines(t).length).toBeLessThanOrEqual(20);
    expect(new Set(lines(t))).toEqual(new Set(['300']));
    t.sense('m', { centimetres: 123.4 }).run(0.3);
    expect(last(t)).toBe('1234');
    expect(t.notes).toEqual([]);
  });

  it('tells how well a measurement went', () => {
    const show = 'sensor.read(); Serial.print(sensor.ranging_data.range_mm); Serial.print(" "); Serial.println(VL53L1X::rangeStatusToString(sensor.ranging_data.range_status));';
    const t = new Trial({ u: UNO, m: P }, wires, pololu('sensor.startContinuous(50); Serial.println(sensor.getMeasurementTimingBudget() / 1000);', show)).run(0.5);
    expect(Math.abs(Number(lines(t)[0]) - 50)).toBeLessThanOrEqual(1);
    // Nothing to compare the first one with.
    expect(lines(t)[1]).toBe('300 range valid, no wrap check fail');
    expect(last(t)).toBe('300 range valid');
    expect(t.sense('m', { centimetres: 390 }).run(0.3).text.endsWith('0 signal fail')).toBe(true);
    // The short setting sees 1.36 m at most. With 140 ms the long one gets to 4 m.
    const near = new Trial({ u: UNO, m: P }, wires, pololu('sensor.setDistanceMode(VL53L1X::Short); sensor.startContinuous(50);', show)).sense('m', { centimetres: 150 }).run(0.5);
    expect(last(near)).toBe('0 out of bounds fail');
    const slow = new Trial({ u: UNO, m: P }, wires, pololu('sensor.setMeasurementTimingBudget(140000); sensor.startContinuous(140);', show)).sense('m', { centimetres: 390 }).run(1);
    expect(last(slow)).toBe('3900 range valid');
  });

  it('waits in vain when nobody has started it', () => {
    const t = new Trial({ u: UNO, m: P }, wires, pololu('')).run(0.7);
    expect(lines(t)).toEqual(['0', 'late']);
    expect(t.notes.join()).toContain('startContinuous(50)');
    expect(new Trial({ u: UNO, m: P }, wires, pololu('', 'Serial.println(sensor.readRangeSingleMillimeters());')).run(0.5).text).toContain('300');
  });

  it('lets two of them share the wires', () => {
    const code = `
#include <Wire.h>
#include <VL53L1X.h>
VL53L1X sensors[2];
const uint8_t pins[2] = { 7, 8 };
void setup() {
  Serial.begin(115200); Wire.begin();
  for (int i = 0; i < 2; i++) { pinMode(pins[i], OUTPUT); digitalWrite(pins[i], LOW); }
  for (int i = 0; i < 2; i++) {
    pinMode(pins[i], INPUT); delay(10);
    sensors[i].setTimeout(500);
    if (!sensors[i].init()) { Serial.print("Failed "); Serial.println(i); while (1); }
    sensors[i].setAddress(0x2A + i);
    sensors[i].startContinuous(50);
  }
}
void loop() { Serial.print(sensors[0].read()); Serial.print(" "); Serial.println(sensors[1].read()); }`;
    const t = new Trial({ u: UNO, a: P, b: P }, ['u:5V a:VIN', 'a:VIN b:VIN', 'u:GND1 a:GND', 'a:GND b:GND', 'u:A5 a:SCL', 'a:SCL b:SCL', 'u:A4 a:SDA', 'a:SDA b:SDA', 'u:D7 a:XSHUT', 'u:D8 b:XSHUT'], code).sense('a', { centimetres: 20 }).sense('b', { centimetres: 80 }).run(0.5);
    expect(lines(t).at(-2)).toBe('200 800');
  });

  it('measures with the library of Adafruit, which waits for a word of thanks', () => {
    const code = (thanks: string) => `
#include "Adafruit_VL53L1X.h"
#define IRQ_PIN 2
#define XSHUT_PIN 3
Adafruit_VL53L1X vl53 = Adafruit_VL53L1X(XSHUT_PIN, IRQ_PIN);
void setup() {
  Serial.begin(115200);
  Wire.begin();
  if (!vl53.begin(0x29, &Wire)) { Serial.print(F("Error on init of VL sensor: ")); Serial.println(vl53.vl_status); while (1) delay(10); }
  Serial.println(vl53.sensorID(), HEX);
  if (!vl53.startRanging()) { Serial.println("no start"); while (1) delay(10); }
  vl53.setTimingBudget(50);
  Serial.println(vl53.getTimingBudget());
}
void loop() {
  if (vl53.dataReady()) {
    int16_t distance = vl53.distance();
    if (distance == -1) { Serial.println("none"); return; }
    Serial.print(distance); Serial.print(" "); Serial.println(digitalRead(IRQ_PIN));
    ${thanks}
  }
}`;
    const all = [...wires, 'm:XSHUT u:D3', 'm:GPIO1 u:D2'];
    const t = new Trial({ u: UNO, m: P }, all, code('vl53.clearInterrupt();')).run(0.6);
    expect(lines(t).slice(0, 3)).toEqual(['EACC', '50', '300 1']);
    t.sense('m', { centimetres: 77 }).run(0.3);
    expect(last(t)).toBe('770 1');
    expect(t.notes).toEqual([]);
    const rude = new Trial({ u: UNO, m: P }, all, code('')).run(0.6);
    rude.sense('m', { centimetres: 77 }).run(0.3);
    expect(last(rude)).toBe('300 1');
    expect(rude.notes.join()).toContain('clearInterrupt()');
  });

  it('measures with the library of SparkFun', () => {
    const t = new Trial({ u: ESP, m: P }, esp('VIN'), `
#include <Wire.h>
#include "SparkFun_VL53L1X.h"
SFEVL53L1X distanceSensor;
void setup() {
  Wire.begin(); Serial.begin(115200);
  if (distanceSensor.begin() != 0) { Serial.println("Sensor failed to begin"); while (1); }
  Serial.println("Sensor online!");
  distanceSensor.setDistanceModeShort();
  Serial.println(distanceSensor.getDistanceMode());
}
void loop() {
  distanceSensor.startRanging();
  while (!distanceSensor.checkForDataReady()) { delay(1); }
  int distance = distanceSensor.getDistance();
  distanceSensor.clearInterrupt();
  distanceSensor.stopRanging();
  Serial.print(distance * 0.0393701 / 12.0, 2); Serial.print(" "); Serial.println(distanceSensor.getRangeStatus());
}`).run(1);
    expect(lines(t).slice(0, 2)).toEqual(['Sensor online!', '1']);
    expect(last(t)).toBe('0.98 0');
  });

  it('corrects a cover in front of it and knows both ranges by the numbers of SparkFun', () => {
    const t = new Trial({ u: ESP, m: P }, esp('VIN'), `
#include <Wire.h>
#include "SparkFun_VL53L1X.h"
SFEVL53L1X eye(Wire);
int far() { eye.startRanging(); while (!eye.checkForDataReady()) delay(1); int d = eye.getDistance(); eye.clearInterrupt(); eye.stopRanging(); return d; }
void setup() {
  Wire.begin(); Serial.begin(115200); eye.begin();
  Serial.print(eye.getDistanceMode() == DISTANCE_LONG); Serial.print(DISTANCE_SHORT); Serial.println(DISTANCE_LONG);
  Serial.println(far()); eye.setOffset(25); Serial.println(eye.getOffset()); Serial.println(far());
  eye.setTimingBudgetInMs(50); eye.setIntermeasurementPeriod(60); Serial.println(eye.getTimingBudgetInMs());
}
void loop() {}`).run(1.5);
    const [mode, plainly, offset, moved, budget] = lines(t);
    expect([mode, offset, budget]).toEqual(['112', '25', '50']);
    expect(Number(moved) - Number(plainly)).toBe(25);
  });

  it('is not the VL53L0X', () => {
    const wrong = new Trial({ u: UNO, m: 'pololu/vl53l0x-carrier' }, wires, pololu()).run(0.2);
    expect(wrong.text).toBe('Failed to detect and initialize sensor!');
    expect(wrong.notes.join()).toContain('VL53L0X');
    const old = new Trial({ u: UNO, m: P }, wires, '#include <Wire.h>\n#include <VL53L0X.h>\nVL53L0X s;\nvoid setup() { Serial.begin(115200); Wire.begin(); Serial.println(s.init()); }\nvoid loop() {}').run(0.2);
    expect(old.text).toBe('0');
    expect(old.notes.join()).toContain('VL53L1X');
  });
});

describe('TF-Luna', () => {
  const L = 'benewake/tf-luna';
  /** The way tutorials take a message apart: two times 0x59, seven more bytes, the last one is the sum. */
  const frames = (port: string, open: string) => `
${port}
int dist, strength; float temprature; int check, i; int uart[9]; const int HEADER = 0x59;
void setup() { Serial.begin(115200); ${open} }
void loop() {
  if (Serial1.available() >= 9) {
    if (Serial1.read() == HEADER) {
      uart[0] = HEADER;
      if (Serial1.read() == HEADER) {
        uart[1] = HEADER;
        for (i = 2; i < 9; i++) uart[i] = Serial1.read();
        check = uart[0] + uart[1] + uart[2] + uart[3] + uart[4] + uart[5] + uart[6] + uart[7];
        if (uart[8] == (check & 0xff)) {
          dist = uart[2] + uart[3] * 256;
          strength = uart[4] + uart[5] * 256;
          temprature = (uart[6] + uart[7] * 256) / 8.0 - 256;
          Serial.print(dist); Serial.print(" "); Serial.print(strength); Serial.print(" "); Serial.println(temprature);
        }
      }
    }
  }
}`;

  it('sends nine bytes a hundred times in a second', () => {
    const mega = new Trial({ u: 'arduino/mega-2560-rev3', m: L }, ['u:5V1 m:5V', 'u:GND1 m:GND', 'u:D19 m:SCL', 'u:D18 m:SDA'], frames('', 'Serial1.begin(115200);')).sense('m', { centimetres: 200 }).run(1.005);
    const seen = lines(mega).filter((l) => l.startsWith('200 1600 '));
    expect(seen.length).toBeGreaterThanOrEqual(95);
    expect(seen.length).toBeLessThanOrEqual(100);
  });

  it('answers orders on the serial line', () => {
    const code = `
const byte version[] = {0x5A, 0x04, 0x01, 0x00}, slow[] = {0x5A, 0x06, 0x03, 0x0A, 0x00, 0x00}, stop[] = {0x5A, 0x05, 0x07, 0x00, 0x00};
void setup() { Serial.begin(115200); Serial2.begin(115200, SERIAL_8N1, 16, 17); delay(20); Serial2.write(stop, 5); delay(30); while (Serial2.available()) Serial2.read();
  Serial2.write(version, 4); delay(20); while (Serial2.available()) { Serial.print(Serial2.read(), HEX); Serial.print(" "); } Serial.println();
  Serial2.write(slow, 6); delay(20); while (Serial2.available()) { Serial.print(Serial2.read(), HEX); Serial.print(" "); } Serial.println(); }
void loop() {}`;
    const t = new Trial({ u: ESP, m: L }, ['u:5V m:5V', 'u:GND1 m:GND', 'u:GPIO16 m:SCL', 'u:GPIO17 m:SDA'], code).run(0.3);
    expect(lines(t)).toEqual(['5A 7 1 9 3 3 71', '5A 6 3 A 0 6D']);
  });

  const simple = `
#include <Arduino.h>
#include <Wire.h>
#include <TFLI2C.h>
TFLI2C tflI2C;
int16_t tfDist, tfFlux, tfTemp;
int16_t tfAddr = TFL_DEF_ADR;
void setup() { Serial.begin(115200); Wire.begin(); }
void loop() {
  if (tflI2C.getData(tfDist, tfFlux, tfTemp, tfAddr)) { Serial.print(tfDist); Serial.print(" "); Serial.println(tfFlux); }
  else tflI2C.printStatus();
  delay(50);
}`;

  it('uses I2C when pin 5 is at ground', () => {
    const wires = [...four('5V'), 'm:MODE m:GND'];
    const t = new Trial({ u: UNO, m: L }, wires, simple).run(0.3);
    expect(last(t)).toBe('30 30000');
    t.sense('m', { centimetres: 400 }).run(0.2);
    expect(last(t)).toBe('400 400');
    expect(t.notes).toEqual([]);
    expect(t.sense('m', { centimetres: 5 }).run(0.3).notes.join()).toContain('nearer than 20 cm');
    const open = new Trial({ u: UNO, m: L }, four('5V'), simple).run(0.1);
    expect(open.text).toContain('Status: I2C-WRITE');
    expect(open.notes.join()).toContain('wire number 5');
  });

  it('shows by pin 6 that a new number is there, and measures when asked', () => {
    const wires = [...four('5V'), 'm:MODE m:GND', 'm:READY u:D2'];
    const often = new Trial({ u: UNO, m: L }, wires, plain('0x10', '', 'if (digitalRead(2)) Serial.println(two(0));')).run(0.5);
    expect(lines(often).length).toBeGreaterThanOrEqual(47);
    expect(lines(often).length).toBeLessThanOrEqual(51);
    const once = new Trial({ u: UNO, m: L }, wires, plain('0x10', 'put(0x23, 1); delay(50); get(0); Serial.println(digitalRead(2)); put(0x24, 1); delay(20); Serial.println(digitalRead(2)); Serial.println(two(0));', '')).run(0.3);
    expect(lines(once)).toEqual(['0', '1', '30']);
  });

  it('keeps a new address when it is saved', () => {
    const t = new Trial({ u: UNO, m: L }, [...four('5V'), 'm:MODE m:GND'], plain('0x10', 'delay(20); put(0x22, 0x20); Serial.println(get(0x22), HEX); put(0x20, 1); put(0x21, 2); delay(100); Wire.beginTransmission(0x10); Serial.println(Wire.endTransmission()); Wire.beginTransmission(0x20); Serial.println(Wire.endTransmission());', '')).run(0.3);
    expect(lines(t)).toEqual(['20', '2', '0']);
  });
});

describe('MPR121', () => {
  const wires = four('VIN', 'SCL', 'SDA');
  const start = `#include <Wire.h>
#include "Adafruit_MPR121.h"
Adafruit_MPR121 cap = Adafruit_MPR121();
uint16_t lasttouched = 0, currtouched = 0;
void setup() { Serial.begin(9600); if (!cap.begin(0x5A)) { Serial.println("MPR121 not found, check wiring?"); while (1); } Serial.println("MPR121 found!"); }`;
  const watch = `${start}
void loop() {
  currtouched = cap.touched();
  for (uint8_t i = 0; i < 12; i++) {
    if ((currtouched & _BV(i)) && !(lasttouched & _BV(i))) { Serial.print(i); Serial.println(" touched"); }
    if (!(currtouched & _BV(i)) && (lasttouched & _BV(i))) { Serial.print(i); Serial.println(" released"); }
  }
  lasttouched = currtouched;
}`;
  const item = { u: UNO, m: 'adafruit/mpr121-breakout' };

  it('says which pad is touched, as in the example of the library', () => {
    const t = new Trial(item, wires, watch.replace('MPR121 found!");', 'MPR121 found!"); cap.setAutoconfig(true);')).run(0.2);
    expect(lines(t)).toEqual(['MPR121 found!']);
    t.sense('m', { pads: 4 }).run(0.1).sense('m', { pads: 12 }).run(0.1).sense('m', { pads: 0 }).run(0.1);
    expect(lines(t).slice(1)).toEqual(['3 touched', '3 released', '11 touched', '11 released']);
    expect(t.notes).toEqual([]);
  });
  it('shows a smaller number under a finger, and goes back to rest', () => {
    const t = new Trial(item, wires, `${start}\nvoid loop() { Serial.print(cap.filteredData(0)); Serial.print(' '); Serial.println(cap.baselineData(0)); delay(50); }`).run(0.3);
    // 16 microamperes for half a microsecond into 15 picofarads make 0.53 V, 165 steps of 1024; the baseline has no lower two bits.
    expect(last(t)).toBe('165 164');
    t.sense('m', { pads: 1 }).run(0.3);
    // 25 picofarads: 0.32 V.
    expect(last(t)).toBe('99 164');
  });
  it('pulls its alarm pin down until the program has looked', () => {
    const t = new Trial(item, [...wires, 'u:D2 m:INT'], `${start.replace('void setup() {', 'void setup() { pinMode(2, INPUT);')}
int n = 0;
void loop() { if (digitalRead(2) == LOW) { delay(20); Serial.print(digitalRead(2)); Serial.print(' '); Serial.print(cap.touched()); Serial.print(' '); Serial.println(digitalRead(2)); } }`).run(0.2);
    expect(lines(t)).toEqual(['MPR121 found!']);
    t.sense('m', { pads: 1 }).run(0.1);
    expect(lines(t).slice(1)).toEqual(['0 1 1']);
  });
  it('has four addresses, by what its address pin is connected to', () => {
    const scan = `#include <Wire.h>
void setup() { Serial.begin(9600); Wire.begin(); for (int a = 1; a < 127; a++) { Wire.beginTransmission(a); if (!Wire.endTransmission()) Serial.println(a, HEX); } }
void loop() {}`;
    const at = (...more: string[]) => new Trial(item, [...wires, ...more], scan).run(0.5).text.trim();
    expect([at(), at('m:ADDR m:3Vo'), at('m:ADDR m:SDA'), at('m:ADDR m:SCL')]).toEqual(['5A', '5B', '5C', '5D']);
  });
  it('answers plain Wire with the registers of the data sheet, and keeps its settings while it runs', () => {
    const code = `#include <Wire.h>
void put(byte at, byte value) { Wire.beginTransmission(0x5A); Wire.write(at); Wire.write(value); Wire.endTransmission(); }
int get(byte at, int n) { Wire.beginTransmission(0x5A); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(0x5A, n); int v = Wire.read(); if (n > 1) v |= Wire.read() << 8; return v; }
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.print(get(0x5C, 1), HEX); Serial.print(' '); Serial.print(get(0x5D, 1), HEX); Serial.print(' '); Serial.print(get(0x5E, 1), HEX); Serial.print(' ');
  put(0x41, 12); put(0x42, 6); put(0x5E, 0x8C); put(0x41, 99); Serial.print(get(0x41, 1)); Serial.print(' ');
  delay(100); Serial.println(get(0x00, 2));
}
void loop() {}`;
    const t = new Trial(item, wires, code).sense('m', { pads: 0 }).run(0.5);
    expect(lines(t)).toEqual(['10 24 0 12 0']);
    expect(t.notes.join(' ')).toContain('0x5E');
  });
  it('misses the first touch if a finger is on the pad while it starts', () => {
    const t = new Trial(item, wires, watch).sense('m', { pads: 6 }).run(0.3).sense('m', { pads: 0 }).run(1).sense('m', { pads: 6 }).run(0.2);
    expect(lines(t)).toEqual(['MPR121 found!', '5 touched']);
  });
  it('works on the unbranded board at 3.3 V, and says so without begin', () => {
    const bare = { u: ESP, m: 'generic/mpr121-module' };
    const t = new Trial(bare, esp('3V3', 'SCL', 'SDA'), watch).sense('m', { pads: 0 }).run(0.2).sense('m', { pads: 8 }).run(0.1);
    expect(lines(t)).toEqual(['MPR121 found!', '7 touched']);
    const none = new Trial(bare, esp('3V3', 'SCL', 'SDA'), watch.replace('if (!cap.begin(0x5A))', 'if (false)')).run(0.2);
    expect(none.notes.join(' ')).toContain('begin');
  });
});

describe('PAJ7620U2', () => {
  const NAMES = `const char *names[] = { "none", "up", "down", "left", "right", "nearer", "away", "clockwise", "back round", "wave" };`;
  const reveng = `
#include <Wire.h>
#include "RevEng_PAJ7620.h"
RevEng_PAJ7620 sensor = RevEng_PAJ7620();
${NAMES}
void setup() {
  Serial.begin(115200);
  if (!sensor.begin()) { Serial.println("no sensor"); while (true); }
  Serial.println("ready");
}
void loop() {
  Gesture gesture = sensor.readGesture();
  if (gesture != GES_NONE) Serial.println(names[gesture]);
  delay(20);
}`;
  const board = { u: ESP, m: 'generic/paj7620-module' };
  const wires = esp();
  /** Shows the hand every movement, one after the other, with a pause in between. */
  const all = (t: Trial) => {
    for (let hand = 1; hand <= 9; hand++) t.sense('m', { gesture: hand }).run(0.3).sense('m', { gesture: 0 }).run(0.3);
    return t;
  };

  it('knows the nine movements, with the library that most lessons use', () => {
    const t = all(new Trial(board, wires, reveng).run(0.2));
    expect(lines(t)).toEqual(['ready', 'up', 'down', 'left', 'right', 'nearer', 'away', 'clockwise', 'back round', 'wave']);
    expect(t.notes).toEqual([]);
  });
  it('names the directions differently in the old library of Grove', () => {
    const t = all(new Trial({ u: UNO, m: 'seeed/grove-gesture' }, four(), `
#include <Wire.h>
#include "paj7620.h"
void setup() {
  Serial.begin(9600);
  uint8_t error = paj7620Init();
  if (error) { Serial.print("INIT ERROR,CODE:"); Serial.println(error); } else Serial.println("INIT OK");
}
void loop() {
  uint8_t data = 0;
  uint8_t error = paj7620ReadReg(0x43, 1, &data);
  if (!error) switch (data) {
    case GES_RIGHT_FLAG: Serial.println("Right"); break;
    case GES_LEFT_FLAG: Serial.println("Left"); break;
    case GES_UP_FLAG: Serial.println("Up"); break;
    case GES_DOWN_FLAG: Serial.println("Down"); break;
    case GES_FORWARD_FLAG: Serial.println("Forward"); break;
    case GES_BACKWARD_FLAG: Serial.println("Backward"); break;
    case GES_CLOCKWISE_FLAG: Serial.println("Clockwise"); break;
    case GES_COUNT_CLOCKWISE_FLAG: Serial.println("anti-clockwise"); break;
    default: paj7620ReadReg(0x44, 1, &data); if (data == GES_WAVE_FLAG) Serial.println("wave");
  }
  delay(100);
}`).run(0.5));
    expect(lines(t)).toEqual(['INIT SENSOR...', 'Addr0 =20,  Addr1 =76', 'wake-up finish.', 'Paj7620 initialize register finished.', 'INIT OK', 'Right', 'Left', 'Up', 'Down', 'Forward', 'Backward', 'Clockwise', 'anti-clockwise', 'wave']);
  });
  it('works with the newer Gesture.h and with the library of DFRobot', () => {
    const grove = all(new Trial(board, wires, `#include "Gesture.h"
paj7620 Gesture;
${NAMES}
void setup() { Serial.begin(115200); Serial.println(Gesture.init()); }
void loop() { paj7620_gesture_t result; if (Gesture.getResult(result)) Serial.println(names[result + 1]); delay(50); }`).run(0.3));
    expect(lines(grove)).toEqual(['1', 'up', 'down', 'left', 'right', 'nearer', 'away', 'clockwise', 'back round', 'wave']);
    const df = new Trial(board, wires, `#include <DFRobot_PAJ7620U2.h>
DFRobot_PAJ7620U2 paj;
void setup() { Serial.begin(115200); while (paj.begin() != 0) delay(500); paj.setGestureHighRate(true); }
void loop() { DFRobot_PAJ7620U2::eGesture_t gesture = paj.getGesture(); if (gesture != paj.eGestureNone) { String text = paj.gestureDescription(gesture); Serial.print(gesture); Serial.println(" " + text); } }`).run(0.2);
    for (const hand of [3, 5, 9]) df.sense('m', { gesture: hand }).run(0.3).sense('m', { gesture: 0 }).run(1);
    expect(lines(df)).toEqual(['30240', '4 Up', '16 Forward', '256 Wave']);
  });
  it('pulls its alarm pin down until the movement has been read, and only once per movement', () => {
    const t = new Trial(board, [...wires, 'u:GPIO4 m:INT'], reveng.replace('Serial.println("ready");', 'pinMode(4, INPUT); Serial.println(digitalRead(4));').replace('Gesture gesture =', 'if (digitalRead(4) == HIGH) return; Serial.print("low, "); Gesture gesture =')).run(0.2);
    expect(lines(t)).toEqual(['1']);
    t.sense('m', { gesture: 1 }).run(1);
    expect(lines(t)).toEqual(['1', 'low, up']);
  });
  it('can use the wires that the program names, and turns with settings', () => {
    const t = new Trial(board, wires, reveng.replace('sensor.begin()', 'sensor.begin(&Wire)').replace('Serial.println("ready");', 'Serial.println("ready"); sensor.invertXAxis(); sensor.setGameSpeed();')).run(0.2);
    for (const hand of [1, 3]) t.sense('m', { gesture: hand }).run(0.3).sense('m', { gesture: 0 }).run(0.3);
    expect(lines(t)).toEqual(['ready', 'up', 'right']);
  });
  it('sees nothing before it is started: plain Wire with the registers of the data sheet', () => {
    const t = new Trial(board, wires, plain('0x73', 'put(0xEF, 0); put(0xEF, 0); Serial.print(get(0), HEX); Serial.println(get(1), HEX);', 'Serial.println(get(0x43)); delay(100);')).run(0.1).sense('m', { gesture: 1 }).run(0.3);
    expect(lines(t)[0]).toBe('2076');
    expect(new Set(lines(t).slice(1))).toEqual(new Set(['0']));
    expect(t.notes.join(' ')).toContain('begin()');
    const runs = new Trial(board, wires, plain('0x73', 'put(0xEF, 1); put(0x04, 2); put(0x72, 1); put(0xEF, 0);', 'int v = get(0x43); if (v) Serial.println(v); delay(20);')).run(0.1).sense('m', { gesture: 5 }).run(0.2);
    expect(lines(runs)).toEqual(['16']);
  });
  it('tells what is wrong when nobody answers', () => {
    const t = new Trial(board, wires.slice(0, 3), reveng).run(0.3);
    expect(lines(t)).toEqual(['no sensor']);
    expect(t.notes.length).toBeGreaterThan(0);
  });
});

describe('VL6180X', () => {
  const A = 'adafruit/vl6180x-breakout';
  const adafruit = (setup = '', loop = '') => `
#include <Wire.h>
#include "Adafruit_VL6180X.h"
Adafruit_VL6180X vl = Adafruit_VL6180X();
void setup() {
  Serial.begin(115200);
  while (!Serial) { delay(1); }
  Serial.println("Adafruit VL6180x test!");
  if (! vl.begin()) { Serial.println("Failed to find sensor"); while (1); }
  Serial.println("Sensor found!");
  ${setup}
}
void loop() {
  ${loop || `float lux = vl.readLux(VL6180X_ALS_GAIN_5);
  Serial.print("Lux: "); Serial.println(lux);
  uint8_t range = vl.readRange();
  uint8_t status = vl.readRangeStatus();
  if (status == VL6180X_ERROR_NONE) { Serial.print("Range: "); Serial.println(range); }
  if (status == VL6180X_ERROR_NOCONVERGE) Serial.println("No convergence");
  else if (status == VL6180X_ERROR_RANGEOFLOW) Serial.println("Range reading overflow");
  delay(50);`}
}`;

  it('measures distance and light with the library of Adafruit', () => {
    const t = new Trial({ u: UNO, m: A }, four('VIN'), adafruit()).run(0.5);
    expect(lines(t).slice(0, 2)).toEqual(['Adafruit VL6180x test!', 'Sensor found!']);
    expect(last(t)).toBe('Range: 80');
    // The chip measures 101 ms, the library counts with 100. One count is 0.064 lux here.
    const lux = Number(lines(t).at(-2)!.slice(5));
    expect(lux).toBeGreaterThan(300);
    expect(lux).toBeLessThan(303.1);
    expect(t.sense('m', { centimetres: 12.3, lux: 50_000 }).run(0.4).text.endsWith('Range: 123')).toBe(true);
    // Too bright for this amplification: the number is full.
    expect(lines(t).at(-2)).toBe('Lux: 4194.24');
    expect(lines(t.sense('m', { centimetres: 25 }).run(0.4)).slice(-2)).toContain('Range reading overflow');
    expect(lines(t.sense('m', { centimetres: 100 }).run(0.4)).slice(-2)).toContain('No convergence');
    expect(t.notes).toEqual([]);
  });

  it('goes on by itself and pulls its alarm pin down', () => {
    // It gives 2.8 V, too little for the pins of an Uno.
    const t = new Trial({ u: ESP, m: A }, [...esp('VIN'), 'm:GPIO u:GPIO4'], adafruit('pinMode(4, INPUT); vl.startRangeContinuous(50);', `
  static int n = 0;
  if (digitalRead(4) == LOW) { Serial.print(millis() / 10); Serial.print(" "); Serial.print(vl.isRangeComplete()); Serial.println(vl.readRangeResult()); if (++n == 4) vl.stopRangeContinuous(); }`)).run(0.6);
    const seen = lines(t).slice(2);
    expect(seen.length).toBe(4);
    expect(seen.every((l) => l.endsWith(' 180'))).toBe(true);
    const at = seen.map((l) => Number(l.split(' ')[0]));
    for (let i = 1; i < 4; i++) expect(Math.abs(at[i]! - at[i - 1]! - 5)).toBeLessThanOrEqual(1);
  });

  it('works with the library of Pololu, also in steps of 3 mm', () => {
    const code = (setup: string, loop: string) => `
#include <Wire.h>
#include <VL6180X.h>
VL6180X sensor;
void setup() { Serial.begin(9600); Wire.begin(); sensor.init(); sensor.configureDefault(); sensor.setTimeout(500); ${setup} }
void loop() { ${loop} if (sensor.timeoutOccurred()) { Serial.print(" TIMEOUT"); } Serial.println(); }`;
    const once = new Trial({ u: ESP, m: 'generic/tof050c' }, esp('VIN'), code('sensor.setScaling(3);', 'Serial.print(sensor.readRangeSingle()); Serial.print(" "); Serial.print(sensor.readRangeSingleMillimeters()); delay(20);')).sense('m', { centimetres: 45 }).run(0.3);
    expect(last(once)).toBe('149 447');
    const both = new Trial({ u: UNO, m: 'generic/tof050c' }, four('VIN'), code('sensor.writeReg16Bit(VL6180X::SYSALS__INTEGRATION_PERIOD, 50); sensor.stopContinuous(); delay(300); sensor.startInterleavedContinuous(100);', 'Serial.print(sensor.readAmbientContinuous()); Serial.print(" "); Serial.print(sensor.readRangeContinuousMillimeters());')).run(1.5);
    // 300 lux in 51 ms, without amplification: 300 / 0.32 * 0.51.
    expect(lines(both).at(-2)).toBe('478 80');
    expect(lines(both).length).toBeGreaterThan(8);
    // Nobody has started it.
    expect(new Trial({ u: UNO, m: A }, four('VIN'), code('', 'Serial.print(sensor.readRangeContinuous());')).run(1).text).toContain('255 TIMEOUT');
  });

  it('answers a program that knows its places', () => {
    const t = new Trial({ u: UNO, m: A }, four('VIN'), `
#include <Wire.h>
void put(uint16_t at, uint8_t v) { Wire.beginTransmission(0x29); Wire.write(at >> 8); Wire.write(at & 0xFF); Wire.write(v); Wire.endTransmission(); }
uint8_t get(uint16_t at) { Wire.beginTransmission(0x29); Wire.write(at >> 8); Wire.write(at & 0xFF); Wire.endTransmission(); Wire.requestFrom(0x29, 1); return Wire.read(); }
void setup() {
  Serial.begin(115200); Wire.begin();
  Serial.println(get(0x000), HEX); Serial.println(get(0x016)); Serial.println(get(0x04D));
  put(0x014, 4); put(0x018, 1);
  Serial.println(get(0x04D) & 1); Serial.println(get(0x04F));
  delay(12);
  Serial.println(get(0x04D)); Serial.println(get(0x04F)); Serial.println(get(0x062));
  put(0x015, 7); Serial.println(get(0x04F));
}
void loop() {}`).run(0.1);
    expect(lines(t)).toEqual(['B4', '1', '1', '0', '0', '1', '4', '80', '0']);
  });

  it('tells which of the sisters is on the module', () => {
    const t = new Trial({ u: UNO, m: 'pololu/vl53l1x-carrier' }, four('VIN'), adafruit()).run(0.2);
    expect(last(t)).toBe('Failed to find sensor');
    expect(t.notes.join()).toContain('VL53L1X');
    expect(new Trial({ u: UNO, m: 'pololu/vl53l0x-carrier' }, four('VIN'), adafruit()).run(0.2).notes.join()).toContain('VL53L0X');
    const other = new Trial({ u: UNO, m: A }, four('VIN'), '#include <Adafruit_VL53L0X.h>\nAdafruit_VL53L0X lox;\nvoid setup() { Serial.begin(9600); Serial.println(lox.begin()); }\nvoid loop() {}').run(0.5);
    expect(lines(other)[0]).toBe('0');
    expect(other.notes.join()).toContain('VL6180X');
  });

  it('sleeps while its sleep pin is low', () => {
    const t = new Trial({ u: UNO, m: A }, [...four('VIN'), 'm:XSHUT u:D7'], adafruit('pinMode(7, OUTPUT);', 'digitalWrite(7, LOW); delay(5); Wire.beginTransmission(0x29); Serial.print(Wire.endTransmission()); digitalWrite(7, HIGH); delay(5); Serial.print(vl.begin()); Serial.println(vl.readRange()); delay(50);')).run(0.3);
    expect(last(t)).toBe('2180');
  });
});

describe('BMI160', () => {
  const M = 'generic/gy-bmi160';
  const wires = four('VIN');
  const robot = (loop = '', more = '') => `
#include <DFRobot_BMI160.h>
DFRobot_BMI160 bmi160;
const int8_t i2c_addr = 0x69;
void setup() {
  Serial.begin(115200); delay(100);
  if (bmi160.softReset() != BMI160_OK) { Serial.println("reset false"); while (1); }
  if (bmi160.I2cInit(i2c_addr) != BMI160_OK) { Serial.println("init false"); while (1); }
  ${more}
}
void loop() {
  ${loop || `int i = 0; int rslt;
  int16_t accelGyro[6] = {0};
  rslt = bmi160.getAccelGyroData(accelGyro);
  if (rslt == 0) {
    for (i = 0; i < 6; i++) {
      if (i < 3) { Serial.print(accelGyro[i] * 3.14 / 180.0); Serial.print(" "); }
      else { Serial.print(accelGyro[i] / 16384.0); Serial.print(" "); }
    }
    Serial.println();
  } else { Serial.println("err"); }
  delay(100);`}
}`;

  it('gives acceleration and turning with the library of DFRobot', () => {
    const t = new Trial({ u: UNO, m: M }, wires, robot()).run(0.5);
    expect(last(t).trim()).toBe('0.00 0.00 0.00 0.00 0.00 1.00');
    t.sense('m', { roll: 90, spin: 100 }).run(0.4);
    // 100 degrees a second are 1638 steps; the example of the maker multiplies the steps, not the degrees.
    expect(last(t).trim()).toBe('0.00 0.00 28.57 0.00 1.00 0.00');
    expect(t.notes).toEqual([]);
    const one = new Trial({ u: UNO, m: M }, wires, robot('int16_t a[3]; bmi160.getSensorData(bmi160.onlyAccel, a); Serial.println(a[2]); delay(50);')).run(0.5);
    expect(last(one)).toBe('16384');
  });

  it('works like the one in an Arduino 101 with BMI160Gen', () => {
    const t = new Trial({ u: UNO, m: M }, wires, `
#include <BMI160Gen.h>
const int bmi160_i2c_addr = 0x69;
void setup() {
  Serial.begin(9600); while (!Serial);
  BMI160.begin(BMI160GenClass::I2C_MODE, bmi160_i2c_addr);
  uint8_t dev_id = BMI160.getDeviceID();
  Serial.print("DEVICE ID: "); Serial.println(dev_id, HEX);
  BMI160.setGyroRate(100); BMI160.setGyroRange(250);
  BMI160.setAccelerometerRange(4);
  Serial.print(BMI160.getGyroRate()); Serial.print(" "); Serial.print(BMI160.getGyroRange()); Serial.print(" "); Serial.println(BMI160.getAccelerometerRange());
}
float convertRawGyro(int gRaw) { return (gRaw * 250.0) / 32768.0; }
void loop() {
  int gx, gy, gz, x, y, z;
  BMI160.readGyro(gx, gy, gz);
  BMI160.readAccelerometer(x, y, z);
  Serial.print(convertRawGyro(gz)); Serial.print(" "); Serial.print(z); Serial.print(" "); Serial.println(BMI160.readTemperature());
  delay(50);
}`).sense('m', { spin: -45, celsius: 25 }).run(0.6);
    expect(lines(t).slice(0, 2)).toEqual(['DEVICE ID: D1', '100 250 4']);
    expect(last(t)).toBe('-45.00 8192 1024');
    expect(t.notes).toEqual([]);
  });

  it('finds its zero again', () => {
    const t = new Trial({ u: UNO, m: M }, wires, `
#include <BMI160Gen.h>
void setup() {
  Serial.begin(9600); BMI160.begin(BMI160GenClass::I2C_MODE, 0x69);
  long t = millis();
  BMI160.autoCalibrateGyroOffset();
  BMI160.autoCalibrateAccelerometerOffset(X_AXIS, 0); BMI160.autoCalibrateAccelerometerOffset(Y_AXIS, 0); BMI160.autoCalibrateAccelerometerOffset(Z_AXIS, 1);
  Serial.println((millis() - t) / 100);
  Serial.println(BMI160.getAccelerometerOffset(Y_AXIS));
}
void loop() { int x, y, z; BMI160.readAccelerometer(x, y, z); Serial.print(x); Serial.print(" "); Serial.println(y); delay(50); }`).sense('m', { roll: 5 }).run(1.6);
    // Four times 250 thousandths of a second. 5 degrees are 0.087 g, which are 22 steps of 3.9 thousandths.
    expect(lines(t)[0]).toBe('10');
    expect(lines(t)[1]).toBe('-85.80');
    expect(Math.abs(Number(last(t).split(' ')[1]))).toBeLessThan(33);
  });

  it('feels taps over four wires and pulls its alarm pin down', () => {
    const t = new Trial({ u: UNO, m: M }, ['u:5V m:VIN', 'u:GND1 m:GND', 'u:D13 m:SCL', 'u:D11 m:SDA', 'u:D12 m:SA0', 'u:D10 m:CS', 'u:D2 m:INT1'], `
#include <BMI160Gen.h>
const int select_pin = 10;
const int bmi160_interrupt_pin = 2;
volatile int taps = 0;
void bmi160_intr(void) { taps++; }
void setup() {
  Serial.begin(9600);
  BMI160.begin(BMI160GenClass::SPI_MODE, select_pin, bmi160_interrupt_pin);
  BMI160.attachInterrupt(bmi160_intr);
  BMI160.setIntTapEnabled(true);
  Serial.println(BMI160.getDeviceID(), HEX);
}
void loop() { static int n = 0; if (taps != n) { n = taps; Serial.println(BMI160.getInterruptStatus(CURIE_IMU_TAP)); } }`).run(0.3);
    expect(lines(t)).toEqual(['D1']);
    t.sense('m', { shaking: 1 }).run(0.6);
    expect(lines(t)).toEqual(['D1', '1', '1', '1']);
    expect(t.notes).toEqual([]);
  });

  it('answers a program that knows its places', () => {
    const t = new Trial({ u: UNO, m: M }, wires, plain('0x69', `
  Serial.println(get(0x00), HEX); Serial.println(get(0x03)); Serial.println(get(0x40), HEX);
  put(0x7E, 0x11); put(0x7E, 0x15);
  Serial.println(get(0x03)); delay(10); Serial.println(get(0x03), HEX);
  put(0x7E, 0x15); delay(80); Serial.println(get(0x03), HEX); Serial.println(get(0x02), HEX); Serial.println(get(0x02), HEX);
  Serial.println(get(0x1B), HEX); Serial.println(get(0x17), HEX); Serial.println(get(0x1B), HEX);`, '')).run(0.5);
    expect(lines(t)).toEqual(['D1', '0', '28', '0', '10', '14', '40', '0', 'D0', '40', '50']);
    expect(t.notes.join()).toContain('delay(80)');
    const asleep = new Trial({ u: UNO, m: M }, wires, plain('0x69', '', 'Serial.println(get(0x17)); delay(50);')).run(0.2);
    expect(last(asleep)).toBe('0');
    expect(asleep.notes.join()).toContain('0x7E');
  });

  it('tells which other chip is on the module', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-lsm6ds3' }, wires, robot().replace('0x69', '0x6A')).run(0.5);
    expect(last(t)).toBe('init false');
    expect(t.notes.join()).toContain('LSM6DS3');
    const none = new Trial({ u: UNO, m: M }, wires, robot().replace('0x69', '0x68')).run(0.5);
    expect(last(none)).toBe('init false');
    expect(none.notes.join()).toContain('0x69');
    const low = new Trial({ u: UNO, m: M }, [...wires, 'u:GND2 m:SA0'], robot().replace('0x69', '0x68')).run(0.5);
    expect(last(low).trim()).toBe('0.00 0.00 0.00 0.00 0.00 1.00');
  });
});

describe('Other modules with the same chips', () => {
  it('use the second pair of wires when the program hands it over', () => {
    const second = (part: string, vcc: string, head: string, make: string, call: string) => new Trial({ u: ESP, m: part }, [`u:3V3 m:${vcc}`, 'u:GND1 m:GND', 'u:GPIO17 m:SCL', 'u:GPIO16 m:SDA'], `#include <Wire.h>
#include "${head}"
${make}
void setup() { Serial.begin(115200); Wire1.begin(16, 17); delay(50); Serial.println(${call}); }
void loop() {}`).run(2).text;
    expect(second('pololu/vl53l1x-carrier', 'VIN', 'SparkFun_VL53L1X.h', 'SFEVL53L1X d(Wire1);', 'd.begin()')).toBe('0');
    expect(second('pololu/vl53l1x-carrier', 'VIN', 'SparkFun_VL53L1X.h', 'SFEVL53L1X d;', 'd.begin(Wire1)')).toBe('0');
    expect(second('sparkfun/lsm6dso-breakout', '3V3', 'SparkFunLSM6DSO.h', 'LSM6DSO d;', 'd.begin(0x6B, Wire1)')).toBe('1');
    expect(second('generic/gy-9250', 'VCC', 'MPU9250.h', 'MPU9250 d;', 'd.setup(0x68, MPU9250Setting(), Wire1)')).toBe('1');
    expect(second('adafruit/lis3dh-breakout', 'VIN', 'Adafruit_LIS3DH.h', 'Adafruit_LIS3DH d(&Wire1);', 'd.begin(0x18)')).toBe('1');
  });

  const bno = `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BNO055.h>
#include <utility/imumaths.h>
Adafruit_BNO055 bno = Adafruit_BNO055(55, 0x28, &Wire);
void setup() { Serial.begin(115200); if (!bno.begin()) { Serial.println("none"); while (1); } delay(1000); bno.setExtCrystalUse(true); }
void loop() { sensors_event_t event; bno.getEvent(&event); Serial.print(event.orientation.x, 1); Serial.print(" "); Serial.print(event.orientation.y, 1); Serial.print(" "); Serial.println(event.orientation.z, 1); delay(100); }`;
  // The small blue module holds its address pin at 1, so the examples only find it with ADD at ground.
  for (const [m, address, more] of [['adafruit/bno055-stemma-qt', '0x28', []], ['generic/gy-bno055', '0x29', []], ['generic/gy-bno055', '0x28', ['m:ADD m:GND']]] as const) {
    it(`works out the angles on ${m} at ${address}`, () => {
      const t = new Trial({ u: UNO, m }, [...four('VIN'), ...more], bno.replace('0x28', address)).sense('m', { heading: 90, roll: 20 }).run(3);
      expect(last(t).split(' ')[0]).toBe('90.0');
      expect(Math.abs(Number(last(t).split(' ')[2]))).toBe(20);
      expect(t.notes).toEqual([]);
    });
  }

  const far = `
#include <Wire.h>
#include <VL53L1X.h>
VL53L1X sensor;
void setup() { Serial.begin(115200); Wire.begin(); sensor.setTimeout(500); if (!sensor.init()) { Serial.println("none"); while (1); } sensor.startContinuous(100); }
void loop() { Serial.println(sensor.read()); }`;
  for (const [m, wires] of [['adafruit/vl53l1x-breakout', four('VIN')], ['generic/tof400c', four('VIN')], ['sparkfun/vl53l1x-breakout', four('3V3', 'SCL', 'SDA', '3V3')]] as const) {
    it(`measures a distance with ${m}`, () => {
      const t = new Trial({ u: UNO, m }, [...wires], far).sense('m', { centimetres: 87 }).run(1);
      expect(last(t)).toBe('870');
      const esp32 = new Trial({ u: ESP, m }, [...esp(m === 'sparkfun/vl53l1x-breakout' ? '3V3' : 'VIN')], far).sense('m', { centimetres: 42 }).run(1);
      expect(last(esp32)).toBe('420');
    });
  }

  it('feels nothing while it falls', () => {
    const t = new Trial({ u: UNO, m: 'generic/gy-291' }, four(), `
#include <Wire.h>
int two() { int low = Wire.read(); return (int16_t)(low | Wire.read() << 8); }
void setup() { Serial.begin(9600); Wire.begin(); Wire.beginTransmission(0x53); Wire.write(0x2D); Wire.write(8); Wire.endTransmission(); }
void loop() { Wire.beginTransmission(0x53); Wire.write(0x32); Wire.endTransmission(false); Wire.requestFrom(0x53, 6); two(); two(); Serial.println(two()); delay(100); }`).run(0.95);
    expect(last(t)).toBe('256');
    expect(last(t.sense('m', { falling: 1 }).run(0.5))).toBe('0');
  });

  it('gives all three directions to the sensor objects of the library', () => {
    const t = new Trial({ u: ESP, m: 'adafruit/lsm6dsox-breakout' }, esp('VIN'), `
#include <Adafruit_LSM6DSOX.h>
Adafruit_LSM6DSOX sox;
Adafruit_Sensor *pull;
void setup() { Serial.begin(115200); if (!sox.begin_I2C()) return; pull = sox.getAccelerometerSensor(); sensors_event_t e; delay(50); pull->getEvent(&e); Serial.print(e.acceleration.y, 1); Serial.print(' '); Serial.print(e.acceleration.z, 1); }
void loop() {}`).sense('m', { roll: 30 }).run(0.5);
    expect(t.text.split(' ').map(Number)).toEqual([4.9, 8.5]);
  });
});
