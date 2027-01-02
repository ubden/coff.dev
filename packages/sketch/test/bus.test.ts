import type { Bench, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { keepStored } from '../src/devices/store-files.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const PICO = 'raspberry-pi/pico';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
/** A program that only has a `setup`. */
const once = (head: string, body: string): string => `${head}\nvoid setup() {\nSerial.begin(9600);\n${body}\n}\nvoid loop() {}`;

/** Pulls the wire of the supply out, or puts it back. Everything else stays as it is. */
function power(t: Trial, on: boolean, full: Project = t.rig.bench.project): Project {
  const Table = t.rig.bench.constructor as typeof Bench;
  t.rig.move(new Table({ ...full, wires: on ? full.wires : full.wires.filter((w) => !w.from.includes('5V')) }, t.rig.bench.items, new Map(), t.rig.bench));
  return full;
}

describe('clocks', () => {
  const DS = 'adafruit/ds1307-breakout';
  const wires = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'];
  const CLOCK = `#include <Wire.h>
#include "RTClib.h"
RTC_DS1307 rtc;
char daysOfTheWeek[7][12] = {"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};
void setup () {
  Serial.begin(9600);
  if (! rtc.begin()) { Serial.println("Couldn't find RTC"); while (1) delay(10); }
  if (! rtc.isrunning()) {
    Serial.println("RTC is NOT running, let's set the time!");
    rtc.adjust(DateTime(2026, 12, 31, 23, 59, 58));
  }
}
void loop () {
  DateTime now = rtc.now();
  Serial.print(now.year(), DEC); Serial.print('/'); Serial.print(now.month(), DEC); Serial.print('/'); Serial.print(now.day(), DEC);
  Serial.print(" ("); Serial.print(daysOfTheWeek[now.dayOfTheWeek()]); Serial.print(") ");
  Serial.print(now.hour(), DEC); Serial.print(':'); Serial.print(now.minute(), DEC); Serial.print(':'); Serial.println(now.second(), DEC);
  delay(1000);
}`;

  it('runs a DS1307 with RTClib over the new year and keeps going without power', () => {
    const t = new Trial({ u: UNO, c: DS }, wires, CLOCK).run(3.5);
    expect(t.text).toBe("RTC is NOT running, let's set the time!\n2026/12/31 (Thursday) 23:59:58\n2026/12/31 (Thursday) 23:59:59\n2027/1/1 (Friday) 0:0:0\n2027/1/1 (Friday) 0:0:1");
    expect(t.notes).toEqual([]);
    const full = power(t, false);
    t.run(60);
    power(t, true, full);
    t.board.reset();
    t.run(0.5);
    // Its battery has carried it over the minute.
    expect(t.text.split('\n').at(-1)).toMatch(/^2027\/1\/1 \(Friday\) 0:1:[1-3]$/);
  });

  it('gives BCD numbers to a plain program', () => {
    const t = new Trial({ u: UNO, c: DS }, wires, `#include <Wire.h>
byte bcdToDec(byte val) { return (val / 16 * 10) + (val % 16); }
void setup() {
  Wire.begin(); Serial.begin(9600);
  Wire.beginTransmission(0x68); Wire.write(0); Wire.write(0x50); Wire.write(0x59); Wire.write(0x13); Wire.write(3); Wire.write(0x30); Wire.write(0x12); Wire.write(0x26); Wire.endTransmission();
}
void loop() {
  Wire.beginTransmission(0x68); Wire.write(0); Wire.endTransmission();
  Wire.requestFrom(0x68, 7);
  byte second = bcdToDec(Wire.read() & 0x7f); byte minute = bcdToDec(Wire.read()); byte hour = bcdToDec(Wire.read() & 0x3f);
  Wire.read(); byte day = bcdToDec(Wire.read()); byte month = bcdToDec(Wire.read()); int year = 2000 + bcdToDec(Wire.read());
  char line[24]; sprintf(line, "%02d.%02d.%d %02d:%02d:%02d", day, month, year, hour, minute, second); Serial.println(line);
  delay(5000);
}`).run(10.5);
    expect(t.text).toBe('30.12.2026 13:59:50\n30.12.2026 13:59:55\n30.12.2026 14:00:00');
  });

  it('keeps 56 bytes and makes a square wave', () => {
    const t = new Trial({ u: UNO, c: DS, r: ohms(10_000) }, [...wires, 'u:D2 c:SQW', 'r:1 u:5V', 'r:2 u:D2'], `#include "RTClib.h"
RTC_DS1307 rtc;
volatile int ticks = 0;
void tick() { ticks++; }
void setup() {
  Serial.begin(9600); rtc.begin(); rtc.adjust(DateTime(2026, 1, 2, 3, 4, 5));
  rtc.writenvram(0, 42); rtc.writenvram(55, 7);
  Serial.println(rtc.readnvram(0) + rtc.readnvram(55));
  rtc.writeSqwPinMode(DS1307_SquareWave1HZ);
  pinMode(2, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(2), tick, FALLING);
  delay(5100); Serial.println(ticks);
}
void loop() {}`).run(6);
    expect(t.text).toBe('49\n5');
  });

  it('says why a DS1307 stands still when nobody sets it', () => {
    const watch = (setup: string) => new Trial({ u: UNO, c: DS }, wires, `#include <Wire.h>
byte bcd(byte b) { return (b >> 4) * 10 + (b & 15); }
void setup() { Serial.begin(9600); Wire.begin(); ${setup} }
void loop() { Wire.beginTransmission(0x68); Wire.write(0); Wire.endTransmission(); Wire.requestFrom(0x68, 3); int s = bcd(Wire.read() & 0x7F); Wire.read(); Wire.read(); Serial.println(s); delay(500); }`).run(2.2);
    const idle = watch('');
    expect(new Set(idle.text.split('\n'))).toEqual(new Set(['0']));
    expect(idle.notes.join(' ')).toContain('stands still');
    const set = watch('Wire.beginTransmission(0x68); Wire.write(0); Wire.write(0x30); Wire.write(0x59); Wire.write(0x23); Wire.endTransmission();');
    expect(set.text.split('\n').at(-1)).toBe('32');
    expect(set.notes).toEqual([]);
  });

  it('does not run a DS1307 from 3.3 V', () => {
    const t = new Trial({ u: UNO, c: DS }, ['u:3V3 c:VCC', ...wires.slice(1)], CLOCK).run(1);
    expect(t.text).toBe("Couldn't find RTC");
    expect(t.notes.join()).toMatch(/gets 3.3 V and needs 4.5 V or more/);
  });

  it('finds the clock and the memory on a Tiny RTC module', () => {
    const t = new Trial({ u: UNO, c: 'generic/tiny-rtc-ds1307' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'], `#include <Wire.h>
#include <RTClib.h>
RTC_DS1307 rtc;
void put(unsigned int at, byte value) { Wire.beginTransmission(0x50); Wire.write((int)(at >> 8)); Wire.write((int)(at & 0xFF)); Wire.write(value); Wire.endTransmission(); delay(10); }
byte get(unsigned int at) { Wire.beginTransmission(0x50); Wire.write((int)(at >> 8)); Wire.write((int)(at & 0xFF)); Wire.endTransmission(); Wire.requestFrom(0x50, 1); return Wire.available() ? Wire.read() : 0xEE; }
void setup() {
  Serial.begin(9600); Wire.begin(); rtc.begin();
  for (byte a = 1; a < 127; a++) { Wire.beginTransmission(a); if (Wire.endTransmission() == 0) { Serial.print("0x"); Serial.print(a, HEX); Serial.print(' '); } }
  Serial.println(get(4095), HEX);
  put(4095, 0x5A); rtc.adjust(DateTime(2027, 3, 4, 5, 6, 7));
  Serial.println(get(4095), HEX);
  char text[] = "DD.MM.YYYY hh:mm:ss"; Serial.println(rtc.now().toString(text));
}
void loop() {}`).run(0.5);
    expect(t.text).toBe('0x50 0x68 FF\n5A\n04.03.2027 05:06:07');
    expect(t.notes).toEqual([]);
  });

  it('runs a PCF8523 with its alarm on an ESP32', () => {
    const t = new Trial({ u: ESP, c: 'adafruit/pcf8523-breakout' }, ['u:3V3 c:VIN', 'u:GND1 c:GND', 'u:GPIO21 c:SDA', 'u:GPIO22 c:SCL', 'u:GPIO4 c:SQW'], `#include "RTClib.h"
RTC_PCF8523 rtc;
volatile bool alarmed = false;
void IRAM_ATTR ring() { alarmed = true; }
void setup() {
  Serial.begin(115200);
  if (! rtc.begin()) { Serial.println("Couldn't find RTC"); while (1) delay(10); }
  if (! rtc.initialized() || rtc.lostPower()) { Serial.println("RTC is NOT initialized, let's set the time!"); rtc.adjust(DateTime(2026, 2, 28, 23, 59, 59)); }
  rtc.start();
  // As it comes, the chip gives out its 32768 Hz on this pin.
  rtc.deconfigureAllTimers();
  pinMode(4, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(4), ring, FALLING);
  rtc.enableCountdownTimer(PCF8523_FrequencySecond, 2);
}
void loop() {
  if (alarmed) { alarmed = false; Serial.println("timer"); }
  DateTime now = rtc.now();
  Serial.println(now.timestamp());
  delay(1000);
}`).run(3.5);
    const lines = t.text.split('\n');
    expect(lines.slice(0, 3)).toEqual(["RTC is NOT initialized, let's set the time!", '2026-02-28T23:59:59', '2026-03-01T00:00:00']);
    expect(lines).toContain('timer');
  });

  it('runs a PCF8563 on a Pico and on an Uno', () => {
    const t = new Trial({ u: PICO, c: 'generic/pcf8563-module' }, ['u:3V3 c:VCC', 'u:GND1 c:GND', 'u:GP4 c:SDA', 'u:GP5 c:SCL'], once('#include "RTClib.h"\nRTC_PCF8563 rtc;', `
if (!rtc.begin()) { Serial.println("Couldn't find RTC"); while (1) delay(10); }
if (rtc.lostPower()) { Serial.println("RTC is NOT initialized, let's set the time!"); rtc.adjust(DateTime(2028, 2, 28, 23, 59, 59)); }
rtc.start();
delay(1500);
Serial.println(rtc.now().timestamp());`)).run(2);
    expect(t.text).toBe("RTC is NOT initialized, let's set the time!\n2028-02-29T00:00:00");
    const old = new Trial({ u: UNO, c: 'generic/pcf8563-module' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'], `#include <Wire.h>
#include <Rtc_Pcf8563.h>
Rtc_Pcf8563 rtc;
void setup() { Serial.begin(9600); rtc.initClock(); rtc.setDate(14, 6, 3, 0, 10); rtc.setTime(1, 15, 0); }
void loop() { Serial.print(rtc.formatTime()); Serial.print(' '); Serial.println(rtc.formatDate()); delay(1000); }`).run(1.5);
    expect(old.text.split('\n')[0]).toMatch(/^01:15:00 /);
    expect(old.text.split('\n')[1]).toMatch(/^01:15:01 /);
    expect(old.notes).toEqual([]);
  });
});

describe('volts and numbers', () => {
  const i2c = (part: string, supply = 'VIN'): string[] => [`u:5V ${part}:${supply}`, `u:GND1 ${part}:GND`, `u:A4 ${part}:SDA`, `u:A5 ${part}:SCL`];
  const volts = (t: Trial, uid: string, pin: string): number => t.rig.bench.probe(uid, pin, 'GND')!;

  it('sets the output of an MCP4725 and remembers the start value', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/mcp4725-breakout' }, [...i2c('d'), 'd:VOUT u:A0'], once('#include <Wire.h>\n#include <Adafruit_MCP4725.h>\nAdafruit_MCP4725 dac;', `
if (!dac.begin(0x62)) Serial.println("no");
dac.setVoltage(2048, false); delay(5); Serial.println(analogRead(A0));
dac.setVoltage(4095, false); delay(5); Serial.println(analogRead(A0));
dac.setVoltage(1024, true); delay(60); Serial.println(analogRead(A0));
dac.setVoltage(0, false);`)).run(0.5);
    expect(t.text).toBe('511\n1023\n255');
    expect(t.notes).toEqual([]);
    expect(volts(t, 'd', 'VOUT')).toBeCloseTo(0, 2);
    const full = power(t, false);
    t.run(0.1);
    power(t, true, full);
    t.rig.load('u', new Trial({ u: UNO }, [], once('', '')).rig.controllers[0]!.program);
    t.run(0.1);
    expect(volts(t, 'd', 'VOUT')).toBeCloseTo(1.25, 1);
  });

  it('climbs in steps with an MCP4725 on an ESP32', () => {
    const t = new Trial({ u: ESP, d: 'sparkfun/mcp4725-breakout' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL', 'd:OUT u:GPIO34'], `#include <Wire.h>
#include <Adafruit_MCP4725.h>
Adafruit_MCP4725 dac;
void setup() { dac.begin(0x60); }
void loop() { for (int i = 0; i < 4096; i += 1024) { dac.setVoltage(i, false); delay(10); } }`);
    const seen = [5, 15, 25, 35].map((ms, i, all) => (t.run((ms - (all[i - 1] ?? 0)) / 1000), t.rig.bench.probe('d', 'OUT', 'GND')!));
    expect(seen.map((v) => v.toFixed(1))).toEqual(['0.0', '0.8', '1.6', '2.5']);
  });

  it('gives four different voltages with an MCP4728', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/mcp4728-breakout' }, [...i2c('d', 'VCC'), 'd:VA u:A0', 'd:VB u:A1', 'd:VC u:A2', 'd:VD u:A3'], once('#include <Adafruit_MCP4728.h>\n#include <Wire.h>\nAdafruit_MCP4728 mcp;', `
if (!mcp.begin()) { Serial.println("Failed to find MCP4728 chip"); while (1) { delay(10); } }
mcp.setChannelValue(MCP4728_CHANNEL_A, 4095);
mcp.setChannelValue(MCP4728_CHANNEL_B, 2048);
mcp.setChannelValue(MCP4728_CHANNEL_C, 1024);
mcp.setChannelValue(MCP4728_CHANNEL_D, 1000, MCP4728_VREF_INTERNAL, MCP4728_GAIN_1X);
Serial.println(mcp.getChannelValue(MCP4728_CHANNEL_B));`)).run(0.5);
    expect(t.text).toBe('2048');
    expect(['VA', 'VB', 'VC', 'VD'].map((pin) => volts(t, 'd', pin).toFixed(2))).toEqual(['5.00', '2.50', '1.25', '0.50']);
  });

  it('measures with an ADS1015 and its other steps', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/ads1015-breakout', a: ohms(1000), b: ohms(2000) }, [...i2c('d'), 'u:5V a:1', 'a:2 b:1', 'b:1 d:A0', 'b:2 u:GND2', 'd:A1 u:3V3'], `#include <Adafruit_ADS1X15.h>
Adafruit_ADS1015 ads;
void setup() {
  Serial.begin(9600);
  if (!ads.begin()) { Serial.println("Failed to initialize ADS."); while (1); }
}
void loop() {
  int16_t adc0 = ads.readADC_SingleEnded(0), adc1 = ads.readADC_SingleEnded(1);
  Serial.print(adc0); Serial.print(' '); Serial.print(ads.computeVolts(adc0), 2); Serial.print(' '); Serial.println(ads.computeVolts(adc1), 2);
  delay(1000);
}`).run(0.5);
    // 3 mV for each step in place of the 0.1875 mV of its brother.
    expect(t.text).toBe('1111 3.33 3.30');
    expect(t.notes).toEqual([]);
  });

  it('measures with an MCP3208 over plain SPI', () => {
    const wires = ['u:5V d:VDD', 'u:5V d:VREF', 'u:GND1 d:AGND', 'u:GND1 d:DGND', 'u:D13 d:CLK', 'u:D12 d:DOUT', 'u:D11 d:DIN', 'u:D10 d:CS'];
    const t = new Trial({ u: UNO, d: 'microchip/mcp3208-ci-p' }, [...wires, 'u:3V3 d:CH0', 'u:5V d:CH7', 'u:GND2 d:CH1'], `#include <SPI.h>
const int CS_PIN = 10;
int readChannel(byte ch) {
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  digitalWrite(CS_PIN, LOW);
  SPI.transfer(0x06 | (ch >> 2));
  byte high = SPI.transfer((ch & 3) << 6);
  byte low = SPI.transfer(0);
  digitalWrite(CS_PIN, HIGH);
  SPI.endTransaction();
  return ((high & 0x0F) << 8) | low;
}
void setup() { Serial.begin(9600); pinMode(CS_PIN, OUTPUT); digitalWrite(CS_PIN, HIGH); SPI.begin();
  Serial.println(readChannel(0)); Serial.println(readChannel(1)); Serial.println(readChannel(7)); }
void loop() {}`).run(0.2);
    expect(t.text).toBe('2703\n0\n4095');
    expect(new Trial({ u: UNO, d: 'microchip/mcp3208-ci-p' }, [...wires, 'u:3V3 d:CH0'], once('#include <Mcp320x.h>\n#define VREF 5000\nMCP3208 adc(VREF, 10);', `
pinMode(10, OUTPUT); digitalWrite(10, HIGH);
SPISettings settings(1000000, MSBFIRST, SPI_MODE0); SPI.begin(); SPI.beginTransaction(settings);
uint16_t raw = adc.read(MCP3208::Channel::SINGLE_0); Serial.println(raw); Serial.println(adc.toAnalog(raw));`)).run(0.2).text).toBe('2703\n3300');
    expect(new Trial({ u: UNO, d: 'microchip/mcp3208-ci-p' }, [...wires, 'u:3V3 d:CH0'], once('#include "MCP_ADC.h"\nMCP3208 mcp;', 'SPI.begin(); mcp.begin(10); Serial.println(mcp.analogRead(0)); Serial.println(mcp.maxValue());')).run(0.2).text).toBe('2703\n4095');
  });

  it('says so when the CS of a chip never goes down', () => {
    const wires = ['u:5V d:VDD', 'u:5V d:VREF', 'u:GND1 d:AGND', 'u:GND1 d:DGND', 'u:D13 d:CLK', 'u:D12 d:DOUT', 'u:D11 d:DIN', 'u:D10 d:CS', 'u:3V3 d:CH0'];
    const read = (cs: number, loop = '') => new Trial({ u: UNO, d: 'microchip/mcp3208-ci-p' }, wires, `#include <SPI.h>
void setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); pinMode(${cs}, OUTPUT); digitalWrite(${cs}, HIGH); SPI.begin(); }
void loop() { ${loop} digitalWrite(${cs}, LOW); SPI.transfer(6); SPI.transfer(0); SPI.transfer(0); digitalWrite(${cs}, HIGH); delay(20); }`).run(0.6);
    expect(read(9).notes.join(' ')).toContain('does not listen: its CS is connected to D10');
    expect(read(10, 'for (int i = 0; i < 10; i++) SPI.transfer(255);').notes).toEqual([]);
  });

  it('reads many values of an MCP3208 at once with its libraries', () => {
    const wires = ['u:5V d:VDD', 'u:5V d:VREF', 'u:GND1 d:AGND', 'u:GND1 d:DGND', 'u:D13 d:CLK', 'u:D12 d:DOUT', 'u:D11 d:DIN', 'u:D10 d:CS', 'u:3V3 d:CH0', 'u:5V d:CH2', 'u:GND2 d:CH1'];
    expect(new Trial({ u: UNO, d: 'microchip/mcp3208-ci-p' }, wires, once('#include <SPI.h>\n#include <Mcp320x.h>\nMCP3208 adc(5000, 10);', `
pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); SPI.beginTransaction(SPISettings(1600000, MSBFIRST, SPI_MODE0));
uint16_t many[8]; adc.read(MCP3208::Channel::SINGLE_0, many); long sum = 0; for (uint16_t v : many) sum += v; Serial.println(sum / 8);`)).run(0.2).text).toBe('2703');
    expect(new Trial({ u: UNO, d: 'microchip/mcp3208-ci-p' }, wires, once('#include "MCP_ADC.h"\nMCP3208 mcp(&SPI);', `
SPI.begin(); mcp.begin(10); uint8_t which[3] = {0, 1, 2}; int16_t got[3]; mcp.readMultiple(which, 3, got);
for (int v : got) { Serial.print(v); Serial.print(' '); } Serial.println(mcp.usesHWSPI());`)).run(0.2).text).toBe('2703 0 4095 1');
  });

  it('reads the sensors of a PCF8591 module, one reading late', () => {
    const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
    const t = new Trial({ u: UNO, d: 'generic/pcf8591-yl-40', a: ohms(10_000), b: ohms(10_000) }, [...wires, 'a:1 u:3V3', 'a:2 d:AIN2', 'b:1 d:AIN2', 'b:2 u:GND2', 'd:AOUT u:A0'], `#include "Wire.h"
#define PCF8591 (0x90 >> 1)
byte ask(byte control) { Wire.beginTransmission(PCF8591); Wire.write(control); Wire.endTransmission(); Wire.requestFrom(PCF8591, 2); byte old = Wire.read(); Serial.print(old); Serial.print('>'); return Wire.read(); }
void setup() { Wire.begin(); Serial.begin(9600); }
void loop() {
  for (byte i = 0; i < 4; i++) { Serial.print(ask(i)); Serial.print(' '); }
  Wire.beginTransmission(PCF8591); Wire.write(0x40); Wire.write(128); Wire.endTransmission(); delay(2);
  Serial.print(analogRead(A0)); Serial.print(' ');
  Wire.beginTransmission(PCF8591); Wire.write(0x40); Wire.write(255); Wire.endTransmission(); delay(2);
  Serial.println(analogRead(A0));
  delay(1000);
}`).sense('d', { lux: 300, celsius: 25, notches: -5 }).run(0.5);
    const read = (line: string): number[] => line.split(/[> ]/).map(Number);
    const [start, light, , heat, , free, , knob, half, full] = read(t.text) as [number, number, number, number, number, number, number, number, number, number];
    // After power on the chip answers 128, and then each time what it measured before.
    expect(start).toBe(128);
    expect(read(t.text)[2]).toBe(light);
    expect(read(t.text)[4]).toBe(heat);
    expect(Math.abs(heat - 232)).toBeLessThan(3);
    expect(Math.abs(free - 84)).toBeLessThan(3);
    expect(Math.abs(knob - 64)).toBeLessThan(3);
    expect(Math.abs(half - 512)).toBeLessThan(4);
    // The light at the output holds it down a little.
    expect(Math.abs(full - 860)).toBeLessThan(6);
    expect(t.rig.wiring.device('d')?.light('out')?.level ?? 0).toBeGreaterThan(0.8);
    t.sense('d', { lux: 2, celsius: 60 }).run(1);
    const [, dark, , hot] = read(t.text.split('\n')[1]!) as [number, number, number, number];
    expect(dark).toBeGreaterThan(light + 60);
    expect(hot).toBeLessThan(heat - 20);
  });

  it('runs the PCF8591 with its library', () => {
    const t = new Trial({ u: ESP, d: 'generic/pcf8591-yl-40' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO21 d:SDA', 'u:GPIO22 d:SCL', 'd:AOUT d:AIN2'], once('#include <Adafruit_PCF8591.h>\nAdafruit_PCF8591 pcf = Adafruit_PCF8591();', `
if (!pcf.begin()) { Serial.println("# Adafruit PCF8591 not found!"); while (1) delay(10); }
pcf.enableDAC(true);
for (int v = 0; v < 200; v += 60) { pcf.analogWrite(v); delay(2); Serial.println(pcf.analogRead(2)); }`)).run(0.5);
    t.text.split('\n').forEach((line, k) => expect(Math.abs(Number(line) - 60 * k)).toBeLessThanOrEqual(1));
    expect(t.text.split('\n')).toHaveLength(4);
    expect(t.notes).toEqual([]);
  });

  it('makes and measures voltages with a bare PCF8591', () => {
    const t = new Trial({ u: UNO, d: 'nxp/pcf8591p', r: ohms(10_000), s: ohms(10_000) }, ['u:5V d:VDD', 'u:5V d:VREF', ...['VSS', 'AGND', 'EXT', 'A0', 'A1', 'A2'].map((p) => `u:GND1 d:${p}`), 'u:A4 d:SDA', 'u:A5 d:SCL', 'r:1 u:5V', 'r:2 d:SDA', 's:1 u:5V', 's:2 d:SCL', 'd:AOUT u:A0', 'u:3V3 d:AIN0', 'd:AOUT d:AIN1'], `#include <Wire.h>
void setup() {
  Wire.begin(); Serial.begin(9600);
  Wire.beginTransmission(0x48); Wire.write(0x44); Wire.write(200); Wire.endTransmission(); delay(2);
  Serial.println(analogRead(A0));
  // 0x44: output on, and the next input after each reading
  Wire.requestFrom(0x48, 3); while (Wire.available()) Serial.println(Wire.read());
}
void loop() {}`).run(0.3);
    const [out, , third, looped] = t.text.split('\n').map(Number) as [number, number, number, number];
    expect(Math.abs(out - 800)).toBeLessThan(4);
    expect(Math.abs(third - 168)).toBeLessThan(3);
    expect(Math.abs(looped - 200)).toBeLessThan(3);
  });

  it('measures with the unbranded ADS1015 what the unbranded MCP4725 gives', () => {
    const t = new Trial({ u: UNO, d: 'generic/mcp4725-module', a: 'generic/ads1015-module' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL', 'u:5V a:VDD', 'u:GND2 a:GND', 'u:A4 a:SDA', 'u:A5 a:SCL', 'd:OUT a:A1'], once('#include <Adafruit_MCP4725.h>\n#include <Adafruit_ADS1X15.h>\nAdafruit_MCP4725 dac;\nAdafruit_ADS1015 ads;', `
if (!dac.begin(0x60) || !ads.begin()) { Serial.println("?"); return; }
dac.setVoltage(1024, false); Serial.println(ads.computeVolts(ads.readADC_SingleEnded(1)), 2);
dac.setVoltage(3072, false); Serial.println(ads.computeVolts(ads.readADC_SingleEnded(1)), 2);`)).run(0.5);
    const [low, high] = t.text.split('\n').map(Number) as [number, number];
    expect(Math.abs(low - 1.25)).toBeLessThan(0.02);
    expect(Math.abs(high - 3.75)).toBeLessThan(0.03);
  });
});

describe('current', () => {
  // 5 V over a resistor: the module sits in the wire to plus.
  const load = (d: string, plus: string, minus: string, value = 47): [Record<string, string | [string, { ohms: number }]>, string[]] => [{ u: UNO, d, r: ohms(value) }, [`u:5V d:${plus}`, `d:${minus} r:1`, 'r:2 u:GND2']];
  const i2c = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];

  it('measures with an INA260', () => {
    const [parts, wires] = load('adafruit/ina260-breakout', 'Vin+', 'Vin-');
    const t = new Trial(parts, [...wires, ...i2c], `#include <Adafruit_INA260.h>
Adafruit_INA260 ina260 = Adafruit_INA260();
void setup() {
  Serial.begin(115200);
  if (!ina260.begin()) { Serial.println("Couldn't find INA260 chip"); while (1); }
}
void loop() {
  Serial.print("Current: "); Serial.print(ina260.readCurrent()); Serial.println(" mA");
  Serial.print("Bus Voltage: "); Serial.print(ina260.readBusVoltage()); Serial.println(" mV");
  Serial.print("Power: "); Serial.print(ina260.readPower()); Serial.println(" mW");
  delay(1000);
}`).run(0.9);
    const [mA, mV, mW] = [...t.text.matchAll(/: ([\d.]+)/g)].map((m) => Number(m[1])) as [number, number, number];
    expect(mA).toBeGreaterThan(104);
    expect(mA).toBeLessThan(107);
    expect(mV).toBeGreaterThan(4900);
    expect(mW).toBeGreaterThan(510);
  });

  it('measures three wires with an INA3221', () => {
    const [parts, wires] = load('adafruit/ina3221-breakout', '1+', '1-');
    const t = new Trial({ ...parts, s: ohms(100) }, [...wires, ...i2c, 'u:5V d:3+', 'd:3- s:1', 's:2 u:GND2'], once('#include "Adafruit_INA3221.h"\nAdafruit_INA3221 ina3221;', `
if (!ina3221.begin(0x40, &Wire)) { Serial.println("Failed to find INA3221 chip"); while (1) delay(10); }
ina3221.setAveragingMode(INA3221_AVG_16_SAMPLES);
for (uint8_t i = 0; i < 3; i++) ina3221.setShuntResistance(i, 0.05);
delay(100);
for (uint8_t i = 0; i < 3; i++) { Serial.print(ina3221.getBusVoltage(i), 1); Serial.print(' '); Serial.println(ina3221.getCurrentAmps(i) * 1000, 0); }`)).run(0.9);
    const [one, two, three] = t.text.split('\n').map((l) => l.split(' ').map(Number)) as [number[], number[], number[]];
    expect(one[0]).toBeCloseTo(5, 0);
    expect(Math.abs(one[1]! - 106)).toBeLessThan(2);
    expect(Math.abs(two[1]!)).toBeLessThan(2);
    expect(Math.abs(three[1]! - 50)).toBeLessThan(2);
    const other = new Trial({ ...parts, s: ohms(100) }, [...wires, ...i2c, 'u:5V d:3+', 'd:3- s:1', 's:2 u:GND2'], once('#include "INA3221.h"\nINA3221 INA(0x40);', `
Wire.begin(); if (!INA.begin()) { Serial.println("Could not connect. Fix and Reboot"); }
INA.setShuntR(0, 0.05); INA.setShuntR(2, 0.05); delay(100);
Serial.println(INA.getBusVoltage(2), 1); Serial.println(INA.getCurrent_mA(0), 0); Serial.println(INA.getCurrent_mA(2), 0);`)).run(0.9);
    const [volts, first, last] = other.text.split('\n').map(Number) as [number, number, number];
    expect(volts).toBeCloseTo(5, 0);
    expect(Math.abs(first - 106)).toBeLessThan(2);
    expect(Math.abs(last - 50)).toBeLessThan(2);
  });

  it('measures with an INA226 and says what is wrong', () => {
    const [parts, wires] = load('generic/cjmcu-226', 'IN+', 'IN-');
    const program = (range: string): string => `#include "INA226.h"
INA226 INA(0x40);
void setup() { Serial.begin(115200); Wire.begin(); if (!INA.begin()) { Serial.println("could not connect. Fix and Reboot"); } ${range} }
void loop() { delay(200); Serial.print(INA.getBusVoltage(), 2); Serial.print(' '); Serial.print(INA.getCurrent_mA(), 1); Serial.print(' '); Serial.println(INA.getPower_mW(), 0); }`;
    const t = new Trial(parts, [...wires, ...i2c, 'd:VBS d:IN-'], program('INA.setMaxCurrentShunt(0.8, 0.1);')).run(0.5);
    const [volts, amps, watts] = t.text.split('\n')[1]!.split(' ').map(Number) as [number, number, number];
    expect(Math.abs(volts - 4.99)).toBeLessThan(0.05);
    expect(Math.abs(amps - 106)).toBeLessThan(2);
    expect(Math.abs(watts - 528)).toBeLessThan(15);
    expect(t.notes).toEqual([]);
    // The usual slips: another resistor in the program, and nothing at the pin that measures the voltage.
    const wrong = new Trial(parts, [...wires, ...i2c], program('INA.setMaxCurrentShunt(1, 0.002);')).run(0.5);
    expect(wrong.notes.join(' ')).toMatch(/0\.002 ohm.*0\.1 ohm/);
    expect(wrong.notes.join(' ')).toContain('VBS');
    const none = new Trial(parts, [...wires, ...i2c, 'd:VBS d:IN-'], program('')).run(0.5);
    expect(none.notes.join(' ')).toContain('setMaxCurrentShunt');
  });

  it('works out the step of an INA226 as its library does', () => {
    const [parts, wires] = load('generic/cjmcu-226', 'IN+', 'IN-');
    const t = new Trial(parts, [...wires, ...i2c, 'd:VBS d:IN-'], once('#include "INA226.h"\nINA226 INA(0x40);', `Wire.begin(); INA.begin();
Serial.print(INA.setMaxCurrentShunt(0.8, 0.1)); Serial.print(' '); Serial.println(INA.getCurrentLSB_uA(), 0);
Serial.print(INA.setMaxCurrentShunt(1, 0.002)); Serial.print(' '); Serial.println(INA.getCurrentLSB_uA(), 0);`)).run(0.3);
    expect(t.text.split('\n')).toEqual(['0 50', '0 100']);
  });

  it('measures with the other library for the INA226', () => {
    const [parts, wires] = load('generic/cjmcu-226', 'IN+', 'IN-', 100);
    const t = new Trial(parts, [...wires, ...i2c, 'd:VBS d:IN-'], `#include <Wire.h>
#include <INA226_WE.h>
#define I2C_ADDRESS 0x40
INA226_WE ina226 = INA226_WE(I2C_ADDRESS);
void setup() { Serial.begin(9600); Wire.begin(); ina226.init(); ina226.waitUntilConversionCompleted(); }
void loop() {
  ina226.readAndClearFlags();
  Serial.print(ina226.getShuntVoltage_mV()); Serial.print(' '); Serial.print(ina226.getBusVoltage_V()); Serial.print(' ');
  Serial.print(ina226.getCurrent_mA()); Serial.print(' '); Serial.println(ina226.getBusPower());
  Serial.println(ina226.overflow ? "Overflow! Choose higher current range" : "Values OK - no overflow");
  delay(3000);
}`).run(0.8);
    const [first, second] = t.text.split('\n') as [string, string];
    const [drop, volts, amps, watts] = first.split(' ').map(Number) as [number, number, number, number];
    expect(Math.abs(drop - 5)).toBeLessThan(0.1);
    expect(Math.abs(volts - 5)).toBeLessThan(0.05);
    expect(Math.abs(amps - 50)).toBeLessThan(1);
    expect(Math.abs(watts - 249)).toBeLessThan(6);
    expect(second).toBe('Values OK - no overflow');
  });
});

describe('more pins', () => {
  const chip = ['u:5V m:VDD', 'u:GND1 m:VSS', 'u:5V m:RESET', 'u:GND1 m:A0', 'u:GND1 m:A1', 'u:GND1 m:A2'];
  const pull = { x: ohms(10_000), y: ohms(10_000) };
  const pulls = ['x:1 u:5V', 'x:2 u:A4', 'y:1 u:5V', 'y:2 u:A5'];

  it('lights an LED and reads a button with an MCP23008', () => {
    const t = new Trial(
      { u: UNO, m: 'microchip/mcp23008-e-p', ...pull, r: ohms(330), l: 'generic/led-5mm', b: 'generic/push-button-6mm' },
      [...chip, 'u:A4 m:SDA', 'u:A5 m:SCL', ...pulls, 'm:GP0 r:1', 'r:2 l:A', 'l:K u:GND2', 'm:GP7 b:1', 'b:3 u:GND2'],
      `#include <Adafruit_MCP23X08.h>
Adafruit_MCP23X08 mcp;
void setup() {
  Serial.begin(9600);
  if (!mcp.begin_I2C()) { Serial.println("Error."); while (1); }
  mcp.pinMode(0, OUTPUT); mcp.pinMode(7, INPUT_PULLUP);
}
void loop() { mcp.digitalWrite(0, !mcp.digitalRead(7)); delay(10); }`,
    ).run(0.1);
    expect(t.rig.bench.look().light('l', 'A') ?? 0).toBeLessThan(1e-4);
    t.hold('b', { closed: [0] }).run(0.1);
    expect(t.rig.bench.look().light('l', 'A')).toBeGreaterThan(5e-3);
    expect(t.notes).toEqual([]);
  });

  it('counts on the LEDs of an MCP23S17 with plain SPI and with begin_SPI', () => {
    const wires = [...chip, 'u:D13 m:SCK', 'u:D11 m:SI', 'u:D12 m:SO', 'u:D10 m:CS'];
    const plain = new Trial({ u: UNO, m: 'microchip/mcp23s17-e-sp' }, [...wires, 'u:5V m:GPB0', ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `u:D${i + 2} m:GPA${i}`)], `#include <SPI.h>
void put(byte reg, byte value) { digitalWrite(10, LOW); SPI.transfer(0x40); SPI.transfer(reg); SPI.transfer(value); digitalWrite(10, HIGH); }
byte get(byte reg) { digitalWrite(10, LOW); SPI.transfer(0x41); SPI.transfer(reg); byte v = SPI.transfer(0); digitalWrite(10, HIGH); return v; }
void setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); put(0x00, 0x00); put(0x12, 0xA5); Serial.println(get(0x12), HEX); Serial.println(get(0x13) & 1); Serial.println(get(0x01), HEX); }
void loop() {}`).run(0.1);
    expect(plain.text).toBe('A5\n1\nFF');
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => ((plain.rig.bench.probe('m', `GPA${i}`, 'VSS') ?? 0) > 2.5 ? 1 : 0)).join('')).toBe('10100101');
    const library = new Trial({ u: UNO, m: 'microchip/mcp23s17-e-sp' }, [...wires, 'm:GPB0 u:A0'], once('#include <Adafruit_MCP23X17.h>\nAdafruit_MCP23X17 mcp;', `
if (!mcp.begin_SPI(10)) { Serial.println("Error."); while (1); }
mcp.pinMode(8, OUTPUT); mcp.digitalWrite(8, HIGH); mcp.pinMode(0, INPUT_PULLUP); Serial.println(mcp.digitalRead(0));`)).run(0.1);
    expect(library.text).toBe('1');
    expect(library.rig.bench.probe('m', 'GPB0', 'VSS')).toBeGreaterThan(4.5);
  });

  const HUB = 'adafruit/tca9548a-breakout';
  const hub = ['u:5V h:VIN', 'u:GND1 h:GND', 'u:A4 h:SDA', 'u:A5 h:SCL'];
  const at = (part: string, channel: number): string[] => [`u:5V ${part}:VIN`, `u:GND2 ${part}:GND`, `h:SD${channel} ${part}:SDA`, `h:SC${channel} ${part}:SCL`];
  const two = { u: UNO, h: HUB, p: 'adafruit/mcp4725-breakout', q: 'adafruit/mcp4725-breakout' };

  it('talks to two equal modules behind two channels of a TCA9548A', () => {
    const t = new Trial(two, [...hub, ...at('p', 2), ...at('q', 7), 'p:VOUT u:A0', 'q:VOUT u:A1'], once('#include <Wire.h>\n#include <Adafruit_MCP4725.h>\nAdafruit_MCP4725 a, b;\nvoid tcaselect(uint8_t i) { if (i > 7) return; Wire.beginTransmission(0x70); Wire.write(1 << i); Wire.endTransmission(); }', `
Wire.begin();
tcaselect(2); a.begin(0x62); a.setVoltage(1024, false);
tcaselect(7); b.begin(0x62); b.setVoltage(3072, false);
for (uint8_t t = 0; t < 8; t++) {
  tcaselect(t); Serial.print("TCA Port #"); Serial.print(t); Serial.print(":");
  for (uint8_t addr = 0; addr <= 127; addr++) { if (addr == 0x70) continue; Wire.beginTransmission(addr); if (!Wire.endTransmission()) { Serial.print(" 0x"); Serial.print(addr, HEX); } }
  Serial.println();
}`)).run(1.5);
    expect(t.text.split('\n').filter((l) => l.includes('0x'))).toEqual(['TCA Port #2: 0x62', 'TCA Port #7: 0x62']);
    expect(t.rig.bench.probe('p', 'VOUT', 'GND')).toBeCloseTo(1.25, 1);
    expect(t.rig.bench.probe('q', 'VOUT', 'GND')).toBeCloseTo(3.75, 1);
    expect(t.notes).toEqual([]);
  });

  it('says that the channel of a sensor is closed', () => {
    const t = new Trial(two, [...hub, ...at('p', 2)], once('#include <Wire.h>\n#include <Adafruit_MCP4725.h>\nAdafruit_MCP4725 a;', 'Serial.println(a.begin(0x62));')).run(0.2);
    expect(t.text).toBe('0');
    expect(t.notes.join()).toMatch(/multiplexer/);
    const library = new Trial(two, [...hub, ...at('p', 2)], once('#include "TCA9548A.h"\n#include <Wire.h>\nTCA9548A I2CMux;', 'I2CMux.begin(Wire); I2CMux.closeAll(); I2CMux.openChannel(2); Wire.beginTransmission(0x62); Serial.println(Wire.endTransmission()); I2CMux.closeChannel(2); Wire.beginTransmission(0x62); Serial.println(Wire.endTransmission());')).run(0.2);
    expect(library.text).toBe('0\n2');
  });

  it('talks to two equal clocks behind other makes of the switch', () => {
    const pins = { 'generic/tca9548a-module': ['VIN', 'SD', 'SC', '5V'], 'sparkfun/qwiic-mux': ['3V3', 'SDA', 'SCL', '3V3'] } as const;
    for (const [part, [plus, data, clock, feed]] of Object.entries(pins)) {
      const wires = [`u:${feed} m:${plus}`, 'u:GND1 m:GND', 'u:A4 m:SDA', 'u:A5 m:SCL'];
      const one = (id: string, n: number): string[] => [`u:3V3 ${id}:VIN`, `u:GND2 ${id}:GND`, `m:${data}${n} ${id}:SDA`, `m:${clock}${n} ${id}:SCL`];
      const t = new Trial({ u: UNO, m: part, a: 'adafruit/mcp4725-breakout', b: 'adafruit/mcp4725-breakout' }, [...wires, ...one('a', 0), ...one('b', 7), 'a:VOUT u:A0', 'b:VOUT u:A1'], once('#include <Wire.h>\n#include <Adafruit_MCP4725.h>\nAdafruit_MCP4725 dac;\nvoid tcaselect(uint8_t i) { if (i > 7) return; Wire.beginTransmission(0x70); Wire.write(1 << i); Wire.endTransmission(); }', `
Wire.begin();
Serial.println(dac.begin(0x62));
tcaselect(0); Serial.println(dac.begin(0x62)); dac.setVoltage(1000, false);
tcaselect(7); dac.setVoltage(3000, false);
tcaselect(3); Serial.println(dac.begin(0x62));
Serial.println(analogRead(A0)); Serial.println(analogRead(A1));`)).run(0.3);
      const [before, open, shut, low, high] = t.text.split('\n').map(Number) as [number, number, number, number, number];
      expect([before, open, shut]).toEqual([0, 1, 0]);
      expect(Math.abs(low - (1000 / 4096) * (3.3 / 5) * 1023)).toBeLessThan(5);
      expect(Math.abs(high - (3000 / 4096) * (3.3 / 5) * 1023)).toBeLessThan(5);
    }
  });

  it('opens channels with the other libraries for the switch', () => {
    const parts = { u: UNO, m: 'sparkfun/qwiic-mux', a: 'adafruit/mcp4725-breakout' };
    const wires = ['u:3V3 m:3V3', 'u:GND1 m:GND', 'u:A4 m:SDA', 'u:A5 m:SCL', 'u:3V3 a:VIN', 'u:GND2 a:GND', 'm:SDA5 a:SDA', 'm:SCL5 a:SCL'];
    expect(new Trial(parts, wires, once('#include "TCA9548.h"\nTCA9548 mux(0x70);', 'Wire.begin(); Serial.println(mux.begin()); Serial.println(mux.isConnected(0x62)); Serial.println(mux.find(0x62)); Serial.println(mux.selectChannel(5)); Serial.println(mux.isConnected(0x62)); Serial.println(mux.getChannelMask());')).run(0.2).text).toBe('1\n0\n32\n1\n1\n32');
    expect(new Trial(parts, wires, once('#include <Wire.h>\n#include <SparkFun_I2C_Mux_Arduino_Library.h>\nQWIICMUX myMux;', `
Wire.begin();
if (myMux.begin() == false) { Serial.println("Mux not detected. Freezing..."); while (1); }
myMux.setPort(5); Serial.println(myMux.getPort());
Wire.beginTransmission(0x62); Serial.println(Wire.endTransmission());
myMux.disablePort(5); Serial.println(myMux.getPortState());
Wire.beginTransmission(0x62); Serial.println(Wire.endTransmission());`)).run(0.2).text).toBe('5\n0\n0\n2');
  });

  it('works with the older library for the MCP23008', () => {
    const wires = ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:5V d:RESET', ...['A0', 'A1', 'A2'].map((p) => `u:GND2 d:${p}`), 'u:A4 d:SDA', 'u:A5 d:SCL', 'r:1 u:5V', 'r:2 d:SDA', 's:1 u:5V', 's:2 d:SCL', 'd:GP0 u:D7', 'u:GND3 d:GP1'];
    const t = new Trial({ u: UNO, d: 'microchip/mcp23008-e-p', r: ohms(10_000), s: ohms(10_000) }, wires, once('#include <Wire.h>\n#include "Adafruit_MCP23008.h"\nAdafruit_MCP23008 mcp;', `
mcp.begin(); mcp.pinMode(0, OUTPUT); mcp.pinMode(1, INPUT); mcp.pullUp(1, HIGH); mcp.pinMode(2, INPUT); mcp.pullUp(2, HIGH);
mcp.digitalWrite(0, HIGH); Serial.println(digitalRead(7)); mcp.digitalWrite(0, LOW); Serial.println(digitalRead(7));
Serial.println(mcp.digitalRead(1)); Serial.println(mcp.digitalRead(2));`)).run(0.2);
    expect(t.text).toBe('1\n0\n0\n1');
  });
});

describe('chips made of gates on SPI', () => {
  it('a 74HC595 takes the bits of SPI.transfer', () => {
    const t = new Trial({ u: UNO, s: 'texas-instruments/sn74hc595n', a: ohms(1000), b: ohms(1000) }, ['u:5V s:VCC', 's:SRCLR u:5V', 'u:GND1 s:GND', 's:OE u:GND2', 'u:D13 s:SRCLK', 'u:D11 s:SER', 'u:D10 s:RCLK', 's:QA a:1', 's:QH b:1', 'a:2 u:GND3', 'b:2 u:GND3'], once('#include <SPI.h>', 'SPI.begin(); digitalWrite(10, LOW); SPI.transfer(0x80); digitalWrite(10, HIGH);')).run(0.05);
    expect(['a', 'b'].map((uid) => Math.abs(t.rig.bench.look().amps(uid, '1')) > 0.003)).toEqual([false, true]);
  });
  it('and a part that takes whole bytes on the same wires gets them once', () => {
    const t = new Trial({ u: UNO, m: 'generic/max7219-8x8', s: 'texas-instruments/sn74hc595n', b: ohms(1000) }, ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D11 m:DIN', 'u:D13 m:CLK', 'u:D9 m:CS', 'u:5V s:VCC', 's:SRCLR u:5V', 'u:GND1 s:GND', 's:OE u:GND2', 'u:D13 s:SRCLK', 'u:D11 s:SER', 'u:D10 s:RCLK', 's:QH b:1', 'b:2 u:GND3'], `#include <SPI.h>
void send(byte place, byte value) { digitalWrite(9, LOW); SPI.transfer(place); SPI.transfer(value); digitalWrite(9, HIGH); }
void setup() { pinMode(9, OUTPUT); digitalWrite(9, HIGH); SPI.begin(); send(0x0F, 0); send(0x0C, 1); send(0x0B, 7); send(0x0A, 15); for (int r = 1; r < 9; r++) send(r, 0); send(1, 0x80); digitalWrite(10, LOW); digitalWrite(10, HIGH); }
void loop() {}`).run(0.1);
    const on = Array.from({ length: 64 }, (_, i) => t.rig.wiring.device('m')!.light(`${i >> 3},${i & 7}`)?.level ?? 0).filter((v) => v > 0);
    expect([on.length, Math.abs(t.rig.bench.look().amps('b', '1')) > 0.003]).toEqual([1, true]);
  });
  // It goes on with the rising edge, so in the modes 1 and 2 the first bit is gone before the board reads, as on a real one.
  it.each([['MSBFIRST', 0, '10001101'], ['MSBFIRST', 3, '10001101'], ['LSBFIRST', 0, '10110001'], ['MSBFIRST', 1, '11010']])('a 74HC165 gives its inputs, %s in mode %i', (order, mode, text) => {
    const t = new Trial({ u: UNO, s: 'texas-instruments/sn74hc165n' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D13 s:CLK', 'u:D12 s:QH', 'u:D10 s:SH/LD', 's:CLK INH u:GND2', 's:SER u:GND2', ...['A', 'C', 'D', 'H'].map((p) => `s:${p} s:VCC`), ...['B', 'E', 'F', 'G'].map((p) => `s:${p} s:GND`)], once('#include <SPI.h>', `SPI.begin(); SPI.beginTransaction(SPISettings(1000000, ${order}, SPI_MODE${mode})); digitalWrite(10, LOW); digitalWrite(10, HIGH); Serial.print(SPI.transfer(0), BIN);`)).run(0.05);
    expect(t.text).toBe(text);
  });
});

describe('potentiometers', () => {
  it('turns an MCP4131 with plain SPI', () => {
    const t = new Trial({ u: UNO, d: 'microchip/mcp4131-103e-p' }, ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:D10 d:CS', 'u:D13 d:SCK', 'u:D11 d:SDI', 'u:5V d:P0A', 'u:GND1 d:P0B', 'd:P0W u:A0'], `#include <SPI.h>
int CS = 10;
int digitalPotWrite(int value) { digitalWrite(CS, LOW); SPI.transfer(0x00); SPI.transfer(value); digitalWrite(CS, HIGH); }
void one(byte order) { digitalWrite(CS, LOW); SPI.transfer(order); digitalWrite(CS, HIGH); }
void setup() {
  Serial.begin(9600); pinMode(CS, OUTPUT); digitalWrite(CS, HIGH); SPI.begin();
  Serial.println(analogRead(A0));
  for (int i = 0; i <= 128; i += 32) { digitalPotWrite(i); delay(10); Serial.println(analogRead(A0)); }
  one(0x08); delay(10); Serial.println(analogRead(A0));
  one(0x04); one(0x04); delay(10); Serial.println(analogRead(A0));
}
void loop() {}`).run(0.3);
    const seen = t.text.split('\n').map(Number);
    [512, 0, 256, 512, 768, 1023, 1015, 1023].forEach((v, i) => expect(Math.abs(seen[i]! - v)).toBeLessThanOrEqual(2));
  });

  it('turns the older MCP41010 with its own first byte', () => {
    const t = new Trial({ u: UNO, d: 'microchip/mcp41010-i-p' }, ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:D10 d:CS', 'u:D13 d:SCK', 'u:D11 d:SI', 'u:5V d:PA0', 'u:GND2 d:PB0', 'd:PW0 u:A0'], `#include <SPI.h>
const int CS_PIN = 10;
void MCP41010Write(byte value) { digitalWrite(CS_PIN, LOW); SPI.transfer(B00010001); SPI.transfer(value); digitalWrite(CS_PIN, HIGH); }
void setup() {
  Serial.begin(9600); pinMode(CS_PIN, OUTPUT); digitalWrite(CS_PIN, HIGH); SPI.begin();
  Serial.println(analogRead(A0));
  for (int v = 0; v < 256; v += 85) { MCP41010Write(v); delay(1); Serial.println(analogRead(A0)); }
}
void loop() {}`).run(0.3);
    const read = t.text.split('\n').map(Number);
    [512, 0, 340, 680, 1020].forEach((want, k) => expect(Math.abs(read[k]! - want)).toBeLessThan(5));
  });

  it('lets an MCP41010 act only when CS goes up, and switches it off', () => {
    const t = new Trial({ u: UNO, d: 'microchip/mcp41010-i-p' }, ['u:5V d:VDD', 'u:GND1 d:VSS', 'u:D10 d:CS', 'u:D13 d:SCK', 'u:D11 d:SI', 'u:5V d:PA0', 'u:GND2 d:PB0', 'd:PW0 u:A0'], once('#include <SPI.h>', `
pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin();
digitalWrite(10, LOW); SPI.transfer(0x11); SPI.transfer(0); Serial.println(analogRead(A0)); digitalWrite(10, HIGH); Serial.println(analogRead(A0));
digitalWrite(10, LOW); SPI.transfer(0x11); SPI.transfer(192); digitalWrite(10, HIGH); Serial.println(analogRead(A0));
digitalWrite(10, LOW); SPI.transfer(0x21); SPI.transfer(0); digitalWrite(10, HIGH); Serial.println(analogRead(A0));`)).run(0.3);
    const read = t.text.split('\n').map(Number);
    [512, 0, 768, 0].forEach((want, k) => expect(Math.abs(read[k]! - want)).toBeLessThan(5));
  });

  const slider = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D2 d:INC', 'u:D3 d:U/D', 'u:D4 d:CS', 'u:5V d:VH', 'u:GND2 d:VL', 'd:VW u:A0'];
  it('steps an X9C103 with plain pins and keeps the stored place', () => {
    const t = new Trial({ u: UNO, d: 'generic/x9c103s-module' }, slider, `#define INC 2
#define UD 3
#define CS 4
void move(bool up, int steps) { digitalWrite(UD, up); digitalWrite(CS, LOW); for (int i = 0; i < steps; i++) { digitalWrite(INC, LOW); delayMicroseconds(2); digitalWrite(INC, HIGH); delayMicroseconds(2); } }
void setup() {
  Serial.begin(9600); digitalWrite(CS, HIGH); pinMode(CS, OUTPUT); digitalWrite(INC, HIGH); pinMode(INC, OUTPUT); pinMode(UD, OUTPUT);
  delay(5); Serial.println(analogRead(A0));
  if (analogRead(A0) > 600) return;
  move(false, 100); delay(1); Serial.println(analogRead(A0));
  move(true, 66); delay(1); Serial.println(analogRead(A0));
  digitalWrite(CS, HIGH); delay(20);
}
void loop() {}`).run(0.3);
    const [, bottom, up] = t.text.split('\n').map(Number) as [number, number, number];
    expect(bottom).toBeLessThan(3);
    expect(Math.abs(up - 682)).toBeLessThan(4);
    const full = power(t, false);
    t.run(0.05);
    power(t, true, full);
    t.board.reset();
    t.run(0.3);
    expect(Math.abs(Number(t.text.split('\n').at(-1)) - 682)).toBeLessThan(4);
  });

  it('turns an X9C103 with its library', () => {
    const chip = slider.map((w) => w.replace('d:GND', 'd:VSS'));
    const program = (begin: string, forced: string): string => once('#include "X9C10X.h"\nX9C103 pot;', `${begin} pot.setPosition(0${forced}); delay(1); Serial.println(analogRead(A0)); for (int i = 0; i < 33; i++) pot.incr(); delay(1); Serial.println(analogRead(A0)); Serial.println(pot.getPosition()); Serial.println(pot.getOhm());`);
    const t = new Trial({ u: UNO, d: 'generic/x9c103s-module' }, slider, program('pot.begin(2, 3, 4);', ', true')).run(0.3);
    const [zero, third, place, value] = t.text.split('\n').map(Number) as [number, number, number, number];
    expect(zero).toBeLessThan(3);
    expect(Math.abs(third - 341)).toBeLessThan(4);
    expect([place, value]).toEqual([33, 3333]);
    expect(t.notes).toEqual([]);
    expect(new Trial({ u: UNO, d: 'renesas/x9c103p' }, chip, program('pot.begin(2, 3, 4);', ', true')).run(0.3).text).toBe(t.text);
    expect(new Trial({ u: UNO, d: 'generic/x9c103s-module' }, slider, program('', '')).run(0.3).notes.join(' ')).toContain('.begin(INC, U/D, CS);');
  });
});

describe('waves', () => {
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D11 d:DAT', 'u:D13 d:CLK', 'u:D10 d:FNC', 'd:OUT u:A0'];
  /** Lowest and highest of many looks at the output. */
  const LOOK = 'void look() { int low = 1023, high = 0; for (int i = 0; i < 400; i++) { int v = analogRead(A0); low = min(low, v); high = max(high, v); } Serial.print(low); Serial.print(\' \'); Serial.println(high); }';

  it('makes waves with an AD9833 and plain SPI', () => {
    const t = new Trial({ u: UNO, d: 'generic/ad9833-module' }, wires, `#include <SPI.h>
const int FSYNC = 10;
const float refFreq = 25000000.0;
void WriteRegister(int dat) { digitalWrite(FSYNC, LOW); delayMicroseconds(10); SPI.transfer(highByte(dat)); SPI.transfer(lowByte(dat)); digitalWrite(FSYNC, HIGH); }
void AD9833setFrequency(long frequency, int Waveform) {
  long FreqWord = (frequency * pow(2, 28)) / refFreq;
  int MSB = (int)((FreqWord & 0xFFFC000) >> 14); int LSB = (int)(FreqWord & 0x3FFF);
  LSB |= 0x4000; MSB |= 0x4000;
  WriteRegister(0x2100); WriteRegister(LSB); WriteRegister(MSB); WriteRegister(0xC000); WriteRegister(Waveform);
}
${LOOK}
void setup() {
  Serial.begin(115200); SPI.begin(); pinMode(FSYNC, OUTPUT); digitalWrite(FSYNC, HIGH);
  SPI.setDataMode(SPI_MODE2);
  WriteRegister(0x100); delay(10);
  AD9833setFrequency(100, 0x2000); look();
  AD9833setFrequency(100, 0x2002); look();
  AD9833setFrequency(100, 0x2028); look();
}
void loop() {}`).run(0.6);
    const [sine, triangle, square] = t.text.split('\n').map((l) => l.split(' ').map(Number)) as [number[], number[], number[]];
    // 0.038 V and 0.65 V in steps of 4.9 mV
    for (const wave of [sine, triangle]) {
      expect(Math.abs(wave[0]! - 8)).toBeLessThan(4);
      expect(Math.abs(wave[1]! - 133)).toBeLessThan(4);
    }
    expect(square[0]).toBeLessThan(5);
    expect(square[1]).toBeGreaterThan(1015);
  });

  it('makes waves with its library', () => {
    const program = (begin: string, hertz: string): string => `#include <MD_AD9833.h>
#include <SPI.h>
MD_AD9833 AD(10);
${LOOK}
void setup() { Serial.begin(115200); ${begin} AD.setFrequency(MD_AD9833::CHAN_0, ${hertz}); AD.setMode(MD_AD9833::MODE_SQUARE1); look(); AD.setMode(MD_AD9833::MODE_SINE); look(); AD.setMode(MD_AD9833::MODE_OFF); delay(1); look(); Serial.println(AD.getFrequency(MD_AD9833::CHAN_0)); }
void loop() {}`;
    const t = new Trial({ u: UNO, d: 'generic/ad9833-module' }, wires, program('AD.begin();', '500')).run(0.6);
    const [square, sine, off, hertz] = t.text.split('\n').map((l) => l.split(' ').map(Number)) as [number[], number[], number[], number[]];
    expect(square[1]).toBeGreaterThan(1015);
    expect(Math.abs(sine[1]! - 133)).toBeLessThan(4);
    expect(off[1]! - off[0]!).toBeLessThan(3);
    expect(hertz).toEqual([500]);
    expect(t.notes).toEqual([]);
    expect(new Trial({ u: UNO, d: 'generic/ad9833-module' }, wires, program('', '500')).run(0.3).notes.join(' ')).toContain('.begin();');
  });
});

describe('memories', () => {
  it('erases, writes and reads a W25Q64 with plain SPI', () => {
    const t = new Trial({ u: ESP, d: 'generic/w25q64-module' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:CLK', 'u:GPIO19 d:DO', 'u:GPIO23 d:DI', 'u:GPIO5 d:CS'], `#include <SPI.h>
#define CS 5
void order(byte b) { digitalWrite(CS, LOW); SPI.transfer(b); digitalWrite(CS, HIGH); }
void place(byte what, long at) { digitalWrite(CS, LOW); SPI.transfer(what); SPI.transfer(at >> 16); SPI.transfer(at >> 8); SPI.transfer(at); }
int ready() { int n = 0; digitalWrite(CS, LOW); SPI.transfer(0x05); while (SPI.transfer(0) & 1) n++; digitalWrite(CS, HIGH); return n; }
void show(long at) { place(0x03, at); for (int i = 0; i < 4; i++) { Serial.print(SPI.transfer(0), HEX); Serial.print(' '); } digitalWrite(CS, HIGH); Serial.println(); }
void put(long at, byte a, byte b) { place(0x02, at); SPI.transfer(a); SPI.transfer(b); digitalWrite(CS, HIGH); ready(); }
void setup() {
  Serial.begin(115200); pinMode(CS, OUTPUT); digitalWrite(CS, HIGH); SPI.begin(); SPI.beginTransaction(SPISettings(8000000, MSBFIRST, SPI_MODE0));
  digitalWrite(CS, LOW); SPI.transfer(0x9F); byte a = SPI.transfer(0), b = SPI.transfer(0), c = SPI.transfer(0); digitalWrite(CS, HIGH);
  Serial.print(a, HEX); Serial.print(b, HEX); Serial.println(c, HEX);
  show(0x1000);
  put(0x1000, 0x12, 0x34); show(0x1000);
  order(0x06); put(0x1000, 0x12, 0x34); show(0x1000);
  order(0x06); put(0x1000, 0xF0, 0xFF); show(0x1000);
  order(0x06); place(0x20, 0x1000); digitalWrite(CS, HIGH); long from = millis(); ready(); Serial.println(millis() - from); show(0x1000);
}
void loop() {}`).run(1);
    // Nothing is written without the order 0x06, and a page that is not empty only loses more bits.
    const lines = t.text.split('\n').map((l) => l.trim());
    expect(lines.filter((_, k) => k !== 5)).toEqual(['EF4017', 'FF FF FF FF', 'FF FF FF FF', '12 34 FF FF', '10 34 FF FF', 'FF FF FF FF']);
    expect(Number(lines[5])).toBeGreaterThan(20);
  });

  it('names the usual mistakes with a W25Q64', () => {
    const flash = (body: string) => new Trial({ u: PICO, d: 'generic/w25q64-module' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GP18 d:CLK', 'u:GP16 d:DO', 'u:GP19 d:DI', 'u:GP17 d:CS'], once(`#include <SPI.h>
void order(byte b) { digitalWrite(17, LOW); SPI.transfer(b); digitalWrite(17, HIGH); }
void put(byte v) { digitalWrite(17, LOW); SPI.transfer(2); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0); SPI.transfer(v); digitalWrite(17, HIGH); }
void clear() { digitalWrite(17, LOW); SPI.transfer(0x20); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0); digitalWrite(17, HIGH); }
void show() { digitalWrite(17, LOW); SPI.transfer(3); SPI.transfer(0); SPI.transfer(0); SPI.transfer(0); Serial.println(SPI.transfer(0)); digitalWrite(17, HIGH); }`, `
pinMode(17, OUTPUT); digitalWrite(17, HIGH); SPI.begin(); ${body}`)).run(0.6);
    const right = flash('order(6); clear(); delay(100); order(6); put(85); delay(2); show();');
    expect(right.text).toBe('85');
    expect(right.notes).toEqual([]);
    expect(flash('put(85); delay(2); show();').notes.join(' ')).toContain('0x06');
    const over = flash('order(6); put(85); delay(2); order(6); put(15); delay(2); show();');
    expect(over.text).toBe('5');
    expect(over.notes.join(' ')).toContain('0x20');
    const hasty = flash('order(6); clear(); order(6); put(85); delay(100); show();');
    expect(hasty.text).toBe('255');
    expect(hasty.notes.join(' ')).toContain('still busy');
  });

  it('keeps text in a W25Q64 with SPIMemory and without power', () => {
    const wires = ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GPIO18 d:CLK', 'u:GPIO19 d:DO', 'u:GPIO23 d:DI', 'u:GPIO5 d:CS'];
    const t = new Trial({ u: ESP, d: 'generic/w25q64-module' }, wires, once('#include <SPIMemory.h>\nSPIFlash flash(5);', `
