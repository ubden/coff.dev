import type { Check, Lesson } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { tryLesson } from '../src/index.ts';
import { itemsOf } from './checks.ts';

const wire = (id: string, from: string, to: string) => ({ id, from: from.split('.') as [string, string], to: to.split('.') as [string, string], color: 'red' as const });

/** An LED at D8 that is on for the first half of every second. */
const blink = (check: Check[], ohms = 220, code = ''): Pick<Lesson, 'project' | 'code' | 'check'> => {
  const program = code || 'void setup() { pinMode(8, OUTPUT); Serial.begin(9600); }\nvoid loop() { digitalWrite(8, HIGH); Serial.println("on"); delay(500); digitalWrite(8, LOW); delay(500); }';
  return {
    project: {
      format: 1, name: '',
      items: [
        { uid: 'uno', item: 'arduino/uno-r3', at: [0, 0], rot: 0 },
        { uid: 'r', item: 'generic/resistor', at: [80, 0], rot: 0, props: { ohms } },
        { uid: 'led', item: 'generic/led-5mm', at: [100, 0], rot: 0 },
      ],
      wires: [wire('a', 'uno.D8', 'r.1'), wire('b', 'r.2', 'led.A'), wire('c', 'led.K', 'uno.GND1')],
    },
    code: { tr: program, en: program },
    check,
  };
};
const problems = (...args: Parameters<typeof blink>): string[] => {
  const lesson = blink(...args);
  return tryLesson(lesson, itemsOf([lesson]));
};

describe('what a lesson promises', () => {
  it('is quiet when all of it is true', () => {
    expect(problems([{ run: 0.2, lit: { led: true }, said: 'on', milliamps: { 'r.1': [10, 16] } }, { run: 0.5, lit: { led: false }, unsaid: 'on', volts: { 'uno.D8': [0, 0.1] } }, { run: 3, said: ['on', 'on', 'on'], hertz: { 'uno.D8': [0.9, 1.1] } }])).toEqual([]);
  });

  it('tells every promise that is not kept', () => {
    const [light, words, volts, tone, letters, ...rest] = problems([{ run: 0.2, lit: { led: false }, said: 'off', volts: { 'uno.D8': [0, 1] }, sounds: { led: [400, 500] }, shows: { led: 'on' } }]);
    expect(light).toContain('"off" was not printed');
    expect(words).toContain('led is on');
    expect(volts).toMatch(/uno\.D8 is 4\.\d+ V, not from 0 to 1 V/);
    expect(tone).toContain('led cannot be measured, it should be from 400 to 500 Hz');
    expect(letters).toContain('led shows no letters');
    expect(rest).toEqual([]);
  });

  it('notices what nobody asked about', () => {
    expect(problems([{ run: 0.2, lit: { led: true } }], 10).join()).toMatch(/burns out/);
    expect(problems([{ run: 0.2 }], 220, 'void setup() {}\nvoid loop() { digitalWrit(8, HIGH); }').join()).toMatch(/Line 2/);
  });
});

type Part = string | { item: string; props?: Record<string, number | string>; code?: string; language?: 'python' };
/** What is wrong with a circuit that is written down in a few words. */
const wrong = (parts: Record<string, Part>, wires: string[], check: Check[], code = ''): string[] => {
  const lesson = {
    project: { format: 1 as const, name: '', items: Object.entries(parts).map(([uid, p], i) => ({ uid, at: [i * 80, 0] as [number, number], rot: 0 as const, ...(typeof p === 'string' ? { item: p } : p) })), wires: wires.map((w, i) => wire(`w${i}`, ...(w.split(' ') as [string, string]))) },
    ...(code && { code: { tr: code, en: code } }),
    check,
  };
  return tryLesson(lesson, itemsOf([lesson]));
};
const UNO = 'arduino/uno-r3';
const PICO = 'raspberry-pi/pico';

