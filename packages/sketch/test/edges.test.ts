import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Item, PropValues } from '@coff/catalog';
import { baudOf, Bench, climateOf, cut, measureOf, pinKey, readDht, readI2c, readI2s, readLights, readOneWire, readSerial, readSpi, trackOf, voltsAt, type End, type Found, type Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build, drawn, FastLines, Format, Rig, shaped, Tap, type Message } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const itemOf = (id: string): Item => JSON.parse(readFileSync([join(root, 'boards', id, 'board.json'), join(root, 'parts', id, 'part.json')].find(existsSync)!, 'utf8')) as Item;
const UNO = 'arduino/uno-r3';

interface Stand {
  item: string;
  code?: string;
  python?: true;
  props?: PropValues;
  to?: Record<string, string>;
}
/** Boards, parts and leads of an oscilloscope, as they stand after some time. */
function scope(items: Record<string, Stand>, ends: End[], seconds: number) {
  const project: Project = {
    format: 1,
    name: '',
    items: Object.entries(items).map(([uid, { item, props }], i) => ({ uid, item, at: [0, 90 * i], rot: 0, ...(props && { props }) })),
    wires: Object.entries(items).flatMap(([uid, { to = {} }]) => Object.entries(to).map(([pin, end], i) => ({ id: `${uid}${i}`, from: [uid, pin] as End, to: end.split('.') as [string, string], color: 'red' as const }))),
  };
  const known = new Map(project.items.map((p) => [p.item, itemOf(p.item)]));
  const rig = new Rig(new Bench(project, known, new Map(), undefined, { touched: new Set(ends.map((e) => pinKey(...e))) }));
  const tap = (rig.wiring.tap = new Tap());
  for (const [uid, { item, code, python }] of Object.entries(items)) {
    if (!code) continue;
    const { program, problem } = build(code, known.get(item)!, python ? 'python' : 'arduino');
    expect(problem).toBeUndefined();
    rig.load(uid, program);
  }
  const trace = rig.bench.record(ends);
  rig.run(seconds);
  const lines = new FastLines(() => ({ bench: rig.bench, high: (uid) => rig.controllers.find((c) => c.uid === uid)?.board.chip.volts }));
  const idle = (i: number) => (time: number) => voltsAt(trace, (k) => trace.volts(i, k), time);
  /** What the lead sees, as on the screen of the oscilloscope. */
  const see = (i: number, from = 0, to = seconds, fine = 1e-9) => {
    const look = lines.look(tap.messages, ends[i]!, from, to, fine, idle(i));
    return { look, strip: cut(trace, (k) => trace.volts(i, k), from, to, look.over) };
  };
  const track = (i: number, from?: number, to?: number) => {
    const { strip } = see(i, from, to);
    return trackOf(strip, strip.read);
  };
  return { rig, tap, trace, see, track, lines };
}
const said = (found: Found[]): string => found.filter((f) => f.kind !== 'edge').map((f) => (f.kind === 'answer' ? (f.good ? '+' : '-') : f.label)).join(' ');

