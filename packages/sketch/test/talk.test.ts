import { Bench, type Hands } from '@coff/project';
import { afterEach, describe, expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { build as desk, load } from '../../project/test/desk.ts';
import { satellites, sentence } from '../src/devices/talk-gps.ts';
import { messageBytes, readMessage } from '../src/devices/talk-player.ts';
import { build, Rig } from '../src/index.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const HC05 = 'generic/hc-05-module';
const HC12 = 'generic/hc-12-module';
const GPS = 'generic/neo-6m-gy-gps6mv2';
const PLAYER = 'dfrobot/dfplayer-mini';
const OHMS = (n: number): [string, { ohms: number }] => ['generic/resistor', { ohms: n }];

type Parts = Parameters<typeof desk>[0];

/** Boards with a program each, and everything around them. */
class Several {
  readonly rig: Rig;
  constructor(parts: Parts, wires: string[], sources: Record<string, string>) {
    const { project, items } = desk(parts, wires);
    const programs = Object.entries(sources).map(([uid, source]) => {
      const built = build(source, items.get(project.items.find((p) => p.uid === uid)!.item) as Item);
      if (built.problem) throw new Error(`${uid} ${built.problem.line}: ${built.problem.text.en}`);
      return [uid, built.program] as const;
    });
    this.rig = new Rig(new Bench(project, items), new Map(programs));
  }
  run(seconds: number): this {
    this.rig.run(seconds);
    for (const c of this.rig.controllers) if (c.problem) throw new Error(`${c.uid} ${c.problem.line}: ${c.problem.text.en}`);
    return this;
  }
  text = (uid: string): string => this.rig.controllers.find((c) => c.uid === uid)!.text.trimEnd();
}

const problemOf = (source: string, item: string) => build(source, load(item)).problem?.text.en;
const phoneOf = (t: { rig: Rig }, uid: string) => t.rig.talks.find((x) => x.uid === uid)!.talk;
const lit = (t: { rig: Rig }, uid: string): boolean => (t.rig.wiring.device(uid)!.light('led')?.level ?? 0) > 0;
/** How often the light goes on within a time. */
function flashes(t: { run(s: number): unknown; rig: Rig }, uid: string, seconds: number): number {
  let [count, was] = [0, lit(t, uid)];
  for (let i = 0; i < seconds * 50; i++) {
    t.run(0.02);
    const now = lit(t, uid);
    if (now && !was) count++;
    was = now;
  }
  return count;
}

/** The serial monitor and the module hand each other every letter, as the tutorials for AT commands write it. */
const bridge = (baud: number) => `#include <SoftwareSerial.h>
SoftwareSerial link(10, 11); // RX, TX
void setup() {
  Serial.begin(9600);
  link.begin(${baud});
}
void loop() {
  if (link.available()) Serial.write(link.read());
  if (Serial.available()) link.write(Serial.read());
}`;

/** What the module answers to a line of the serial monitor. */
function ask(t: Trial, line: string, seconds = 0.15): string {
  t.board.clear();
  t.board.send(line);
  t.run(seconds);
  return t.text;
}

describe('HC-05', () => {
  /** The bytes go to the module over 1 kΩ and 2 kΩ, as on a real desk with a board of 5 volts. */
  const parts = { u: UNO, b: HC05, r1: OHMS(1000), r2: OHMS(2000) };
  const wires = ['u:5V b:VCC', 'u:GND1 b:GND', 'b:TXD u:D10', 'u:D11 r1:1', 'r1:2 b:RXD', 'r2:1 b:RXD', 'r2:2 b:GND'];
  const lamp = `#include <SoftwareSerial.h>
SoftwareSerial bt(10, 11); // RX, TX
void setup() { Serial.begin(9600); bt.begin(9600); pinMode(13, OUTPUT); }
void loop() {
  if (bt.available()) {
    char c = bt.read();
    if (c == '1') { digitalWrite(13, HIGH); bt.println("on"); }
    if (c == '0') { digitalWrite(13, LOW); bt.println("off"); }
    Serial.write(c);
  }
}`;

  it('carries letters between a phone and an Uno', () => {
    const t = new Trial(parts, wires, lamp).run(0.5);
    expect(t.rig.talks.map((x) => x.talk.name())).toEqual(['HC-05']);
    const phone = phoneOf(t, 'b');
    phone.send('1');
    phone.connect(true);
    t.run(0.1);
    phone.send('1');
    t.run(0.2);
    expect(t.text).toBe('1');
    expect(t.board.hands.get('D13')).toBe('high');
    phone.send('0');
    t.run(0.2);
    expect(phone.said).toEqual([
      { mine: true, words: '1' },
      { mine: false, words: 'on\r\n' },
      { mine: true, words: '0' },
      { mine: false, words: 'off\r\n' },
    ]);
    expect(t.notes).toEqual([]);
  });

  it('works at the hardware line of an Uno and of an ESP32', () => {
    const source = (name: string, begin: string) => `void setup() { Serial.begin(9600); ${begin} }\nvoid loop() { if (${name}.available()) { char c = ${name}.read(); ${name}.print("got "); ${name}.println(c); } }`;
    const u = new Trial(parts, ['u:5V b:VCC', 'u:GND1 b:GND', 'b:TXD u:D0', 'u:D1 r1:1', 'r1:2 b:RXD', 'r2:1 b:RXD', 'r2:2 b:GND'], source('Serial', '')).run(0.1);
    const e = new Trial({ u: ESP, b: HC05 }, ['u:5V b:VCC', 'u:GND1 b:GND', 'b:TXD u:GPIO16', 'b:RXD u:GPIO17'], source('Serial2', 'Serial2.begin(9600, SERIAL_8N1, 16, 17);')).run(0.1);
    for (const t of [u, e]) {
      const phone = phoneOf(t, 'b');
      phone.connect(true);
      phone.send('F');
      t.run(0.2);
      expect(phone.said.at(-1)).toEqual({ mine: false, words: 'got F\r\n' });
      expect(t.notes).toEqual([]);
    }
  });

  it('shows with STATE and with its light whether somebody is connected', () => {
    const t = new Trial(parts, [...wires, 'b:STATE u:D7'], 'void setup() { Serial.begin(9600); pinMode(7, INPUT); }\nint was = -1;\nvoid loop() { int now = digitalRead(7); if (now != was) Serial.println(now); was = now; }').run(0.1);
    expect(t.text).toBe('0');
    expect(flashes(t, 'b', 2)).toBeGreaterThanOrEqual(8);
    phoneOf(t, 'b').connect(true);
    t.run(0.1);
    expect(t.text).toBe('0\n1');
    // Two short flashes every two seconds.
    expect(flashes(t, 'b', 4)).toBeGreaterThanOrEqual(3);
    expect(flashes(t, 'b', 4)).toBeLessThanOrEqual(5);
    phoneOf(t, 'b').connect(false);
    t.run(0.1);
    expect(t.text).toBe('0\n1\n0');
  });

  it('obeys the AT commands while the key pin was high at the start', () => {
    const t = new Trial(parts, [...wires, 'u:3V3 b:EN'], bridge(38400)).run(0.1);
    // Nobody can call it while it takes commands.
    expect(t.rig.talks).toEqual([]);
    expect(ask(t, 'AT')).toBe('OK');
    expect(ask(t, 'AT+NAME?')).toBe('+NAME:HC-05\nOK');
    expect(ask(t, 'AT+NAME=ROBOT')).toBe('OK');
    expect(ask(t, 'AT+NAME')).toBe('+NAME:ROBOT\nOK');
    expect(ask(t, 'AT+PSWD?')).toBe('+PSWD:1234\nOK');
    expect(ask(t, 'AT+PSWD=0000')).toBe('OK');
    expect(ask(t, 'AT+PIN?')).toBe('+PIN:"0000"\nOK');
    expect(ask(t, 'AT+UART?')).toBe('+UART:9600,0,0\nOK');
    expect(ask(t, 'AT+UART=57600,0,0')).toBe('OK');
    expect(ask(t, 'AT+UART=1234,0,0')).toBe('ERROR:(12)');
    expect(ask(t, 'AT+ROLE?')).toBe('+ROLE:0\nOK');
    expect(ask(t, 'AT+ROLE=7')).toBe('ERROR:(11)');
    expect(ask(t, 'AT+VERSION?')).toMatch(/^\+VERSION:.+\nOK$/);
    expect(ask(t, 'AT+HELLO')).toBe('ERROR:(0)');
    expect(ask(t, 'AT+BIND=98d3,31,fb4b1c')).toBe('OK');
    expect(ask(t, 'AT+BIND?')).toBe('+BIND:98d3:31:fb4b1c\nOK');
    // It stays in the setting mode after a new start, because the key pin is still high.
    expect(ask(t, 'AT+RESET', 1)).toBe('OK');
    expect(ask(t, 'AT+UART?')).toBe('+UART:57600,0,0\nOK');
    expect(t.notes).toEqual([]);
  });

  it('does not answer when the speed of the setting mode is wrong', () => {
    const t = new Trial(parts, [...wires, 'u:3V3 b:EN'], bridge(9600)).run(0.1);
    expect(ask(t, 'AT')).not.toContain('OK');
  });

  it('takes commands at its own speed when the key pin goes high later', () => {
    const t = new Trial(parts, [...wires, 'u:D9 b:EN'], bridge(9600).replace('link.begin(9600);', 'link.begin(9600);\n  delay(100);\n  pinMode(9, OUTPUT); digitalWrite(9, HIGH);')).run(0.2);
    expect(ask(t, 'AT+NAME=CAR')).toBe('OK');
    expect(t.rig.talks[0]!.talk.name()).toBe('CAR');
  });

  it('two of them find each other: one calls, the other waits', () => {
    const pair = (uid: string, n: number) => [`${uid}:5V b${n}:VCC`, `${uid}:GND1 b${n}:GND`, `b${n}:TXD ${uid}:D10`, `b${n}:RXD ${uid}:D11`];
    const set = `#include <SoftwareSerial.h>
SoftwareSerial bt(10, 11);
void at(const char* line) { bt.println(line); delay(100); while (bt.available()) bt.read(); }
void setup() {
  Serial.begin(9600); bt.begin(9600);
  pinMode(9, OUTPUT); digitalWrite(9, HIGH); delay(50);
  at("AT+ROLE=1"); at("AT+CMODE=1");
  digitalWrite(9, LOW);
}
void loop() { bt.println("ping"); delay(500); while (bt.available()) Serial.write(bt.read()); }`;
    const echo = `#include <SoftwareSerial.h>
SoftwareSerial bt(10, 11);
void setup() { Serial.begin(9600); bt.begin(9600); }
void loop() { if (bt.available()) { char c = bt.read(); Serial.write(c); bt.write(c); } }`;
    const t = new Several({ m: UNO, s: UNO, b1: HC05, b2: HC05 }, [...pair('m', 1), ...pair('s', 2), 'm:D9 b1:EN'], { m: set, s: echo }).run(5);
    expect(t.text('s').split('\n')).toContain('ping');
    expect(t.text('m').split('\n')).toContain('ping');
    // A phone cannot reach either of them now.
    expect(t.rig.talks).toEqual([]);
  });
});

describe('HC-12', () => {
  const at = (uid: string, n: number) => [`${uid}:5V h${n}:VCC`, `${uid}:GND1 h${n}:GND`, `h${n}:TXD ${uid}:D10`, `h${n}:RXD ${uid}:D11`];
  const sender = (setup = '') => `#include <SoftwareSerial.h>
SoftwareSerial HC12(10, 11);
void setup() { Serial.begin(9600); HC12.begin(9600); ${setup} }
void loop() { static int n = 0; HC12.println(n++); delay(200); }`;
  const reader = `#include <SoftwareSerial.h>
SoftwareSerial HC12(10, 11);
void setup() { Serial.begin(9600); HC12.begin(9600); }
void loop() { while (HC12.available()) Serial.write(HC12.read()); }`;
  const command = (line: string) => `pinMode(6, OUTPUT); digitalWrite(6, LOW); delay(100); HC12.print("${line}"); delay(100); digitalWrite(6, HIGH); delay(100);`;

  it('carries words to every other one with the same settings', () => {
    const t = new Several({ a: UNO, b: UNO, c: UNO, h1: HC12, h2: HC12, h3: HC12 }, [...at('a', 1), ...at('b', 2), ...at('c', 3)], { a: sender(), b: reader, c: reader }).run(1.1);
    expect(t.text('b')).toBe('0\n1\n2\n3\n4\n5');
    expect(t.text('c')).toBe(t.text('b'));
  });

  it('is not heard on another channel', () => {
    const wires = [...at('a', 1), ...at('b', 2), 'a:D6 h1:SET'];
    const parts = { a: UNO, b: UNO, h1: HC12, h2: HC12 };
    expect(new Several(parts, wires, { a: sender(command('AT+C021')), b: reader }).run(1).text('b')).toBe('');
    expect(new Several(parts, wires, { a: sender(command('AT+C001')), b: reader }).run(1).text('b')).toMatch(/^0\n1/);
  });

  it('answers its commands while SET is low', () => {
    const t = new Trial({ u: UNO, h: HC12 }, ['u:5V h:VCC', 'u:GND1 h:GND', 'h:TXD u:D10', 'h:RXD u:D11', 'u:GND2 h:SET'], bridge(9600)).run(0.1);
    expect(ask(t, 'AT')).toBe('OK');
    expect(ask(t, 'AT+RX')).toBe('OK+FU3\nOK+B9600\nOK+C001\nOK+RP:+20dBm');
    expect(ask(t, 'AT+C021')).toBe('OK+C021');
    expect(ask(t, 'AT+P4')).toBe('OK+P4');
    expect(ask(t, 'AT+FU4')).toBe('OK+FU4');
    expect(ask(t, 'AT+RX')).toBe('OK+FU4\nOK+B1200\nOK+C021\nOK+RP:+8dBm');
    expect(ask(t, 'AT+V')).toContain('HC-12');
    expect(ask(t, 'AT+C999')).toBe('ERROR');
    expect(ask(t, 'AT+DEFAULT')).toBe('OK+DEFAULT');
    expect(ask(t, 'AT+RB')).toBe('OK+B9600');
  });

  it('needs a moment through the air', () => {
    const ping = `#include <SoftwareSerial.h>
SoftwareSerial HC12(10, 11);
void setup() { Serial.begin(9600); HC12.begin(9600); delay(200); long t = millis(); HC12.write('x'); while (!HC12.available()) {} Serial.println(millis() - t); }
void loop() {}`;
    const echo = `#include <SoftwareSerial.h>
SoftwareSerial HC12(10, 11);
void setup() { HC12.begin(9600); }
void loop() { if (HC12.available()) HC12.write(HC12.read()); }`;
    const ms = Number(new Several({ a: UNO, b: UNO, h1: HC12, h2: HC12 }, [...at('a', 1), ...at('b', 2)], { a: ping, b: echo }).run(1).text('a'));
    // The maker measures 31 ms for the way there and back at 9600.
    expect(ms).toBeGreaterThanOrEqual(25);
    expect(ms).toBeLessThanOrEqual(45);
  });
});

describe('satellite receiver', () => {
  const real = satellites.now;
  afterEach(() => {
    satellites.now = real;
  });
  const wires = ['u:5V g:VCC', 'u:GND1 g:GND', 'g:TX u:D4', 'g:RX u:D3'];
  const raw = `#include <SoftwareSerial.h>
SoftwareSerial gps(4, 3);
void setup() { Serial.begin(115200); gps.begin(9600); }
void loop() { if (gps.available()) Serial.write(gps.read()); }`;

  it('writes the sentences of a NEO-6M once a second', () => {
    satellites.now = () => Date.UTC(2026, 11, 30, 14, 29, 50);
    const t = new Trial({ u: UNO, g: GPS }, wires, raw).run(5.8);
    const lines = t.text.split('\n').filter((l) => l.startsWith('$GP'));
    for (const line of lines) expect(sentence(line.slice(1, -3)).trimEnd()).toBe(line);
    expect(lines).toContain('$GPRMC,,V,,,,,,,,,,N*53');
    const last = lines.slice(lines.findLastIndex((l) => l.startsWith('$GPRMC')));
    expect(last.map((l) => l.slice(3, 6))).toEqual(['RMC', 'VTG', 'GGA', 'GSA', 'GSV', 'GSV', 'GLL']);
    expect(last[0]).toMatch(/^\$GPRMC,142955\.00,A,3955\.50600,N,03250\.21400,E,0\.000,,301226,,,A\*/);
    expect(last[2]).toMatch(/^\$GPGGA,142955\.00,3955\.50600,N,03250\.21400,E,1,0[4-9],\d\.\d\d,900\.0,M,/);
    expect(t.notes).toEqual([]);
  });

  it('finds nothing under a roof, and its light flashes with a position', () => {
    const t = new Trial({ u: UNO, g: GPS }, wires, raw).sense('g', { sky: 0 }).run(4);
    expect(t.text).not.toContain(',A,39');
    expect(flashes(t, 'g', 2)).toBe(0);
    t.sense('g', { sky: 1 }).run(4.5);
    expect(t.text).toContain(',A,39');
    expect(flashes(t, 'g', 3)).toBeGreaterThanOrEqual(2);
  });

  const plus = `#include <TinyGPS++.h>
#include <SoftwareSerial.h>
static const int RXPin = 4, TXPin = 3;
static const uint32_t GPSBaud = 9600;
TinyGPSPlus gps;
SoftwareSerial ss(RXPin, TXPin);
void displayInfo();
void setup() {
  Serial.begin(115200);
  ss.begin(GPSBaud);
}
void loop() {
  while (ss.available() > 0)
    if (gps.encode(ss.read()))
      displayInfo();
  if (millis() > 5000 && gps.charsProcessed() < 10) {
    Serial.println(F("No GPS detected: check wiring."));
    while (true);
  }
}
void displayInfo() {
  Serial.print(F("Location: "));
  if (gps.location.isValid()) {
    Serial.print(gps.location.lat(), 6);
    Serial.print(F(","));
    Serial.print(gps.location.lng(), 6);
  } else {
    Serial.print(F("INVALID"));
  }
  Serial.print(F("  Date/Time: "));
  if (gps.date.isValid() && gps.date.year() > 2000) {
    Serial.print(gps.date.month()); Serial.print(F("/")); Serial.print(gps.date.day()); Serial.print(F("/")); Serial.print(gps.date.year());
  } else {
    Serial.print(F("INVALID"));
  }
  Serial.print(F(" "));
  if (gps.time.hour() < 10) Serial.print(F("0"));
  Serial.print(gps.time.hour()); Serial.print(F(":")); Serial.print(gps.time.minute()); Serial.print(F(":")); Serial.print(gps.time.second());
  Serial.print(F(" sat ")); Serial.print(gps.satellites.value()); Serial.print(F(" v ")); Serial.print(gps.speed.kmph(), 1); Serial.print(F(" h ")); Serial.print(gps.altitude.meters(), 0); Serial.print(F(" c ")); Serial.print(gps.course.deg(), 0); Serial.print(F(" ")); Serial.print(TinyGPSPlus::cardinal(gps.course.deg()));
  Serial.println();
}`;

  it('is read by TinyGPS++', () => {
    satellites.now = () => Date.UTC(2026, 11, 30, 8, 5, 0);
    const t = new Trial({ u: UNO, g: GPS }, wires, plus).sense('g', { latitude: 41.0082, longitude: 28.9784, speed: 36, course: 90, altitude: 40 }).run(5.5);
    const lines = t.text.split('\n');
    expect(lines[0]).toContain('Location: INVALID');
    const last = lines.at(-1)!;
    expect(last).toMatch(/Location: 41\.0082\d+,28\.97\d+  Date\/Time: 12\/30\/2026 08:5:\d+ sat [4-9] v 36\.0 h 40 c 90 E$/);
    expect(t.notes).toEqual([]);
  });

  it('moves over the map with its speed', () => {
    const t = new Trial({ u: UNO, g: GPS }, wires, raw).sense('g', { latitude: 0, longitude: 0, speed: 180, course: 0 }).run(7.8);
    const places = [...t.text.matchAll(/\$GPGLL,(\d{4}\.\d{5}),N,00000\.00000,E/g)].map((m) => Number(m[1]));
    expect(places.length).toBeGreaterThan(3);
    // 50 metres in a second are about 0.027 minutes of an arc.
    for (let i = 1; i < places.length; i++) expect(places[i]! - places[i - 1]!).toBeCloseTo(0.02698, 3);
  });

  it('knows the south and the west', () => {
    const t = new Trial({ u: ESP, g: GPS }, ['u:3V3 g:VCC', 'u:GND1 g:GND', 'g:TX u:GPIO16', 'g:RX u:GPIO17'], `#include <TinyGPSPlus.h>
TinyGPSPlus gps;
void setup() { Serial.begin(115200); Serial2.begin(9600, SERIAL_8N1, 16, 17); }
void loop() {
  while (Serial2.available()) gps.encode(Serial2.read());
  if (gps.location.isUpdated()) { Serial.printf("%.4f %.4f %d %lu\\n", gps.location.lat(), gps.location.lng(), gps.location.rawLat().negative, gps.failedChecksum()); }
}`).sense('g', { latitude: -22.9519, longitude: -43.2105 }).run(6);
    expect(t.text.split('\n').at(-1)).toBe('-22.9519 -43.2105 1 0');
  });

  it('measures ways and directions between two places', () => {
    const t = new Trial({ u: UNO }, [], `#include <TinyGPS++.h>
TinyGPSPlus gps;
void setup() {
  Serial.begin(9600);
  Serial.println(TinyGPSPlus::distanceBetween(39.9251, 32.8369, 41.0082, 28.9784) / 1000.0, 1);
  Serial.println(gps.courseTo(39.9251, 32.8369, 41.0082, 28.9784), 1);
  Serial.println(TinyGPSPlus::cardinal(TinyGPSPlus::courseTo(39.9251, 32.8369, 41.0082, 28.9784)));
  Serial.println(gps.location.isValid());
  Serial.println(gps.location.age() == ULONG_MAX);
}
void loop() {}`).run(0.2);
    const [way, course, wind, valid, never] = t.text.split('\n');
    const rad = Math.PI / 180;
    const own = 6372.795 * Math.acos(Math.sin(39.9251 * rad) * Math.sin(41.0082 * rad) + Math.cos(39.9251 * rad) * Math.cos(41.0082 * rad) * Math.cos((28.9784 - 32.8369) * rad));
    expect(Number(way)).toBeCloseTo(own, 0);
    expect(Number(course)).toBeGreaterThan(290);
    expect(Number(course)).toBeLessThan(295);
    expect([wind, valid, never]).toEqual(['WNW', '0', '1']);
  });

  it('is read by the older TinyGPS, and by a word of ones own choice', () => {
    const t = new Trial({ u: UNO, g: GPS }, wires, `#include <SoftwareSerial.h>
#include <TinyGPS.h>
TinyGPS gps;
SoftwareSerial ss(4, 3);
void setup() { Serial.begin(115200); ss.begin(9600); }
void loop() {
  bool newData = false;
  for (unsigned long start = millis(); millis() - start < 1000;) while (ss.available()) if (gps.encode(ss.read())) newData = true;
  if (newData) {
    float flat, flon;
    unsigned long age;
    gps.f_get_position(&flat, &flon, &age);
    Serial.print(flat == TinyGPS::GPS_INVALID_F_ANGLE ? 0.0 : flat, 4); Serial.print(' '); Serial.print(flon, 4); Serial.print(' ');
    Serial.println(gps.satellites() == TinyGPS::GPS_INVALID_SATELLITES ? 0 : gps.satellites());
  }
}`).run(7);
    expect(t.text.split('\n').at(-1)).toMatch(/^39\.9251 32\.8369 [4-9]$/);
    const c = new Trial({ u: UNO, g: GPS }, wires, `#include <SoftwareSerial.h>
#include <TinyGPS++.h>
TinyGPSPlus gps;
TinyGPSCustom pdop(gps, "GPGSA", 15);
SoftwareSerial ss(4, 3);
void setup() { Serial.begin(115200); ss.begin(9600); }
void loop() { while (ss.available()) gps.encode(ss.read()); if (pdop.isUpdated()) { Serial.println(pdop.value()); } }`).run(6);
    expect(c.text.split('\n')[0]).toBe('99.99');
    expect(Number(c.text.split('\n').at(-1))).toBeLessThan(5);
  });
});

describe('music player', () => {
  const parts = { u: UNO, d: PLAYER, r: OHMS(1000), s: 'generic/speaker-8ohm' };
  const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'd:TX u:D10', 'u:D11 r:1', 'r:2 d:RX', 'd:SPK_1 s:+', 'd:SPK_2 s:-'];
  const lib = (setup: string, loop = '') => `#include "Arduino.h"
#include "SoftwareSerial.h"
#include "DFRobotDFPlayerMini.h"
SoftwareSerial mySoftwareSerial(10, 11); // RX, TX
DFRobotDFPlayerMini myDFPlayer;
void setup() {
  mySoftwareSerial.begin(9600);
  Serial.begin(115200);
  if (!myDFPlayer.begin(mySoftwareSerial)) {
    Serial.println(F("Unable to begin:"));
    while (true);
  }
  Serial.println(F("DFPlayer Mini online."));
  ${setup}
}
void loop() { ${loop} }`;
  const heard = (t: Trial) => t.rig.bench.sound('s');

  it('reads and writes its messages', () => {
    const play = messageBytes({ command: 3, asks: false, value: 1 });
    // The example of the data sheet: play the first track.
    expect([...play].map((c) => c.charCodeAt(0).toString(16))).toEqual(['7e', 'ff', '6', '3', '0', '0', '1', 'fe', 'f7', 'ef']);
    expect(readMessage([...play].map((c) => c.charCodeAt(0)))).toEqual({ command: 3, asks: false, value: 1 });
    expect(readMessage([0x7e, 0xff, 6, 3, 0, 0, 1, 0xef])).toEqual({ command: 3, asks: false, value: 1 });
    expect(readMessage([0x7e, 0xff, 6, 3, 0, 0, 1, 0xfe, 0xf6, 0xef])).toEqual({ wrong: 4 });
    expect(readMessage([0x7e, 0xff, 6])).toBeUndefined();
  });

  it('plays with the library, through a speaker', () => {
    const t = new Trial(parts, [...wires, 'd:BUSY u:D2'], lib('myDFPlayer.volume(30); myDFPlayer.play(5); delay(100); Serial.println(digitalRead(2)); Serial.println(myDFPlayer.readVolume()); Serial.println(myDFPlayer.readFileCounts()); Serial.println(myDFPlayer.readState());', 'if (myDFPlayer.available()) { uint8_t type = myDFPlayer.readType(); int value = myDFPlayer.read(); if (type == DFPlayerPlayFinished) { Serial.print("finished "); Serial.println(value); } }')).run(3);
    expect(t.text.split('\n').slice(0, 2)).toEqual(['DFPlayer Mini online.', '0']);
    expect(t.text.split('\n')[2]).toBe('30');
    expect(t.text.split('\n')[3]).toBe('5');
    expect(t.text.split('\n')[4]).toBe('513');
    expect(heard(t)).toBeDefined();
    expect(lit(t, 'd')).toBe(true);
    t.run(3);
    expect(t.text.split('\n').at(-1)).toBe('finished 5');
    heard(t);
    t.run(0.1);
    expect(heard(t)).toBeUndefined();
    expect(t.rig.bench.look().overloads).toEqual([]);
    expect(t.notes).toEqual([]);
  });

  it('obeys bytes written by hand', () => {
    const t = new Trial(parts, wires, `#include <SoftwareSerial.h>
SoftwareSerial mp3(10, 11);
void sendCommand(byte command, byte high, byte low) {
  byte line[10] = {0x7E, 0xFF, 0x06, command, 0x00, high, low, 0, 0, 0xEF};
  int16_t sum = -(line[1] + line[2] + line[3] + line[4] + line[5] + line[6]);
  line[7] = highByte(sum); line[8] = lowByte(sum);
  for (int i = 0; i < 10; i++) mp3.write(line[i]);
}
void setup() {
  Serial.begin(9600); mp3.begin(9600);
  delay(2000);
  while (mp3.available()) { Serial.print(mp3.read(), HEX); Serial.print(' '); }
  Serial.println();
  sendCommand(0x06, 0, 20); delay(50);
  sendCommand(0x03, 0, 2); delay(50);
  sendCommand(0x43, 0, 0); delay(50);
  while (mp3.available()) { Serial.print(mp3.read(), HEX); Serial.print(' '); }
  Serial.println();
  sendCommand(0x03, 0, 99); delay(50);
  while (mp3.available()) { Serial.print(mp3.read(), HEX); Serial.print(' '); }
}
void loop() {}`).run(2.4);
    const [online, volume, outside] = t.text.split('\n');
    expect(online!.trim()).toBe('7E FF 6 3F 0 0 2 FE BA EF');
    expect(volume!.trim()).toBe('7E FF 6 43 0 0 14 FE A4 EF');
    expect(outside!.trim()).toBe('7E FF 6 40 0 0 5 FE B6 EF');
    expect(heard(t)).toBeDefined();
  });

  it('pauses, goes on, stops and plays folders', () => {
    const t = new Trial(parts, wires, lib(`myDFPlayer.volume(15);
  myDFPlayer.playFolder(1, 2); delay(200); Serial.println(myDFPlayer.readState());
  myDFPlayer.pause(); delay(100); Serial.println(myDFPlayer.readState());
  myDFPlayer.start(); delay(100); Serial.println(myDFPlayer.readState());
  myDFPlayer.next(); delay(100); Serial.println(myDFPlayer.readCurrentFileNumber());
  myDFPlayer.stop(); delay(100); Serial.println(myDFPlayer.readState());
  Serial.println(myDFPlayer.readFolderCounts()); Serial.println(myDFPlayer.readFileCountsInFolder(1));
  myDFPlayer.EQ(DFPLAYER_EQ_BASS); Serial.println(myDFPlayer.readEQ());
  myDFPlayer.playFolder(9, 1); delay(100); if (myDFPlayer.available()) { Serial.print(myDFPlayer.readType() == DFPlayerError); Serial.println(myDFPlayer.read() == FileMismatch); }`)).run(5);
    expect(t.text.split('\n').slice(1)).toEqual(['513', '514', '513', '3', '512', '2', '3', '5', '11']);
  });

  it('says why nobody answers', () => {
    const swapped = new Trial(parts, ['u:5V d:VCC', 'u:GND1 d:GND', 'd:TX u:D11', 'd:RX u:D10'], lib('')).run(4);
    expect(swapped.text).toBe('Unable to begin:');
    expect(swapped.notes.join()).toContain('RX and TX are swapped');
    const slow = new Trial(parts, wires, lib('').replace('begin(9600)', 'begin(115200)')).run(4);
    expect(slow.text).toBe('Unable to begin:');
    expect(slow.notes.join()).toContain('only talks at 9600 baud');
    const none = new Trial(parts, ['u:GND1 d:GND', 'd:TX u:D10', 'd:RX u:D11'], lib('')).run(4);
    expect(none.notes.join()).toContain('no DFPlayer with power');
  });

  it('plays with buttons and without a program', () => {
    const { project, items } = desk({ u: UNO, d: PLAYER, s: 'generic/speaker-8ohm', b: 'generic/push-button-6mm' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'd:SPK_1 s:+', 'd:SPK_2 s:-', 'd:ADKEY_1 b:1', 'b:3 u:GND2']);
    const built = build('void setup() {}\nvoid loop() {}', items.get(UNO)!);
    const rig = new Rig(new Bench(project, items), new Map([['u', built.program!]]));
    rig.run(2);
    expect(rig.bench.sound('s')).toBeUndefined();
    rig.bench.setHands(new Map<string, Hands>([['b', { closed: [0] }]]));
    rig.run(0.2);
    expect(rig.bench.sound('s')?.hertz).toBeGreaterThan(200);
  });
});

