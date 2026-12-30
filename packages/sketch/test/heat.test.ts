import { describe, expect, it } from 'vitest';
import { pec } from '../src/devices/heat-infrared.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const lines = (t: Trial) => t.text.split('\n');

const K = 'generic/max6675-module';
const K_WIRES = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D6 d:SCK', 'u:D5 d:CS', 'u:D4 d:SO'];
/** The example that comes with the library, with the pins of most tutorials. */
const kSketch = (pause = 1000) => `
#include "max6675.h"
int thermoDO = 4;
int thermoCS = 5;
int thermoCLK = 6;
MAX6675 thermocouple(thermoCLK, thermoCS, thermoDO);
void setup() {
  Serial.begin(9600);
  Serial.println("MAX6675 test");
  // wait for MAX chip to stabilize
  delay(500);
}
void loop() {
  Serial.print("C = ");
  Serial.println(thermocouple.readCelsius());
  Serial.print("F = ");
  Serial.println(thermocouple.readFahrenheit());
  delay(${pause});
}`;

describe('MAX6675', () => {
  it('gives quarters of a degree with the example of the library', () => {
    const t = new Trial({ u: UNO, d: K }, K_WIRES, kSketch()).sense('d', { tip: 231.6 }).run(1);
    // The second reading comes too early and gives the same value again.
    expect(t.text).toBe('MAX6675 test\nC = 231.50\nF = 448.70');
    t.sense('d', { tip: 60 }).run(1);
    expect(lines(t).slice(3)).toEqual(['C = 60.00', 'F = 140.00']);
    expect(t.notes).toEqual([]);
  });

  it('cannot see below zero, and tells when the probe is missing', () => {
    expect(new Trial({ u: UNO, d: K }, K_WIRES, kSketch()).sense('d', { tip: -15 }).run(1).text).toContain('C = 0.00');
    expect(new Trial({ u: UNO, d: [K, { probe: 'none' }] }, K_WIRES, kSketch()).run(1).text).toContain('C = nan');
  });

  it('keeps the old value when a program reads all the time, and says why', () => {
    const t = new Trial({ u: UNO, d: K }, K_WIRES, kSketch(100)).sense('d', { tip: 100 }).run(1);
    t.sense('d', { tip: 300 }).run(2);
    expect(t.text).not.toContain('300');
    expect(t.notes.join()).toContain('0.22 seconds');
  });

  it('works by hand with shiftIn, and with the SPI pins of an ESP32', () => {
    const hand = `
const int SO_PIN = 4, CS_PIN = 5, SCK_PIN = 6;
void setup() {
  Serial.begin(9600);
  pinMode(CS_PIN, OUTPUT); pinMode(SO_PIN, INPUT); pinMode(SCK_PIN, OUTPUT);
  digitalWrite(CS_PIN, HIGH);
}
void loop() {
  delay(300);
  digitalWrite(CS_PIN, LOW);
  delay(1);
  unsigned int value = shiftIn(SO_PIN, SCK_PIN, MSBFIRST);
  value <<= 8;
  value |= shiftIn(SO_PIN, SCK_PIN, MSBFIRST);
  digitalWrite(CS_PIN, HIGH);
  if (value & 0x4) { Serial.println("open"); return; }
  Serial.println((value >> 3) * 0.25);
}`;
    expect(new Trial({ u: UNO, d: K }, K_WIRES, hand).sense('d', { tip: 512.75 }).run(0.4).text).toBe('512.75');
    expect(new Trial({ u: UNO, d: [K, { probe: 'none' }] }, K_WIRES, hand).run(0.4).text).toBe('open');
    const spi = `
#include <SPI.h>
void setup() { Serial.begin(115200); SPI.begin(); pinMode(5, OUTPUT); digitalWrite(5, HIGH); }
void loop() {
  delay(300);
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  digitalWrite(5, LOW);
  uint16_t v = SPI.transfer16(0);
  digitalWrite(5, HIGH);
  SPI.endTransaction();
  Serial.printf("%.2f\\n", (v >> 3) * 0.25);
}`;
    const t = new Trial({ u: ESP, d: K }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:SCK', 'u:GPIO5 d:CS', 'u:GPIO19 d:SO'], spi).sense('d', { tip: 84.5 }).run(0.4);
    expect(t.text).toBe('84.50');
  });
});

const M55 = 'adafruit/max31855-breakout';
const M55_WIRES = ['u:5V d:Vin', 'u:GND1 d:GND', 'u:D3 d:DO', 'u:D4 d:CS', 'u:D5 d:CLK'];
const m55Sketch = `
#include <SPI.h>
#include "Adafruit_MAX31855.h"
#define MAXDO   3
#define MAXCS   4
#define MAXCLK  5
Adafruit_MAX31855 thermocouple(MAXCLK, MAXCS, MAXDO);
void setup() {
  Serial.begin(9600);
  while (!Serial) delay(1);
  delay(500);
  Serial.print("Initializing sensor...");
  if (!thermocouple.begin()) { Serial.println("ERROR."); while (1) delay(10); }
  Serial.println("DONE.");
}
void loop() {
  Serial.print("Internal Temp = ");
  Serial.println(thermocouple.readInternal());
  double c = thermocouple.readCelsius();
  if (isnan(c)) {
    Serial.println("Thermocouple fault(s) detected!");
    uint8_t e = thermocouple.readError();
    if (e & MAX31855_FAULT_OPEN) Serial.println("FAULT: Thermocouple is open - no connections.");
    if (e & MAX31855_FAULT_SHORT_GND) Serial.println("FAULT: Thermocouple is short-circuited to GND.");
    if (e & MAX31855_FAULT_SHORT_VCC) Serial.println("FAULT: Thermocouple is short-circuited to VCC.");
  } else {
    Serial.print("C = ");
    Serial.println(c);
  }
  delay(1000);
}`;

describe('MAX31855', () => {
  it('gives the tip and the board, also below zero', () => {
    const t = new Trial({ u: UNO, d: M55 }, M55_WIRES, m55Sketch).sense('d', { tip: -78.6, celsius: 21.37 }).run(1);
    expect(t.text).toBe('Initializing sensor...DONE.\nInternal Temp = 21.38\nC = -78.50');
    t.sense('d', { tip: 1200, celsius: -5.5 }).run(1);
    expect(lines(t).slice(3)).toEqual(['Internal Temp = -5.50', 'C = 1200.00']);
    expect(t.notes).toEqual([]);
  });

  it('names the fault when the probe is not plugged in', () => {
    const t = new Trial({ u: UNO, d: [M55, { probe: 'none' }] }, M55_WIRES, m55Sketch).run(1);
    expect(t.text).toContain('FAULT: Thermocouple is open');
    expect(t.text).not.toContain('GND');
  });

  it('works with the SPI pins of an ESP32, on the board without a regulator', () => {
    const source = `
#include <Adafruit_MAX31855.h>
Adafruit_MAX31855 thermocouple(5);
void setup() { Serial.begin(115200); thermocouple.begin(); delay(500); Serial.println(thermocouple.readCelsius()); Serial.println(thermocouple.readFahrenheit()); }
void loop() {}`;
    const t = new Trial({ u: ESP, d: 'sparkfun/max31855k-breakout' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:SCK', 'u:GPIO5 d:CS', 'u:GPIO19 d:SO'], source).sense('d', { tip: 300.25 }).run(1);
    expect(t.text).toBe('300.25\n572.45');
  });
});

const M56 = 'adafruit/max31856-breakout';
const M56_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D12 d:SDO', 'u:D11 d:SDI', 'u:D10 d:CS'];

describe('MAX31856', () => {
  const sketch = (setup: string, loop: string, make = 'maxthermo(10, 11, 12, 13)') => `
#include <Adafruit_MAX31856.h>
#define DRDY_PIN 3
Adafruit_MAX31856 ${make};
void setup() {
  Serial.begin(115200);
  if (!maxthermo.begin()) { Serial.println("Could not initialize thermocouple."); while (1) delay(10); }
  ${setup}
}
void loop() { ${loop} }`;
  const oneShot = `
  Serial.print("Cold Junction Temp: "); Serial.println(maxthermo.readCJTemperature());
  Serial.print("Thermocouple Temp: "); Serial.println(maxthermo.readThermocoupleTemperature());
  uint8_t fault = maxthermo.readFault();
  if (fault & MAX31856_FAULT_TCHIGH) Serial.println("Thermocouple High Fault");
  if (fault & MAX31856_FAULT_OPEN) Serial.println("Thermocouple Open Fault");
  delay(1000);`;
  const K_TYPE = 'maxthermo.setThermocoupleType(MAX31856_TCTYPE_K);';

  it('measures once for each reading', () => {
    const t = new Trial({ u: UNO, d: M56 }, M56_WIRES, sketch(K_TYPE, oneShot)).sense('d', { tip: 456.789, celsius: 24.5 }).run(2.3);
    // The chip measures its own temperature together with the tip.
    expect(lines(t).slice(-2)).toEqual(['Cold Junction Temp: 24.50', 'Thermocouple Temp: 456.79']);
    expect(t.notes).toEqual([]);
  });

  it('tells an open probe, a limit that was passed, and the wrong type', () => {
    const open = new Trial({ u: UNO, d: [M56, { probe: 'none' }] }, M56_WIRES, sketch(K_TYPE, oneShot)).run(1);
    expect(open.text).toContain('Thermocouple Open Fault');
    const hot = new Trial({ u: UNO, d: M56 }, M56_WIRES, sketch(`${K_TYPE} maxthermo.setTempFaultThreshholds(-10, 200);`, oneShot)).sense('d', { tip: 250 }).run(1);
    expect(hot.text).toContain('Thermocouple High Fault');
    const wrong = new Trial({ u: UNO, d: [M56, { probe: 'J' }] }, M56_WIRES, sketch(K_TYPE, oneShot)).sense('d', { tip: 100 }).run(1);
    expect(wrong.text).not.toContain('Thermocouple Temp: 100');
    expect(wrong.notes.join()).toMatch(/type J/);
  });

  it('tells over DRDY when a value is ready', () => {
    const source = sketch(`pinMode(DRDY_PIN, INPUT); ${K_TYPE} maxthermo.setConversionMode(MAX31856_CONTINUOUS);`, 'int count = 0; while (digitalRead(DRDY_PIN)) { if (count++ > 200) { count = 0; Serial.print("."); } } Serial.println(maxthermo.readThermocoupleTemperature());', 'maxthermo(10)');
    const t = new Trial({ u: UNO, d: M56 }, [...M56_WIRES, 'u:D3 d:DRDY'], source).sense('d', { tip: 77.5 }).run(1);
    expect(t.text).toContain('77.50');
    expect(lines(t).length).toBeGreaterThan(7);
    expect(lines(t).length).toBeLessThan(13);
  });

  it('says that begin is missing', () => {
    const t = new Trial({ u: UNO, d: M56 }, M56_WIRES, '#include <Adafruit_MAX31856.h>\nAdafruit_MAX31856 tc(10);\nvoid setup() { Serial.begin(9600); Serial.println(tc.readThermocoupleTemperature()); }\nvoid loop() {}').run(1);
    expect(t.notes.join()).toContain('begin()');
  });
});

const M65 = 'adafruit/max31865-breakout';
const M65_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:CLK', 'u:D12 d:SDO', 'u:D11 d:SDI', 'u:D10 d:CS'];
const m65Sketch = `
#include <Adafruit_MAX31865.h>
Adafruit_MAX31865 thermo = Adafruit_MAX31865(10, 11, 12, 13);
#define RREF      430.0
#define RNOMINAL  100.0
void setup() {
  Serial.begin(115200);
  Serial.println("Adafruit MAX31865 PT100 Sensor Test!");
  thermo.begin(MAX31865_3WIRE);
}
void loop() {
  uint16_t rtd = thermo.readRTD();
  Serial.print("RTD value: "); Serial.println(rtd);
  float ratio = rtd;
  ratio /= 32768;
  Serial.print("Ratio = "); Serial.println(ratio, 8);
  Serial.print("Resistance = "); Serial.println(RREF * ratio, 8);
  Serial.print("Temperature = "); Serial.println(thermo.temperature(RNOMINAL, RREF));
  uint8_t fault = thermo.readFault();
  if (fault) {
    Serial.print("Fault 0x"); Serial.println(fault, HEX);
    if (fault & MAX31865_FAULT_HIGHTHRESH) Serial.println("RTD High Threshold");
    thermo.clearFault();
  }
  delay(1000);
}`;

describe('MAX31865', () => {
  it('gives the resistance of a PT100 and its temperature', () => {
    const t = new Trial({ u: UNO, d: M65 }, M65_WIRES, m65Sketch).sense('d', { tip: 0 }).run(1);
    expect(t.text).toMatch(/RTD value: 7620\n/);
    expect(t.text).toMatch(/Resistance = 99\.99/);
    expect(t.text).toMatch(/Temperature = -0\.0[0-3]/);
    t.sense('d', { tip: 100 }).run(1.2);
    // 138.51 ohms less the last bit, as in the table for a PT100.
    expect(t.text).toMatch(/Resistance = 138\.49/);
    expect(t.text).toMatch(/Temperature = (100\.0|99\.9)/);
    expect(t.notes).toEqual([]);
  });

  it('is right below zero, and tells when the probe is missing', () => {
    const t = new Trial({ u: UNO, d: M65 }, M65_WIRES, m65Sketch).sense('d', { tip: -80 }).run(1);
    expect(t.text).toMatch(/Resistance = 68\.3/);
    expect(t.text).toMatch(/Temperature = -(80\.0|79\.9)/);
    expect(new Trial({ u: UNO, d: [M65, { probe: 'none' }] }, M65_WIRES, m65Sketch).run(1).text).toContain('RTD High Threshold');
  });

  it('answers a program that uses the registers of the data sheet', () => {
    const source = `
#include <SPI.h>
uint8_t get(uint8_t at) { digitalWrite(10, LOW); SPI.transfer(at); uint8_t v = SPI.transfer(0xFF); digitalWrite(10, HIGH); return v; }
void put(uint8_t at, uint8_t v) { digitalWrite(10, LOW); SPI.transfer(at | 0x80); SPI.transfer(v); digitalWrite(10, HIGH); }
void setup() {
  Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); pinMode(3, INPUT);
  SPI.begin(); SPI.beginTransaction(SPISettings(500000, MSBFIRST, SPI_MODE1));
  put(0x00, 0xC1);
  delay(80);
  Serial.println(digitalRead(3));
  uint16_t rtd = (uint16_t)get(0x01) << 8; rtd |= get(0x02);
  Serial.println(digitalRead(3));
  // The straight line of the data sheet: code / 32 - 256.
  Serial.println((rtd >> 1) / 32.0 - 256.0);
}
void loop() {}`;
    const t = new Trial({ u: UNO, d: M65 }, [...M65_WIRES, 'u:D3 d:RDY'], source).sense('d', { tip: 20 }).run(0.5);
    const [ready, read, value] = lines(t).map(Number);
    expect([ready, read]).toEqual([0, 1]);
    // With 430 instead of the 400 ohms of the data sheet the line is a little lower.
    expect(value!).toBeCloseTo((107.794 / 430) * 1024 - 256, 1);
  });
});

const I2C = ['u:A4 d:SDA', 'u:A5 d:SCL'];
const GY = 'generic/gy-906';
const GY_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', ...I2C];
const gySketch = `
#include <Wire.h>
#include <Adafruit_MLX90614.h>
Adafruit_MLX90614 mlx = Adafruit_MLX90614();
void setup() {
  Serial.begin(9600);
  while (!Serial);
  if (!mlx.begin()) {
    Serial.println("Error connecting to MLX sensor. Check wiring.");
    while (1);
  };
  Serial.print("Emissivity = "); Serial.println(mlx.readEmissivity());
  Serial.println("================================================");
  delay(500);
}
void loop() {
  Serial.print("Ambient = "); Serial.print(mlx.readAmbientTempC());
  Serial.print("*C\\tObject = "); Serial.print(mlx.readObjectTempC()); Serial.println("*C");
  Serial.print("Ambient = "); Serial.print(mlx.readAmbientTempF());
  Serial.print("*F\\tObject = "); Serial.print(mlx.readObjectTempF()); Serial.println("*F");
  Serial.println();
  delay(500);
}`;

describe('MLX90614', () => {
  it('gives the surface and the room with the example of the library', () => {
    const t = new Trial({ u: UNO, d: GY }, GY_WIRES, gySketch).sense('d', { target: 36.6, celsius: 22 }).run(0.8);
    expect(lines(t)[0]).toBe('Emissivity = 1.00');
    expect(lines(t)[2]).toBe('Ambient = 21.99*C\tObject = 36.61*C');
    expect(lines(t)[3]).toMatch(/^Ambient = 71\.5\d\*F\tObject = 97\.[89]\d\*F$/);
    t.sense('d', { target: -20 }).run(0.5);
    expect(t.text).toMatch(/Object = -(20\.01|19\.99)\*C/);
    expect(t.notes).toEqual([]);
  });

  it('gives a word with the right check byte to a program without a library', () => {
    const source = `
#include <Wire.h>
uint8_t crc8(uint8_t *p, int n) { uint8_t c = 0; while (n--) { c ^= *p++; for (int i = 0; i < 8; i++) c = (c & 0x80) ? (c << 1) ^ 7 : c << 1; } return c; }
void setup() {
  Serial.begin(9600); Wire.begin(); delay(300);
  Wire.beginTransmission(0x5A); Wire.write(0x07); Wire.endTransmission(false);
  Wire.requestFrom(0x5A, 3);
  uint8_t m[6] = { 0xB4, 0x07, 0xB5, 0, 0, 0 };
  for (int i = 3; i < 6; i++) m[i] = Wire.read();
  Serial.println(((m[4] << 8) | m[3]) * 0.02 - 273.15);
  Serial.println(crc8(m, 5) == m[5] ? "ok" : "bad");
}
void loop() {}`;
    const t = new Trial({ u: UNO, d: GY }, GY_WIRES, source).sense('d', { target: 28.35 }).run(0.6);
    expect(t.text).toBe('28.35\nok');
  });

  it('keeps an emissivity and shows a hotter thing with it', () => {
    const t = new Trial({ u: UNO, d: GY }, GY_WIRES, `
#include <Adafruit_MLX90614.h>
Adafruit_MLX90614 mlx;
void setup() { Serial.begin(9600); mlx.begin(); mlx.writeEmissivity(0.5); Serial.println(mlx.readEmissivity()); delay(400); Serial.println(mlx.readObjectTempC()); }
void loop() {}`).sense('d', { target: 60, celsius: 20 }).run(1);
    const [share, object] = lines(t).map(Number);
    expect(share).toBe(0.5);
    expect(object!).toBeGreaterThan(85);
    expect(object!).toBeLessThan(95);
  });

  it('says that begin is missing and when a program reads too early', () => {
    const head = '#include <Adafruit_MLX90614.h>\nAdafruit_MLX90614 mlx;\n';
    const t = new Trial({ u: UNO, d: GY }, GY_WIRES, `${head}void setup() { Serial.begin(9600); Serial.println(mlx.readObjectTempC()); }\nvoid loop() {}`).run(1);
    expect(t.notes.join()).toContain('begin() is missing');
    const early = new Trial({ u: UNO, d: GY }, GY_WIRES, `${head}void setup() { Serial.begin(9600); mlx.begin(); Serial.println(mlx.readObjectTempC()); }\nvoid loop() {}`).run(1);
    expect(early.text).toBe('nan');
    expect(early.notes.join()).toContain('delay(300)');
  });

  it('works with the library of SparkFun on an ESP32', () => {
    const t = new Trial({ u: ESP, d: GY }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `
#include <Wire.h>
#include <SparkFunMLX90614.h>
IRTherm therm;
void setup() {
  Serial.begin(115200); Wire.begin();
  if (therm.begin() == false) { Serial.println("Qwiic IR thermometer did not acknowledge! Freezing!"); while (1); }
  therm.setUnit(TEMP_C);
}
void loop() {
  delay(500);
  if (therm.read()) { Serial.print("Object: " + String(therm.object(), 2)); Serial.print("C\\tAmbient: " + String(therm.ambient(), 2)); Serial.println("C"); }
}`).sense('d', { target: 180, celsius: 25 }).run(0.7);
    expect(t.text).toMatch(/^Object: (180\.0\d|179\.99)C\tAmbient: (25\.0\d|24\.99)C$/);
  });
});

const CAM = 'adafruit/amg8833-breakout';
const CAM_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', ...I2C];

describe('AMG8833', () => {
  const camera = (setup: string, loop: string) => `
#include <Wire.h>
#include <Adafruit_AMG88xx.h>
Adafruit_AMG88xx amg;
float pixels[AMG88xx_PIXEL_ARRAY_SIZE];
void setup() {
  Serial.begin(9600);
  bool status = amg.begin();
  if (!status) { Serial.println("Could not find a valid AMG88xx sensor, check wiring!"); while (1); }
  ${setup}
  delay(100);
}
void loop() { ${loop} }`;
  const show = `
  amg.readPixels(pixels);
  Serial.print("[");
  for (int i = 1; i <= AMG88xx_PIXEL_ARRAY_SIZE; i++) { Serial.print(pixels[i - 1]); Serial.print(", "); if (i % 8 == 0) Serial.println(); }
  Serial.println("]");
  delay(1000);`;

  it('shows a warm spot in the middle of the room', () => {
    const t = new Trial({ u: UNO, d: CAM }, CAM_WIRES, camera('', show)).sense('d', { target: 37, celsius: 22.25 }).run(1);
    const rows = lines(t).slice(0, 8).map((row) => row.replace('[', '').split(', ').slice(0, 8).map(Number));
    expect(rows[0]).toEqual(new Array(8).fill(22.25));
    expect(rows[3]!.slice(3, 5)).toEqual([37, 37]);
    expect(rows[4]!.slice(3, 5)).toEqual([37, 37]);
    expect(rows[3]![2]!).toBeGreaterThan(rows[3]![1]!);
    // Every value is a whole number of quarters, and the picture is the same on both sides.
    for (const row of rows) expect(row.map((n) => n * 4).every(Number.isInteger) && row.every((n, i) => n === row[7 - i])).toBe(true);
    expect(t.notes).toEqual([]);
  });

  it('gives its own temperature, also below zero, and calls over INT', () => {
    const source = camera('pinMode(2, INPUT); amg.setInterruptLevels(30.0, 5.0); amg.setInterruptMode(AMG88xx_ABSOLUTE_VALUE); amg.enableInterrupt();', `
  uint8_t rows[8];
  Serial.print(amg.readThermistor()); Serial.print(" ");
  Serial.print(digitalRead(2)); Serial.print(" ");
  amg.getInterrupt(rows);
  Serial.println(rows[3], BIN);
  delay(1000);`);
    const t = new Trial({ u: UNO, d: CAM }, [...CAM_WIRES, 'u:D2 d:INT'], source).sense('d', { target: 25, celsius: 21.3 }).run(1);
    expect(t.text).toBe('21.31 1 0');
    t.sense('d', { target: 50 }).run(1);
    expect(lines(t)[1]).toBe('21.31 0 111100');
    t.sense('d', { target: 20, celsius: -3.5 }).run(1);
    expect(lines(t)[2]).toMatch(/^-3\.50 0 /);
  });
});

/** Reads one word of a chip with nothing but Wire. */
const WORD = `
#include <Wire.h>
unsigned int word16(int chip, int place) {
  Wire.beginTransmission(chip);
  Wire.write(place);
  Wire.endTransmission(false);
  Wire.requestFrom(chip, 2);
  unsigned int high = Wire.read();
  return high << 8 | Wire.read();
}
void put16(int chip, int place, unsigned int value) {
  Wire.beginTransmission(chip);
  Wire.write(place); Wire.write(value >> 8); Wire.write(value & 255);
  Wire.endTransmission();
}
`;
const wired = (power: string, plus: string) => [`u:${power} d:${plus}`, 'u:GND1 d:GND', ...I2C];

describe('LM75', () => {
  const LM = 'generic/cjmcu-75';
  const LM_WIRES = [...wired('5V', 'VCC'), 'u:D2 d:OS'];

  it('answers plain Wire with eighths of a degree', () => {
    const t = new Trial({ u: UNO, d: LM }, LM_WIRES, `${WORD}
void setup() { Serial.begin(9600); Wire.begin(); delay(200); }
void loop() {
  int raw = word16(0x48, 0);
  Serial.println(raw / 256.0, 3);
  delay(500);
}`).sense('d', { celsius: 24.4 }).run(0.4);
    expect(t.text).toBe('24.375');
    t.sense('d', { celsius: -10.07 }).run(0.5);
    expect(lines(t)[1]).toBe('-10.125');
  });

  it('works with the example of Temperature_LM75_Derived, at the address on the pads', () => {
    const sketch = (kind: string, address = '') => `
#include <Temperature_LM75_Derived.h>
${kind} temperature${address};
void setup() {
  while(!Serial) {}
  Serial.begin(9600);
  Wire.begin();
  delay(200);
}
void loop() {
  Serial.print("Temperature = ");
  Serial.print(temperature.readTemperatureC());
  Serial.println(" C");
  delay(250);
}`;
    const run = (code: string, address = '0x48') => new Trial({ u: UNO, d: [LM, { address }] }, LM_WIRES, code).sense('d', { celsius: 23.9 }).run(0.3);
    expect(run(sketch('Generic_LM75')).text).toBe('Temperature = 23.50 C');
    expect(run(sketch('NXP_LM75A')).text).toBe('Temperature = 23.88 C');
    expect(run(sketch('Generic_LM75_11Bit', '(0x4A)'), '0x4a').text).toBe('Temperature = 23.88 C');
    const wrong = run(sketch('Generic_LM75'), '0x4f');
    expect(wrong.notes.join()).toContain('0x4F');
    const late = run(sketch('Generic_LM75').replace('Wire.begin();', ''));
    expect(late.notes.join()).toContain('begin()');
  });

  it('pulls OS low above the limit and lets go below the lower one', () => {
    const t = new Trial({ u: UNO, d: LM }, LM_WIRES, `
#include <Wire.h>
#include <Temperature_LM75_Derived.h>
NXP_LM75A sensor;
void setup() {
  Serial.begin(9600); Wire.begin();
  pinMode(2, INPUT);
  sensor.setTemperatureHighC(30);
  sensor.setTemperatureLowC(28);
}
void loop() { delay(300); Serial.println(digitalRead(2)); }`).sense('d', { celsius: 25 }).run(0.35);
    t.sense('d', { celsius: 31 }).run(0.3);
    t.sense('d', { celsius: 29 }).run(0.3);
    t.sense('d', { celsius: 27 }).run(0.3);
    expect(lines(t)).toEqual(['1', '0', '0', '1']);
  });
});

describe('TMP102', () => {
  const QWIIC = 'sparkfun/tmp102-qwiic';
  const BARE = 'sparkfun/tmp102-breakout';
  it('takes the wires that the program hands over', () => {
    const t = new Trial({ u: ESP, d: BARE }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL'], `
#include <Wire.h>
#include <SparkFunTMP102.h>
TMP102 sensor0;
void setup() { Serial.begin(115200); Wire.begin(); Serial.print(sensor0.begin(0x48, Wire)); Serial.print(' '); delay(50); Serial.print(sensor0.readTempC(), 1); }
void loop() {}`).sense('d', { celsius: 24.5 }).run(0.5);
    expect(t.text).toBe('1 24.5');
  });
  const EXAMPLE = `
#include <Wire.h>
#include <SparkFunTMP102.h>
const int ALERT_PIN = A3;
TMP102 sensor0;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  pinMode(ALERT_PIN, INPUT);
  if (!sensor0.begin()) {
    Serial.println("Cannot connect to TMP102.");
    while (1);
  }
  Serial.println("Connected to TMP102!");
  delay(100);
  sensor0.setFault(0);
  sensor0.setAlertPolarity(1);
  sensor0.setAlertMode(0);
  sensor0.setConversionRate(2);
  sensor0.setExtendedMode(0);
  sensor0.setHighTempF(82.0);
  sensor0.setLowTempF(81.0);
}
void loop() {
  float temperature;
  boolean alertPinState, alertRegisterState;
  sensor0.wakeup();
  temperature = sensor0.readTempF();
  alertPinState = digitalRead(ALERT_PIN);
  alertRegisterState = sensor0.alert();
  sensor0.sleep();
  Serial.print("Temperature: ");
  Serial.print(temperature);
  Serial.print("\\tAlert Pin: ");
  Serial.print(alertPinState);
  Serial.print("\\tAlert Register: ");
  Serial.println(alertRegisterState);
  delay(1000);
}`;

  it('works with the example of SparkFun', () => {
    const t = new Trial({ u: UNO, d: QWIIC }, [...wired('3V3', '3V3'), 'u:A3 d:ALERT'], EXAMPLE).sense('d', { celsius: 25 }).run(3);
    expect(lines(t)[0]).toBe('Connected to TMP102!');
    expect(lines(t).at(-1)).toBe('Temperature: 77.00\tAlert Pin: 0\tAlert Register: 0');
    t.sense('d', { celsius: 30 }).run(4);
    expect(lines(t).at(-1)).toBe('Temperature: 86.00\tAlert Pin: 1\tAlert Register: 1');
    expect(t.notes).toEqual([]);
  });

  it('takes its address from the wire at ADD0', () => {
    const scan = `
#include <Wire.h>
void setup() {
  Serial.begin(9600); Wire.begin();
  for (int a = 8; a < 120; a++) { Wire.beginTransmission(a); if (Wire.endTransmission() == 0) Serial.println(a, HEX); }
}
void loop() {}`;
    const at = (...more: string[]) => new Trial({ u: UNO, d: BARE }, [...wired('3V3', 'VCC'), ...more], scan).run(0.3).text;
    expect(at()).toBe('48');
    expect(at('d:ADD0 d:GND')).toBe('48');
    expect(at('d:ADD0 d:VCC')).toBe('49');
    expect(at('d:ADD0 d:SDA')).toBe('4A');
    expect(at('d:ADD0 d:SCL')).toBe('4B');
  });

  it('answers plain Wire with sixteenths, and measures once on request', () => {
    const t = new Trial({ u: UNO, d: BARE }, wired('3V3', 'VCC'), `${WORD}
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.println(word16(0x48, 1), HEX);
  delay(300);
  Serial.println((int)word16(0x48, 0) / 16 * 0.0625, 4);
  put16(0x48, 1, 0x61A0);
}
void loop() {
  delay(500);
  Serial.println((int)word16(0x48, 0) / 16 * 0.0625, 4);
  put16(0x48, 1, 0xE1A0);
  delay(50);
  Serial.println((int)word16(0x48, 0) / 16 * 0.0625, 4);
}`).sense('d', { celsius: 21.33 }).run(0.4);
    expect(lines(t)).toEqual(['60A0', '21.3125']);
    t.sense('d', { celsius: 40 }).run(0.5);
    expect(lines(t).slice(2)).toEqual(['21.3125', '40.0000']);
  });
});

describe('TMP117', () => {
  const ADA = 'adafruit/tmp117-breakout';
  const SF = 'sparkfun/tmp117-qwiic';

  it('works with the example of Adafruit', () => {
    const t = new Trial({ u: UNO, d: ADA }, wired('5V', 'VIN'), `
#include <Wire.h>
#include <Adafruit_TMP117.h>
#include <Adafruit_Sensor.h>
Adafruit_TMP117  tmp117;
void setup(void) {
  Serial.begin(115200);
  while (!Serial) delay(10);
  Serial.println("Adafruit TMP117 test!");
  if (!tmp117.begin()) {
    Serial.println("Failed to find TMP117 chip");
    while (1) { delay(10); }
  }
  Serial.println("TMP117 Found!");
}
void loop() {
  sensors_event_t temp;
  tmp117.getEvent(&temp);
  Serial.print("Temperature  "); Serial.print(temp.temperature, 4); Serial.println(" degrees C");
  Serial.println("");
  delay(1000);
}`).sense('d', { celsius: 22.5123 }).run(4);
    expect(lines(t).slice(0, 2)).toEqual(['Adafruit TMP117 test!', 'TMP117 Found!']);
    expect(t.text).toContain('Temperature  22.5156 degrees C');
    expect(t.notes).toEqual([]);
  });

  it('works with the example of SparkFun, which needs Wire.begin()', () => {
    const code = `
#include <Wire.h>
#include <SparkFun_TMP117.h>
TMP117 sensor;
void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.setClock(400000);
  if (sensor.begin() == true) Serial.println("Begin");
  else { Serial.println("Device failed to setup- Freezing code."); while (1); }
}
void loop() {
  if (sensor.dataReady() == true) {
    double tempC = sensor.readTempC();
    double tempF = sensor.readTempF();
    Serial.println();
    Serial.print("Temperature in Celsius: ");
    Serial.println(tempC);
    Serial.print("Temperature in Fahrenheit: ");
    Serial.println(tempF);
    delay(500);
  }
}`;
    const t = new Trial({ u: UNO, d: SF }, wired('3V3', '3V3'), code).sense('d', { celsius: 36.6 }).run(1.4);
    expect(t.text).toContain('Begin\n\nTemperature in Celsius: 36.60\nTemperature in Fahrenheit: 97.88');
    const none = new Trial({ u: UNO, d: SF }, wired('3V3', '3V3'), code.replace('  Wire.begin();\n', '')).run(0.5);
    expect(none.text).toContain('failed');
    expect(none.notes.join()).toContain('Wire.begin()');
  });

  it('pulls INT low when a value is ready or a limit is passed', () => {
    const t = new Trial({ u: UNO, d: ADA }, [...wired('5V', 'VIN'), 'u:D2 d:INT'], `
#include <Adafruit_TMP117.h>
Adafruit_TMP117 tmp117;
void setup() {
  Serial.begin(9600); pinMode(2, INPUT);
  tmp117.begin();
  tmp117.setReadDelay(TMP117_DELAY_0_MS);
  tmp117.setHighThreshold(30.0);
  tmp117.interruptsActiveLow(true);
}
void loop() {
  delay(400);
  Serial.print(digitalRead(2));
  tmp117_alerts_t alerts;
  tmp117.getAlerts(&alerts);
  Serial.println(alerts.high ? " high" : " -");
}`).sense('d', { celsius: 25 }).run(0.6);
    expect(lines(t).at(-1)).toBe('1 -');
    t.sense('d', { celsius: 35 }).run(0.9);
    expect(lines(t).at(-1)).toBe('0 high');
  });
});

describe('MCP9808', () => {
  const MCP = 'adafruit/mcp9808-breakout';
  const EXAMPLE = `
#include <Wire.h>
#include "Adafruit_MCP9808.h"
Adafruit_MCP9808 tempsensor = Adafruit_MCP9808();
void setup() {
  Serial.begin(9600);
  while (!Serial);
  Serial.println("MCP9808 demo");
  if (!tempsensor.begin(0x18)) {
    Serial.println("Couldn't find MCP9808! Check your connections and verify the address is correct.");
    while (1);
  }
  Serial.println("Found MCP9808!");
  tempsensor.setResolution(3);
}
void loop() {
  Serial.println("wake up MCP9808.... ");
  tempsensor.wake();
  Serial.print("Resolution in mode: ");
  Serial.println(tempsensor.getResolution());
  float c = tempsensor.readTempC();
  float f = tempsensor.readTempF();
  Serial.print("Temp: ");
  Serial.print(c, 4); Serial.print("*C\\t and ");
  Serial.print(f, 4); Serial.println("*F.");
  delay(2000);
  Serial.println("Shutdown MCP9808.... ");
  tempsensor.shutdown_wake(1);
  Serial.println("");
  delay(200);
}`;

  it('works with the example of Adafruit', () => {
    const t = new Trial({ u: UNO, d: MCP }, wired('5V', 'VIN'), EXAMPLE).sense('d', { celsius: 19.7 }).run(2);
    expect(lines(t)).toEqual(['MCP9808 demo', 'Found MCP9808!', 'wake up MCP9808.... ', 'Resolution in mode: 3', 'Temp: 19.6875*C\t and 67.4375*F.']);
    expect(t.notes).toEqual([]);
    const other = new Trial({ u: UNO, d: MCP }, [...wired('5V', 'VIN'), 'd:A0 d:VIN'], EXAMPLE).run(1);
    expect(other.text).toContain("Couldn't find");
    expect(other.notes.join()).toContain('0x19');
  });

  it('answers plain Wire as in the data sheet, also below zero', () => {
    const t = new Trial({ u: UNO, d: MCP }, wired('5V', 'VIN'), `${WORD}
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.println(word16(0x18, 6), HEX);
  Serial.println(word16(0x18, 7), HEX);
}
void loop() {
  delay(300);
  unsigned int raw = word16(0x18, 5);
  float t = (raw & 0x0FFF) / 16.0;
  if (raw & 0x1000) t -= 256;
  Serial.println(t, 4);
}`).sense('d', { celsius: -5.5 }).run(0.4);
    expect(lines(t)).toEqual(['54', '400', '-5.5000']);
  });

  it('pulls ALERT low above the limit, the pin needs INPUT_PULLUP', () => {
    const code = (mode: string) => `${WORD}
void setup() {
  Serial.begin(9600); Wire.begin(); pinMode(2, ${mode});
  put16(0x18, 2, 30 << 4);
  put16(0x18, 4, 80 << 4);
  put16(0x18, 1, 0x0008);
}
void loop() { delay(300); Serial.println(digitalRead(2)); }`;
    const t = new Trial({ u: UNO, d: MCP }, [...wired('5V', 'VIN'), 'u:D2 d:ALERT'], code('INPUT_PULLUP')).sense('d', { celsius: 25 }).run(0.65);
    t.sense('d', { celsius: 32 }).run(0.6);
    expect(lines(t)[0]).toBe('1');
    expect(lines(t).at(-1)).toBe('0');
  });
});

const V7700 = 'adafruit/veml7700-breakout';
const veml7700 = `
#include "Adafruit_VEML7700.h"
Adafruit_VEML7700 veml = Adafruit_VEML7700();
void setup() {
  Serial.begin(115200);
  while (!Serial) { delay(10); }
  if (!veml.begin()) { Serial.println("Sensor not found"); while (1); }
  Serial.println("Sensor found");
  switch (veml.getGain()) {
    case VEML7700_GAIN_1: Serial.println("1"); break;
    case VEML7700_GAIN_1_8: Serial.println("1/8"); break;
  }
  switch (veml.getIntegrationTime()) {
    case VEML7700_IT_100MS: Serial.println("100"); break;
    case VEML7700_IT_200MS: Serial.println("200"); break;
  }
  veml.setLowThreshold(100);
  veml.setHighThreshold(20000);
  veml.interruptEnable(true);
}
void loop() {
  Serial.print("raw ALS: "); Serial.println(veml.readALS());
  Serial.print("raw white: "); Serial.println(veml.readWhite());
  Serial.print("lux: "); Serial.println(veml.readLux());
  uint16_t irq = veml.interruptStatus();
  if (irq & VEML7700_INTERRUPT_LOW) Serial.println("** Low threshold");
  if (irq & VEML7700_INTERRUPT_HIGH) Serial.println("** High threshold");
  delay(500);
}`;
const dimmer = `
#include "Adafruit_VEML7700.h"
Adafruit_VEML7700 veml;
void setup() { Serial.begin(115200); veml.begin(); }
void loop() {
  float lux = veml.readLux(VEML_LUX_AUTO);
  Serial.print(lux, 1);
  Serial.print(" gain "); Serial.print(veml.getGainValue(), 3);
  Serial.print(" ms "); Serial.println(veml.getIntegrationTimeValue());
  delay(1000);
}`;

describe('VEML7700', () => {
  it('counts light with the settings of the library', () => {
    const t = new Trial({ u: UNO, d: V7700 }, wired('5V', 'VIN'), veml7700).sense('d', { lux: 300 }).run(0.6);
    // 300 lux are 292.6 before the correction, and one count is 0.5376 lux.
    expect(t.text).toBe('Sensor found\n1/8\n100\nraw ALS: 544\nraw white: 757\nlux: 250.68');
    t.sense('d', { lux: 20 }).run(1);
    expect(t.text).toContain('raw ALS: 37\nraw white: 52\nlux: 17.05\n** Low threshold');
    t.sense('d', { lux: 30000 }).run(1);
    expect(t.text).toContain('** High threshold');
    expect(t.notes).toEqual([]);
  });

  it('finds its own settings between moonlight and sun', () => {
    const t = new Trial({ u: UNO, d: V7700 }, wired('5V', 'VIN'), dimmer).sense('d', { lux: 1 }).run(4);
    expect(lines(t)[0]).toBe('0.9 gain 2.000 ms 400');
    const sun = new Trial({ u: UNO, d: V7700 }, wired('5V', 'VIN'), dimmer).sense('d', { lux: 40000 }).run(3);
    // The factor of the library is 14 percent too low, and the curve makes more of it in bright sun.
    expect(lines(sun)[0]).toBe('27344.7 gain 0.125 ms 25');
  });

  it('answers plain Wire with the low byte first and the factor of the data sheet', () => {
    const plain = `
#include <Wire.h>
uint16_t get(uint8_t reg) {
  Wire.beginTransmission(0x10); Wire.write(reg); Wire.endTransmission(false);
  Wire.requestFrom(0x10, 2);
  uint16_t low = Wire.read();
  return low | (Wire.read() << 8);
}
void set(uint8_t reg, uint16_t value) {
  Wire.beginTransmission(0x10); Wire.write(reg); Wire.write(value & 255); Wire.write(value >> 8); Wire.endTransmission();
}
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.println(get(7), HEX);
  Serial.println(get(0));
  Serial.println(get(4));
  set(0, 0x1800);
  delay(50);
  Serial.println(get(4));
  delay(60);
  Serial.println(get(4) * 0.2688);
}
void loop() {}`;
    const t = new Trial({ u: UNO, d: 'dfrobot/sen0228' }, ['u:5V d:VCC', 'u:GND1 d:GND', ...I2C], plain).sense('d', { lux: 50 }).run(0.5);
    expect(t.text).toBe('C481\n1\n0\n0\n49.73');
  });

  it('works with the SparkFun library, which leaves Wire.begin() to the program', () => {
    const spark = (wire: string) => `
#include <SparkFun_VEML7700_Arduino_Library.h>
SparkFunVEML7700 mySensor;
void setup() {
  Serial.begin(115200);
  ${wire}
  if (mySensor.begin() == false) { Serial.println("Unable to communicate"); while (1); }
  mySensor.setIntegrationTime(VEML7700_INTEGRATION_50ms);
  Serial.println(mySensor.integrationTimeString());
  mySensor.setSensitivityMode(VEML7700_SENSITIVITY_x2);
  Serial.println(mySensor.sensitivityModeString());
  mySensor.setPersistenceProtect(VEML7700_PERSISTENCE_4);
  Serial.println(mySensor.persistenceProtectString());
  mySensor.setHighThreshold(1000);
  Serial.println(mySensor.highThreshold());
  mySensor.enableInterrupt(true);
  delay(400);
}
void loop() {
  Serial.print(mySensor.getLux(), 4);
  Serial.print("\\t");
  Serial.print(mySensor.getAmbientLight());
  VEML7700_interrupt_status_t intStatus = mySensor.interruptStatus();
  if (intStatus & VEML7700_INT_STATUS_HIGH) Serial.print(F("\\tHigh"));
  if (intStatus & VEML7700_INT_STATUS_LOW) Serial.print(F("\\tLow"));
  Serial.println();
  delay(1000);
}`;
    const wires = ['u:3V3 d:3V3', 'u:GND1 d:GND', ...I2C];
    const t = new Trial({ u: UNO, d: 'sparkfun/veml7700-qwiic' }, wires, spark('Wire.begin();')).sense('d', { lux: 200 }).run(1);
    expect(t.text).toBe('50ms\nx2\n4\n1000\n168.4224\t2924\tHigh');
    const lost = new Trial({ u: UNO, d: 'sparkfun/veml7700-qwiic' }, wires, spark('')).run(0.5);
    expect(lost.text).toBe('Unable to communicate');
    expect(lost.notes.join()).toContain('Wire.begin()');
  });
});

const T2561 = 'adafruit/tsl2561-breakout';
const T2561_WIRES = ['u:5V d:Vin', 'u:GND1 d:GND', ...I2C];
const tsl2561 = (address: string, extra: string) => `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include <Adafruit_TSL2561_U.h>
Adafruit_TSL2561_Unified tsl = Adafruit_TSL2561_Unified(${address}, 12345);
void setup(void) {
  Serial.begin(9600);
  if (!tsl.begin()) { Serial.print("Ooops, no TSL2561 detected ... Check your wiring or I2C ADDR!"); while (1); }
  sensor_t sensor;
  tsl.getSensor(&sensor);
  Serial.print(sensor.name); Serial.print(" "); Serial.print(sensor.sensor_id); Serial.print(" ");
  Serial.print(sensor.max_value); Serial.print(" "); Serial.println(sensor.resolution);
  ${extra}
}
void loop(void) {
  sensors_event_t event;
  tsl.getEvent(&event);
  if (event.light) { Serial.print(event.light); Serial.println(" lux"); }
  else Serial.println("Sensor overload");
  uint16_t broadband = 0, infrared = 0;
  tsl.getLuminosity(&broadband, &infrared);
  Serial.print(broadband); Serial.print(" "); Serial.println(infrared);
  delay(2000);
}`;

describe('TSL2561', () => {
  it('gives the light in lux and picks its gain', () => {
    const auto = 'tsl.enableAutoRange(true);\n  tsl.setIntegrationTime(TSL2561_INTEGRATIONTIME_101MS);';
    const t = new Trial({ u: UNO, d: T2561 }, T2561_WIRES, tsl2561('TSL2561_ADDR_FLOAT', auto)).sense('d', { lux: 300 }).run(1.5);
    // 171 counts with the gain 1 are too few, so it takes the gain 16. The sum without fractions loses a little.
    expect(t.text).toBe('TSL2561 12345 17000.00 1.00\n299.00 lux\n2741 302');
    expect(t.notes).toEqual([]);
  });

  it('says that it is blinded, and finds its place on another address', () => {
    const slow = 'tsl.setGain(TSL2561_GAIN_16X);\n  tsl.setIntegrationTime(TSL2561_INTEGRATIONTIME_402MS);';
    const t = new Trial({ u: UNO, d: T2561 }, [...T2561_WIRES, 'd:Addr d:GND'], tsl2561('TSL2561_ADDR_LOW', slow)).sense('d', { lux: 5000 }).run(1.5);
    expect(t.text).toBe('TSL2561 12345 17000.00 1.00\n65536.00 lux\n65535 19942');
    const grove = new Trial({ u: UNO, d: 'seeed/grove-digital-light-sensor' }, ['u:5V d:VCC', 'u:GND1 d:GND', ...I2C], tsl2561('TSL2561_ADDR_FLOAT', '')).run(0.5);
    expect(grove.text).toContain('Ooops');
    expect(grove.notes.join()).toContain('0x29');
    const right = new Trial({ u: UNO, d: ['generic/gy-2561', { address: '0x49' }] }, ['u:3V3 d:VCC', 'u:GND1 d:GND', ...I2C], tsl2561('TSL2561_ADDR_HIGH', '')).sense('d', { lux: 2000 }).run(0.5);
    expect(lines(right)[0]).toContain('TSL2561 12345');
  });

  it('works with the SparkFun library and calls for help on its alarm pin', () => {
    const spark = `
#include <SparkFunTSL2561.h>
#include <Wire.h>
SFE_TSL2561 light;
boolean gain;
unsigned int ms;
void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  light.begin();
  unsigned char ID;
  if (light.getID(ID)) { Serial.print("Got factory ID: 0X"); Serial.print(ID, HEX); Serial.println(", should be 0X5X"); }
  else { Serial.print("I2C error: "); Serial.println(light.getError()); }
  gain = 0;
  unsigned char time = 2;
  light.setTiming(gain, time, ms);
  light.setPowerUp();
  light.setInterruptThreshold(100, 2000);
  light.setInterruptControl(1, 2);
}
void loop() {
  delay(ms);
  unsigned int data0, data1;
  if (light.getData(data0, data1)) {
    Serial.print(data0); Serial.print(" "); Serial.print(data1);
    double lux;
    boolean good = light.getLux(gain, ms, data0, data1, lux);
    Serial.print(" lux: "); Serial.print(lux);
    if (good) Serial.print(" (good)"); else Serial.print(" (BAD)");
    Serial.println(digitalRead(2) ? "" : " INT");
    light.clearInterrupt();
  } else {
    Serial.print("I2C error: "); Serial.println(light.getError());
  }
}`;
    const t = new Trial({ u: UNO, d: T2561 }, [...T2561_WIRES, 'u:D2 d:Int'], spark).sense('d', { lux: 300 }).run(0.6);
    expect(lines(t)[0]).toBe('Got factory ID: 0X50, should be 0X5X');
    t.run(1);
    expect(lines(t).at(-1)).toBe('680 75 lux: 299.95 (good)');
    t.sense('d', { lux: 3000 }).run(3);
    expect(lines(t).filter((l) => l.endsWith('INT')).length).toBeGreaterThan(1);
    const lost = new Trial({ u: UNO, d: T2561 }, ['u:5V d:Vin', 'u:GND1 d:GND', 'u:A4 d:SDA'], spark).run(0.3);
    expect(lost.text).toContain('I2C error: 2');
  });
});

const T2591 = 'adafruit/tsl2591-breakout';
const T2591_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', ...I2C];
const tsl2591 = (setup: string, loop: string) => `
#include <Wire.h>
#include <Adafruit_Sensor.h>
#include "Adafruit_TSL2591.h"
Adafruit_TSL2591 tsl = Adafruit_TSL2591(2591);
void setup() {
  Serial.begin(9600);
  pinMode(3, INPUT_PULLUP);
  if (tsl.begin()) Serial.println(F("Found a TSL2591 sensor"));
  else { Serial.println(F("No sensor found ... check your wiring?")); while (1); }
  ${setup}
}
void loop() { ${loop} }`;

describe('TSL2591', () => {
  it('reads both eyes and works out the lux', () => {
    const t = new Trial({ u: UNO, d: T2591 }, T2591_WIRES, tsl2591(
      `sensor_t sensor; tsl.getSensor(&sensor);
  Serial.print(sensor.name); Serial.print(" "); Serial.print(sensor.max_value); Serial.print(" "); Serial.println(sensor.resolution, 4);
  tsl.setGain(TSL2591_GAIN_MED);
  tsl.setTiming(TSL2591_INTEGRATIONTIME_300MS);
  tsl2591Gain_t gain = tsl.getGain();
  switch (gain) { case TSL2591_GAIN_MED: Serial.println(F("25x (Medium)")); break; case TSL2591_GAIN_LOW: Serial.println(F("1x (Low)")); break; }
  Serial.print((tsl.getTiming() + 1) * 100, DEC); Serial.println(F(" ms"));`,
      `uint32_t lum = tsl.getFullLuminosity();
  uint16_t ir, full;
  ir = lum >> 16;
  full = lum & 0xFFFF;
  Serial.print(ir); Serial.print(" "); Serial.print(full); Serial.print(" "); Serial.print(full - ir); Serial.print(" "); Serial.println(tsl.calculateLux(full, ir), 2);
  sensors_event_t event;
  tsl.getEvent(&event);
  Serial.println(event.light);
  delay(5000);`,
    )).sense('d', { lux: 300 }).run(2);
    // 300 lux x 300 ms x 25 : (408 x 0.834 x 0.834) = 7928 counts, 0.166 of them infrared.
    expect(lines(t).slice(0, 5)).toEqual(['Found a TSL2591 sensor', 'TSL2591 88000.00 0.0010', '25x (Medium)', '300 ms', '1316 7928 6612 299.99']);
    expect(lines(t)[5]).toBe('299.99');
    expect(t.notes).toEqual([]);
  });

  it('gets blinded, and sees stars and the sun with the right gain', () => {
    const loop = 'uint32_t lum = tsl.getFullLuminosity(); Serial.println(tsl.calculateLux(lum & 0xFFFF, lum >> 16), 1); delay(5000);';
    const at = (gain: string, lux: number) => lines(new Trial({ u: UNO, d: T2591 }, T2591_WIRES, tsl2591(`tsl.setGain(${gain});`, loop)).sense('d', { lux }).run(1))[1];
    expect(at('TSL2591_GAIN_HIGH); tsl.setTiming(TSL2591_INTEGRATIONTIME_200MS', 5000)).toBe('-1.0');
    // With 100 ms both eyes stop at 37888, which the library does not notice.
    expect(at('TSL2591_GAIN_HIGH', 5000)).toBe('0.0');
    expect(at('TSL2591_GAIN_MAX', 1)).toBe('1.0');
    expect(Number(at('TSL2591_GAIN_LOW', 50000))).toBeCloseTo(50000, -2);
  });

  it('gives an alarm on its leg to a program that uses only Wire', () => {
    const t = new Trial({ u: UNO, d: T2591 }, [...T2591_WIRES, 'u:D3 d:INT'], `
#include <Wire.h>
void put(byte at, byte value) { Wire.beginTransmission(0x29); Wire.write(0xA0 | at); Wire.write(value); Wire.endTransmission(); }
int get(byte at) { Wire.beginTransmission(0x29); Wire.write(0xA0 | at); Wire.endTransmission(); Wire.requestFrom(0x29, 1); return Wire.read(); }
void setup() {
  Serial.begin(9600); Wire.begin(); pinMode(3, INPUT_PULLUP);
  Serial.println(get(0x12), HEX);
  put(0x01, 0x10);
  put(0x04, 100); put(0x05, 0); put(0x06, 0xDC); put(0x07, 0x05);
  put(0x0C, 2);
  put(0x00, 0x13);
}
void loop() {
  delay(130);
  Serial.print(get(0x13), HEX); Serial.print(" "); Serial.println(digitalRead(3));
}`).sense('d', { lux: 100 }).run(0.3);
    // 881 counts are between 100 and 1500. The other pair of limits is 0 and 0, so its bit is set, but not its leg.
    expect(lines(t)).toEqual(['50', '21 1', '21 1']);
    t.sense('d', { lux: 1000 }).run(0.4);
    expect(lines(t).at(-1)).toBe('31 0');
  });
});

const L390 = 'adafruit/ltr390-breakout';
const L390_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', ...I2C, 'u:D3 d:INT'];
describe('LTR390', () => {
  it('runs the example of the library', () => {
    const t = new Trial({ u: UNO, d: L390 }, L390_WIRES, `
#include "Adafruit_LTR390.h"
Adafruit_LTR390 ltr = Adafruit_LTR390();
void setup() {
  Serial.begin(115200);
  if ( ! ltr.begin() ) { Serial.println("Couldn't find LTR sensor!"); while (1) delay(10); }
  Serial.println("Found LTR sensor!");
  ltr.setMode(LTR390_MODE_UVS);
  if (ltr.getMode() == LTR390_MODE_ALS) { Serial.println("In ALS mode"); } else { Serial.println("In UVS mode"); }
  ltr.setGain(LTR390_GAIN_3);
  Serial.print("Gain : ");
  switch (ltr.getGain()) {
    case LTR390_GAIN_1: Serial.println(1); break;
    case LTR390_GAIN_3: Serial.println(3); break;
    case LTR390_GAIN_18: Serial.println(18); break;
  }
  ltr.setResolution(LTR390_RESOLUTION_16BIT);
  Serial.print("Resolution : ");
  switch (ltr.getResolution()) {
    case LTR390_RESOLUTION_13BIT: Serial.println(13); break;
    case LTR390_RESOLUTION_16BIT: Serial.println(16); break;
    case LTR390_RESOLUTION_20BIT: Serial.println(20); break;
  }
  ltr.setThresholds(100, 1000);
  ltr.configInterrupt(true, LTR390_MODE_UVS);
}
void loop() {
  bool alarm = !digitalRead(3);
  if (ltr.newDataAvailable()) { Serial.print("UV data: "); Serial.print(ltr.readUVS()); Serial.println(alarm ? " INT" : ""); }
  delay(100);
}`).sense('d', { uv: 5 }).run(0.4);
    // 5 x 2300 counts with 18 and 400 ms are 119.8 with 3 and 25 ms.
    expect(lines(t).slice(0, 5)).toEqual(['Found LTR sensor!', 'In UVS mode', 'Gain : 3', 'Resolution : 16', 'UV data: 120']);
    t.sense('d', { uv: 2 }).run(0.5);
    expect(lines(t).at(-1)).toBe('UV data: 48 INT');
    expect(t.notes).toEqual([]);
  });

  it('gives the UV index and the lux with the formulas of the maker', () => {
    const t = new Trial({ u: UNO, d: L390 }, L390_WIRES, `
#include <Wire.h>
void put(byte at, byte value) { Wire.beginTransmission(0x53); Wire.write(at); Wire.write(value); Wire.endTransmission(); }
int get(byte at) { Wire.beginTransmission(0x53); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(0x53, 1); return Wire.read(); }
uint32_t get3(byte at) {
  Wire.beginTransmission(0x53); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(0x53, 3);
  uint32_t v = Wire.read(); v |= (uint32_t)Wire.read() << 8; v |= (uint32_t)Wire.read() << 16; return v;
}
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.println(get(0x06), HEX); Serial.println(get(0x07), HEX); Serial.println(get(0x07), HEX);
  put(0x04, 0x00); put(0x05, 0x04);
  put(0x00, 0x0A);
  delay(420);
  Serial.println(get(0x07), HEX);
  Serial.println(get3(0x10) / 2300.0);
  put(0x04, 0x22); put(0x05, 0x01); put(0x00, 0x02);
  delay(120);
  Serial.println(0.6 * get3(0x0D) / (3 * 1.0));
}
void loop() {}`).sense('d', { uv: 6.5, lux: 800 }).run(1);
    expect(lines(t)).toEqual(['B2', '20', '0', '8', '6.50', '800.00']);
  });
});

const A7341 = 'adafruit/as7341-breakout';
const A7341_WIRES = ['u:5V d:VIN', 'u:GND1 d:GND', ...I2C, 'u:D3 d:INT'];
describe('AS7341', () => {
  it('runs the example that reads all channels', () => {
    const t = new Trial({ u: UNO, d: A7341 }, A7341_WIRES, `
#include <Adafruit_AS7341.h>
Adafruit_AS7341 as7341;
void setup() {
  Serial.begin(115200);
  if (!as7341.begin()) { Serial.println("Could not find AS7341"); while (1) { delay(10); } }
  as7341.setATIME(100);
  as7341.setASTEP(999);
  as7341.setGain(AS7341_GAIN_256X);
}
void loop() {
  uint16_t readings[12];
  unsigned long begin = millis();
  if (!as7341.readAllChannels(readings)) { Serial.println("Error reading all channels!"); return; }
  begin = millis() - begin;
  for (int i = 0; i < 12; i++) { Serial.print(readings[i]); Serial.print(' '); }
  Serial.println(begin / 100);
  Serial.print(as7341.getChannel(AS7341_CHANNEL_680nm_F8));
  Serial.print(' '); Serial.print(as7341.getTINT());
  Serial.print(' '); Serial.println(as7341.getGain() == AS7341_GAIN_256X);
  delay(500);
}`).sense('d', { lux: 100, red: 100, green: 100, blue: 100 }).run(0.7);
    // Counts of the data sheet x 100/355 lux x 10.1 times as long x gain 3.95.
    expect(lines(t).slice(0, 2)).toEqual(['618 1236 2360 4383 19667 1259 6630 9440 15171 12025 19667 1259 5', '12025 280 1']);
    // A red thing: only the eyes for orange and red see it, and the ones without a color.
    t.sense('d', { lux: 100, red: 100, green: 0, blue: 0 }).run(1.2);
    expect(lines(t).at(-2)).toBe('0 0 0 0 6556 1259 0 4720 15171 12025 6556 1259 5');
    expect(t.notes).toEqual([]);
  });

  it('works while the program does other things and switches its lamp', () => {
    const t = new Trial({ u: UNO, d: A7341 }, A7341_WIRES, `
#include <Adafruit_AS7341.h>
Adafruit_AS7341 as7341;
uint16_t readings[12];
int rounds = 0;
void setup() {
  Serial.begin(115200);
  if (!as7341.begin(AS7341_I2CADDR_DEFAULT, &Wire)) Serial.println("no");
  as7341.setATIME(29); as7341.setASTEP(599); as7341.setGain(AS7341_GAIN_64X);
  Serial.println(as7341.detectFlickerHz());
  as7341.setLEDCurrent(101); Serial.println(as7341.getLEDCurrent());
  Serial.println(as7341.enableLED(true));
  as7341.startReading();
}
void loop() {
  rounds++;
  if (as7341.checkReadingProgress()) {
    as7341.getAllChannels(readings);
    Serial.print(readings[8]); Serial.print(' ');
    Serial.print(as7341.toBasicCounts(readings[8]), 3); Serial.print(' ');
    Serial.println(rounds > 5);
    rounds = 0;
    as7341.startReading();
  }
  delay(5);
}`).sense('d', { lux: 355, red: 100, green: 100, blue: 100 }).run(1);
    // 1350 counts for 10000 steps are 2430 for 18000 steps.
    expect(lines(t).slice(0, 4)).toEqual(['1', '100', '1', '2430 0.759 1']);
  });

  it('pulls INT low at a limit until the program has answered', () => {
    const t = new Trial({ u: UNO, d: A7341 }, A7341_WIRES, `
#include <Adafruit_AS7341.h>
Adafruit_AS7341 as7341;
void setup() {
  Serial.begin(115200);
  as7341.begin();
  as7341.enableSpectralMeasurement(false);
  as7341.setATIME(29); as7341.setASTEP(599); as7341.setGain(AS7341_GAIN_64X);
  as7341.setLowThreshold(100); as7341.setHighThreshold(3000);
  Serial.print(as7341.getLowThreshold()); Serial.print(' '); Serial.println(as7341.getHighThreshold());
  as7341.setAPERS(AS7341_INT_COUNT_2);
  Serial.println(as7341.setSpectralThresholdChannel(AS7341_ADC_CHANNEL_5));
  Serial.println(as7341.setSpectralThresholdChannel(AS7341_ADC_CHANNEL_4));
  as7341.setup_F1F4_Clear_NIR();
  as7341.enableSpectralInterrupt(true);
  Wire.beginTransmission(0x39); Wire.write(0x80); Wire.write(0x11); Wire.endTransmission();
  as7341.enableSpectralMeasurement(true);
}
void loop() {
  delay(200);
  Serial.print(digitalRead(3)); Serial.print(' '); Serial.print(as7341.readChannel(AS7341_ADC_CHANNEL_4));
  if (as7341.spectralInterruptTriggered()) {
    as7341.spectralInterruptSource();
    Serial.print(as7341.spectralHighTriggered() ? " high" : "");
    Serial.print(as7341.spectralLowTriggered() ? " low" : "");
    as7341.clearInterruptStatus();
    Serial.print(digitalRead(3));
  }
  Serial.println();
}`).sense('d', { lux: 100, red: 100, green: 100, blue: 100 }).run(0.5);
    expect(lines(t)).toEqual(['100 3000', '0', '1', '1 887', '1 887']);
    t.sense('d', { lux: 500 }).run(0.5);
    expect(lines(t).at(-1)).toBe('0 4437 high1');
    t.sense('d', { lux: 5 }).run(0.5);
    expect(lines(t).at(-1)).toBe('0 44 low1');
  });

  it('joins the eyes to the counters as the list of a plain program says', () => {
    const t = new Trial({ u: UNO, d: A7341 }, A7341_WIRES, `
#include <Wire.h>
void put(byte at, byte value) { Wire.beginTransmission(0x39); Wire.write(at); Wire.write(value); Wire.endTransmission(); }
int get(byte at) { Wire.beginTransmission(0x39); Wire.write(at); Wire.endTransmission(false); Wire.requestFrom(0x39, 1); return Wire.read(); }
unsigned int get2(byte at) { unsigned int low = get(at); return low | get(at + 1) << 8; }
void setup() {
  Serial.begin(9600); Wire.begin();
  Serial.print(get(0x92), HEX); Serial.print(' '); Serial.print(get(0xAA)); Serial.print(' '); Serial.println(get2(0xCA));
  put(0x80, 0x01); put(0x81, 9); put(0xAA, 7);
  put(0xAF, 0x10);
  for (int i = 0; i < 20; i++) put(i, 0);
  put(0x0A, 0x01);
  put(0x07, 0x02);
  put(0x80, 0x11);
  Serial.println(get(0x80), HEX);
  put(0x80, 0x03);
  delay(20);
  Serial.println(get(0xA3), HEX);
  delay(20);
  Serial.println(get(0xA3), HEX);
  for (int i = 0; i < 6; i++) { Serial.print(get2(0x95 + 2 * i)); Serial.print(' '); }
  Serial.println();
  Serial.println(get(0x74), HEX); put(0xA9, 0x10); Serial.println(get(0x74), HEX);
}
void loop() {}`).sense('d', { lux: 355, red: 100, green: 0, blue: 0 }).run(1);
    // One half of the eye for 630 nm at each of the first two counters.
    expect(lines(t)).toEqual(['24 9 999', '1', '0', '40', '675 675 0 0 0 0 ', '0', '4']);
  });

  it('works with the library of DFRobot', () => {
    const t = new Trial({ u: UNO, d: 'dfrobot/sen0364' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'], `
#include "DFRobot_AS7341.h"
DFRobot_AS7341 as7341;
void setup(void) {
  Serial.begin(115200);
  while (as7341.begin() != 0) { Serial.println("IIC init failed, please check if the wire connection is correct"); delay(1000); }
  as7341.setAtime(29); as7341.setAstep(599); as7341.setAGAIN(7);
  as7341.enableLed(true); as7341.controlLed(10);
}
void loop(void) {
  DFRobot_AS7341::sModeOneData_t data1;
  DFRobot_AS7341::sModeTwoData_t data2;
  as7341.startMeasure(as7341.eF1F4ClearNIR);
  data1 = as7341.readSpectralDataOne();
  Serial.print("F1(405-425nm):"); Serial.println(data1.ADF1);
  Serial.print("F4(505-525nm):"); Serial.println(data1.ADF4);
  as7341.startMeasure(as7341.eF5F8ClearNIR);
  data2 = as7341.readSpectralDataTwo();
  Serial.print("F5(545-565nm):"); Serial.println(data2.ADF5);
  Serial.print("F8(670-690nm):"); Serial.println(data2.ADF8);
  Serial.print("Clear:"); Serial.println(data2.ADCLEAR);
  Serial.print("NIR:"); Serial.println(data2.ADNIR);
  Serial.println(as7341.readFlickerData());
  delay(1000);
}`).sense('d', { lux: 355, red: 100, green: 100, blue: 50 }).run(1.6);
    expect(lines(t)).toEqual(['F1(405-425nm):50', 'F4(505-525nm):702', 'F5(545-565nm):1062', 'F8(670-690nm):1926', 'Clear:2625', 'NIR:202', '1']);
    expect(t.notes).toEqual([]);
  });
});

describe('The other boards with these chips', () => {
  // Both chips need a quarter of a second for their first value.
  it('work with the program for a loose or a plugged MLX90614', () => {
    const program = `
#include <Adafruit_MLX90614.h>
Adafruit_MLX90614 mlx = Adafruit_MLX90614();
void setup() { Serial.begin(9600); if (!mlx.begin()) Serial.println("no"); delay(300); }
void loop() { Serial.print(mlx.readAmbientTempC()); Serial.print(' '); Serial.println(mlx.readObjectTempC()); delay(1000); }`;
    for (const [id, power] of [['adafruit/mlx90614-3v', 'u:3V3 d:PWR'], ['adafruit/mlx90614-5v', 'u:5V d:PWR'], ['dfrobot/sen0206', 'u:5V d:VCC']] as const) {
      const t = new Trial({ u: UNO, d: id }, [power, 'u:GND1 d:GND', ...I2C], program).sense('d', { celsius: 21.5, target: 60 }).run(0.5);
      expect(lines(t), id).toEqual(['21.49 60.01']);
    }
  });

  it('work with the program for a PT100', () => {
    const t = new Trial({ u: UNO, d: 'generic/max31865-module' }, M65_WIRES, m65Sketch).sense('d', { tip: 100 }).run(0.5);
    expect(lines(t).at(-1)).toMatch(/^Temperature = (99\.9|100\.0)/);
  });

  it('work with the program for the MCP9808, at the address on the pads', () => {
    const t = new Trial({ u: UNO, d: ['seeed/grove-mcp9808', { address: '0x1c' }] }, ['u:5V d:VCC', 'u:GND1 d:GND', ...I2C], `
#include "Adafruit_MCP9808.h"
Adafruit_MCP9808 warm = Adafruit_MCP9808();
void setup() { Serial.begin(9600); Serial.println(warm.begin(0x18)); Serial.println(warm.begin(0x1C)); warm.setResolution(3); delay(300); Serial.println(warm.readTempC(), 4); }
void loop() {}`).sense('d', { celsius: 23.5 }).run(0.5);
    expect(lines(t)).toEqual(['0', '1', '23.5000']);
  });
});

describe('programs the way other people write them', () => {
  it('the check bytes of the MLX90614 are those of its data sheet', () => {
    expect(pec([0xb4, 0x07, 0xb5, 0xd2, 0x3a])).toBe(0x30);
    expect(pec([0xb4, 0x22, 0x07, 0xc8])).toBe(0x48);
    expect(pec([0xb4, 0xff])).toBe(0xe8);
  });

  it('the MLX90614 tells its number and sleeps with the library of SparkFun', () => {
    const sketch = `
#include <Wire.h>
#include <SparkFunMLX90614.h>
IRTherm therm;
void show() { if (therm.read()) Serial.println(therm.object(), 1); else Serial.println("no"); }
void setup() {
  Serial.begin(9600);
  Wire.begin();
  therm.begin();
  therm.setUnit(TEMP_C);
  delay(300);
  Serial.println(therm.readID());
  Serial.println(therm.getIDL() != 0);
  Serial.println(therm.readAddress(), HEX);
  Serial.println(therm.setEmissivity(1.0));
  show();
  therm.sleep();
  delay(500);
  show();
  therm.wake();
  show();
}
void loop() {}`;
    const three = new Trial({ u: ESP, d: 'generic/gy-906' }, ['u:3V3 d:VIN', 'u:GND1 d:GND', 'u:GPIO22 d:SCL', 'u:GPIO21 d:SDA'], sketch).sense('d', { target: 36.6 }).run(3);
    expect(lines(three).slice(0, 7)).toEqual(['1', '1', '5A', '1', '36.6', 'no', '36.6']);
    expect(three.notes).toEqual([expect.stringContaining('The MLX90614 is asleep')]);
    // The kind for 5 V cannot sleep. Its board has no resistors at the wires.
    const parts = { u: UNO, d: 'adafruit/mlx90614-5v', r: ['generic/resistor', { ohms: 10000 }], s: ['generic/resistor', { ohms: 10000 }] } as ConstructorParameters<typeof Trial>[0];
    const five = new Trial(parts, ['u:5V d:PWR', 'u:GND1 d:GND', 'u:A5 d:SCL', 'u:A4 d:SDA', 'u:5V r:1', 'r:2 u:A5', 'u:5V s:1', 's:2 u:A4'], sketch).sense('d', { target: 36.6 }).run(3);
    expect(lines(five).slice(4, 7)).toEqual(['36.6', '36.6', '36.6']);
    expect(five.notes).toEqual([expect.stringContaining('cannot sleep')]);
  });

  it('the MAX31856 has no temperature of its own before the first measurement', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/max31856-breakout' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D12 d:SDO', 'u:D11 d:SDI', 'u:D10 d:CS'], `
#include <Adafruit_MAX31856.h>
Adafruit_MAX31856 maxthermo = Adafruit_MAX31856(10);
void setup() {
  Serial.begin(115200);
  maxthermo.begin();
  maxthermo.setThermocoupleType(MAX31856_TCTYPE_K);
  Serial.println(maxthermo.readCJTemperature());
  maxthermo.setConversionMode(MAX31856_ONESHOT_NOWAIT);
  maxthermo.triggerOneShot();
  delay(500);
  Serial.println(maxthermo.conversionComplete());
  Serial.println(maxthermo.readCJTemperature());
}
void loop() {}`).sense('d', { tip: 350, celsius: 22 }).run(1.2);
    expect(t.text).toBe('0.00\n1\n22.00');
  });

  it('the AS7341 closes the places from 0x80 on while the program sets its lamp', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/as7341-breakout' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:A5 d:SCL', 'u:A4 d:SDA'], `
#include <Wire.h>
void put(byte r, byte v) { Wire.beginTransmission(0x39); Wire.write(r); Wire.write(v); Wire.endTransmission(); }
byte get(byte r) { Wire.beginTransmission(0x39); Wire.write(r); Wire.endTransmission(false); Wire.requestFrom(0x39, 1); return Wire.read(); }
void setup() {
  Serial.begin(115200);
  Wire.begin();
  put(0x80, 0x01);
  Serial.println(get(0x92), HEX);
  put(0xA9, 0x10); put(0x70, 0x08); put(0x74, 0x84);
  Serial.println(get(0x92), HEX);
  Serial.println(get(0x92), HEX);
  delay(1000);
  put(0xA9, 0x00);
  Serial.println(get(0x92), HEX);
}
void loop() {}`).run(0.5);
    expect(t.text).toBe('24\n0\n0');
    expect(t.notes).toEqual([expect.stringContaining('was left at 1')]);
    t.run(1);
    expect(t.text).toBe('24\n0\n0\n24');
  });
});