describe('the edges of I2C', () => {
  const code = `#include <Wire.h>
void setup() {
  Wire.begin();
  Wire.beginTransmission(0x68); Wire.write(0x75); Wire.endTransmission(false);
  Wire.requestFrom(0x68, 1);
  Wire.beginTransmission(0x68); Wire.write(0x6b); Wire.write(0); Wire.endTransmission();
  Wire.beginTransmission(0x3c); Wire.endTransmission();
}
void loop() {}`;
  const stand = { b: { item: UNO, code }, s: { item: 'generic/gy-521', to: { VCC: 'b.5V', GND: 'b.GND1', SDA: 'b.A4', SCL: 'b.A5' } } };

  it('can be read back from the volts alone', () => {
    const { track } = scope(stand, [['b', 'A4'], ['b', 'A5']], 0.05);
    const found = readI2c(track(0), track(1));
    expect(said(found)).toBe('0x68 W + 75 + 0x68 R + 68 - 0x68 W + 6B + 00 + 0x3C W -');
    // After endTransmission(false) comes a second START and no STOP.
    expect(found.filter((f) => f.kind === 'edge').map((f) => f.label)).toEqual(['START', 'START', 'STOP', 'START', 'STOP', 'START', 'STOP']);
  });

  it('have a clock as fast as the program says', () => {
    const { track, tap } = scope(stand, [['b', 'A4'], ['b', 'A5']], 0.05);
    const { at } = tap.messages[2]!;
    const clock = track(1, at, at + 2.5e-4);
    const ups = clock.flatMap(([t, level], i) => (level && i ? [t] : []));
    expect(1 / ((ups.at(-1)! - ups[1]!) / (ups.length - 2)) / 1000).toBeCloseTo(100, 0);
  });

  /**
   * UM10204: t_r from 30 to 70 % = ln(0.7/0.3) · R · C = 0.8473 · R · C. 10 kΩ with a capacitor of 1 nF, 0.1 V under 5 V,
   * the two pins with 10 pF each and a few wires. The 45 kΩ inside of the board and the resistors of the module help.
   */
  it('climb as slowly as the resistor and the capacitor let them', () => {
    const slow = {
      b: { item: UNO, code: code.replace('0x68); Wire.write(0x75)', '0x3c); Wire.write(0x75)') },
      r: { item: 'generic/resistor', props: { ohms: 10_000 }, to: { 1: 'b.5V', 2: 'b.A4' } },
      q: { item: 'generic/resistor', props: { ohms: 10_000 }, to: { 1: 'b.5V', 2: 'b.A5' } },
      c: { item: 'generic/capacitor-ceramic', props: { nanofarads: 1 }, to: { 1: 'b.A4', 2: 'b.GND1' } },
    };
    const { see, tap, rig } = scope(slow, [['b', 'A4'], ['b', 'A5']], 0.05);
    const { at } = tap.messages[0]!;
    const { look } = see(0, at, at + 2e-4);
    // 10 kΩ beside the weak resistors that the program switched on in the board.
    const { ohms } = rig.bench.pull('b', 'A4')!;
    expect(ohms).toBeGreaterThan(6500);
    expect(ohms).toBeLessThan(8200);
    expect(look.climbs! * 1e6).toBeGreaterThan(Math.log(0.7 / 0.3) * ohms * 1e-9 * 1e6 * 0.99);
    expect(look.climbs! * 1e6).toBeLessThan(Math.log(0.7 / 0.3) * ohms * 1.1e-9 * 1e6);
    // The clock line has only its wires and legs to fill.
    expect(see(1, at, at + 2e-4).look.climbs! * 1e9).toBeLessThan(400);
    const measured = measureOf(see(0, at, at + 9e-5).strip, see(0, at, at + 9e-5).strip.read, at, at + 9e-5)!;
    expect(measured.low).toBeCloseTo((5 * 25) / (ohms + 25), 1);
  });
});

describe('the edges of SPI', () => {
  const program = (mode: number) => `#include <SPI.h>
void setup() { pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin();
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE${mode}));
  digitalWrite(10, LOW); SPI.transfer(0xA5); SPI.transfer(0x0F); digitalWrite(10, HIGH); SPI.endTransaction(); }
void loop() {}`;
  it.each([0, 1, 2, 3])('in mode %i', (mode) => {
    const { track, see, tap } = scope({ b: { item: UNO, code: program(mode) }, d: { item: 'generic/max7219-8x8', to: { VCC: 'b.5V', GND: 'b.GND1', DIN: 'b.D11', CLK: 'b.D13', CS: 'b.D10' } } }, [['b', 'D13'], ['b', 'D11'], ['d', 'CS']], 0.01);
    const lines = { clock: track(0), out: track(1), select: track(2) };
    expect(said(readSpi(lines, { mode }))).toBe('A5 0F');
    // Between the bytes the clock rests at 0 in the modes 0 and 1 and at 1 in the modes 2 and 3.
    const [message] = tap.messages;
    const gap = (message!.at + 8e-6 + message!.later![0]![1]) / 2;
    const { strip } = see(0, message!.at, message!.at + 3e-5);
    expect(voltsAt(strip, strip.read, gap)).toBeCloseTo(mode > 1 ? 5 : 0, 1);
    // Who looks at the wrong edge reads something else.
    if (mode === 0) expect(said(readSpi(lines, { mode: 1 }))).not.toBe('A5 0F');
  });
  it('show a band and not wrong bits where nobody wrote the bytes down', () => {
    const picture: Message = { n: 0, at: 0, bus: 'spi', from: 'b', to: ['d'], pins: { SCK: 'D13', MOSI: 'D11' }, hertz: 8e6, sent: [], back: [], count: 76_800 };
    const piece = drawn(picture, 0.01, 0.010_01);
    expect(piece.marks.filter((m) => m.kind === 'data').every((m) => m.label === '?')).toBe(true);
    expect(piece.lines['MOSI']!.every(([, level]) => level === 2)).toBe(true);
    // Only what the screen shows is worked out.
    expect(piece.lines['SCK']!.length).toBeLessThan(250);
  });
});

