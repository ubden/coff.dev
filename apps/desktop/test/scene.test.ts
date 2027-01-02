import { type Project } from '@coff/project';
import { SceneLife, siteOf, SITES, skillsOf, workersOf } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { desk, itemOf, itemsOf, live } from './scene.ts';

const UNO = 'arduino/uno-r3';
const skills = (id: string) => [...new Set(skillsOf({ uid: 'x', item: id, at: [0, 0], rot: 0 }, itemOf(id)).map((w) => w.skill))];

describe('what the parts of the catalogue can do in a place', () => {
  it.each([
    ['towerpro/sg90', ['servo']],
    ['generic/stepper-28byj-48', ['motor']],
    ['generic/mini-water-pump', ['pump']],
    ['generic/relay-module-5v-1', ['relay']],
    ['generic/buzzer-passive', ['sound']],
    ['generic/hc-sr04', ['centimetres']],
    ['generic/hc-sr501', ['motion']],
    ['aosong/dht11', ['celsius', 'humidity']],
    ['generic/ldr-5mm', ['lux']],
    ['generic/mq-2-module', ['gas']],
    ['generic/flame-sensor-module', ['flame']],
    ['generic/water-level-sensor', ['water']],
    ['generic/sound-sensor-ky-037', ['loudness']],
    ['generic/rfid-rc522', ['card']],
    ['generic/keypad-4x4', ['keypad']],
    ['generic/push-button-6mm', ['button']],
    ['generic/potentiometer', ['knob']],
    ['generic/reed-switch', ['reed']],
    ['generic/lcd1602-i2c', ['screen']],
    ['generic/max7219-8x8', ['screen']],
    ['generic/tm1637-4-digit', ['screen']],
    ['generic/apa102-strip-8', ['light']],
    ['generic/led-5mm', ['light']],
    ['generic/led-rgb-5mm', ['light']],
    ['generic/resistor', []],
    [UNO, []],
  ])('%s', (id, can) => expect(skills(id)).toEqual(can));

  it('finds three lamps on a traffic light, and a relay for each channel', () => {
    const of = (id: string) => skillsOf({ uid: 'x', item: id, at: [0, 0], rot: 0 }, itemOf(id));
    expect(of('generic/traffic-light-module').map((w) => [w.no, w.tone])).toEqual(expect.arrayContaining([[expect.any(Number), 'red'], [expect.any(Number), 'yellow'], [expect.any(Number), 'green']]));
    expect(of('generic/relay-module-5v-4').map((w) => w.no ?? 0)).toEqual([0, 1, 2, 3]);
  });

  it('gives a relay that already switches a pump no second job', () => {
    const project = desk({ place: 'tank' }, { u: UNO, r: 'generic/relay-module-5v-1', p: 'generic/mini-water-pump', b: 'generic/battery-aa-4' }, 'u.5V r.DC+, u.GND1 r.DC-, u.D7 r.IN, b.+ r.COM, r.NO p.+, p.- b.-');
    const items = itemsOf(project);
    expect(workersOf(project, items).find((w) => w.skill === 'relay')?.busy).toBe(true);
    const life = new SceneLife(project, items);
    expect([...life.crew].map(([job, w]) => [job, w.uid])).toEqual([['pump', 'p']]);
    // Without the pump the relay itself is what switches it.
    const less: Project = { ...project, items: project.items.filter((i) => i.uid !== 'p'), wires: project.wires.slice(0, 3) };
    expect([...new SceneLife(less, items).crew].map(([job, w]) => [job, w.uid])).toEqual([['pump', 'r']]);
  });
});

const GARAGE = { u: UNO, s: 'towerpro/sg90', f: 'generic/hc-sr04' };
const GARAGE_WIRES = 'u.5V s.VCC, u.GND1 s.GND, u.D9 s.Signal, u.5V f.VCC, u.GND2 f.GND, u.D2 f.Trig, u.D3 f.Echo';
const GARAGE_CODE = `#include <Servo.h>
Servo door;
long cm() {
  digitalWrite(2, LOW); delayMicroseconds(2);
  digitalWrite(2, HIGH); delayMicroseconds(10);
  digitalWrite(2, LOW);
  return pulseIn(3, HIGH, 20000) / 58;
}
void setup() { pinMode(2, OUTPUT); pinMode(3, INPUT); door.attach(9); door.write(0); }
void loop() { door.write(cm() < 9 ? 90 : 0); delay(60); }`;

