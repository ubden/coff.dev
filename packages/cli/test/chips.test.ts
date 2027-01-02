import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';
import { answerer } from '../src/mcp.ts';
import { Shelf } from '../src/shelf.ts';
import { toolsOf } from '../src/tools.ts';

const folder = mkdtempSync(join(tmpdir(), 'coff-chips-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const answer = answerer(toolsOf(new Shelf(), folder, 'en'), '1.0.0');
const use = (name: string, given: object): { bad: boolean; text: string } => {
  const { result } = answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: given } }) as { result: { isError: boolean; content: { text?: string }[] } };
  return { bad: result.isError, text: result.content.map((c) => c.text ?? '').join('\n') };
};
const coff = async (...words: string[]): Promise<{ code: number; said: string }> => {
  const said: string[] = [];
  const code = await main([...words, '--lang', 'en'], (s) => said.push(s), (s) => said.push(s));
  return { code, said: said.join('\n') };
};

const SENSOR = {
  description: { name: 'Light sensor', pins: ['VCC', 'GND', 'SCL', 'SDA'], controls: [{ id: 'lux', label: 'Light', type: 'range', min: 0, max: 200, start: 40 }, { id: 'fog', label: 'Fog', type: 'switch' }] },
  program: `#include "wokwi-api.h"
#include <stdio.h>
#include <stdlib.h>
typedef struct { uint32_t lux, fog; } chip_state_t;
static bool on_connect(void *user_data, uint32_t address, bool read) { return true; }
static uint8_t on_read(void *user_data) {
  chip_state_t *chip = user_data;
  return attr_read(chip->fog) ? 0 : attr_read(chip->lux);
}
static bool on_write(void *user_data, uint8_t data) { printf("got %d\\n", data); return true; }
void chip_init(void) {
  chip_state_t *chip = malloc(sizeof(chip_state_t));
  chip->lux = attr_init("lux", 40);
  chip->fog = attr_init("fog", 0);
  const i2c_config_t config = { .user_data = chip, .address = 0x31, .scl = pin_init("SCL", INPUT), .sda = pin_init("SDA", INPUT), .connect = on_connect, .read = on_read, .write = on_write };
  i2c_init(&config);
}
`,
};
const SKETCH = `#include <Wire.h>
void setup() { Serial.begin(9600); Wire.begin(); Wire.beginTransmission(0x31); Wire.write(7); Wire.endTransmission(); }
void loop() { Wire.requestFrom(0x31, 1); Serial.println(Wire.read()); delay(100); }`;

