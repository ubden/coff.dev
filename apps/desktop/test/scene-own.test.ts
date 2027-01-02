import type { Project, Scene } from '@coff/project';
import type { SceneLife } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { desk, live } from './scene.ts';

// Circuits as a visitor would build them, with programs that know nothing of the place.
const UNO = 'arduino/uno-r3';
const fact = (life: SceneLife, name: string): number | string => {
  const value = life.model.facts().find((f) => f.name.en === name)!.value;
  return typeof value === 'number' ? value : value.en;
};
const crew = (life: SceneLife) => Object.fromEntries([...life.crew].map(([job, w]) => [job, w.uid]));
/** Lets each thing happen once, when its second has come. */
const plan = (...steps: [at: number, act: string][]) => ({ life, bench }: { life: SceneLife; bench: { time: number } }) => {
  while (steps[0] && bench.time >= steps[0][0]) life.model.act(steps.shift()![1]);
};

describe('circuits of a visitor', () => {
  it('turns the panel to the sun with two light sensors, in the morning and in the afternoon', () => {
    const parts = { u: UNO, l: 'generic/ldr-5mm', r: 'generic/ldr-5mm', a: 'generic/resistor', b: 'generic/resistor', s: 'towerpro/sg90' };
    const code = `#include <Servo.h>
Servo s; int at = 90;
void setup() { s.attach(9); s.write(at); delay(500); }
void loop() {
  int left = analogRead(A0), right = analogRead(A1);
  if (left > right + 2 && at > 0) at--;
  if (right > left + 2 && at < 180) at++;
  s.write(at);
  delay(30);
}`;
    const turned = (hour: number) => {
      const circuit = desk({ place: 'wind', set: { hour } }, parts, 'u.5V l.1, l.2 u.A0, l.2 a.1, a.2 u.GND1, u.5V r.1, r.2 u.A1, r.2 b.1, b.2 u.GND1, u.5V s.VCC, u.GND2 s.GND, u.D9 s.Signal');
      const project: Project = { ...circuit, items: circuit.items.map((i) => (i.item === 'generic/resistor' ? { ...i, props: { ohms: 1000 } } : i)) };
      const life = live(project, code, 5);
      expect(crew(life)).toEqual({ panel: 's', east: 'l', west: 'r' });
      return life.powers.get('panel')!.degrees!;
    };
    // The sun goes from 0 on the left at six to 180 on the right at six in the evening.
    expect(Math.abs(turned(8) - 30)).toBeLessThan(12);
    expect(Math.abs(turned(16) - 150)).toBeLessThan(12);
  });

  const LIFT = { u: UNO, m: 'pololu/1094-micro-gearmotor-298-1', d: 'adafruit/drv8833-breakout', bat: 'generic/battery-aa-4', b1: 'generic/push-button-6mm', b2: 'generic/push-button-6mm', b3: 'generic/push-button-6mm', r1: 'generic/reed-switch', r2: 'generic/reed-switch', r3: 'generic/reed-switch' };
  const LIFT_WIRES = `bat.+ d.VM, bat.- d.GND, d.GND u.GND1, u.D5 d.AIN1, u.D6 d.AIN2, u.D7 d.SLP, d.AOUT1 m.M1, d.AOUT2 m.M2,
    u.D2 b1.1, b1.3 u.GND2, u.D3 b2.1, b2.3 u.GND2, u.D4 b3.1, b3.3 u.GND2, u.D8 r1.1, r1.2 u.GND3, u.D9 r2.1, r2.2 u.GND3, u.D10 r3.1, r3.2 u.GND3`;
  /** \`rest\`: what the two pins of the driver are while the cab should stand. */
  const lift = (rest: 'HIGH' | 'LOW') => `int calls = 0, here = 0;
unsigned long since = 0;
void setup() { for (int i = 0; i < 3; i++) { pinMode(2 + i, INPUT_PULLUP); pinMode(8 + i, INPUT_PULLUP); } for (int i = 5; i < 8; i++) pinMode(i, OUTPUT); digitalWrite(7, HIGH); }
void stop() { digitalWrite(5, ${rest}); digitalWrite(6, ${rest}); }
void loop() {
  int at = -1;
  for (int i = 0; i < 3; i++) { if (!digitalRead(2 + i)) calls |= 1 << i; if (!digitalRead(8 + i)) { at = i; here = i; } }
  if (at >= 0 && (calls & (1 << at))) { calls &= ~(1 << at); stop(); since = millis(); }
  if (millis() - since < 2500) return;
  int to = -1;
  for (int i = 0; i < 3; i++) if (calls & (1 << i)) { to = i; break; }
  if (to < 0 || to == here) stop();
  else { digitalWrite(5, to > here); digitalWrite(6, to < here); }
}`;
  it('carries three people with a motor that brakes at the magnets', () => {
    const life = live(desk({ place: 'lift' }, LIFT, LIFT_WIRES), lift('HIGH'), 60, plan([0.5, 'up'], [4, 'down'], [8, 'middle']));
    expect([fact(life, 'People carried'), fact(life, 'People waiting'), life.model.story]).toEqual([3, 0, []]);
  });

  it('rings a bell in MicroPython', () => {
    const code = `from machine import Pin, PWM
import time
button = Pin(14, Pin.IN, Pin.PULL_UP)
bell = PWM(Pin(25), freq=880, duty=0)
while True:
    if not button.value():
        for hertz in (880, 660):
            bell.freq(hertz)
            bell.duty(512)
            time.sleep_ms(300)
        bell.duty(0)
    time.sleep_ms(20)
`;
    const life = live(desk({ place: 'doorbell' }, { e: 'espressif/esp32-devkitc-v4', b: 'generic/push-button-6mm', z: 'generic/buzzer-passive' }, 'e.GPIO14 b.1, b.3 e.GND1, e.GPIO25 z.+, z.- e.GND2'), code, 14, plan([1, 'visitor']), 'python');
    expect([fact(life, 'Times the bell was pressed'), fact(life, 'Let in'), fact(life, 'Left unheard')]).toEqual([1, 1, 0]);
  });

  it('shuts the gas with a servo once that has the job of the valve', () => {
    const parts = { u: UNO, g: 'generic/mq-2-module', s: 'towerpro/sg90', z: 'generic/buzzer-active' };
    const wires = 'u.5V g.VCC, u.GND1 g.GND, u.A0 g.AO, u.5V s.VCC, u.GND2 s.GND, u.D9 s.Signal, u.D8 z.+, z.- u.GND3';
    const code = `#include <Servo.h>
Servo valve; int start = 0; bool shut = false;
void setup() { pinMode(8, OUTPUT); valve.attach(9); valve.write(90); delay(3000); start = analogRead(A0); }
void loop() {
  if (analogRead(A0) > start + 80) shut = true;
  valve.write(shut ? 0 : 90);
  digitalWrite(8, shut);
  delay(100);
}`;
    const gas = (scene: Scene) => fact(live(desk(scene, parts, wires), code, 20, plan([5, 'leak'])), 'Smoke and gas') as number;
    expect(gas({ place: 'kitchen' })).toBeGreaterThan(2500);
    expect(gas({ place: 'kitchen', jobs: { valve: { uid: 's' }, window: null } })).toBeLessThan(1000);
  });
});