flash.begin(); Serial.println(flash.getCapacity());
Serial.println(flash.readByte(100));
Serial.println(flash.writeByte(100, 42)); Serial.println(flash.readByte(100));
Serial.println(flash.writeByte(100, 7));
Serial.println(flash.eraseSector(100)); Serial.println(flash.writeByte(100, 7)); Serial.println(flash.readByte(100));
String s = "merhaba"; flash.writeStr(200, s); String back; flash.readStr(200, back); Serial.println(back);`)).run(1);
    expect(t.text).toBe('8388608\n255\n1\n42\n0\n1\n1\n7\nmerhaba');
    expect(t.notes.join(' ')).toContain('eraseSector(100)');
    const later = new Trial({ u: ESP, d: 'generic/w25q64-module' }, wires, once('#include <SPIMemory.h>\nSPIFlash flash(5);', 'flash.begin(); String back; flash.readStr(200, back); Serial.println(back); Serial.println(flash.readByte(100));'));
    keepStored(t.rig, later.rig);
    expect(later.run(0.5).text).toBe('merhaba\n7');
    expect(new Trial({ u: ESP, d: 'generic/w25q64-module' }, wires, once('#include <SPIMemory.h>\nSPIFlash flash(5);', 'Serial.println(flash.readByte(0));')).run(0.5).notes.join(' ')).toContain('.begin();');
  });

  it('logs with a W25Q64 and a level shifter on an Uno', () => {
    const t = new Trial({ u: UNO, d: 'adafruit/w25q64-breakout' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D13 d:SCK', 'u:D12 d:MISO', 'u:D11 d:MOSI', 'u:D10 d:CS'], `#include <SPIMemory.h>
