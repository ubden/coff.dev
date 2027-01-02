import { describe, expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { load, made } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

const UNO = { u: 'arduino/uno-r3' };
/** A memory with two wires on an Uno, with a resistor on each of them. */
const wired = (chip: string, legs: string, protect = 'u:GND1') =>
  new Trial(
    { ...UNO, m: chip, r1: ['generic/resistor', { ohms: 4700 }], r2: ['generic/resistor', { ohms: 4700 }] },
    ['u:5V m:VCC', 'u:GND1 m:VSS', `${protect} m:WP`, 'u:A4 m:SDA', 'u:A5 m:SCL', 'm:SDA r1:1', 'r1:2 u:5V', 'm:SCL r2:1', 'r2:2 u:5V', ...['A0', 'A1', 'A2'].map((a, i) => `${legs[i] === '1' ? 'u:5V' : 'u:GND1'} m:${a}`)],
    SOURCE.get(chip) ?? '',
  );
const SOURCE = new Map<string, string>();
const run = (chip: string, source: string, legs = '000', protect?: string): string => {
  SOURCE.set(chip, source);
  return wired(chip, legs, protect).run(0.6).text;
};

/** A program that writes `text` at a place and reads it back from another. */
const wide = (address: string, place: number, text: string, from = place, count = text.length) => `
#include <Wire.h>
void setup() {
  Serial.begin(9600); Wire.begin();
  Wire.beginTransmission(${address}); Wire.write(${place} >> 8); Wire.write(${place} & 255); Wire.print("${text}");
  Serial.print(Wire.endTransmission());
  Wire.beginTransmission(${address}); Serial.print(Wire.endTransmission());
  delay(6);
  Wire.beginTransmission(${address}); Wire.write(${from} >> 8); Wire.write(${from} & 255); Serial.print(Wire.endTransmission());
  Serial.print(" ");
  Wire.requestFrom(${address}, ${count});
  while (Wire.available()) { int c = Wire.read(); if (c == 255) Serial.print('.'); else Serial.print((char)c); }
}
void loop() {}`;
/** The same for a chip whose places have only one byte. */
const small = (address: string, place: number, text: string, readAt = address, from = place, count = text.length) => `
#include <Wire.h>
void setup() {
  Serial.begin(9600); Wire.begin();
  Wire.beginTransmission(${address}); Wire.write(${place}); Wire.print("${text}"); Serial.print(Wire.endTransmission());
  delay(6);
  Wire.beginTransmission(${readAt}); Wire.write(${from}); Serial.print(Wire.endTransmission());
  Serial.print(" ");
  Wire.requestFrom(${readAt}, ${count});
  while (Wire.available()) { int c = Wire.read(); if (c == 255) Serial.print('.'); else Serial.print((char)c); }
}
void loop() {}`;

describe('memories with two wires', () => {
  it('keep what was written, refuse while they store, and choose their address with three legs', () => {
    expect(run('microchip/24lc64', wide('0x50', 100, 'merhaba'))).toBe('020 merhaba');
    expect(run('microchip/24lc64', wide('0x55', 100, 'merhaba'), '101')).toBe('020 merhaba');
    expect(run('microchip/24lc64', wide('0x50', 100, 'merhaba'), '101')).toBe('222');
  });
  it('wrap around at the end of their page: 32 places in the small ones, 128 in the large one', () => {
    expect(run('microchip/24lc32a', wide('0x50', 30, 'abcd', 28, 6))).toBe('020 ..ab..');
    expect(run('microchip/24lc32a', wide('0x50', 30, 'abcd', 0, 3))).toBe('020 cd.');
    expect(run('microchip/24lc512', wide('0x50', 30, 'abcd', 28, 6))).toBe('020 ..abcd');
    expect(run('microchip/24lc512', wide('0x50', 126, 'abcd', 0, 3))).toBe('020 cd.');
  });
  it('have as many places as their name says and begin anew after the last one', () => {
    expect(run('microchip/24lc32a', wide('0x50', 4096 + 5, 'x', 5, 1))).toBe('020 x');
    expect(run('microchip/24lc64', wide('0x50', 4096 + 5, 'x', 5, 1))).toBe('020 .');
    expect(run('microchip/24lc512', wide('0x50', 40000, 'x', 7232, 1))).toBe('020 .');
    expect(run('microchip/24lc512', wide('0x50', 40000, 'x'))).toBe('020 x');
  });
  it('stay as they are while WP is at plus', () => {
    expect(run('microchip/24lc64', wide('0x50', 1, 'x'), '000', 'u:5V')).toBe('000 .');
  });
  it('of 256 places need one byte for the place and answer at eight addresses', () => {
    expect(run('microchip/24lc02', small('0x50', 3, 'ab'))).toBe('00 ab');
    expect(run('microchip/24lc02', small('0x50', 3, 'ab', '0x57'))).toBe('00 ab');
    expect(run('microchip/24lc02', small('0x50', 6, 'abcd', '0x50', 0, 8))).toBe('00 cd....ab');
  });
  it('of 1024 places spread them over four addresses', () => {
    const chip = load('microchip/24lc02');
    made.set('test/24lc08', { ...chip, id: 'test/24lc08', works: { ...chip.works!, stores: { bytes: 1024, page: 16, milliseconds: 5, addresses: 4 } } } as Item);
    expect(run('test/24lc08', small('0x52', 3, 'ab'))).toBe('00 ab');
    expect(run('test/24lc08', small('0x52', 3, 'ab', '0x50'))).toBe('00 ..');
    expect(run('test/24lc08', small('0x54', 3, 'ab'))).toMatch(/^22/);
  });
});

const SPI = ['u:D11 c:SI', 'u:D13 c:SCK', 'u:D10 c:CS'];
const DIVIDER = { a: ['generic/resistor', { ohms: 1000 }] as [string, { ohms: number }], b: ['generic/resistor', { ohms: 3000 }] as [string, { ohms: number }] };

describe('converters with two inputs', () => {
  const converter = (chip: string, body: string, head = '#include <SPI.h>') =>
    new Trial(
      { ...UNO, c: chip, ...DIVIDER },
      ['u:5V c:VDD', 'u:GND1 c:VSS', 'u:D11 c:DIN', 'u:D12 c:DOUT', 'u:D13 c:CLK', 'u:D10 c:CS', 'u:5V a:1', 'a:2 b:1', 'b:2 u:GND1', 'a:2 c:CH0', 'u:3V3 c:CH1'],
      `${head}\n${body}\nvoid loop() {}`,
    ).run(0.1).text;
  const by = (...bytes: string[]) => `{ digitalWrite(10, LOW); long v = 0; ${bytes.map((b) => `v = v * 256 + SPI.transfer(${b});`).join(' ')} digitalWrite(10, HIGH); Serial.print(v & MASK); Serial.print(' '); }`;
  const begin = 'void setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); ';
  it('MCP3002 gives ten bits for its own order in two bytes', () => {
    expect(converter('microchip/mcp3002-i-p', `#define MASK 1023\n${begin} ${by('0x68', '0')} ${by('0x78', '0')} ${by('0x48', '0')} }`)).toBe('768 675 92');
  });
  it('MCP3202 gives twelve bits in three bytes', () => {
    expect(converter('microchip/mcp3202-ci-p', `#define MASK 4095\n${begin} ${by('1', '0xA0', '0')} ${by('1', '0xE0', '0')} ${by('1', '0x20', '0')} }`)).toBe('3072 2703 368');
  });
  it('send the number a second time the other way round when they are asked to', () => {
    // 768 is 11 0000 0000, and from its lowest bit but one on 0000 0001.
    expect(converter('microchip/mcp3002-i-p', `#define MASK 0xffffff\n${begin} ${by('0x60', '0', '0')} }`)).toBe(String(0b11111 * 2 ** 19 + (768 << 8) + 1));
  });
  it('answer the library MCP_ADC over SPI and over any pins', () => {
    const use = (chip: string, pins: string) => `${chip} adc${pins}; void setup() { Serial.begin(9600); adc.begin(10); Serial.print(adc.read(0)); Serial.print(' '); Serial.print(adc.read(1)); Serial.print(' '); Serial.print(adc.deltaRead(1)); Serial.print(' '); Serial.print(adc.maxValue()); }`;
    expect(converter('microchip/mcp3002-i-p', use('MCP3002', ''), '#include <MCP_ADC.h>')).toBe('768 675 -92 1023');
    expect(converter('microchip/mcp3202-ci-p', use('MCP3202', '(12, 11, 13)'), '#include <MCP_ADC.h>')).toBe('3072 2703 -368 4095');
  });
  it('answer the library Mcp320x', () => {
    expect(converter('microchip/mcp3202-ci-p', 'MCP3202 adc(5000, 10); void setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); uint16_t raw = adc.read(MCP3202::Channel::SINGLE_0); Serial.print(raw); Serial.print(\' \'); Serial.print(adc.toAnalog(raw)); }', '#include <SPI.h>\n#include <Mcp320x.h>')).toBe('3072 3750');
  });
});

describe('potentiometers that a program turns', () => {
  const send = (...bytes: string[]) => `digitalWrite(10, LOW); ${bytes.map((b) => `SPI.transfer(${b});`).join(' ')} digitalWrite(10, HIGH);`;
  const body = (text: string) => `#include <SPI.h>\nvoid show() { delay(2); Serial.print((analogRead(A0) + 2) / 4); Serial.print(' '); Serial.print((analogRead(A1) + 2) / 4); Serial.print(' '); }\nvoid setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); pinMode(7, OUTPUT); digitalWrite(7, HIGH); pinMode(6, OUTPUT); digitalWrite(6, HIGH); SPI.begin(); ${text} }\nvoid loop() {}`;
  it('MCP4151 has 257 places, and 1 with 0 behind it is the top one', () => {
    const t = new Trial({ ...UNO, c: 'microchip/mcp4151-103e-p' }, ['u:5V c:VDD', 'u:GND1 c:VSS', 'u:D11 c:SDI', 'u:D13 c:SCK', 'u:D10 c:CS', 'u:5V c:P0A', 'u:GND1 c:P0B', 'c:P0W u:A0'], body(`show(); ${send('0', '64')} show(); ${send('1', '0')} show(); ${send('8')} show();`));
    expect(t.run(0.1).text.split(' ').filter((_, i) => i % 2 === 0)).toEqual(['128', '64', '256', '255']);
  });
  const both = ['u:5V c:VDD', 'u:GND1 c:VSS', ...SPI, 'u:5V c:PA0', 'u:GND1 c:PB0', 'c:PW0 u:A0', 'u:5V c:PA1', 'u:GND1 c:PB1', 'c:PW1 u:A1', 'u:D7 c:SHDN', 'u:D6 c:RS'];
  it('MCP42010 turns its two contacts one by one and together', () => {
    const t = new Trial({ ...UNO, c: 'microchip/mcp42010-i-p' }, both, body(`show(); ${send('0x11', '64')} show(); ${send('0x12', '192')} show(); ${send('0x13', '0')} show();`));
    expect(t.run(0.1).text).toBe('128 128 64 128 64 192 0 0');
  });
  it('MCP42010 lets go with SHDN and goes to the middle with RS', () => {
    const t = new Trial({ ...UNO, c: 'microchip/mcp42010-i-p' }, both, body(`${send('0x13', '64')} show(); digitalWrite(7, LOW); show(); digitalWrite(7, HIGH); show(); digitalWrite(6, LOW); digitalWrite(6, HIGH); show();`));
    expect(t.run(0.1).text).toBe('64 64 0 0 64 64 128 128');
  });
});

describe('memories with four wires', () => {
  const begin = 'void setup() { Serial.begin(9600); pinMode(7, OUTPUT); digitalWrite(7, HIGH); pinMode(6, OUTPUT); digitalWrite(6, HIGH); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin();';
  const tell = `void tell(int a, int b = -1, int c = -1, int d = -1) { digitalWrite(10, LOW); SPI.transfer(a); if (b >= 0) SPI.transfer(b); if (c >= 0) SPI.transfer(c); if (d >= 0) SPI.transfer(d); digitalWrite(10, HIGH); }
int ask(int order, int high = -1, int low = -1) { digitalWrite(10, LOW); SPI.transfer(order); if (high >= 0) SPI.transfer(high); if (low >= 0) SPI.transfer(low); int v = SPI.transfer(0); digitalWrite(10, HIGH); return v; }`;
  const fram = (source: string) => new Trial({ ...UNO, m: 'adafruit/fram-spi-breakout' }, ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D13 m:SCK', 'u:D12 m:MISO', 'u:D11 m:MOSI', 'u:D10 m:CS', 'u:D7 m:WP', 'u:D6 m:HOLD'], source).run(0.3);

  it('FRAM keeps a byte at once, and only with the permission before each message', () => {
    const t = fram(`#include <SPI.h>\n${tell}\n${begin} tell(6); tell(2, 1, 0, 42); Serial.print(ask(3, 1, 0)); Serial.print(' '); tell(2, 1, 0, 43); Serial.print(ask(3, 1, 0)); }\nvoid loop() {}`);
    expect(t.text).toBe('42 42');
    expect(t.notes.join()).toMatch(/0x06/);
  });
  it('FRAM guards a part of itself with two bits, and WP locks those bits', () => {
    // 0x8C protects all of it and locks the bits; after that WP decides whether 0 may come back.
    const t = fram(`#include <SPI.h>\n${tell}\n${begin} tell(6); tell(1, 0x8C); digitalWrite(7, LOW); tell(6); tell(1, 0); Serial.print(ask(5), HEX); digitalWrite(7, HIGH); tell(6); tell(1, 0); Serial.print(' '); Serial.print(ask(5), HEX); }\nvoid loop() {}`);
    expect(t.text).toBe('8C 0');
  });
  it('FRAM pauses while HOLD is low', () => {
    const t = fram(`#include <SPI.h>\n${tell}\n${begin} tell(6); tell(2, 0, 5, 77); digitalWrite(10, LOW); SPI.transfer(3); SPI.transfer(0); digitalWrite(6, LOW); SPI.transfer(99); digitalWrite(6, HIGH); SPI.transfer(5); Serial.print(SPI.transfer(0)); digitalWrite(10, HIGH); }\nvoid loop() {}`);
    expect(t.text).toBe('77');
  });
  it('FRAM answers Adafruit_FRAM_SPI, and does not forget when the program starts anew', () => {
    const t = fram(`#include <SPI.h>
#include <Adafruit_FRAM_SPI.h>
Adafruit_FRAM_SPI fram(10);
void setup() {
  Serial.begin(9600); pinMode(7, OUTPUT); digitalWrite(7, HIGH); pinMode(6, OUTPUT); digitalWrite(6, HIGH);
  Serial.print(fram.begin()); uint8_t maker; uint16_t product; fram.getDeviceID(&maker, &product); Serial.print(' '); Serial.print(maker); Serial.print(' '); Serial.print(product, HEX);
  fram.writeEnable(true); fram.write8(8191, 200); fram.writeEnable(false);
  uint8_t out[3] = {1, 2, 3}; fram.writeEnable(true); fram.write(100, out, 3);
  uint8_t in[3]; fram.read(100, in, 3);
  Serial.print(' '); Serial.print(fram.read8(8191)); Serial.print(' '); Serial.print(in[0] + in[1] * 10 + in[2] * 100);
}
void loop() {}`);
    expect(t.text).toBe('1 4 302 200 321');
  });
  it('W25Q holds its protection bits while WP is low, and lets them go when it is high', () => {
    const t = new Trial(
      { u: 'espressif/esp32-devkitc-v4', m: 'winbond/w25q64fvdaig' },
      ['u:3V3 m:VCC', 'u:GND1 m:GND', 'u:GPIO18 m:CLK', 'u:GPIO19 m:DO', 'u:GPIO23 m:DI', 'u:GPIO5 m:CS', 'u:GPIO21 m:WP', 'u:3V3 m:HOLD'],
      `#include <SPI.h>
void tell(int a, int b = -1) { digitalWrite(5, LOW); SPI.transfer(a); if (b >= 0) SPI.transfer(b); digitalWrite(5, HIGH); delay(20); }
int ask(int order) { digitalWrite(5, LOW); SPI.transfer(order); int v = SPI.transfer(0); digitalWrite(5, HIGH); return v; }
void setup() {
  Serial.begin(115200); pinMode(5, OUTPUT); digitalWrite(5, HIGH); pinMode(21, OUTPUT); digitalWrite(21, HIGH); SPI.begin();
  tell(6); tell(1, 0x9C); digitalWrite(21, LOW); tell(6); tell(1, 0); Serial.print(ask(5) & 0xFC, HEX);
  digitalWrite(21, HIGH); tell(6); tell(1, 0); Serial.print(' '); Serial.print(ask(5) & 0xFC, HEX);
}
void loop() {}`,
    ).run(0.6);
    expect(t.text).toMatch(/9C 0$/);
  });
});