describe('words on a display', () => {
  const code = '#include <LiquidCrystal_I2C.h>\nLiquidCrystal_I2C lcd(0x27, 16, 2);\nvoid setup() { lcd.init(); lcd.backlight(); lcd.print("Wait"); delay(600); lcd.clear(); lcd.print("Ready"); }\nvoid loop() {}';
  const wires = ['u.5V l.VCC', 'u.GND1 l.GND', 'u.A4 l.SDA', 'u.A5 l.SCL'];

  it('stand there, or do not stand there any more', () => {
    expect(wrong({ u: UNO, l: 'generic/lcd1602-i2c' }, wires, [{ run: 1.3, shows: { l: 'Wait' }, hides: { l: 'Ready' } }, { run: 0.8, shows: { l: 'Ready' }, hides: { l: ['Wait', 'Error'] } }], code)).toEqual([]);
    expect(wrong({ u: UNO, l: 'generic/lcd1602-i2c' }, wires, [{ run: 1.3, hides: { l: 'Wait' } }], code).join()).toMatch(/"Wait" still stands on l/);
    expect(wrong({ u: UNO, r: 'generic/resistor' }, ['u.D2 r.1', 'r.2 u.GND1'], [{ run: 0.1, hides: { r: 'Wait' } }], code).join()).toMatch(/r shows no letters/);
  });
});

describe('a hand at the power and at the reset pin', () => {
  const count = 'void setup() { Serial.begin(9600); Serial.println("start"); }\nvoid loop() { Serial.println(millis() / 100); delay(100); }';

  it('starts the program anew when RESET was at ground', () => {
    const button = { u: UNO, b: { item: 'generic/push-button-6mm', props: { bounce: 'no' } } };
    const wires = ['u.RESET b.1', 'b.3 u.GND1'];
    expect(wrong(button, wires, [{ run: 0.35, said: ['start', '3'] }, { hold: { b: { closed: [0] } }, run: 0.3, unsaid: ['start', '4'] }, { hold: { b: {} }, run: 0.25, said: ['start', '0', '1', '2'] }], count)).toEqual([]);
  });

  it('keeps what is in the EEPROM when the button on the board is pressed', () => {
    const keep = '#include <EEPROM.h>\nint here = 0;\nvoid setup() { Serial.begin(9600); here++; int n = EEPROM.read(0) % 200 + 1; EEPROM.write(0, n); Serial.print(n); Serial.print(" "); Serial.println(here); }\nvoid loop() {}';
    expect(wrong({ u: UNO }, [], [{ run: 0.1 }, { hold: { u: { pressed: ['RESET'] } }, run: 0.1, unsaid: '1' }, { hold: { u: {} }, run: 0.1, said: ' 1' }, { hold: { u: { pressed: ['RESET'] } }, run: 0.1 }, { hold: { u: {} }, run: 0.1, said: ' 1', unsaid: ' 2' }], keep)).toEqual([]);
  });

  it('knows a program that is not there without power', () => {
    const parts = { u: UNO, b: 'generic/battery-9v', s: 'generic/slide-switch' };
    const wires = ['b.+ s.2', 's.3 u.VIN', 'b.- u.GND1'];
    const [off, on] = [{ s: {} }, { s: { closed: [1] } }];
    expect(wrong(parts, wires, [{ hold: off, run: 0.2, noted: 'gets no power', unsaid: 'start' }, { hold: on, run: 0.35, said: ['start', '3'] }, { hold: off, run: 0.2 }, { hold: on, run: 0.15, said: ['start', '0'] }], count)).toEqual([]);
    expect(wrong(parts, wires, [{ hold: off, run: 0.2 }], count)).toEqual(['u gets no power']);
  });
});

