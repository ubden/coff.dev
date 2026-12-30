import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import type { Item } from '@coff/catalog';
import type { Items, Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { readText } from '../src/files.ts';
import { readNumber } from '../src/number.ts';
import { parseRoute, routeHash, type Route } from '../src/route.ts';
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
    { screen: 'faults', query: 'rst:0x10 & "ğ" #1?' },
    { screen: 'lessons', id: 'first-light' },
    { screen: 'kits' },
    { screen: 'kits', id: 'starter' },
    { screen: 'about' },
  ];
  it.each(routes)('come back the same: $screen', (r) => expect(parseRoute(routeHash(r))).toEqual(r));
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

  it('are read as text, also out of an archive', async () => {
    const text = '{"parts":[],"connections":[]} ğ';
    expect(await readText(new Blob([text]))).toBe(text);
    expect(await readText(zip('demo/diagram.json', new TextEncoder().encode(text), 0))).toBe(text);
    expect(await readText(zip('diagram.json', deflateRawSync(text), 8))).toBe(text);
    expect(await readText(new Blob(['<!doctype html><script type="application/json" id="coff-project">{"a":1}</script><script>go()</script>']))).toBe('{"a":1}');
  });

  it('are refused when nothing useful or far too much is inside', async () => {
    await expect(readText(zip('sketch.ino', new Uint8Array(3), 0))).rejects.toThrow();
    await expect(readText(new Blob(['PK\u0003\u0004 broken']))).rejects.toThrow();
    await expect(readText(zip('diagram.json', deflateRawSync(new Uint8Array(20_000_000)), 8))).rejects.toThrow('too big');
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
