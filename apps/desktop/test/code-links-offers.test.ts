import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { isHere } from '../src/code/blocks.ts';
import { labels, mismatches, offersAt, pinAt } from '../src/code/links.ts';
import type { Block, Offer, Place } from '../src/code/types.ts';
import { apply, desk, lesson } from './code-links-place.ts';

const UNO = 'arduino/uno-r3';
const ESP32 = 'doit/esp32-devkit-v1';
const PICO = 'raspberry-pi/pico';

/** A program with the cursor at the bar. */
const cursor = (text: string): [string, number] => [text.replace('|', ''), text.indexOf('|')];
const sketch = (line: string): string => `void setup() {\n}\n\nvoid loop() {\n  ${line}\n}\n`;

function list(text: string, place: Place, blocks: Block[] = []) {
  const [source, at] = cursor(text);
  const r = offersAt(source, at, place, 'en', blocks);
  const find = (label: string): Offer => {
    const offer = r?.offers.find((o) => o.label === label);
    if (!offer) throw new Error(`no ${label} in ${r?.offers.map((o) => o.label).join(' | ')}`);
    return offer;
  };
  return {
    offers: r?.offers ?? [],
    find,
    words: r?.offers.map((o) => o.label) ?? [],
    /** The program after choosing, with the cursor at the bar. */
    choose: (label: string): string => {
      const edit = find(label).apply(source, r!.from, r!.to);
      const out = apply(source, edit);
      return edit.cursor === undefined ? out : `${out.slice(0, edit.cursor)}|${out.slice(edit.cursor)}`;
    },
  };
}
const says = (o: Offer | undefined): string => o?.detail?.en ?? '';
/** It runs, and it fits the circuit. */
function good(text: string, place: Place): void {
  const source = text.replace('|', '');
  expect(build(source, place.item, place.language).problem).toBeUndefined();
  expect(mismatches(source, place).map((m) => m.text.en)).toEqual([]);
}

const servo = lesson('servo').place;
const weather = lesson('weather').place;

