import type { Item } from '@coff/catalog';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fromWokwi, pluggedHoles, readWokwi, wokwiItems, wokwiPin, type WokwiDiagram } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const items = new Map<string, Item>();
for (const kind of ['boards', 'parts'] as const)
  for (const brand of readdirSync(resolve(root, kind)))
    for (const model of readdirSync(resolve(root, kind, brand)))
      try {
        items.set(`${brand}/${model}`, JSON.parse(readFileSync(resolve(root, kind, brand, model, kind === 'boards' ? 'board.json' : 'part.json'), 'utf8')) as Item);
      } catch {
        // A folder somebody is still working on.
      }

const open = (parts: unknown[], connections: unknown[]) => fromWokwi(readWokwi(JSON.stringify({ version: 1, parts, connections }))!, items, 'test');
const part = (id: string, type: string, more = {}) => ({ id, type, left: 0, top: 0, attrs: {}, ...more });

describe('circuits from Wokwi', () => {
  it('only takes files that are diagrams', () => {
    expect(readWokwi('nonsense')).toBeUndefined();
    expect(readWokwi('{"format":1,"items":[],"wires":[]}')).toBeUndefined();
    expect(readWokwi('null')).toBeUndefined();
    expect(readWokwi('{"parts":[null,{"id":1}],"connections":[["a:1"],7]}')).toEqual({ parts: [], connections: [] });
  });

  it('knows the pins of the common boards by their Wokwi names', () => {
    const boards: Record<string, string> = {
      'arduino/uno-r3': 'AREF GND.1 13 12 11 10 9 8 7 6 5 4 3 2 1 0 IOREF RESET 3.3V 5V GND.2 GND.3 VIN A0 A1 A2 A3 A4 A5',
      'arduino/mega-2560-rev3': 'SCL SDA AREF GND.1 13 0 14 21 5V.1 5V.2 22 53 GND.4 3.3V 5V VIN A0 A15',
      'arduino/nano': '12 2 GND.2 RESET.2 0 1 13 3.3V AREF A0 A7 5V RESET GND.1 VIN',
      'espressif/esp32-devkitc-v4': '3V3 EN VP VN 34 35 32 33 25 26 27 14 12 GND.1 13 5V GND.2 23 22 TX RX 21 GND.3 19 18 5 17 16 4 0 2 15',
      'espressif/esp32-s3-devkitc-1': '3V3.1 3V3.2 RST 4 5 21 5V GND.1 GND.4 TX RX 48',
      'raspberry-pi/pico': 'GP0 GP28 GND.1 GND.8 3V3 3V3_EN VBUS VSYS RUN',
    };
    for (const [id, names] of Object.entries(boards)) {
      const found = names.split(' ').map((n) => wokwiPin(items.get(id)!, n));
      expect(names.split(' ').filter((_, i) => found[i] === undefined), id).toEqual([]);
      expect(new Set(found).size, id).toBe(found.length);
    }
    expect(wokwiPin(items.get('arduino/uno-r3')!, '13')).toBe('D13');
    expect(wokwiPin(items.get('espressif/esp32-devkitc-v4')!, 'VP')).toBe('GPIO36');
    expect(wokwiPin(items.get('arduino/uno-r3')!, 'nothing')).toBeUndefined();
  });

  it('brings parts, values, names and wire colours along', () => {
    const { project, unknown, lost } = open(
      [part('uno', 'wokwi-arduino-uno'), part('led1', 'wokwi-led', { left: 400, attrs: { color: '#00ff00', label: 'Status' } }), part('r1', 'wokwi-resistor', { left: 400, top: 200, attrs: { value: '4.7k' } }), part('x', 'board-bmp180')],
      [['uno:13', 'r1:1', 'green', ['v10']], ['r1:2', 'led1:A', '#8f4814', []], ['led1:C', 'uno:GND.1', '', []], ['x:SDA', 'uno:A4', 'blue', []], ['uno:TX', '$serialMonitor:RX', '', []]],
    );
    expect(project.items.map((i) => i.item)).toEqual(['arduino/uno-r3', 'generic/led-5mm', 'generic/resistor']);
    expect(project.items[1]).toMatchObject({ name: 'Status', props: { color: 'green' } });
    expect(project.items[2]!.props).toEqual({ ohms: 4700 });
    expect(project.wires.map((w) => [w.from[1], w.to[1], w.color])).toEqual([['D13', '1', 'green'], ['2', 'A', 'orange'], ['K', 'GND1', 'black']]);
    expect(unknown).toEqual(['board-bmp180']);
    expect(lost).toBe(1);
  });

  it('keeps the key of the keyboard that presses a button', () => {
    const { project } = open([part('b', 'wokwi-pushbutton', { attrs: { key: 'A' } }), part('c', 'wokwi-pushbutton'), part('k', 'wokwi-membrane-keypad', { attrs: { key: '1' } })], []);
    expect(project.items.map((i) => i.keys)).toEqual([{ 'press:0': 'a' }, undefined, undefined]);
  });

  it('keeps a button calm that has no bounce there', () => {
    const { project } = open([part('b', 'wokwi-pushbutton', { attrs: { bounce: '0' } }), part('c', 'wokwi-pushbutton')], []);
    expect(project.items.map((i) => i.props)).toEqual([{ bounce: 'no' }, undefined]);
  });

  it('puts legs into the holes they were in', () => {
    const { project } = open(
      [part('bb', 'wokwi-breadboard-half'), part('led', 'wokwi-led', { left: 100, top: 30 })],
      [['led:A', 'bb:11t.e', '', ['$bb']], ['led:C', 'bb:10t.e', '', ['$bb']]],
    );
    const [board, led] = project.items;
    expect(new Map(pluggedHoles(led!, items.get(led!.item)!, board!, items.get(board!.item)!))).toEqual(new Map([['A', 'f11'], ['K', 'f10']]));
    expect(project.wires).toEqual([]);
  });

  it('knows the three sizes of breadboards', () => {
    const { project, lost } = open(
      ['wokwi-breadboard', 'wokwi-breadboard-half', 'wokwi-breadboard-mini'].map((type, i) => part(`b${i}`, type, { left: i * 700 })),
      [['b0:1t.a', 'b1:1b.j', 'red', []], ['b1:30t.e', 'b2:17b.f', 'black', []]],
    );
    expect(lost).toBe(0);
    expect(project.items.map((i) => i.item)).toEqual(['generic/breadboard-830', 'generic/breadboard-400', 'generic/breadboard-170']);
    expect(project.wires.map((w) => [w.from[1], w.to[1]])).toEqual([['j1', 'a1'], ['f30', 'e17']]);
  });

  it('uses wires where our part has another size', () => {
    const { project } = open(
      [part('bb', 'wokwi-breadboard-half'), part('r', 'wokwi-resistor')],
      [['r:1', 'bb:3t.c', '', ['$bb']], ['r:2', 'bb:17t.c', '', ['$bb']]],
    );
    expect(project.wires.map((w) => w.to[1])).toEqual(['h3', 'h17']);
  });

  it('follows knots and supply flags to a real pin', () => {
    const { project, lost, unknown } = open(
      [part('uno', 'wokwi-arduino-uno'), part('j', 'wokwi-junction'), part('g', 'wokwi-gnd'), part('a', 'wokwi-resistor', { left: 500 }), part('b', 'wokwi-resistor', { left: 500, top: 100 })],
      [['a:1', 'j:J', 'red', []], ['j:J', 'uno:5V', 'red', []], ['b:1', 'j:J', 'red', []], ['b:2', 'g:GND', 'black', []]],
    );
    expect(lost).toBe(0);
    expect(unknown).toEqual([]);
    const ends = project.wires.map((w) => [w.from.join('.'), w.to.join('.')]);
    // Three ends meet in the knot, so two wires join them.
    expect(ends).toHaveLength(3);
    expect(ends.flat()).toContain('i1.5V');
    expect(ends.flat().some((e) => /^i1\.GND/.test(e))).toBe(true);
  });

  it('lets nothing cover anything else', () => {
    const { project } = open([part('a', 'wokwi-arduino-uno'), part('b', 'wokwi-lcd1602', { attrs: { pins: 'i2c' } }), part('c', 'wokwi-servo')], []);
    const box = (i: number) => {
      const p = project.items[i]!;
      const [w, h] = items.get(p.item)!.size;
      return p.rot % 180 ? [p.at[0] + (w - h) / 2, p.at[1] + (h - w) / 2, h, w] : [p.at[0], p.at[1], w, h];
    };
    for (const [i, k] of [[0, 1], [0, 2], [1, 2]] as const) {
      const [a, b] = [box(i), box(k)] as [number[], number[]];
      expect(a[0]! >= b[0]! + b[2]! || b[0]! >= a[0]! + a[2]! || a[1]! >= b[1]! + b[3]! || b[1]! >= a[1]! + a[3]!).toBe(true);
    }
  });

  it('names items that are in the catalogue, or are left out as unknown', () => {
    const d: WokwiDiagram = { parts: [part('a', 'wokwi-lcd2004'), part('b', 'constructor')], connections: [] };
    expect(wokwiItems(d)).toEqual([]);
    expect(fromWokwi(d, items).unknown).toEqual(['wokwi-lcd2004', 'constructor']);
  });
});
