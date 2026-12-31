import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
/** Numbers in the text, line by line. */
const numbers = (text: string) => text.split('\n').map(Number);

const DHT_WIRES = ['u:5V d:VDD', 'u:GND1 d:GND', 'u:D2 d:DATA'];
const dhtSketch = (type: string, more = '', begin = 'dht.begin();') => `
#include "DHT.h"
#define DHTPIN 2
#define DHTTYPE ${type}
DHT dht(DHTPIN, DHTTYPE);
void setup() {
  Serial.begin(9600);
  ${begin}
}
void loop() {
  delay(2000);
  float h = dht.readHumidity();
  float t = dht.readTemperature();
  float f = dht.readTemperature(true);
  if (isnan(h) || isnan(t) || isnan(f)) {
    Serial.println(F("Failed to read from DHT sensor!"));
    return;
  }
  ${more || 'Serial.print(h); Serial.print("% "); Serial.print(t); Serial.print("C "); Serial.print(f); Serial.println("F");'}
}`;

describe('DHT11 and DHT22', () => {
  it('gives tenths and minus values with a DHT22', () => {
    const t = new Trial({ u: UNO, d: 'aosong/dht22' }, DHT_WIRES, dhtSketch('DHT22')).sense('d', { celsius: 23.4, humidity: 45.6 }).run(2.2);
    expect(t.text).toBe('45.60% 23.40C 74.12F');
    t.sense('d', { celsius: -10.1, humidity: 99 }).run(2.1);
    expect(t.text.split('\n')[1]).toBe('99.00% -10.10C 13.82F');
    expect(t.notes).toEqual([]);
  });

  it('gives whole numbers between 0 and 50 degrees with a DHT11', () => {
    const t = new Trial({ u: UNO, d: 'aosong/dht11' }, DHT_WIRES, dhtSketch('DHT11')).sense('d', { celsius: 23.4, humidity: 45.6 }).run(2.2);
    expect(t.text).toBe('46.00% 23.00C 73.40F');
    t.sense('d', { celsius: 0, humidity: 5 }).run(2.1);
    expect(t.text.split('\n')[1]).toBe('20.00% 0.00C 32.00F');
  });

  it('works out how warm it feels', () => {
    const t = new Trial({ u: UNO, d: 'aosong/dht22' }, DHT_WIRES, dhtSketch('DHT22', 'Serial.println(dht.computeHeatIndex(f, h)); Serial.println(dht.computeHeatIndex(t, h, false)); Serial.println(dht.convertCtoF(100));')).sense('d', { celsius: 32, humidity: 70 }).run(2.2);
    // The table of the weather service says 105 F for 90 F and 70 %.
    const [f, c, boiling] = numbers(t.text) as [number, number, number];
    expect(f).toBeGreaterThan(103);
    expect(f).toBeLessThan(106);
    expect((f - 32) / 1.8).toBeCloseTo(c, 1);
    expect(boiling).toBe(212);
  });

  it('gives the old value when it is asked too early', () => {
    const t = new Trial({ u: UNO, d: 'aosong/dht22' }, DHT_WIRES, `
#include <DHT.h>
DHT dht(2, DHT22);
void setup() { Serial.begin(115200); dht.begin(); }
void loop() {
  unsigned long a = millis();
  float t = dht.readTemperature();
  Serial.print(t); Serial.print(' '); Serial.println(millis() - a);
  delay(500);
}`).sense('d', { celsius: 20 }).run(0.6);
    t.sense('d', { celsius: 30 }).run(1.9);
    const lines = t.text.split('\n').map((l) => l.split(' ').map(Number));
    expect(lines.map(([v]) => v)).toEqual([20, 20, 20, 20, 30]);
    // One exchange takes about 6 ms: 1 ms pause, 1.1 ms start signal and 4 ms for the bits.
    expect(lines[0]![1]).toBeGreaterThanOrEqual(5);
    expect(lines[0]![1]).toBeLessThanOrEqual(8);
    expect(lines[1]![1]).toBeLessThanOrEqual(1);
  });

  it('says what is wrong when only "nan" comes', () => {
    const failed = (parts: ConstructorParameters<typeof Trial>[0], wires: string[], source: string) => {
      const t = new Trial(parts, wires, source).run(2.2);
      expect(t.text).toBe('Failed to read from DHT sensor!');
      return t.notes;
    };
    expect(failed({ u: UNO, d: 'aosong/dht22' }, DHT_WIRES, dhtSketch('DHT22', '', ''))).toEqual(['The DHT sensor is not read because dht.begin(); is missing in setup.']);
    expect(failed({ u: UNO, d: 'aosong/dht22' }, ['u:5V d:VDD', 'u:GND1 d:GND', 'u:D3 d:DATA'], dhtSketch('DHT22'))).toEqual(['The DHT sensor is connected to pin D3, but the program uses pin D2. That is why the result is "nan".']);
    expect(failed({ u: UNO, d: 'aosong/dht22' }, ['u:GND1 d:GND', 'u:D2 d:DATA'], dhtSketch('DHT22'))[0]).toContain('No DHT sensor answers on pin D2');
    expect(failed({ u: UNO, d: 'aosong/dht11' }, DHT_WIRES, dhtSketch('DHT22'))).toEqual(['The sensor is a DHT11, but the program says DHT22. Change the type to DHT11.']);
  });

  it('decodes nonsense when a DHT22 is read as a DHT11', () => {
    const t = new Trial({ u: UNO, d: 'aosong/dht22' }, DHT_WIRES, dhtSketch('DHT11')).sense('d', { celsius: 25, humidity: 50 }).run(2.2);
    // 500 tenths are the bytes 1 and 244, 250 tenths are 0 and 250.
    expect(t.text).toMatch(/^25\.40% /);
    expect(t.notes).toEqual(['The sensor is a DHT22, but the program says DHT11. Change the type to DHT22.']);
  });

  it('gives events with DHT_U.h', () => {
    const t = new Trial({ u: UNO, d: 'aosong/dht11' }, DHT_WIRES, `
#include <Adafruit_Sensor.h>
#include <DHT.h>
#include <DHT_U.h>
DHT_Unified dht(2, DHT11);
uint32_t delayMS;
void setup() {
  Serial.begin(9600);
  dht.begin();
  sensor_t sensor;
  dht.temperature().getSensor(&sensor);
  Serial.println(sensor.name);
  delayMS = sensor.min_delay / 1000;
  Serial.println(delayMS);
}
void loop() {
  delay(delayMS);
  sensors_event_t event;
  dht.temperature().getEvent(&event);
  if (isnan(event.temperature)) Serial.println(F("Error reading temperature!"));
  else Serial.println(event.temperature);
  dht.humidity().getEvent(&event);
  Serial.println(event.relative_humidity);
}`).sense('d', { celsius: 21, humidity: 40 }).run(1.2);
    expect(t.text).toBe('DHT11\n1000\n21.00\n40.00');
  });

  it('works with DHTesp on an ESP32', () => {
    const t = new Trial({ u: ESP, d: 'aosong/dht22' }, ['u:3V3 d:VDD', 'u:GND1 d:GND', 'u:GPIO15 d:DATA'], `
#include "DHTesp.h"
DHTesp dhtSensor;
void setup() {
  Serial.begin(115200);
  dhtSensor.setup(15, DHTesp::DHT22);
}
void loop() {
  TempAndHumidity data = dhtSensor.getTempAndHumidity();
  Serial.println("Temp: " + String(data.temperature, 2) + "°C");
  Serial.println("Humidity: " + String(data.humidity, 1) + "%");
  Serial.println(dhtSensor.getStatusString());
  Serial.println(dhtSensor.computeDewPoint(data.temperature, data.humidity));
  delay(2000);
}`).sense('d', { celsius: 25, humidity: 50 }).run(0.5);
    expect(t.text).toBe('Temp: 25.00°C\nHumidity: 50.0%\nOK\n13.86');
  });
});

