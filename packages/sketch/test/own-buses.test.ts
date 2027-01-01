import { describe, expect, it } from 'vitest';
import { chip, OwnDesk } from './own-desk.ts';

const HEAD = '#include "wokwi-api.h"\n#include <stdio.h>\n#include <stdlib.h>\n';
const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const once = (head: string, body: string): string => `${head}\nvoid setup() {\nSerial.begin(115200);\n${body}\n}\nvoid loop() {}`;

describe('I2C', () => {
  /** A small memory with an address inside, as people write it. */
  const MEMORY = `${HEAD}
typedef struct { uint8_t mem[128]; uint8_t pointer; bool first; } chip_t;
static bool on_connect(void *user_data, uint32_t address, bool connect) { chip_t *c = user_data; c->first = !connect; printf("connect %02x %s\\n", address, connect ? "read" : "write"); return true; }
static uint8_t on_read(void *user_data) { chip_t *c = user_data; return c->mem[c->pointer++ & 0x7f]; }
static bool on_write(void *user_data, uint8_t data) {
  chip_t *c = user_data;
  if (c->first) { c->pointer = data; c->first = false; return true; }
  if (c->pointer >= 0x40) return false;
  c->mem[c->pointer++] = data;
  return true;
}
static void on_disconnect(void *user_data) { printf("over\\n"); }
void chip_init() {
  chip_t *c = malloc(sizeof(chip_t));
  for (int i = 0; i < 128; i++) c->mem[i] = 0xff;
  const i2c_config_t config = {
    .user_data = c,
    .address = 0x42,
    .scl = pin_init("SCL", INPUT),
    .sda = pin_init("SDA", INPUT),
    .connect = on_connect,
    .read = on_read,
    .write = on_write,
    .disconnect = on_disconnect,
  };
  i2c_init(&config);
}`;
  const PINS = ['VCC', 'GND', 'SCL', 'SDA'];
  const wires = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'];
  const desk = (body: string, code = MEMORY, more = {}) => new OwnDesk({ t: chip(PINS, code, more) }, { u: UNO, c: 'own/t' }, wires, once('#include <Wire.h>', `Wire.begin();\n${body}`));

  it('keeps bytes and gives them back', () => {
    const d = desk(`
      Wire.beginTransmission(0x42); Wire.write(5); Wire.write(11); Wire.write(22); Serial.println(Wire.endTransmission());
      Wire.beginTransmission(0x42); Wire.write(5); Wire.endTransmission(false);
      Wire.requestFrom(0x42, 3);
      while (Wire.available()) Serial.println(Wire.read());`).run(0.1);
    expect(d.wrong()).toBeUndefined();
    expect(d.text.split('\n')).toEqual(['0', '11', '22', '255']);
    expect(d.log()).toEqual(['connect 42 write', 'over', 'connect 42 write', 'over', 'connect 42 read', 'over']);
    expect(d.notes).toEqual([]);
  });

  it('refuses a byte, and is found by a scanner', () => {
    const d = desk(`
      Wire.beginTransmission(0x42); Wire.write(0x40); Wire.write(1); Serial.println(Wire.endTransmission());
      for (int a = 1; a < 127; a++) { Wire.beginTransmission(a); if (!Wire.endTransmission()) Serial.println(a, HEX); }`).run(0.3);
    expect(d.text.split('\n')).toEqual(['3', '42']);
  });

  it('does not answer while its program says no', () => {
    const d = desk('Wire.beginTransmission(0x42); Wire.write(1); Serial.println(Wire.endTransmission()); Serial.println(Wire.requestFrom(0x42, 2));', MEMORY.replace('return true; }', 'return false; }')).run(0.1);
    expect(d.text.split('\n')).toEqual(['2', '0']);
    expect(d.notes).toEqual(['The chip "Test" heard the address 0x42 but did not answer: connect in its program gave false.']);
  });

  it('listens at every address with the address 0, and at several', () => {
    const all = `${HEAD}
      static bool on_connect(void *u, uint32_t address, bool read) { return address == 0x20 || address == 0x21; }
      static uint8_t on_read(void *u) { return 7; }
      static bool also(void *u, uint32_t address, bool read) { return true; }
      static uint8_t other(void *u) { return *(uint8_t *)u; }
      static uint8_t value = 99;
      void chip_init() {
        i2c_config_t c = { .address = 0, .scl = pin_init("SCL", INPUT_PULLUP), .sda = pin_init("SDA", INPUT_PULLUP), .connect = on_connect, .read = on_read };
        i2c_init(&c);
        c.address = 0x50; c.connect = also; c.read = other; c.user_data = &value;
        i2c_init(&c);
      }`;
    const d = desk('for (int a = 1; a < 127; a++) { Wire.beginTransmission(a); if (!Wire.endTransmission()) { Wire.requestFrom(a, 1); Serial.print(a, HEX); Serial.print(" "); Serial.println(Wire.read()); } }', all).run(0.3);
    expect(d.wrong()).toBeUndefined();
    expect(d.text.split('\n')).toEqual(['20 7', '21 7', '50 99']);
  });

  it('follows a slider', () => {
    const d = new OwnDesk({ t: chip(PINS, `${HEAD}
      static uint32_t light;
      static uint8_t next; 
      static bool on_connect(void *u, uint32_t a, bool r) { next = 0; return true; }
      static uint8_t on_read(void *u) { uint16_t v = attr_read(light); return next++ ? v & 0xFF : v >> 8; }
      void chip_init(void) {
        light = attr_init("light", 0);
        const i2c_config_t c = { .address = 0x23, .scl = pin_init("SCL", INPUT), .sda = pin_init("SDA", INPUT), .connect = on_connect, .read = on_read };
        i2c_init(&c);
      }`, { controls: [{ id: 'light', label: 'Light', type: 'range', min: 0, max: 1000, step: 1, start: 300 }] }) }, { u: UNO, c: 'own/t' }, wires, `#include <Wire.h>
      void setup() { Serial.begin(115200); Wire.begin(); }
      void loop() { Wire.requestFrom(0x23, 2); int v = Wire.read() << 8; v |= Wire.read(); Serial.println(v); delay(100); }`);
    d.run(0.15);
    expect(d.text.split('\n')).toEqual(['300', '300']);
    d.hold('c', { sense: { light: 777 } }).run(0.1);
    expect(d.text.split('\n').at(-1)).toBe('777');
  });

  it('works with a Python program on a Pico', () => {
    const d = new OwnDesk({ t: chip(PINS, MEMORY) }, { u: 'raspberry-pi/pico', c: 'own/t' }, ['u:3V3 c:VCC', 'u:GND1 c:GND', 'u:GP4 c:SDA', 'u:GP5 c:SCL'], `
from machine import Pin, I2C
i2c = I2C(0, sda=Pin(4), scl=Pin(5))
print([hex(a) for a in i2c.scan()])
i2c.writeto_mem(0x42, 3, b'\\x01\\x02')
print(i2c.readfrom_mem(0x42, 3, 3))
`, 'python').run(0.3);
    expect(d.text.split('\n')).toEqual(["['0x42']", "b'\\x01\\x02\\xff'", '>>>']);
  });
});

