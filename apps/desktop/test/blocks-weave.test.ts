import { build, type Language } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { addBlock, applyEdit, blocksFor, busyPins, findBlocks, isHere, isIn, planBlock, slotsOf, whyNot } from '../src/code/blocks.ts';
import { blockOf, blocks, ESP32, PICO, placeOf, Play, UNO, wireUp } from './blocks-desk.ts';

/** How a block gets into a program that exists, and which pins it takes. */

type Desk = { board?: string; language?: Language; parts?: Record<string, string>; wires?: string[] };
const at = (source: string, { board = UNO, language = 'arduino', parts = {}, wires = [] }: Desk = {}) => placeOf({ parts: { u: board, ...parts }, wires }, language, source);

/** Adds blocks one after the other, as a person does. The program has to build after each. */
function grow(source: string, ids: string[], desk: Desk = {}): string {
  return ids.reduce((code, id) => {
    const place = at(code, desk);
    const plan = planBlock(code, blockOf(id), {}, place, 'en');
    expect(plan.wrong?.en, id).toBeUndefined();
    const next = applyEdit(code, plan.edit);
    const built = build(next, place.item, place.language);
    expect(built.problem?.text.en, next).toBeUndefined();
    expect(built.program!.warnings.map((w) => w.text.en), next).toEqual([]);
    return next;
  }, source);
}
const count = (code: string, words: string) => code.split(words).length - 1;
const PYTHON: Desk = { board: PICO, language: 'python' };