const ONE = { u: UNO, r: ['generic/resistor', { ohms: 4700 }] as [string, { ohms: number }], d: 'analog-devices/ds18b20' };
const ONE_WIRES = ['u:5V d:VDD', 'u:GND1 d:GND', 'u:D2 d:DQ', 'u:D2 r:1', 'u:5V r:2'];
const TWO = { ...ONE, e: 'analog-devices/ds18b20' };
const TWO_WIRES = [...ONE_WIRES, 'u:5V e:VDD', 'u:GND1 e:GND', 'u:D2 e:DQ'];
const dallas = (setup: string, loop: string) => `
#include <OneWire.h>
#include <DallasTemperature.h>
#define ONE_WIRE_BUS 2
OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature sensors(&oneWire);
void setup(void) {
  Serial.begin(9600);
  ${setup}
}
void loop(void) { ${loop} }`;

describe('DS18B20', () => {
  it('waits 750 ms and gives steps of 1/16 degree', () => {
    const t = new Trial(ONE, ONE_WIRES, dallas('sensors.begin();', 'unsigned long a = millis(); sensors.requestTemperatures(); Serial.println(millis() - a); Serial.println(sensors.getTempCByIndex(0)); Serial.println(sensors.getTempFByIndex(0)); delay(100);')).sense('d', { celsius: 21.3 }).run(0.95);
    const [wait, c, f] = numbers(t.text) as [number, number, number];
    expect(wait).toBeGreaterThanOrEqual(750);
    expect(wait).toBeLessThan(757);
    // 21.3 lies between 21.25 and 21.3125.
    expect([c, f]).toEqual([21.31, 70.36]);
    t.sense('d', { celsius: -10.125 }).run(2);
    expect(t.text).toContain('-10.13');
    expect(t.notes).toEqual([]);
  });

  it('finds several sensors by their numbers', () => {
    const t = new Trial(TWO, TWO_WIRES, dallas(
      `sensors.begin();
  Serial.println(sensors.getDeviceCount(), DEC);
  DeviceAddress a, b;
  if (!sensors.getAddress(a, 0)) Serial.println("Unable to find address for Device 0");
  if (!sensors.getAddress(b, 1)) Serial.println("Unable to find address for Device 1");
  printAddress(a); printAddress(b);
  sensors.setResolution(a, 9);
  Serial.println(sensors.getResolution(a)); Serial.println(sensors.getResolution(b));
  sensors.requestTemperatures();
  Serial.println(sensors.getTempC(a)); Serial.println(sensors.getTempC(b));`, '').replace('void setup', `
void printAddress(DeviceAddress deviceAddress) {
  for (uint8_t i = 0; i < 8; i++) {
    if (deviceAddress[i] < 16) Serial.print("0");
    Serial.print(deviceAddress[i], HEX);
  }
  Serial.println();
}
void setup`)).sense('d', { celsius: 20.3 }).sense('e', { celsius: 30.3 }).run(1.5);
    const [count, a, b, fine, best, ...values] = t.text.split('\n') as [string, string, string, string, string, ...string[]];
    expect(count).toBe('2');
    expect(a).toMatch(/^28[0-9A-F]{14}$/);
    expect(b).toMatch(/^28[0-9A-F]{14}$/);
    expect(a).not.toBe(b);
    expect([fine, best]).toEqual(['9', '12']);
    // Which one is found first depends on the numbers. With 9 bits there are only half degrees.
    expect([['20.00', '30.31'], ['30.00', '20.31']]).toContainEqual(values);
  });

  it('answers a program that speaks to it by itself', () => {
    const t = new Trial(ONE, ONE_WIRES, `
#include <OneWire.h>
OneWire ds(2);
void setup(void) { Serial.begin(9600); }
void loop(void) {
  byte i;
  byte present = 0;
  byte data[9];
  byte addr[8];
  float celsius;
  if (!ds.search(addr)) {
    Serial.println("No more addresses.");
    ds.reset_search();
    delay(250);
    return;
  }
  if (ds.crc8(addr, 7) != addr[7]) { Serial.println("CRC is not valid!"); return; }
  if (addr[0] == 0x28) Serial.println("  Chip = DS18B20");
  ds.reset();
  ds.select(addr);
  ds.write(0x44, 1);
  delay(1000);
  present = ds.reset();
  ds.select(addr);
  ds.write(0xBE);
  for (i = 0; i < 9; i++) data[i] = ds.read();
  Serial.println(ds.crc8(data, 8) == data[8]);
  int16_t raw = (data[1] << 8) | data[0];
  byte cfg = (data[4] & 0x60);
  if (cfg == 0x00) raw = raw & ~7;
  celsius = (float)raw / 16.0;
  Serial.println(celsius);
}`).sense('d', { celsius: 25.5 }).run(1.2);
    expect(t.text).toBe('  Chip = DS18B20\n1\n25.50\nNo more addresses.');
  });

  it('says 85 degrees before the first measurement', () => {
    const t = new Trial(ONE, ONE_WIRES, dallas('sensors.begin(); Serial.println(sensors.getTempCByIndex(0)); sensors.setWaitForConversion(false); sensors.requestTemperatures(); Serial.println(sensors.getTempCByIndex(0)); Serial.println(sensors.isConversionComplete()); delay(sensors.millisToWaitForConversion(12)); Serial.println(sensors.getTempCByIndex(0));', '')).sense('d', { celsius: 22 }).run(1.2);
    expect(t.text).toBe('85.00\n85.00\n1\n22.00');
  });

  it('gives -127 without the resistor, on the wrong pin and without a sensor', () => {
    const read = dallas('sensors.begin(); Serial.println(sensors.getDeviceCount());', 'sensors.requestTemperatures(); float tempC = sensors.getTempCByIndex(0); if (tempC == DEVICE_DISCONNECTED_C) Serial.println(tempC); delay(1000);');
    const bare = new Trial({ u: UNO, d: ONE.d }, ONE_WIRES.slice(0, 3), read).run(0.9);
    expect(bare.text).toBe('0\n-127.00');
    expect(bare.notes).toEqual(['The DS18B20 cannot answer: there is no resistor between DQ and plus. Put 4.7 kΩ there.']);
    const other = new Trial(ONE, ONE_WIRES.map((w) => w.replace('u:D2', 'u:D4')), read).run(0.9);
    expect(other.text).toBe('0\n-127.00');
    expect(other.notes).toEqual(['The DS18B20 is connected to pin D4, but the program uses pin D2.']);
    expect(new Trial({ u: UNO }, [], read).run(0.9).notes[0]).toContain('No DS18B20 answers on pin D2');
  });

  it('knows OneWire::crc8 and DallasTemperature::toFahrenheit', () => {
    const t = new Trial(ONE, ONE_WIRES, dallas('DeviceAddress addr; oneWire.search(addr); Serial.println(OneWire::crc8(addr, 7) == addr[7]); Serial.println(DallasTemperature::toFahrenheit(100));', '')).run(0.2);
    expect(t.text).toBe('1\n212.00');
  });

  it('works on an ESP32 with its own supply', () => {
    const t = new Trial({ ...ONE, u: ESP }, ['u:3V3 d:VDD', 'u:GND1 d:GND', 'u:GPIO4 d:DQ', 'u:GPIO4 r:1', 'u:3V3 r:2'], `
#include <OneWire.h>
#include <DallasTemperature.h>
const int oneWireBus = 4;
OneWire oneWire(oneWireBus);
DallasTemperature sensors(&oneWire);
void setup() { Serial.begin(115200); sensors.begin(); }
void loop() {
  sensors.requestTemperatures();
  float temperatureC = sensors.getTempCByIndex(0);
  Serial.print(temperatureC); Serial.println("ºC");
  delay(5000);
}`).sense('d', { celsius: 36.6 }).run(1);
    expect(t.text).toBe('36.63ºC');
  });
});