describe('SPI', () => {
  /** Gives back what came the time before, with every bit turned round. */
  const ECHO = `${HEAD}
typedef struct { pin_t cs; spi_dev_t spi; uint8_t buffer[4]; } chip_t;
static void done(void *user_data, uint8_t *buffer, uint32_t count) {
  chip_t *c = (chip_t *)user_data;
  printf("%u bytes:", count);
  for (int i = 0; i < count; i++) { printf(" %02x", buffer[i]); buffer[i] = ~buffer[i]; }
  printf("\\n");
  if (pin_read(c->cs) == LOW) spi_start(c->spi, c->buffer, sizeof(c->buffer));
}
static void selected(void *user_data, pin_t pin, uint32_t value) {
  chip_t *c = (chip_t *)user_data;
  if (value == LOW) spi_start(c->spi, c->buffer, sizeof(c->buffer)); else spi_stop(c->spi);
}
void chip_init(void) {
  chip_t *c = malloc(sizeof(chip_t));
  c->cs = pin_init("CS", INPUT_PULLUP);
  for (int i = 0; i < 4; i++) c->buffer[i] = 0xA0 + i;
  const pin_watch_config_t w = { .edge = BOTH, .pin_change = selected, .user_data = c };
  pin_watch(c->cs, &w);
  const spi_config_t s = { .sck = pin_init("SCK", INPUT), .mosi = pin_init("MOSI", INPUT), .miso = pin_init("MISO", INPUT), .done = done, .user_data = c };
  c->spi = spi_init(&s);
}`;
  const PINS = ['VCC', 'GND', 'SCK', 'MOSI', 'MISO', 'CS'];
  const wires = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D13 c:SCK', 'u:D11 c:MOSI', 'u:D12 c:MISO', 'u:D10 c:CS'];

  it('swaps bytes with the library of the board', () => {
    const d = new OwnDesk({ t: chip(PINS, ECHO) }, { u: UNO, c: 'own/t' }, wires, once('#include <SPI.h>', `
      pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin();
      digitalWrite(10, LOW); Serial.println(SPI.transfer(1), HEX); Serial.println(SPI.transfer(2), HEX); digitalWrite(10, HIGH);
      Serial.println(SPI.transfer(9), HEX);
      digitalWrite(10, LOW); for (int i = 0; i < 6; i++) Serial.println(SPI.transfer(i), HEX); digitalWrite(10, HIGH);`)).run(0.1);
    expect(d.wrong()).toBeUndefined();
    // pinMode makes the pin 0 for a moment before the program sets it to 1.
    expect(d.log()).toEqual(['0 bytes:', '2 bytes: 01 02', '4 bytes: 00 01 02 03', '2 bytes: 04 05']);
    expect(d.text.split('\n')).toEqual(['A0', 'A1', 'FF', 'FE', 'FD', 'A2', 'A3', 'FF', 'FE']);
  });

  it('hears each bit when a program works the wires by hand', () => {
    const d = new OwnDesk({ t: chip(PINS, ECHO) }, { u: UNO, c: 'own/t' }, wires, once('', `
      pinMode(10, OUTPUT); digitalWrite(10, HIGH); pinMode(13, OUTPUT); pinMode(11, OUTPUT); pinMode(12, INPUT);
      digitalWrite(10, LOW); shiftOut(11, 13, MSBFIRST, 0x5C);
      byte in = 0; digitalWrite(11, HIGH);
      for (int i = 0; i < 8; i++) { in = in << 1 | digitalRead(12); digitalWrite(13, HIGH); digitalWrite(13, LOW); }
      digitalWrite(10, HIGH); Serial.println(in, HEX);`)).run(0.1);
    expect(d.log()).toEqual(['0 bytes:', '2 bytes: 5c ff']);
    expect(d.text).toBe('A1');
  });

  /** A shift register that works its clock itself. */
  const SHIFT = `${HEAD}
typedef struct { pin_t data, clock, latch; pin_t out[8]; uint8_t value; } chip_t;
static void change(void *u, pin_t pin, uint32_t value) {
  chip_t *c = u;
  if (pin == c->clock) c->value = (c->value << 1) | pin_read(c->data);
  else for (int i = 0; i < 8; i++) pin_write(c->out[i], (c->value >> i) & 1);
}
void chip_init() {
  chip_t *c = calloc(1, sizeof(chip_t));
  c->data = pin_init("DS", INPUT); c->clock = pin_init("SHCP", INPUT); c->latch = pin_init("STCP", INPUT);
  char name[3] = "Q0";
  for (int i = 0; i < 8; i++) { name[1] = '0' + i; c->out[i] = pin_init(name, OUTPUT); }
  const pin_watch_config_t w = { .edge = RISING, .pin_change = change, .user_data = c };
  pin_watch(c->clock, &w); pin_watch(c->latch, &w);
}`;
  const REGISTER = ['VCC', 'GND', 'DS', 'SHCP', 'STCP', 'Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7'];
  const lines = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D11 c:DS', 'u:D13 c:SHCP', 'u:D10 c:STCP', 'c:Q0 u:D2', 'c:Q6 u:D3', 'c:Q7 u:D4'];
  it('works for a chip that counts the clock itself', () => {
    for (const way of ['shiftOut(11, 13, MSBFIRST, 0x41);', 'SPI.transfer(0x41);']) {
      const d = new OwnDesk({ t: chip(REGISTER, SHIFT) }, { u: UNO, c: 'own/t' }, lines, once('#include <SPI.h>', `pinMode(13, OUTPUT); pinMode(11, OUTPUT); pinMode(10, OUTPUT); ${way.startsWith('SPI') ? 'SPI.begin();' : ''} digitalWrite(10, LOW); ${way} digitalWrite(10, HIGH); delay(1); Serial.print(digitalRead(2)); Serial.print(digitalRead(3)); Serial.println(digitalRead(4));`)).run(0.1);
      expect(d.wrong()).toBeUndefined();
      expect(d.text, way).toBe('110');
    }
  });
});