describe('a block in an Arduino program', () => {
  it('makes an empty program whole', () => {
    expect(grow('', ['servo'])).toBe(`#include <Servo.h>

const int SERVO_PIN = 3;
Servo arm;

void setup() {
  arm.attach(SERVO_PIN);
  arm.write(90);  // from 0 to 180 degrees
}

void loop() {
}
`);
  });

  it('puts every piece in its place and leaves the rest alone', () => {
    const mine = `// my lamp
#include <Wire.h>

int brightness = 5;

void setup() {
    pinMode(12, OUTPUT);
}

void loop() {
    digitalWrite(12, HIGH);
    help();
}

void help() {
    brightness++;
}
`;
    const code = grow(mine, ['tm1637-timer', 'distance']);
    // The own lines are all there, in their order.
    let from = 0;
    for (const line of mine.split('\n').filter((l) => l.trim() && l !== '}')) expect((from = code.indexOf(line, from) + 1), line).toBeGreaterThan(0);
    const order = ['#include <Wire.h>', '#include <TM1637Display.h>', 'int brightness', 'TM1637Display digits', 'void setup', 'pinMode(12', 'digits.setBrightness', 'void loop', 'help();', 'showNumberDecEx', 'readDistance();', 'void help', 'int readDistance() {'];
    const places = order.map((w) => code.indexOf(w));
    expect(places.every((p) => p >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    // The indentation of the program counts, not that of the block.
    expect(code).toContain('\n    digits.setBrightness');
    expect(code).toContain('\n        lastDigits = millis();');
  });

  it('adds what is missing', () => {
    expect(grow('int x = 1;\n', ['blink'])).toMatch(/int x = 1;[\s\S]*void setup\(\) \{[\s\S]*void loop\(\) \{/);
    const code = grow('void loop() {\n\tdelay(1);\n}\n', ['blink']);
    expect(count(code, 'void loop()')).toBe(1);
    expect(code).toContain('\n\tpinMode(LED_PIN, OUTPUT);');
    expect(grow('void setup() {}\nvoid loop() {}', ['blink'])).toContain('{\n  pinMode(LED_PIN, OUTPUT);\n}');
  });

  it('works for a second part of the same kind', () => {
    const desk = { parts: { s: 'towerpro/sg90', t: 'towerpro/sg90' }, wires: ['u:D9 s:Signal', 'u:D6 t:Signal'] };
    const code = grow('', ['servo', 'servo'], desk);
    for (const line of ['SERVO_PIN = 9;', 'SERVO_PIN2 = 6;', 'arm.attach(SERVO_PIN);', 'arm2.attach(SERVO_PIN2);', 'arm.write(90);', 'arm2.write(90);']) expect(count(code, line), line).toBe(1);
    expect(count(code, '#include')).toBe(1);
  });

  it('gives a function of its own to a second buzzer', () => {
    const code = grow('', ['beep', 'beep'], { parts: { a: 'generic/buzzer-passive', b: 'generic/buzzer-passive' }, wires: ['u:D8 a:+', 'u:D5 b:+'] });
    expect(code).toContain('void beep(');
    expect(code).toContain('void beep2(');
    expect(code).toContain('  beep2(1000, 150);');
  });

  it('shares what can be shared', () => {
    const code = grow('', ['bme280', 'oled-text', 'clock', 'lcd-text', 'ldr', 'potentiometer']);
    for (const line of ['Wire.begin();', 'Serial.begin(', '#include <Wire.h>']) expect(count(code, line), line).toBe(1);
    // Two blocks for one display speak to one object.
    const screens = grow('', ['oled-text', 'oled-value']);
    expect(count(screens, 'Adafruit_SSD1306 ')).toBe(1);
    expect(count(screens, '.begin(SSD1306')).toBe(1);
    // The speed that a person has chosen stays.
    expect(grow('void setup() {\n  Serial.begin(115200);\n}\nvoid loop() {}\n', ['ldr'])).not.toContain('9600');
  });

  it('gives an interrupt on an ESP32 a function of its own', () => {
    const code = grow('', ['button-interrupt', 'button-interrupt'], { board: ESP32 });
    expect(code).toContain('void IRAM_ATTR noticePress() {');
    expect(code).toContain('void IRAM_ATTR noticePress2() {');
    expect(code).toMatch(/attachInterrupt\([^)]*\), noticePress2,/);
  });
  it('leaves the texts of a program alone', () => {
    const mine = `const String CODE = "2580";
String myName = "Ada";

void setup() {
  Serial.begin(9600);
  Serial.println(myName + CODE);
}

void loop() {
}
`;
    const code = grow(mine, ['keypad-code', 'read-number']);
    expect(code).toContain('String typedCode = "";');
    expect(code).toContain('String typedText = "";');
    expect(count(code, 'myName')).toBe(2);
    expect(count(code, ' CODE')).toBe(2);
  });
  it('takes the name of a pin that is there', () => {
    const desk = { parts: { l: 'generic/led-5mm', r: 'generic/resistor' }, wires: ['u:D7 r:1', 'r:2 l:A', 'l:K u:GND1'] };
    const mine = 'const int LAMP = 7;\n\nvoid setup() {\n  pinMode(LAMP, OUTPUT);\n}\n\nvoid loop() {\n}\n';
    const code = grow(mine, ['blink'], desk);
    expect(code).toContain('digitalWrite(LAMP, ledOn);');
    expect(count(code, 'pinMode(')).toBe(1);
    expect(code).not.toContain('LED_PIN');
  });

  it('gives new names in all pieces when a name is taken', () => {
    const code = grow('int ledOn = 3;\nvoid setup() {\n  ledOn++;\n}\nvoid loop() {\n}\n', ['blink']);
    expect(code).toContain('bool ledOn2 = false;');
    expect(code).toContain('ledOn2 = !ledOn2;');
    expect(code).toContain('digitalWrite(LED_PIN, ledOn2);');
    expect(code).toContain('int ledOn = 3;');
  });

  it('comes before a line that ends the loop early', () => {
    const code = grow('void setup() {}\nvoid loop() {\n  if (millis() < 5000) return;\n  delay(5);\n}\n', ['blink']);
    expect(code.indexOf('digitalWrite')).toBeLessThan(code.indexOf('return;'));
  });

  it('says how long the loop waits', () => {
    const place = at('');
    const plan = planBlock('void setup() {}\nvoid loop() {\n  digitalRead(4);\n  delay(2000);\n}\n', blockOf('blink'), {}, place, 'en');
    expect(plan.hint!.en).toContain('2 seconds');
    expect(plan.hint!.tr).toContain('2 saniye');
    expect(plan.edit.changes.length).toBeGreaterThan(0);
  });

  it('does not hide a mistake that was there, and makes none', () => {
    const place = at('');
    const mine = 'void setup() {\n  pinMode(3, OUTPUT)\n}\nvoid loop() {}\n';
    const plan = planBlock(mine, blockOf('blink'), {}, place, 'en');
    // The line as it is now, and the line as it is afterwards.
    expect(plan.hint!.en).toMatch(/mistake \(line 2\).*semicolon/);
    const after = applyEdit(mine, plan.edit).split('\n').findIndex((l) => l.includes('pinMode(3')) + 1;
    expect(after).toBeGreaterThan(2);
    expect(plan.edit.say!.en).toContain(`(line ${after})`);
    expect(applyEdit(mine, plan.edit)).toContain('pinMode(3, OUTPUT)\n');
    // Wire is the name of something else here: the edit would break the program, so there is none.
    const other = 'int Wire = 3;\nvoid setup() {\n  Wire++;\n}\nvoid loop() {}\n';
    expect(build(other, place.item).problem).toBeUndefined();
    const edit = addBlock(other, blockOf('bme280'), {}, place, 'en');
    expect(edit.changes).toEqual([]);
    expect(edit.say!.en).toBeTruthy();
  });

  it('swaps a library for the one of the board', () => {
    expect(grow('', ['servo'], { board: ESP32 })).toContain('#include <ESP32Servo.h>');
  });

  it('follows the pins that a person chooses', () => {
    const place = at('');
    const code = applyEdit('', addBlock('', blockOf('distance'), { TRIG_PIN: 'D11', ECHO_PIN: 'A3' }, place, 'tr'));
    expect(code).toContain('TRIG_PIN = 11;');
    expect(code).toContain('ECHO_PIN = A3;');
  });

  it('knows the names that come from #define and from the board', () => {
    const code = grow('#define LED_PIN 13\n#define BLINK_TIME 100\nvoid setup() {\n  pinMode(LED_PIN, OUTPUT);\n}\nvoid loop() {}\n', ['blink']);
    expect(code).toContain('const unsigned long BLINK_TIME2 = 500;');
    expect(code).toContain('digitalWrite(LED_PIN2, ledOn);');
    // The core of this board has a word LED_PIN of its own.
    expect(grow('', ['blink'], { board: 'sparkfun/thing-plus-esp32-s3' })).toContain('const int LED_PIN2 =');
  });

  it('opens a body that stands on one line', () => {
    expect(grow('void setup() { pinMode(3, OUTPUT); }\nvoid loop() { analogWrite(3, 9); }\n', ['button-light'])).toMatch(/OUTPUT\);\n}\nvoid loop\(\) \{ analogWrite\(3, 9\);\n\n[^}]*\n}\n$/);
  });

  it('does not write behind a loop that never ends', () => {
    const plan = (code: string, id: string) => planBlock(code, blockOf(id), {}, at(code), 'en');
    const inSetup = 'void setup() {\n  while (true) {\n    delay(10);\n  }\n}\nvoid loop() {}\n';
    const stuck = plan(inSetup, 'blink');
    expect(stuck.edit.changes).toEqual([]);
    expect(stuck.wrong!.en).toMatch(/line 2 .*never ends/);
    // The lines are there to be written by hand.
    expect(stuck.puts.map((p) => p.where)).toEqual(['top', 'setup', 'loop']);
    const inLoop = 'void setup() {}\nvoid loop() {\n  for (;;) {\n    delay(10);\n  }\n}\n';
    expect(plan(inLoop, 'blink').wrong!.en).toMatch(/line 3/);
    // A servo that turns once has all its lines in setup().
    expect(plan(inLoop, 'servo').wrong).toBeUndefined();
    expect(plan('void setup() {\n  while (true) {\n    if (digitalRead(2)) break;\n  }\n}\nvoid loop() {}\n', 'blink').wrong).toBeUndefined();
  });

  it('asks for the missing bracket first', () => {
    const mine = 'void setup() {\n  pinMode(3, OUTPUT);\n\nvoid loop() {\n}\n';
    const plan = planBlock(mine, blockOf('blink'), {}, at(mine), 'en');
    expect(plan.edit.changes).toEqual([]);
    expect(plan.wrong!.en).toMatch(/^First put the mistake in your program right/);
  });
});

