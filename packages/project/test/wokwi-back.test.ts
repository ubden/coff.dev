import type { Item } from '@coff/catalog';
import { runsSketches } from '@coff/sketch';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { chipItem, fromWokwi, fromWokwiFolder, knowsBack, modelChip, readWokwi, readWokwiFolder, spiceFile, toWokwi, type Project } from '../src/index.ts';
import { PINS } from '../src/wokwi-pins.ts';

const root = resolve(import.meta.dirname, '../../..');
const items = new Map<string, Item>();
for (const kind of ['boards', 'parts'] as const)
  for (const brand of readdirSync(resolve(root, kind)))
    for (const model of readdirSync(resolve(root, kind, brand))) {
      const id = `${brand}/${model}`;
      if (knowsBack(id) || kind === 'boards' || id === 'generic/ldr-5mm') items.set(id, JSON.parse(readFileSync(resolve(root, kind, id, kind === 'boards' ? 'board.json' : 'part.json'), 'utf8')) as Item);
    }
const known = [...items.keys()].filter((id) => knowsBack(id));
const alone = (id: string, rot: 0 | 90 | 180 | 270 = 0): Project => ({ format: 1, name: 'x', items: [{ uid: 'a', item: id, at: [25.4, 50.8], rot }], wires: [] });
const diagramOf = (p: Project) => readWokwi(toWokwi(p, items, runsSketches).files.get('diagram.json') as string)!;

