import type { Item } from '@coff/catalog';
import { Bench } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig, Tap, type Language } from '../src/index.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const PICO = 'raspberry-pi/pico';

/** Boards with a program each, and parts without one. */
function talk(boards: Record<string, string | [item: string, source: string, language?: Language]>, wires: string[], seconds: number) {
  const { project, items } = desk(Object.fromEntries(Object.entries(boards).map(([uid, b]) => [uid, typeof b === 'string' ? b : b[0]])), wires);
  const programs = Object.entries(boards).flatMap(([uid, b]) => {
    if (typeof b === 'string') return [];
    const built = build(b[1], items.get(b[0]) as Item, b[2] ?? 'arduino');
    if (built.problem) throw new Error(`${uid} ${built.problem.line}: ${built.problem.text.en}`);
    return [[uid, built.program!] as const];
  });
  const rig = new Rig(new Bench(project, items), new Map(programs));
  rig.wiring.tap = new Tap();
  rig.run(seconds);
  const of = (uid: string) => rig.controllers.find((c) => c.uid === uid)!;
  return {
    rig,
    of,
    // MicroPython shows its sign when a program is over.
    text: (uid: string) => of(uid).text.replace(/^>>> /m, '').trimEnd(),
    lines: (uid: string) => of(uid).text.replace(/^>>> /m, '').trimEnd().split('\n'),
    notes: (uid: string) => [...of(uid).notes.values()].map((n) => n.text.en),
    problem: (uid: string) => of(uid).problem?.text.en,
    heard: rig.wiring.tap.messages,
  };
}

const UNOS = ['a:A4 b:A4', 'a:A5 b:A5', 'a:GND1 b:GND1'];

/** Asks address 8 for `n` bytes every 50 ms and prints them. */
const asks = (n: number, more = '') => `#include <Wire.h>
void setup() { Serial.begin(115200); Wire.begin(); ${more} delay(5); }
void loop() { Serial.print(Wire.requestFrom(8, ${n})); while (Wire.available()) { Serial.print(' '); Serial.print(Wire.read()); } Serial.println(); delay(50); }`;
const answers = (body: string, more = '') => `#include <Wire.h>
${more}
void give() { ${body} }
void setup() { Serial.begin(115200); Wire.begin(8); Wire.onRequest(give); }
void loop() {}`;

describe('a board that is called over I2C', () => {
  it('takes bytes in onReceive', () => {
    const sends = `#include <Wire.h>
byte x = 0;
void setup() { Serial.begin(115200); Wire.begin(); delay(5); }
void loop() { Wire.beginTransmission(8); Wire.write("x is "); Wire.write(x); Serial.println(Wire.endTransmission()); x++; delay(50); }`;
    const takes = `#include <Wire.h>
void take(int count) { Serial.print(count); Serial.print(':'); while (1 < Wire.available()) { char c = Wire.read(); Serial.print(c); } int x = Wire.read(); Serial.println(x); }
void setup() { Wire.begin(8); Wire.onReceive(take); Serial.begin(115200); }
void loop() { delay(100); }`;
    const t = talk({ a: [UNO, sends], b: [UNO, takes] }, UNOS, 0.12);
    expect(t.lines('b')).toEqual(['6:x is 0', '6:x is 1', '6:x is 2']);
    expect(t.lines('a')).toEqual(['0', '0', '0']);
    expect([...t.notes('a'), ...t.notes('b')]).toEqual([]);
    expect(t.heard[0]).toMatchObject({ bus: 'i2c', from: 'a', to: ['b'], address: 8, asks: false, answer: 0, count: 6, pins: { SDA: 'A4', SCL: 'A5' } });
  });

  it('answers in onRequest, and the asking board waits for that', () => {
    const t = talk({ a: [UNO, asks(6)], b: [UNO, answers('Wire.write("hello ");')] }, UNOS, 0.03);
    expect(t.text('a')).toBe('6 104 101 108 108 111 32');
    const slow = talk({ a: [UNO, asks(1).replace('Serial.print(Wire', 'long t = micros(); byte n = Wire').replace('8, 1));', '8, 1); Serial.print(micros() - t); Serial.print(n);')], b: [UNO, answers('delayMicroseconds(3000); Wire.write(7);')] }, UNOS, 0.03);
    expect(Number(slow.text('a').split(' ')[0]!.slice(0, 4))).toBeGreaterThan(3000);
  });

  it('gives what the chip gives when the program writes too little', () => {
    // twi.c sends one 0 when nothing was written; after the last byte the line stays at 1.
    expect(talk({ a: [UNO, asks(3)], b: [UNO, answers('')] }, UNOS, 0.03).text('a')).toBe('3 0 255 255');
    expect(talk({ a: [UNO, asks(3)], b: [UNO, answers('Wire.write(5);')] }, UNOS, 0.03).text('a')).toBe('3 5 255 255');
    const deaf = talk({ a: [UNO, asks(2)], b: [UNO, '#include <Wire.h>\nvoid setup() { Wire.begin(8); }\nvoid loop() {}'] }, UNOS, 0.03);
    expect(deaf.text('a')).toBe('2 0 255');
    expect(deaf.notes('b')[0]).toContain('Wire.onRequest(function);');
  });

  it('keeps 32 bytes on an Uno and refuses the next one', () => {
    const long = `#include <Wire.h>
void setup() { Serial.begin(115200); Wire.begin(21, 22); delay(5); Wire.beginTransmission(8); for (int i = 0; i < 40; i++) Wire.write(i); Serial.println(Wire.endTransmission()); }
void loop() {}`;
    const t = talk({ a: [ESP, long], b: [UNO, '#include <Wire.h>\nvoid take(int n) { Serial.println(n); while (Wire.available()) Wire.read(); }\nvoid setup() { Serial.begin(9600); Wire.begin(8); Wire.onReceive(take); }\nvoid loop() {}'] }, ['a:GPIO21 b:A4', 'a:GPIO22 b:A5', 'a:GND1 b:GND1'], 0.03);
    expect(t.lines('b').at(-1)).toBe('32');
    // The core for the ESP32 has no 3: a refused byte is "something else" there.
    expect(t.lines('a').at(-1)).toBe('4');
  });

  it('says which board answers where', () => {
    const t = talk({ a: [UNO, asks(1).replaceAll('8, 1', '9, 1')], b: [UNO, answers('Wire.write(1);')] }, UNOS, 0.03);
    expect(t.notes('a')).toEqual(['Nobody answers at 0x09. On these wires there are: 0x08 (Arduino Uno R3).']);
    expect(t.text('a')).toBe('0');
    const [early, late] = [asks(1), asks(1).replace('Wire.begin();', 'Wire.begin(); delay(250);')].map((a) => talk({ a: [UNO, a], b: [UNO, 'void setup() {}\nvoid loop() {}'] }, UNOS, 0.3).notes('a'));
    expect(late).toEqual(['Arduino Uno R3 is on these wires, but it does not answer at 0x08. Its program needs Wire.begin(0x08);']);
    // At the start the other board may only need a moment more.
    expect(early![0]).toMatch(/does not answer at 0x08 yet\. .*Wire\.begin\(0x08\);.*delay\(500\);/);
    expect(early![1]).toBe(late![0]);
    const turned = talk({ a: [UNO, asks(1)], b: [UNO, answers('Wire.write(1);')] }, ['a:A4 b:A5', 'a:A5 b:A4', 'a:GND1 b:GND1'], 0.03);
    expect(turned.notes('a')).toEqual(['Arduino Uno R3 is connected the wrong way round: swap the wires of SDA and SCL.']);
  });

  it('mixes up two that have the same address', () => {
    const t = talk({ a: [UNO, asks(1)], b: [UNO, answers('Wire.write(0x0f);')], c: [UNO, answers('Wire.write(0x3c);')] }, [...UNOS, 'b:A4 c:A4', 'b:A5 c:A5', 'b:GND1 c:GND1'], 0.03);
    expect(t.text('a')).toBe('1 12');
    expect(t.notes('a')[0]).toContain('have the same I2C address: 0x08');
  });

  it('works with three boards and a sensor on one bus, and for a board that calls and is called', () => {
    const main = `#include <Wire.h>
void setup() { Serial.begin(115200); Wire.begin(); delay(5); for (byte a = 8; a < 120; a++) { Wire.beginTransmission(a); if (Wire.endTransmission() == 0) { Serial.print(a); Serial.print(' '); } } }
void loop() {}`;
    // The second one passes on what it gets from the third.
    const middle = `#include <Wire.h>
volatile byte got = 0;
void give() { Wire.write(got); }
void setup() { Wire.begin(9); Wire.onRequest(give); }
void loop() { Wire.requestFrom(10, 1); if (Wire.available()) got = Wire.read(); delay(3); }`;
    const third = '#include <Wire.h>\nvoid give() { Wire.write(77); }\nvoid setup() { Wire.begin(10); Wire.onRequest(give); }\nvoid loop() {}';
    const t = talk(
      { a: [UNO, main.replace('void loop() {}', "void loop() { delay(20); Wire.requestFrom(9, 1); Serial.print(Wire.read()); Serial.print(' '); }")], b: [UNO, middle], c: [UNO, third], s: 'adafruit/sht40-breakout' },
      [...UNOS, 'b:A4 c:A4', 'b:A5 c:A5', 'b:GND1 c:GND1', 'c:A4 s:SDA', 'c:A5 s:SCL', 'a:5V s:VIN', 'a:GND2 s:GND'],
      0.06,
    );
    expect(t.text('a')).toMatch(/^9 10 68 77/);
  });
});