describe('what a check can say', () => {
  it('tells the boards apart that print at the same time', () => {
    const say = (word: string) => `void setup() { Serial.begin(9600); }\nvoid loop() { Serial.println("${word}"); delay(100); }`;
    const parts = { a: { item: UNO, code: say('first') }, b: { item: UNO, code: say('second') } };
    expect(wrong(parts, ['a.GND1 b.GND1'], [{ run: 0.25, said: ['first', 'second'] }, { run: 0.2, said: ['first', 'first', 'second', 'second'] }])).toEqual([]);
  });

  it('counts the dots of a display that shines by itself', () => {
    const show = '#include <Wire.h>\n#include <Adafruit_SSD1306.h>\nAdafruit_SSD1306 oled(128, 64, &Wire, -1);\nvoid setup() { oled.begin(SSD1306_SWITCHCAPVCC, 0x3C); oled.clearDisplay(); oled.fillRect(0, 0, 64, 32, 1); oled.display(); }\nvoid loop() {}';
    expect(wrong({ u: UNO, d: 'generic/ssd1306-128x64-i2c' }, ['u.5V d.VCC', 'u.GND1 d.GND', 'u.A4 d.SDA', 'u.A5 d.SCL'], [{ run: 0.5, drawn: { d: [24.9, 25.1] } }], show)).toEqual([]);
  });

  it('takes a mistake that is there on purpose', () => {
    const parts = { u: { item: PICO, language: 'python' as const, code: 'from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(5))\ntry:\n    i2c.readfrom(0x48, 2)\nexcept OSError:\n    print("no sensor")\n' }, r: 'generic/resistor' };
    expect(wrong(parts, ['u.GP15 r.1'], [{ run: 0.2, said: 'no sensor', noted: 'Nobody answers at 0x48' }])).toEqual([]);
    expect(wrong(parts, ['u.GP15 r.1'], [{ run: 0.2, said: 'no sensor' }]).join()).toMatch(/Nobody answers/);
    expect(wrong(parts, ['u.GP15 r.1'], [{ run: 0.2, noted: ['Nobody answers', 'burns out'] }]).join()).toMatch(/no note with "burns out"/);
  });

  it('opens the page of a board on the phone', () => {
    const page = '#include <WiFi.h>\n#include <WebServer.h>\nWebServer server(80);\nvoid setup() { pinMode(2, OUTPUT); WiFi.softAP("Lamp", "12345678"); server.on("/", [] { server.send(200, "text/html", "<h1>Lamba</h1>"); }); server.on("/on", HTTP_POST, [] { digitalWrite(2, HIGH); server.send(200, "text/plain", "level " + server.arg("level")); }); server.begin(); }\nvoid loop() { server.handleClient(); }';
    const phone = { network: 'Lamp', password: '12345678' };
    expect(wrong({ e: 'espressif/esp32-devkitc-v4', r: 'generic/resistor' }, ['e.GPIO2 r.1', 'r.2 e.GND1'], [
      { run: 0.5, volts: { 'e.GPIO2': [0, 0.1] } },
      { visit: { address: 'http://192.168.4.1/', ...phone }, page: 'Lamba', run: 0.1 },
      { visit: { address: 'http://192.168.4.1/on', ...phone, method: 'POST', body: 'level=7' }, page: 'level 7', run: 0.1, volts: { 'e.GPIO2': [2.9, 3.3] } },
    ], page)).toEqual([]);
    expect(wrong({ e: 'espressif/esp32-devkitc-v4', r: 'generic/resistor' }, ['e.GPIO2 r.1', 'r.2 e.GND1'], [{ visit: { address: 'http://192.168.4.1/no', ...phone }, page: 'Lamba', run: 0.1 }], page).join()).toMatch(/"Lamba" is not on the page/);
  });
});

describe('a board that is a keyboard and a mouse', () => {
  const KEYS = `#include <Keyboard.h>
#include <Mouse.h>
void setup() {
  Keyboard.begin(); Mouse.begin(); delay(1000);
  Keyboard.print("Hello"); Keyboard.press(KEY_LEFT_CTRL); Keyboard.press('c'); Keyboard.releaseAll();
  Mouse.move(40, -20); Mouse.click();
}
void loop() {}`;
  const at = (check: Check[], code = KEYS) => wrong({ u: 'arduino/leonardo' }, [], check, code);

  it('is checked by what stands on the computer', () => {
    expect(at([{ run: 2, typed: ['Hello', 'Ctrl+C'], pointer: { x: [680, 680], y: [340, 340], left: [1, 1], right: [0, 0] } }])).toEqual([]);
  });
  it('counts a key only when it was pressed since the last look, and a text as long as it stands there', () => {
    expect(at([{ run: 2 }, { run: 0.1, typed: 'Hello' }])).toEqual([]);
    expect(at([{ run: 2 }, { run: 0.1, typed: 'Ctrl+C' }])).toHaveLength(1);
  });
  it('tells what was written in its place', () => {
    expect(at([{ run: 2, typed: 'Hallo', pointer: { x: [0, 10] } }])).toEqual([expect.stringMatching(/"Hallo" is not on the computer\. Written: "Hello"/), expect.stringMatching(/mouse: x is 680, it should be from 0 to 10/)]);
  });
  it('says so when no board is a keyboard', () => {
    expect(at([{ run: 0.1, typed: 'Hello', pointer: { left: [1, 1] } }], 'void setup() {}\nvoid loop() {}')).toHaveLength(2);
  });
});

