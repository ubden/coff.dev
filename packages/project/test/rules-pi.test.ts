import { describe, expect, test } from 'vitest';
import { checkProject } from '../src/index.ts';
import { build } from './desk.ts';

/** A Raspberry Pi has pins that survive 3.3 V, give little current and measure nothing. */

const PI3 = 'raspberry-pi/3-model-b';
const PI4 = 'raspberry-pi/4-model-b';
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const found = (parts: Parameters<typeof build>[0], wires: string[]) => {
  const { project, items } = build(parts, wires);
  return checkProject(project, items);
};
const about = (rule: string, ...on: Parameters<typeof found>) => found(...on).find((f) => f.rule === rule);

describe('a Raspberry Pi', () => {
  test('5 V on a pin is a danger', () => {
    expect(about('too-many-volts', { u: PI4 }, ['u:5V_1 u:GPIO17'])?.level).toBe('danger');
    const sonar = { u: PI4, s: 'generic/hc-sr04', a: ohms(1000), b: ohms(2000) };
    const wires = ['u:5V_1 s:VCC', 'u:GND1 s:GND', 'u:GPIO23 s:Trig'];
    expect(about('too-many-volts', sonar, [...wires, 's:Echo u:GPIO24'])).toMatchObject({ level: 'danger', text: { en: expect.stringContaining('3.3 V') } });
    // 5 V over 1 kΩ and 2 kΩ leave 3.3 V.
    expect(found(sonar, [...wires, 's:Echo a:1', 'a:2 u:GPIO24', 'a:2 b:1', 'b:2 u:GND2'])).toEqual([]);
  });

  test('8 mA are fine for one pin of a Pi 3, more is a warning, and more than 16 mA a danger', () => {
    const led = (r: number) => found({ u: PI3, r: ohms(r), l: 'generic/led-5mm' }, ['u:GPIO17 r:1', 'r:2 l:A', 'l:K u:GND1']).map((f) => [f.rule, f.level]);
    expect(led(330)).toEqual([]);
    expect(led(120)).toEqual([['pin-current', 'caution']]);
    expect(led(68)).toContainEqual(['pin-current', 'danger']);
  });

  test('all pins together carry 50 mA', () => {
    const row = (count: number) => {
      const parts: Parameters<typeof build>[0] = { u: PI3 };
      const wires: string[] = [];
      for (let i = 0; i < count; i++) {
        parts[`r${i}`] = ohms(220);
        parts[`l${i}`] = 'generic/led-5mm';
        wires.push(`u:GPIO${4 + i} r${i}:1`, `r${i}:2 l${i}:A`, `l${i}:K u:GND1`);
      }
      return about('board-current', parts, wires);
    };
    expect(row(6)).toBeUndefined();
    expect(row(12)).toMatchObject({ level: 'caution', text: { tr: expect.stringContaining('50 mA'), en: expect.stringContaining('50 mA') } });
  });

  test('a potentiometer on a pin gets the name of a chip that measures', () => {
    const pot = (board: string, pin: string, plus: string, ground: string) => about('not-analog', { u: board, p: 'generic/potentiometer' }, [`u:${plus} p:1`, `u:${ground} p:3`, `p:2 u:${pin}`]);
    const pi = pot(PI4, 'GPIO17', '3V3_1', 'GND1')!;
    expect(pi.text.en).toContain('MCP3008');
    expect(pi.text.tr).toContain('MCP3008');
    expect(pot('arduino/uno-r3', 'D2', '5V', 'GND1')!.text.en).toContain('Choose an analog pin');
    expect(pot('arduino/uno-r3', 'A0', '5V', 'GND1')).toBeUndefined();
  });
});
