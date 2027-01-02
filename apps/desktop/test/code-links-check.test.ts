import { Bench, buildNets } from '@coff/project';
import { boardOf, build, readPins, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { fromMismatch, noted } from '../src/code/cm-findings.ts';
import { mismatches } from '../src/code/links-check.ts';
import { deskOf } from '../src/code/links-desk.ts';
import type { Place } from '../src/code/types.ts';
import { apply, desk, lesson, ownPlaces, LESSONS, rewired } from './code-links-place.ts';

/** The program of a lesson with something changed in it. */
function broken(id: string, from: string | RegExp, to: string): { source: string; place: Place; good: string } {
  const { place, code } = lesson(id);
  const good = code!.en;
  const source = good.replace(from, to);
  expect(source).not.toBe(good);
  return { source, place, good };
}
/** The one thing that is wrong, with the letters it is about. */
function only(source: string, place: Place) {
  const all = mismatches(source, place);
  expect(all.map((m) => m.text.en)).toHaveLength(1);
  const [m] = all;
  const line = source.split('\n')[m!.line - 1]!;
  const about = source.slice(m!.from, m!.to);
  expect(line.slice(m!.col - 1, m!.col - 1 + m!.length)).toBe(about.split('\n')[0]);
  return { ...m!, about };
}
/** After the first repair nothing is left to say, and the program runs. */
function repaired(source: string, place: Place): string {
  const next = apply(source, only(source, place).fixes![0]!.edit);
  expect(mismatches(next, place)).toEqual([]);
  expect(build(next, place.item, place.language).problem).toBeUndefined();
  return next;
}

/** Lessons that show what a mistake does, with a part of what is said about it. */
const ON_PURPOSE: Record<string, string> = { 'not-every-pin-can-dim': 'Pin D3 cannot set how strong a signal is' };

describe('programs of the lessons', () => {
  it('fit their circuits, in both languages and on every board', () => {
    let count = 0;
    for (const id of LESSONS) {
      const { places, code } = lesson(id);
      for (const place of code ? places : []) for (const lang of ['tr', 'en'] as const) {
        count++;
        const all = mismatches(code![lang], place).map((m) => `${id} ${m.line}: ${m.text.en}`);
        if (ON_PURPOSE[id]) expect([all.length, all[0]]).toEqual([1, expect.stringContaining(ON_PURPOSE[id])]);
        else expect(all).toEqual([]);
      }
    }
    expect(count).toBeGreaterThan(150);
  }, 90_000);

  it('fit them on a board that brings its own', () => {
    let count = 0;
    for (const id of LESSONS) for (const place of ownPlaces(id)) {
      count++;
      expect(mismatches(place.board.code!, place).map((m) => `${id} ${m.line}: ${m.text.en}`)).toEqual([]);
    }
    expect(count).toBeGreaterThan(2);
  });

  it('make no noise while somebody is still writing them', () => {
    // Cut off after any line there may be something to say, but it must not fall over.
    for (const id of ['servo', 'parking', 'robot-pid']) {
      const { place, code } = lesson(id);
      const lines = code!.tr.split('\n');
      for (let i = 0; i < lines.length; i++) for (const m of mismatches(lines.slice(0, i).join('\n'), place)) expect(m.to).toBeGreaterThan(m.from);
    }
  });
});

describe('a wrong pin', () => {
  it('of digital sound belongs to another of its three lines', () => {
    for (const [id, from, to] of [['drums-out-of-noise', '18, 19, 5', '18, 5, 19'], ['lock-for-one-note', '4, 5, -1, 11', '5, 4, -1, 11'], ['three-tones-one-speaker', 'ws=Pin(14), sd=Pin(15)', 'ws=Pin(15), sd=Pin(14)']] as const) {
      const { source, place, good } = broken(id, from, to);
      const all = mismatches(source, place);
      expect(all, id).toHaveLength(2);
      expect(apply(source, all[0]!.fixes![0]!.edit), id).toBe(good);
    }
  });

  it('is empty while the part hangs on another one', () => {
    const { source, place, good } = broken('servo', 'SERVO_PIN = 9', 'SERVO_PIN = 10');
    const m = only(source, place);
    expect(m).toMatchObject({ line: 4, about: '10', text: { tr: 'Program 10. pini kullanıyor ama orada bir şey bağlı değil. Servo motor 9. pinde.', en: 'The program uses pin 10, but nothing is connected there. Servo motor: pin 9.' } });
    expect(m.fixes!.map((f) => f.label.tr)).toEqual(['9 yaz']);
    expect(m.shows).toContainEqual(['servo', 'Signal']);
    expect(repaired(source, place)).toBe(good);
  });

  it('is found for lights, knobs, sensors and transistors as well', () => {
    for (const [id, from, to] of [
      ['first-light', 'LED_PIN = 8', 'LED_PIN = 7'],
      ['servo', 'KNOB_PIN = A0', 'KNOB_PIN = A3'],
      ['thermometer', 'sensor(3', 'sensor(4'],
      ['alarm', 'BUZZER_PIN = 8', 'BUZZER_PIN = 9'],
      ['alarm', 'SENSOR_PIN = 2', 'SENSOR_PIN = 4'],
      ['robot-ir', /A0/, 'A1'],
      ['pico-light', 'Pin(15', 'Pin(14'],
      ['pico-thermometer', 'OneWire(Pin(15)', 'OneWire(Pin(14)'],
    ] as const) {
      const { source, place, good } = broken(id, from, to);
      expect(repaired(source, place), id).toBe(good);
    }
  });

  it('is no reason to send anybody to a part of another kind', () => {
    const place = desk('arduino/uno-r3', { b: 'generic/buzzer-active', l: 'generic/led-5mm', r: 'generic/resistor' }, [['board.D8', 'b.+'], ['b.-', 'board.GND'], ['board.D6', 'r.1'], ['r.2', 'l.A'], ['l.K', 'board.GND']]);
    const program = (top: string, pin: string) => `${top}\n\nvoid setup() {\n  pinMode(${pin}, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(${pin}, HIGH);\n}\n`;
    expect(only(program('const int LED_PIN = 4;', 'LED_PIN'), place).text.en).toContain('Red LED: pin 6.');
    expect(only(program('const int BUZZER_PIN = 4;', 'BUZZER_PIN'), place).text.en).toContain('uzzer: pin 8.');
    // The names of the list say nothing, but the first of them is the light.
    const row = 'const int ROW[] = {6, 4};\n\nvoid setup() {\n  for (int i = 0; i < 2; i++) pinMode(ROW[i], OUTPUT);\n}\n\nvoid loop() {\n  for (int i = 0; i < 2; i++) digitalWrite(ROW[i], HIGH);\n}\n';
    expect(mismatches(row, place)).toEqual([]);
  });

  it('has another part on it', () => {
    // The servo moves to pin 10 and a light takes its place.
    const place = desk('arduino/uno-r3', { servo: 'towerpro/sg90', led: 'generic/led-5mm' }, [['board.D10', 'servo.Signal'], ['board.D9', 'led.A'], ['led.K', 'board.GND1']]);
    const source = '#include <Servo.h>\nServo arm;\nvoid setup() {\n  arm.attach(9);\n}\nvoid loop() {\n  arm.write(90);\n}\n';
    const m = only(source, place);
    expect(m.text.tr).toBe('9. pinde Kırmızı LED var. Servo motor 10. pinde.');
    expect(repaired(source, place)).toContain('arm.attach(10)');
  });

  it('has changed places with another', () => {
    const { source, place, good } = broken('button', /BUTTON_PIN = 2;(\s+)const int LED_PIN = 8/, 'BUTTON_PIN = 8;$1const int LED_PIN = 2');
    const found = mismatches(source, place);
    expect(found.map((m) => m.text.tr)).toEqual(['İki pin yer değiştirmiş. Düğme: 2. pin. Kırmızı LED: 8. pin.', 'İki pin yer değiştirmiş. Düğme: 2. pin. Kırmızı LED: 8. pin.']);
    expect(apply(source, found[0]!.fixes![0]!.edit)).toBe(good);

    const echo = broken('distance', /TRIG_PIN = 6;(\s+)const int ECHO_PIN = 7/, 'TRIG_PIN = 7;$1const int ECHO_PIN = 6');
    expect(apply(echo.source, mismatches(echo.source, echo.place)[0]!.fixes![0]!.edit)).toBe(echo.good);
  });

  it('waits for a wire that is not there', () => {
    const { place, code } = lesson('servo');
    const loose = rewired(place, (all) => all.filter((w) => ![w.from, w.to].some(([uid, pin]) => uid === 'servo' && pin === 'Signal')));
    const m = only(code!.en, loose);
    expect(m.text).toEqual({ tr: 'Program 9. pinde şunu arıyor: Servo motor. Ama onun sinyal ucuna kablo takılı değil. Oradan 9. pine bir kablo çek.', en: 'The program looks for this on pin 9: Servo motor. But no wire is on its signal pin. Run one from there to pin 9.' });
    expect(m.fixes).toBeUndefined();
  });

  it('does not exist on this board', () => {
    const { source, place, good } = broken('first-light', 'LED_PIN = 8', 'LED_PIN = 47');
    const m = only(source, place);
    expect(m.text.tr).toBe('Bu kartta 47 diye bir pin yok. En yakınları: 11, 12 ve 13.');
    expect(repaired(source, place)).toBe(good);
    const named = broken('first-light', 'LED_PIN = 8', 'LED_PIN = D8');
    expect(repaired(named.source, named.place)).toBe(good);
  });

  it('is put right in every place at once', () => {
    const { place, code } = lesson('first-light');
    const bare = code!.en.replace(/const int LED_PIN.*\n/, '').replaceAll('LED_PIN', '8');
    for (const wrong of ['7', '47']) {
      const source = bare.replace(/\b8\b(?=[,)])/g, wrong);
      const [m] = mismatches(source, place);
      expect(m!.fixes![0]!.label.en).toMatch(/^Write 8 in \d places$/);
      const next = apply(source, m!.fixes![0]!.edit);
      expect(next).toBe(bare);
      expect(mismatches(next, place)).toEqual([]);
    }
  });

  it('is found where only pinMode has the right one', () => {
    const place = desk('arduino/uno-r3', { l: 'generic/led-5mm' }, [['board.D13', 'l.A'], ['l.K', 'board.GND1']]);
    const program = (a: number, b: number) => `void setup() {\n  pinMode(${a}, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(${b}, HIGH);\n}\n`;
    expect(only(program(13, 12), place)).toMatchObject({ line: 6, about: '12' });
    expect(repaired(program(13, 12), place)).toBe(program(13, 13));
    const [m] = mismatches(program(12, 13), place);
    expect(m).toMatchObject({ line: 2, fixes: [{ label: { en: 'Write 13' } }] });
    expect(apply(program(12, 13), m!.fixes![0]!.edit)).toBe(program(13, 13));
  });

  it('has the name of the board beside the number', () => {
    const place = desk('nodemcu/devkit-v1', { l: 'generic/led-5mm' }, [['board.D5', 'l.A'], ['l.K', 'board.GND1']]);
    const m = only('void setup() {\n  pinMode(D5, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(5, HIGH);\n}\n', place);
    expect(m.text.tr).toBe('Program D1 pinini kullanıyor ama orada bir şey bağlı değil. Kırmızı LED D5 pininde. Programdaki 5, bu kartta D1 pinidir.');
    expect(m.fixes![0]!.label.tr).toBe('D5 yaz');
  });

  it('of a display is known by its own wire', () => {
    const place = desk('arduino/uno-r3', { l: 'generic/lcd1602-parallel' }, [['board.D12', 'l.RS'], ['board.D11', 'l.E'], ['board.D5', 'l.D4'], ['board.D4', 'l.D5'], ['board.D3', 'l.D6'], ['board.D2', 'l.D7']]);
    const program = (pins: string) => `#include <LiquidCrystal.h>\nLiquidCrystal lcd(${pins});\nvoid setup() {\n  lcd.begin(16, 2);\n}\nvoid loop() {\n}\n`;
    expect(mismatches(program('12, 11, 5, 4, 3, 2'), place)).toEqual([]);
    let source = program('12, 11, 2, 3, 4, 5');
    for (let i = 0; i < 2; i++) source = apply(source, mismatches(source, place)[0]!.fixes![0]!.edit);
    expect(source).toBe(program('12, 11, 5, 4, 3, 2'));
  });

  it('is not analogRead(0), which measures A0', () => {
    const read = (n: string) => `void setup() {\n}\nvoid loop() {\n  int value = analogRead(${n});\n}\n`;
    for (const [board, pin] of [['arduino/uno-r3', 'A0'], ['arduino/mega-2560-rev3', 'A0'], ['nodemcu/devkit-v1', 'A0']] as const) {
      const place = desk(board, { knob: 'generic/potentiometer' }, [[`board.${pin}`, 'knob.2']]);
      expect(mismatches(read('0'), place), board).toEqual([]);
    }
    const uno = desk('arduino/uno-r3', { knob: 'generic/potentiometer' }, [['board.A0', 'knob.2']]);
    expect(only(read('1'), uno).text.en).toBe('The program uses pin A1, but nothing is connected there. Potentiometer: pin A0. The 1 in the program is pin A1 of this board.');
    const pico = desk('raspberry-pi/pico', { knob: 'generic/potentiometer' }, [['board.GP26', 'knob.2']], 'python');
    for (const adc of ['ADC(0)', 'ADC(26)', 'ADC(Pin(26))', 'ADC(4)']) expect(mismatches(`from machine import ADC, Pin\nknob = ${adc}\nprint(knob.read_u16())\n`, pico), adc).toEqual([]);
    expect(only('from machine import ADC\nknob = ADC(1)\nprint(knob.read_u16())\n', pico).text.en).toContain('Potentiometer: pin 26.');
  });

  it('is found behind a wrong mode as well, one after the other', () => {
    const pico = desk('raspberry-pi/pico', { l: 'generic/led-5mm' }, [['board.GP15', 'l.A'], ['l.K', 'board.GND1']], 'python');
    const uno = desk('arduino/uno-r3', { l: 'generic/led-5mm' }, [['board.D8', 'l.A'], ['l.K', 'board.GND1']]);
    for (const [start, end, place] of [
      ['from machine import Pin\nled = Pin(16, Pin.IN)\nled.on()\n', 'from machine import Pin\nled = Pin(15, Pin.OUT)\nled.on()\n', pico],
      ['const int LED = 7;\nvoid setup() {\n  pinMode(LED, INPUT);\n}\nvoid loop() {\n  digitalWrite(LED, HIGH);\n}\n', 'const int LED = 8;\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(LED, HIGH);\n}\n', uno],
    ] as const) {
      const once = apply(start, only(start, place).fixes![0]!.edit);
      expect(repaired(once, place)).toBe(end);
    }
  });

  it('of one motor switch among several is told by the others', () => {
    const { code, place } = lesson('robot-drone');
    const spoil = (pin: number) => mismatches(code!.en.replace('FRONT_LEFT = 0', `FRONT_LEFT = ${pin}`), place).map((m) => m.text.en);
    expect(spoil(7).join()).toMatch(/uses pin 7, but nothing is connected there\. .*pin A0/);
    expect(spoil(1).join()).toMatch(/written for two things/);
  });

  it('of a display is known by what the library calls it', () => {
    const place = desk('doit/esp32-devkit-v1', { tft: 'generic/gc9a01-round-128' }, [['board.D5', 'tft.CS'], ['board.D2', 'tft.DC'], ['board.D4', 'tft.RST']]);
    const program = (pins: string) => `#include <SPI.h>\n#include <Adafruit_GC9A01A.h>\nAdafruit_GC9A01A screen(${pins});  // CS, DC, RST\nvoid setup() {\n  screen.begin();\n}\nvoid loop() {\n}\n`;
    expect(mismatches(program('5, 2, 4'), place)).toEqual([]);
    expect(repaired(program('5, 15, 4'), place)).toBe(program('5, 2, 4'));
    expect(apply(program('2, 5, 4'), mismatches(program('2, 5, 4'), place)[0]!.fixes![0]!.edit)).toBe(program('5, 2, 4'));
  });

  it('is known behind the libraries that people use', () => {
    const sonar = desk('arduino/uno-r3', { eye: 'generic/hc-sr04' }, [['board.D6', 'eye.Trig'], ['board.D7', 'eye.Echo']]);
    const ping = (a: number, b: number) => `#include <NewPing.h>\nNewPing sonar(${a}, ${b}, 200);\nvoid setup() {\n}\nvoid loop() {\n  int cm = sonar.ping_cm();\n}\n`;
    expect(mismatches(ping(6, 7), sonar)).toEqual([]);
    expect(apply(ping(7, 6), mismatches(ping(7, 6), sonar)[0]!.fixes![0]!.edit)).toBe(ping(6, 7));
    const pico = desk('raspberry-pi/pico', { l: 'generic/led-5mm' }, [['board.GP15', 'l.A'], ['l.K', 'board.GND1']], 'python');
    expect(only('from picozero import LED\nlamp = LED(14)\nlamp.on()\n', pico).fixes![0]!.label.en).toBe('Write 15');
    expect(mismatches('from machine import Pin\nlamp = Pin("GP15", Pin.OUT)\nlamp.on()\n', pico)).toEqual([]);
  });
});