describe('light behind a chip that lifts the signal', () => {
  const show = '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel strip(8, 16, NEO_GRB + NEO_KHZ800);\nvoid setup() { strip.begin(); strip.fill(0xFF0000); strip.show(); }\nvoid loop() {}';
  const parts = { p: PICO, c: 'texas-instruments/sn74hct125n', s: 'adafruit/neopixel-stick-8' };
  const wires = ['p.VBUS c.VCC', 'p.GND1 c.GND', 'p.VBUS s.5V', 'p.GND2 s.GND', 'p.GP16 c.1A', 'c.1Y s.DIN'];
  it('goes on through a gate that copies', () => {
    expect(wrong(parts, [...wires, 'p.GND3 c.1OE'], [{ run: 0.2, lit: { 's.0': '#ff0000', 's.7': '#ff0000' } }], show)).toEqual([]);
  });
  it('stops at one that is closed', () => {
    expect(wrong(parts, [...wires, 'p.3V3 c.1OE'], [{ run: 0.2 }], show).join()).toMatch(/does not answer/);
  });
});

describe('the light on a module', () => {
  const HIGH = 'void setup() { pinMode(7, OUTPUT); digitalWrite(7, HIGH); }\nvoid loop() {}';
  const LOW = HIGH.replace('HIGH', 'LOW');
  const led = { uno: { item: UNO }, led: { item: 'dfrobot/dfr0021' } };
  const fed = ['uno.5V led.VCC', 'uno.GND1 led.GND'];
  it('is known by its part when it is the only one, or by its pin', () => {
    expect(wrong(led, [...fed, 'uno.D7 led.D'], [{ run: 0.1, lit: { led: true, 'led.D': true } }], HIGH)).toEqual([]);
    expect(wrong(led, [...fed, 'uno.D7 led.D'], [{ run: 0.1, lit: { led: true } }], LOW)).toEqual([expect.stringContaining('led is off')]);
  });
  it('stays dark without power, also where a 0 switches it on', () => {
    expect(wrong(led, ['uno.GND1 led.GND', 'uno.D7 led.D'], [{ run: 0.1, lit: { led: false } }], HIGH)).toEqual([]);
    const relay = { uno: { item: UNO }, relay: { item: 'generic/relay-module-5v-2' } };
    const wires = ['uno.GND1 relay.GND1', 'uno.D7 relay.IN1'];
    expect(wrong(relay, wires, [{ run: 0.1, lit: { 'relay.IN1': false } }], LOW)).toEqual([]);
    expect(wrong(relay, [...wires, 'uno.5V relay.VCC'], [{ run: 0.1, lit: { 'relay.IN1': true } }], LOW)).toEqual([]);
  });
  it('asks which one is meant when there are several', () => {
    const relay = { uno: { item: UNO }, relay: { item: 'generic/relay-module-5v-2' } };
    expect(wrong(relay, ['uno.GND1 relay.GND1'], [{ run: 0.1, lit: { relay: true } }], LOW)[0]).toContain('relay.IN1');
  });
  it('is found on a board too', () => {
    expect(wrong({ uno: { item: UNO } }, [], [{ run: 0.1, lit: { 'uno.D13': true } }], HIGH.replaceAll('7', '13'))).toEqual([]);
  });
});

describe('a coil that pulls', () => {
  const HIGH = 'void setup() { pinMode(7, OUTPUT); digitalWrite(7, HIGH); }\nvoid loop() {}';
  const LOW = HIGH.replace('HIGH', 'LOW');
  const relay = { uno: { item: UNO }, relay: { item: 'generic/relay-module-5v-1' } };
  const wires = ['uno.GND1 relay.DC-', 'uno.5V relay.DC+', 'uno.D7 relay.IN'];
  it('is known for a relay, and for nothing that has no coil', () => {
    expect(wrong(relay, wires, [{ run: 0.1, pulled: { relay: false } }], LOW).concat(wrong(relay, wires, [{ run: 0.1, pulled: { relay: true } }], HIGH))).toEqual([]);
    expect(wrong(relay, wires, [{ run: 0.1, pulled: { relay: true } }], LOW)[0]).toContain('relay does not pull');
    expect(wrong(relay, wires, [{ run: 0.1, pulled: { uno: true } }], LOW)[0]).toContain('neither a relay nor a solenoid');
  });
});