describe('the way back to Wokwi', () => {
  it('knows items that exist, and pins that exist there', () => {
    expect(known.length).toBeGreaterThan(90);
    const wrong: string[] = [];
    for (const id of known) {
      const item = items.get(id)!;
      if (item.category === 'breadboard' || id === 'generic/solder-joint' || id === 'generic/load-cell-5kg') continue;
      const type = diagramOf(alone(id)).parts[0]?.type;
      if (type && !PINS[type]) wrong.push(`${id}: no pins for ${type}`);
    }
    expect(wrong).toEqual([]);
  });

  it('gives the same part at the same place, however it is turned', () => {
    const wrong: string[] = [];
    for (const id of known)
      for (const rot of [0, 90, 180, 270] as const) {
        const d = diagramOf(alone(id, rot));
        // A junction is a point, a load cell part of the scale, and a chip without wires has no gate in use.
        if (id === 'generic/solder-joint' || id === 'generic/load-cell-5kg' || !d.parts.length) continue;
        const back = fromWokwi(d, items).project.items[0];
        if (back?.item !== id) wrong.push(`${id}: ${d.parts[0]!.type} became ${back?.item}`);
        else if (back.rot !== rot || Math.hypot(back.at[0] - 25.4, back.at[1] - 50.8) > 0.8) wrong.push(`${id}: ${back.rot}° at ${back.at.join()}, not ${rot}° at 25.4,50.8`);
      }
    expect(wrong).toEqual([]);
  });

  it('takes wires, colours, a breadboard and the program along and names what stays behind', () => {
    const uno = { uid: 'i1', item: 'arduino/uno-r3', at: [0, 100], rot: 0, code: '#include <Servo.h>\n#include <Adafruit_SSD1306.h>\n#include <Wire.h>\nvoid setup() {}\nvoid loop() {}\n', files: [{ name: 'a.h', text: '//' }] } as const;
    const project: Project = {
      format: 1,
      name: 'Lamp',
      items: [
        { ...uno, files: [...uno.files], at: [0, 100] },
        { uid: 'i2', item: 'generic/led-5mm', at: [0, 0], rot: 0, name: 'Lamp', props: { color: 'blue' } },
        { uid: 'i3', item: 'generic/resistor', at: [30, 0], rot: 0, props: { ohms: 330 } },
        { uid: 'i4', item: 'generic/ldr-5mm', at: [60, 0], rot: 0 },
        { uid: 'i5', item: 'texas-instruments/sn74hc08n', at: [90, 0], rot: 0 },
        { uid: 'i6', item: 'espressif/esp32-devkitc-v4', at: [200, 0], rot: 0, code: '// second' },
      ],
      wires: [
        { id: 'w1', from: ['i1', 'D13'], to: ['i3', '1'], color: 'yellow' },
        { id: 'w2', from: ['i3', '2'], to: ['i2', 'A'], color: 'green' },
        { id: 'w3', from: ['i2', 'K'], to: ['i1', 'GND2'], color: 'black' },
        { id: 'w4', from: ['i4', '1'], to: ['i1', 'A0'], color: 'green' },
        { id: 'w5', from: ['i5', '2A'], to: ['i1', 'D2'], color: 'green' },
        { id: 'w6', from: ['i5', '2B'], to: ['i1', 'D3'], color: 'green' },
        { id: 'w7', from: ['i5', '2Y'], to: ['i1', 'D4'], color: 'green' },
        { id: 'w8', from: ['i5', 'VCC'], to: ['i1', '5V'], color: 'red' },
      ],
    };
    const { files, notes } = toWokwi(project, items, runsSketches);
    expect([...files.keys()]).toEqual(['diagram.json', 'sketch.ino', 'a.h', 'esp32devkitcv4/esp32devkitcv4.ino', 'libraries.txt']);
    expect(files.get('libraries.txt')).toBe('Adafruit SSD1306\nServo\n');
    const d = JSON.parse(files.get('diagram.json') as string) as { parts: { id: string; type: string; attrs: object }[]; connections: unknown[][] };
    expect(d.parts.map((p) => [p.id, p.type])).toEqual([['uno', 'wokwi-arduino-uno'], ['lamp1', 'wokwi-led'], ['resistor1', 'wokwi-resistor'], ['and1', 'wokwi-gate-and-2'], ['esp32devkitcv4', 'board-esp32-devkit-c-v4']]);
    expect(d.parts[1]!.attrs).toEqual({ color: 'blue', label: 'Lamp' });
    expect(d.connections).toEqual([
      ['uno:13', 'resistor1:1', 'yellow', []], ['resistor1:2', 'lamp1:A', 'green', []], ['lamp1:C', 'uno:GND.2', 'black', []],
      ['and1:A', 'uno:2', 'green', []], ['and1:B', 'uno:3', 'green', []], ['and1:OUT', 'uno:4', 'green', []],
    ]);
    const words = notes.map((n) => n.en).join('\n');
    for (const w of ['only the program of the first board', '1 wire stayed behind', 'Logic gates are single parts']) expect(words).toContain(w);
    // And it comes back as it was, less what they do not have.
    const folder = readWokwiFolder([...files].map(([name, text]) => ({ name, data: new TextEncoder().encode(text as string) })))!;
    const again = fromWokwiFolder(folder, items, 'Lamp', { runs: runsSketches });
    expect(again.project.items.map((i) => [i.item, i.code?.slice(0, 9)])).toEqual([['arduino/uno-r3', '#include '], ['generic/led-5mm', undefined], ['generic/resistor', undefined], ['texas-instruments/sn74hc08n', undefined], ['espressif/esp32-devkitc-v4', '// second']]);
    expect(again.lost).toBe(0);
  });

  it('takes the program of a board along that does not exist there, and says so', () => {
    const project: Project = { ...alone('arduino/uno-r3'), items: [{ uid: 'p', item: 'raspberry-pi/4-model-b', at: [0, 0], rot: 0, code: 'import helper\n', files: [{ name: 'helper.py', text: 'x = 1\n' }] }, { uid: 'u', item: 'arduino/uno-r3', at: [200, 0], rot: 0, code: 'void setup() {}\nvoid loop() {}\n' }] };
    const { files, notes } = toWokwi(project, items, runsSketches);
    expect([...files.keys()]).toEqual(['diagram.json', 'sketch.ino', 'other-boards/4-model-b/main.py', 'other-boards/4-model-b/helper.py']);
    expect(notes.map((n) => n.en).join('\n')).toContain('in the folder other-boards');
    const folder = readWokwiFolder([...files].map(([name, text]) => ({ name, data: new TextEncoder().encode(text as string) })))!;
    expect(fromWokwiFolder(folder, items, 'x', { runs: runsSketches }).project.items.map((i) => [i.item, i.code?.slice(0, 10), i.files])).toEqual([['arduino/uno-r3', 'void setup', undefined]]);
  });

  it('gives a program for ESP-IDF as the folder that its tools build', () => {
    const app = '#include "led_strip.h"\nvoid app_main(void) {}\n';
    const project: Project = { ...alone('espressif/esp32-devkitc-v4'), items: [{ uid: 'u', item: 'espressif/esp32-devkitc-v4', at: [0, 0], rot: 0, code: app, files: [{ name: 'pins.h', text: '#define LED 2\n' }] }] };
    const { files } = toWokwi(project, items, runsSketches);
    expect([...files.keys()].sort()).toEqual(['CMakeLists.txt', 'diagram.json', 'main/CMakeLists.txt', 'main/idf_component.yml', 'main/main.c', 'main/pins.h']);
    const folder = readWokwiFolder([...files].map(([name, text]) => ({ name, data: new TextEncoder().encode(text as string) })))!;
    expect(fromWokwiFolder(folder, items, 'x', { runs: runsSketches }).project.items[0]).toMatchObject({ item: 'espressif/esp32-devkitc-v4', code: app, files: [{ name: 'CMakeLists.txt' }, { name: 'main/pins.h' }] });
  });

  it('gives a file another name when theirs is called like that', () => {
    const project: Project = { ...alone('arduino/uno-r3'), items: [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code: '// main\n', files: [{ name: 'libraries.txt', text: 'mine' }, { name: 'sketch.ino', text: '// a tab\n' }] }] };
    const { files, notes } = toWokwi(project, items, runsSketches);
    expect([files.get('sketch.ino'), files.get('sketch-2.ino'), files.get('libraries-2.txt')]).toEqual(['// main\n', '// a tab\n', 'mine']);
    expect(notes.map((n) => n.en).join('\n')).toContain('Your file went along as sketch-2.ino');
  });

  it('keeps parts in the holes of a breadboard', () => {
    const d = { parts: [{ id: 'bb', type: 'wokwi-breadboard-half' }, { id: 'l', type: 'wokwi-led' }, { id: 'r', type: 'wokwi-resistor' }], connections: [['l:A', 'bb:10t.d', '', ['$bb']], ['l:C', 'bb:9t.d', '', ['$bb']], ['bb:10t.a', 'bb:tp.3', 'red', []]] } as unknown as Parameters<typeof fromWokwi>[0];
    const project = fromWokwi(d, items).project;
    const back = diagramOf(project);
    const seats = back.connections.filter((c) => (c[3] as string[])[0] === '$bb').map((c) => [c[0], c[1]]);
    expect(seats).toEqual(expect.arrayContaining([['led1:A', 'breadboardhalf1:10t.d'], ['led1:C', 'breadboardhalf1:9t.d']]));
    expect(back.connections).toContainEqual(['breadboardhalf1:10t.a', 'breadboardhalf1:tp.3', 'red', []]);
  });

  it('leaves the model of a maker behind, and says so', () => {
    const chip = modelChip('.model QX NPN(BF=200)', spiceFile('.model QX NPN(BF=200)').found[0]!);
    const { item } = chipItem('qx', chip);
    const project: Project = { ...alone('arduino/uno-r3'), chips: { qx: chip } };
    project.items.push({ uid: 'q', item: 'own/qx', at: [200, 0], rot: 0 });
    const { files, notes } = toWokwi(project, new Map([...items, ['own/qx', item!]]), runsSketches);
    expect([...files.keys()].filter((f) => f.startsWith('qx'))).toEqual([]);
    expect(readWokwi(files.get('diagram.json') as string)!.parts).toHaveLength(1);
    expect(notes.map((n) => n.en).join(' ')).toContain('stayed behind: QX');
  });
});
