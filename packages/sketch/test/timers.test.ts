import { describe, expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { load, made } from '../../project/test/desk.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';

describe('timers of the board', () => {
  it('TimerOne calls a function and gives its own PWM', () => {
    const t = new Trial({ u: UNO }, [], `
#include <TimerOne.h>
volatile int count = 0;
void tick() { count++; }
void setup() {
  Serial.begin(9600);
  Timer1.initialize(100000);
  Timer1.attachInterrupt(tick);
  Timer1.pwm(9, 256, 1000);
}
void loop() { delay(500); noInterrupts(); int c = count; interrupts(); Serial.println(c); Timer1.detachInterrupt(); }`).run(1.2);
    // The new period of the PWM is also the one of the function: 1000 calls in a second.
    const [first, second] = t.text.split('\n').map(Number);
    expect(first).toBeGreaterThan(480);
    expect(second! - first!).toBeLessThan(3);
    const wrong = new Trial({ u: UNO }, [], '#include <TimerOne.h>\nvoid setup() { Timer1.initialize(1000); Timer1.pwm(5, 100); }\nvoid loop() {}').run(0.01);
    expect(wrong.notes.join()).toContain('9, 10');
  });

  it('MsTimer2 blinks while the program waits', () => {
    const t = new Trial({ u: UNO }, [], `
#include <MsTimer2.h>
void flash() { static boolean output = HIGH; digitalWrite(13, output); output = !output; Serial.print(output); }
void setup() { Serial.begin(9600); pinMode(13, OUTPUT); MsTimer2::set(500, flash); MsTimer2::start(); }
void loop() {}`).run(2.2);
    expect(t.text).toBe('0101');
  });

  it('TimeLib counts the time of day', () => {
    const t = new Trial({ u: UNO }, [], `
#include <TimeLib.h>
void printDigits(int digits) { Serial.print(":"); if (digits < 10) Serial.print('0'); Serial.print(digits); }
void setup() {
  Serial.begin(9600);
  setTime(23, 59, 58, 28, 2, 2028);
  delay(3000);
  Serial.print(hour()); printDigits(minute()); printDigits(second());
  Serial.print(" "); Serial.print(dayStr(weekday())); Serial.print(" "); Serial.print(day()); Serial.print(" "); Serial.print(monthShortStr(month())); Serial.print(" "); Serial.println(year());
  tmElements_t tm; breakTime(now(), tm); tm.Hour = 18;
  time_t later = makeTime(tm);
  Serial.println(later - now());
  Serial.println(hourFormat12(later));
}
void loop() {}`).run(3.5);
    expect(t.text.split('\n').map((l) => l.trim())).toEqual(['0:00:01 Tuesday 29 Feb 2028', String(18 * 3600), '6']);
  });

  it('Ultrasonic and HCSR04 measure a distance', () => {
    const wires = ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D12 d:Trig', 'u:D13 d:Echo'];
    const a = new Trial({ u: UNO, d: 'generic/hc-sr04' }, wires, `
#include <Ultrasonic.h>
Ultrasonic ultrasonic(12, 13);
void setup() { Serial.begin(9600); }
void loop() { Serial.println(ultrasonic.read()); delay(200); }`).sense('d', { centimetres: 50 }).run(0.15);
    expect(Number(a.text)).toBeGreaterThan(48);
    expect(Number(a.text)).toBeLessThan(54);
    const b = new Trial({ u: UNO, d: 'generic/hc-sr04' }, wires, `
#include <HCSR04.h>
UltraSonicDistanceSensor distanceSensor(12, 13);
void setup() { Serial.begin(9600); }
void loop() { Serial.println(distanceSensor.measureDistanceCm()); delay(500); }`).sense('d', { centimetres: 50 }).run(0.3);
    expect(Number(b.text)).toBeGreaterThan(48.5);
    expect(Number(b.text)).toBeLessThan(51.5);
  });

  it('a distance sensor with one signal pin answers on the pin that asked', () => {
    const { ...item } = load('generic/hc-sr04') as Item;
    const pins = item.pins.filter((p) => p.id !== 'Echo').map((p) => (p.id === 'Trig' ? { ...p, id: 'SIG', kind: 'io' as const } : p));
    made.set('test/one-pin', { ...item, id: 'test/one-pin', pins, works: { ...item.works!, pins: { trigger: 'SIG', echo: 'SIG' } } });
    const t = new Trial({ u: UNO, d: 'test/one-pin' }, ['u:5V d:VCC', 'u:GND1 d:GND', 'u:D7 d:SIG'], `
#include <Ultrasonic.h>
Ultrasonic eye(7);
void setup() { Serial.begin(9600); }
void loop() {
  Serial.println(eye.MeasureInCentimeters()); delay(30);
  Serial.println(eye.MeasureInInches()); delay(30);
  // The short pulse of the maker's own example.
  pinMode(7, OUTPUT); digitalWrite(7, LOW); delayMicroseconds(2); digitalWrite(7, HIGH); delayMicroseconds(5); digitalWrite(7, LOW);
  pinMode(7, INPUT); Serial.println(pulseIn(7, HIGH) / 58); delay(500);
}`).sense('d', { centimetres: 50 }).run(0.3);
    const [cm, inches, own] = t.text.trim().split('\n').map(Number);
    expect(cm).toBeGreaterThan(48);
    expect(cm).toBeLessThan(52);
    expect(inches).toBe(19);
    expect(own).toBe(cm);
    expect(t.notes).toEqual([]);
  });
});

describe('interrupts of the board', () => {
  const program = (number: string) => `
volatile int count = 0;
void hit() { count++; }
void setup() { Serial.begin(9600); pinMode(4, OUTPUT); pinMode(2, INPUT); attachInterrupt(${number}, hit, RISING); for (int i = 0; i < 3; i++) { digitalWrite(4, HIGH); delay(1); digitalWrite(4, LOW); delay(1); } Serial.println(count); }
void loop() {}`;
  const run = (number: string, board = UNO, wire = 'u:D4 u:D2') => new Trial({ u: board }, [wire], program(number)).run(0.2);

  it('have numbers of their own on an Uno', () => {
    expect(run('digitalPinToInterrupt(2)').text).toBe('3');
    expect(run('0').text).toBe('3');
    const pin = run('2');
    expect(pin.text).toBe('0');
    expect(pin.notes.join()).toContain('digitalPinToInterrupt(2)');
    expect(run('digitalPinToInterrupt(5)').notes.join()).toContain('2, 3');
  });

  it('are the pins themselves on an ESP32', () => {
    expect(run('2', 'espressif/esp32-devkitc-v4', 'u:GPIO4 u:GPIO2').text).toBe('3');
  });
});
