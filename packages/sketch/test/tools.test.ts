import { SENSES } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { crcA } from '../src/devices/tools-card.ts';
import type { Ds3231 } from '../src/devices/tools-clock.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
/** A program that only has a `setup`. */
const once = (head: string, body: string): string => `${head}\nvoid setup() {\nSerial.begin(9600);\n${body}\n}\nvoid loop() {}`;
/** The same on a board with nothing around it. */
const alone = (head: string, body: string): Trial => new Trial({ u: UNO }, [], once(head, body));

describe('RTClib', () => {
  const wires = ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'];

  it('wakes a program with its alarm', () => {
    const t = new Trial({ u: UNO, c: 'generic/ds3231-zs-042' }, [...wires, 'u:D2 c:SQW'], `
#include <RTClib.h>
RTC_DS3231 rtc;
volatile bool rang = false;
void onAlarm() { rang = true; }
void setup() {
  Serial.begin(9600);
  rtc.begin(); rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
  rtc.writeSqwPinMode(DS3231_OFF); rtc.clearAlarm(1); rtc.disableAlarm(2);
  pinMode(2, INPUT_PULLUP); attachInterrupt(digitalPinToInterrupt(2), onAlarm, FALLING);
  rtc.setAlarm1(rtc.now() + TimeSpan(3), DS3231_A1_Second);
}
void loop() { if (rang) { rang = false; Serial.println(millis() / 1000); rtc.clearAlarm(1); } }`);
    expect(t.run(2).text).toBe('');
    expect(t.run(3).text).toMatch(/^[23]$/);
    expect(t.notes).toEqual([]);
  });

  const clock = (body: string, head = '#include <RTClib.h>\nRTC_DS3231 rtc;') => new Trial({ u: UNO, c: 'generic/ds3231-zs-042' }, wires, once(head, body));

  it('finds a new clock that has stood still, and sets it', () => {
    const t = clock(`
      if (!rtc.begin()) { Serial.println("Couldn't find RTC"); while (1) delay(10); }
      if (rtc.lostPower()) { Serial.println("RTC lost power"); rtc.adjust(DateTime(2026, 12, 30, 23, 59, 58)); }
      Serial.println(rtc.lostPower());
      delay(3500);
      DateTime now = rtc.now();
      char text[] = "DDD, DD MMM YYYY hh:mm:ss";
      Serial.println(now.toString(text));
      Serial.println(now.timestamp());
      Serial.println(now.unixtime());
      Serial.println(rtc.getTemperature());`).run(4);
    expect(t.text.split('\n')).toEqual(['RTC lost power', '0', 'Thu, 31 Dec 2026 00:00:01', '2026-12-31T00:00:01', String(Date.UTC(2026, 11, 31, 0, 0, 1) / 1000), '22.00']);
    expect(t.notes).toEqual([]);
  });

  it('shows the time as the example of the library does', () => {
    const t = new Trial({ u: UNO, c: 'generic/ds3231-zs-042' }, wires, `
      #include "RTClib.h"
      RTC_DS3231 rtc;
      char daysOfTheWeek[7][12] = {"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};
      void setup () {
        Serial.begin(57600);
        if (! rtc.begin()) { Serial.println("Couldn't find RTC"); Serial.flush(); while (1) delay(10); }
        if (rtc.lostPower()) rtc.adjust(DateTime(F(__DATE__), F(__TIME__)));
      }
      void loop () {
        DateTime now = rtc.now();
        Serial.print(now.year(), DEC); Serial.print('/'); Serial.print(now.month(), DEC); Serial.print('/'); Serial.print(now.day(), DEC);
        Serial.print(" ("); Serial.print(daysOfTheWeek[now.dayOfTheWeek()]); Serial.print(") ");
        Serial.println(now.hour(), DEC);
        DateTime future (now + TimeSpan(7,12,30,6));
        Serial.println(future.unixtime() - now.unixtime());
        delay(3000);
      }`).run(1);
    const d = new Date();
    expect(t.text).toContain(`${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} (${d.toLocaleDateString('en', { weekday: 'long' })})`);
    expect(t.text).toContain(String(7 * 86400 + 12 * 3600 + 30 * 60 + 6));
  });

  it('keeps the time while the power is off', () => {
    const t = clock('rtc.begin(); if (rtc.lostPower()) rtc.adjust(DateTime(2026, 1, 1, 10, 0, 0)); Serial.println(rtc.now().timestamp(DateTime::TIMESTAMP_TIME));').run(1);
    const { project, items } = t.rig.bench;
    const Table = t.rig.bench.constructor as new (...a: unknown[]) => typeof t.rig.bench;
    t.rig.move(new Table({ ...project, wires: project.wires.filter((w) => w.from[1] !== '5V') }, items, new Map(), t.rig.bench));
    t.run(9);
    t.rig.move(new Table(project, items, new Map(), t.rig.bench));
    t.board.reset();
    t.run(0.5);
    expect(t.text).toMatch(/10:00:1[01]$/);
  });

  it('counts days, months and years right', () => {
    const t = alone('#include <RTClib.h>', `
      DateTime d(2028, 2, 28, 12, 0, 0);
      Serial.println((d + TimeSpan(2, 0, 0, 0)).timestamp(DateTime::TIMESTAMP_DATE));
      Serial.println((d - TimeSpan(86400L)).day());
      TimeSpan gap = DateTime(2028, 3, 1) - DateTime(2028, 2, 1, 6, 30, 0);
      Serial.print(gap.days()); Serial.print(' '); Serial.print(gap.hours()); Serial.print(' '); Serial.println(gap.minutes());
      Serial.println(d < DateTime(2028, 2, 28, 12, 0, 1));
      Serial.println(d == DateTime("2028-02-28T12:00:00"));
      Serial.println(DateTime(2027, 2, 29).isValid());
      Serial.print(d.twelveHour()); Serial.println(d.isPM() ? "PM" : "AM");
      char half[] = "hh:mm AP"; Serial.println(DateTime(2028, 1, 1, 0, 5, 0).toString(half));
      Serial.println(DateTime(2026, 12, 30).dayOfTheWeek());
      d = d + TimeSpan(0, 1, 0, 0);
      Serial.println(d.hour());`).run(1);
    expect(t.text.split('\n')).toEqual(['2028-03-01', '27', '28 17 30', '1', '1', '0', '12PM', '12:05 AM', '3', '13']);
  });

  it('gives a square wave and an alarm', () => {
    const t = clock(`
      rtc.begin(); rtc.adjust(DateTime(2026, 5, 1, 8, 0, 0));
      rtc.disable32K(); rtc.clearAlarm(1); rtc.clearAlarm(2);
      rtc.writeSqwPinMode(DS3231_OFF); rtc.disableAlarm(2);
      if (!rtc.setAlarm1(rtc.now() + TimeSpan(2), DS3231_A1_Second)) Serial.println("Error, alarm wasn't set!");
      Serial.println(rtc.alarmFired(1));
      delay(3000);
      Serial.println(rtc.alarmFired(1));
      rtc.clearAlarm(1);
      Serial.println(rtc.alarmFired(1));
      rtc.writeSqwPinMode(DS3231_SquareWave1Hz);
      Serial.println(rtc.readSqwPinMode());`).run(4);
    expect(t.text.split('\n')).toEqual(['0', '1', '0', '0']);
    expect((t.rig.wiring.device('c') as Ds3231).version).toBeGreaterThanOrEqual(0);
  });

  it('works on an ESP32 with the time of the board alone', () => {
    const t = new Trial({ u: ESP }, [], once('#include <RTClib.h>\nRTC_Millis rtc;', 'rtc.begin(DateTime(2026, 1, 1, 0, 0, 0)); delay(2500); Serial.println(rtc.now().second());')).run(4);
    expect(t.text).toMatch(/2$/);
  });

  it('reads a DS1307 with the same calls', () => {
    const t = clock('rtc.begin(&Wire); rtc.adjust(DateTime(2026, 3, 4, 5, 6, 7)); Serial.println(rtc.isrunning()); Serial.println(rtc.now().timestamp());', '#include <RTClib.h>\nRTC_DS1307 rtc;').run(1);
    expect(t.text.split('\n')).toEqual(['1', '2026-03-04T05:06:07']);
  });

  it('says what is wrong', () => {
    expect(clock('Serial.println(rtc.now().year());').run(1).notes[0]).toContain('rtc.begin();');
    const t = new Trial({ u: UNO, c: 'generic/ds3231-zs-042' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A5 c:SDA', 'u:A4 c:SCL'], once('#include <RTClib.h>\nRTC_DS3231 rtc;', 'Serial.println(rtc.begin());')).run(1);
    expect(t.text).toBe('0');
    expect(t.notes[0]).toContain('swap the wires of SDA and SCL');
  });
});

describe('Keypad', () => {
  const wires = ['k:R1 u:D9', 'k:R2 u:D8', 'k:R3 u:D7', 'k:R4 u:D6', 'k:C1 u:D5', 'k:C2 u:D4', 'k:C3 u:D3', 'k:C4 u:D2'];
  const head = `
    #include <Keypad.h>
    const byte ROWS = 4;
    const byte COLS = 4;
    char hexaKeys[ROWS][COLS] = { {'1','2','3','A'}, {'4','5','6','B'}, {'7','8','9','C'}, {'*','0','#','D'} };
    byte rowPins[ROWS] = {9, 8, 7, 6};
    byte colPins[COLS] = {5, 4, 3, 2};
    Keypad customKeypad = Keypad(makeKeymap(hexaKeys), rowPins, colPins, ROWS, COLS);`;
  const keypad = (source: string) => new Trial({ u: UNO, k: 'generic/keypad-4x4' }, wires, head + source);
  const press = (t: Trial, key: string, seconds = 0.1): void => {
    t.hold('k', { closed: ['123A456B789C*0#D'.indexOf(key)] }).run(seconds);
    t.hold('k', { closed: [] }).run(0.1);
  };

  it('gives each key once, however long it is held', () => {
    const t = keypad(`
      void setup() { Serial.begin(9600); }
      void loop() {
        char customKey = customKeypad.getKey();
        if (customKey) Serial.print(customKey);
      }`).run(0.1);
    for (const key of '1A5*0#D9') press(t, key, key === '5' ? 1 : 0.1);
    expect(t.text).toBe('1A5*0#D9');
    expect(t.notes).toEqual([]);
  });

  it('tells what happens to a key and waits for one', () => {
    const t = keypad(`
      void keypadEvent(KeypadEvent key) {
        switch (customKeypad.getState()) {
          case PRESSED: Serial.print("p"); break;
          case HOLD: Serial.print("h"); break;
          case RELEASED: Serial.print("r"); break;
          case IDLE: break;
        }
        Serial.print(key);
      }
      void setup() {
        Serial.begin(9600);
        Serial.print(customKeypad.waitForKey());
        customKeypad.addEventListener(keypadEvent);
        customKeypad.setHoldTime(300);
      }
      void loop() { customKeypad.getKey(); }`).run(0.5);
    expect(t.text).toBe('');
    press(t, '7');
    press(t, 'B', 0.6);
    // The key that was let go rests at once: the function hears that too.
    expect(t.text).toBe('7r77pBhBrBB');
  });

  it('sees two keys at once', () => {
    const t = keypad(`
      void setup() { Serial.begin(9600); }
      void loop() {
        if (customKeypad.getKeys()) {
          for (int i = 0; i < LIST_MAX; i++) {
            if (customKeypad.key[i].stateChanged && customKeypad.key[i].kstate == PRESSED) Serial.print(customKeypad.key[i].kchar);
          }
        }
      }`).run(0.1);
    t.hold('k', { closed: [0] }).run(0.1);
    t.hold('k', { closed: [0, 6] }).run(0.1);
    expect(t.text).toBe('16');
  });
});

describe('stepper motors', () => {
  const parts = { u: UNO, d: 'generic/uln2003-stepper-driver', m: 'generic/stepper-28byj-48', b: 'generic/battery-aa-4' };
  const wires = ['d:IN1 u:D8', 'd:IN2 u:D9', 'd:IN3 u:D10', 'd:IN4 u:D11', 'b:+ d:VIN', 'b:- d:GND', 'b:- u:GND1', 'm:A d:A', 'm:B d:B', 'm:C d:C', 'm:D d:D', 'm:+ d:+'];
  const motor = (source: string) => new Trial(parts, wires, source);
  const angle = (t: Trial) => t.rig.bench.turn('m')!.shows;

  it('turns a quarter in the time that the speed says', () => {
    const t = motor(`
      #include <Stepper.h>
      const int stepsPerRevolution = 2048;
      Stepper myStepper(stepsPerRevolution, 8, 10, 9, 11);
      void setup() {
        Serial.begin(9600);
        myStepper.setSpeed(10);
        unsigned long start = millis();
        myStepper.step(512);
        Serial.println(millis() - start);
      }
      void loop() {}`).run(0.7);
    const from = angle(t);
    t.run(1.1);
    // 10 turns a minute: 1.5 s for a quarter.
    expect(Number(t.text)).toBeGreaterThan(1480);
    expect(Number(t.text)).toBeLessThan(1510);
    expect(Math.abs(angle(t))).toBeCloseTo(90, 0);
    expect(Math.abs(from)).toBeGreaterThan(30);
    expect(Math.abs(from)).toBeLessThan(55);
  });

  it('goes back with a number below zero, and says when the speed is missing', () => {
    const t = motor(`
      #include <Stepper.h>
      Stepper myStepper(2048, 8, 10, 9, 11);
      void setup() { myStepper.setSpeed(12); myStepper.step(200); myStepper.step(-200); }
      void loop() {}`).run(2);
    expect(Math.abs(angle(t))).toBeLessThan(1);
    expect(alone('#include <Stepper.h>\nStepper s(200, 8, 9, 10, 11);', 's.step(10);').run(0.2).notes[0]).toContain('setSpeed(…); is missing');
  });

  it('speeds up and slows down with AccelStepper', () => {
    const t = motor(`
      #include <AccelStepper.h>
      #define MotorInterfaceType 8
      AccelStepper stepper = AccelStepper(MotorInterfaceType, 8, 10, 9, 11);
      void setup() {
        Serial.begin(9600);
        stepper.setMaxSpeed(1000);
        stepper.setAcceleration(500);
        stepper.moveTo(1024);
      }
      void loop() {
        if (stepper.distanceToGo() == 0) { Serial.println(millis()); while (true) {} }
        stepper.run();
      }`);
    t.run(0.5);
    const early = Math.abs(angle(t));
    t.run(0.5);
    const middle = Math.abs(angle(t)) - early;
    t.run(3);
    // Half a circle has 2048 half steps, so this is a quarter. Speeding up takes 1.43 s, slowing down as long.
    expect(Number(t.text)).toBeGreaterThan(2780);
    expect(Number(t.text)).toBeLessThan(2950);
    expect(Math.abs(angle(t))).toBeCloseTo(90, 0);
    expect(middle).toBeGreaterThan(early * 2.5);
  });

  it('has the other calls of AccelStepper', () => {
    const t = alone('#include <AccelStepper.h>\nAccelStepper stepper(AccelStepper::DRIVER, 3, 2);', `
      stepper.setMaxSpeed(500); stepper.setAcceleration(2000);
      stepper.runToNewPosition(100); Serial.println(stepper.currentPosition());
      stepper.move(-30); stepper.runToPosition(); Serial.println(stepper.currentPosition());
      stepper.setCurrentPosition(0); stepper.moveTo(100000);
      while (stepper.currentPosition() < 200) stepper.run();
      Serial.println(stepper.speed());
      stepper.stop(); stepper.runToPosition(); Serial.println(stepper.currentPosition() > 230 && stepper.currentPosition() < 300);
      stepper.setCurrentPosition(0); stepper.setSpeed(-100);
      unsigned long end = millis() + 1000; while (millis() < end) stepper.runSpeed();
      Serial.println(stepper.currentPosition());`).run(5);
    const [first, second, speed, stopped, constant] = t.text.split('\n');
    expect([first, second, stopped]).toEqual(['100', '70', '1']);
    expect(Number(speed)).toBeCloseTo(500, 0);
    expect(Math.abs(Number(constant) + 100)).toBeLessThanOrEqual(1);
    expect(alone('#include <AccelStepper.h>\nAccelStepper s(AccelStepper::FULL4WIRE, 8, 9, 10, 11);', 's.setSpeed(200);').run(0.1).notes[0]).toContain('Write setMaxSpeed(200); first');
  });
});

describe('buttons', () => {
  const wires = ['b:1 u:D2', 'b:3 u:GND1'];
  const button = (source: string) => new Trial({ u: UNO, b: 'generic/push-button-6mm' }, wires, source);
  const click = (t: Trial, seconds: number, after = 0.1): void => {
    t.hold('b', { closed: [0] }).run(seconds);
    t.hold('b', { closed: [] }).run(after);
  };

  it('counts with Bounce2', () => {
    const t = button(`
      #include <Bounce2.h>
      Bounce b = Bounce();
      int count = 0;
      void setup() { Serial.begin(9600); b.attach(2, INPUT_PULLUP); b.interval(25); }
      void loop() {
        b.update();
        if (b.fell()) { count++; Serial.println(count); }
        if (b.rose()) Serial.println(b.previousDuration());
      }`).run(0.1);
    click(t, 0.2);
    click(t, 0.01);
    click(t, 0.3);
    const lines = t.text.split('\n').map(Number);
    expect([lines[0], lines[2], lines.length]).toEqual([1, 2, 4]);
    expect(Math.abs(lines[1]! - 200)).toBeLessThan(5);
  });

  it('warns about a button without a resistor', () => {
    const t = button('#include <Bounce2.h>\nBounce b;\nvoid setup() { pinMode(2, INPUT); b.attach(2); }\nvoid loop() { b.update(); }').run(0.1);
    expect(t.notes[0]).toContain('INPUT_PULLUP');
  });

  it('works with ezButton', () => {
    const t = button(`
      #include <ezButton.h>
      ezButton button(2);
      void setup() { Serial.begin(9600); button.setDebounceTime(50); button.setCountMode(COUNT_FALLING); }
      void loop() {
        button.loop();
        if (button.isPressed()) Serial.println("The button is pressed");
        if (button.isReleased()) Serial.println(button.getCount());
      }`).run(0.1);
    click(t, 0.2);
    click(t, 0.2);
    expect(t.text.split('\n')).toEqual(['The button is pressed', '1', 'The button is pressed', '2']);
  });

  it('tells clicks apart with OneButton', () => {
    const t = button(`
      #include <OneButton.h>
      OneButton button(2, true);
      void click() { Serial.print("c"); }
      void doubleClick() { Serial.print("d"); }
      void longPress() { Serial.print("l"); }
      void setup() { Serial.begin(9600); button.attachClick(click); button.attachDoubleClick(doubleClick); button.attachLongPressStart(longPress); }
      void loop() { button.tick(); delay(10); }`).run(0.1);
    click(t, 0.1, 0.6);
    expect(t.text).toBe('c');
    click(t, 0.1);
    click(t, 0.1, 0.6);
    expect(t.text).toBe('cd');
    click(t, 1.2, 0.6);
    expect(t.text).toBe('cdl');
  });
});

describe('Encoder', () => {
  const turned = (board: string, wires: string[], program: string) => {
    const t = new Trial({ u: board, e: 'generic/rotary-encoder-ky-040' }, wires, program).run(0.1);
    t.sense('e', { notches: 5 }).run(1);
    const there = t.text.split('\n').at(-1);
    t.sense('e', { notches: 2 }).run(1);
    return [there, t.text.split('\n').at(-1)];
  };
  const program = (pins: string, pause = '') => `
    #include <Encoder.h>
    Encoder myEnc(${pins});
    long oldPosition  = -999;
    void setup() { Serial.begin(115200); }
    void loop() {
      long newPosition = myEnc.read();
      if (newPosition != oldPosition) { oldPosition = newPosition; Serial.println(newPosition); }
      ${pause}
    }`;
  it('counts four steps for each notch', () => {
    const [there, back] = turned(UNO, ['u:5V e:VCC', 'u:GND1 e:GND', 'u:D2 e:CLK', 'u:D3 e:DT'], program('2, 3')).map(Number);
    expect(Math.abs(there!)).toBe(20);
    expect(back! / there!).toBeCloseTo(2 / 5, 5);
  });
  it('misses nothing while an ESP32 does something else', () => {
    const [there, back] = turned(ESP, ['u:3V3 e:VCC', 'u:GND1 e:GND', 'u:GPIO32 e:CLK', 'u:GPIO33 e:DT'], program('32, 33', 'delay(150);')).map(Number);
    expect(Math.abs(there!)).toBe(20);
    expect(back! / there!).toBeCloseTo(2 / 5, 5);
  });
});

describe('a knob next to a display', () => {
  it('loses no step while the display is written', () => {
    const parts = { u: UNO, e: 'generic/rotary-encoder-ky-040', d: 'generic/lcd1602-i2c' };
    const wires = ['u:5V e:VCC', 'u:GND1 e:GND', 'u:D2 e:CLK', 'u:D3 e:DT', 'u:5V d:VCC', 'u:GND2 d:GND', 'u:A4 d:SDA', 'u:A5 d:SCL'];
    const t = new Trial(parts, wires, '#include <Encoder.h>\n#include <LiquidCrystal_I2C.h>\nEncoder knob(2, 3);\nLiquidCrystal_I2C lcd(0x27, 16, 2);\nvoid setup() { Serial.begin(115200); lcd.init(); }\nvoid loop() { lcd.setCursor(0, 0); lcd.print("0123456789abcdef"); Serial.println(knob.read()); }').run(0.2);
    for (let i = 1; i <= 10; i++) t.sense('e', { notches: i }).run(0.15);
    t.run(0.1);
    expect(Math.abs(Number(t.text.trimEnd().split('\n').at(-1)))).toBe(40);
  });
});

describe('EEPROM', () => {
  it('can be written like a list', () => {
    const t = alone('#include <EEPROM.h>', 'EEPROM[3] = 7; EEPROM[3]++; EEPROM[4] = EEPROM[3] * 2; EEPROM[4] += 1; Serial.print(EEPROM[3]); Serial.print(" "); Serial.print(EEPROM.read(4)); if (EEPROM[3] == 8) Serial.print("!");').run(0.2);
    expect(t.text).toBe('8 17!');
  });

  it('still knows everything after a restart', () => {
    const t = alone('#include <EEPROM.h>\nstruct Settings { byte version; float limit; char name[6]; };', `
      int starts = EEPROM.read(0);
      if (starts == 255) starts = 0;
      EEPROM.write(0, starts + 1);
      Settings s;
      EEPROM.get(10, s);
      if (s.version == 7) { Serial.print(s.limit); Serial.println(s.name); }
      else { Settings fresh = { 7, 21.5, "salon" }; EEPROM.put(10, fresh); }
      Serial.print(starts); Serial.print(' '); Serial.println(EEPROM.length());`).run(0.5);
    expect(t.text).toBe('0 1024');
    t.board.reset();
    t.run(0.5);
    expect(t.text).toMatch(/21\.50salon\n1 1024$/);
  });

  it('keeps numbers of every size', () => {
    const t = alone('#include <EEPROM.h>', `
      int a = -300; long b = 123456789L; float c = 3.25; byte d = 200;
      EEPROM.put(0, a); EEPROM.put(sizeof(int), b); EEPROM.put(6, c); EEPROM.update(10, d);
      int a2; long b2; float c2;
      EEPROM.get(0, a2); EEPROM.get(2, b2); EEPROM.get(6, c2);
      Serial.println(a2); Serial.println(b2); Serial.println(c2); Serial.println(EEPROM.read(10)); Serial.println(EEPROM.read(0));
      unsigned long start = millis(); EEPROM.write(20, 1); EEPROM.update(20, 1); Serial.println(millis() - start);`).run(0.5);
    const lines = t.text.split('\n');
    expect(lines.slice(0, 5)).toEqual(['-300', '123456789', '3.25', '200', String(-300 & 255)]);
    expect([3, 4]).toContain(Number(lines[5]));
  });

  it('needs begin and commit on an ESP32', () => {
    const esp = (body: string) => new Trial({ u: ESP }, [], once('#include <EEPROM.h>', body));
    const t = esp('EEPROM.begin(512); Serial.println(EEPROM.read(5)); EEPROM.write(5, 42); EEPROM.commit();').run(0.5);
    t.board.reset();
    t.run(0.5);
    expect(t.text).toMatch(/255\n[\s\S]*42$/);
    expect(esp('EEPROM.write(5, 42);').run(0.2).notes[0]).toContain('EEPROM.begin(512);');
    const lost = esp('EEPROM.begin(512); Serial.println(EEPROM.read(5)); EEPROM.write(5, 42);').run(0.5);
    lost.board.reset();
    lost.run(0.5);
    expect(lost.text).toMatch(/255$/);
    expect(lost.notes[0]).toContain('EEPROM.commit();');
  });
});

describe('SoftwareSerial', () => {
  it('takes the time that the bits need', () => {
    const t = alone('#include <SoftwareSerial.h>\nSoftwareSerial mySerial(10, 11);', `
      mySerial.begin(9600);
      unsigned long start = micros(); mySerial.println("AT+GMR"); Serial.println(micros() - start);
      Serial.println(mySerial.available()); Serial.println(mySerial.read());`).run(0.5);
    const [us, ...rest] = t.text.split('\n').map(Number);
    expect(us).toBeGreaterThan(8300);
    expect(us).toBeLessThan(8700);
    expect(rest).toEqual([0, -1]);
  });
});

describe('Ticker', () => {
  const ticker = (body: string, loop = '') => new Trial({ u: ESP }, [], `
      #include <Ticker.h>
      Ticker blinker;
      Ticker later;
      volatile int count = 0;
      void tick() { count++; digitalWrite(2, !digitalRead(2)); }
      void say(int n) { Serial.println(n); }
      void setup() { Serial.begin(115200); pinMode(2, OUTPUT); ${body} }
      void loop() { ${loop} }`);
  it('calls a function while the program sleeps', () => {
    const t = ticker('blinker.attach(0.1, tick); later.once_ms(350, say, 7); delay(1050); Serial.println(count); blinker.detach(); delay(500); Serial.println(count); Serial.println(later.active());').run(2);
    expect(t.text).toMatch(/7\n10\n10\n0$/);
  });
  it('goes on in a loop that never rests', () => {
    const t = ticker('blinker.attach_ms(200, tick);', 'static int seen = 0; if (count != seen) { seen = count; Serial.println(millis()); }').run(1.1);
    expect(t.text.split('\n').slice(-5).map((x) => Math.round(Number(x) / 10) * 10)).toEqual([200, 400, 600, 800, 1000]);
  });
});

describe('PCA9685', () => {
  const parts = { u: UNO, p: 'adafruit/pca9685-servo-driver', s: 'towerpro/sg90', b: 'generic/battery-aa-4' };
  const wires = ['u:5V p:VCC', 'u:GND1 p:GND', 'u:A4 p:SDA', 'u:A5 p:SCL', 'b:+ p:VSERVO', 'b:- p:GNDSERVO', 's:Signal p:PWM0', 's:VCC p:V0', 's:GND p:G0'];
  const head = '#include <Wire.h>\n#include <Adafruit_PWMServoDriver.h>\nAdafruit_PWMServoDriver pwm = Adafruit_PWMServoDriver(0x40, Wire);\n#define SERVOMIN 150\n#define SERVOMAX 600';
  const board = (body: string, w = wires) => new Trial(parts, w, once(head, body));
  const angle = (t: Trial) => t.rig.bench.turn('s')!.shows;

  it('turns a servo', () => {
    // At 50 Hz a step is 4.88 us: 307 steps are 1500 us, the middle.
    const t = board('pwm.begin(); pwm.setPWMFreq(50); pwm.setPWM(0, 0, 307); Serial.println(pwm.readPrescale()); delay(1500); pwm.writeMicroseconds(0, 2000);').run(1);
    expect(t.text).toBe('121');
    const middle = angle(t);
    t.run(1.5);
    expect(t.notes).toEqual([]);
    // 500 us more of the 1900 us that go with 180 degrees.
    expect(angle(t) - middle).toBeGreaterThan(42);
    expect(angle(t) - middle).toBeLessThan(52);
  });

  it('says that VCC is missing', () => {
    const t = board('Serial.println(pwm.begin());', wires.slice(1)).run(1);
    expect(t.notes.length).toBeGreaterThan(0);
    expect(t.notes.join(' ')).toMatch(/VCC|power/);
  });

  it('notices a missing begin and an output that does not exist', () => {
    expect(board('pwm.setPWMFreq(50);').run(0.5).notes[0]).toContain('pwm.begin();');
    expect(board('pwm.begin(); pwm.setPWM(16, 0, 300);').run(0.5).notes[0]).toContain('from 0 to 15');
  });
});

describe('MFRC522', () => {
  const uno = ['u:3V3 r:3.3V', 'u:GND1 r:GND', 'u:D9 r:RST', 'u:D10 r:SDA', 'u:D11 r:MOSI', 'u:D12 r:MISO', 'u:D13 r:SCK'];
  const head = '#include <SPI.h>\n#include <MFRC522.h>\n#define SS_PIN 10\n#define RST_PIN 9\nMFRC522 mfrc522(SS_PIN, RST_PIN);';
  const reader = (source: string, wires = uno) => new Trial({ u: UNO, r: 'generic/rfid-rc522' }, wires, `${head}\n${source}`);
  const setup = 'void setup() { Serial.begin(9600); SPI.begin(); mfrc522.PCD_Init(); }';
  const loop = `
    void loop() {
      if ( ! mfrc522.PICC_IsNewCardPresent()) return;
      if ( ! mfrc522.PICC_ReadCardSerial()) return;
      Serial.print("UID tag :");
      String content = "";
      for (byte i = 0; i < mfrc522.uid.size; i++) {
        Serial.print(mfrc522.uid.uidByte[i] < 0x10 ? " 0" : " ");
        Serial.print(mfrc522.uid.uidByte[i], HEX);
        content.concat(String(mfrc522.uid.uidByte[i] < 0x10 ? " 0" : " "));
        content.concat(String(mfrc522.uid.uidByte[i], HEX));
      }
      Serial.println();
      content.toUpperCase();
      if (content.substring(1) == "DE AD BE EF") Serial.println("Authorized access");
      mfrc522.PICC_HaltA();
      mfrc522.PCD_StopCrypto1();
    }`;

  it('has the right checksum', () => {
    // Example of ISO 14443-3, annex B: 0x12 0x34 gives 0x26 0xCF.
    expect(crcA([0x12, 0x34])).toEqual([0x26, 0xcf]);
  });

  it('reads the number of a card once each time it is laid down', () => {
    const t = reader(setup + loop).run(0.5);
    expect(t.text).toBe('');
    t.sense('r', { card: 1 }).run(1);
    const once = 'UID tag : DE AD BE EF\nAuthorized access';
    expect(t.text).toBe(once);
    t.sense('r', { card: 0 }).run(0.3);
    t.sense('r', { card: 1 }).run(0.5);
    expect(t.text).toBe(`${once}\n${once}`);
    expect(t.notes).toEqual([]);
  });

  it('knows the chip and the kind of card', () => {
    const t = reader(`void setup() {
        Serial.begin(9600); SPI.begin(); mfrc522.PCD_Init(); mfrc522.PCD_DumpVersionToSerial();
        while (!mfrc522.PICC_IsNewCardPresent()) {}
        mfrc522.PICC_ReadCardSerial();
        byte kind = mfrc522.PICC_GetType(mfrc522.uid.sak);
        Serial.println(mfrc522.PICC_GetTypeName(kind));
      }
      void loop() {}`).sense('r', { card: 1 }).run(1);
    expect(t.text.split('\n')).toEqual(['Firmware Version: 0x92 = v2.0', 'MIFARE 1KB']);
  });

  it('writes a block and reads it back', () => {
    const t = reader(`
      MIFARE_Key key;
      void setup() {
        Serial.begin(9600); SPI.begin(); mfrc522.PCD_Init();
        for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
        while (!mfrc522.PICC_IsNewCardPresent() || !mfrc522.PICC_ReadCardSerial()) {}
        byte buffer[18]; byte size = sizeof(buffer);
        byte data[16] = {'C', 'o', 'f', 'f', 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
        Serial.println(mfrc522.GetStatusCodeName(mfrc522.MIFARE_Read(4, buffer, &size)));
        while (!mfrc522.PICC_IsNewCardPresent() || !mfrc522.PICC_ReadCardSerial()) {}
        byte status = mfrc522.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 4, &key, &(mfrc522.uid));
        Serial.println(status == MFRC522::STATUS_OK);
        Serial.println(mfrc522.MIFARE_Write(4, data, 16));
        Serial.println(mfrc522.MIFARE_Read(4, buffer, &size));
        Serial.println((char*)buffer);
        mfrc522.PICC_HaltA(); mfrc522.PCD_StopCrypto1();
      }
      void loop() {}`).sense('r', { card: 1 }).run(1);
    expect(t.text.split('\n').slice(1)).toEqual(['1', '0', '0', 'Coff']);
    expect(t.notes[0]).toContain('PCD_Authenticate');
  });

  it('works on an ESP32', () => {
    const t = new Trial({ u: ESP, r: 'generic/rfid-rc522' }, ['u:3V3 r:3.3V', 'u:GND1 r:GND', 'u:GPIO22 r:RST', 'u:GPIO5 r:SDA', 'u:GPIO23 r:MOSI', 'u:GPIO19 r:MISO', 'u:GPIO18 r:SCK'], `${head.replace('SS_PIN 10', 'SS_PIN 5').replace('RST_PIN 9', 'RST_PIN 22')}\n${setup}${loop}`);
    expect(t.sense('r', { card: 1 }).run(1).text).toContain('DE AD BE EF');
  });

  it('knows names with the class in front', () => {
    const t = reader(`
MFRC522::MIFARE_Key key;
${setup}
void loop() {
  for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
  if (!mfrc522.PICC_IsNewCardPresent() || !mfrc522.PICC_ReadCardSerial()) return;
  MFRC522::PICC_Type kind = mfrc522.PICC_GetType(mfrc522.uid.sak);
  MFRC522::StatusCode status = mfrc522.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, 7, &key, &(mfrc522.uid));
  Serial.println(mfrc522.PICC_GetTypeName(kind)); Serial.println(status == MFRC522::STATUS_OK);
  mfrc522.PICC_HaltA(); mfrc522.PCD_StopCrypto1();
}`).sense('r', { card: 1 }).run(0.5);
    expect(t.text.split('\n').slice(0, 2)).toEqual(['MIFARE 1KB', '1']);
  });

  it('says what is missing', () => {
    expect(reader(`void setup() { SPI.begin(); }${loop}`).run(0.2).notes[0]).toContain('PCD_Init();');
    expect(reader(`void setup() { mfrc522.PCD_Init(); }${loop}`).run(0.2).notes[0]).toContain('SPI.begin();');
  });
});

describe('IRremote', () => {
  const wires = ['u:5V i:VS', 'u:GND1 i:GND', 'u:D7 i:OUT'];
  const remote = (source: string, w = wires, board = UNO) => new Trial({ u: board, i: 'vishay/tsop38238' }, w, source).run(0.2);
  const press = (t: Trial, button: string, seconds = 0.09): void => {
    t.sense('i', { remote: SENSES.remote.buttons.indexOf(button as '1') + 1 }).run(seconds);
    t.sense('i', { remote: 0 }).run(0.2);
  };
  const today = `
    #include <IRremote.hpp>
    #define IR_RECEIVE_PIN 7
    void setup() { Serial.begin(9600); IrReceiver.begin(IR_RECEIVE_PIN, ENABLE_LED_FEEDBACK); }
    void loop() {
      if (IrReceiver.decode()) {
        IrReceiver.printIRResultShort(&Serial);
        Serial.println(IrReceiver.decodedIRData.command, HEX);
        if (IrReceiver.decodedIRData.protocol == NEC) Serial.println(IrReceiver.decodedIRData.decodedRawData, HEX);
        IrReceiver.resume();
      }
    }`;

  it('gets the button of a remote control', () => {
    const t = remote(today);
    press(t, '1');
    expect(t.text.split('\n')).toEqual(['Protocol=NEC Address=0x0 Command=0xC Raw-Data=0xF30CFF00 32 bits LSB first', 'C', 'F30CFF00']);
    expect(t.notes).toEqual([]);
  });

  it('gets repetitions while the button is held', () => {
    const t = remote(today.replace('Serial.println(IrReceiver.decodedIRData.command, HEX);', 'Serial.println(IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT);'));
    press(t, '5', 0.5);
    expect(t.text.match(/Repeat gap=\d+us/g)!.length).toBe(4);
  });

  it('understands older programs', () => {
    const t = remote(`
      #include <IRremote.h>
      const int RECV_PIN = 7;
      IRrecv irrecv(RECV_PIN);
      decode_results results;
      void setup() { Serial.begin(9600); irrecv.enableIRIn(); irrecv.blink13(true); }
      void loop() {
        if (irrecv.decode(&results)) {
          Serial.println(results.value, HEX);
          switch (results.value) { case 0xFF30CF: Serial.println("one"); break; case 0xFFFFFFFF: Serial.println("again"); break; }
          irrecv.resume();
        }
      }`);
    press(t, '1', 0.2);
    expect(t.text.split('\n')).toEqual(['FF30CF', 'one', 'FFFFFFFF', 'again']);
  });

  it('works on an ESP32', () => {
    const t = remote(today.replace('PIN 7', 'PIN 15'), ['u:3V3 i:VS', 'u:GND1 i:GND', 'u:GPIO15 i:OUT'], ESP);
    press(t, '0');
    expect(t.text).toContain('Command=0x16');
  });

  it('says what is wrong', () => {
    const wrong = remote(today.replace('PIN 7', 'PIN 2'));
    expect(wrong.notes[0]).toBe('The infrared receiver is connected to pin 7, but the program listens to pin 2.');
    const stuck = remote(today.replace('IrReceiver.resume();', ''));
    press(stuck, '3');
    stuck.run(0.5);
    expect(stuck.notes[0]).toContain('Without resume();');
    expect(remote(today.replace('IrReceiver.begin(IR_RECEIVE_PIN, ENABLE_LED_FEEDBACK);', '')).notes[0]).toContain('never started');
  });
});

describe('programs as the examples of the libraries write them', () => {
  it('reads an alarm back from a DS3231', () => {
    const t = new Trial({ u: UNO, c: 'generic/ds3231-zs-042' }, ['u:5V c:VCC', 'u:GND1 c:GND', 'u:A4 c:SDA', 'u:A5 c:SCL'], once('#include <RTClib.h>\nRTC_DS3231 rtc;', `
  rtc.begin();
  rtc.setAlarm1(DateTime(2026, 12, 30, 18, 5, 9), DS3231_A1_Hour);
  DateTime alarm1 = rtc.getAlarm1();
  Ds3231Alarm1Mode mode1 = rtc.getAlarm1Mode();
  char date[12] = "DD hh:mm:ss";
  alarm1.toString(date);
  Serial.println(date);
  Serial.println(mode1 == DS3231_A1_Hour);
  rtc.setAlarm2(DateTime(2026, 12, 30, 7, 45, 0), DS3231_A2_Day);
  Serial.println(rtc.getAlarm2().dayOfTheWeek()); Serial.println(rtc.getAlarm2().minute());
  Serial.println(rtc.getAlarm2Mode() == DS3231_A2_Day);`)).run(0.2);
    // The 30th of December 2026 is a Wednesday, day 3.
    expect(t.text.split(/\r?\n/)).toEqual(['30 18:05:09', '1', '3', '45', '1']);
  });

  it('takes the names of the MFRC522 through the object and tests the chip', () => {
    const t = new Trial({ u: UNO, r: 'generic/rfid-rc522' }, ['u:3V3 r:3.3V', 'u:GND1 r:GND', 'u:D9 r:RST', 'u:D10 r:SDA', 'u:D11 r:MOSI', 'u:D12 r:MISO', 'u:D13 r:SCK'], `
#include <SPI.h>
#include <MFRC522.h>
MFRC522 mfrc522(10, 9);
void setup() {
  Serial.begin(9600);
  SPI.begin();
  mfrc522.PCD_Init();
  Serial.println(mfrc522.PCD_PerformSelfTest() ? F("OK") : F("DEFECT or UNKNOWN"));
  mfrc522.PCD_Init();
  mfrc522.PCD_SetAntennaGain(mfrc522.RxGain_max);
  Serial.println(mfrc522.PCD_GetAntennaGain() == MFRC522::RxGain_48dB);
  Serial.println(mfrc522.PCD_ReadRegister(mfrc522.VersionReg), HEX);
}
void loop() {
  if (!mfrc522.PICC_IsNewCardPresent() || !mfrc522.PICC_ReadCardSerial()) return;
  MFRC522::PICC_Type type = mfrc522.PICC_GetType(mfrc522.uid.sak);
  if (type == mfrc522.PICC_TYPE_MIFARE_1K) Serial.println("1K");
  mfrc522.PICC_HaltA();
}`).run(0.3).sense('r', { card: 1 }).run(0.2);
    expect(t.text.split(/\r?\n/)).toEqual(['OK', '1', '92', '1K']);
  });

  it('keeps numbers with the functions of the ESP32, which an Uno does not have', () => {
    const t = new Trial({ u: ESP }, [], once('#include "EEPROM.h"', `
  if (!EEPROM.begin(64)) Serial.println("failed to initialise EEPROM");
  EEPROM.writeByte(0, 200);
  EEPROM.writeInt(1, -2147483647);
  EEPROM.writeFloat(5, 3.25);
  EEPROM.writeULong(9, 4294967295);
  EEPROM.writeBool(13, true);
  EEPROM.writeString(14, "I love ESP32.");
  EEPROM.commit();
  Serial.println(EEPROM.readByte(0)); Serial.println(EEPROM.readInt(1)); Serial.println(EEPROM.readFloat(5)); Serial.println(EEPROM.readULong(9)); Serial.println(EEPROM.readBool(13)); Serial.println(EEPROM.readString(14));`)).run(0.2);
    expect(t.text.split(/\r?\n/)).toEqual(['200', '-2147483647', '3.25', '4294967295', '1', 'I love ESP32.']);
    expect(() => alone('#include <EEPROM.h>', 'EEPROM.write(0, 5); EEPROM.commit();').run(0.1)).toThrow('Everything is stored at once here');
    expect(() => alone('#include <EEPROM.h>', 'EEPROM.writeInt(0, 5);').run(0.1)).toThrow('EEPROM.put(address, value)');
  });

  it('knows how long a button was held when it is let go', () => {
    const t = new Trial({ u: UNO, b: 'generic/push-button-6mm' }, ['u:D2 b:1', 'b:3 u:GND1'], `
#include <OneButton.h>
OneButton button(2, true);
void onStop() { Serial.println(button.getPressedMs()); }
void onClick(OneButton *b) { Serial.println(b->getNumberClicks()); }
void setup() { Serial.begin(115200); button.attachLongPressStop(onStop); button.attachClick(onClick, &button); }
void loop() { button.tick(); delay(1); }`).run(0.1);
    t.hold('b', { closed: [0] }).run(1.5).hold('b', { closed: [] }).run(0.7);
    t.hold('b', { closed: [0] }).run(0.1).hold('b', { closed: [] }).run(0.7);
    const [held, clicks] = t.text.split('\n').map(Number) as [number, number];
    expect(held).toBeGreaterThan(1450);
    expect(held).toBeLessThan(1600);
    expect(clicks).toBe(1);
  });

  it('sends infrared light for as long as each language needs', () => {
    const t = alone('#include <IRremote.hpp>\nconst uint16_t rawData[] = {9000, 4500, 560, 560, 560, 1690, 560};\nunsigned long begun;\nvoid took() { Serial.println((micros() - begun) / 100); }', `
  begun = micros(); IrSender.sendNEC(0x00FFA25D, 32); took();
  IrSender.begin(4);
  begun = micros(); IrSender.sendNEC(0x00, 0x34, 1); took();
  begun = micros(); IrSender.sendSony(0xA90, 12); took();
  begun = micros(); IrSender.sendRaw(rawData, sizeof(rawData) / sizeof(rawData[0]), 38); took();`).run(0.6);
    const [old, again, sony, raw] = t.text.split('\n').map(Number) as [number, number, number, number];
    // 121 steps of 560 microseconds. The repetition starts after 110 ms and takes 21 steps.
    expect(Math.abs(old - 677)).toBeLessThanOrEqual(2);
    expect(Math.abs(again - 1217)).toBeLessThanOrEqual(2);
    // 0xA90 has four bits that are 1: 5 + 12 * 2 + 4 steps of 600.
    expect(Math.abs(sony - 198)).toBeLessThanOrEqual(2);
    expect(Math.abs(raw - 174)).toBeLessThanOrEqual(2);
    expect(t.notes).toEqual([]);
  });
});