describe('the edges of a serial line', () => {
  it('can be read back, with the start and stop bits', () => {
    const { track, tap, see } = scope({ b: { item: UNO, code: 'void setup() { Serial.begin(9600); Serial.print("Hi!"); } void loop() {}' } }, [['b', 'D1']], 0.02);
    expect(said(readSerial(track(0), { baud: 9600 }))).toBe("'H' 'i' '!'");
    expect(baudOf(track(0))).toBe(9600);
    expect(said(readSerial(track(0)))).toBe("'H' 'i' '!'");
    const { at } = tap.messages[0]!;
    expect(see(0, at, at + 1e-3).look.marks.slice(0, 3).map((m) => m.label)).toEqual(['START', '0', '0']);
  });
  it('have a check bit when the program wants one', () => {
    const { track } = scope({ b: { item: UNO, code: 'void setup() { Serial.begin(19200, SERIAL_8E1); Serial.write(0x07); Serial.write(0x03); } void loop() {}' } }, [['b', 'D1']], 0.02);
    expect(said(readSerial(track(0), { baud: 19_200, check: 'E' }))).toBe('07 03');
    expect(readSerial(track(0), { baud: 19_200, check: 'O' }).map((f) => f.kind)).toEqual(['wrong', 'wrong']);
    expect(new Format(8, 'E').levels(7)).toEqual([0, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1]);
  });
});