describe('a finger on a pin', () => {
  const ESP = 'espressif/esp32-devkitc-v4';
  const code = 'void setup() { Serial.begin(115200); }\nvoid loop() { Serial.println(touchRead(4) < 40 ? "finger" : "nobody"); delay(50); }';
  it('is felt as long as it lies there', () => {
    const check = [{ run: 0.3, said: 'nobody', unsaid: 'finger' }, { hold: { u: { touched: ['GPIO4'] } }, run: 0.3, said: ['finger', 'finger'] }, { hold: { u: {} }, run: 0.2 }, { run: 0.2, unsaid: 'finger' }];
    expect(wrong({ u: ESP }, [], check, code)).toEqual([]);
    expect(wrong({ u: ESP }, [], [{ hold: { u: { touched: ['GPIO5'] } }, run: 0.3, said: 'finger' }], code).join()).toMatch(/was not printed/);
    expect(wrong({ u: ESP }, [], [{ hold: { u: { touched: ['GPIO99'] } }, run: 0.3 }], code).join()).toContain('u has no pin GPIO99');
    const logo = 'void setup() { Serial.begin(115200); pinMode(26, INPUT); }\nvoid loop() { Serial.println(digitalRead(26) ? "nobody" : "finger"); delay(50); }';
    expect(wrong({ u: 'bbc/microbit-v2' }, [], [{ hold: { u: { touched: ['LOGO'] } }, run: 0.3, said: 'finger' }], logo)).toEqual([]);
  });
});

describe('the time in the world', () => {
  const net = '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); configTime(0, 0, "pool.ntp.org"); struct tm t; while (!getLocalTime(&t)) delay(100); Serial.println(&t, "%Y-%m-%d %H:%M"); }\nvoid loop() {}';
  const sky = { u: UNO, g: 'generic/neo-6m-gy-gps6mv2' };
  const wires = ['u.5V g.VCC', 'u.GND1 g.GND', 'g.TX u.D4'];
  const code = '#include <SoftwareSerial.h>\nSoftwareSerial gps(4, 3);\nvoid setup() { Serial.begin(115200); gps.begin(9600); }\nvoid loop() { if (gps.available()) Serial.write(gps.read()); }';

  it('is the same every day, for the internet, for satellites and on a Raspberry Pi', () => {
    expect(wrong({ u: 'espressif/esp32-devkitc-v4' }, [], [{ run: 20, noted: 'clock of your computer', until: ['2027-03-14 09:30'] }], net)).toEqual([]);
    expect(wrong(sky, wires, [{ run: 6, until: ['GPRMC,093004.00,A'] }], code)).toEqual([]);
    expect(wrong({ u: { item: 'raspberry-pi/4-model-b', code: 'from datetime import datetime, timezone\nprint(datetime.now(timezone.utc))', language: 'python' } }, [], [{ run: 5, until: ['2027-03-14 09:30'] }])).toEqual([]);
  });
  it('builds its programs when the power comes, and not on the day of the test', () => {
    const code = 'void setup() { Serial.begin(9600); Serial.print(__DATE__); Serial.print(" "); Serial.println(__TIME__); } void loop() {}';
    expect(wrong({ u: 'arduino/uno-r3' }, [], [{ run: 0.2, said: 'Mar 14 2027 09:30:00' }], code)).toEqual([]);
    expect(wrong({ u: 'arduino/uno-r3' }, [], [{ clock: '2026-10-05T00:04:30Z', run: 0.2, said: 'Oct  5 2026 00:04:30' }], code)).toEqual([]);
  });

  it('is what the first check says', () => {
    const clock = '2026-10-25T06:59:50Z';
    expect(wrong({ u: 'espressif/esp32-devkitc-v4' }, [], [{ clock, run: 20, noted: 'clock of your computer', until: ['2026-10-25 0'] }], net)).toEqual([]);
    expect(wrong(sky, wires, [{ clock, run: 6, until: ['GPRMC,065954.00,A'] }], code)).toEqual([]);
  });
});

