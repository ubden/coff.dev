import { describe, expect, it } from 'vitest';
import { checkByte } from '../src/devices/air-words.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
/** Wires for a board on the I2C pins of an Uno. */
const I2C = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCL', 'u:A4 d:SDA'];
const on = (item: string, sketch: string, more: string[] = []) => new Trial({ u: UNO, d: item }, [...I2C, ...more], sketch);
/** The same for a board whose print names the wires after SPI. */
const onSck = (item: string, sketch: string) => new Trial({ u: UNO, d: item }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCK', 'u:A4 d:SDI'], sketch);

it('knows the check byte of the data sheets', () => {
  expect(checkByte([0xbe, 0xef])).toBe(0x92);
  // Examples of the HTU21D, which starts at 0.
  expect(checkByte([0xdc], 0)).toBe(0x79);
  expect(checkByte([0x68, 0x3a], 0)).toBe(0x7c);
});

describe('SHT31', () => {
  const ITEM = 'adafruit/sht31-d-breakout';
  it('gives temperature and humidity with Adafruit_SHT31', () => {
    const t = on(ITEM, `
#include <Arduino.h>
#include <Wire.h>
#include "Adafruit_SHT31.h"
bool enableHeater = false;
Adafruit_SHT31 sht31 = Adafruit_SHT31();
void setup() {
  Serial.begin(9600);
  if (!sht31.begin(0x44)) {
    Serial.println("Couldn't find SHT31");
    while (1) delay(1);
  }
  Serial.print("Heater Enabled State: ");
  if (sht31.isHeaterEnabled()) Serial.println("ENABLED"); else Serial.println("DISABLED");
  sht31.heater(true);
  Serial.println(sht31.isHeaterEnabled());
}
void loop() {
  float t = sht31.readTemperature();
  float h = sht31.readHumidity();
  if (!isnan(t)) { Serial.print("Temp *C = "); Serial.print(t); Serial.print("\\t\\t"); }
  if (!isnan(h)) { Serial.print("Hum. % = "); Serial.println(h); }
  float a, b;
  if (sht31.readBoth(&a, &b)) { Serial.print(a, 1); Serial.print(" "); Serial.println(b, 1); }
  delay(1000);
}`).sense('d', { celsius: 23.4, humidity: 56 }).run(1);
    expect(t.text.split('\n').slice(0, 2)).toEqual(['Heater Enabled State: DISABLED', '1']);
    const [, warm, wet] = /Temp \*C = ([\d.]+)\t\tHum\. % = ([\d.]+)/.exec(t.text)!;
    expect(Number(warm)).toBeCloseTo(23.4, 1);
    expect(Number(wet)).toBeCloseTo(56, 1);
    expect(t.text.trim().split('\n').at(-1)).toMatch(/^23\.[34] 56\.0|55\.9$/);
    expect(t.notes).toEqual([]);
  });

  const plain = (wait: number) => `
#include <Wire.h>
void setup() { Wire.begin(); Serial.begin(9600); delay(100); }
void loop() {
  unsigned int data[6];
  Wire.beginTransmission(0x44);
  Wire.write(0x24);
  Wire.write(0x00);
  Wire.endTransmission();
  delay(${wait});
  Wire.requestFrom(0x44, 6);
  if (Wire.available() == 6) {
    for (int i = 0; i < 6; i++) data[i] = Wire.read();
    float cTemp = ((((data[0] * 256.0) + data[1]) * 175) / 65535.0) - 45;
    float humidity = ((((data[3] * 256.0) + data[4]) * 100) / 65535.0);
    Serial.print(cTemp); Serial.print(" "); Serial.println(humidity);
  } else Serial.println("nothing");
  delay(200);
}`;
  it('answers a program that writes the bytes itself, minus degrees too', () => {
    const t = on(ITEM, plain(20)).sense('d', { celsius: -12.5, humidity: 81 }).run(0.2);
    expect(t.text).toBe('-12.50 81.00');
  });
  it('says so when it is read too early', () => {
    const t = on(ITEM, plain(5)).run(0.5);
    expect(t.text.split('\n')[0]).toBe('nothing');
    expect(t.notes.join()).toContain('Wait at least 15 ms');
  });

  it('measures by itself, sleeps while RST is at ground and changes its address with ADDR', () => {
    const sketch = `
#include <Wire.h>
void order(byte a, byte b) { Wire.beginTransmission(0x45); Wire.write(a); Wire.write(b); Serial.print(Wire.endTransmission()); }
void setup() {
  Serial.begin(9600);
  Wire.begin();
  digitalWrite(4, HIGH);
  pinMode(4, OUTPUT);
  order(0x21, 0x30);
  order(0xE0, 0x00);
  Serial.println(Wire.requestFrom(0x45, 6));
  delay(1100);
  order(0xE0, 0x00);
  Serial.println(Wire.requestFrom(0x45, 6));
  digitalWrite(4, LOW);
  order(0xE0, 0x00);
}
void loop() {}`;
    const t = on(ITEM, sketch, ['u:5V d:ADDR', 'u:D4 d:RST']).run(1.5);
    expect(t.text).toBe('000\n06\n2');
  });

  it('works on an ESP32 and tells when nobody is there', () => {
    const sketch = `
#include "Adafruit_SHT31.h"
Adafruit_SHT31 sht31;
void setup() { Serial.begin(115200); Serial.println(sht31.begin(0x45)); Serial.println(sht31.begin(0x44)); Serial.println(sht31.readTemperature(), 1); }
void loop() {}`;
    const t = new Trial({ u: ESP, d: ITEM }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO22 d:SCL', 'u:GPIO21 d:SDA'], sketch).run(0.5);
    expect(t.text.split('\n').slice(0, 2)).toEqual(['0', '1']);
    expect(Number(t.text.split('\n')[2])).toBeCloseTo(22, 0);
    expect(t.notes.join()).toContain('0x44');
  });
});

describe('SHT4x', () => {
  it('gives both values as events, with precision and heater', () => {
    const t = on('adafruit/sht40-breakout', `
#include "Adafruit_SHT4x.h"
Adafruit_SHT4x sht4 = Adafruit_SHT4x();
void setup() {
  Serial.begin(9600);
  Serial.println("Adafruit SHT4x test");
  if (!sht4.begin()) { Serial.println("Couldn't find SHT4x"); while (1) delay(1); }
  Serial.println(sht4.readSerial() != 0);
  sht4.setPrecision(SHT4X_HIGH_PRECISION);
  switch (sht4.getPrecision()) {
    case SHT4X_HIGH_PRECISION: Serial.println("High precision"); break;
    case SHT4X_MED_PRECISION: Serial.println("Med precision"); break;
    case SHT4X_LOW_PRECISION: Serial.println("Low precision"); break;
  }
  sht4.setHeater(SHT4X_NO_HEATER);
}
void loop() {
  sensors_event_t humidity, temp;
  uint32_t timestamp = millis();
  sht4.getEvent(&humidity, &temp);
  timestamp = millis() - timestamp;
  Serial.print("Temperature: "); Serial.print(temp.temperature); Serial.println(" degrees C");
  Serial.print("Humidity: "); Serial.print(humidity.relative_humidity); Serial.println("% rH");
  Serial.println(timestamp);
  sht4.setHeater(SHT4X_LOW_HEATER_100MS);
  delay(1000);
}`).sense('d', { celsius: 21.5, humidity: 40 }).run(1.4);
    const rows = t.text.split('\n');
    expect(rows.slice(1, 5)).toEqual(['1', 'High precision', 'Temperature: 21.50 degrees C', 'Humidity: 40.00% rH']);
    expect(Number(rows[5])).toBeGreaterThanOrEqual(10);
    expect(Number(rows[5])).toBeLessThan(14);
    expect(Number(rows[8])).toBeGreaterThanOrEqual(110);
    expect(t.notes).toEqual([]);
  });
});

describe('Si7021 and HTU21D', () => {
  it('reads the Si7021 with its library', () => {
    const t = on('adafruit/si7021-breakout', `
#include "Adafruit_Si7021.h"
Adafruit_Si7021 sensor = Adafruit_Si7021();
void setup() {
  Serial.begin(115200);
  if (!sensor.begin()) { Serial.println("Did not find Si7021 sensor!"); while (true) ; }
  Serial.print("Found model ");
  switch (sensor.getModel()) {
    case SI_Engineering_Samples: Serial.print("SI engineering samples"); break;
    case SI_7013: Serial.print("Si7013"); break;
    case SI_7020: Serial.print("Si7020"); break;
    case SI_7021: Serial.print("Si7021"); break;
    case SI_UNKNOWN: default: Serial.print("Unknown");
  }
  Serial.print(" Rev("); Serial.print(sensor.getRevision()); Serial.print(")");
  Serial.println(sensor.sernum_a != 0);
}
void loop() {
  Serial.print(sensor.readHumidity(), 2); Serial.print(" "); Serial.println(sensor.readTemperature(), 2);
  sensor.heater(true);
  Serial.println(sensor.isHeaterEnabled());
  delay(1000);
}`).sense('d', { celsius: 19.5, humidity: 62 }).run(0.5);
    const rows = t.text.split('\n');
    expect(rows[0]).toBe('Found model Si7021 Rev(2)1');
    const [wet, warm] = rows[1]!.split(' ').map(Number) as [number, number];
    expect(wet).toBeCloseTo(62, 1);
    expect(warm).toBeCloseTo(19.5, 1);
    expect(rows[2]).toBe('1');
    expect(t.notes).toEqual([]);
  });

  const HTU = `
#include <Wire.h>
#include "Adafruit_HTU21DF.h"
Adafruit_HTU21DF htu = Adafruit_HTU21DF();
void setup() {
  Serial.begin(9600);
  if (!htu.begin()) { Serial.println("Couldn't find sensor!"); while (1); }
}
void loop() {
  float temp = htu.readTemperature();
  float rel_hum = htu.readHumidity();
  Serial.print("Temp: "); Serial.print(temp); Serial.print(" C\\tHumidity: "); Serial.print(rel_hum); Serial.println(" %");
  delay(500);
}`;
  it('reads the HTU21D with the Adafruit library, which refuses a Si7021', () => {
    expect(on('adafruit/htu21d-f-breakout', HTU).sense('d', { celsius: 30, humidity: 20 }).run(0.3).text).toMatch(/^Temp: (30\.0|29\.99)\d* C\tHumidity: (20\.0|19\.99)\d* %$/);
    expect(on('adafruit/si7021-breakout', HTU).run(0.3).text).toBe("Couldn't find sensor!");
  });

  it('reads the HTU21D with the SparkFun library and gives 998 without a sensor', () => {
    const sketch = `
#include <Wire.h>
#include "SparkFunHTU21D.h"
HTU21D myHumidity;
void setup() { Serial.begin(9600); myHumidity.begin(); }
void loop() {
  float humd = myHumidity.readHumidity();
  float temp = myHumidity.readTemperature();
  Serial.print(temp, 1); Serial.print("C "); Serial.print(humd, 1); Serial.println("%");
  myHumidity.setResolution(USER_REGISTER_RESOLUTION_RH11_TEMP11);
  delay(1000);
}`;
    const t = on('adafruit/htu21d-f-breakout', sketch).sense('d', { celsius: 25, humidity: 50 }).run(0.4);
    expect(t.text).toBe('25.0C 50.0%');
    expect(new Trial({ u: UNO }, [], sketch).run(0.4).text).toBe('998.0C 998.0%');
  });

  it('answers the plain commands of both kinds', () => {
    const t = on('adafruit/htu21d-f-breakout', `
#include <Wire.h>
unsigned int ask(byte order, int wait) {
  Wire.beginTransmission(0x40); Wire.write(order); Wire.endTransmission();
  delay(wait);
  Serial.print(Wire.requestFrom(0x40, 3)); Serial.print(" ");
  unsigned int v = Wire.read() << 8;
  return (v | Wire.read()) & 0xFFFC;
}
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.println(-46.85 + 175.72 * ask(0xE3, 0) / 65536.0);
  Serial.println(-6 + 125.0 * ask(0xF5, 20) / 65536.0);
  ask(0xF3, 10);
}
void loop() {}`).sense('d', { celsius: 10, humidity: 75 }).run(0.4);
    const rows = t.text.split('\n');
    expect(rows[0]).toMatch(/^3 (10\.00|9\.99)$/);
    expect(rows[1]).toMatch(/^3 7[45]\.\d\d$/);
    expect(rows[2]!.trim()).toBe('0');
  });
});

describe('BME680', () => {
  const ITEM = 'adafruit/bme680-breakout';
  const I2C_680 = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCK', 'u:A4 d:SDI'];
  const SPI_680 = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D12 d:SDO', 'u:D11 d:SDI', 'u:D10 d:CS'];
  const sketch = (make: string) => `
#include <Wire.h>
#include <SPI.h>
#include <Adafruit_Sensor.h>
#include "Adafruit_BME680.h"
#define BME_SCK 13
#define BME_MISO 12
#define BME_MOSI 11
#define BME_CS 10
#define SEALEVELPRESSURE_HPA (1013.25)
${make}
void setup() {
  Serial.begin(115200);
  while (!Serial);
  if (!bme.begin()) {
    Serial.println("Could not find a valid BME680 sensor, check wiring!");
    while (1);
  }
  bme.setTemperatureOversampling(BME680_OS_8X);
  bme.setHumidityOversampling(BME680_OS_2X);
  bme.setPressureOversampling(BME680_OS_4X);
  bme.setIIRFilterSize(BME680_FILTER_SIZE_3);
  bme.setGasHeater(320, 150);
}
void loop() {
  if (! bme.performReading()) { Serial.println("Failed to perform reading :("); return; }
  Serial.print(bme.temperature); Serial.print(" ");
  Serial.print(bme.pressure / 100.0); Serial.print(" ");
  Serial.print(bme.humidity); Serial.print(" ");
  Serial.print(bme.gas_resistance / 1000.0); Serial.print(" ");
  Serial.println(bme.readAltitude(SEALEVELPRESSURE_HPA));
  delay(2000);
}`;
  const air = { celsius: 24.5, humidity: 41, hectopascal: 1002.5, gas: 10 };
  const check = (t: Trial) => {
    const [warm, press, wet, ohms, height] = t.text.split('\n')[0]!.split(' ').map(Number) as [number, number, number, number, number];
    expect(warm).toBeCloseTo(24.5, 1);
    expect(press).toBeCloseTo(1002.5, 0);
    expect(Math.abs(wet - 41)).toBeLessThan(0.1);
    expect(Math.abs(ohms / 250 - 1)).toBeLessThan(0.02);
    expect(Math.abs(height - 90)).toBeLessThan(2);
    expect(t.notes).toEqual([]);
  };

  it('gives all four values over I2C', () => {
    check(new Trial({ u: UNO, d: ITEM }, I2C_680, sketch('Adafruit_BME680 bme;')).sense('d', air).run(1));
  });
  it('and over SPI, with the pins of the board or any others', () => {
    check(new Trial({ u: UNO, d: ITEM }, SPI_680, sketch('Adafruit_BME680 bme(BME_CS);')).sense('d', air).run(1));
    check(new Trial({ u: UNO, d: ITEM }, SPI_680, sketch('Adafruit_BME680 bme(BME_CS, BME_MOSI, BME_MISO, BME_SCK);')).sense('d', air).run(1));
  });

  it('has a lower resistance when there is more gas, and none without heating', () => {
    const t = new Trial({ u: UNO, d: ITEM }, I2C_680, `
#include "Adafruit_BME680.h"
Adafruit_BME680 bme(&Wire);
void setup() {
  Serial.begin(9600);
  bme.begin(0x77);
  Serial.println(bme.readGas());
  bme.setGasHeater(0, 0);
  bme.performReading();
  Serial.println(bme.gas_resistance);
}
void loop() {}`).sense('d', { ...air, gas: 100 }).run(1);
    const [some, none] = t.text.split('\n').map(Number);
    expect(Math.abs(some! / 50_000 - 1)).toBeLessThan(0.02);
    expect(none).toBe(0);
  });

  it('lets the program do something else while it measures', () => {
    const t = new Trial({ u: ESP, d: ITEM }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO22 d:SCK', 'u:GPIO21 d:SDI'], `
#include <Wire.h>
#include "Adafruit_BME680.h"
Adafruit_BME680 bme(&Wire);
void setup() {
  Serial.begin(115200);
  if (!bme.begin()) { Serial.println("no"); return; }
  Serial.println(bme.remainingReadingMillis());
  unsigned long endTime = bme.beginReading();
  if (endTime == 0) { Serial.println(F("Failed to begin reading :(")); return; }
  Serial.println(endTime - millis());
  delay(50);
  Serial.println(bme.remainingReadingMillis());
  Serial.println(bme.endReading());
  Serial.println(millis() >= endTime);
  Serial.println(bme.temperature, 1);
}
void loop() {}`).sense('d', air).run(1);
    const [before, all, rest, good, late, warm] = t.text.split('\n').map(Number);
    expect([before, good, late, warm]).toEqual([-1, 1, 1, 24.5]);
    expect(all).toBeGreaterThan(170);
    expect(all).toBeLessThan(200);
    expect(all! - rest!).toBeGreaterThanOrEqual(49);
  });

  it('names the open library to people who want the closed one', () => {
    expect(() => new Trial({ u: ESP, d: ITEM }, [], '#include "bsec.h"\nBsec iaqSensor;\nvoid setup() {}\nvoid loop() {}').run(0.1)).toThrow(/Adafruit_BME680\.h/);
  });
});

describe('BMP388 and BMP390', () => {
  const sketch = (begin: string) => `
#include <Wire.h>
#include <SPI.h>
#include <Adafruit_Sensor.h>
#include "Adafruit_BMP3XX.h"
#define BMP_SCK 13
#define BMP_MISO 12
#define BMP_MOSI 11
#define BMP_CS 10
#define SEALEVELPRESSURE_HPA (1013.25)
Adafruit_BMP3XX bmp;
void setup() {
  Serial.begin(115200);
  while (!Serial);
  if (!bmp.${begin}) {
    Serial.println("Could not find a valid BMP3 sensor, check wiring!");
    while (1);
  }
  Serial.println(bmp.chipID(), HEX);
  bmp.setTemperatureOversampling(BMP3_OVERSAMPLING_8X);
  bmp.setPressureOversampling(BMP3_OVERSAMPLING_4X);
  bmp.setIIRFilterCoeff(BMP3_IIR_FILTER_COEFF_3);
  bmp.setOutputDataRate(BMP3_ODR_50_HZ);
}
void loop() {
  if (! bmp.performReading()) { Serial.println("Failed to perform reading :("); return; }
  Serial.print(bmp.temperature); Serial.print(" ");
  Serial.print(bmp.pressure / 100.0); Serial.print(" ");
  Serial.println(bmp.readAltitude(SEALEVELPRESSURE_HPA));
  delay(2000);
}`;
  const air = { celsius: 19.2, hectopascal: 955 };
  const four = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCL', 'u:D12 d:SDO', 'u:D11 d:SDA', 'u:D10 d:CS'];
  it.each([
    ['adafruit/bmp388-breakout', 'begin_I2C()', I2C, '50'],
    ['adafruit/bmp390-breakout', 'begin_I2C(0x77, &Wire)', I2C, '60'],
    ['adafruit/bmp390-breakout', 'begin_SPI(BMP_CS)', four, '60'],
    ['adafruit/bmp388-breakout', 'begin_SPI(BMP_CS, BMP_SCK, BMP_MISO, BMP_MOSI)', four, '50'],
  ] as const)('%s with %s', (item, begin, wires, id) => {
    const t = new Trial({ u: UNO, d: item }, [...wires], sketch(begin)).sense('d', air).run(1);
    const [kind, row] = t.text.split('\n');
    const [warm, press, height] = row!.split(' ').map(Number) as [number, number, number];
    expect(kind).toBe(id);
    expect(warm).toBeCloseTo(19.2, 1);
    expect(press).toBeCloseTo(955, 1);
    expect(height).toBeCloseTo(44330 * (1 - (955 / 1013.25) ** 0.1903), 0);
    expect(t.notes).toEqual([]);
  });
});

describe('SCD40 and SCD41', () => {
  const ITEM = 'adafruit/scd41-breakout';
  const air = { co2: 850, celsius: 22, humidity: 40 };

  it('gives carbon dioxide after five seconds with SensirionI2cScd4x', () => {
    const t = on(ITEM, `
#include <Arduino.h>
#include <SensirionI2cScd4x.h>
#include <Wire.h>
#ifdef NO_ERROR
#undef NO_ERROR
#endif
#define NO_ERROR 0
SensirionI2cScd4x sensor;
static char errorMessage[64];
static int16_t error;
void PrintUint64(uint64_t& value) {
    Serial.print("0x");
    Serial.print((uint32_t)(value >> 32), HEX);
    Serial.print((uint32_t)(value & 0xFFFFFFFF), HEX);
}
void setup() {
    Serial.begin(115200);
    while (!Serial) delay(100);
    Wire.begin();
    sensor.begin(Wire, SCD41_I2C_ADDR_62);
    uint64_t serialNumber = 0;
    delay(30);
    error = sensor.wakeUp();
    error = sensor.stopPeriodicMeasurement();
    if (error != NO_ERROR) {
        Serial.print("Error trying to execute stopPeriodicMeasurement(): ");
        errorToString(error, errorMessage, sizeof errorMessage);
        Serial.println(errorMessage);
    }
    error = sensor.reinit();
    error = sensor.getSerialNumber(serialNumber);
    if (error != NO_ERROR) return;
    Serial.print("serial number: ");
    PrintUint64(serialNumber);
    Serial.println();
    error = sensor.startPeriodicMeasurement();
    if (error != NO_ERROR) return;
}
void loop() {
    bool dataReady = false;
    uint16_t co2Concentration = 0;
    float temperature = 0.0;
    float relativeHumidity = 0.0;
    error = sensor.getDataReadyStatus(dataReady);
    while (!dataReady) {
        delay(100);
        error = sensor.getDataReadyStatus(dataReady);
        if (error != NO_ERROR) return;
    }
    error = sensor.readMeasurement(co2Concentration, temperature, relativeHumidity);
    Serial.print(error); Serial.print(" "); Serial.print(co2Concentration); Serial.print(" ");
    Serial.print(temperature); Serial.print(" "); Serial.print(relativeHumidity); Serial.print(" ");
    Serial.println(millis() / 100);
}`).sense('d', air).run(12);
    const rows = t.text.trim().split('\n');
    expect(rows[0]).toMatch(/^serial number: 0xBE02[0-9A-F]+$/);
    expect(rows[1]).toMatch(/^0 850 (22\.00|21\.99|22\.01) (40\.0\d|39\.9\d) 5[67]$/);
    expect(rows).toHaveLength(3);
    expect(t.notes).toEqual([]);
  });

  it('works with the older library too', () => {
    const t = on('adafruit/scd40-breakout', `
#include <Arduino.h>
#include <SensirionI2CScd4x.h>
#include <Wire.h>
SensirionI2CScd4x scd4x;
void setup() {
    Serial.begin(115200);
    Wire.begin();
    uint16_t error;
    char errorMessage[256];
    scd4x.begin(Wire);
    error = scd4x.stopPeriodicMeasurement();
    uint16_t serial0; uint16_t serial1; uint16_t serial2;
    error = scd4x.getSerialNumber(serial0, serial1, serial2);
    if (error) { errorToString(error, errorMessage, 256); Serial.println(errorMessage); } else Serial.println(serial0, HEX);
    error = scd4x.startPeriodicMeasurement();
    Serial.println("Waiting for first measurement... (5 sec)");
}
void loop() {
    uint16_t error;
    char errorMessage[256];
    delay(100);
    uint16_t co2 = 0;
    float temperature = 0.0f;
    float humidity = 0.0f;
    bool isDataReady = false;
    error = scd4x.getDataReadyFlag(isDataReady);
    if (error || !isDataReady) return;
    error = scd4x.readMeasurement(co2, temperature, humidity);
    if (error) { errorToString(error, errorMessage, 256); Serial.println(errorMessage); }
    else if (co2 == 0) Serial.println("Invalid sample detected, skipping.");
    else { Serial.print("Co2:"); Serial.print(co2); Serial.print("\\t"); Serial.print("Temperature:"); Serial.print(temperature, 1); Serial.print("\\t"); Serial.print("Humidity:"); Serial.println(humidity, 1); }
}`).sense('d', air).run(6);
    expect(t.text.trim().split('\n').at(-1)).toMatch(/^Co2:850\tTemperature:22\.0\tHumidity:(40\.0|39\.9)$/);
    expect(t.notes).toEqual([]);
  });

  it('and with the library of SparkFun', () => {
    const t = on(ITEM, `
#include <Wire.h>
#include "SparkFun_SCD4x_Arduino_Library.h"
SCD4x mySensor;
void setup() {
  Serial.begin(115200);
  Serial.println(F("SCD4x Example"));
  Wire.begin();
  if (mySensor.begin() == false) { Serial.println(F("Sensor not detected. Please check wiring. Freezing...")); while (1); }
  Serial.println(mySensor.getSensorType() == SCD4x_SENSOR_SCD41);
}
void loop() {
  if (mySensor.readMeasurement()) {
    Serial.println();
    Serial.print(F("CO2(ppm):")); Serial.print(mySensor.getCO2());
    Serial.print(F("\\tTemperature(C):")); Serial.print(mySensor.getTemperature(), 1);
    Serial.print(F("\\tHumidity(%RH):")); Serial.print(mySensor.getHumidity(), 1);
    Serial.println();
  }
  else Serial.print(F("."));
  delay(500);
}`).sense('d', air).run(6.5);
    expect(t.text.trim()).toMatch(/^SCD4x Example\n1\n\.{9,11}\nCO2\(ppm\):850\tTemperature\(C\):22\.0\tHumidity\(%RH\):(40\.0|39\.9)/);
    expect(t.notes).toEqual([]);
  });

  it('says why it refuses a command or has no value', () => {
    const t = on('adafruit/scd40-breakout', `
#include <SensirionI2cScd4x.h>
#include <Wire.h>
SensirionI2cScd4x sensor;
char text[40];
void say(int16_t error) { errorToString(error, text, sizeof text); Serial.println(text); }
void setup() {
  Serial.begin(9600);
  Wire.begin();
  sensor.begin(Wire, 0x62);
  uint16_t gas; float warm, wet;
  say(sensor.readMeasurement(gas, warm, wet));
  say(sensor.measureSingleShot());
  say(sensor.startPeriodicMeasurement());
  say(sensor.setSensorAltitude(100));
}
void loop() {}`).run(8);
    expect(t.text.trim().split('\n')).toEqual(['Not enough data came back', 'The chip refused the data (NACK)', 'No error', 'The chip refused the data (NACK)']);
    expect(t.notes.join()).toMatch(/SCD40 does not know the command for a single measurement/);
    expect(t.notes.join()).toMatch(/Stop the measurement with stopPeriodicMeasurement/);
  });
});

describe('sensors for vapours', () => {
  it('the SGP30 says 400 and 0 for fifteen seconds, then the vapours', () => {
    const t = on('adafruit/sgp30-breakout', `
#include <Wire.h>
#include "Adafruit_SGP30.h"
Adafruit_SGP30 sgp;
uint32_t getAbsoluteHumidity(float temperature, float humidity) {
    const float absoluteHumidity = 216.7f * ((humidity / 100.0f) * 6.112f * exp((17.62f * temperature) / (243.12f + temperature)) / (273.15f + temperature));
    const uint32_t absoluteHumidityScaled = static_cast<uint32_t>(1000.0f * absoluteHumidity);
    return absoluteHumidityScaled;
}
int counter = 0;
void setup() {
  Serial.begin(115200);
  while (!Serial) { delay(10); }
  if (! sgp.begin()) { Serial.println("Sensor not found :("); while (1); }
  Serial.print("Found SGP30 serial #");
  Serial.print(sgp.serialnumber[0], HEX); Serial.print(sgp.serialnumber[1], HEX); Serial.println(sgp.serialnumber[2], HEX);
  sgp.setHumidity(getAbsoluteHumidity(22, 45));
}
void loop() {
  if (! sgp.IAQmeasure()) { Serial.println("Measurement failed"); return; }
  Serial.print("TVOC "); Serial.print(sgp.TVOC); Serial.print(" ppb\\t");
  Serial.print("eCO2 "); Serial.print(sgp.eCO2); Serial.println(" ppm");
  if (! sgp.IAQmeasureRaw()) { Serial.println("Raw Measurement failed"); return; }
  delay(1000);
  if (++counter == 17) {
    uint16_t TVOC_base, eCO2_base;
    if (! sgp.getIAQBaseline(&eCO2_base, &TVOC_base)) return;
    Serial.print("base "); Serial.print(eCO2_base, HEX); Serial.print(" "); Serial.println(TVOC_base, HEX);
  }
}`).sense('d', { gas: 100 }).run(20);
    const rows = t.text.trim().split('\n');
    expect(rows[0]).toMatch(/^Found SGP30 serial #0[0-9A-F]+$/);
    expect(rows.slice(1, 15)).toEqual(new Array(14).fill('TVOC 0 ppb\teCO2 400 ppm'));
    expect(rows[17]).toBe('TVOC 540 ppb\teCO2 945 ppm');
    expect(rows[18]).toBe('base 8F3C 92A6');
    expect(t.notes).toEqual([]);
  });

  it('the SGP40 makes an index that rises with the vapours', () => {
    const t = on('adafruit/sgp40-breakout', `
#include <Wire.h>
#include "Adafruit_SGP40.h"
Adafruit_SGP40 sgp;
void setup() {
  Serial.begin(115200);
  if (! sgp.begin()) { Serial.println("Sensor not found :("); while (1); }
  Serial.println(sgp.measureRaw());
}
void loop() {
  int32_t voc_index = sgp.measureVocIndex(22.5, 45);
  Serial.println(voc_index);
  delay(1000);
}`).sense('d', { gas: 10 }).run(60);
    const calm = t.text.trim().split('\n').map(Number);
    expect(calm[0]).toBe(31000);
    expect(calm.slice(1, 46).every((v) => v === 0)).toBe(true);
    expect(calm.at(-1)).toBe(100);
    t.sense('d', { gas: 100 }).run(5);
    const later = t.text.trim().split('\n').map(Number).at(-1)!;
    expect(later).toBeGreaterThan(300);
    expect(later).toBeLessThan(500);
    t.sense('d', { gas: 10_000 }).run(5);
    expect(t.text.trim().split('\n').map(Number).at(-1)!).toBeGreaterThan(495);
    expect(t.notes).toEqual([]);
  });

  it('the CCS811 works with both libraries', () => {
    const t = on('adafruit/ccs811-breakout', `
#include "Adafruit_CCS811.h"
Adafruit_CCS811 ccs;
void setup() {
  Serial.begin(9600);
  Serial.println("CCS811 test");
  if(!ccs.begin()){ Serial.println("Failed to start sensor! Please check your wiring."); while(1); }
  while(!ccs.available());
  float temp = ccs.calculateTemperature();
  ccs.setTempOffset(temp - 25.0);
  ccs.setEnvironmentalData(45, 22);
}
void loop() {
  if(ccs.available()){
    if(!ccs.readData()){
      Serial.print("CO2: "); Serial.print(ccs.geteCO2()); Serial.print("ppm, TVOC: "); Serial.println(ccs.getTVOC());
    }
    else{ Serial.println("ERROR!"); while(1); }
  }
  delay(500);
}`).sense('d', { gas: 60 }).run(4.5);
    expect(t.text.trim().split('\n')).toEqual(['CCS811 test', ...new Array(4).fill('CO2: 836ppm, TVOC: 300')]);
    expect(t.notes).toEqual([]);

    const other = on('adafruit/ccs811-breakout', `
#include <Wire.h>
#include "SparkFunCCS811.h"
#define CCS811_ADDR 0x5A
CCS811 mySensor(CCS811_ADDR);
void setup() {
  Serial.begin(115200);
  Wire.begin();
  CCS811Core::CCS811_Status_e returnCode = mySensor.beginWithStatus();
  Serial.print("CCS811 begin exited with: ");
  Serial.println(mySensor.statusString(returnCode));
  if (returnCode != CCS811Core::CCS811_Stat_SUCCESS) while (1);
}
void loop() {
  if (mySensor.dataAvailable()) {
    mySensor.readAlgorithmResults();
    Serial.print("CO2["); Serial.print(mySensor.getCO2()); Serial.print("] tVOC["); Serial.print(mySensor.getTVOC()); Serial.print("] millis["); Serial.print(millis() / 100); Serial.print("]"); Serial.println();
  }
  delay(10);
}`).sense('d', { gas: 10 }).run(3);
    const rows = other.text.trim().split('\n');
    expect(rows[0]).toBe('CCS811 begin exited with: All is well.');
    expect(rows[1]).toMatch(/^CO2\[400\] tVOC\[0\] millis\[1[23]\]$/);
    expect(other.notes).toEqual([]);
  });

  it('the CCS811 pulls INT down when a value is there', () => {
    const t = on('adafruit/ccs811-breakout', `
#include "Adafruit_CCS811.h"
Adafruit_CCS811 ccs;
volatile bool fresh = false;
void ready() { fresh = true; }
void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(2), ready, FALLING);
  Serial.println(ccs.begin());
  ccs.enableInterrupt();
}
void loop() {
  if (fresh) { fresh = false; Serial.println(ccs.readData()); }
}`, ['u:D2 d:INT']).run(3.6);
    expect(t.text.trim().split('\n')).toEqual(['1', '0', '0', '0']);
  });
});

describe('ENS160', () => {
  const ITEM = 'adafruit/ens160-breakout';

  it('works with the library of ScioSense', () => {
    const t = onSck(ITEM, `
#include <Wire.h>
#include "ScioSense_ENS160.h"
ScioSense_ENS160 ens160(ENS160_I2CADDR_1);
void setup() {
  Serial.begin(115200);
  while (!Serial) {}
  Serial.print("ENS160...");
  ens160.begin();
  Serial.println(ens160.available() ? "done." : "failed!");
  if (ens160.available()) {
    Serial.print("\\tStandard mode ");
    Serial.println(ens160.setMode(ENS160_OPMODE_STD) ? "done." : "failed!");
  }
}
void loop() {
  if (ens160.available()) {
    ens160.measure(true);
    ens160.measureRaw(true);
    Serial.print("AQI: ");Serial.print(ens160.getAQI());Serial.print("\\t");
    Serial.print("TVOC: ");Serial.print(ens160.getTVOC());Serial.print("ppb\\t");
    Serial.print("eCO2: ");Serial.print(ens160.geteCO2());Serial.print("ppm\\t");
    Serial.print("R HP0: ");Serial.print(ens160.getHP0());Serial.println("Ohm");
  }
  delay(1000);
}`).sense('d', { gas: 200 }).run(4);
    const rows = t.text.trim().split('\n');
    expect(rows.slice(0, 2)).toEqual(['ENS160...done.', '\tStandard mode done.']);
    expect(rows[2]).toMatch(/^AQI: 4\tTVOC: 1140ppb\teCO2: 1156ppm\tR HP0: 14[67]\d\d\dOhm$/);
    expect(t.notes).toEqual([]);
  });

  it('and with the ones of DFRobot and SparkFun', () => {
    const t = onSck(ITEM, `
#include <DFRobot_ENS160.h>
DFRobot_ENS160_I2C ENS160(&Wire, /*I2CAddr*/ 0x53);
void setup(void) {
  Serial.begin(115200);
  while( NO_ERR != ENS160.begin() ){ Serial.println("Communication with device failed, please check connection"); delay(3000); }
  Serial.println("Begin ok!");
  ENS160.setPWRMode(ENS160_STANDARD_MODE);
  ENS160.setTempAndHum(/*temperature=*/25.0, /*humidity=*/50.0);
}
void loop() {
  delay(1100);
  uint8_t Status = ENS160.getENS160Status();
  Serial.print(Status); Serial.print(" "); Serial.print(ENS160.getAQI()); Serial.print(" "); Serial.print(ENS160.getTVOC()); Serial.print(" "); Serial.println(ENS160.getECO2());
}`).sense('d', { gas: 10 }).run(63);
    const rows = t.text.trim().split('\n');
    expect(rows[1]).toBe('1 1 0 400');
    expect(rows.at(-1)).toBe('0 1 0 400');

    const other = onSck(ITEM, `
#include <Wire.h>
#include "SparkFun_ENS160.h"
SparkFun_ENS160 myENS;
int ensStatus;
void setup() {
	Wire.begin();
	Serial.begin(115200);
	if( !myENS.begin() ) { Serial.println("Could not communicate with the ENS160, check wiring."); while(1); }
	if( myENS.setOperatingMode(SFE_ENS160_RESET) ) Serial.println("Ready.");
	delay(100);
	myENS.setOperatingMode(SFE_ENS160_STANDARD);
	ensStatus = myENS.getFlags();
	Serial.println(ensStatus);
}
void loop() {
	if( myENS.checkDataStatus() ) {
		Serial.print(myENS.getAQI()); Serial.print(" "); Serial.print(myENS.getTVOC()); Serial.println("ppb");
	}
	delay(200);
}`).sense('d', { gas: 1000 }).run(3.3);
    expect(other.text.trim().split('\n')).toEqual(['Ready.', '1', '5 5940ppb', '5 5940ppb', '5 5940ppb']);
  });
});

describe('PMS5003', () => {
  const ITEM = 'plantower/pms5003';
  const power = ['u:5V d:VCC', 'u:GND1 d:GND'];

  it('is read by the PMS library', () => {
    const t = new Trial({ u: UNO, d: ITEM }, [...power, 'u:D2 d:TX'], `
#include <SoftwareSerial.h>
#include "PMS.h"
SoftwareSerial line(2, 3);
PMS pms(line);
PMS::DATA data;
void setup() {
  Serial.begin(9600);
  line.begin(PMS::BAUD_RATE);
}
void loop() {
  if (pms.read(data)) {
    Serial.print(data.PM_AE_UG_1_0); Serial.print(" ");
    Serial.print(data.PM_AE_UG_2_5); Serial.print(" ");
    Serial.println(data.PM_AE_UG_10_0);
  }
}`).sense('d', { dust: 50 }).run(12.5);
    const lines = t.text.trim().split('\n');
    // One message a second. The value climbs while the fan brings in new air.
    expect(lines).toHaveLength(12);
    expect(lines[1]).toBe('7 10 12');
    expect(lines.at(-1)).toBe('34 50 60');
    expect(t.notes).toEqual([expect.stringContaining('30 seconds after the start')]);
  });

  it('waits to be asked and sleeps', () => {
    const t = new Trial({ u: ESP, d: ITEM }, [...power, 'u:GPIO16 d:TX', 'u:GPIO17 d:RX'], `
#include "PMS.h"
PMS pms(Serial2);
PMS::DATA data;
void setup() {
  Serial.begin(115200);
  Serial2.begin(9600, SERIAL_8N1, 16, 17);
  pms.passiveMode();
  delay(3000);
  Serial.println(Serial2.available());
  pms.wakeUp();
  delay(30000);
  pms.requestRead();
  if (pms.readUntil(data)) Serial.println(data.PM_SP_UG_2_5); else Serial.println("No data.");
  pms.sleep();
  delay(100);
  pms.requestRead();
  if (pms.readUntil(data)) Serial.println(data.PM_SP_UG_2_5); else Serial.println("No data.");
}
void loop() {}`).sense('d', { dust: 8 }).run(36);
    expect(t.text.trim().split('\n')).toEqual(['0', '8', 'No data.']);
    expect(t.notes).toEqual([]);
  });

  it('is read byte by byte, and sleeps while SET is low', () => {
    const t = new Trial({ u: UNO, d: ITEM }, [...power, 'u:D2 d:TX', 'u:D7 d:SET'], `
#include <SoftwareSerial.h>
SoftwareSerial pmsSerial(2, 3);
struct Report {
  uint16_t length;
  uint16_t pm10_standard, pm25_standard, pm100_standard;
  uint16_t pm10_env, pm25_env, pm100_env;
  uint16_t over_03um, over_05um, over_10um, over_25um, over_50um, over_100um;
  uint16_t unused;
  uint16_t checksum;
};
Report report;
boolean readReport(Stream *s) {
  if (!s->available()) return false;
  if (s->peek() != 0x42) { s->read(); return false; }
  if (s->available() < 32) return false;
  uint8_t raw[32];
  uint16_t sum = 0;
  s->readBytes(raw, 32);
  for (uint8_t i = 0; i < 30; i++) sum += raw[i];
  uint16_t words[15];
  for (uint8_t i = 0; i < 15; i++) words[i] = raw[2 + i * 2 + 1] + (raw[2 + i * 2] << 8);
  memcpy(&report, words, 30);
  if (sum != report.checksum) { Serial.println("Checksum failure"); return false; }
  return true;
}
void setup() {
  Serial.begin(115200);
  pinMode(7, OUTPUT);
  digitalWrite(7, HIGH);
  pmsSerial.begin(9600);
}
void loop() {
  if (millis() > 12500) digitalWrite(7, LOW);
  if (readReport(&pmsSerial)) {
    Serial.print(report.pm25_env); Serial.print("\\t"); Serial.print(report.over_03um); Serial.print("\\t"); Serial.println(report.over_100um);
  }
}`).sense('d', { dust: 100 }).run(16);
    const lines = t.text.trim().split('\n');
    expect(lines).toHaveLength(12);
    expect(lines.at(-1)).toBe('100\t18500\t10');
  });
});

describe('MH-Z19', () => {
  const ITEM = 'winsen/mh-z19c';
  const wires = ['u:5V d:Vin', 'u:GND1 d:GND', 'u:D10 d:Tx', 'u:D11 d:Rx'];

  it('answers the MHZ19 library', () => {
    const t = new Trial({ u: UNO, d: ITEM }, wires, `
#include <Arduino.h>
#include "MHZ19.h"
#include <SoftwareSerial.h>
MHZ19 myMHZ19;
SoftwareSerial mySerial(10, 11);
void setup() {
  Serial.begin(9600);
  mySerial.begin(9600);
  myMHZ19.begin(mySerial);
  myMHZ19.autoCalibration(false);
  Serial.println(myMHZ19.getABC());
  char version[4];
  myMHZ19.getVersion(version);
  for (byte i = 0; i < 4; i++) Serial.print(version[i]);
  Serial.println();
  Serial.println(myMHZ19.getRange());
}
void loop() {
  int co2 = myMHZ19.getCO2();
  int8_t warm = myMHZ19.getTemperature();
  Serial.print("CO2 (ppm): "); Serial.print(co2);
  Serial.print(" "); Serial.print(warm); Serial.print(" "); Serial.println(myMHZ19.errorCode == RESULT_OK);
  delay(20000);
}`).sense('d', { co2: 1234, celsius: 21.4 }).run(65);
    expect(t.text.trim().split('\n')).toEqual(['0', '0443', '5000', 'CO2 (ppm): 410 21 1', 'CO2 (ppm): 410 21 1', 'CO2 (ppm): 410 21 1', 'CO2 (ppm): 1234 21 1']);
    expect(t.notes).toEqual([expect.stringContaining('warms up for about a minute')]);
  });

  it('answers the nine bytes of the manual and says the same with its pulse', () => {
    const t = new Trial({ u: UNO, d: ITEM }, [...wires, 'u:D5 d:PWM'], `
#include <SoftwareSerial.h>
SoftwareSerial co2Serial(10, 11);
void setup() {
  Serial.begin(9600);
  co2Serial.begin(9600);
  pinMode(5, INPUT);
  delay(61000);
  byte cmd[9] = {0xFF, 0x01, 0x86, 0x00, 0x00, 0x00, 0x00, 0x00, 0x79};
  byte response[9];
  co2Serial.write(cmd, 9);
  while (co2Serial.available() < 9) delay(1);
  co2Serial.readBytes(response, 9);
  byte crc = 0;
  for (int i = 1; i < 8; i++) crc += response[i];
  crc = 255 - crc; crc++;
  Serial.println(response[0] == 0xFF && response[1] == 0x86 && response[8] == crc);
  Serial.println(256 * (int)response[2] + response[3]);
  long th = pulseIn(5, HIGH, 3000000) / 1000;
  long tl = 1004 - th;
  Serial.println(5000L * (th - 2) / (th + tl - 4));
}
void loop() {}`).sense('d', { co2: 1500 }).run(66);
    const [right, asked, pulse] = t.text.trim().split('\n').map(Number);
    expect([right, asked]).toEqual([1, 1500]);
    expect(Math.abs(pulse! - 1500)).toBeLessThan(12);
  });
});

describe('DPS310', () => {
  const source = (begin: string) => `
#include <Adafruit_DPS310.h>
Adafruit_DPS310 dps;
#define DPS310_CS 10
void setup() {
  Serial.begin(115200);
  while (!Serial) delay(10);
  if (!dps.${begin}) {
    Serial.println("Failed to find DPS");
    while (1) yield();
  }
  Serial.println("DPS OK!");
  dps.configurePressure(DPS310_64HZ, DPS310_64SAMPLES);
  dps.configureTemperature(DPS310_64HZ, DPS310_64SAMPLES);
}
void loop() {
  sensors_event_t temp_event, pressure_event;
  while (!dps.temperatureAvailable() || !dps.pressureAvailable()) {
    return;
  }
  dps.getEvents(&temp_event, &pressure_event);
  Serial.print(temp_event.temperature); Serial.print(" ");
  Serial.print(pressure_event.pressure); Serial.print(" ");
  Serial.println(dps.readAltitude());
}`;
  const four = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D12 d:SDO', 'u:D11 d:SDI', 'u:D10 d:CS'];
  it.each([
    ['begin_I2C()', ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCK', 'u:A4 d:SDI']],
    ['begin_I2C(0x76)', ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCK', 'u:A4 d:SDI', 'u:GND1 d:SDO']],
    ['begin_SPI(DPS310_CS)', four],
  ])('gives pressure and temperature with %s', (begin, wires) => {
    const t = new Trial({ u: UNO, d: 'adafruit/dps310-breakout' }, wires, source(begin));
    t.sense('d', { celsius: 18.4, hectopascal: 942.6 });
    t.run(3);
    const rows = t.text.trim().split('\n');
    expect(rows[0]).toBe('DPS OK!');
    // 64 looks need 104 ms for each of the two values, so there are fewer of them than the program asks for.
    expect(rows.length).toBeGreaterThan(8);
    expect(rows.length).toBeLessThan(30);
    const [warm, press, high] = rows[3]!.split(' ').map(Number) as [number, number, number];
    expect(warm).toBeCloseTo(18.4, 1);
    expect(press).toBeCloseTo(942.6, 1);
    expect(high).toBeCloseTo(44330 * (1 - (942.6 / 1013.25) ** 0.1903), 0);
    expect(t.notes).toEqual([]);
  });

  it('says so when the shift bit of a hand written program is missing', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/dps310-breakout' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCK', 'u:A4 d:SDI'], `
#include <Wire.h>
void put(byte at, byte value) { Wire.beginTransmission(0x77); Wire.write(at); Wire.write(value); Wire.endTransmission(); }
byte get(byte at) { Wire.beginTransmission(0x77); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(0x77, 1); return Wire.read(); }
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.println(get(0x0D), HEX);
  put(0x06, 0x06); put(0x07, 0x80); put(0x08, 0x07);
  delay(500);
  Serial.println(get(0x08) >> 4, HEX);
}
void loop() {}`);
    t.run(1);
    expect(t.text).toBe('10\nF');
    expect(t.notes.join(' ')).toMatch(/shift bit/);
  });
});

describe('LPS22HB', () => {
  const I2C = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCK', 'u:A4 d:SDI'];
  const source = (begin: string, more = '') => `
#include <Wire.h>
#include <Adafruit_LPS2X.h>
#include <Adafruit_Sensor.h>
#define LPS_CS 10
#define LPS_SCK 13
#define LPS_MISO 12
#define LPS_MOSI 11
Adafruit_LPS22 lps;
void setup(void) {
  Serial.begin(115200);
  while (!Serial) delay(10);
  if (!lps.${begin}) {
    Serial.println("Failed to find LPS22 chip");
    while (1) { delay(10); }
  }
  ${more || 'lps.setDataRate(LPS22_RATE_10_HZ);'}
  switch (lps.getDataRate()) {
    case LPS22_RATE_ONE_SHOT: Serial.println("One Shot / Power Down"); break;
    case LPS22_RATE_10_HZ: Serial.println("10 Hz"); break;
    default: Serial.println("other"); break;
  }
}
void loop() {
  sensors_event_t temp;
  sensors_event_t pressure;
  lps.getEvent(&pressure, &temp);
  Serial.print(temp.temperature); Serial.print(" ");
  Serial.println(pressure.pressure);
  delay(100);
}`;
  it.each([
    ['begin_I2C()', I2C, '', '10 Hz'],
    ['begin_I2C(0x5C)', [...I2C, 'u:GND1 d:SDO'], 'lps.setDataRate(LPS22_RATE_ONE_SHOT);', 'One Shot / Power Down'],
    ['begin_SPI(LPS_CS, LPS_SCK, LPS_MISO, LPS_MOSI)', ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D12 d:SDO', 'u:D11 d:SDI', 'u:D10 d:CS'], '', '10 Hz'],
  ])('gives pressure and temperature with %s', (begin, wires, more, rate) => {
    const t = new Trial({ u: UNO, d: 'adafruit/lps22-breakout' }, wires, source(begin, more));
    t.sense('d', { celsius: -4.5, hectopascal: 1021.3 });
    t.run(1);
    const rows = t.text.trim().split('\n');
    expect(rows[0]).toBe(rate);
    const [warm, press] = rows[3]!.split(' ').map(Number) as [number, number];
    expect(warm).toBeCloseTo(-4.5, 1);
    expect(press).toBeCloseTo(1021.3, 1);
    expect(t.notes).toEqual([]);
  });

  it('reports a new value on its pin', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/lps22-breakout' }, [...I2C, 'u:D2 d:INT'], `
#include <Adafruit_LPS2X.h>
Adafruit_LPS22 lps;
int count = 0;
void setup() {
  Serial.begin(115200);
  pinMode(2, INPUT);
  lps.begin_I2C();
  lps.setDataRate(LPS22_RATE_10_HZ);
  lps.configureInterrupt(false, false, true);
}
void loop() {
  if (digitalRead(2)) {
    sensors_event_t p, t;
    lps.getEvent(&p, &t);
    count++;
  }
  if (millis() >= 2000) { Serial.println(count); while (1) delay(100); }
}`);
    t.run(2.5);
    expect(Number(t.text)).toBeGreaterThan(17);
    expect(Number(t.text)).toBeLessThan(22);
  });
});

describe('HDC1080', () => {
  const ITEM = 'generic/gy-213v-hdc1080';
  const wires = ['u:3V3 d:3V3', 'u:GND1 d:GND', 'u:A5 d:SCL', 'u:A4 d:SDA'];
  it('works with its library, with fewer bits and with its heater', () => {
    const t = new Trial({ u: UNO, d: ITEM }, wires, `
#include <Wire.h>
#include "ClosedCube_HDC1080.h"
ClosedCube_HDC1080 hdc1080;
void setup() {
  Serial.begin(9600);
  hdc1080.begin(0x40);
  Serial.print(hdc1080.readManufacturerId(), HEX); Serial.print(" "); Serial.println(hdc1080.readDeviceId(), HEX);
  HDC1080_SerialNumber sernum = hdc1080.readSerialNumber();
  char format[16];
  sprintf(format, "%02X-%04X-%04X", sernum.serialFirst, sernum.serialMid, sernum.serialLast);
  Serial.println(strlen(format) >= 12);
  Serial.print(hdc1080.readTemperature()); Serial.print(" "); Serial.println(hdc1080.readHumidity());
  hdc1080.setResolution(HDC1080_RESOLUTION_8BIT, HDC1080_RESOLUTION_11BIT);
  HDC1080_Registers reg = hdc1080.readRegister();
  Serial.print(reg.HumidityMeasurementResolution, BIN); Serial.print(" "); Serial.println(reg.TemperatureMeasurementResolution, BIN);
  Serial.print(hdc1080.readT()); Serial.print(" "); Serial.println(hdc1080.readH());
  hdc1080.heatUp(1);
  Serial.println(hdc1080.readRegister().Heater);
}
void loop() {}`).sense('d', { celsius: 23.4, humidity: 56.3 }).run(2);
    const rows = t.text.trim().split('\n');
    expect(rows.slice(0, 2)).toEqual(['5449 1050', '1']);
    const [warm, wet] = rows[2]!.split(' ').map(Number) as [number, number];
    expect(warm).toBeCloseTo(23.4, 1);
    expect(wet).toBeCloseTo(56.3, 1);
    expect(rows[3]).toBe('10 1');
    const [rough, roughWet] = rows[4]!.split(' ').map(Number) as [number, number];
    // Steps of 0.08 degrees and 0.4 points.
    expect(Math.abs(rough - 23.4)).toBeLessThan(0.05);
    expect(Math.abs(roughWet - 56.3)).toBeLessThan(0.21);
    expect(rows[5]).toBe('0');
    expect(t.notes).toEqual([]);
  });

  it('needs a pause between the order and the reading', () => {
    const plain = (wait: number) => new Trial({ u: UNO, d: ITEM }, wires, `
#include <Wire.h>
void setup() { Serial.begin(9600); Wire.begin(); delay(20); }
void loop() {
  Wire.beginTransmission(0x40); Wire.write(0x00); Wire.endTransmission();
  delay(${wait});
  Wire.requestFrom(0x40, 4);
  if (Wire.available() == 4) {
    uint16_t t = Wire.read() << 8; t |= Wire.read();
    uint16_t h = Wire.read() << 8; h |= Wire.read();
    Serial.print(t / 65536.0 * 165 - 40, 1); Serial.print(" "); Serial.println(h / 65536.0 * 100, 1);
  } else Serial.println("nothing");
  delay(100);
}`).sense('d', { celsius: -5, humidity: 80 }).run(0.3);
    expect(plain(15).text.split('\n')[0]).toBe('-5.0 80.0');
    const early = plain(2);
    expect(early.text.split('\n')[0]).toBe('nothing');
    expect(early.notes.join()).toContain('wait 15 ms');
  });
});

describe('the other boards with these chips', () => {
  const air = { celsius: 21, humidity: 50 };
  it.each(['adafruit/sht41-breakout', 'adafruit/sht45-breakout'])('%s', (item) => {
    const t = on(item, `
#include "Adafruit_SHT4x.h"
Adafruit_SHT4x sht4 = Adafruit_SHT4x();
void setup() { Serial.begin(115200); if (!sht4.begin()) Serial.println("Couldn't find SHT4x"); sht4.setPrecision(SHT4X_HIGH_PRECISION); }
void loop() {
  sensors_event_t humidity, temp;
  sht4.getEvent(&humidity, &temp);
  Serial.print(temp.temperature, 1); Serial.print(" "); Serial.println(humidity.relative_humidity, 1);
  delay(1000);
}`).sense('d', air).run(0.5);
    expect(t.text.trim()).toBe('21.0 50.0');
    expect(t.notes).toEqual([]);
  });

  it('MH-Z19B', () => {
    const t = new Trial({ u: ESP, d: 'winsen/mh-z19b' }, ['u:5V d:Vin', 'u:GND1 d:GND', 'u:GPIO16 d:Tx', 'u:GPIO17 d:Rx'], `
#include "MHZ19.h"
MHZ19 myMHZ19;
void setup() { Serial.begin(115200); Serial2.begin(9600, SERIAL_8N1, 16, 17); myMHZ19.begin(Serial2); myMHZ19.autoCalibration(); }
void loop() { Serial.println(myMHZ19.getCO2()); delay(30000); }`).sense('d', { co2: 720 }).run(61);
    expect(t.text.trim().split('\n')).toEqual(['410', '410', '720']);
  });

  it('GY-21', () => {
    const t = on('generic/gy-21', `
#include "Adafruit_Si7021.h"
Adafruit_Si7021 sensor = Adafruit_Si7021();
void setup() { Serial.begin(115200); if (!sensor.begin()) { Serial.println("Did not find Si7021 sensor!"); while (true) ; } }
void loop() { Serial.print(sensor.readHumidity(), 1); Serial.print(" "); Serial.println(sensor.readTemperature(), 1); delay(1000); }`).sense('d', air).run(0.5);
    expect(t.text.trim()).toBe('50.0 21.0');
    expect(t.notes).toEqual([]);
  });

  const GROVE = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A5 d:SCL', 'u:A4 d:SDA'];
  const grove = (item: string, sketch: string) => new Trial({ u: UNO, d: item }, GROVE, sketch);
  it('the Grove boards', () => {
    const first = grove('seeed/grove-sht31', `
#include "Adafruit_SHT31.h"
Adafruit_SHT31 sht31 = Adafruit_SHT31();
void setup() { Serial.begin(9600); if (!sht31.begin(0x44)) { Serial.println("Couldn't find SHT31"); while (1) delay(1); } }
void loop() { Serial.print(sht31.readTemperature(), 1); Serial.print(" "); Serial.println(sht31.readHumidity(), 1); delay(1000); }`).sense('d', air).run(0.5);
    expect(first.text.trim()).toBe('21.0 50.0');

    const second = grove('seeed/grove-sgp30', `
#include "Adafruit_SGP30.h"
Adafruit_SGP30 sgp;
void setup() { Serial.begin(9600); if (!sgp.begin()) { Serial.println("Sensor not found :("); while (1); } }
void loop() { if (sgp.IAQmeasure()) { Serial.print(sgp.TVOC); Serial.print(" "); Serial.println(sgp.eCO2); } delay(1000); }`).sense('d', { gas: 100 }).run(18);
    const rows = second.text.trim().split('\n');
    expect(rows[3]).toBe('0 400');
    expect(rows.at(-1)).toMatch(/^5[34]\d \d+$/);

    const third = grove('seeed/grove-bme680', gas('0x76')).sense('d', { ...air, hectopascal: 990, gas: 10 }).run(1);
    expect(third.text.trim()).toMatch(/^21\.0 990\.0 50\.0 2[45]\d$/);
    for (const t of [first, second, third]) expect(t.notes).toEqual([]);
  });

  const gas = (address: string) => `
#include "Adafruit_BME680.h"
Adafruit_BME680 bme;
void setup() { Serial.begin(115200); if (!bme.begin(${address})) { Serial.println("Could not find a valid BME680 sensor, check wiring!"); while (1); } bme.setGasHeater(320, 150); }
void loop() {
  if (!bme.performReading()) return;
  Serial.print(bme.temperature, 1); Serial.print(" "); Serial.print(bme.pressure / 100.0, 1); Serial.print(" "); Serial.print(bme.humidity, 1); Serial.print(" "); Serial.println(bme.gas_resistance / 1000);
  delay(5000);
}`;
  const LOW = ['u:3V3 d:3V3', 'u:GND1 d:GND', 'u:GPIO22 d:SCL', 'u:GPIO21 d:SDA'];
  const qwiic = (item: string, sketch: string) => new Trial({ u: ESP, d: item }, LOW, sketch);
  it('the Qwiic boards on an ESP32', () => {
    const first = qwiic('sparkfun/bme688-qwiic', gas('0x76')).sense('d', { ...air, hectopascal: 990, gas: 10 }).run(1);
    expect(first.text.trim()).toMatch(/^21\.0 990\.0 50\.0 2[45]\d$/);

    const second = qwiic('sparkfun/scd41-qwiic', `
#include <Wire.h>
#include "SparkFun_SCD4x_Arduino_Library.h"
SCD4x mySensor;
void setup() { Serial.begin(115200); Wire.begin(); if (mySensor.begin() == false) { Serial.println("Sensor not detected"); while (1); } }
void loop() { if (mySensor.readMeasurement()) Serial.println(mySensor.getCO2()); delay(500); }`).sense('d', { ...air, co2: 1250 }).run(7);
    expect(second.text.trim()).toBe('1250');

    const third = qwiic('sparkfun/ens160-qwiic', `
#include <Wire.h>
#include "SparkFun_ENS160.h"
SparkFun_ENS160 myENS;
void setup() {
  Wire.begin(); Serial.begin(115200);
  if (!myENS.begin()) { Serial.println("Could not communicate with the ENS160, check wiring."); while (1); }
  myENS.setOperatingMode(SFE_ENS160_RESET); delay(100);
  myENS.setOperatingMode(SFE_ENS160_STANDARD);
}
void loop() { if (myENS.checkDataStatus()) { Serial.print(myENS.getAQI()); Serial.print(" "); Serial.println(myENS.getTVOC()); } delay(200); }`).sense('d', { gas: 1000 }).run(2.5);
    expect(third.text.trim().split('\n').at(-1)).toBe('5 5940');
    for (const t of [first, second, third]) expect(t.notes).toEqual([]);
  });
});

describe('programs the way other people write them', () => {
  it('SGP30, SGP40 and CCS811 take the wires as &Wire and start again on request', () => {
    const t = on('adafruit/sgp30-breakout', `
#include <Wire.h>
#include "Adafruit_SGP30.h"
Adafruit_SGP30 sgp;
void setup() {
  Serial.begin(9600);
  Serial.println(sgp.begin(&Wire));
  delay(15000);
  Serial.println(sgp.IAQmeasure()); Serial.println(sgp.eCO2);
  Serial.println(sgp.softReset());
  Serial.println(sgp.IAQmeasure()); Serial.println(sgp.eCO2);
}
void loop() {}`).sense('d', { gas: 60 }).run(16);
    expect(t.text.trim().split('\n')).toEqual(['1', '1', '836', '1', '1', '400']);
    // After its start it waits for the first command again.
    expect(t.notes).toEqual([expect.stringContaining('has not been told to start measuring')]);

    const forty = on('adafruit/sgp40-breakout', `
#include "Adafruit_SGP40.h"
Adafruit_SGP40 sgp;
void setup() {
  Serial.begin(9600);
  Serial.println(sgp.begin(&Wire));
  Serial.println(sgp.softReset());
  Serial.println(sgp.selfTest());
  // The kind of chip, as the library asks for it.
  Wire.beginTransmission(0x59); Wire.write(0x20); Wire.write(0x2F); Serial.println(Wire.endTransmission());
  delay(10);
  Wire.requestFrom(0x59, 3);
  Serial.println(Wire.read(), HEX);
}
void loop() {}`).run(1);
    expect(forty.text.trim().split('\n')).toEqual(['1', '1', '1', '0', '32']);
    expect(forty.notes).toEqual([]);

    const eleven = on('adafruit/ccs811-breakout', '#include "Adafruit_CCS811.h"\nAdafruit_CCS811 ccs;\nvoid setup() { Serial.begin(9600); Serial.println(ccs.begin(0x5A, &Wire)); }\nvoid loop() {}').run(1);
    expect(eleven.text).toBe('1');
  });

  it('the SCD40 answers at once to a program that uses only Wire', () => {
    const t = on('adafruit/scd40-breakout', `
#include <Wire.h>
const int16_t SCD_ADDRESS = 0x62;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  delay(1000);
  Wire.beginTransmission(SCD_ADDRESS); Wire.write(0x21); Wire.write(0xb1); Wire.endTransmission();
  delay(10000);
}
void loop() {
  uint8_t data[12], counter = 0;
  Wire.beginTransmission(SCD_ADDRESS); Wire.write(0xec); Wire.write(0x05); Wire.endTransmission();
  Wire.requestFrom(SCD_ADDRESS, 12);
  while (Wire.available()) data[counter++] = Wire.read();
  float co2 = (float)((uint16_t)data[0] << 8 | data[1]);
  float temperature = -45 + 175 * (float)((uint16_t)data[3] << 8 | data[4]) / 65536;
  float humidity = 100 * (float)((uint16_t)data[6] << 8 | data[7]) / 65536;
  Serial.print(co2); Serial.print(" "); Serial.print(temperature); Serial.print(" "); Serial.println(humidity);
  delay(5000);
}`).sense('d', { co2: 800, celsius: 21, humidity: 45 }).run(17);
    expect(t.text).toBe('800.00 21.00 45.00\n800.00 21.00 45.00');
    expect(t.notes).toEqual([]);
  });

  it('the SHT31 gives its first value after one measurement and knows only the codes of its table', () => {
    const t = on('adafruit/sht31-d-breakout', `
#include <Wire.h>
int order(byte high, byte low) { Wire.beginTransmission(0x44); Wire.write(high); Wire.write(low); return Wire.endTransmission(); }
void setup() {
  Serial.begin(9600);
  Wire.begin();
  Serial.println(order(0x21, 0x32));  // belongs to 0x20
  Serial.println(order(0x21, 0x30));  // once in a second
  delay(20);
  order(0xE0, 0x00);
  Serial.println(Wire.requestFrom(0x44, 6));
  order(0xE0, 0x00);
  Serial.println(Wire.requestFrom(0x44, 6));
}
void loop() {}`).run(0.5);
    expect(t.text).toBe('3\n0\n6\n0');
  });

  it('the heater of the SHT40 makes it warm and dry for a few seconds', () => {
    const t = on('adafruit/sht40-breakout', `
#include "Adafruit_SHT4x.h"
Adafruit_SHT4x sht4;
void show() {
  sensors_event_t humidity, temp;
  sht4.getEvent(&humidity, &temp);
  Serial.print(temp.temperature, 1); Serial.print(" "); Serial.println(humidity.relative_humidity, 1);
}
void setup() {
  Serial.begin(9600);
  sht4.begin();
  sht4.setHeater(SHT4X_HIGH_HEATER_1S);
  show();
  sht4.setHeater(SHT4X_NO_HEATER);
  delay(2000);
  show();
  delay(20000);
  show();
}
void loop() {}`).sense('d', { celsius: 20, humidity: 60 }).run(25);
    const [hot, after, cool] = t.text.trim().split('\n').map((row) => row.split(' ').map(Number) as [number, number]);
    expect(hot![0]).toBe(70);
    expect(hot![1]).toBeLessThan(6);
    // Two thirds of the warmth are gone after two seconds.
    expect(after![0]).toBeCloseTo(38.3, 0);
    expect(cool).toEqual([20, 60]);
  });

  it('the PMS5003 works with Adafruit_PM25AQI, but not over two wires', () => {
    const t = new Trial({ u: 'arduino/mega-2560-rev3', d: 'plantower/pms5003' }, ['u:5V1 d:VCC', 'u:GND1 d:GND', 'u:D19 d:TX'], `
#include "Adafruit_PM25AQI.h"
Adafruit_PM25AQI aqi = Adafruit_PM25AQI();
void setup() {
  Serial.begin(115200);
  delay(30000);
  Serial1.begin(9600);
  if (!aqi.begin_UART(&Serial1)) { Serial.println("Could not find PM 2.5 sensor!"); while (1) delay(10); }
}
void loop() {
  PM25_AQI_Data data;
  if (!aqi.read(&data)) { delay(500); return; }
  Serial.print(data.pm10_env); Serial.print(" "); Serial.print(data.pm25_env); Serial.print(" "); Serial.println(data.pm100_env);
  Serial.println(data.particles_03um > data.particles_10um && data.particles_10um > data.particles_25um);
  Serial.println(data.aqi_pm25_us);
  while (1) delay(10);
}`).sense('d', { dust: 48 }).run(34);
    expect(t.text.trim().split('\n')).toEqual(['33 48 58', '1', '132']);

    const two = new Trial({ u: UNO, d: 'plantower/pms5003' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D2 d:TX'], `
#include "Adafruit_PM25AQI.h"
Adafruit_PM25AQI aqi;
void setup() { Serial.begin(9600); if (!aqi.begin_I2C()) Serial.println("Could not find PM 2.5 sensor!"); }
void loop() {}`).run(1);
    expect(two.text).toBe('Could not find PM 2.5 sensor!');
    expect(two.notes).toEqual([expect.stringContaining('write begin_UART(&line)')]);
  });

  it('the MH-Z19C answers the other functions of its library, and a wrong wiring is named', () => {
    const sketch = `
#include "MHZ19.h"
#include <SoftwareSerial.h>
MHZ19 myMHZ19;
SoftwareSerial mySerial(2, 3);
void setup() {
  Serial.begin(9600);
  mySerial.begin(9600);
  myMHZ19.begin(mySerial);
  myMHZ19.printCommunication(false);
  Serial.println(myMHZ19.getCO2());
  myMHZ19.printCommunication(true, false);
  Serial.println(myMHZ19.getBackgroundCO2());
  myMHZ19.setFilter(true, true);
  myMHZ19.getCO2();
  Serial.println(myMHZ19.errorCode == RESULT_FILTER);
  myMHZ19.setFilter(false);
}
void loop() { delay(62000); Serial.println(myMHZ19.getCO2()); myMHZ19.recoveryReset(); delay(1000); Serial.println(myMHZ19.getCO2()); }`;
    const power = ['u:5V d:Vin', 'u:GND1 d:GND'];
    const t = new Trial({ u: UNO, d: 'winsen/mh-z19c' }, [...power, 'u:D2 d:Tx', 'u:D3 d:Rx'], sketch).sense('d', { co2: 900 }).run(66);
    const rows = t.text.trim().split('\n');
    expect(rows[0]).toContain('0xFF 0x01 0x85 0x00 0x00 0x00 0x00 0x00 0x7A');
    expect(rows.slice(2)).toEqual(['410', '400', '1', '900', '410']);
    // Nobody hears the other one, so it is not the moment to speak about warming up.
    const crossed = new Trial({ u: UNO, d: 'winsen/mh-z19c' }, [...power, 'u:D3 d:Tx', 'u:D2 d:Rx'], sketch).run(4);
    expect(crossed.notes).toEqual([expect.stringContaining('connected the wrong way round')]);
  });
});