describe('the edges of one-wire and of lights', () => {
  it('one-wire: a reset, the answer and the bytes', () => {
    const code = `#include <OneWire.h>
OneWire w(2);
void setup() { w.reset(); w.write(0xCC); w.write(0xBE); w.read(); w.read(); }
void loop() {}`;
    const { track, tap } = scope(
      { b: { item: UNO, code }, t: { item: 'analog-devices/ds18b20', to: { VDD: 'b.5V', GND: 'b.GND1', DQ: 'b.D2' } }, r: { item: 'generic/resistor', props: { ohms: 4700 }, to: { 1: 'b.5V', 2: 'b.D2' } } },
      [['b', 'D2']],
      0.05,
    );
    expect(tap.messages).toHaveLength(1);
    expect(tap.messages[0]).toMatchObject({ bus: 'onewire', to: ['t'], sent: [0xcc, 0xbe], count: 4 });
    const found = readOneWire(track(0));
    expect(found.slice(0, 2).map((f) => f.label)).toEqual(['RESET', 'PRESENCE']);
    // 85 °C stands in the sensor after the power came: 0x0550.
    expect(said(found)).toBe('+ CC BE 50 05');
  });
  const WET = { s: { item: 'generic/dht22-module', to: { '+': 'b.5V', '-': 'b.GND1', out: 'b.D2' } } };
  it('a DHT22 that a library asks: the answer, 40 bits and their sum', () => {
    const code = `#include <DHT.h>
DHT dht(2, DHT22);
void setup() { dht.begin(); dht.readTemperature(); }
void loop() {}`;
    const { track, tap } = scope({ b: { item: UNO, code }, ...WET }, [['b', 'D2']], 1.2);
    expect(tap.messages).toHaveLength(1);
    const { back } = tap.messages[0]!;
    expect(tap.messages[0]).toMatchObject({ bus: 'dht', from: 'b', to: ['s'], pins: { DATA: 'D2' }, sent: [], count: 5 });
    // The long 0 of the board is no message: the circuit itself shows it.
    const found = readDht(track(0));
    expect(found.slice(0, 2).map((f) => f.label)).toEqual(['START', 'RESPONSE']);
    expect(found.slice(2).map((f) => f.value)).toEqual(back);
    expect(climateOf(back)).toEqual({ wet: expect.any(Number), celsius: expect.any(Number) });
  });
  it('a DHT22 whose pulses the program measures by itself makes the same bits', () => {
    const code = `void setup() {
  Serial.begin(9600);
  pinMode(2, OUTPUT); digitalWrite(2, LOW); delay(2);
  pinMode(2, INPUT_PULLUP);
  while (digitalRead(2)) {}
  delay(10);
}
void loop() {}`;
    const { track, tap } = scope({ b: { item: UNO, code }, ...WET }, [['b', 'D2']], 0.02);
    expect(tap.messages).toHaveLength(0);
    const found = readDht(track(0));
    expect(found.slice(0, 2).map((f) => f.label)).toEqual(['START', 'RESPONSE']);
    expect(climateOf(found.slice(2).map((f) => f.value!))).toBeDefined();
  });
  it('lights: 0.4 µs for a 0 and 0.8 µs for a 1', () => {
    const code = `#include <Adafruit_NeoPixel.h>
Adafruit_NeoPixel strip(2, 6, NEO_GRB + NEO_KHZ800);
void setup() { strip.begin(); strip.setPixelColor(0, strip.Color(255, 1, 128)); strip.show(); }
void loop() {}`;
    const { track, tap } = scope({ b: { item: UNO, code }, l: { item: 'adafruit/neopixel-matrix-8x8', to: { '5V': 'b.5V', GND: 'b.GND1', DIN: 'b.D6' } } }, [['b', 'D6']], 0.01);
    const { at } = tap.messages.at(-1)!;
    const lane = track(0, at, at + 2e-4);
    expect(said(readLights(lane))).toBe('01 FF 80 00 00 00');
    const highs = lane.flatMap(([t, level], i) => (level && lane[i + 1] ? [Math.round((lane[i + 1]![0] - t) * 1e8) / 100] : []));
    expect([...new Set(highs)].sort()).toEqual([0.4, 0.8]);
  });
});

describe('a line that is too slow', () => {
  it('comes down again before it is at the top', () => {
    const { times, volts } = shaped([[0, 0], [1e-6, 1], [2e-6, 0]], { high: 5, low: 0, up: 2e-6, down: 0 }, 3e-6);
    const top = Math.max(...volts);
    expect(top).toBeCloseTo(5 * (1 - Math.exp(-0.5)), 3);
    expect(times.every((t, i) => !i || t >= times[i - 1]!)).toBe(true);
  });
});

