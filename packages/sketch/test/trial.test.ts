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
    expect(tone).toContain('led is nothing Hz');
    expect(letters).toContain('led shows no letters');
    expect(rest).toEqual([]);
  });

  it('notices what nobody asked about', () => {
    expect(problems([{ run: 0.2, lit: { led: true } }], 10).join()).toMatch(/carries too much/);
    expect(problems([{ run: 0.2 }], 220, 'void setup() {}\nvoid loop() { digitalWrit(8, HIGH); }').join()).toMatch(/Line 2/);
  });
});