describe('a chip of one\'s own without a window', { timeout: 60_000 }, () => {
  it('is written by an assistant, wired and tried', () => {
    const made = use('write_chip', { file: 'a.coff', name: 'light', ...SENSOR });
    expect(made).toMatchObject({ bad: false });
    expect(made.text).toContain('own/light');
    expect(made.text).toContain('I2C: 0x31');
    expect(made.text).toMatch(/lux: Light, 0–200/);
    const built = use('write_circuit', { file: 'a.coff', parts: { uno: { part: 'arduino/uno-r3', program: SKETCH }, eye: 'own/light' }, wires: [['uno.5V', 'eye.VCC'], ['uno.GND', 'eye.GND'], ['uno.A4', 'eye.SDA'], ['uno.A5', 'eye.SCL']] });
    expect(built.text).toContain('found no problem');
    const ran = use('run_circuit', { file: 'a.coff', steps: [{ run: 0.3, said: '40' }, { hold: { eye: { lux: 90 } }, run: 0.3, said: '90' }, { hold: { eye: { lux: 90, fog: 1 } }, run: 0.3, said: '\n0' }] });
    expect(ran.text).toContain('All right');
    expect(ran.text).toMatch(/Log of the chip, eye:\n+got 7/);
    expect(use('run_circuit', { file: 'a.coff', steps: [{ hold: { eye: { lux: 900 } }, run: 0.1 }] }).text).toContain('"lux" goes from 0 to 200');
    expect(use('read_circuit', { file: 'a.coff' }).text).toContain('chip_init');
  });

  it('says what is wrong with it and leaves the file alone', () => {
    const before = readFileSync(join(folder, 'a.coff'), 'utf8');
    expect(use('write_chip', { file: 'a.coff', name: 'light', program: 'void chip_init(void) {\n  int a = b;\n}\n' })).toMatchObject({ bad: true, text: expect.stringContaining('chip.c, line 2') });
    expect(use('write_chip', { file: 'a.coff', name: 'light', description: { name: 'x', pins: ['OUT'] } })).toMatchObject({ bad: true, text: expect.stringMatching(/chip\.json, line \d+: .*GND/) });
    expect(use('write_chip', { file: 'a.coff', name: '../x', ...SENSOR }).bad).toBe(true);
    expect(use('write_chip', { file: 'a.coff', name: 'new', program: '' }).bad).toBe(true);
    expect(use('write_circuit', { file: 'a.coff', parts: { x: 'own/dark' } }).text).toContain('the catalogue has no "own/dark"');
    expect(use('describe_part', { id: 'own/light' })).toMatchObject({ bad: true, text: expect.stringContaining('read_circuit') });
    expect(readFileSync(join(folder, 'a.coff'), 'utf8')).toBe(before);
  });

  it('goes with the circuit through all commands', async () => {
    const file = join(folder, 'a.coff');
    expect(await coff('check', file)).toMatchObject({ code: 0 });
    const ran = await coff('run', file, '--for', '0.3', '--expect', '40');
    expect(ran).toMatchObject({ code: 0, said: expect.stringContaining('Log of the chip, eye:') });
    expect((await coff('tell', file)).said).toContain('A chip I made: light');
    expect((await coff('draw', file, join(folder, 'a.svg'))).code).toBe(0);
    expect(readFileSync(join(folder, 'a.svg'), 'utf8')).toContain('Light sensor');
    // As a folder its files are chips/light/chip.json and chip.c.
    expect((await coff('init', join(folder, 'as-folder'), '--from', file)).code).toBe(0);
    expect(readFileSync(join(folder, 'as-folder', 'chips/light/chip.c'), 'utf8')).toBe(SENSOR.program);
    const opened = await coff('run', join(folder, 'as-folder'), '--for', '0.3', '--expect', '40');
    expect(opened).toMatchObject({ code: 0 });
  });

  it('is reported when it hangs, and the rest goes on', async () => {
    const data = JSON.parse(readFileSync(join(folder, 'a.coff'), 'utf8'));
    data.chips.light.program = '#include "wokwi-api.h"\nvoid chip_init(void) {\n  while (true) {}\n}\n';
    writeFileSync(join(folder, 'b.coff'), JSON.stringify(data));
    const ran = await coff('run', join(folder, 'b.coff'), '--for', '0.3', '--expect=-1');
    expect(ran.code).toBe(1);
    expect(ran.said).toMatch(/eye: its program stopped\. Line 3: /);
    // The log has the words of the chip alone, whatever language the person reads.
    expect(ran.said).not.toContain('Log of the chip');
    data.chips.light.description = '{ "name": "x" }';
    writeFileSync(join(folder, 'c.coff'), JSON.stringify(data));
    expect(await coff('run', join(folder, 'c.coff'))).toMatchObject({ code: 2, said: expect.stringContaining('The description of the chip "light", line 1') });
    delete data.chips;
    writeFileSync(join(folder, 'd.coff'), JSON.stringify(data));
    expect(await coff('check', join(folder, 'd.coff'))).toMatchObject({ code: 2, said: expect.stringContaining('uses chips that are not in the file: light') });
  });

  it('is taken out again', () => {
    expect(use('write_chip', { file: 'a.coff', name: 'light', remove: true }).bad).toBe(false);
    const data = JSON.parse(readFileSync(join(folder, 'a.coff'), 'utf8'));
    expect(data.chips).toBeUndefined();
    expect(data.items).toHaveLength(1);
    expect(data.wires).toHaveLength(0);
  });
});

describe('the model of a maker on the command line', { timeout: 60_000 }, () => {
  const circuit = (program: string) => {
    const file = join(folder, 'model.coff');
    const wires = [['uno', '5V', 'r', '1'], ['r', '2', 'd', 'A'], ['d', 'K', 'uno', 'GND1']].map(([a, b, c, e], i) => ({ id: `w${i}`, from: [a, b], to: [c, e], color: 'red' }));
    const items = [{ uid: 'uno', item: 'arduino/uno-r3', at: [0, 0], rot: 0 }, { uid: 'r', item: 'generic/resistor', at: [90, 0], rot: 0, props: { ohms: 1000 } }, { uid: 'd', item: 'own/d', at: [120, 0], rot: 0 }];
    writeFileSync(file, JSON.stringify({ format: 1, name: '', items, wires, chips: { d: { description: '{"name":"d","model":"DX","pins":["A","K"]}', program } } }));
    return file;
  };

  it('is worked out', async () => {
    const ran = await coff('run', circuit('.model DX D(IS=1e-14)\n'), '--for', '0.1', '--measure', 'd.A');
    expect(ran.code).toBe(0);
    // 0.02585 V * ln(4.3 mA / 1e-14 A), and the volts that the ground wire adds.
    expect(Number(/d\.A: ([\d.]+) V/.exec(ran.said)![1])).toBeCloseTo(0.693, 1);
  });

  it('is named when it is not understood, and never lies there dead without a word', async () => {
    const file = circuit('* one\n.model DX D(IS=1e-14 FANCY=3)\n');
    const checked = await coff('check', file);
    expect(checked.code).toBe(1);
    expect(checked.said).toContain('line 2 of its model is not understood: FANCY is not known here');
    expect(await coff('run', file, '--for', '0.1')).toMatchObject({ code: 1, said: expect.stringContaining('d cannot be worked out. Line 2 of its model: FANCY') });
  });
});
