import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { cablesOf, checkProject, deskBox, feedOf, hasSource, type AllHands, type End, type Items, type Project } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Run } from '../src/run.ts';
import { batteryFor, BATTERIES, SOURCES, sourcesOn, whyOff, withBattery, withFeed } from '../src/sources.ts';

const root = resolve(import.meta.dirname, '../../..');
const load = (id: string): Item => JSON.parse(readFileSync([`boards/${id}/board.json`, `parts/${id}/part.json`].map((f) => resolve(root, f)).find((f) => existsSync(f))!, 'utf8')) as Item;
const itemsOf = (...ids: string[]): Items => new Map(ids.map((id) => [id, load(id)]));
const place = (uid: string, item: string, x = 0, props = {}) => ({ uid, item, at: [x, 0] as [number, number], rot: 0 as const, props });
const wire = (id: string, from: End, to: End) => ({ id, from, to, color: 'green' as const });

const BLINK = `void setup() { pinMode(13, OUTPUT); pinMode(9, OUTPUT); digitalWrite(9, HIGH); Serial.begin(9600); Serial.println("hello"); }
void loop() { digitalWrite(13, HIGH); delay(100); digitalWrite(13, LOW); delay(100); }`;
const items = itemsOf('arduino/uno-r3', 'generic/led-5mm', 'generic/resistor', 'generic/slide-switch', 'generic/battery-9v');
const project: Project = {
  format: 1,
  name: '',
  items: [{ ...place('u', 'arduino/uno-r3'), code: BLINK }, place('r', 'generic/resistor', 90, { ohms: 220 }), place('d', 'generic/led-5mm', 110)],
  wires: [wire('a', ['u', 'D9'], ['r', '1']), wire('b', ['r', '2'], ['d', 'A']), wire('c', ['d', 'K'], ['u', 'GND1'])],
};
const uno = project.items[0]!;

describe('power that comes from somewhere', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  const frames = (n: number) => {
    for (let i = 0; i < n && next; i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
  };

  it('stops the board when its cable is pulled, and starts it again from the beginning', () => {
    const run = new Run(project, items, new Map(), () => undefined);
    frames(30);
    expect(run.source.read('u', 'power')).toEqual({ on: true });
    expect(run.source.wire!('feed:u')).toBeGreaterThan(0.005);
    expect(run.takes('u')).toMatchObject({ feed: 'computer', known: 'chip' });
    run.follow(withFeed(project, 'u', 'none'), items, new Map());
    expect(run.hasPower('u')).toBe(false);
    expect(run.source.read('u', 'power')).toEqual({ on: false });
    expect(run.solved.light('d', 'A') ?? 0).toBeCloseTo(0, 6);
    expect(run.controller('u')).toBeUndefined();
    frames(30);
    run.follow(project, items, new Map());
    const { controller } = run;
    expect(controller.call(run, 'u')!.problem).toBeUndefined();
    frames(30);
    expect(run.solved.light('d', 'A')!).toBeGreaterThan(0.005);
    run.stop();
  });

  it('runs on a battery behind a switch as long as that is on', () => {
    const wired: Project = {
      ...project,
      items: [...project.items, place('b', 'generic/battery-9v', 200), place('s', 'generic/slide-switch', 260)],
      wires: [...project.wires, wire('p', ['b', '+'], ['s', '1']), wire('q', ['s', '2'], ['u', 'VIN']), wire('g', ['b', '-'], ['u', 'GND2'])],
    };
    const hand = (closed: boolean): AllHands => new Map([['s', { closed: closed ? [0] : [] }]]);
    expect(feedOf(wired, items, uno)).toBe('none');
    const run = new Run(wired, items, hand(true), () => undefined);
    frames(20);
    const on = run.hasPower('u');
    run.follow(wired, items, hand(false));
    frames(20);
    // One way of the switch leads to VIN, the other one to nothing.
    expect(new Set([on, run.hasPower('u')])).toEqual(new Set([true, false]));
    const off = on ? run : (run.follow(wired, items, hand(true)), run);
    expect(whyOff(wired, items, uno, (pin) => off.solved.volts('u', pin))).toEqual({ why: 'nothing' });
    run.stop();
  });

  it('says what is missing', () => {
    expect(whyOff(project, items, uno, () => undefined)).toEqual({ why: 'no-cable' });
    const weak: Project = { ...project, items: [...project.items, place('b', 'generic/battery-9v', 200)], wires: [...project.wires, wire('p', ['b', '+'], ['u', 'VIN'])] };
    expect(whyOff(weak, items, uno, () => 4)).toEqual({ why: 'weak', pin: 'VIN', volts: 4, least: 7 });
  });

  it('warns when a board takes more than the port of a computer gives', () => {
    const more = itemsOf('arduino/uno-r3', 'generic/resistor');
    const heavy: Project = { format: 1, name: '', items: [place('u', 'arduino/uno-r3'), place('r', 'generic/resistor', 90, { ohms: 8 })], wires: [wire('a', ['u', '5V'], ['r', '1']), wire('b', ['r', '2'], ['u', 'GND1'])] };
    const kinds = (p: Project) => new Run(p, more, new Map(), () => undefined).solved.overloads.map((o) => o.kind);
    expect(kinds(heavy)).toContain('cable');
    expect(kinds(withFeed(heavy, 'u', 'charger'))).not.toContain('cable');
  });

  it('wires the battery that suits a board', () => {
    expect(batteryFor(items.get('arduino/uno-r3')!)).toEqual({ id: 'generic/battery-9v', pin: 'VIN' });
    expect(batteryFor(load('raspberry-pi/pico'))).toEqual({ id: 'generic/battery-holder-18650', pin: 'VSYS' });
    // This one wants exactly 5 V.
    expect(batteryFor(load('doit/esp32-devkit-v1'))).toBeUndefined();
    const ready = withBattery(withFeed(project, 'u', 'none'), items, uno, 'VIN', items.get('generic/battery-9v')!);
    expect(feedOf(ready, items, ready.items[0]!)).toBe('none');
    expect(sourcesOn(ready, items).map((s) => s.what)).toEqual(['battery']);
    expect(checkProject(ready, items).filter((f) => f.level === 'danger')).toEqual([]);
    const run = new Run(ready, items, new Map(), () => undefined);
    expect(run.hasPower('u')).toBe(true);
    expect(run.takes('u')).toMatchObject({ feed: 'none', pin: 'VIN' });
    run.stop();
  });

  it('knows its sources', () => {
    for (const { id, volts } of BATTERIES) expect(load(id).pins.find((p) => p.kind === 'rail')!.volts).toBe(volts);
    for (const id of SOURCES) {
      const alone: Project = { format: 1, name: '', items: [place('x', id)], wires: [] };
      expect(hasSource(alone, itemsOf(id)), id).toBe(true);
    }
  });
});