describe('pins behind #', () => {
  it('begin with those that have something on them', () => {
    const { offers, words } = list(sketch('digitalWrite(#|)'), servo);
    expect(words[0]).toBe('9');
    expect(offers[0]!.detail).toEqual({ tr: 'Servo motor, sinyal', en: 'Servo motor, signal' });
    expect(offers[0]!.group!.en).toBe('For this job');
    expect(offers[0]!.shows!.map((e) => e[1])).toContain('Signal');
    const light = offers.find((o) => o.label === '13')!;
    expect(says(light)).toBe('light on the board');
    // Pins that load the program come after the plain ones.
    expect(words.indexOf('1')).toBeGreaterThan(words.indexOf('7'));
  });

  it('are found by what hangs on them, in both languages', () => {
    for (const [query, pin] of [['ser', '9'], ['Servo', '9'], ['sinyal', '9'], ['pot', 'A0'], ['ayar', 'A0'], ['A0', 'A0']] as const) {
      expect(list(sketch(`digitalWrite(#${query}|)`), servo).words[0], query).toBe(pin);
    }
    expect(list(sketch('Wire.begin(#sda|)'), weather).words).toEqual(['21']);
    expect(list(sketch('Wire.begin(21, #scl|)'), weather).words).toEqual(['22']);
  });

  it('are written as the name that the program has for them', () => {
    const { code } = lesson('servo');
    const text = code!.en.replace('void loop() {\n', 'void loop() {\n  arm.attach(#ser|);\n');
    const { choose, find } = list(text, servo);
    expect(choose('9')).toContain('  arm.attach(SERVO_PIN|);\n');
    expect(says(find('9'))).toContain('SERVO_PIN');
    // But not where that name gets its number.
    const again = code!.en.replace('SERVO_PIN = 9', 'SERVO_PIN = #ser|');
    expect(list(again, servo).choose('9')).toContain('SERVO_PIN = 9|;');
  });

  it('are found by their number, not by one in the name of a part', () => {
    const place = desk(UNO, { eye: 'generic/ssd1306-128x64-i2c', l: 'generic/led-5mm' }, [['board.A4', 'eye.SDA'], ['board.A5', 'eye.SCL'], ['board.D9', 'l.A'], ['l.K', 'board.GND1']]);
    expect(list(sketch('int x = #9|;'), place).words).toEqual(['9']);
    expect(list(sketch('digitalWrite(1|)'), place).words[0]).toBe('1');
  });

  it('with the right part on them come before the rest, even when they cannot do it', () => {
    const place = desk(UNO, { l: 'generic/led-5mm' }, [['board.D8', 'l.A'], ['l.K', 'board.GND1']]);
    const { offers } = list(sketch('analogWrite(#|)'), place);
    const last = offers.filter((o) => o.group === offers.at(-1)!.group);
    expect(last[0]).toMatchObject({ label: '8' });
    expect(says(last[0])).toContain('no PWM');
  });

  it('of SDA come first where the bus begins', () => {
    const place = desk(ESP32, {}, []);
    expect(list(sketch('Wire.begin(#|)').replace('void setup', '#include <Wire.h>\nvoid setup'), place).words[0]).toBe('21');
  });

  it('that cannot do the job come last and say why', () => {
    const measure = list(sketch('int x = analogRead(#|);'), servo);
    expect(measure.words[0]).toBe('A0');
    expect(measure.words.slice(1, 6)).toEqual(['A1', 'A2', 'A3', 'A4', 'A5']);
    expect(measure.find('9').group!.en).toBe('Not for this job');
    expect(says(measure.find('9'))).toContain('cannot measure a voltage');
    const dim = list(sketch('analogWrite(#|, 100);'), desk(UNO, {}, []));
    expect(dim.words.slice(0, 6)).toEqual(['3', '5', '6', '9', '10', '11']);
    expect(says(dim.find('4'))).toMatch(/PWM/);
    const touch = list(sketch('touchRead(#|);'), desk(ESP32, {}, []));
    expect(says(touch.offers[0])).toContain('touch');
    expect(touch.find('21').group!.en).toBe('Not for this job');
  });

  it('warn about pins that are better left alone', () => {
    const { offers, find, words } = list(sketch('digitalWrite(#|, HIGH);'), desk(ESP32, {}, []));
    expect(says(find('12'))).toContain('careful');
    expect(find('12').info!.en.length).toBeGreaterThan(20);
    expect(find('34').group!.en).toBe('Not for this job');
    expect(words.indexOf('12')).toBeGreaterThan(words.indexOf('13'));
    expect(offers.every((o) => o.detail?.tr && o.group?.tr)).toBe(true);
  });

  it('go into the brackets that an interrupt needs', () => {
    const place = desk(UNO, { b: 'generic/push-button-6mm' }, [['board.D2', 'b.1'], ['board.GND', 'b.3']]);
    const text = 'void hit() {\n}\n\nvoid setup() {\n  attachInterrupt(|, hit, FALLING);\n}\n\nvoid loop() {\n}\n';
    expect(list(text, place).choose('2')).toContain('attachInterrupt(digitalPinToInterrupt(2)|, hit, FALLING);');
    // A Mega writes INT without a number at its pins.
    const large = list(text, desk('arduino/mega-2560-rev3', {}, []));
    expect(large.find('18').group?.en).not.toBe('Not for this job');
    expect(large.find('9').group?.en).toBe('Not for this job');
  });
});

