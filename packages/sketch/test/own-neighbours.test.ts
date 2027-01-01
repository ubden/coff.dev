import { describe, expect, it } from 'vitest';
import { chip, OwnDesk } from './own-desk.ts';

const HEAD = '#include "wokwi-api.h"\n#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n';
const UNO = 'arduino/uno-r3';
const PICO = 'raspberry-pi/pico';

/** A memory whose pin A0 chooses its address, so it has to hear every one. WP keeps it from writing. */
const MEMORY = chip(
  ['VCC', 'GND', 'SCL', 'SDA', 'A0', 'WP'],
  `${HEAD}
typedef struct { pin_t a0, wp; uint8_t at; bool first; uint8_t mem[256]; } chip_t;
static bool on_connect(void *u, uint32_t address, bool read) {
  chip_t *c = u;
  if (address != (0x50 | pin_read(c->a0))) return false;
  if (!read) c->first = true;
  printf(read ? "read " : "write ");
  return true;
}
static uint8_t on_read(void *u) { chip_t *c = u; printf("< "); return c->mem[c->at++]; }
static bool on_write(void *u, uint8_t data) {
  chip_t *c = u;
  if (c->first) { c->at = data; c->first = false; return true; }
  if (pin_read(c->wp)) return false;
  c->mem[c->at++] = data;
  return true;
}
static void on_disconnect(void *u) { printf("over\\n"); }
void chip_init() {
  chip_t *c = calloc(1, sizeof(chip_t));
  memset(c->mem, 0xff, 256);
  c->a0 = pin_init("A0", INPUT_PULLDOWN);
  c->wp = pin_init("WP", INPUT_PULLDOWN);
  const i2c_config_t config = { .user_data = c, .address = 0, .scl = pin_init("SCL", INPUT), .sda = pin_init("SDA", INPUT), .connect = on_connect, .read = on_read, .write = on_write, .disconnect = on_disconnect };
  i2c_init(&config);
}`,
);
/** Two of them on the same wires. The second one has A0 at plus. */
const two = (plus: string, sda: string, scl: string, more: string[] = []) => ['c', 'd'].flatMap((n) => [`u:${plus} ${n}:VCC`, `u:GND1 ${n}:GND`, `u:${sda} ${n}:SDA`, `u:${scl} ${n}:SCL`]).concat(`u:${plus} d:A0`, more);
const pair = (board: string) => ({ u: board, c: 'own/m', d: 'own/m' });
const once = (head: string, body: string): string => `${head}\nvoid setup() {\nSerial.begin(115200);\n${body}\n}\nvoid loop() {}`;