describe('a circuit in a place', () => {
  it('opens the garage for the car that comes, and not before', () => {
    const open: number[] = [];
    const life = live(desk({ place: 'garage' }, GARAGE, GARAGE_WIRES), GARAGE_CODE, 6, ({ life, bench }) => {
      if (bench.time > 1.5 && bench.time < 1.51) life.model.act('come');
      if (bench.time < 1.5) open.push(life.model.facts()[0]!.value as number);
    });
    expect(Math.max(...open)).toBeLessThan(1);
    expect(life.model.figure('car').x).toBeGreaterThan(400);
  });

  it('moves the car when somebody moves the slider of the sensor, and the slider when the car moves', () => {
    const shown: number[] = [];
    let turns = 0;
    const life = live(desk({ place: 'garage' }, GARAGE, GARAGE_WIRES), GARAGE_CODE, 2, ({ life, push, bench }) => {
      if (!turns++) shown.push(life.readings.get('f')!.sense!.centimetres!);
      if (bench.time > 1 && life.model.figure('car').x < 200) push('f', 'centimetres', 5);
      shown.push(life.readings.get('f')!.sense!.centimetres!);
    });
    expect(life.pushes('f', 'centimetres')).toBe(true);
    expect([shown[0], shown.at(-1)]).toEqual([11, 4.7]);
    expect(life.model.facts()[0]!.value).toBe(100);
  });

  it('fills a tank up to the float, and the pump takes its water from a battery behind a relay', () => {
    const project = desk({ place: 'tank' }, { u: UNO, r: 'generic/relay-module-5v-1', p: 'generic/mini-water-pump', b: 'generic/battery-aa-4', hi: 'generic/reed-switch', lo: 'generic/reed-switch' }, 'u.5V r.DC+, u.GND1 r.DC-, u.D7 r.IN, b.+ r.COM, r.NO p.+, p.- b.-, hi.1 u.D2, hi.2 u.GND2, lo.1 u.D3, lo.2 u.GND3');
    const code = (until: string) => `void setup() { pinMode(7, OUTPUT); pinMode(2, INPUT_PULLUP); pinMode(3, INPUT_PULLUP); }
void loop() { digitalWrite(7, ${until} ? HIGH : LOW); delay(20); }`;
    const spilled = (life: SceneLife) => life.model.facts().find((f) => f.name.en === 'Water that ran over')!.value;
    const level = (life: SceneLife) => life.model.facts()[0]!.value as number;
    const good = live(project, code('digitalRead(2) == HIGH'), 45);
    expect(good.crew.get('high')?.uid).toBe('hi');
    expect(spilled(good)).toBe(0);
    expect(level(good)).toBeGreaterThan(90);
    // A program that looks at the lower float only lets it run dry or over, never stops in time.
    const bad = live(project, code('true'), 60);
    expect(spilled(bad)).toBeGreaterThan(0);
  });

  it('sees the lights that a chip switches, with their color', () => {
    const project = desk({ place: 'street' }, { u: UNO, l: 'generic/apa102-strip-8' }, 'u.5V l.5V, u.GND1 l.GND, u.D6 l.DI, u.D5 l.CI');
    const code = `void out(byte b) { shiftOut(6, 5, MSBFIRST, b); }
void setup() { pinMode(5, OUTPUT); pinMode(6, OUTPUT); }
void loop() {
  for (int i = 0; i < 4; i++) out(0);
  for (int i = 0; i < 8; i++) { out(0xFF); out(0); out(0); out(i < 3 ? 255 : 0); }
  for (int i = 0; i < 4; i++) out(0xFF);
  delay(50);
}`;
    const life = live(project, code, 0.5);
    const [job] = [...life.crew.keys()];
    expect(life.powers.get(job!)).toEqual({ share: 1, color: 0xff0000 });
  });

  it('does the same again on every start', () => {
    const once = () => {
      const all: unknown[] = [];
      live(desk({ place: 'garage', alone: true }, GARAGE, GARAGE_WIRES), GARAGE_CODE, 4, ({ life }) => all.push(life.model.facts().map((f) => f.value)));
      return JSON.stringify(all);
    };
    expect(once()).toBe(once());
  });

  it('has a job for a sensor in each place', () => {
    for (const site of SITES) expect(siteOf(site.id).jobs.some((j) => !['light', 'screen', 'sound', 'servo', 'motor', 'relay', 'pump', 'fan', 'coil'].includes(j.takes[0]!))).toBe(true);
  });
});