describe('serial lines', () => {
  const ECHO = `${HEAD}
typedef struct { uart_dev_t uart; uint8_t line[32]; int n; } chip_t;
static void rx(void *u, uint8_t byte) {
  chip_t *c = u;
  c->line[c->n++] = byte >= 'a' && byte <= 'z' ? byte - 32 : byte;
  if (byte == '\\n') { if (!uart_write(c->uart, c->line, c->n)) printf("busy\\n"); c->n = 0; }
}
static void sent(void *u) { printf("sent at %.0f\\n", get_sim_nanos_d() / 1000); }
void chip_init(void) {
  chip_t *c = calloc(1, sizeof(chip_t));
  const uart_config_t config = { .tx = pin_init("TX", INPUT_PULLUP), .rx = pin_init("RX", INPUT), .baud_rate = 9600, .rx_data = rx, .write_done = sent, .user_data = c };
  c->uart = uart_init(&config);
}`;
  it('sends lines back', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'GND', 'TX', 'RX'], ECHO) }, { u: ESP, c: 'own/t' }, ['u:3V3 c:VCC', 'u:GND1 c:GND', 'u:GPIO16 c:TX', 'u:GPIO17 c:RX'], `
      void setup() { Serial.begin(115200); Serial2.begin(9600, SERIAL_8N1, 16, 17); Serial2.println("hello"); }
      void loop() { while (Serial2.available()) Serial.write(Serial2.read()); }`).run(0.1);
    expect(d.wrong()).toBeUndefined();
    expect(d.text).toBe('HELLO');
    // Seven bytes in and seven bytes out, 10 bits each.
    expect(Number(/sent at (\d+)/.exec(d.log()[0]!)![1])).toBeGreaterThan((140 / 9600) * 1e6);
    expect(d.notes).toEqual([]);
  });

  it('says so when the speeds do not fit', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'GND', 'TX', 'RX'], ECHO) }, { u: ESP, c: 'own/t' }, ['u:3V3 c:VCC', 'u:GND1 c:GND', 'u:GPIO16 c:TX', 'u:GPIO17 c:RX'], 'void setup() { Serial2.begin(115200, SERIAL_8N1, 16, 17); Serial2.println("hello"); }\nvoid loop() {}').run(0.1);
    expect([...d.chip().notes.values()].map((n) => n.en)).toEqual(['The chip listens with 9600 baud, but the other side talks with 115200 baud. Both need the same speed.']);
  });

  it('two chips talk to each other without a board', () => {
    const SAYS = `${HEAD}static uart_dev_t u; static void t(void *x) { static char w[] = "ping\\n"; uart_write(u, (uint8_t *)w, 5); } static void rx(void *x, uint8_t b) { printf("%c", b); }
      void chip_init() { const uart_config_t c = { .rx = pin_init("RX", INPUT), .tx = pin_init("TX", OUTPUT_HIGH), .baud_rate = 9600, .rx_data = rx }; u = uart_init(&c); const timer_config_t k = { .callback = t }; timer_start(timer_init(&k), 1000, false); }`;
    const d = new OwnDesk({ t: chip(['VCC', 'GND', 'TX', 'RX'], ECHO), s: chip(['VCC', 'GND', 'TX', 'RX'], SAYS) }, { b: 'generic/battery-holder-18650', c: 'own/t', d: 'own/s' }, ['b:+ c:VCC', 'b:- c:GND', 'b:+ d:VCC', 'b:- d:GND', 'c:TX d:RX', 'c:RX d:TX']).run(0.05);
    expect(d.wrong('d')).toBeUndefined();
    expect(d.log('d')).toEqual(['PING']);
  });
});