describe('the other chips', () => {
  const pair = ['a:A4 b:GPIO21', 'a:A5 b:GPIO22', 'a:GND1 b:GND1'];
  it('the first ESP32 answers before its function runs', () => {
    const t = talk({ a: [UNO, asks(2)], b: [ESP, answers('Wire.write(n++); Wire.write(9);', 'byte n = 1;')] }, pair, 0.13);
    expect(t.lines('a')).toEqual(['2 255 255', '2 1 9', '2 2 9']);
    expect(t.notes('b')[0]).toContain('Wire.slaveWrite(bytes, count);');
    const ready = talk({ a: [UNO, asks(2)], b: [ESP, '#include <Wire.h>\nuint8_t out[] = { 4, 5 };\nvoid setup() { Wire.begin((uint8_t)8, 21, 22, 100000); Wire.slaveWrite(out, 2); }\nvoid loop() {}'] }, pair, 0.03);
    expect(ready.text('a')).toBe('2 4 5');
  });

  it('an ESP32 is either called or calls on one bus, and both on two', () => {
    const both = `#include <Wire.h>
void take(int n) { while (Wire1.available()) Serial.print((char)Wire1.read()); }
void setup() { Serial.begin(115200); Wire1.onReceive(take); Wire1.begin((uint8_t)0x20, 25, 26, 0); Wire.begin(); Wire.beginTransmission(0x20); Wire.print("self"); Serial.print(Wire.endTransmission()); Serial.print(Wire1.requestFrom(3, 1)); }
void loop() {}`;
    const t = talk({ e: [ESP, both] }, ['e:GPIO21 e:GPIO25', 'e:GPIO22 e:GPIO26'], 0.05);
    expect(t.text('e').split('').sort().join('')).toBe('00efls');
    expect(t.notes('e')[0]).toContain('either calls others or is called');
  });

  it('a Pico asks again until all bytes are there, and holds the line without them', () => {
    const wires = ['a:A4 b:GP4', 'a:A5 b:GP5', 'a:GND1 b:GND1'];
    expect(talk({ a: [UNO, asks(3)], b: [PICO, answers('Wire.write(n++);', 'byte n = 1;')] }, wires, 0.03).text('a')).toBe('3 1 2 3');
    const held = talk({ a: [UNO, asks(1)], b: [PICO, answers('')] }, wires, 0.1);
    expect(held.text('a')).toBe('');
    expect(held.notes('a')[0]).toContain('Wire.setWireTimeout(25000);');
    expect(held.notes('b')[0]).toContain('This chip holds the clock line');
    expect(talk({ a: [UNO, asks(1, 'Wire.setWireTimeout(25000);')], b: [PICO, answers('')] }, wires, 0.05).text('a')).toBe('0');
  });
});