describe('a block in a MicroPython program', () => {
  it('makes an empty program whole', () => {
    expect(grow('', ['blink'], PYTHON)).toBe(`from machine import Pin
import time

LED_PIN = 2
BLINK_TIME = 500  # time between two changes, in milliseconds
led = Pin(LED_PIN, Pin.OUT)
last_blink = time.ticks_ms()

while True:
    if time.ticks_diff(time.ticks_ms(), last_blink) >= BLINK_TIME:  # is the time up?
        last_blink = time.ticks_ms()
        led.value(not led.value())
`);
  });

  it('adds to the imports and to the endless loop that are there', () => {
    const mine = 'from machine import Pin\n\nlamp = Pin(15, Pin.OUT)\n\nwhile True:\n    lamp.toggle()\n';
    const code = grow(mine, ['servo', 'button-count', 'servo'], PYTHON);
    expect(code).toContain('from machine import Pin, PWM\n');
    expect(count(code, 'while True:')).toBe(1);
    expect(count(code, 'import time')).toBe(1);
    expect(code).toContain('arm2 = PWM(');
    const places = ['from machine', 'lamp = Pin', 'def turn', 'turn(arm, 90)', 'while True:', 'lamp.toggle()', 'presses += 1'].map((w) => code.indexOf(w));
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it('keeps "try:" as it is where the program and the block both have one', () => {
    const mine = `from machine import Pin
import time

led = Pin(2, Pin.OUT)

while True:
    try:
        led.value(int(input()))
    except ValueError:
        led.value(0)
    time.sleep(1)
`;
    const code = grow(mine, ['distance', 'parking-beep'], PYTHON);
    expect(count(code, 'try:')).toBe(3);
    expect(code).not.toMatch(/try\d/);
  });
  it('gets the endless loop where there is none', () => {
    expect(grow('print("hello")\n', ['blink'], PYTHON)).toMatch(/print\("hello"\)\n[\s\S]*while True:\n/);
  });
});

describe('an endless loop of MicroPython that is not at the left edge', () => {
  it('is found inside of try', () => {
    const mine = 'from machine import Pin\nimport time\nlamp = Pin(25, Pin.OUT)\n\ntry:\n  while True:\n    lamp.toggle()\n    time.sleep(1)\nexcept KeyboardInterrupt:\n  lamp.off()\n';
    const code = grow(mine, ['servo', 'blink'], PYTHON);
    expect(code).toMatch(/turn\(arm, 90\)[^\n]*\n\ntry:\n  while True:\n/);
    expect(code).toMatch(/\n    time\.sleep\(1\)\n\n    if time\.ticks_diff[^\n]*\n      last_blink = [^\n]*\n      led\.value[^\n]*\nexcept KeyboardInterrupt:/);
  });

  it('is out of reach inside of a function', () => {
    const mine = 'import time\n\ndef main():\n    while True:\n        time.sleep(1)\n\nmain()\n';
    for (const id of ['blink', 'servo']) {
      const plan = planBlock(mine, blockOf(id), {}, at(mine, PYTHON), 'en');
      expect(plan.edit.changes, id).toEqual([]);
      expect(plan.wrong!.en).toMatch(/inside a function/);
      expect(plan.puts.length).toBeGreaterThan(1);
    }
    // This one ends, so the lines behind it have their turn.
    const ends = 'import time\n\ndef wait():\n    while True:\n        if time.time() > 5:\n            return\n\nwait()\n';
    expect(planBlock(ends, blockOf('blink'), {}, at(ends, PYTHON), 'en').wrong).toBeUndefined();
  });
});

describe('pins', () => {
  const pinOf = (id: string, desk: Desk, code = '') => slotsOf(blockOf(id), at(code, desk)).map((s) => s.pin);

  it('are found over a breadboard and a resistor', () => {
    const parts = { b: 'generic/breadboard-half', l: 'generic/led-5mm', r: 'generic/resistor' };
    expect(pinOf('blink', { parts: { l: parts.l, r: parts.r }, wires: ['u:D10 r:1', 'r:2 l:A', 'l:K u:GND1'] })).toEqual(['D10']);
    // The resistor may sit on the other side too.
    expect(pinOf('blink', { parts: { l: parts.l, r: parts.r }, wires: ['u:D10 l:A', 'l:K r:1', 'r:2 u:GND1'] })).toEqual(['D10']);
  });

  it('come in the order of the lights', () => {
    const parts = Object.fromEntries([1, 2, 3, 4, 5].flatMap((i) => [[`l${i}`, 'generic/led-5mm'], [`r${i}`, 'generic/resistor']]));
    const wires = [1, 2, 3, 4, 5].flatMap((i) => [`u:D${i + 5} r${i}:1`, `r${i}:2 l${i}:A`, `l${i}:K u:GND1`]);
    expect(pinOf('running-light', { parts, wires })).toEqual(['D6', 'D7', 'D8', 'D9', 'D10']);
  });

  it('that have something to measure come first for a measurement', () => {
    const desk = { parts: { k: 'generic/potentiometer' }, wires: ['u:A2 k:2', 'u:5V k:1', 'u:GND1 k:3'] };
    expect(slotsOf(blockOf('mean'), at('', desk))[0]).toMatchObject({ pin: 'A2', end: ['k', '2'] });
  });

  it('are offered by what they can do, the free ones first', () => {
    const code = 'void setup() {\n  pinMode(3, OUTPUT);\n}\nvoid loop() {}\n';
    const { choices } = slotsOf(blockOf('fade'), at(code))[0]!;
    // Pins with PWM on an Uno, and nothing else.
    expect([...choices].sort()).toEqual(['D10', 'D11', 'D3', 'D5', 'D6', 'D9']);
    expect(choices.at(-1)).toBe('D3');
    expect(slotsOf(blockOf('potentiometer'), at(''))[0]!.choices.every((id) => id.startsWith('A'))).toBe(true);
    expect(busyPins(at(code)).has('D3')).toBe(true);
    // Four pins of an ESP32 are only inputs, without a resistor inside.
    const on = (id: string) => slotsOf(blockOf(id), at('', { board: ESP32 }))[0]!.choices.includes('D34');
    expect(['blink', 'button-count', 'pir', 'ldr'].map(on)).toEqual([false, false, true, true]);
  });

  it('go to those that have little choice first', () => {
    // Only four pins of this board measure, and there are five lights beside the knob.
    const all = slotsOf(blockOf('light-bar'), at('', { board: 'seeed/xiao-rp2040', language: 'python' })).map((s) => s.choices[0]!);
    expect(new Set(all).size).toBe(6);
  });

  it('that a wire leads to are named when they cannot do the job', () => {
    const fade = slotsOf(blockOf('fade'), at('', { parts: { l: 'generic/led-5mm', r: 'generic/resistor' }, wires: ['u:D4 r:1', 'r:2 l:A', 'l:K u:GND1'] }))[0]!;
    expect(fade).toMatchObject({ stuck: 'D4', end: ['l', 'A'] });
    expect(fade.pin).toBeUndefined();
  });

  it('can interrupt where the chip says so', () => {
    const pins = (board: string) => slotsOf(blockOf('button-interrupt'), at('', { board }))[0]!.choices.toSorted();
    expect(pins(UNO)).toEqual(['D2', 'D3']);
    expect(pins('arduino/mega-2560-rev3')).toEqual(['D18', 'D19', 'D2', 'D20', 'D21', 'D3']);
    expect(pins('arduino/nano-every').length).toBeGreaterThan(12);
    expect(pins('digistump/digispark')).toEqual(['P2']);
  });

  it('for I2C belong together on an RP2040', () => {
    const wired = (language: Language, sda: string, scl?: string) => at('', { board: PICO, language, parts: { s: 'generic/ssd1306-128x64-i2c' }, wires: [`u:${sda} s:SDA`, ...(scl ? [`u:${scl} s:SCL`] : [])] });
    const plan = (place: ReturnType<typeof at>, pins = {}) => planBlock('', blockOf('oled-text'), pins, place, 'en');
    const code = (place: ReturnType<typeof at>) => applyEdit('', plan(place).edit);
    expect(code(wired('python', 'GP6', 'GP7'))).toContain('I2C(1, sda=Pin(6), scl=Pin(7))');
    // The second wire is still missing: it belongs beside the first.
    expect(code(wired('python', 'GP10'))).toContain('I2C(1, sda=Pin(10), scl=Pin(11))');
    expect(plan(wired('python', 'GP4', 'GP5'), { SCL_PIN: 'GP7' }).wrong!.en).toMatch(/not on the same I2C line/);
    // Wire of an Arduino program stays on the first line. A real board stops with pins of the other one.
    expect(code(wired('arduino', 'GP8', 'GP9'))).toContain('Wire.setSDA(8);');
    expect(slotsOf(blockOf('oled-text'), wired('arduino', 'GP6', 'GP7')).map((s) => s.stuck)).toEqual(['GP6', 'GP7']);
  });

  it('light up with the part', () => {
    const [slot] = slotsOf(blockOf('servo'), at('', { parts: { s: 'towerpro/sg90' }, wires: ['u:D9 s:Signal'] }));
    expect(slot).toMatchObject({ pin: 'D9', end: ['s', 'Signal'] });
  });
});

describe('the list', () => {
  it('begins with what is on the desk', () => {
    const place = at('', { parts: { s: 'towerpro/sg90' } });
    const all = blocksFor(blocks, place);
    const here = all.filter((b) => isHere(b, place)).map((b) => b.id);
    expect(here).toEqual(expect.arrayContaining(['servo', 'servo-sweep']));
    expect(all.slice(0, here.length).map((b) => b.id)).toEqual(here);
  });

  it('knows when a block is in the program already', () => {
    const desk = { parts: { s: 'towerpro/sg90' }, wires: ['u:D9 s:Signal'] };
    const code = grow('', ['servo-sweep'], desk);
    const pins = { SERVO_PIN: 'D9' };
    expect(isIn(blockOf('servo-sweep'), at('', desk), pins)).toBe(false);
    expect(isIn(blockOf('servo-sweep'), at(code, desk), pins)).toBe(true);
    // For a second motor on another pin it is wanted.
    expect(isIn(blockOf('servo-sweep'), at(code, desk), { SERVO_PIN: 'D6' })).toBe(false);
    expect(isIn(blockOf('blink'), at(code, desk), { LED_PIN: 'D13' })).toBe(false);
  });

  it('leaves out what the board cannot do and says why', () => {
    expect(whyNot(blockOf('wifi-connect'), at(''))!.en).toMatch(/WiFi/);
    expect(whyNot(blockOf('preferences'), at(''))!.en).toMatch(/ESP32/);
    expect(whyNot(blockOf('wifi-connect'), at('', PYTHON))!.en).toMatch(/WiFi/);
    // It has two pins of its own for everything.
    expect(whyNot(blockOf('keypad'), at('', { board: 'generic/esp32-2432s028r' }))!.en).toMatch(/too few pins/);
    expect(whyNot(blockOf('watchdog'), at('', { board: ESP32 }))!.en).toMatch(/Uno/);
    expect(whyNot(blockOf('avr-sleep'), at('', { board: 'arduino/nano-every' }))!.en).toMatch(/Uno/);
    expect(whyNot(blockOf('blink'), at(''))).toBeUndefined();
    expect(whyNot(blockOf('blink'), at('', { board: 'arduino/nano-esp32', language: 'python' }))!.en).toMatch(/MicroPython/);
    expect(whyNot(blockOf('blink'), at('', { board: 'arduino/nano-esp32' }))).toBeUndefined();
    // The same family, but not the same chip.
    expect(whyNot(blockOf('bluetooth-serial'), at('', { board: ESP32 }))).toBeUndefined();
    expect(whyNot(blockOf('bluetooth-serial'), at('', { board: 'espressif/esp32-s3-devkitc-1' }))!.en).toMatch(/Bluetooth/);
    expect(whyNot(blockOf('deep-sleep-button'), at('', { board: 'seeed/xiao-esp32c3' }))!.en).toMatch(/no pin/);
    expect(whyNot(blockOf('deep-sleep'), at('', { board: PICO }))!.en).toMatch(/MicroPython/);
    expect(whyNot(blockOf('deep-sleep'), at('', PYTHON))).toBeUndefined();
  });

  it('does not take one pin for two jobs', () => {
    const plan = planBlock('', blockOf('distance'), { TRIG_PIN: 'D7', ECHO_PIN: 'D7' }, at(''), 'en');
    expect(plan.wrong!.en).toMatch(/pin 7 for two jobs/);
    expect(plan.edit.changes).toEqual([]);
  });

  it('works with the MicroPython of an ESP8266', () => {
    const board = 'wemos/d1-mini';
    for (const id of ['potentiometer', 'button-light', 'beep', 'oled-value', 'matrix-heart']) {
      const wired = wireUp(blockOf(id), board, 'python');
      const code = applyEdit('', planBlock('', blockOf(id), {}, placeOf(wired, 'python'), 'en').edit);
      expect(new Play(wired, code, 'python').run(0.3).notes, code).toEqual([]);
    }
  });

  it('is searched in the title, the text, the parts and the libraries', () => {
    const find = (query: string, lang: 'tr' | 'en' = 'en') => findBlocks(blocks, query, lang, (b) => b.parts?.ids?.join(' ') ?? '').map((b) => b.id);
    expect(find('servo')[0]).toMatch(/^servo/);
    expect(find('sg90')).toContain('servo');
    expect(find('ISIK', 'tr')).toContain('blink');
    expect(find('neopixel rainbow')).toEqual(['neopixel-rainbow']);
    expect(find('AccelStepper')).toContain('stepper-a4988');
    expect(find('xyzzy')).toEqual([]);
    expect(find('led').indexOf('blink')).toBeLessThan(find('led').indexOf('oled-text'));
    expect(find('(')).toBeInstanceOf(Array);
    // Words of the program come last.
    expect(find('map')[0]).toBe('map-limits');
    expect(find('digitalRead')).toContain('button-light');
    expect(find('delay').length).toBeGreaterThan(0);
  });
});