SPIFlash flash(10);
struct Reading { float volts; int number; };
void setup() {
  Serial.begin(9600); flash.begin(); flash.eraseSector(0);
  for (int i = 0; i < 3; i++) { Reading r = { i * 1.5, i }; flash.writeAnything(i * sizeof(Reading), r); }
  for (int i = 0; i < 3; i++) { Reading r; flash.readAnything(i * sizeof(Reading), r); Serial.print(r.number); Serial.print(' '); Serial.println(r.volts); }
}
void loop() {}`).run(1);
    expect(t.text).toBe('0 0.00\n1 1.50\n2 3.00');
    expect(t.notes).toEqual([]);
  });

  it('uses the other library for the W25Q64 on a Pico', () => {
    const t = new Trial({ u: PICO, d: 'generic/w25q64-module' }, ['u:3V3 d:VCC', 'u:GND1 d:GND', 'u:GP18 d:CLK', 'u:GP16 d:DO', 'u:GP19 d:DI', 'u:GP17 d:CS'], once('#include <SPI.h>\n#include <SparkFun_SPI_SerialFlash.h>\nSFE_SPI_FLASH myFlash;', `
if (myFlash.begin(17) == false) { Serial.println(F("SPI Flash not detected. Check wiring. Maybe you need to pull up WP/IO2 and HOLD/IO3? Freezing...")); while (1); }
Serial.println(myFlash.getJEDEC(), HEX);
myFlash.writeByte(7, 0x42); myFlash.blockingBusyWait(); Serial.println(myFlash.readByte(7), HEX);`)).run(0.6);
    expect(t.text).toBe('EF4017\n42');
  });

  it('writes an FRAM and does not lose it', () => {
    const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
    const START = `#include <Wire.h>