describe('a place for a pin', () => {
  it('has the same list without a sign', () => {
    for (const line of ['pinMode(|, OUTPUT);', 'digitalWrite(|)', 'analogWrite(|, 20);', 'int v = digitalRead(|);', 'const int LAMP_PIN = |;', 'const int lampPin = |;']) {
      expect(list(sketch(line), servo).words, line).toContain('9');
    }
    expect(list('#define LAMP_PIN |\n\nvoid setup() {\n}\n\nvoid loop() {\n}\n', servo).words).toContain('9');
    expect(list('#include <Servo.h>\n\nServo arm;\n\nvoid setup() {\n  arm.attach(|);\n}\n\nvoid loop() {\n}\n', servo).words[0]).toBe('9');
  });

  it('is nowhere else', () => {
    for (const line of ['delay(|);', 'digitalWrite(9, |);', 'int angle = |;', 'x|', 'Serial.println("#|");', '// digitalWrite(#|', 'if (|)', 'for (int i = |; i < 3; i++) {\n  }']) {
      expect(list(sketch(line), servo).words, line).toEqual([]);
    }
    expect(list('#inc|', servo).words).toEqual([]);
    expect(list('x = 3  # ser|', lesson('robot-writer').place).words).toEqual([]);
  });

  it('takes the number in MicroPython', () => {
    const place = desk(PICO, { l: 'generic/led-5mm', r: 'generic/resistor' }, [['board.GP14', 'r.1'], ['r.2', 'l.A'], ['l.K', 'board.GND']], 'python');
    const { offers, choose } = list('from machine import Pin\n\nlamp = Pin(|, Pin.OUT)\n', place);
    expect(offers[0]!.label).toBe('14');
    expect(says(offers[0])).toContain('LED');
    expect(choose('14')).toBe('from machine import Pin\n\nlamp = Pin(14|, Pin.OUT)\n');
    expect(list('from machine import Pin\n\nLED_PIN = #led|\n', place).words[0]).toBe('14');
  });
});