describe('a display', () => {
  it('shows the dots that the program writes', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'GND'], `${HEAD}
      typedef struct { uint32_t w, h; buffer_t fb; } chip_t;
      typedef struct { uint8_t r, g, b, a; } rgba_t;
      void chip_init(void) {
        chip_t *c = malloc(sizeof(chip_t));
        c->fb = framebuffer_init(&c->w, &c->h);
        printf("%u x %u\\n", c->w, c->h);
        rgba_t dot = { .r = 255, .g = 128, .b = 1, .a = 0xff };
        buffer_write(c->fb, (2 * c->w + 3) * 4, &dot, sizeof(dot));
        uint32_t blue = 0xffff0000;
        buffer_write(c->fb, 4, (uint8_t *)&blue, sizeof(blue));
        uint8_t back[4];
        buffer_read(c->fb, (2 * c->w + 3) * 4, back, 4);
        printf("%d %d %d %d\\n", back[0], back[1], back[2], back[3]);
      }`, { display: { width: 16, height: 8 } }) }, { b: 'generic/battery-holder-18650', c: 'own/t' }, ['b:+ c:VCC', 'b:- c:GND']).run(0.001);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['16 x 8', '255 128 1 255']);
    const p = d.rig.wiring.picture('c')!;
    expect([p.width, p.height]).toEqual([16, 8]);
    expect([...p.pixels.slice(4, 8)]).toEqual([0, 0, 255, 255]);
    expect([...p.pixels.slice((2 * 16 + 3) * 4, (2 * 16 + 4) * 4)]).toEqual([255, 128, 1, 255]);
  });
});