describe('between two holds', () => {
  it('the light of a board without its power pin is dark', () => {
    const code = '#include <Adafruit_NeoPixel.h>\nAdafruit_NeoPixel one(1, 22, NEO_GRB + NEO_KHZ800);\nvoid setup() { pinMode(23, OUTPUT); digitalWrite(23, HIGH); one.begin(); one.setPixelColor(0, 255, 0, 0); one.show(); delay(500); digitalWrite(23, LOW); }\nvoid loop() {}';
    expect(wrong({ x: 'seeed/xiao-rp2350' }, [], [{ run: 0.3, lit: { 'x.0': '#ff0000' } }, { run: 0.5, lit: { 'x.0': false } }], code)).toEqual([]);
    expect(wrong({ x: 'seeed/xiao-rp2350' }, [], [{ run: 0.3, lit: { 'x.7': false } }], code).join()).toMatch(/no light/);
  });
  it('a battery gives what its board takes at that moment', () => {
    const code = 'void setup() { pinMode(9, OUTPUT); digitalWrite(9, HIGH); delay(500); digitalWrite(9, LOW); }\nvoid loop() {}';
    const parts = { b: 'generic/battery-aa-4', m: 'sparkfun/pro-mini-3v3', r: 'generic/resistor', l: 'generic/led-5mm' };
    const wires = ['b.+ m.RAW', 'b.- m.GND_2', 'm.D9 r.1', 'r.2 l.A', 'l.K m.GND_1'];
    expect(wrong(parts, wires, [{ run: 0.3, milliamps: { 'b.+': [-15, -6] } }, { run: 0.5, milliamps: { 'b.+': [-2.9, -2.7] } }], code)).toEqual([]);
  });
  it('a board that sleeps takes next to nothing', () => {
    const wires = ['b.+ m.5V', 'b.- m.GND1'];
    const parts = { b: 'generic/battery-aa-4', m: 'espressif/esp32-devkitc-v4' };
    const sleeps = 'void setup() { delay(200); esp_sleep_enable_timer_wakeup(1000000); esp_deep_sleep_start(); }\nvoid loop() {}';
    expect(wrong(parts, wires, [{ run: 0.1, milliamps: { 'b.+': [-50, -48] } }, { run: 0.5, milliamps: { 'b.+': [-0.02, 0] } }, { run: 0.8, milliamps: { 'b.+': [-50, -48] } }], sleeps)).toEqual([]);
    const waits = '#include <WiFi.h>\nvoid setup() { delay(200); WiFi.begin("Coff-WiFi", ""); }\nvoid loop() {}';
    expect(wrong(parts, wires, [{ run: 0.1, milliamps: { 'b.+': [-50, -48] } }, { run: 0.5, milliamps: { 'b.+': [-98, -97] } }], waits)).toEqual([]);
  });
});

describe('a large capacitor on the supply', () => {
  it('fills before the program begins, and nobody is told that the line is too weak', () => {
    const code = '#include <MD_AD9833.h>\nMD_AD9833 gen(10);\nvoid setup() { Serial.begin(9600); gen.begin(); gen.setFrequency(MD_AD9833::CHAN_0, 100); Serial.println("up"); }\nvoid loop() {}';
    for (const microfarads of [100, 1000])
      expect(wrong({ u: UNO, c: { item: 'generic/capacitor-electrolytic', props: { microfarads } }, d: 'generic/ad9833-module' }, ['u.5V c.+', 'c.- u.GND1', 'u.5V d.VCC', 'u.GND2 d.GND', 'u.D10 d.FNC', 'u.D11 d.DAT', 'u.D13 d.CLK'], [{ run: 0.1, said: 'up' }], code)).toEqual([]);
  });
});

describe('a supply pin that the program switches', () => {
  const show = (before: string) => `#include <Wire.h>\nvoid setup() {\n  Serial.begin(115200);\n  Wire.begin();\n  ${before}\n  delay(10);\n  Wire.beginTransmission(0x3C);\n  Wire.write(0);\n  Wire.write(0xAF);\n  Serial.println(Wire.endTransmission() ? "nobody" : "here");\n}\nvoid loop() {}`;
  const oled = (board: string, rail: string, sda: string, scl: string, before: string) =>
    wrong({ u: board, d: 'generic/ssd1306-128x64-i2c' }, [`u.${rail} d.VCC`, `u.${board === 'unexpected-maker/feathers3' ? 'GND' : 'GND1'} d.GND`, `u.${sda} d.SDA`, `u.${scl} d.SCL`], [{ run: 0.3, said: 'here' }], show(before)).join(' ');

  it('feeds a display once its pin is set, and says so before', () => {
    expect(oled('unexpected-maker/feathers3', '3V3_2', 'SDA', 'SCL', 'pinMode(39, OUTPUT); digitalWrite(39, HIGH);')).toBe('');
    expect(oled('unexpected-maker/feathers3', '3V3_2', 'SDA', 'SCL', '')).toMatch(/gives power only while GPIO39 is HIGH/);
    expect(oled('unexpected-maker/feathers3', '3V3_1', 'SDA', 'SCL', '')).toBe('');
  });

  it('may also want a 0', () => {
    const before = 'Wire.begin(41, 42);';
    expect(oled('heltec/wifi-lora-32-v3', 'Ve1', 'GPIO41', 'GPIO42', `${before} pinMode(36, OUTPUT); digitalWrite(36, LOW);`)).toBe('');
    expect(oled('heltec/wifi-lora-32-v3', 'Ve1', 'GPIO41', 'GPIO42', before)).toMatch(/gives power only while GPIO36 is LOW/);
  });
});