#include "Adafruit_FRAM_I2C.h"
Adafruit_FRAM_I2C fram = Adafruit_FRAM_I2C();
void setup() {
  Serial.begin(9600);
  if (fram.begin()) { Serial.println("Found I2C FRAM"); } else { Serial.println("I2C FRAM not identified ... check your connections?"); while (1); }
  uint8_t test = fram.read(0x0);
  Serial.print("Restarted "); Serial.print(test); Serial.println(" times");
  fram.write(0x0, test + 1);
  uint16_t maker, product; fram.getDeviceID(&maker, &product); Serial.print(maker, HEX); Serial.print(' '); Serial.println(product, HEX);
  Serial.println(fram.read(0x0));
}
void loop() {}`;
    const t = new Trial({ u: UNO, d: 'adafruit/fram-i2c-breakout' }, wires, START).run(0.2);
    const first = Number(/Restarted (\d+)/.exec(t.text)![1]);
    expect(t.text).toBe(`Found I2C FRAM\nRestarted ${first} times\nA 510\n${(first + 1) % 256}`);
    const later = new Trial({ u: UNO, d: 'adafruit/fram-i2c-breakout' }, wires, START);
    keepStored(t.rig, later.rig);
    expect(later.run(0.2).text).toContain(`Restarted ${(first + 1) % 256} times`);
    // With WP at plus nothing is written any more.
    const shut = new Trial({ u: UNO, d: 'adafruit/fram-i2c-breakout' }, [...wires, 'u:5V d:WP'], START).run(0.2);
    expect(shut.text.split('\n').at(-1)).toBe(/Restarted (\d+)/.exec(shut.text)![1]);
  });
});