describe('digital sound', () => {
  const ESP = 'espressif/esp32-devkitc-v4';
  const amp = { a: { item: 'adafruit/max98357a-breakout', to: { Vin: 'b.5V', GND: 'b.GND1', BCLK: 'b.GPIO26', LRC: 'b.GPIO25', DIN: 'b.GPIO22' } } };
  const leads: End[] = [['b', 'GPIO22'], ['b', 'GPIO26'], ['b', 'GPIO25']];
  const play = (bits: 16 | 32, body: string) => `#include <ESP_I2S.h>
I2SClass i2s;
int16_t n = 0;
void setup() {
  i2s.setPins(26, 25, 22);
  i2s.begin(I2S_MODE_STD, 16000, I2S_DATA_BIT_WIDTH_${bits}BIT, I2S_SLOT_MODE_STEREO);
}
void loop() { ${body} }`;
  const count = 'int16_t s[256]; for (int i = 0; i < 128; i++) { s[2 * i] = n; s[2 * i + 1] = -n; n++; } i2s.write((uint8_t *)s, sizeof(s));';

  it('carries both sides in turn, without a pause between its messages', () => {
    const { track, tap, lines } = scope({ b: { item: ESP, code: play(16, count) }, ...amp }, leads, 0.3);
    const [first] = tap.messages;
    expect(first).toMatchObject({ bus: 'i2s', from: 'b', to: ['a'], pins: { SD: 'GPIO22', BCLK: 'GPIO26', WS: 'GPIO25' }, hertz: 512_000, wide: 16, count: 1024 });
    for (const [i, m] of tap.messages.entries()) if (i) expect(m.at).toBeCloseTo(tap.messages[i - 1]!.at + (tap.messages[i - 1]!.count * 8) / 512_000, 9);
    // Two messages meet at 1024 bytes, and nothing is missing there.
    const meet = first!.at + (1024 * 8) / 512_000;
    const found = readI2s({ data: track(0, meet - 3e-4, meet + 3e-4), clock: track(1, meet - 3e-4, meet + 3e-4), word: track(2, meet - 3e-4, meet + 3e-4) });
    expect(found.length).toBeGreaterThan(14);
    const left = found.filter((f) => f.way === 0).map((f) => f.value!);
    expect(left).toContain(256);
    expect(left).toEqual(left.map((_, i) => left[0]! + i));
    for (const [i, f] of found.entries()) if (f.way === 1 && i) expect(f.value! + found[i - 1]!.value!).toBe(0);
    expect(lines.role(tap.messages, ['b', 'GPIO25'])).toBe('WS');
  });

  it('has a side line that is still to be seen where the bits are a band', () => {
    const { see } = scope({ b: { item: ESP, code: play(16, count) }, ...amp }, leads, 0.2);
    // A millisecond on 400 points: 16 numbers for each side, and 512 bits.
    const [data, , side] = [0, 1, 2].map((i) => see(i, 0.1, 0.101, 2.5e-6));
    expect(data!.look.coarse).toBeDefined();
    expect(data!.look.marks).toMatchObject([{ kind: 'whole', label: '16 kHz' }]);
    expect(side!.look.coarse).toBeUndefined();
    expect(measureOf(side!.strip, side!.strip.read, 0.1, 0.101)!.hertz).toBeCloseTo(16_000, -2);
  });

  it('stops where the program stops it, and keeps the other messages', () => {
    const code = `#include <Wire.h>
${play(16, 'if (millis() < 4000) { int16_t s[256] = {1000}; i2s.write((uint8_t *)s, sizeof(s)); } else { i2s.end(); delay(1000); }').replace('void setup() {', 'void setup() { Wire.begin(); Wire.beginTransmission(0x3c); Wire.endTransmission();')}`;
    const { tap } = scope({ b: { item: ESP, code }, ...amp }, leads, 4.5);
    const sounds = tap.messages.filter((m) => m.bus === 'i2s');
    expect(sounds.length).toBeLessThanOrEqual(400);
    expect(tap.messages[0]!.bus).toBe('i2c');
    const last = sounds.at(-1)!;
    expect(last.at + (last.count * 8) / 512_000).toBeLessThan(4.1);
  });

  it('comes from a microphone on the line to the board', () => {
    const code = `#include <ESP_I2S.h>
I2SClass ear;
int32_t samples[256];
void setup() {
  ear.setPins(14, 15, -1, 32);
  ear.begin(I2S_MODE_STD, 16000, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT);
}
void loop() { ear.readBytes((char *)samples, sizeof(samples)); }`;
    const ear = { m: { item: 'generic/inmp441-module', to: { VDD: 'b.3V3', GND: 'b.GND1', SCK: 'b.GPIO14', WS: 'b.GPIO15', SD: 'b.GPIO32', 'L/R': 'b.GND1' } } };
    const { tap, track } = scope({ b: { item: ESP, code }, ...ear }, [['m', 'SD'], ['m', 'SCK'], ['m', 'WS']], 0.2);
    const m = tap.messages[1]!;
    expect(m).toMatchObject({ bus: 'i2s', to: ['m'], asks: true, wide: 32, sent: [], pins: { SD: 'GPIO32' } });
    const [from, to] = [m.at, m.at + 1e-3];
    const found = readI2s({ data: track(0, from, to), clock: track(1, from, to), word: track(2, from, to) });
    expect(found.length).toBeGreaterThan(20);
    // The part with its pin on GND speaks on the left side only.
    expect(found.filter((f) => f.way === 1).every((f) => f.value === 0)).toBe(true);
    expect(found.some((f) => f.way === 0 && f.value !== 0)).toBe(true);
  });
});