describe('pins that a library makes outputs', () => {
  it('need no pinMode', () => {
    const place = desk('arduino/uno-r3', { b: 'arduino/uno-r3' }, [['board.D10', 'b.D10'], ['board.GND1', 'b.GND1']]);
    const program = (begin: string) => `#include <SPI.h>\nvoid setup() {\n  ${begin}\n}\nvoid loop() {\n  digitalWrite(SS, LOW);\n  SPI.transfer(1);\n  digitalWrite(SS, HIGH);\n}\n`;
    expect(mismatches(program('SPI.begin();'), place)).toEqual([]);
    expect(only(program('delay(10);'), place).text.en).toMatch(/never makes it an output/);
  });
});

describe('one pin for two things', () => {
  it('is found when something is left out', () => {
    const arms = desk('arduino/uno-r3', { a: 'towerpro/sg90', b: 'towerpro/sg90' }, [['board.D9', 'a.Signal'], ['board.D10', 'b.Signal']]);
    const program = (a: number, b: number) => `#include <Servo.h>\nServo one, two;\nvoid setup() {\n  one.attach(${a});\n  two.attach(${b});\n}\nvoid loop() {\n}\n`;
    const m = only(program(9, 9), arms);
    expect(m.text).toMatchObject({ tr: expect.stringMatching(/^9\. pin iki şey için yazılmış\. Açıkta kalan bir uç var: .*10\. pin\.$/), en: expect.stringMatching(/^Pin 9 is written for two things\. This one is left out: .*pin 10\.$/) });
    expect(m.fixes!.map((f) => f.label.en)).toEqual(['Write 10 for the first one', 'Write 10 for the second one']);
    expect(m.fixes!.map((f) => apply(program(9, 9), f.edit))).toEqual([program(10, 9), program(9, 10)]);
    expect(mismatches(program(9, 10), arms)).toEqual([]);

    // The order of the part tells which of the two is wrong, and so do the names.
    for (const [id, from, to] of [
      ['keypad-lock', '{10, 9, 8, 7}', '{10, 9, 9, 7}'],
      ['traffic-light', 'YELLOW_PIN = 7', 'YELLOW_PIN = 6'],
      ['distance', 'TRIG_PIN = 6', 'TRIG_PIN = 7'],
      ['robot-drive', 'digitalWrite(9,', 'digitalWrite(10,'],
      ['robot-drive', 'digitalWrite(8,', 'digitalWrite(9,'],
    ] as const) {
      const { source, place, good } = broken(id, from, to);
      expect(only(source, place).fixes!.map((f) => apply(source, f.edit)), id).toContain(good);
    }
  });

  it('is fine when nothing is left out', () => {
    const place = desk('arduino/uno-r3', { l: 'generic/led-5mm' }, [['board.D8', 'l.A'], ['l.K', 'board.GND1']]);
    expect(mismatches('const int LED = 8;\nconst int ALARM = 8;\nvoid setup() {\n  pinMode(LED, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(LED, HIGH);\n  digitalWrite(ALARM, LOW);\n}\n', place)).toEqual([]);
  });
});