describe('pulses', () => {
  it('measures the duty of analogWrite', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'GND', 'IN'], `${HEAD}
      static uint64_t rise, fall;
      static void change(void *u, pin_t p, uint32_t v) {
        uint64_t now = get_sim_nanos();
        if (v) { if (fall) printf("%d %%\\n", (int)((fall - rise) * 100 / (now - rise) + 0.5)); rise = now; } else fall = now;
      }
      void chip_init() { const pin_watch_config_t w = { .edge = BOTH, .pin_change = change }; pin_watch(pin_init("IN", INPUT), &w); }`) }, { u: UNO, c: 'own/t' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D9 c:IN'], 'void setup() { analogWrite(9, 64); }\nvoid loop() {}').run(0.02);
    expect(d.wrong()).toBeUndefined();
    expect(d.log().at(-1)).toBe('25 %');
    expect(d.log().length).toBeGreaterThan(6);
  });

  it('answers a trigger with an echo, as an ultrasonic sensor does', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'TRIG', 'ECHO', 'GND'], `${HEAD}
      typedef struct { pin_t echo; timer_t timer; uint32_t distance; int step; } chip_t;
      static void trigger(void *u, pin_t p, uint32_t v) { chip_t *c = u; c->step = 0; timer_start(c->timer, 200, false); }
      static void step(void *u) {
        chip_t *c = u;
        pin_write(c->echo, !c->step);
        if (!c->step++) timer_start(c->timer, attr_read(c->distance) * 58, false);
      }
      void chip_init() {
        chip_t *c = malloc(sizeof(chip_t));
        c->echo = pin_init("ECHO", OUTPUT_LOW);
        c->distance = attr_init("distance", 10);
        const timer_config_t t = { .callback = step, .user_data = c };
        c->timer = timer_init(&t);
        const pin_watch_config_t w = { .edge = FALLING, .pin_change = trigger, .user_data = c };
        pin_watch(pin_init("TRIG", INPUT_PULLDOWN), &w);
      }`) }, { u: UNO, c: 'own/t' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D9 c:TRIG', 'u:D8 c:ECHO'], `
      void setup() { Serial.begin(9600); pinMode(9, OUTPUT); pinMode(8, INPUT); digitalWrite(9, HIGH); delayMicroseconds(10); digitalWrite(9, LOW); Serial.println(pulseIn(8, HIGH) / 58.0); }\nvoid loop() {}`).run(0.02);
    expect(d.wrong()).toBeUndefined();
    expect(Number(d.text)).toBeCloseTo(10, 0);
  });

  it('receives colours for lights', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'GND', 'DIN'], `${HEAD}
      static uint64_t rise; static uint32_t value; static int bits;
      static void change(void *u, pin_t p, uint32_t v) {
        if (v) { rise = get_sim_nanos(); return; }
        value = (value << 1) | (get_sim_nanos() - rise > 600);
        if (++bits == 24) { printf("%06x\\n", value); bits = 0; value = 0; }
      }
      void chip_init() { const pin_watch_config_t w = { .edge = BOTH, .pin_change = change }; pin_watch(pin_init("DIN", INPUT), &w); }`) }, { u: UNO, c: 'own/t' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:D6 c:DIN'], `
      #include <Adafruit_NeoPixel.h>
      Adafruit_NeoPixel strip(2, 6, NEO_GRB + NEO_KHZ800);
      void setup() { strip.begin(); strip.setPixelColor(0, 255, 16, 1); strip.setPixelColor(1, 0, 0, 7); strip.show(); }\nvoid loop() {}`).run(0.02);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['10ff01', '000007']);
    expect(d.notes).toEqual([]);
  });
});