describe('parts behind @', () => {
  it('stand in a list that opens again', () => {
    const { offers, words, choose } = list(sketch('@|'), lesson('traffic-light').place);
    expect(words).toEqual(['@Green-LED', '@Yellow-LED', '@Red-LED', '@Light-on-the-board']);
    expect(offers.every((o) => o.more)).toBe(true);
    expect(offers.map((o) => o.group!.en)).toEqual(['Parts on the desk', 'Parts on the desk', 'Parts on the desk', 'On the board']);
    expect(choose('@Red-LED')).toContain('  @Red-LED|\n');
  });

  it('set up a servo in one go', () => {
    const { choose, find } = list(sketch('@Servo|'), servo);
    expect(find('arm.write(90);').info!.en).toContain('#include <Servo.h>');
    const text = choose('arm.write(90);');
    expect(text).toBe('#include <Servo.h>\n\nconst int SERVO_PIN = 9;\nServo arm;\n\nvoid setup() {\n  arm.attach(SERVO_PIN);\n}\n\nvoid loop() {\n  arm.write(90);|\n}\n');
    good(text, servo);
  });

  it('use what the program has already', () => {
    const { code } = lesson('servo');
    const text = code!.en.replace('void loop() {\n', 'void loop() {\n  @Servo|\n');
    const { choose, find } = list(text, servo);
    expect(find('arm.write(90);').info).toBeUndefined();
    expect(choose('arm.write(90);')).toBe(code!.en.replace('void loop() {\n', 'void loop() {\n  arm.write(90);|\n'));
    // A name that is taken is not taken twice.
    expect(choose('arm.read()')).toContain('  int angle2 = arm.read();|\n');
    good(choose('arm.read()'), servo);
  });

  it('switch a light, with its pinMode when that is missing', () => {
    const { place, code } = lesson('traffic-light');
    const { choose } = list(sketch('@red|'), place);
    expect(choose('digitalWrite(RED_PIN, HIGH);')).toBe('const int RED_PIN = 8;\n\nvoid setup() {\n  pinMode(RED_PIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(RED_PIN, HIGH);|\n}\n');
    const own = list(code!.en.replace('void loop() {\n', 'void loop() {\n  @red|\n'), place).choose('digitalWrite(RED_PIN, HIGH);');
    expect(own.match(/pinMode\(RED_PIN/g)).toHaveLength(1);
    good(own, place);
  });

  it('read a DHT22', () => {
    const { place } = lesson('thermometer');
    const text = list(sketch('@DHT22|'), place).choose('climate.readTemperature()');
    for (const part of ['#include <DHT.h>', 'DHT climate(DHT_PIN, DHT22);', 'climate.begin();', '  float temperature = climate.readTemperature();|\n']) expect(text).toContain(part);
    good(text, place);
  });

  it('ask a button the way it is wired', () => {
    const wires: [string, string][] = [['board.D2', 'b.1']];
    const low = desk(UNO, { b: 'generic/push-button-6mm' }, [...wires, ['b.3', 'board.GND']]);
    const down = list(sketch('@button|'), low);
    expect(down.choose(down.words[0]!)).toContain('pinMode(BUTTON_PIN, INPUT_PULLUP);');
    expect(down.words[0]).toContain('== LOW');
    // With a resistor to GND the button gives HIGH.
    const high = desk(UNO, { b: 'generic/push-button-6mm', r: 'generic/resistor' }, [...wires, ['b.3', 'board.5V'], ['b.1', 'r.1'], ['r.2', 'board.GND']]);
    const up = list(sketch('@button|'), high);
    expect(up.words[0]).toContain('== HIGH');
    expect(up.choose(up.words[0]!)).toContain('pinMode(BUTTON_PIN, INPUT);');
  });

  it('give a value where a value belongs', () => {
    const { words, choose } = list(sketch('int x = @pot|;'), servo);
    expect(words[0]).toBe('analogRead(KNOB_PIN)');
    const text = choose('analogRead(KNOB_PIN)');
    expect(text).toContain('const int KNOB_PIN = A0;');
    expect(text).toContain('  int x = analogRead(KNOB_PIN)|;\n');
    good(text, servo);
  });

  it('without a wire say which one is missing', () => {
    const place = desk(UNO, { s: 'towerpro/sg90' }, []);
    const { find, choose, offers } = list(sketch('@servo|'), place);
    expect(offers[0]!.group!.en).toContain('no wire');
    const { info, shows } = find('arm.write(90);');
    expect(info!.en).toMatch(/3/);
    expect(info!.en).toContain('GND');
    expect(shows!.every(([uid]) => uid === 's')).toBe(true);
    // The pin that is offered can do it.
    expect(build(choose('arm.write(90);').replace('|', ''), place.item, place.language).problem).toBeUndefined();
  });

  it('know the light and the button of the board', () => {
    const uno = list(sketch('@led|'), desk(UNO, {}, []));
    expect(uno.words[0]).toMatch(/^digitalWrite\(LED_BUILTIN, HIGH\);$/);
    good(uno.choose(uno.words[0]!), desk(UNO, {}, []));
    const esp = list(sketch('@boot|'), desk(ESP32, {}, []));
    expect(esp.words[0]).toContain('digitalRead(');
    good(esp.choose(esp.words[0]!).replace('|', ';'), desk(ESP32, {}, []));
  });

  it('speak MicroPython', () => {
    const { place } = lesson('pico-dice');
    const { offers } = list('while True:\n    @|\n', place);
    expect(offers.length).toBeGreaterThan(1);
    const text = list('while True:\n    @OLED|\n', place);
    for (const o of text.offers) good(text.choose(o.label), place);
  });

  it('bring ready blocks along', () => {
    const root = resolve(import.meta.dirname, '../../../content/blocks');
    const blocks = readdirSync(root).map((f) => JSON.parse(readFileSync(resolve(root, f), 'utf8')) as Block);
    const { offers, choose } = list(sketch('@Servo|'), servo, blocks);
    const ready = offers.filter((o) => o.group!.en === 'Ready blocks');
    expect(ready.length).toBeGreaterThan(1);
    for (const o of ready) {
      const text = choose(o.label);
      expect(text).not.toContain('@');
      expect(text).toMatch(/SERVO_PIN = 9;/);
      good(text, servo);
    }
    // Only what can be done with the parts on this desk: there is no knob and no button.
    expect(ready.map((o) => blocks.find((b) => b.title.en === o.label)!).filter((b) => !isHere(b, servo))).toEqual([]);
    // A light on a pin without PWM gets no block that needs it.
    const { place } = lesson('traffic-light');
    const red = list(sketch('@red|'), place, blocks).offers.filter((o) => o.group!.en === 'Ready blocks');
    for (const o of red) good(list(sketch('@red|'), place, blocks).choose(o.label), place);
  });
});

describe('a ready block in a program with an open bracket', () => {
  const root = resolve(import.meta.dirname, '../../../content/blocks');
  const blocks = readdirSync(root).map((f) => JSON.parse(readFileSync(resolve(root, f), 'utf8')) as Block);
  const place = desk('arduino/uno-r3', { l: 'generic/led-5mm' }, [['board.D8', 'l.A'], ['l.K', 'board.GND1']]);
  const pick = (text: string) => {
    const { offers } = list(text, place, blocks);
    const at = text.indexOf('|');
    const source = text.replace('|', '');
    const from = source.lastIndexOf('@', at);
    return { source, edit: offers.find((o) => o.group!.en === 'Ready blocks')!.apply(source, from, at) };
  };

  it('closes it', () => {
    for (const end of ['  @led|', '  @led|\n', '  Serial.println(1);\n  @led|\n', '  if (true) {\n    @led|']) {
      const { source, edit } = pick(`void setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n${end}`);
      expect(edit.changes.length, end).toBeGreaterThan(0);
      good(apply(source, edit), place);
    }
  });

  it('stays out and tells why when that cannot help', () => {
    const { edit } = pick('void setup() {\n  @led|\n\nvoid loop() {\n}\n');
    expect(edit.changes).toEqual([]);
    expect(edit.say!.en).toMatch(/line 4/);
    expect(edit.say!.tr).toMatch(/4\. satır/);
  });
});

describe('places that are not tidy', () => {
  const lamp = desk(UNO, { l: 'generic/led-5mm', key: 'generic/push-button-6mm', arm: 'towerpro/sg90' }, [['board.D8', 'l.A'], ['l.K', 'board.GND1'], ['board.D2', 'key.1'], ['key.3', 'board.GND2'], ['board.D9', 'arm.Signal']]);
  const BLINK = 'digitalWrite(LED_PIN, HIGH); …';

  it('one line for the whole function', () => {
    const out = list('void setup() { @LED| }\nvoid loop() {\n}\n', lamp).choose(BLINK);
    expect(out).toBe('const int LED_PIN = 8;\n\nvoid setup() {\n  pinMode(LED_PIN, OUTPUT);\n  digitalWrite(LED_PIN, HIGH);\n  delay(500);\n  digitalWrite(LED_PIN, LOW);\n  delay(500);|\n}\nvoid loop() {\n}\n');
    good(out, lamp);
  });

  it('several commands behind an if without brackets', () => {
    const out = list('void setup() {\n  if (millis() > 3)\n    @LED|\n  else delay(3);\n}\nvoid loop() {\n}\n', lamp).choose(BLINK);
    expect(out).toContain('void setup() {\n  pinMode(LED_PIN, OUTPUT);\n  if (millis() > 3) {\n    digitalWrite(LED_PIN, HIGH);\n    delay(500);\n    digitalWrite(LED_PIN, LOW);\n    delay(500);\n  }');
    good(out, lamp);
    // A single one needs none.
    const single = list('void setup() {\n}\nvoid loop() {\n  if (millis() > 3)\n    @LED|\n}\n', lamp).choose('digitalWrite(LED_PIN, HIGH);');
    expect(single).toContain('  if (millis() > 3)\n    digitalWrite(LED_PIN, HIGH);|\n}');
    const pico = desk(PICO, { l: 'generic/led-5mm' }, [['board.GP15', 'l.A'], ['l.K', 'board.GND1']], 'python');
    const python = list('x = 1\nif x: @LED|\n', pico).choose('led.on() …');
    expect(python).toContain('if x:\n    led.on()\n    time.sleep(0.5)\n');
    good(python, pico);
  });

  it('a function that is not closed yet', () => {
    const out = list('void setup() {\n}\n\nvoid loop() {\n  @servo|\n', lamp).choose('arm.write(90);');
    expect(out).toBe('#include <Servo.h>\n\nconst int SERVO_PIN = 9;\nServo arm;\n\nvoid setup() {\n  arm.attach(SERVO_PIN);\n}\n\nvoid loop() {\n  arm.write(90);|\n');
    good(`${out}}\n`, lamp);
  });

  it('a case, a comment and a call over several lines', () => {
    expect(list('void setup() {\n}\nvoid loop() {\n  switch (1) {\n    case 1: @LED|\n  }\n}\n', lamp).words).toContain('digitalWrite(LED_PIN, HIGH);');
    expect(list('void setup() {\n}\nvoid loop() {\n  // @LED|\n}\n', lamp).offers).toEqual([]);
    const out = list('void setup() {\n  Serial.begin(9600);\n}\nvoid loop() {\n  Serial.println(\n    @button|);\n}\n', lamp).choose('digitalRead(BUTTON_PIN) == LOW');
    good(out, lamp);
  });

  it('an empty program', () => {
    const out = list('@servo|', lamp).choose('arm.write(90);');
    expect(out).toContain('arm.write(90);|');
    good(out, lamp);
  });

  it('constants that nobody uses yet are taken, whatever they are called', () => {
    const out = list('int led = 8;\nint servo = 9;\n\nvoid setup() {\n}\n\nvoid loop() {\n  @LED|\n}\n', lamp).choose('digitalWrite(led, HIGH);');
    expect(out).toBe('int led = 8;\nint servo = 9;\n\nvoid setup() {\n  pinMode(led, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(led, HIGH);|\n}\n');
    // A number that only happens to be the same is left alone.
    expect(list('int count = 8;\nvoid setup() {\n}\nvoid loop() {\n  @LED|\n}\n', lamp).words).toContain('digitalWrite(LED_PIN, HIGH);');
  });

  it('the constant that is just being written', () => {
    for (const line of ['int led = #|;', 'const int LED = #|;', '#define LED_PIN #|', 'int ledPin = |;']) expect(list(`${line}\nvoid setup() {\n}\nvoid loop() {\n}\n`, lamp).words[0], line).toBe('8');
  });
});

describe('every offer', () => {
  // At the start of the loop, in setup and at the end of the program.
  for (const id of ['parking', 'robot-pid', 'keypad-lock', 'touch-piano', 'pico-dice', 'robot-writer']) {
    it(`leaves ${id} a program that runs and fits`, () => {
      const { place, code } = lesson(id);
      const python = place.language === 'python';
      const source = code!.tr;
      const spots = [source.length, ...[/^while True:\n/m, /void loop\(\) \{\n/, /void setup\(\) \{\n/].flatMap((re) => { const m = re.exec(source); return m ? [m.index + m[0].length] : []; })];
      let count = 0;
      for (const at of spots) {
        const put = (word: string) => `${source.slice(0, at)}${at === source.length ? '\n' : python ? '    ' : '  '}${word}|\n${source.slice(at)}`;
        for (const part of list(put('@'), place).words) {
          const { offers, choose } = list(put(part), place);
          expect(offers.length, part).toBeGreaterThan(0);
          for (const { label } of offers) {
            // A name alone, or brackets that are still empty, are no command yet.
            if (/^\w+$/.test(label) || label.endsWith('(…)')) continue;
            count++;
            good(choose(label), place);
          }
        }
      }
      expect(count).toBeGreaterThan(8);
    }, 60_000);
  }
});

describe('the cursor', () => {
  const { place, code } = lesson('servo');
  const source = code!.en;
  const at = (text: string, more = 0) => pinAt(source, source.indexOf(text) + more, place).map((e) => e.join('.'));
  it('shows the pin that it stands on, and what hangs there', () => {
    const nine = at('SERVO_PIN = 9', 12);
    expect(nine.some((e) => e.endsWith('.Signal'))).toBe(true);
    expect(nine.some((e) => e.endsWith('.D9'))).toBe(true);
    expect(at('SERVO_PIN);')).toEqual(nine);
    expect(at('arm.write')).toEqual(nine);
    expect(at('KNOB_PIN);').some((e) => e.endsWith('.A0'))).toBe(true);
    expect(at('delay(15)', 7)).toEqual([]);
  });
});

describe('small words behind the pins', () => {
  const words = (source: string, place: Place) => labels(source, place).map((l) => [source.slice(source.lastIndexOf('\n', l.at - 1) + 1, l.at), l.text.tr]);
  it('tell what hangs there, once', () => {
    const { place, code } = lesson('servo');
    expect(words(code!.tr, place)).toEqual([['const int KNOB_PIN = A0', 'Potansiyometre'], ['const int SERVO_PIN = 9', 'Servo motor, sinyal']]);
  });
  it('stand behind the brackets of a row', () => {
    const turn = lesson('turntable');
    expect(words(turn.code!.tr, turn.place).at(-1)![1]).toBe('Adım motoru sürücüsü, IN1 IN3 IN2 IN4');
    const place = desk(UNO, { a: 'towerpro/sg90', b: 'towerpro/sg90' }, [['board.D9', 'a.Signal'], ['board.D10', 'b.Signal']]);
    expect(words('const int PINS[] = {9, 10};\n\nvoid setup() {\n  for (int i = 0; i < 2; i++) pinMode(PINS[i], OUTPUT);\n}\n\nvoid loop() {\n}\n', place)).toEqual([['const int PINS[] = {9, 10}', 'Servo motor 1, 2']]);
  });
  it('stay away from numbers that are no pins', () => {
    const { place } = lesson('servo');
    expect(labels(sketch('delay(9);'), place)).toEqual([]);
    expect(labels('', place)).toEqual([]);
  });
});

describe('while somebody types', () => {
  it('nothing falls over, wherever the cursor stands', () => {
    for (const id of ['robot-pid', 'pico-dice']) {
      const { place, code } = lesson(id);
      const source = code!.en;
      for (let i = 0; i < source.length; i += 23) for (const text of ['', '@', '#', '#s']) {
        const now = source.slice(0, i) + text;
        const r = offersAt(now + source.slice(i), now.length, place, 'tr');
        if (r) expect(r.to).toBe(now.length);
        pinAt(source, i, place);
        // Half a program too.
        offersAt(now, now.length, place, 'tr');
      }
    }
  }, 60_000);

  it('the longest lessons are quick', () => {
    const { place, code } = lesson('robot-drone-phone');
    const best = (work: (source: string) => unknown) => {
      let least = Infinity;
      // A new letter each time, so that nothing is remembered.
      for (let i = 0; i < 25; i++) {
        const source = `${code!.tr}\n// ${i}`;
        const t = performance.now();
        work(source);
        least = Math.min(least, performance.now() - t);
      }
      return least;
    };
    // Ten are wanted; the rest is for computers that do other things at the same time.
    expect(best((s) => mismatches(s, place))).toBeLessThan(30);
    expect(best((s) => labels(s, place))).toBeLessThan(30);
  });
});