describe('two chips on one bus that hear every address', () => {
  it('are both asked, and each keeps its own bytes', () => {
    const d = new OwnDesk({ m: MEMORY }, pair(UNO), two('5V', 'A4', 'A5'), once('#include <Wire.h>', `Wire.begin();
      for (int a = 1; a < 127; a++) { Wire.beginTransmission(a); if (!Wire.endTransmission()) Serial.println(a, HEX); }
      for (int a = 0x50; a < 0x52; a++) { Wire.beginTransmission(a); Wire.write(3); Wire.write(a); Serial.println(Wire.endTransmission()); }
      for (int a = 0x50; a < 0x52; a++) { Wire.beginTransmission(a); Wire.write(3); Wire.endTransmission(false); Wire.requestFrom(a, 1); Serial.println(Wire.read(), HEX); }`)).run(0.3);
    expect(d.text.split('\n')).toEqual(['50', '51', '0', '0', '50', '51']);
    expect(d.notes).toEqual([]);
  });

  it('say so when both answer at one address', () => {
    const d = new OwnDesk({ m: MEMORY }, pair(UNO), two('5V', 'A4', 'A5').slice(0, -1), once('#include <Wire.h>', 'Wire.begin(); Wire.beginTransmission(0x50); Wire.write(3); Serial.println(Wire.endTransmission());')).run(0.05);
    expect(d.text).toBe('0');
    expect(d.notes).toEqual([expect.stringContaining('Test and Test have the same I2C address: 0x50')]);
    expect(d.log('d')).toEqual(['write over']);
  });

  it('get each byte once from a program that works the registers', () => {
    const d = new OwnDesk({ m: MEMORY }, pair(UNO), two('5V', 'A4', 'A5', ['u:5V d:WP']), `
      void go(uint8_t c) { TWCR = c; while (!(TWCR & (1 << TWINT))); }
      void start() { go((1 << TWINT) | (1 << TWSTA) | (1 << TWEN)); }
      uint8_t put(uint8_t b) { TWDR = b; go((1 << TWINT) | (1 << TWEN)); return TWSR & 0xF8; }
      uint8_t get(bool more) { go((1 << TWINT) | (1 << TWEN) | (more ? (1 << TWEA) : 0)); return TWDR; }
      void stop() { TWCR = (1 << TWINT) | (1 << TWSTO) | (1 << TWEN); while (TWCR & (1 << TWSTO)); }
      void setup() {
        Serial.begin(115200);
        TWBR = 72;
        start(); put(0x50 << 1); put(3); put(7); Serial.println(put(8), HEX); stop();
        start(); put(0x50 << 1); put(3); start(); Serial.println(put(0x50 << 1 | 1), HEX); Serial.println(get(true)); Serial.println(get(false)); stop();
        start(); put(0x51 << 1); put(3); Serial.println(put(7), HEX); stop();
        start(); Serial.println(put(0x52 << 1), HEX); stop();
      }
      void loop() {}`).run(0.05);
    // 0x30: the byte was refused. 0x20: nobody has this address.
    expect(d.text.split('\n')).toEqual(['28', '40', '7', '8', '30', '20']);
    expect(d.log()).toEqual(['write over', 'write over', 'read < < over']);
  });

  it('answer MicroPython, and smbus2 on a Raspberry Pi', () => {
    const pico = new OwnDesk({ m: MEMORY }, pair(PICO), two('3V3', 'GP4', 'GP5'), `
from machine import Pin, I2C, SoftI2C
for i2c in (I2C(0, sda=Pin(4), scl=Pin(5)), SoftI2C(sda=Pin(4), scl=Pin(5))):
    i2c.writeto_mem(0x50, 3, b'\\x01')
    i2c.writeto_mem(0x51, 3, b'\\x02')
    print(i2c.scan(), i2c.readfrom_mem(0x50, 3, 2), i2c.readfrom_mem(0x51, 3, 1))
`, 'python').run(0.3);
    expect(pico.text.split('\n').slice(0, 2)).toEqual(new Array(2).fill("[80, 81] b'\\x01\\xff' b'\\x02'"));
    const pi = new OwnDesk({ m: MEMORY }, pair('raspberry-pi/5'), two('3V3_1', 'GPIO2', 'GPIO3'), `
from smbus2 import SMBus
bus = SMBus(1)
bus.write_byte_data(0x50, 3, 1)
bus.write_i2c_block_data(0x51, 3, [2, 3])
print(bus.read_byte_data(0x50, 3), bus.read_i2c_block_data(0x51, 3, 2))
try:
    bus.read_byte(0x52)
except OSError as e:
    print(e)
`, 'python').run(0.5);
    expect(pi.text.split('\n')).toEqual(['1 [2, 3]', '[Errno 121] Remote I/O error']);
    expect(pi.notes).toEqual([expect.stringContaining('The chip "Test" heard the address 0x52 but did not answer')]);
  });

  it('hear a program that makes the signals itself', () => {
    const d = new OwnDesk({ m: MEMORY }, pair(UNO), two('5V', 'D4', 'D5'), `
      #define DATA 4
      #define CLOCK 5
      void up(int pin) { pinMode(pin, INPUT_PULLUP); delayMicroseconds(4); }
      void down(int pin) { digitalWrite(pin, LOW); pinMode(pin, OUTPUT); delayMicroseconds(4); }
      void start() { up(DATA); up(CLOCK); down(DATA); down(CLOCK); }
      void stop() { down(DATA); up(CLOCK); up(DATA); }
      bool put(byte b) {
        for (int i = 7; i >= 0; i--) { if (bitRead(b, i)) up(DATA); else down(DATA); up(CLOCK); down(CLOCK); }
        up(DATA); up(CLOCK); bool yes = !digitalRead(DATA); down(CLOCK); return yes;
      }
      byte get(bool more) {
        byte b = 0; up(DATA);
        for (int i = 0; i < 8; i++) { up(CLOCK); b = b << 1 | digitalRead(DATA); down(CLOCK); }
        if (more) down(DATA); up(CLOCK); down(CLOCK); up(DATA); return b;
      }
      void setup() {
        Serial.begin(115200);
        start(); Serial.print(put(0xA2)); Serial.print(put(3)); Serial.print(put(0x5A)); Serial.println(put(0xA5)); stop();
        start(); put(0xA2); put(3); start(); Serial.println(put(0xA3)); Serial.println(get(true), HEX); Serial.println(get(false), HEX); stop();
        start(); Serial.println(put(0xA4)); stop();
      }
      void loop() {}`).run(0.1);
    expect(d.text.split('\n')).toEqual(['1111', '1', '5A', 'A5', '0']);
    expect(d.log('d')).toEqual(['write over', 'write over', 'read < < over']);
    expect(d.log('c')).toEqual([]);
  });

  it('work beside a board that is called', () => {
    const wires = [...two('5V', 'A4', 'A5'), 'u:A4 b:A4', 'u:A5 b:A5', 'u:GND1 b:GND1'];
    const called = (address: string) => once('#include <Wire.h>\nvoid take(int n) { Serial.print(n); while (Wire.available()) { Serial.print(" "); Serial.print(Wire.read()); } Serial.println(); }\nvoid give() { Wire.write(5); }', `Wire.begin(${address}); Wire.onReceive(take); Wire.onRequest(give);`);
    const asks = once('#include <Wire.h>\nint say(int a, int x, int y) { Wire.beginTransmission(a); Wire.write(x); Wire.write(y); return Wire.endTransmission(); }', `Wire.begin(); delay(20);
      Serial.print(say(8, 1, 2)); Serial.println(say(0x51, 3, 77));
      Wire.requestFrom(8, 1); Serial.println(Wire.read());
      Wire.beginTransmission(0x51); Wire.write(3); Wire.endTransmission(false); Wire.requestFrom(0x51, 1); Serial.println(Wire.read());`);
    const d = new OwnDesk({ m: MEMORY }, { ...pair(UNO), b: UNO }, wires, asks, 'arduino', { b: called('8') }).run(0.1);
    expect(d.text.split('\n')).toEqual(['00', '5', '77']);
    expect(d.rig.controllers[1]!.text.trim()).toBe('2 1 2');
    expect(d.notes).toEqual([]);
    const both = new OwnDesk({ m: MEMORY }, { ...pair(UNO), b: UNO }, wires, asks, 'arduino', { b: called('0x51') }).run(0.1);
    expect(both.notes).toContainEqual(expect.stringContaining('Arduino Uno R3 and Test have the same I2C address: 0x51'));
    // Also then each message of the chip has an end.
    expect(both.log('d')).toEqual(['write over', 'write over', 'read < over']);
  });
});

