import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];

describe('programs for simple sensors', () => {
  it('tells how wet the soil is, on an ESP32', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', s: 'dfrobot/sen0193' }, ['u:3V3 s:VCC', 'u:GND1 s:GND', 'u:GPIO34 s:A'], `
#define KURU 3100
#define ISLAK 1300
void setup() { Serial.begin(115200); }
void loop() { int v = analogRead(34); int p = constrain(map(v, KURU, ISLAK, 0, 100), 0, 100); Serial.printf("%%%d ", p); delay(100); }`);
    const at = (moisture: number) => {
      t.sense('s', { moisture }).run(0.2);
      return Number(/(\d+)$/.exec(t.text)![1]);
    };
    const [dry, middle, wet] = [at(0), at(50), at(100)];
    expect(dry).toBeLessThan(5);
    expect(middle).toBeGreaterThan(20);
    expect(wet).toBeGreaterThan(middle + 20);
  });

  it('measures how loud it is with the largest and the smallest value', () => {
    const t = new Trial({ u: UNO, s: 'generic/sound-sensor-ky-037' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:A0 s:AO', 'u:D2 s:DO'], `
const int sampleWindow = 50; // Sample window width in mS (50 mS = 20Hz)
unsigned int sample;
void setup() { Serial.begin(9600); pinMode(2, INPUT); }
void loop() {
  unsigned long startMillis = millis();
  unsigned int peakToPeak = 0, signalMax = 0, signalMin = 1024;
  bool clap = false;
  while (millis() - startMillis < sampleWindow) {
    sample = analogRead(0);
    clap |= digitalRead(2);
    if (sample < 1024) { if (sample > signalMax) signalMax = sample; if (sample < signalMin) signalMin = sample; }
  }
  peakToPeak = signalMax - signalMin;
  Serial.print(peakToPeak); Serial.println(clap ? " clap" : "");
}`);
    const at = (loudness: number) => t.sense('s', { loudness }).run(0.16).text.split('\n').at(-1)!;
    const [quiet, talk, loud] = [at(5), at(40), at(95)];
    expect(quiet).toBe('0');
    expect(talk).toMatch(/^\d+$/);
    expect(loud).toMatch(/ clap$/);
    expect(parseInt(loud, 10)).toBeGreaterThan(parseInt(talk, 10) * 1.5);
  });

  it('says once that somebody moves and once that it is over', () => {
    const t = new Trial({ u: 'arduino/nano', s: 'generic/hc-sr501' }, ['u:5V s:VCC', 'u:GND1 s:GND', 'u:D2 s:OUT'], `
int inputPin = 2;
int pirState = LOW;
int val = 0;
void setup() { pinMode(LED_BUILTIN, OUTPUT); pinMode(inputPin, INPUT); Serial.begin(9600); }
void loop() {
  val = digitalRead(inputPin);
  if (val == HIGH) {
    digitalWrite(LED_BUILTIN, HIGH);
    if (pirState == LOW) { Serial.println("Motion detected!"); pirState = HIGH; }
  } else {
    digitalWrite(LED_BUILTIN, LOW);
    if (pirState == HIGH) { Serial.println("Motion ended!"); pirState = LOW; }
  }
  delay(10);
}`).run(0.5);
    expect(t.text).toBe('');
    expect(t.sense('s', { motion: 1 }).run(0.5).text).toBe('Motion detected!');
    // The module stays at 1 for three seconds.
    expect(t.sense('s', { motion: 0 }).run(2).text).toBe('Motion detected!');
    expect(t.run(2).text).toBe('Motion detected!\nMotion ended!');
  });

  it('reads an address from eight small switches', () => {
    const wires = Array.from({ length: 8 }, (_, i) => [`u:D${i + 2} s:${i + 1}A`, `s:${i + 1}B u:GND1`]).flat();
    const t = new Trial({ u: UNO, s: 'generic/dip-switch-8' }, wires, `
void setup() { Serial.begin(9600); for (int i = 0; i < 8; i++) pinMode(i + 2, INPUT_PULLUP); delay(50); byte adres = 0; for (int i = 0; i < 8; i++) bitWrite(adres, i, !digitalRead(i + 2)); Serial.print(adres); Serial.print(" 0b"); Serial.println(adres, BIN); }
void loop() {}`).hold('s', { closed: [0, 2, 7] }).run(0.1);
    expect(t.text).toBe('133 0b10000101');
  });

  it('counts down with seven bars', () => {
    const bars = [...'abcdefg'];
    const parts = { u: UNO, d: 'kingbright/sc56-11', ...Object.fromEntries(bars.map((s) => [`r${s}`, ohms(330)])) };
    const t = new Trial(parts, [...bars.flatMap((s, i) => [`u:D${i + 2} r${s}:1`, `r${s}:2 d:${s}`]), 'd:K1 u:GND1'], `
const byte digit[10] = { 0b0111111, 0b0000110, 0b1011011, 0b1001111, 0b1100110, 0b1101101, 0b1111101, 0b0000111, 0b1111111, 0b1101111 };
void setup() { for (int p = 2; p <= 8; p++) pinMode(p, OUTPUT); }
void loop() { for (int n = 3; n >= 0; n--) { for (int i = 0; i < 7; i++) digitalWrite(i + 2, bitRead(digit[n], i)); delay(100); } }`).run(0.05);
    const shown = () => {
      // What shines is a mean since the last look, so the first one only throws away what came before.
      t.rig.bench.look();
      const look = t.run(0.001).rig.bench.look();
      const lit = bars.filter((s) => (look.light('d', s) ?? 0) > 1e-3).join('');
      t.run(0.099);
      return lit;
    };
    expect([shown(), shown(), shown(), shown()]).toEqual(['abcdg', 'abdeg', 'bc', 'abcdef']);
  });
});

describe('programs for motors', () => {
  const turn = (t: Trial, uid = 'm') => t.rig.bench.turn(uid)!;
  /** The step motor with its board. The order of the pins in the program is what beginners get wrong. */
  const stepper = (order: string, speed: number, steps: number) =>
    new Trial({ u: UNO, d: 'generic/uln2003-stepper-driver', m: 'generic/stepper-28byj-48' }, ['u:5V d:VIN', 'u:GND1 d:GND', 'u:D8 d:IN1', 'u:D9 d:IN2', 'u:D10 d:IN3', 'u:D11 d:IN4', 'd:A m:A', 'd:B m:B', 'd:C m:C', 'd:D m:D', 'd:+ m:+'], `
#include <Stepper.h>
const int stepsPerRevolution = 2048;
Stepper myStepper(stepsPerRevolution, ${order});
void setup() { myStepper.setSpeed(${speed}); myStepper.step(${steps}); }
void loop() {}`).run(1.6);

  it('turns the 28BYJ-48 by a quarter, and only with the right order of pins', () => {
    expect(turn(stepper('8, 10, 9, 11', 10, 512)).turn).toBeCloseTo(90, 0);
    expect(turn(stepper('8, 10, 9, 11', 10, -512)).turn).toBeCloseTo(-90, 0);
    expect(Math.abs(turn(stepper('8, 9, 10, 11', 10, 512)).turn)).toBeLessThan(1);
    // 60 turns a minute are 2048 steps in a second. The motor only hums.
    expect(Math.abs(turn(stepper('8, 10, 9, 11', 60, 512)).turn)).toBeLessThan(45);
  });

  it('turns a NEMA 17 by one round with 200 pulses', () => {
    const t = new Trial({ u: UNO, b: 'generic/battery-9v', c: 'generic/battery-9v', d: 'pololu/a4988-carrier', m: 'stepperonline/17hs13-0404s1' }, ['b:+ d:VMOT', 'b:- c:+', 'c:- d:GND1', 'u:GND1 d:GND2', 'u:D3 d:STEP', 'u:D4 d:DIR', 'u:5V d:VDD', 'd:1A m:A+', 'd:1B m:A-', 'd:2A m:B+', 'd:2B m:B-', 'd:RST d:SLP'], `
const int stepPin = 3; const int dirPin = 4;
void round_(int dir) { digitalWrite(dirPin, dir); for (int x = 0; x < 200; x++) { digitalWrite(stepPin, HIGH); delayMicroseconds(1000); digitalWrite(stepPin, LOW); delayMicroseconds(1000); } }
void setup() { pinMode(stepPin, OUTPUT); pinMode(dirPin, OUTPUT); Serial.begin(9600); delay(50); round_(HIGH); Serial.print(millis()); delay(200); round_(LOW); }
void loop() {}`).run(0.02);
    const start = turn(t).turn;
    t.run(0.5);
    expect(Math.abs(turn(t).turn - start)).toBeCloseTo(360, 0);
    expect(Number(t.text)).toBeGreaterThanOrEqual(450);
    expect(turn(t.run(0.6)).turn).toBeCloseTo(start, 0);
  });

  it('takes the number of a channel as well as the name of the pin', () => {
    for (const [board, plus] of [[UNO, '5V'], ['arduino/mega-2560-rev3', '5V1'], ['nodemcu/devkit-v1', '3V3_1']] as const) {
      const t = new Trial({ u: board, p: 'generic/potentiometer' }, [`u:${plus} p:3`, 'u:GND1 p:1', 'u:A0 p:2'], `
void setup() { Serial.begin(115200); }
void loop() { Serial.print(analogRead(0)); Serial.print("="); Serial.print(analogRead(A0)); Serial.print(" "); delay(50); }`);
      t.run(0.2);
      const [, zero, name] = /(\d+)=(\d+) /.exec(t.text)!;
      expect(Number(zero), board).toBeGreaterThan(100);
      expect(Math.abs(Number(zero) - Number(name)), board).toBeLessThan(5);
    }
  });

  it('steers a robot along a line', () => {
    const t = new Trial(
      { u: UNO, a: 'generic/tcrt5000-module', b: 'generic/tcrt5000-module', h: 'pololu/tb6612fng-carrier', p: 'generic/battery-aa-4', m: 'dfrobot/fit0016-gearmotor', n: 'dfrobot/fit0016-gearmotor' },
      ['u:5V a:VCC', 'u:GND1 a:GND', 'u:D2 a:DO', 'u:5V b:VCC', 'u:GND1 b:GND', 'u:D3 b:DO', 'u:5V h:VCC', 'u:GND1 h:GND1', 'p:+ h:VMOT', 'p:- h:GND2', 'p:- u:GND2', 'u:D5 h:PWMA', 'u:D6 h:PWMB', 'u:D7 h:AIN1', 'u:D8 h:AIN2', 'u:D9 h:BIN1', 'u:D10 h:BIN2', 'u:D11 h:STBY', 'h:AO1 m:M1', 'h:AO2 m:M2', 'h:BO1 n:M1', 'h:BO2 n:M2'],
      `
#define SOL 2
#define SAG 3
const int PWMA = 5, PWMB = 6, AIN1 = 7, AIN2 = 8, BIN1 = 9, BIN2 = 10, STBY = 11;
void motor(int sol, int sag) {
  digitalWrite(AIN1, sol > 0); digitalWrite(AIN2, sol < 0); analogWrite(PWMA, abs(sol));
  digitalWrite(BIN1, sag > 0); digitalWrite(BIN2, sag < 0); analogWrite(PWMB, abs(sag));
}
void setup() { pinMode(SOL, INPUT); pinMode(SAG, INPUT); for (int i = 5; i <= 11; i++) pinMode(i, OUTPUT); digitalWrite(STBY, HIGH); }
void loop() { bool l = digitalRead(SOL), r = digitalRead(SAG); if (!l && !r) motor(150, 150); else if (l) motor(-80, 150); else motor(150, -80); delay(10); }`,
    );
    const at = (left: number, right: number) => {
      t.sense('a', { white: left }).sense('b', { white: right }).run(0.6);
      return ['m', 'n'].map((uid) => Math.sign(Math.round(turn(t, uid).perMinute! / 20)));
    };
    expect(at(100, 100)).toEqual([1, 1]);
    // Black under the left eye: the left wheel goes back and the robot turns to the left.
    expect(at(0, 100)).toEqual([-1, 1]);
    expect(at(100, 0)).toEqual([1, -1]);
  });
});