describe('BluetoothSerial', () => {
  const classic = `#include "BluetoothSerial.h"
BluetoothSerial SerialBT;
void setup() {
  Serial.begin(115200);
  SerialBT.begin("ESP32test"); // Bluetooth device name
  Serial.println("The device started, now you can pair it with bluetooth!");
}
void loop() {
  if (Serial.available()) SerialBT.write(Serial.read());
  if (SerialBT.available()) Serial.write(SerialBT.read());
  delay(20);
}`;

  it('hands letters between the phone and the serial monitor', () => {
    const t = new Trial({ u: ESP }, [], classic).run(0.5);
    expect(t.rig.talks.map((x) => [x.uid, x.talk.name()])).toEqual([['u', 'ESP32test']]);
    const phone = phoneOf(t, 'u');
    phone.connect(true);
    t.board.clear();
    phone.send('hi');
    t.board.send('yo');
    t.run(0.3);
    expect(t.text).toBe('hi');
    expect(phone.said.filter((s) => !s.mine).map((s) => s.words).join('')).toBe('yo\n');
  });

  it('knows whether somebody is there, and tells the program', () => {
    const t = new Trial({ u: ESP }, [], `#include <BluetoothSerial.h>
BluetoothSerial SerialBT;
void callback(esp_spp_cb_event_t event, esp_spp_cb_param_t *param) {
  if (event == ESP_SPP_SRV_OPEN_EVT) Serial.println("Client Connected");
  if (event == ESP_SPP_CLOSE_EVT) Serial.println("Client disconnected");
}
void setup() { Serial.begin(115200); SerialBT.register_callback(callback); if (!SerialBT.begin("ESP32")) Serial.println("An error occurred"); }
void loop() { if (SerialBT.hasClient()) SerialBT.println(SerialBT.connected()); delay(100); }`).run(0.5);
    expect(t.text).toBe('');
    const phone = phoneOf(t, 'u');
    phone.connect(true);
    t.run(0.3);
    expect(t.text).toBe('Client Connected');
    expect(phone.said[0]!.words).toContain('1\r\n');
    phone.connect(false);
    t.run(0.2);
    expect(t.text).toBe('Client Connected\nClient disconnected');
  });

  it('says clearly where there is no classic Bluetooth', () => {
    const stops = (item: string) => {
      const built = build(classic, load(item));
      if (built.problem) return built.problem.text.en;
      const { project, items } = desk({ u: item }, []);
      const rig = new Rig(new Bench(project, items), new Map([['u', built.program!]]));
      rig.run(0.5);
      return rig.controllers[0]!.problem?.text.en;
    };
    expect(stops('espressif/esp32-s3-devkitc-1')).toContain('no classic Bluetooth');
    expect(stops(UNO)).toContain('only for the ESP32');
    expect(problemOf(classic, ESP)).toBeUndefined();
  });
});