describe('a chip that does not answer', () => {
  const WIRES = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'];
  const asks = once('#include <Wire.h>', 'Wire.begin(); Serial.println(Wire.requestFrom(0x33, 2)); Serial.println(Wire.requestFrom(0x33, 2)); Serial.println("on");');

  it('because its program hangs in the middle of a message', () => {
    const d = new OwnDesk({ h: chip(['VCC', 'GND', 'SDA', 'SCL'], `${HEAD}static int n;
      static uint8_t on_read(void *u) { while (n++); return 5; }
      void chip_init() { const i2c_config_t c = { .address = 0x33, .scl = pin_init("SCL", INPUT), .sda = pin_init("SDA", INPUT), .read = on_read }; i2c_init(&c); }`) }, { u: UNO, c: 'own/h' }, WIRES, asks).run(0.1);
    expect(d.text.split('\n')).toEqual(['2', '0', 'on']);
    expect(d.wrong()).toContain('6: The program of the chip got stuck here');
    expect(d.notes).toEqual(['The chip "Test" does not answer because its program has stopped. The log of the chip says why.']);
  });

  it('because it only looks at the pins', () => {
    const d = new OwnDesk({ h: chip(['VCC', 'GND', 'SDA', 'SCL'], `${HEAD}static void moved(void *u, pin_t p, uint32_t v) {}
      void chip_init() { const pin_watch_config_t w = { .edge = BOTH, .pin_change = moved }; pin_watch(pin_init("SDA", INPUT), &w); pin_watch(pin_init("SCL", INPUT), &w); }`) }, { u: UNO, c: 'own/h' }, WIRES, asks).run(0.1);
    expect(d.notes).toEqual(['The chip "Test" is on these wires, but it does not listen to I2C: there is no i2c_init in its program. Messages over I2C reach a chip only through i2c_init.']);
  });

  it('because the library knows the finished part only', () => {
    const PLAIN = chip(['VCC', 'GND', 'A', 'B'], `${HEAD}void chip_init() { pin_init("A", INPUT_PULLUP); pin_init("B", INPUT_PULLUP); }`);
    const told = (code: string) => new OwnDesk({ h: PLAIN }, { u: UNO, c: 'own/h' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D2 c:A', 'u:D3 c:B'], code).run(0.1).notes;
    const deaf = (name: string) => [`The library for ${name} only talks to the finished parts here, so your own chip "Test" does not hear it. Make the signals in your program yourself with the pin: those reach the chip.`];
    expect(told(once('#include <DHT.h>\nDHT dht(2, DHT22);', 'dht.begin(); dht.readTemperature();'))).toEqual(deaf('DHT'));
    expect(told(once('#include <OneWire.h>\nOneWire w(2);', 'w.reset();'))).toEqual(deaf('OneWire'));
    expect(told(once('#include <TM1637Display.h>\nTM1637Display d(2, 3);', 'd.setBrightness(7); d.showNumberDec(1);'))).toEqual(deaf('TM1637'));
    expect(told(once('#include <HX711.h>\nHX711 s;', 's.begin(2, 3); s.is_ready();'))).toEqual(deaf('HX711'));
  });
});

describe('a display with a library that moves the pins', () => {
  it('reaches the chip, and nobody asks for another display', () => {
    const d = new OwnDesk({ l: chip(['VCC', 'GND', 'RS', 'E', 'D4', 'D5', 'D6', 'D7'], `${HEAD}static pin_t d[4], rs; static int n, v;
      static void on_e(void *u, pin_t p, uint32_t x) {
        int half = 0;
        for (int i = 0; i < 4; i++) half |= pin_read(d[i]) << i;
        v = v << 4 | half;
        if (++n % 2 == 0 && pin_read(rs)) printf("%c", v & 255);
      }
      void chip_init() {
        char name[3] = "D4";
        for (int i = 0; i < 4; i++) { name[1] = '4' + i; d[i] = pin_init(name, INPUT); }
        rs = pin_init("RS", INPUT);
        const pin_watch_config_t w = { .edge = FALLING, .pin_change = on_e };
        pin_watch(pin_init("E", INPUT), &w);
      }`) }, { u: UNO, c: 'own/l' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D12 c:RS', 'u:D11 c:E', 'u:D5 c:D4', 'u:D4 c:D5', 'u:D3 c:D6', 'u:D2 c:D7'], once('#include <LiquidCrystal.h>\nLiquidCrystal lcd(12, 11, 5, 4, 3, 2);', 'lcd.begin(16, 2); lcd.print("hello");')).run(0.2);
    expect(d.log()).toEqual(['hello']);
    expect(d.notes).toEqual([]);
  });
});

describe('SPI', () => {
  /** Gives the same two bytes each time it is chosen. */
  const giver = (mode: number) => chip(['VCC', 'GND', 'SCK', 'MISO', 'CS'], `${HEAD}static spi_dev_t spi; static uint8_t b[2];
      static void chosen(void *u, pin_t p, uint32_t v) { if (v) { spi_stop(spi); return; } b[0] = 0xA5; b[1] = 0x3D; spi_start(spi, b, 2); }
      void chip_init() {
        const spi_config_t c = { .sck = pin_init("SCK", INPUT), .mosi = NO_PIN, .miso = pin_init("MISO", INPUT), .mode = ${mode} };
        spi = spi_init(&c);
        const pin_watch_config_t w = { .edge = BOTH, .pin_change = chosen };
        pin_watch(pin_init("CS", INPUT_PULLUP), &w);
      }`);
  const WIRES = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D12 c:MISO', 'u:D13 c:SCK', 'u:D10 c:CS'];

  it('keeps the last bit on the wire until the clock turns, for programs that read it late', () => {
    const d = new OwnDesk({ g: giver(0) }, { u: UNO, c: 'own/g' }, WIRES, `
      byte take() { byte r = 0; for (int i = 0; i < 8; i++) { digitalWrite(13, HIGH); r = r << 1 | digitalRead(12); digitalWrite(13, LOW); } return r; }
      void setup() { Serial.begin(115200); pinMode(10, OUTPUT); digitalWrite(10, HIGH); pinMode(13, OUTPUT); pinMode(12, INPUT); digitalWrite(10, LOW); Serial.println(take(), HEX); Serial.println(take(), HEX); digitalWrite(10, HIGH); }
      void loop() {}`).run(0.1);
    expect(d.text.split('\n')).toEqual(['A5', '3D']);
  });

  it('says so when the two ends use different modes', () => {
    const notes = (mode: number, line: string) => new OwnDesk({ g: giver(mode) }, { u: UNO, c: 'own/g' }, WIRES, once('#include <SPI.h>', `pinMode(10, OUTPUT); SPI.begin(); SPI.beginTransaction(SPISettings(1000000, MSBFIRST, ${line})); digitalWrite(10, LOW); SPI.transfer(0); digitalWrite(10, HIGH);`)).run(0.05).notes;
    expect(notes(1, 'SPI_MODE0')).toEqual(['This program uses SPI_MODE0, but Test expects SPI_MODE1. On real wires the bytes get spoiled. Both sides need the same mode.']);
    // Both look at the line when the clock goes up.
    expect(notes(3, 'SPI_MODE0')).toEqual([]);
  });
});