const BME = { u: UNO, d: 'generic/bme280-module' };
const BME_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
const bme = (begin: string, setup = '', loop = 'Serial.println(bme.readTemperature()); Serial.println(bme.readPressure() / 100.0F); Serial.println(bme.readAltitude(SEALEVELPRESSURE_HPA)); Serial.println(bme.readHumidity()); delay(1000);') => `
#include <Wire.h>
#include <SPI.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BME280.h>
#define SEALEVELPRESSURE_HPA (1013.25)
Adafruit_BME280 bme; // I2C
void setup() {
  Serial.begin(9600);
  bool status = ${begin};
  if (!status) {
    Serial.println("Could not find a valid BME280 sensor, check wiring!");
    Serial.println(bme.sensorID(), 16);
    while (1);
  }
  ${setup}
}
void loop() { ${loop} }`;

describe('BME280 and BMP280', () => {
  it('gives temperature, pressure, height and humidity', () => {
    const t = new Trial(BME, BME_WIRES, bme('bme.begin(0x76)')).sense('d', { celsius: 23.45, humidity: 41, hectopascal: 1002.5 }).run(0.3);
    const [warm, press, height, wet] = numbers(t.text) as [number, number, number, number];
    expect(warm).toBeCloseTo(23.45, 2);
    expect(press).toBeCloseTo(1002.5, 2);
    // 8.3 m for each hPa near the sea.
    expect(height).toBeCloseTo(89.9, 0);
    expect(wet).toBeCloseTo(41, 1);
    t.sense('d', { celsius: -12.3, hectopascal: 700, humidity: 88 }).run(1);
    expect(numbers(t.text).slice(4, 6)).toEqual([-12.3, 700]);
    expect(t.notes).toEqual([]);
  });

  it('is not found at the usual address of the library', () => {
    const t = new Trial(BME, BME_WIRES, bme('bme.begin()')).run(0.5);
    expect(t.text).toBe('Could not find a valid BME280 sensor, check wiring!\n0');
    expect(t.notes[0]).toMatch(/^Nobody answers at 0x77\. On these wires there are: 0x76/);
  });

  it('gives "nan" without begin()', () => {
    const t = new Trial(BME, BME_WIRES, `
#include <Adafruit_BME280.h>
Adafruit_BME280 bme;
void setup() { Serial.begin(9600); Serial.println(bme.readTemperature()); }
void loop() {}`).run(0.1);
    expect(t.text).toBe('nan');
    expect(t.notes).toEqual(['The BME280 is not read because begin(…) is missing in setup.']);
  });

  it('measures only when it is told to', () => {
    const t = new Trial(BME, BME_WIRES, bme(
      'bme.begin(0x76, &Wire)',
      'bme.setSampling(Adafruit_BME280::MODE_FORCED, Adafruit_BME280::SAMPLING_X1, Adafruit_BME280::SAMPLING_X1, Adafruit_BME280::SAMPLING_X1, Adafruit_BME280::FILTER_OFF); bme.takeForcedMeasurement();',
      'Serial.println(bme.readTemperature()); delay(400); Serial.println(bme.readTemperature()); unsigned long a = micros(); bme.takeForcedMeasurement(); Serial.println((micros() - a) / 1000); Serial.println(bme.readTemperature()); while (1);',
    )).sense('d', { celsius: 20 }).run(0.25);
    t.sense('d', { celsius: 30 }).run(1);
    const [first, still, wait, now] = numbers(t.text) as [number, number, number, number];
    expect([first, still, now]).toEqual([20, 20, 30]);
    // 8 ms for one look at each of the three values.
    expect(wait).toBeGreaterThanOrEqual(7);
    expect(wait).toBeLessThan(13);
  });

  it('follows slowly with the filter and leaves out what is switched off', () => {
    const t = new Trial(BME, BME_WIRES, bme(
      'bme.begin(0x76)',
      'bme.setSampling(Adafruit_BME280::MODE_NORMAL, Adafruit_BME280::SAMPLING_X1, Adafruit_BME280::SAMPLING_X1, Adafruit_BME280::SAMPLING_NONE, Adafruit_BME280::FILTER_X4, Adafruit_BME280::STANDBY_MS_250); delay(100); Serial.println(bme.readHumidity());',
      'Serial.println(bme.readTemperature()); delay(255);',
    )).sense('d', { celsius: 20 }).run(0.4);
    t.sense('d', { celsius: 40 }).run(2.5);
    const [wet, first, ...rest] = numbers(t.text) as [number, number, ...number[]];
    expect(wet).toBeNaN();
    expect(first).toBe(20);
    // Each step takes a quarter of the way that is left.
    expect(rest.slice(0, 3)).toEqual([25, 28.75, 31.56]);
  });

  it('gives its values as sensors of their own', () => {
    const t = new Trial(BME, BME_WIRES, `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BME280.h>
Adafruit_BME280 bme;
Adafruit_Sensor *bme_temp = bme.getTemperatureSensor();
Adafruit_Sensor *bme_pressure = bme.getPressureSensor();
void setup() {
  Serial.begin(9600);
  bme.begin(0x76);
  bme_temp->printSensorDetails();
  sensors_event_t temp_event, pressure_event;
  bme_temp->getEvent(&temp_event);
  bme_pressure->getEvent(&pressure_event);
  Serial.println(temp_event.temperature);
  Serial.println(pressure_event.pressure);
}
void loop() {}`).sense('d', { celsius: 24, hectopascal: 990 }).run(0.5);
    expect(t.text).toContain('Sensor:       BME280\n');
    expect(t.text).toMatch(/\n24\.00\n990\.00$/);
  });

  const BMP_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A4 d:SDI', 'u:A5 d:SCK'];
  it('reads a BMP280 with its own library', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/bmp280-breakout' }, BMP_WIRES, `
#include <Wire.h>
#include <Adafruit_BMP280.h>
Adafruit_BMP280 bmp;
void setup() {
  Serial.begin(9600);
  if (!bmp.begin()) { Serial.println(F("Could not find a valid BMP280 sensor")); while (1) delay(10); }
  bmp.setSampling(Adafruit_BMP280::MODE_NORMAL, Adafruit_BMP280::SAMPLING_X2, Adafruit_BMP280::SAMPLING_X16, Adafruit_BMP280::FILTER_X16, Adafruit_BMP280::STANDBY_MS_500);
  delay(100);
}
void loop() {
  Serial.println(bmp.readTemperature());
  Serial.println(bmp.readPressure());
  Serial.println(bmp.readAltitude(1013.25));
  delay(2000);
}`).sense('d', { celsius: 18.5, hectopascal: 1013.25 }).run(0.4);
    const [warm, press, height] = numbers(t.text) as [number, number, number];
    expect(warm).toBe(18.5);
    expect(Math.abs(press - 101325)).toBeLessThan(0.5);
    expect(Math.abs(height)).toBeLessThan(0.05);
  });

  it('answers at the address that is chosen for it', () => {
    const at = (address: string) => new Trial({ u: UNO, d: ['adafruit/bmp280-breakout', { address }] }, BMP_WIRES, '#include <Wire.h>\nvoid setup() { Serial.begin(9600); Wire.begin(); for (int i = 0x76; i < 0x78; i++) { Wire.beginTransmission(i); Serial.print(Wire.endTransmission()); } }\nvoid loop() {}').run(0.1).text;
    expect(at('0x76')).toBe('02');
    expect(at('0x77')).toBe('20');
  });

  it('tells a BMP280 from a BME280', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/bmp280-breakout' }, BMP_WIRES, bme('bme.begin(0x77)')).run(0.5);
    expect(t.text).toBe('Could not find a valid BME280 sensor, check wiring!\n58');
    expect(t.notes).toEqual(['The chip at this address is a BMP280, but the program uses the library for the BME280. Write #include <Adafruit_BMP280.h> and make the object an Adafruit_BMP280.']);
  });

  it('speaks SPI with a BMP280', () => {
    for (const how of ['bmp(BMP_CS)', 'bmp(BMP_CS, BMP_MOSI, BMP_MISO, BMP_SCK)']) {
      const t = new Trial({ u: UNO, d: 'adafruit/bmp280-breakout' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D12 d:SDO', 'u:D11 d:SDI', 'u:D10 d:CS'], `
#include <SPI.h>
#include <Adafruit_BMP280.h>
#define BMP_SCK  (13)
#define BMP_MISO (12)
#define BMP_MOSI (11)
#define BMP_CS   (10)
Adafruit_BMP280 ${how};
void setup() { Serial.begin(9600); Serial.println(bmp.begin()); Serial.println(bmp.readTemperature()); Serial.println(bmp.readPressure(), 0); }
void loop() {}`).sense('d', { celsius: 26, hectopascal: 950 }).run(0.4);
      expect(t.text).toBe('1\n26.00\n95000');
      expect(t.notes).toEqual([]);
    }
  });

  it('works on an ESP32 with other pins', () => {
    const t = new Trial({ ...BME, u: ESP }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO33 d:SDA', 'u:GPIO32 d:SCL'], bme('bme.begin(0x76, &Wire)').replace('bool status', 'Wire.begin(33, 32); bool status')).sense('d', { celsius: 19, hectopascal: 1020, humidity: 60 }).run(0.3);
    const [warm, press, , wet] = numbers(t.text) as [number, number, number, number];
    expect([warm, press]).toEqual([19, 1020]);
    expect(wet).toBeCloseTo(60, 1);
  });
});

describe('AHT20', () => {
  const wires = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
  const source = (begin: string) => `
#include <Adafruit_AHTX0.h>
Adafruit_AHTX0 aht;
void setup() {
  Serial.begin(115200);
  ${begin}
}
void loop() {
  sensors_event_t humidity, temp;
  unsigned long a = millis();
  aht.getEvent(&humidity, &temp);
  Serial.println(millis() - a);
  Serial.print("Temperature: "); Serial.print(temp.temperature); Serial.println(" degrees C");
  Serial.print("Humidity: "); Serial.print(humidity.relative_humidity); Serial.println("% rH");
  delay(500);
}`;
  it('gives both values at once', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/aht20-breakout' }, wires, source('if (!aht.begin()) { Serial.println("Could not find AHT? Check wiring"); while (1) delay(10); }')).sense('d', { celsius: 22.5, humidity: 48 }).run(0.3);
    const [wait, ...rest] = t.text.split('\n');
    expect(Number(wait)).toBeGreaterThanOrEqual(80);
    expect(Number(wait)).toBeLessThan(95);
    expect(rest).toEqual(['Temperature: 22.50 degrees C', 'Humidity: 48.00% rH']);
    expect(t.notes).toEqual([]);
  });

  it('answers with its bytes', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/aht20-breakout' }, wires, `
#include <Wire.h>
void setup() {
  Serial.begin(9600); Wire.begin(); delay(40);
  Wire.beginTransmission(0x38); Wire.write(0xAC); Wire.write(0x33); Wire.write(0x00); Wire.endTransmission();
  Wire.requestFrom(0x38, 1); Serial.println(Wire.read() >> 7);
  delay(80);
  Wire.requestFrom(0x38, 7);
  while (Wire.available()) { Serial.print(Wire.read(), HEX); Serial.print(' '); }
}
void loop() {}`).sense('d', { celsius: 25, humidity: 50 }).run(0.3);
    // 50 % is half of 2^20, 25 degrees are 75 of 200.
    expect(t.text).toMatch(/^1\n18 80 0 6 0 0 [0-9A-F]+$/);
  });

  it('needs begin()', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/aht20-breakout' }, wires, source('')).run(0.1);
    expect(t.notes).toEqual(['The AHT20 is not read because aht.begin(); is missing in setup.']);
  });
});

describe('BH1750', () => {
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
  const source = (setup: string, loop = 'float lux = lightMeter.readLightLevel(); Serial.println(lux); delay(1000);', object = 'lightMeter') => `
#include <Wire.h>
#include <BH1750.h>
BH1750 ${object};
void setup() {
  Serial.begin(9600);
  ${setup}
}
void loop() { ${loop} }`;
  const lamp = (text: string, lux = 300, more: string[] = []) => new Trial({ u: UNO, d: 'generic/bh1750-gy-302' }, [...wires, ...more], text).sense('d', { lux });

  it('gives lux in steps of its counts', () => {
    const t = lamp(source('Wire.begin(); lightMeter.begin(); delay(200);'), 301).run(0.3);
    // 361 counts of 1.2 for a lux.
    expect(t.text).toBe('300.83');
    t.sense('d', { lux: 50_000 }).run(1);
    expect(t.text.split('\n')[1]).toBe('50000.00');
    expect(t.notes).toEqual([]);
  });

  it('knows its modes and their time', () => {
    const t = lamp(source(
      'Wire.begin(); if (lightMeter.begin(BH1750::ONE_TIME_HIGH_RES_MODE_2)) Serial.println(F("BH1750 Advanced begin"));',
      'unsigned long a = millis(); while (!lightMeter.measurementReady(true)) { yield(); } Serial.println(millis() - a); Serial.println(lightMeter.readLightLevel()); lightMeter.configure(BH1750::CONTINUOUS_LOW_RES_MODE); delay(20); Serial.println(lightMeter.readLightLevel()); while (1);',
    ), 9.3).run(0.5);
    const [first, wait, fine, rough] = t.text.split('\n') as [string, string, string, string];
    expect(first).toBe('BH1750 Advanced begin');
    expect(Number(wait)).toBeGreaterThan(160);
    // 22 half counts, then two steps of four counts.
    expect([fine, rough]).toEqual(['9.17', '6.67']);
  });

  it('is asked again and again whether it is ready, and answers at the same moments as in a busy program', () => {
    const each = 'if (!lightMeter.measurementReady()) return; lightMeter.readLightLevel(); Serial.println(millis());';
    const quiet = lamp(source('Wire.begin(); lightMeter.begin();', each)).run(1);
    const busy = lamp(source('Wire.begin(); lightMeter.begin();', `n++; ${each}`, 'lightMeter; long n')).run(1);
    expect(quiet.text.split('\n').length).toBeGreaterThan(5);
    expect(quiet.text).toBe(busy.text);
  });

  it('measures longer in the dark', () => {
    const t = lamp(source('Wire.begin(); lightMeter.begin(); lightMeter.setMTreg(138); delay(250);'), 1).run(0.4);
    // Twice the time gives two counts instead of one.
    expect(t.text).toBe('0.83');
  });

  it('has another address with ADDR at 3.3 V', () => {
    const at = (begin: string) => lamp(source(`Wire.begin(); Serial.println(lightMeter.begin(${begin})); delay(200);`), 60, ['u:3V3 d:ADDR']).run(0.4);
    expect(at('BH1750::CONTINUOUS_HIGH_RES_MODE, 0x5C, &Wire').text).toBe('1\n60.00');
    const wrong = at('');
    expect(wrong.text).toBe('0\n-2.00');
    expect(wrong.notes[0]).toMatch(/^Nobody answers at 0x23\. On these wires there are: 0x5C/);
  });

  it('needs Wire.begin() and begin()', () => {
    const t = lamp(source('Serial.println(lightMeter.begin());')).run(0.1);
    expect(t.text).toBe('0\n-2.00');
    expect(t.notes[0]).toContain('Wire.begin();');
    expect(lamp(source('Wire.begin();')).run(0.1).notes[0]).toContain('begin(); is missing in setup');
  });
});

describe('two pairs of I2C wires', () => {
  it('reads a BME280 on pins of its own beside an OLED on an ESP32', () => {
    const t = new Trial({ u: ESP, d: 'generic/bme280-module', o: 'generic/ssd1306-128x64-i2c' }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO33 d:SDA', 'u:GPIO32 d:SCL', 'u:3V3 o:VCC', 'u:GND1 o:GND', 'u:GPIO21 o:SDA', 'u:GPIO22 o:SCL'], `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_BME280.h>
#include <Adafruit_SSD1306.h>
TwoWire I2CBME = TwoWire(0);
TwoWire I2COled = TwoWire(1);
Adafruit_BME280 bme;
Adafruit_SSD1306 display(128, 64, &I2COled, -1);
void setup() {
  Serial.begin(115200);
  I2CBME.begin(33, 32, 100000);
  I2COled.begin(21, 22, 400000);
  if (!bme.begin(0x76, &I2CBME)) { Serial.println("Could not find a valid BME280 sensor, check wiring!"); while (1); }
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) { Serial.println("SSD1306 allocation failed"); while (1); }
}
void loop() {
  Serial.print(bme.readTemperature()); Serial.print(" "); Serial.print(bme.readPressure() / 100.0F); Serial.print(" "); Serial.println(bme.readHumidity());
  delay(1000);
}`).sense('d', { celsius: 21, hectopascal: 1003, humidity: 44 }).run(0.5);
    const [celsius, pressure, humidity] = t.text.split(' ').map(Number) as [number, number, number];
    expect(celsius).toBeCloseTo(21, 1);
    expect(pressure).toBeCloseTo(1003, 0);
    expect(humidity).toBeCloseTo(44, 0);
    expect(t.notes).toEqual([]);
  });
});