describe('the cable on the desk', () => {
  it('leaves the socket and ends at a computer that lies on nothing else', () => {
    const [cable] = cablesOf(project, items);
    const boxes = project.items.map((p) => deskBox(p, items.get(p.item)!));
    const [x, y, w, h] = cable!.source;
    for (const b of boxes) expect(x + w <= b[0] || y + h <= b[1] || x >= b[0] + b[2] || y >= b[1] + b[3]).toBe(true);
    // The socket of an Uno opens to the left.
    expect(cable!.plug[1][0]).toBeLessThan(cable!.plug[0][0] - 15);
    expect(cable!.item.drawing.map((s) => s.use)).toEqual(['cable', 'laptop', 'usb-plug']);
    expect(cablesOf(withFeed(project, 'u', 'none'), items)).toEqual([]);
    expect(cablesOf({ ...project, drive: { place: 'room' } }, items)[0]!.item.drawing[1]!.use).toBe('power-bank');
  });

  it('finds a place at every board, turned any way', () => {
    for (const id of ['raspberry-pi/pico', 'doit/esp32-devkit-v1', 'raspberry-pi/4-model-b', 'bbc/microbit-v2', 'ai-thinker/esp32-cam', 'espressif/esp32-s3-devkitc-1'])
      for (const rot of [0, 90, 180, 270] as const) {
        const alone: Project = { format: 1, name: '', items: [{ uid: 'u', item: id, at: [0, 0], rot }], wires: [] };
        const all = itemsOf(id);
        const [cable] = cablesOf(alone, all);
        const [bx, by, bw, bh] = deskBox(alone.items[0]!, all.get(id)!);
        const [x, y, w, h] = cable!.source;
        expect(x + w <= bx || y + h <= by || x >= bx + bw || y >= by + bh, `${id} ${rot}`).toBe(true);
        expect(cable!.points.every((p) => p.every(Number.isFinite))).toBe(true);
      }
  });
});
