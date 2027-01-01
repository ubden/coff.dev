import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import type { Item } from '@coff/catalog';
import { solveCircuit, type AllHands, type Items, type Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { readArrival } from '../src/arrive.ts';
import { readNumber } from '../src/number.ts';
import { parseRoute, routeHash, type Route } from '../src/route.ts';
import { pinsToSet, powerSource, withContact, withPin } from '../src/power.ts';
import { SampleSource } from '../src/sample.ts';
import * as texts from '../src/texts.ts';

describe('texts of the interface', () => {
  const all: { tr: string; en: string }[] = [];
  const walk = (x: unknown): void => {
    if (!x || typeof x !== 'object' || x instanceof RegExp) return;
    if ('tr' in x && 'en' in x) all.push(x as { tr: string; en: string });
    else Object.values(x).forEach(walk);
  };
  walk({ ...texts });

  it('exist in both languages', () => {
    expect(all.length).toBeGreaterThan(80);
    expect(all.filter((t) => !t.tr.trim() || !t.en.trim())).toEqual([]);
  });

  it('are not Turkish in the English column', () => {
    expect(all.filter((t) => t.en !== 'Türkçe' && /[ğşıİçöü]/.test(t.en))).toEqual([]);
  });
});

describe('addresses', () => {
  const routes: Route[] = [
    { screen: 'compare', ids: [] },
    { screen: 'compare', ids: ['arduino/uno-r3', 'raspberry-pi/4-model-b'] },
    { screen: 'tools' },
    { screen: 'tools', id: 'led' },
    { screen: 'home' },
    { screen: 'desk' },
    { screen: 'parts' },
    { screen: 'item', id: 'arduino/uno-r3' },
    { screen: 'live', id: 'ball-game' },
    { screen: 'faults', query: 'rst:0x10 & "ğ" #1?' },
    { screen: 'lessons' },
    { screen: 'lessons', id: 'first-light' },
    { screen: 'lessons', search: 'topic=light&part=generic/led-5mm&page=2' },
    { screen: 'kits' },
    { screen: 'kits', id: 'starter' },
    { screen: 'about' },
  ];
  it.each(routes)('come back the same: $screen', (r) => expect(parseRoute(routeHash(r))).toEqual(r));
  it('know the list of examples by its first name', () => {
    expect(parseRoute('#/lessons')).toEqual({ screen: 'lessons' });
    expect(parseRoute('#/lessons/first-light')).toEqual({ screen: 'lessons', id: 'first-light' });
    expect(routeHash(parseRoute('#/lessons?topic=light'))).toBe('#/examples?topic=light');
  });
  it('fall back to the start page', () => {
    expect(parseRoute('#/nowhere')).toEqual({ screen: 'home' });
    expect(parseRoute('')).toEqual({ screen: 'home' });
    expect(parseRoute('#/parts/%')).toEqual({ screen: 'home' });
  });
  it('can hold half a character', () => {
    expect(parseRoute(routeHash({ screen: 'faults', query: 'a\ud83d' }))).toEqual({ screen: 'faults', query: 'a' });
    expect(parseRoute(routeHash({ screen: 'faults', query: '\u{1f600}' }))).toEqual({ screen: 'faults', query: '\u{1f600}' });
  });
});

describe('sample values', () => {
  const read = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
  const board = read('boards/espressif/esp32-devkitc-v4/board.json');
  const items: Items = new Map([[board.id, board]]);
  const project: Project = { format: 1, name: '', items: [{ uid: 'b', item: board.id, at: [0, 0], rot: 0 }], wires: [] };

  it('always say that they are samples', () => expect(new SampleSource().kind).toBe('sample'));

  it('leave pins alone that must not be used', () => {
    const live = new SampleSource();
    live.show(project, items);
    const risky = board.pins.filter((p) => p.notes?.some((n) => n.level === 'danger')).map((p) => p.id);
    expect(risky.length).toBeGreaterThan(0);
    expect(risky.filter((id) => live.read('b', id)?.on !== undefined)).toEqual([]);
  });

  it('keep analog values inside what the pin can take', () => {
    const live = new SampleSource();
    live.show(project, items);
    const volts = board.pins.flatMap((p) => live.read('b', p.id)?.volts ?? []);
    expect(volts.length).toBe(2);
    expect(Math.max(...volts)).toBeLessThanOrEqual(3.3);
  });
});

describe('power on', () => {
  const read = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
  const uno = read('boards/arduino/uno-r3/board.json');
  const button = read('parts/generic/push-button-6mm/part.json');
  const items: Items = new Map([uno, button].map((i) => [i.id, i]));
  const project: Project = {
    format: 1,
    name: '',
    items: [{ uid: 'u', item: uno.id, at: [0, 0], rot: 0 }, { uid: 'b', item: button.id, at: [100, 0], rot: 0 }],
    wires: [{ id: 'w1', from: ['u', 'D2'], to: ['b', '1'], color: 'green' }, { id: 'w2', from: ['b', '4'], to: ['u', uno.pins.find((p) => p.kind === 'ground')!.id], color: 'black' }],
  };
  const live = (hands: AllHands) => powerSource(project, items, hands, solveCircuit(project, items, hands));

  it('offers the pins that do something', () => {
    expect(pinsToSet(uno, (p) => p === 'D2')).toEqual(['D2', 'D13']);
    expect(pinsToSet(read('boards/raspberry-pi/pico/board.json'), () => false)).toEqual(['GP25']);
  });

  it('shows a pressed button', () => {
    let hands: AllHands = withPin(new Map(), 'u', 'D2', 'up');
    expect(live(hands).read('u', 'D2')).toMatchObject({ on: true });
    expect(live(hands).read('b', 'closed')).toEqual({ on: false });
    hands = withContact(hands, 'b', 0, true);
    expect(live(hands).read('u', 'D2')).toMatchObject({ on: false });
    expect(live(hands).read('b', 'closed')).toEqual({ on: true });
    expect(live(hands).wire!('w1')! * 1000).toBeCloseTo(0.111, 2);
    expect(live(withContact(hands, 'b', 0, false)).read('u', 'D2')).toMatchObject({ on: true });
  });

  it('lets a pin without a wire do what was asked of it', () => {
    expect(live(new Map()).read('u', 'D13')).toBeUndefined();
    expect(live(withPin(new Map(), 'u', 'D13', 'high')).read('u', 'D13')).toEqual({ on: true, volts: 5 });
    expect(live(new Map()).read('u', 'power')).toEqual({ on: true });
  });
});

describe('files from outside', () => {
  const zip = (name: string, data: Uint8Array, method: number): Blob => {
    const bytes = new TextEncoder().encode(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(26, bytes.length, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(10, method, true);
    central.setUint32(20, data.length, true);
    central.setUint16(28, bytes.length, true);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(10, 1, true);
    end.setUint32(16, 30 + bytes.length + data.length, true);
    return new Blob([local, bytes, data as Uint8Array<ArrayBuffer>, central, bytes, end]);
  };

  const diagram = '{"version":1,"parts":[{"type":"wokwi-led","id":"ığ"}],"connections":[]}';
  const ours = '{"format":1,"name":"Işık","items":[],"wires":[]}';

  it('are read as they are, and out of an archive', async () => {
    const parts = async (file: Blob) => (await readArrival(file, 'demo.zip')).folder?.diagram.parts.map((p) => p.id);
    expect(await parts(new Blob([diagram]))).toEqual(['ığ']);
    expect(await parts(zip('demo/diagram.json', new TextEncoder().encode(diagram), 0))).toEqual(['ığ']);
    expect(await parts(zip('diagram.json', deflateRawSync(diagram), 8))).toEqual(['ığ']);
    expect((await readArrival(new Blob([`<!doctype html><script type="application/json" id="coff-project">${ours}</script><script>go()</script>`]), 'a.html')).project?.name).toBe('Işık');
    expect((await readArrival(zip('some/lamp.coff', deflateRawSync(ours), 8), 'a.zip')).project?.name).toBe('Işık');
  });

  it('are refused when nothing useful or far too much is inside', async () => {
    await expect(readArrival(zip('sketch.ino', new Uint8Array(3), 0), 'a.zip')).rejects.toThrow();
    await expect(readArrival(new Blob(['PK\u0003\u0004 broken']), 'a.zip')).rejects.toThrow();
    await expect(readArrival(new Blob(['{}']), 'a.json')).rejects.toThrow();
    await expect(readArrival(zip('diagram.json', deflateRawSync(new Uint8Array(20_000_000)), 8), 'a.zip')).rejects.toThrow('too big');
  });
});

describe('a typed number', () => {
  it('may have a comma, a point or a letter for thousands', () => {
    expect(readNumber('4,7')).toBe(4.7);
    expect(readNumber(' 4.7k ')).toBe(4700);
    expect(readNumber('1M')).toBe(1e6);
    expect(readNumber('.5')).toBe(0.5);
    for (const bad of ['', '.', 'abc', '1,2,3', '-5']) expect(readNumber(bad)).toBeUndefined();
  });
});