describe('any number that is off by one', () => {
  it('is found in the lessons, and one tap puts it right', () => {
    let [all, found, healed] = [0, 0, 0];
    for (const id of LESSONS) {
      const { place, code, more } = lesson(id);
      if (!code) continue;
      const good = code.en;
      const written = new Map(readPins(good, place.item, place.language === 'python' ? 'python' : undefined)!.asks.flatMap((a) => a.pins).filter((p) => !p.loop).map((p) => [p.at, p]));
      const nets = buildNets(place.project, place.items);
      const pins = boardOf(place.item, place.language)!.ids;
      for (const [at, { length, pin }] of written) {
        // Only the wires on the desk tell what a pin is for.
        if (!deskOf(place)!.spots.get(pin)?.hangs.length) continue;
        const word = good.slice(at, at + length);
        // Noise for random numbers comes from any open pin, so no number is wrong there.
        if (!/^A?\d+$/.test(word) || /randomSeed\s*\(\s*analogRead\s*\($/.test(good.slice(0, at))) continue;
        // Nor where the pin speaks with another board: what that one does with its pins stands in a program of its own.
        const other = pins.get(pin)?.some((id) => nets.of(place.board.uid, id)?.contacts.some((c) => c.item.kind === 'board' && c.placed !== place.board && c.pin.kind === 'io'));
        if (other) continue;
        all++;
        const source = good.slice(0, at) + word.replace(/\d+/, (n) => String(Number(n) + 1)) + good.slice(at + length);
        const fixes = mismatches(source, place).flatMap((m) => m.fixes ?? []).map((f) => apply(source, f.edit));
        if (mismatches(source, place).length) found++;
        if (fixes.includes(good)) healed++;
        for (const next of fixes) expect(build(next, place.item, place.language, more).problem, id).toBeUndefined();
      }
    }
    expect(all).toBeGreaterThan(400);
    expect(found / all).toBeGreaterThan(0.9);
    expect(healed / all).toBeGreaterThan(0.85);
  }, 180_000);
});

describe('a pin that cannot do it', () => {
  it('has no PWM', () => {
    const { place, code } = lesson('dimmer');
    const moved = rewired(place, (all) => all.map((w) => (w.from[1] === 'D9' ? { ...w, from: [w.from[0], 'D8'] } : w.to[1] === 'D9' ? { ...w, to: [w.to[0], 'D8'] } : w)));
    const source = code!.en.replace('LED_PIN = 9', 'LED_PIN = 8');
    const m = only(source, moved);
    expect(m.text.tr).toBe('8. pin gücü ayarlayamaz (PWM yok), yalnız açar ve kapatır. Bunu yapan pinler: 3, 5, 6, 9, 10 ya da 11. Kabloyu da oraya tak.');
    // The number alone is half of it: then the wire is what is left to do.
    const next = only(apply(source, m.fixes![0]!.edit), moved);
    expect(next.text.tr).toMatch(/^Program (\d+)\. pini kullanıyor ama orada bir şey bağlı değil\. Kırmızı LED 8\. pinde\. 8\. pin gücü ayarlayamaz .* kabloyu \1\. pine tak\.$/);
    expect(next.fixes).toBeUndefined();
  });

  it('cannot measure, or only listens', () => {
    const knob = desk('doit/esp32-devkit-v1', { knob: 'generic/potentiometer', led: 'generic/led-5mm' }, [['board.D18', 'knob.2'], ['board.D34', 'led.A'], ['led.K', 'board.GND1']]);
    const found = mismatches('void setup() {\n  pinMode(34, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(34, HIGH);\n  int value = analogRead(18);\n}\n', knob);
    expect(found.map((m) => m.text.tr.split('.').slice(0, 2).join('.'))).toEqual(['34. pin yalnız dinler, sinyal veremez', '34. pin yalnız dinler, sinyal veremez', '18. pin gerilim ölçemez']);
  });

  it('gives a voltage in between where the chip has a DAC', () => {
    const place = desk('doit/esp32-devkit-v1', { led: 'generic/led-5mm', other: 'generic/led-5mm' }, [['board.D25', 'led.A'], ['board.D27', 'other.A']]);
    const source = (pin: number) => `void setup() {\n  dacWrite(${pin}, 100);\n}\nvoid loop() {}\n`;
    expect(mismatches(source(25), place)).toEqual([]);
    expect(only(source(27), place).text.tr).toMatch(/^27\. pin ayarlı gerilim veremez\./);
  });

  it('cannot measure while WiFi is on', () => {
    const place = desk('doit/esp32-devkit-v1', { knob: 'generic/potentiometer' }, [['board.D4', 'knob.2']]);
    const source = '#include <WiFi.h>\nvoid setup() {\n  WiFi.softAP("lamp");\n}\nvoid loop() {\n  int value = analogRead(4);\n}\n';
    expect(only(source, place).text.tr).toBe('WiFi açıkken 4. pin gerilim ölçemez. Ölçebilenler: 32, 33, 34, 35 ya da 36. Kabloyu da oraya tak.');
    expect(mismatches(source.replace(/.*WiFi.*\n/g, ''), place)).toEqual([]);
  });

  it('belongs to the memory of the board', () => {
    const place = desk('espressif/esp32-devkitc-v4', { led: 'generic/led-5mm' }, [['board.GPIO9', 'led.A']]);
    const m = only('const int LED_PIN = 9;\nvoid setup() {\n  pinMode(LED_PIN, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(LED_PIN, HIGH);\n}\n', place);
    expect(m.about).toBe('9');
    expect(m.text.tr).toMatch(/^9\. pin kartın kendi belleğine bağlı\. Kullanırsan program çalışmaz\. Onun yerine \d+\. pine geç\.$/);
  });
});

describe('pinMode', () => {
  it('is missing', () => {
    const { source, place, good } = broken('first-light', /  pinMode.*\n/, '');
    const m = only(source, place);
    expect(m.fixes![0]!.label.en).toBe('Add pinMode(LED_PIN, OUTPUT);');
    expect(repaired(source, place)).toBe(good.replace(/;  .*D8/, ';').replace(/(pinMode\(LED_PIN, OUTPUT\);).*/, '$1'));
  });

  it('makes an input of something that gets a signal', () => {
    const { source, place, good } = broken('first-light', 'OUTPUT', 'INPUT');
    expect(only(source, place)).toMatchObject({ about: 'INPUT', text: { tr: 'Program 8. pine sinyal veriyor, burada ise onu giriş yapıyor. INPUT yerine OUTPUT yaz.' } });
    expect(repaired(source, place)).toBe(good);
    const pico = broken('pico-light', 'Pin.OUT', 'Pin.IN');
    expect(repaired(pico.source, pico.place)).toBe(pico.good);
  });

  it('leaves a button hanging in the air', () => {
    const { source, place, good } = broken('button', 'INPUT_PULLUP', 'INPUT');
    expect(only(source, place)).toMatchObject({ about: 'INPUT', text: { tr: 'Düğmeye basılmayınca 2. pinin değeri belli değil, rastgele 0 ya da 1 okunur. INPUT_PULLUP yaz ya da pinle artı arasına 10 kΩ direnç koy.' } });
    expect(repaired(source, place)).toBe(good);
    const bare = broken('button', /  pinMode\(BUTTON_PIN.*\n/, '');
    expect(repaired(bare.source, bare.place)).toContain('{\n  pinMode(BUTTON_PIN, INPUT_PULLUP);\n');
    const pico = broken('pico-duel', 'one = Pin(14, Pin.IN, Pin.PULL_UP)', 'one = Pin(14, Pin.IN)');
    expect(repaired(pico.source, pico.place)).toBe(pico.good);
    // With a resistor on the desk INPUT is right.
    const held = desk('arduino/uno-r3', { key: 'generic/push-button-6mm', r: 'generic/resistor' }, [['board.D2', 'key.1'], ['key.3', 'board.GND1'], ['board.D2', 'r.1'], ['r.2', 'board.5V']]);
    expect(mismatches('void setup() {\n  pinMode(2, INPUT);\n}\nvoid loop() {\n  int x = digitalRead(2);\n}\n', held)).toEqual([]);
  });

  it('pulls the same way as the button', () => {
    const wires: [string, string][] = [['board.D18', 'key.1'], ['key.3', 'board.3V3']];
    const source = 'void setup() {\n  pinMode(18, INPUT_PULLUP);\n}\nvoid loop() {\n  int x = digitalRead(18);\n}\n';
    const place = desk('doit/esp32-devkit-v1', { key: 'generic/push-button-6mm' }, wires);
    expect(repaired(source, place)).toContain('INPUT_PULLDOWN');
    const uno = desk('arduino/uno-r3', { key: 'generic/push-button-6mm' }, [['board.D8', 'key.1'], ['key.3', 'board.5V']]);
    const m = only(source.replaceAll('18', '8'), uno);
    expect(m.text.tr).toMatch(/hep 1 okunur\. INPUT yazıp pinle GND arasına/);
    expect(m.fixes).toBeUndefined();
  });
});

describe('a pin that is read', () => {
  const uno = (to: string) => desk('arduino/uno-r3', { key: 'generic/push-button-6mm', l: 'generic/led-5mm' }, [['board.D2', 'key.1'], ['key.3', `board.${to}`], ['board.D13', 'l.A'], ['l.K', 'board.GND2']]);
  const program = (...setup: string[]) => `void setup() {\n${setup.map((l) => `  ${l}\n`).join('')}}\nvoid loop() {\n  int x = digitalRead(2);\n}\n`;

  it('is no output', () => {
    const m = only(program('pinMode(2, OUTPUT);'), uno('GND1'));
    expect(m).toMatchObject({ about: 'OUTPUT', text: { tr: 'Düğme 2. pinde ve program onu okuyor. Burada ise pin çıkış olmuş. Onun yerine INPUT_PULLUP yaz.' } });
    expect(repaired(program('pinMode(2, OUTPUT);'), uno('GND1'))).toBe(program('pinMode(2, INPUT_PULLUP);'));
  });

  it('may have its resistor switched on the old way', () => {
    expect(mismatches(program('pinMode(2, INPUT);', 'digitalWrite(2, HIGH);'), uno('GND1'))).toEqual([]);
  });

  it('is not pulled to where the button goes', () => {
    const place = desk('doit/esp32-devkit-v1', { key: 'generic/push-button-6mm' }, [['board.D14', 'key.1'], ['key.3', 'board.GND1'], ['board.D35', 'other.1'], ['other.3', 'board.GND2']]);
    const source = program('pinMode(14, INPUT_PULLDOWN);').replace('Read(2)', 'Read(14)');
    expect(only(source, place).text.en).toContain('So it always reads 0. Write INPUT_PULLUP');
    expect(repaired(source, place)).toContain('INPUT_PULLUP');
  });

  it('has no resistor inside on every board', () => {
    const place = desk('doit/esp32-devkit-v1', { key: 'generic/push-button-6mm' }, [['board.D35', 'key.1'], ['key.3', 'board.GND1']]);
    const m = only(program('pinMode(35, INPUT_PULLUP);').replace('Read(2)', 'Read(35)'), place);
    expect(m.text.en).toContain('This pin has no resistor inside');
    expect(m.fixes).toBeUndefined();
  });

  it('is asked for the same things in MicroPython', () => {
    const place = desk('raspberry-pi/pico', { key: 'generic/push-button-6mm', l: 'generic/led-5mm' }, [['board.GP14', 'key.1'], ['key.3', 'board.GND1'], ['board.GP15', 'l.A'], ['l.K', 'board.GND2']], 'python');
    const py = (mode: string, more = '') => `from machine import Pin\nkey = Pin(14${mode && `, ${mode}`})\n${more}print(key.value())\n`;
    expect(repaired(py('Pin.OUT'), place)).toBe(py('Pin.IN, Pin.PULL_UP'));
    expect(repaired(py('mode=Pin.OUT'), place)).toBe(py('mode=Pin.IN, pull=Pin.PULL_UP'));
    expect(repaired(py('Pin.IN, Pin.PULL_DOWN'), place)).toBe(py('Pin.IN, Pin.PULL_UP'));
    expect(repaired(py('mode=Pin.IN'), place)).toBe(py('mode=Pin.IN, pull=Pin.PULL_UP'));
    expect(mismatches(py('', 'key.init(Pin.IN, Pin.PULL_UP)\n'), place)).toEqual([]);
  });
});

describe('two values the wrong way round', () => {
  it('are turned', () => {
    const { source, place, good } = broken('first-light', 'digitalWrite(LED_PIN, HIGH)', 'digitalWrite(HIGH, LED_PIN)');
    expect(only(source, place)).toMatchObject({ about: 'HIGH, LED_PIN', text: { en: 'The values are the wrong way round, the pin comes first: digitalWrite(LED_PIN, HIGH).' } });
    expect(repaired(source, place)).toBe(good);
  });
});

describe('the I2C bus', () => {
  it('has the part at another address', () => {
    for (const [id, from, to] of [
      ['parking', '0x27', '0x3F'],
      ['weather', 'begin(0x76)', 'begin(0x77)'],
      ['robot-hills', 'MPU = 0x68', 'MPU = 0x69'],
    ] as const) {
      const { source, place, good } = broken(id, from, to);
      expect(repaired(source, place), id).toBe(good);
    }
    const { source, place, good } = broken('weather', 'begin(0x76)', 'begin()');
    expect(only(source, place).text.tr).toBe('Program I2C hattında 0x77 adresini arıyor. BME280 modülü 0x76 adresinde.');
    expect(repaired(source, place)).toBe(good);
  });

  it('has its wires the other way round', () => {
    const { source, place, good } = broken('robot-hills', 'Wire.begin(26, 25)', 'Wire.begin(25, 26)');
    expect(apply(source, mismatches(source, place)[0]!.fixes![0]!.edit)).toBe(good);
    const pico = broken('pico-thermometer', 'sda=Pin(4), scl=Pin(5)', 'sda=Pin(5), scl=Pin(4)');
    expect(apply(pico.source, mismatches(pico.source, pico.place)[0]!.fixes![0]!.edit)).toBe(pico.good);
    // On an Uno only the wires can change.
    const { place: uno, code } = lesson('thermometer');
    const turn = (pin: string) => (pin === 'A4' || pin === 'SDA' ? 'A5' : pin === 'A5' || pin === 'SCL' ? 'A4' : pin);
    const crossed = rewired(uno, (all) => all.map((w) => ({ ...w, from: w.from[0] === 'uno' ? [w.from[0], turn(w.from[1])] : w.from, to: w.to[0] === 'uno' ? [w.to[0], turn(w.to[1])] : w.to })));
    const m = only(code!.en, crossed);
    expect(m.text.tr).toBe('SDA ve SCL kabloları yer değiştirmiş: OLED ekran. Kabloları değiştir: SDA A4 pinine, SCL A5 pinine.');
    expect(m.fixes).toBeUndefined();
  });

  it('is on other pins than the program says', () => {
    const { source, place, good } = broken('robot-hills', 'Wire.begin(26, 25)', 'Wire.begin()');
    expect(only(source, place).text.tr).toBe('İvme ve dönüş sensörü şu pinlere bağlı: SDA 26, SCL 25. Program ise SDA için 21, SCL için 22 pinini kullanıyor.');
    expect(repaired(source, place)).toBe(good);
  });
});

describe('the light of a Pico W', () => {
  it('has a name in place of a number', () => {
    const W = 'raspberry-pi/pico-w';
    const python = desk(W, {}, [], 'python');
    expect(only('from machine import Pin\nled = Pin(25, Pin.OUT)\nled.on()\n', python).text.tr).toBe('Bu kartın ışığı 25. pinde değil, WiFi çipinde. Programda pin numarası yerine adı yazılır.');
    expect(repaired('from machine import Pin\nled = Pin(25, Pin.OUT)\nled.on()\n', python)).toContain('Pin("LED", Pin.OUT)');
    expect(repaired('const int LIGHT = 25;\nvoid setup() { pinMode(LIGHT, OUTPUT); }\nvoid loop() { digitalWrite(LIGHT, HIGH); }\n', desk(W, {}, []))).toContain('LIGHT = LED_BUILTIN;');
    expect(mismatches('from machine import Pin\nled = Pin(25, Pin.OUT)\nled.on()\n', desk('raspberry-pi/pico', {}, [], 'python'))).toEqual([]);
  });
});

describe('a program that runs', () => {
  /** The keys of what it notes, and what of that is shown beside the comparison with the circuit. */
  const running = (source: string, place: Place) => {
    const { program } = build(source, place.item, place.language);
    const rig = new Rig(new Bench(place.project, place.items), new Map([['board', program!]]));
    rig.run(0.2);
    const { notes } = rig.controllers[0]!;
    const found = mismatches(source, place).map(fromMismatch);
    return { keys: [...notes.keys()], found: found.length, more: noted(source, notes, found, place.item, 'board') };
  };
  const wires: [string, string][] = [['board.GPIO4', 'r.1'], ['r.2', 'l.A'], ['l.K', 'board.GND1']];
  const parts = { l: 'generic/led-5mm', r: 'generic/resistor' };

  it('does not say again what the circuit has said', () => {
    const lamp = desk('espressif/esp32-devkitc-v4', parts, wires);
    expect(running('void setup() {}\nvoid loop() { digitalWrite(4, HIGH); delay(10); }', lamp)).toEqual({ keys: ['mode 4'], found: 1, more: [] });
    const python = desk('espressif/esp32-devkitc-v4', parts, wires, 'python');
    expect(running('from machine import Pin\nled = Pin(4)\nled.value(1)\n', python)).toEqual({ keys: ['mode 4'], found: 1, more: [] });
  });

  it('says what the circuit cannot know', () => {
    const lamp = desk('espressif/esp32-devkitc-v4', parts, wires);
    const { keys, found, more } = running('int n = 4;\nvoid setup() { pinMode(4, OUTPUT); }\nvoid loop() { digitalWrite(n + 1, HIGH); delay(10); }', lamp);
    expect([keys, found, more.length]).toEqual([['mode 5'], 0, 1]);
  });
});