describe('a board that is called over SPI', () => {
  const four = ['a:D10 b:D10', 'a:D11 b:D11', 'a:D12 b:D12', 'a:D13 b:D13', 'a:GND1 b:GND1'];
  const sends = (wait: number, settings = 'SPISettings(1000000, MSBFIRST, SPI_MODE0)') => `#include <SPI.h>
byte n = 1;
void setup() { Serial.begin(115200); SPI.begin(); delay(5); }
void loop() {
  SPI.beginTransaction(${settings});
  digitalWrite(10, LOW);
  for (byte i = 0; i < 3; i++) { byte got = SPI.transfer(n + i); Serial.print(got); Serial.print(' '); delayMicroseconds(${wait}); }
  digitalWrite(10, HIGH);
  SPI.endTransaction();
  Serial.println();
  n += 10;
  delay(20);
}`;
  const takes = (more = '') => `#include <SPI.h>
volatile byte got[8]; volatile byte count = 0;
void setup() { Serial.begin(115200); pinMode(MISO, OUTPUT); SPCR |= _BV(SPE); SPCR |= _BV(SPIE); ${more} }
ISR(SPI_STC_vect) { byte c = SPDR; if (count < 8) got[count++] = c; SPDR = c + 100; }
void loop() { delay(10); if (count) { for (byte i = 0; i < count; i++) { Serial.print(got[i]); Serial.print(' '); } Serial.println(); count = 0; } }`;

  it('takes bytes and answers on an Uno, one byte later', () => {
    const t = talk({ a: [UNO, sends(20)], b: [UNO, takes()] }, four, 0.045);
    expect(t.lines('b')).toEqual(['1 2 3 ', '11 12 13']);
    // The answer to a byte goes out together with the next one.
    expect(t.lines('a')).toEqual(['0 101 102 ', '103 111 112']);
    expect(t.heard.find((m) => m.bus === 'spi')).toMatchObject({ from: 'a', to: ['b'], sent: [1], back: [0], pins: { SCK: 'D13', MOSI: 'D11', MISO: 'D12' } });
    expect([...t.notes('a'), ...t.notes('b')]).toEqual([]);
  });

  it('loses bytes that come too fast, and spoils them in another mode or order', () => {
    const fast = talk({ a: [UNO, sends(0, 'SPISettings(8000000, MSBFIRST, SPI_MODE0)').replace(/for \(byte i.*\n/, 'byte out[] = { 1, 2, 3 }; SPI.transfer(out, 3);\n')], b: [UNO, takes()] }, four, 0.02);
    expect(fast.notes('b')[0]).toContain('A byte that came over SPI is lost');
    const mode = talk({ a: [UNO, sends(20, 'SPISettings(1000000, MSBFIRST, SPI_MODE1)')], b: [UNO, takes()] }, four, 0.02);
    expect(mode.notes('a')[0]).toBe('The SPI bytes get spoiled: this program uses SPI_MODE1, but Arduino Uno R3 uses SPI_MODE0. Both sides need the same mode.');
    const low = talk({ a: [UNO, sends(20, 'SPISettings(1000000, LSBFIRST, SPI_MODE0)')], b: [UNO, takes()] }, four, 0.02);
    expect(low.lines('b')).toEqual(['128 64 192']);
    expect(talk({ a: [UNO, sends(20, 'SPISettings(1000000, LSBFIRST, SPI_MODE0)')], b: [UNO, takes('SPCR |= _BV(DORD);')] }, four, 0.02).lines('b')).toEqual(['1 2 3']);
  });

  it('works with polling, and does not listen while its select pin is high', () => {
    const polls = `void setup() { Serial.begin(115200); pinMode(12, OUTPUT); SPCR = 1 << SPE; }
void loop() { SPDR = 7; while (!(SPSR & (1 << SPIF))); Serial.print(SPDR); Serial.print(' '); }`;
    expect(talk({ a: [UNO, sends(200)], b: [UNO, polls] }, four, 0.02).text('b')).toBe('1 2 3');
    expect(talk({ a: [UNO, sends(200)], b: [UNO, polls] }, four.filter((w) => !w.startsWith('a:D10')), 0.02).notes('b')[0]).toContain('the select pin of this one (10) is not connected');
  });

  const pico = `#include <SPISlave.h>
volatile bool sent = false;
uint8_t answer[4] = { 9, 8, 7, 6 };
void got(uint8_t *data, size_t len) { for (size_t i = 0; i < len; i++) { Serial.print(data[i]); Serial.print(' '); } }
void done() { sent = true; }
void setup() { Serial.begin(115200); SPISlave.setRX(16); SPISlave.setCS(17); SPISlave.setSCK(18); SPISlave.setTX(19); SPISlave.onDataRecv(got); SPISlave.onDataSent(done); SPISlave.setData(answer, 4); SPISlave.begin(SPISettings(1000000, MSBFIRST, MODE)); }
void loop() { if (sent) { sent = false; Serial.print('!'); } }`;
  const toPico = ['a:D10 b:GP17', 'a:D11 b:GP16', 'a:D12 b:GP19', 'a:D13 b:GP18', 'a:GND1 b:GND1'];
  it('works with SPISlave on a Pico', () => {
    const t = talk({ a: [UNO, sends(20, 'SPISettings(1000000, MSBFIRST, SPI_MODE1)')], b: [PICO, pico.replace('MODE', 'SPI_MODE1')] }, toPico, 0.02);
    expect(t.text('b')).toBe('!1 2 3');
    expect(t.text('a')).toBe('9 8 7');
    const zero = talk({ a: [UNO, sends(20)], b: [PICO, pico.replace('MODE', 'SPI_MODE0')] }, toPico, 0.02);
    expect(zero.text('b')).toBe('!1');
    expect(zero.notes('b')[0]).toContain('SPI_MODE1 or SPI_MODE3');
    expect(talk({ b: [PICO, pico.replace('MODE', 'SPI_MODE1').replace('setRX(16)', 'setRX(18)')] }, [], 0.01).problem('b')).toBe('SPISlave: GP18 cannot be used here. These pins fit: GP0, GP4, GP16, GP20.');
  });

  const esp = (count = 3, dma = 'SPI_DMA_DISABLED') => `#include "driver/spi_slave.h"
uint8_t rx[8]; uint8_t tx[8] = { 50, 51, 52, 53 };
void setup() {
  Serial.begin(115200);
  spi_bus_config_t bus = {};
  bus.mosi_io_num = 13; bus.miso_io_num = 12; bus.sclk_io_num = 14; bus.quadwp_io_num = -1; bus.quadhd_io_num = -1;
  spi_slave_interface_config_t dev = {};
  dev.mode = 0; dev.spics_io_num = 15; dev.queue_size = 3; dev.flags = 0;
  Serial.println(spi_slave_initialize(SPI2_HOST, &bus, &dev, ${dma}));
}
void loop() {
  spi_slave_transaction_t t = {};
  t.length = ${count} * 8; t.tx_buffer = tx; t.rx_buffer = rx;
  if (spi_slave_transmit(SPI2_HOST, &t, portMAX_DELAY) == ESP_OK) { Serial.print(t.trans_len); for (int i = 0; i < 4; i++) { Serial.print(' '); Serial.print(rx[i]); } Serial.println(); tx[0]++; }
  else { Serial.println("no"); delay(100); }
}`;
  const toEsp = ['a:D10 b:GPIO15', 'a:D11 b:GPIO13', 'a:D12 b:GPIO12', 'a:D13 b:GPIO14', 'a:GND1 b:GND1'];
  it('works with the driver of the ESP32', () => {
    const t = talk({ a: [UNO, sends(20)], b: [ESP, esp()] }, toEsp, 0.045);
    expect(t.lines('b')).toEqual(['0', '24 1 2 3 0', '24 11 12 13 0']);
    expect(t.lines('a')).toEqual(['50 51 52 ', '51 51 52']);
    const dma = talk({ a: [UNO, sends(20)], b: [ESP, esp(4, 'SPI_DMA_CH_AUTO')] }, toEsp, 0.02);
    expect(dma.lines('b')).toEqual(['0', '24 0 0 0 0']);
    expect(dma.notes('b')[0]).toContain('groups of four bytes');
    expect(talk({ b: [ESP, esp(3, 'SPI_DMA_CH_AUTO')] }, [], 0.02).lines('b')).toEqual(['0', 'no']);
  });
});

describe('I2C with the registers of the ATmega328P', () => {
  const master = `#include <util/twi.h>
void go() { TWCR = (1 << TWINT) | (1 << TWSTA) | (1 << TWEN); while (!(TWCR & (1 << TWINT))); show(); }
void put(byte v) { TWDR = v; TWCR = (1 << TWINT) | (1 << TWEN); while (!(TWCR & (1 << TWINT))); show(); }
byte take(bool more) { TWCR = (1 << TWINT) | (1 << TWEN) | (more ? 1 << TWEA : 0); while (!(TWCR & (1 << TWINT))); show(); return TWDR; }
void halt() { TWCR = (1 << TWINT) | (1 << TWSTO) | (1 << TWEN); while (TWCR & (1 << TWSTO)); }
void show() { Serial.print(TW_STATUS, HEX); Serial.print(' '); }
void setup() { Serial.begin(115200); TWSR = 0; TWBR = ((F_CPU / 100000) - 16) / 2; TWCR = 1 << TWEN; delay(5); run(); }
void loop() {}
`;
  it('writes and reads as the master, state by state', () => {
    const run = 'void run() { go(); put(8 << 1); put(65); put(66); go(); put((8 << 1) | 1); byte a = take(true); byte b = take(false); halt(); Serial.print(a); Serial.print(\' \'); Serial.println(b); }';
    const other = '#include <Wire.h>\nbyte n = 0;\nvoid take(int c) { while (Wire.available()) { n = Wire.read(); Serial.print((char)n); } }\nvoid give() { Wire.write(n); Wire.write(n + 1); }\nvoid setup() { Serial.begin(115200); Wire.begin(8); Wire.onReceive(take); Wire.onRequest(give); }\nvoid loop() {}';
    const t = talk({ a: [UNO, master + run], b: [UNO, other] }, UNOS, 0.05);
    expect(t.text('a')).toBe('8 18 28 28 10 40 50 58 66 67');
    expect(t.text('b')).toBe('AB');
    expect(t.heard.filter((m) => m.bus === 'i2c').map((m) => [m.asks, m.sent, m.back])).toEqual([[false, [65, 66], []], [true, [], [66, 67]]]);
  });

  it('says that nobody is there, and works with a part', () => {
    const nobody = talk({ a: [UNO, `${master}void run() { go(); put(9 << 1); put(5); halt(); }`], b: [UNO, answers('')] }, UNOS, 0.05);
    expect(nobody.text('a')).toBe('8 20 30');
    expect(nobody.notes('a')).toEqual(['Nobody answers at 0x09. On these wires there are: 0x08 (Arduino Uno R3).']);
  });

  it('is called with TWAR and the interrupt', () => {
    const called = `volatile byte n = 0;
ISR(TWI_vect) {
  switch (TWSR & 0xF8) {
    case 0x80: n = TWDR; break;
    case 0xA8: case 0xB8: TWDR = n++; break;
  }
  TWCR = (1 << TWINT) | (1 << TWEA) | (1 << TWEN) | (1 << TWIE);
}
void setup() { TWAR = 8 << 1; TWCR = (1 << TWEA) | (1 << TWEN) | (1 << TWIE); sei(); }
void loop() {}`;
    const asker = `#include <Wire.h>
void setup() { Serial.begin(115200); Wire.begin(); delay(5); Wire.beginTransmission(8); Wire.write(40); Serial.print(Wire.endTransmission()); }
void loop() { Wire.requestFrom(8, 3); while (Wire.available()) { Serial.print(' '); Serial.print(Wire.read()); } delay(20); }`;
    const t = talk({ a: [UNO, asker], b: [UNO, called] }, UNOS, 0.04);
    expect(t.text('a')).toBe('0 40 41 42 43 44 45');
  });
});

describe('serial lines with other settings', () => {
  const ends = ['a:D1 b:D10', 'a:GND1 b:GND1'];
  const says = (words: string, begin: string) => `void setup() { Serial.begin(${begin}); delay(20); Serial.print("${words}"); }\nvoid loop() {}`;
  const software = (baud: number) => `#include <SoftwareSerial.h>
SoftwareSerial other(10, 11);
void setup() { Serial.begin(115200); other.begin(${baud}); }
void loop() { while (other.available()) { Serial.print((byte)other.read()); Serial.print(' '); } }`;

  it('reads other bits when the speeds differ', () => {
    // At half of the speed each bit is seen twice. U is 0 10101010 1 on the line, so the listener finds 0 01100110 and then 0 01100111.
    const slow = talk({ a: [UNO, says('U', '4800')], b: [UNO, software(9600)] }, ends, 0.05);
    expect(slow.text('b')).toBe('102 230');
    expect(slow.notes('b')).toEqual(['The other side talks at 4800 baud, but SoftwareSerial listens at 9600: the letters come out wrong. Both need the same speed.']);
    // The same words give the same letters each time.
    const fast = () => talk({ a: [UNO, says('merhaba', '115200')], b: [UNO, software(9600)] }, ends, 0.05).text('b');
    expect(fast()).toBe(fast());
    expect(fast()).not.toContain('109 101');
    // A few hundredths do not matter.
    expect(talk({ a: [UNO, says('Hi', '9600')], b: [UNO, software(9800)] }, ends, 0.05).text('b')).toBe('72 105');
  });

  it('packs bytes with check bits, and says when the two sides differ', () => {
    const mega = (config: string) => `void setup() { Serial.begin(115200); Serial1.begin(9600${config}); }\nvoid loop() { while (Serial1.available()) { Serial.print(Serial1.read()); Serial.print(' '); } }`;
    const wires = ['a:D1 b:D19', 'a:GND1 b:GND1'];
    const both = talk({ a: [UNO, says('AZ', '9600, SERIAL_8E1')], b: ['arduino/mega-2560-rev3', mega(', SERIAL_8E1')] }, wires, 0.05);
    expect(both.text('b')).toBe('65 90');
    expect(both.notes('b')).toEqual([]);
    const seven = talk({ a: [UNO, says('AZ', '9600, SERIAL_7E1')], b: ['arduino/mega-2560-rev3', mega('')] }, wires, 0.05);
    // Seven bits and a check bit look like eight bits: A has two ones, Z has four.
    expect(seven.text('b')).toBe('65 90');
    const wrong = talk({ a: [UNO, says('AC', '9600')], b: ['arduino/mega-2560-rev3', mega(', SERIAL_8E1')] }, wires, 0.05);
    expect(wrong.notes('b')[0]).toBe('The other side sends its bytes as SERIAL_8N1, but Serial1 expects SERIAL_8E1: letters come out wrong or get lost. Both need the same format in Serial1.begin(…).');
    // Eleven bits instead of ten for each byte.
    const long = talk({ a: [UNO, 'void setup() { Serial.begin(9600, SERIAL_8E1); long t = micros(); for (byte i = 0; i < 100; i++) Serial.write(i); Serial.flush(); t = micros() - t; Serial.end(); Serial.begin(115200); Serial.print(t); }\nvoid loop() {}'] }, [], 0.2);
    expect(Number(long.text('a').slice(-6)) / 100).toBeCloseTo(11e6 / 9600, -1);
  });

  it('says that TX hangs on TX', () => {
    const t = talk({ a: [UNO, says('x', '9600')], b: [UNO, says('y', '9600')] }, ['a:D1 b:D1', 'a:GND1 b:GND1'], 0.05);
    expect([...t.notes('a'), ...t.notes('b')]).toContain('The TX pins of two boards are connected: D1 and D1 of Arduino Uno R3. Cross the wires: TX goes to the RX pin of the other board.');
  });

  it('takes other pins on a Pico and an ESP32', () => {
    const pico = 'void setup() { Serial1.setTX(12); Serial1.setRX(13); Serial1.begin(38400); }\nvoid loop() { if (Serial1.available()) Serial1.write(Serial1.read() + 1); }';
    const esp = 'void setup() { Serial.begin(115200); Serial2.begin(38400, SERIAL_8N1, 18, 19); delay(5); Serial2.print("HAL"); }\nvoid loop() { while (Serial2.available()) Serial.write(Serial2.read()); }';
    const t = talk({ e: [ESP, esp], p: [PICO, pico] }, ['e:GPIO19 p:GP13', 'e:GPIO18 p:GP12', 'e:GND1 p:GND1'], 0.05);
    expect(t.text('e')).toBe('IBM');
  });
});

describe('more chips and longer ways', () => {
  const S3 = 'espressif/esp32-s3-devkitc-1';
  const R4 = 'arduino/uno-r4-minima';
  const MKR = 'arduino/mkr-wifi-1010';
  const NUCLEO = 'stmicroelectronics/nucleo-f401re';
  const master = asks(2);
  it.each([
    ['the ESP32-S3 waits for the function', S3, ['m:SDA b:GPIO8', 'm:SCL b:GPIO9'], '2 1 9'],
    ['the Uno R4', R4, ['m:SDA b:A4', 'm:SCL b:A5'], '2 1 9'],
    ['the MKR WiFi 1010', MKR, ['m:SDA b:SDA', 'm:SCL b:SCL'], '2 1 9'],
    ['the Nucleo-F401RE', NUCLEO, ['m:SDA b:D14', 'm:SCL b:D15'], '2 1 9'],
  ])('%s', (_name, board, wires, out) => {
    const { items } = desk({ b: board }, []);
    const pins = items.get(board)!.pins.map((p) => p.id);
    const fit = wires.map((w) => (pins.includes(w.split('b:')[1]!) ? w : w.replace(/b:.*/, `b:${items.get(board)!.pins.find((p) => p.functions?.includes(w.includes('SDA') ? 'I2C SDA' : 'I2C SCL'))?.id}`)));
    const t = talk({ m: [UNO, master], b: [board, answers('Wire.write(n++); Wire.write(9);', 'byte n = 1;')] }, [...fit, `m:GND1 b:${items.get(board)!.pins.find((p) => p.kind === 'ground')!.id}`], 0.03);
    expect(t.text('m')).toBe(out);
    expect(t.notes('b')).toEqual([]);
  });

  it('goes through a level shifter to a board with 3.3 V', () => {
    const shifter = 'adafruit/bss138-level-shifter-4';
    const t = talk(
      { a: [UNO, asks(2)], s: shifter, b: [PICO, answers('Wire.write(3); Wire.write(4);')] },
      ['a:A4 s:B1', 'a:A5 s:B2', 'a:5V s:HV', 'a:GND1 s:GND', 'b:GP4 s:A1', 'b:GP5 s:A2', 'b:3V3 s:LV', 'b:GND1 s:GND2'],
      0.03,
    );
    expect(t.text('a')).toBe('2 3 4');
  });

  it('gives up after the time that the program sets', () => {
    const slow = answers('delayMicroseconds(9000); Wire.write(1);');
    const t = talk({ a: [UNO, asks(1, 'Wire.setWireTimeout(3000, true);').replace('Serial.println();', 'Serial.println(Wire.getWireTimeoutFlag());')], b: [UNO, slow] }, UNOS, 0.03);
    expect(t.text('a')).toBe('01');
    expect(t.notes('a')[0]).toContain('for 3 ms and did not answer: Wire gave up');
    // A function that never ends: the ESP32 gives up after 50 ms on its own.
    const stuck = talk({ a: [ESP, asks(1)], b: [UNO, answers('while (true) {}')] }, ['a:GPIO21 b:A4', 'a:GPIO22 b:A5', 'a:GND1 b:GND1'], 0.09);
    expect(stuck.text('a').split('\n')[0]).toBe('0');
    expect(stuck.notes('a')[0]).toContain('for 50 ms');
  });

  it('uses two buses of one board', () => {
    const mega = '#include <Wire.h>\nvoid setup() { Serial.begin(115200); Wire.setSDA(4); Wire.setSCL(5); Wire.begin(); Wire1.setSDA(6); Wire1.setSCL(7); Wire1.begin(); delay(5); Wire.requestFrom(8, 1); Serial.print(Wire.read()); Wire1.requestFrom(8, 1); Serial.print(Wire1.read()); }\nvoid loop() {}';
    const t = talk({ p: [PICO, mega], a: [UNO, answers('Wire.write(1);')], b: [UNO, answers('Wire.write(2);')] }, ['p:GP4 a:A4', 'p:GP5 a:A5', 'p:GP6 b:A4', 'p:GP7 b:A5', 'p:GND1 a:GND1', 'p:GND2 b:GND1'], 0.03);
    expect(t.text('p')).toBe('12');
    expect(t.notes('p')).toEqual([]);
  });
});

describe('MicroPython boards that are called', () => {
  const pair = ['a:GP4 b:GP4', 'a:GP5 b:GP5', 'a:GND1 b:GND1'];
  const target = (more: string, mem = ', mem=mem') => `from machine import I2CTarget, Pin
mem = bytearray(b'\\x05\\x06\\x07\\x08')
t = I2CTarget(0, addr=0x42${mem}, scl=Pin(5), sda=Pin(4))
${more}`;
  const master = (more: string) => `from machine import I2C, Pin
import time
i2c = I2C(0, scl=Pin(5), sda=Pin(4), freq=100000)
time.sleep_ms(5)
${more}`;

  it('shares a memory over I2C without any help of its program', () => {
    const t = talk({ a: [PICO, master("print([hex(a) for a in i2c.scan()])\nprint(i2c.readfrom_mem(0x42, 1, 5))\ni2c.writeto_mem(0x42, 2, b'\\x20\\x21\\x22')\ntime.sleep_ms(1)\nprint(i2c.readfrom_mem(0x42, 0, 4))"), 'python'], b: [PICO, target("print(t)\nn = 0\ndef end(x):\n    print('end', x.irq().flags(), x.memaddr)\nt.irq(end)\nimport time\ntime.sleep_ms(40)\nprint(mem)"), 'python'] }, pair, 0.06);
    expect(t.problem('a') ?? t.problem('b')).toBeUndefined();
    // The place after the last one is the first one again.
    expect(t.lines('a')).toEqual(["['0x42']", "b'\\x06\\x07\\x08\\x05\\x06'", "b'\"\\x06 !'"]);
    expect(t.lines('b')).toEqual(['I2CTarget(0, addr=66, scl=5, sda=4)', 'end 16 1', 'end 32 2', 'end 16 0', "bytearray(b'\"\\x06 !')"]);
  });

  it('calls a function for each byte', () => {
    const each = `buf = bytearray(1)
got = []
def on(x):
    f = x.irq().flags()
    if f & I2CTarget.IRQ_WRITE_REQ:
        x.readinto(buf)
        got.append(buf[0])
    if f & I2CTarget.IRQ_READ_REQ:
        x.write(bytes([len(got) + 48]))
    if f & I2CTarget.IRQ_END_WRITE:
        print(got)
t.irq(on, trigger=I2CTarget.IRQ_WRITE_REQ | I2CTarget.IRQ_READ_REQ | I2CTarget.IRQ_END_WRITE, hard=True)`;
    const t = talk({ a: [PICO, master("i2c.writeto(0x42, b'abc')\nprint(i2c.readfrom(0x42, 2))"), 'python'], b: [PICO, target(each, ''), 'python'] }, pair, 0.04);
    expect(t.problem('a') ?? t.problem('b')).toBeUndefined();
    expect(t.text('b')).toBe('[97, 98, 99]');
    expect(t.text('a')).toBe("b'33'");
  });

  it('gives 0 and says so when the program has nothing', () => {
    const t = talk({ a: [PICO, master('print(i2c.readfrom(0x42, 2))'), 'python'], b: [PICO, target('', ''), 'python'] }, pair, 0.02);
    expect(t.text('a')).toBe("b'\\x00\\x00'");
    expect(t.notes('b')[0]).toContain('mem=bytearray(8)');
    const hold = talk({ a: [PICO, master('print(i2c.readfrom(0x42, 2))'), 'python'], b: [PICO, target('t.irq(lambda x: None, trigger=I2CTarget.IRQ_READ_REQ, hard=True)', ''), 'python'] }, pair, 0.1);
    expect(hold.text('a')).toContain('ETIMEDOUT');
    expect(hold.notes('a')[0]).toContain('for 50 ms');
  });

  it('knows what an ESP32 cannot do, and talks to C++', () => {
    const wires = ['a:A4 b:GPIO21', 'a:A5 b:GPIO22', 'a:GND1 b:GND1'];
    const esp = (more: string) => `from machine import I2CTarget, Pin\nt = I2CTarget(0, 8, mem=bytearray(b'hello!'), scl=Pin(22), sda=Pin(21))\n${more}`;
    const t = talk({ a: [UNO, asks(3)], b: [ESP, esp('t.irq(lambda x: print(x.memaddr), I2CTarget.IRQ_END_READ)'), 'python'] }, wires, 0.03);
    expect(t.text('a')).toBe('3 104 101 108');
    expect(talk({ a: [UNO, asks(3)], b: [ESP, esp('t.irq(print, hard=True)'), 'python'] }, wires, 0.03).text('b')).toContain('hard IRQ unsupported');
    const mute = talk({ a: [UNO, asks(1)], b: [ESP, 'print(1)', 'python'] }, wires, 0.03);
    expect(mute.notes('a')[0]).toContain('Its program needs I2CTarget(0, addr=0x08, mem=bytearray(8))');
  });

  it('packs the bytes of a UART as it is told', () => {
    const uart = (more: string, set = '') => `from machine import UART, Pin\nimport time\nu = UART(1, baudrate=9600, tx=Pin(4), rx=Pin(5)${set})\n${more}`;
    const wires = ['a:GP4 b:GP5', 'a:GP5 b:GP4', 'a:GND1 b:GND1'];
    const t = talk({ a: [PICO, uart("time.sleep_ms(5)\nu.write(b'AC')", ', parity=1'), 'python'], b: [PICO, uart('time.sleep_ms(30)\nprint(u.read())', ', parity=1'), 'python'] }, wires, 0.05);
    expect(t.text('b')).toBe("b'AC'");
    const wrong = talk({ a: [PICO, uart("time.sleep_ms(5)\nu.write(b'AC')", ', parity=1'), 'python'], b: [PICO, uart('time.sleep_ms(30)\nprint(u.read())', ', parity=0'), 'python'] }, wires, 0.05);
    expect(wrong.text('b')).toBe('None');
    expect(wrong.notes('b')[0]).toBe('The other side sends its bytes with bits=8, parity=1, stop=1, but UART(1) expects bits=8, parity=0, stop=1: bytes come out wrong or get lost. Both need the same.');
  });
});

describe('registers on both sides', () => {
  const master = (count: number) => `void at() { while (!(TWCR & _BV(TWINT))); }
void setup() {
  Serial.begin(115200); TWBR = 72; delay(5);
  TWCR = _BV(TWINT) | _BV(TWSTA) | _BV(TWEN); at(); TWDR = (8 << 1) | 1; TWCR = _BV(TWINT) | _BV(TWEN); at();
  for (byte i = 0; i < ${count}; i++) { TWCR = _BV(TWINT) | _BV(TWEN) | (i < ${count - 1} ? _BV(TWEA) : 0); at(); Serial.print(TWDR); Serial.print(' '); }
  TWCR = _BV(TWINT) | _BV(TWSTO) | _BV(TWEN);
}
void loop() {}`;
  const slave = `volatile byte n = 7;
ISR(TWI_vect) { byte s = TWSR & 0xF8; if (s == 0xA8 || s == 0xB8) TWDR = n++; Serial.print(s, HEX); Serial.print(' '); TWCR = _BV(TWINT) | _BV(TWEA) | _BV(TWEN) | _BV(TWIE); }
void setup() { Serial.begin(115200); TWAR = 8 << 1; TWCR = _BV(TWEA) | _BV(TWEN) | _BV(TWIE); }
void loop() {}`;
  it('reads exactly as many bytes as the master takes', () => {
    const t = talk({ a: [UNO, master(3)], b: [UNO, slave] }, UNOS, 0.03);
    expect(t.text('a')).toBe('7 8 9');
    expect(t.text('b')).toBe('A8 B8 B8 C0');
    expect(t.heard.filter((m) => m.bus === 'i2c').map((m) => m.back)).toEqual([[7, 8, 9]]);
    const pico = talk({ a: [UNO, master(3)], b: [PICO, answers('Wire.write(n++);', 'byte n = 4;')] }, ['a:A4 b:GP4', 'a:A5 b:GP5', 'a:GND1 b:GND1'], 0.03);
    expect(pico.text('a')).toBe('4 5 6');
    const python = talk({ a: [UNO, master(3)], b: [PICO, "from machine import I2CTarget, Pin\nt = I2CTarget(0, 8, mem=bytearray(b'abcdef'), scl=Pin(5), sda=Pin(4))\nt.irq(lambda x: print('end'))", 'python'] }, ['a:A4 b:GP4', 'a:A5 b:GP5', 'a:GND1 b:GND1'], 0.03);
    expect(python.text('a')).toBe('97 98 99');
    expect(python.text('b')).toBe('end');
  });

  it('sends over the UART of the chip with a check bit', () => {
    const sends = `void setup() { UBRR0 = 103; UCSR0C = _BV(UPM01) | _BV(UCSZ01) | _BV(UCSZ00); UCSR0B = _BV(TXEN0); delay(5); for (char c = 'a'; c < 'e'; c++) { while (!(UCSR0A & _BV(UDRE0))); UDR0 = c; } }\nvoid loop() {}`;
    const hears = `void setup() { Serial.begin(115200); Serial1.begin(9600, SERIAL_8E1); }\nvoid loop() { while (Serial1.available()) Serial.write(Serial1.read()); }`;
    const t = talk({ a: [UNO, sends], b: ['arduino/mega-2560-rev3', hears] }, ['a:D1 b:D19', 'a:GND1 b:GND1'], 0.03);
    expect(t.text('b')).toBe('abcd');
    expect(t.notes('b')).toEqual([]);
  });
});

describe('programs as people write them', () => {
  const MEGA = 'arduino/mega-2560-rev3';
  const SPI_WIRES = ['a:D13 b:D13', 'a:D12 b:D12', 'a:D11 b:D11', 'a:D10 b:D10', 'a:GND1 b:GND1'];
  const PICO_UNO = ['a:GP4 b:A4', 'a:GP5 b:A5', 'a:GND1 b:GND1'];

  it('listens with SPI.attachInterrupt', () => {
    const master = `#include <SPI.h>
void setup() { digitalWrite(SS, HIGH); SPI.begin(); SPI.setClockDivider(SPI_CLOCK_DIV8); delay(5); digitalWrite(SS, LOW); for (const char *p = "Hello\\r"; *p; p++) SPI.transfer(*p); digitalWrite(SS, HIGH); }
void loop() {}`;
    const slave = `#include <SPI.h>
char buf[20]; volatile byte at = 0; volatile bool done = false;
void setup() { Serial.begin(115200); SPCR |= bit(SPE); pinMode(MISO, OUTPUT); SPI.attachInterrupt(); }
ISR(SPI_STC_vect) { byte c = SPDR; if (at < sizeof buf - 1) { if (c == '\\r') done = true; else buf[at++] = c; } }
void loop() { if (done) { buf[at] = 0; Serial.println(buf); at = 0; done = false; } }`;
    const t = talk({ a: [UNO, master], b: [UNO, slave] }, SPI_WIRES, 0.02);
    expect(t.text('b')).toBe('Hello');
    expect([...t.notes('a'), ...t.notes('b')]).toEqual([]);
  });

  it('hears each byte in time, whichever board stands first on the desk', () => {
    // The called board is the first one here, and so far it was up to a millisecond ahead of the other.
    const slave = 'ISR(SPI_STC_vect) { SPDR = SPDR + 1; }\nvoid setup() { pinMode(MISO, OUTPUT); SPCR = _BV(SPE) | _BV(SPIE); }\nvoid loop() {}';
    const master = `#include <SPI.h>
void setup() { Serial.begin(115200); SPI.begin(); delay(5); digitalWrite(10, LOW); for (byte i = 5; i < 9; i++) { Serial.print(SPI.transfer(i)); Serial.print(' '); delayMicroseconds(20); } digitalWrite(10, HIGH); }
void loop() {}`;
    const t = talk({ a: [UNO, slave], b: [UNO, master] }, SPI_WIRES, 0.02);
    expect(t.text('b')).toBe('0 6 7 8');
    expect(t.notes('a')).toEqual([]);
    const pi = `import spidev, time
spi = spidev.SpiDev()
spi.open(0, 0)
spi.max_speed_hz = 100000
time.sleep(0.02)
print(spi.xfer2([1, 2, 3]))`;
    // At 100 kHz the interrupt gets its byte ready before the first edge of the next one.
    expect(talk({ a: ['raspberry-pi/4-model-b', pi, 'python'], b: [UNO, slave] }, ['a:GPIO10 b:D11', 'a:GPIO9 b:D12', 'a:GPIO11 b:D13', 'a:GPIO8 b:D10', 'a:GND1 b:GND1'], 0.05).text('a')).toBe('[0, 2, 3]');
  });

  it('goes on with the registers of SPI, Wire and Serial where the libraries stopped', () => {
    const t = talk({ a: [UNO, `#include <SPI.h>
#include <Wire.h>
unsigned long ask() { unsigned long t = micros(); Wire.requestFrom(8, 10); return (micros() - t) / 100; }
void setup() {
  Serial.begin(9600); SPI.begin(); Wire.begin(); delay(5);
  SPDR = 65; while (!(SPSR & _BV(SPIF))); Serial.println("sent");
  SPI.beginTransaction(SPISettings(1000000, LSBFIRST, SPI_MODE3)); Serial.println(SPCR, BIN);
  Serial.println(UBRR0); Serial.println(TWBR); Serial.println(ask()); TWBR = 12; Serial.println(ask());
}
void loop() {}`], b: [UNO, answers('Wire.write("0123456789");')] }, UNOS, 0.03);
    // 16 MHz / 8 / 9600 with the double speed, and 100 bits at 100 kHz, then at 400 kHz.
    expect(t.lines('a')).toEqual(['sent', '1111101', '207', '72', '10', '3']);
  });

  it('starts at main() without setup() and loop()', () => {
    const blink = talk({ a: [UNO, `#include <avr/io.h>
#include <util/delay.h>
void put(char c) { while (!(UCSR0A & (1 << UDRE0))); UDR0 = c; }
int main(void) {
  UBRR0L = 103; UCSR0B = 1 << TXEN0;
  put('0' + TCCR0B); put('0' + (SREG >> 7)); _delay_ms(5); put('!');
  while (1);
}`] }, [], 0.02);
    expect(blink.text('a')).toBe('00!');
    const stands = talk({ a: [UNO, 'int main() { Serial.begin(9600); Serial.print("a"); delay(1); Serial.print("b"); }'] }, [], 0.02);
    expect(stands.text('a')).toBe('a');
    expect(stands.notes('a')[0]).toContain('Write init(); as the first line of main()');
    expect(talk({ a: [UNO, 'void setup() { Serial.begin(9600); }\nvoid loop() { Serial.print("a"); delay(10); }\nint main() { init(); setup(); for (;;) loop(); }'] }, [], 0.025).text('a')).toBe('aaa');
    const { items } = desk({ a: ESP }, []);
    expect(build('int main() { return 0; }', items.get(ESP)!).problem?.text.en).toContain('the board package brings the main() function');
  });

  it('reads messages with the functions of every Stream', () => {
    const t = talk({ a: [UNO, `#include <Wire.h>
void setup() { Serial.begin(115200); Wire.begin(); Wire.setTimeout(20); delay(5); Wire.requestFrom(8, 9); int t = Wire.parseInt(); int h = Wire.parseInt(); Serial.println(t + h); Wire.requestFrom(8, 9); Serial.println(Wire.readStringUntil(',')); }
void loop() {}`], b: [UNO, answers('Wire.print("21,55\\n");')] }, UNOS, 0.05);
    expect(t.lines('a')).toEqual(['76', '21']);
    const stuck = talk({ a: [UNO, '#include <Wire.h>\nvoid setup() { Wire.begin(); delay(5); Wire.beginTransmission(8); Wire.write("on"); Wire.endTransmission(); }\nvoid loop() {}'], b: [UNO, '#include <Wire.h>\nvoid take(int n) { Serial.print("a"); Serial.print(Wire.readString()); }\nvoid setup() { Serial.begin(9600); Wire.begin(8); Wire.onReceive(take); }\nvoid loop() {}'] }, UNOS, 1.2);
    expect(stuck.text('b')).toBe('a');
    expect(stuck.notes('b')[0]).toContain('millis() stands still inside of the Wire.onReceive function');
  });

  it('gets stuck where a real Uno does: Wire inside of an interrupt', () => {
    const t = talk({ a: [UNO, asks(1)], b: [UNO, answers('Wire.beginTransmission(9); Wire.endTransmission(); Wire.write(7);')] }, UNOS, 0.05);
    expect(t.text('a')).toBe('');
    expect(t.notes('b')[0]).toContain('on this board Wire works with interrupts');
  });

  it('sends nothing when a list is too long for one answer', () => {
    const t = talk({ a: [UNO, asks(3)], b: [UNO, answers('byte list[40]; memset(list, 7, 40); Serial.print(Wire.write(list, 40));')] }, UNOS, 0.03);
    // twi_transmit takes a list as a whole or not at all, and write() gives the number back in any case.
    expect(t.text('a')).toBe('3 0 255 255');
    expect(t.text('b')).toBe('40');
    expect(t.notes('b')[0]).toContain('sent nothing at all');
  });

  it('waits as long as the core of the board does, and names the function that this core has', () => {
    const hangs = answers('while (1);');
    const pico = talk({ a: [PICO, asks(1, 'Wire.setTimeout(20);').replace('Serial.println();', 'Serial.println(Wire.getTimeoutFlag());')], b: [UNO, hangs] }, PICO_UNO, 0.05);
    expect(pico.text('a')).toBe('01');
    expect(pico.notes('a')[0]).toContain('for 20 ms');
    expect(talk({ a: [ESP, asks(1, 'Wire.setTimeOut(10);')], b: [UNO, hangs] }, ['a:GPIO21 b:A4', 'a:GPIO22 b:A5', 'a:GND1 b:GND1'], 0.05).notes('a')[0]).toContain('for 10 ms');
    expect(talk({ a: [PICO, asks(1, 'Wire.setWireTimeout(20);')] }, [], 0.05).problem('a')).toBe('This board has no Wire.setWireTimeout(). Write Wire.setTimeout(25); instead.');
    // A Pico that talks to itself over its two connections waits for nobody.
    const both = `#include <Wire.h>
void setup() { Serial.begin(115200); Wire.setSDA(0); Wire.setSCL(1); Wire.begin(); Wire1.setSDA(2); Wire1.setSCL(3); Wire1.begin(0x30); Wire1.onRequest([]() { Wire1.write(5); }); delay(5); Wire.requestFrom(0x30, 1); Serial.println(Wire.read()); }
void loop() {}`;
    const one = talk({ a: [PICO, both] }, ['a:GP0 a:GP2', 'a:GP1 a:GP3'], 0.05);
    expect(one.text('a')).toBe('5');
    expect(one.notes('a')).toEqual([]);
  });

  it('knows the other ways to open a line', () => {
    const takes = (begin: string, item = 'size_t') => `#include <Wire.h>\nvoid take(${item} n) { while (Wire.available()) Serial.print((char)Wire.read()); }\nvoid setup() { Serial.begin(115200); ${begin} Wire.onReceive(take); }\nvoid loop() {}`;
    const sends = '#include <Wire.h>\nvoid setup() { Serial.begin(9600); Wire.begin(); delay(5); Wire.beginTransmission(0x42); Wire.write("hi"); Serial.print(Wire.endTransmission()); }\nvoid loop() {}';
    // On an ESP8266 the third value is the address of the board itself.
    expect(talk({ a: [UNO, sends], b: ['wemos/d1-mini', takes('Wire.begin(D2, D1, 0x42);')] }, ['a:A4 b:D2', 'a:A5 b:D1', 'a:GND1 b:GND'], 0.03).text('b')).toBe('hi');
    const second = '#include <Wire.h>\nTwoWire other(PB3, PB10);\nvoid setup() { Serial.begin(9600); other.begin(); delay(5); other.beginTransmission(0x42); Serial.print(other.endTransmission()); other.beginTransmission(0x43); Serial.print(other.endTransmission()); }\nvoid loop() {}';
    expect(talk({ a: ['stmicroelectronics/nucleo-f401re', second], b: [UNO, takes('Wire.begin(0x42);', 'int')] }, ['a:D3 b:A4', 'a:D6 b:A5', 'a:GND_1 b:GND1'], 0.03).text('a')).toBe('02');
    expect(talk({ a: [UNO, '#include <Wire.h>\nvoid setup() { Wire1.begin(); }\nvoid loop() {}'] }, [], 0.01).problem('a')).toContain('only one I2C bus and no Wire1');
    expect(talk({ a: [UNO, '#include <Wire.h>\nvoid setup() { Wire.begin(); Wire.beginTransmission(8); Wire.send(1); }\nvoid loop() {}'] }, [], 0.01).problem('a')).toBe('Wire.send() is gone. Write Wire.write() instead.');
    // The number of a register goes out first.
    const place = '#include <Wire.h>\nbyte at = 0;\nvoid take(int n) { at = Wire.read(); }\nvoid give() { Wire.write(at); Wire.write(at + 1); }\nvoid setup() { Wire.begin(8); Wire.onReceive(take); Wire.onRequest(give); }\nvoid loop() {}';
    expect(talk({ a: [UNO, asks(2).replace('8, 2)', '8, 2, 0x10, 1, true)')], b: [UNO, place] }, UNOS, 0.03).text('a')).toBe('2 16 17');
  });

  it('opens the second SPI of an ESP32 and of a Pico', () => {
    const esp = `#include <SPI.h>
SPIClass hspi(HSPI);
void setup() { Serial.begin(115200); hspi.begin(); hspi.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0)); byte a[3] = {1, 2, 3}, b[3]; hspi.transferBytes(a, b, 3); Serial.print(b[2]); hspi.write(5); hspi.write16(0x1234); hspi.writeBytes(a, 3); hspi.endTransaction(); Serial.print(hspi.pinSS()); }
void loop() {}`;
    // The usual pins of HSPI are 14, 12, 13 and 15.
    expect(talk({ a: [ESP, esp] }, ['a:GPIO12 a:GPIO13'], 0.02).text('a')).toBe('315');
    const pico = `#include <SPI.h>
void setup() { Serial.begin(115200); SPI1.setRX(8); SPI1.setCS(9); SPI1.setSCK(10); SPI1.setTX(11); SPI1.begin(true); byte a[2] = {7, 8}, b[2]; SPI1.transfer(a, b, 2); Serial.print(b[0]); Serial.print(b[1]); }
void loop() {}`;
    expect(talk({ a: [PICO, pico] }, ['a:GP8 a:GP11'], 0.02).text('a')).toBe('78');
  });

  it('calls a function when a serial line brings something', () => {
    const wires = ['a:D18 b:GPIO16', 'a:GND1 b:GND1'];
    const sends = 'void setup() { Serial1.begin(9600); delay(5); Serial1.print("GPS,1"); }\nvoid loop() {}';
    const esp = (more: string, begin = 'Serial2.begin(9600, SERIAL_8N1, 16, -1);') => `void show() { Serial.print('['); while (Serial2.available()) Serial.print((char)Serial2.read()); Serial.print(']'); }\nvoid setup() { Serial.begin(115200); ${begin} ${more} }\nvoid loop() {}`;
    // Up to 57600 baud the chip speaks up after each byte, unless it is to wait for the end.
    expect(talk({ a: [MEGA, sends], b: [ESP, esp('Serial2.onReceive(show);')] }, wires, 0.02).text('b')).toBe('[G][P][S][,][1]');
    expect(talk({ a: [MEGA, sends], b: [ESP, esp('Serial2.onReceive(show, true);')] }, wires, 0.02).text('b')).toBe('[GPS,1]');
    expect(talk({ a: [MEGA, sends], b: [ESP, `${esp('')}\nvoid serialEvent2() { show(); }`] }, wires, 0.02).text('b')).toBe('[G][P][S][,][1]');
    expect(talk({ a: [MEGA, sends], b: [MEGA, 'void setup() { Serial.begin(115200); Serial3.begin(9600); }\nvoid loop() {}\nvoid serialEvent3() { while (Serial3.available()) Serial.print((char)Serial3.read()); }'] }, ['a:D18 b:D15', 'a:GND1 b:GND1'], 0.02).text('b')).toBe('GPS,1');
    expect(talk({ a: [MEGA, 'void got() {}\nvoid setup() { Serial1.begin(9600); Serial1.onReceive(got); }\nvoid loop() {}'] }, [], 0.01).problem('a')).toContain('write a function serialEvent1()');
  });

  it('says so when the TX pins are joined, even if one of them is silent', () => {
    const t = talk({ a: [UNO, 'void setup() { Serial.begin(9600); }\nvoid loop() { Serial.println("a"); delay(10); }'], b: [UNO, 'void setup() { Serial.begin(9600); }\nvoid loop() { while (Serial.available()) Serial.write(Serial.read()); }'] }, ['a:D1 b:D1', 'a:D0 b:D0', 'a:GND1 b:GND1'], 0.03);
    expect(t.notes('a')[0]).toContain('The TX pins of two boards are connected');
  });

  it('tells each call of a Python function what it is about', () => {
    const target = `from machine import Pin, I2CTarget
def on(t):
    print(t.irq().flags(), t.memaddr)
t = I2CTarget(0, addr=0x42, mem=bytearray(8), scl=Pin(5), sda=Pin(4))
t.irq(on)`;
    const master = `from machine import Pin, I2C
import time
time.sleep_ms(20)
i = I2C(0, scl=Pin(5), sda=Pin(4))
i.writeto_mem(0x42, 2, b'hi')
i.readfrom_mem(0x42, 2, 2)
i.readfrom_mem(0x42, 0, 4)`;
    const t = talk({ a: [PICO, target, 'python'], b: [PICO, master, 'python'] }, ['a:GP4 b:GP4', 'a:GP5 b:GP5', 'a:GND1 b:GND1'], 0.05);
    expect(t.lines('a')).toEqual(['32 2', '16 2', '16 0']);
  });

  it('puts two bytes together with word()', () => {
    expect(talk({ a: [UNO, 'void setup() { Serial.begin(9600); byte h = 4, l = 210; Serial.print(word(h, l)); Serial.print(word(7)); }\nvoid loop() {}'] }, [], 0.02).text('a')).toBe('12347');
    const { items } = desk({ a: UNO }, []);
    expect(build('void setup() { int x = int(1, 2); }\nvoid loop() {}', items.get(UNO)!).problem?.text.en).toBe('Only one value fits here.');
  });
});