describe('TX and RX are swapped', () => {
  const car = `#include <SoftwareSerial.h>
SoftwareSerial bt(10, 11); // RX, TX
void setup() { Serial.begin(9600); bt.begin(9600); }
void loop() { if (bt.available()) Serial.write(bt.read()); }`;
  const wires = (rx: string, tx: string) => ['u:5V b:VCC', 'u:GND1 b:GND', `u:${rx} b:TXD`, `u:${tx} b:RXD`];
  it('the program says so, whether it is a car with Bluetooth or a GPS', () => {
    const t = new Trial({ u: UNO, b: HC05 }, wires('D11', 'D10'), car).run(0.3);
    expect(t.notes).toEqual(['Bluetooth module (HC-05) is connected the wrong way round. The program listens at D10: TXD belongs there. The program sends from D11: RXD belongs there.']);
    const gps = new Trial({ u: ESP, g: GPS }, ['u:3V3 g:VCC', 'u:GND1 g:GND', 'u:GPIO17 g:TX', 'u:GPIO16 g:RX'], 'void setup() { Serial2.begin(9600, SERIAL_8N1, 16, 17); }\nvoid loop() {}').run(0.3);
    expect(gps.notes[0]).toMatch(/NEO-6M\) is connected the wrong way round. The program listens at GPIO16: TX belongs there/);
  });
  it('and says nothing when they cross', () => {
    expect(new Trial({ u: UNO, b: HC05 }, wires('D10', 'D11'), car).run(0.3).notes.join()).not.toMatch(/wrong way/);
  });
});
