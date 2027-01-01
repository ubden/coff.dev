import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isOwn, type Item } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import { PLACES } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import type { Entry } from 'virtual:catalogue';
import { exampleOf, type Example } from '../src/example.ts';
import { FACETS, findLessons, levelOf, listed, MACHINES, sortLessons, topicsOf, type Wanted } from '../src/find-lessons.ts';
import { EMPTY, isFiltered, pageNumbers, pagesOf, readView, withPer, withPick, writeView, type View } from '../src/lesson-pages.ts';

const root = resolve(import.meta.dirname, '../../..');
const lessons = readdirSync(resolve(root, 'content/lessons')).map((f) => JSON.parse(readFileSync(resolve(root, 'content/lessons', f), 'utf8')) as Lesson);
const entries = new Map<string, Entry>();
const know = (item: string) => {
  // A chip that somebody described is in no catalogue.
  if (entries.has(item) || isOwn(item)) return;
  const file = [`boards/${item}/board.json`, `parts/${item}/part.json`].map((f) => resolve(root, f)).find(existsSync)!;
  entries.set(item, { state: 'checked', ...(JSON.parse(readFileSync(file, 'utf8')) as Item) } as unknown as Entry);
};
for (const { item } of lessons.flatMap((l) => l.project.items)) know(item);
const all = lessons.map((l) => listed(exampleOf(l), entries)).sort((a, b) => a.order - b.order);
const find = (wanted: Partial<Wanted>, lang: 'tr' | 'en' = 'en') => findLessons(all, { query: '', ...wanted }, entries, lang);
const found = (wanted: Partial<Wanted>, lang: 'tr' | 'en' = 'en') => find(wanted, lang).hits.map((l) => l.id);
const of = (id: string) => all.find((l) => l.id === id)!;

describe('the short form of a lesson', () => {
  it('has the parts once, the libraries and the lines that do something', () => {
    const e = exampleOf(lessons.find((l) => l.id === 'pico-dice')!);
    expect(e).toMatchObject({ language: 'python', libraries: expect.arrayContaining(['machine', 'random', 'ssd1306']) });
    expect(new Set(e.parts).size).toBe(e.parts.length);
    const code = 'void setup() {}\n\n// only words\nvoid loop() {\n}\n';
    const small = exampleOf({ ...lessons.find((l) => l.id === 'first-light')!, code: { tr: code, en: code }, topic: 'power', added: '2027-01-15' });
    expect(small).toMatchObject({ lines: 2, language: 'arduino', topic: 'power', added: '2027-01-15' });
    expect(exampleOf(lessons.find((l) => l.id === 'battery-light')!)).not.toHaveProperty('language');
  });
  it('stays small enough for a thousand of them', () => expect(JSON.stringify(all).length / all.length).toBeLessThan(1100));
});

describe('what an example is about', () => {
  it('works out the subjects, the main one first', () => {
    const topics = Object.fromEntries(['battery-light', 'first-light', 'night-light', 'weather', 'phone-lamp', 'servo', 'alarm', 'heart', 'robot-line', 'robot-belt', 'robot-phone'].map((id) => [id, of(id).topics]));
    expect(topics).toEqual({
      'battery-light': ['light', 'power'],
      'first-light': ['light'],
      'night-light': ['sensors', 'light'],
      weather: ['displays', 'sensors'],
      'phone-lamp': ['wireless', 'light'],
      servo: ['motors'],
      alarm: ['sensors', 'sound'],
      heart: ['displays'],
      'robot-line': ['robots', 'sensors'],
      'robot-belt': ['motors', 'sensors'],
      'robot-phone': ['robots', 'wireless'],
    });
  });
  it('knows radios, lights and relays among the modules, and what a board alone is for', () => {
    const e: Example = { ...of('first-light'), libraries: [] };
    const about = (...parts: string[]) => (parts.forEach(know), topicsOf({ ...e, parts: ['arduino/uno-r3', ...parts] }, entries));
    expect(about('generic/hc-05-module')).toEqual(['wireless']);
    expect(about('adafruit/neopixel-ring-16', 'generic/push-button-6mm')).toEqual(['light']);
    expect(about('generic/traffic-light-module')).toEqual(['light']);
    expect(about('generic/relay-module-5v-1')).toEqual(['power']);
    expect(about('generic/rfid-rc522')).toEqual(['sensors']);
    expect(about('generic/push-button-6mm')).toEqual(['sensors']);
    expect(about()).toEqual(['light']);
    const radios = ['WiFi.h', 'ESP8266WiFi.h', 'esp_now.h', 'ArduinoBLE.h', 'NimBLEDevice.h', 'network', 'urequests', 'AsyncMqttClient.h', 'RF24.h', 'LoRa.h'];
    for (const l of radios) expect([l, topicsOf({ ...e, libraries: [l] }, entries)[0]]).toEqual([l, 'wireless']);
    for (const l of ['Wire.h', 'Servo.h', 'math', 'time', 'Preferences.h', 'Adafruit_NeoPixel.h', 'ESP32Servo.h', 'neopixel']) expect([l, topicsOf({ ...e, libraries: [l] }, entries)]).toEqual([l, ['light']]);
  });
  it('believes the file first', () => {
    const e: Example = { ...of('weather') };
    expect(topicsOf({ ...e, topic: 'wireless' }, entries)).toEqual(['wireless', 'displays', 'sensors']);
    expect(topicsOf({ ...e, topic: 'sensors' }, entries)).toEqual(['sensors', 'displays']);
    expect(levelOf({ ...e, level: 'advanced' })).toBe('advanced');
  });
  it('has a subject for everything, and room on every level', () => {
    for (const l of all) expect([l.id, l.topics.length > 0]).toEqual([l.id, true]);
    expect([of('first-light').level, of('weather').level, of('robot-balance').level]).toEqual(['first', 'middle', 'advanced']);
    for (const n of find({}).counts.level.values()) expect(n).toBeGreaterThan(all.length / 20);
  });
  it('knows the floors of the machines', () => {
    const machines = PLACES.filter((p) => p.only?.some((b) => b === 'belt' || b === 'turret' || b === 'plotter')).map((p) => p.id);
    expect([...MACHINES].sort()).toEqual(machines.sort());
  });
});

describe('the search', () => {
  it('finds examples by title, part and library, with or without the marks of the language', () => {
    expect(found({})).toHaveLength(lessons.length);
    expect(found({ query: 'çizgi izleyen' }, 'tr')).toContain('robot-line');
    expect(found({ query: 'CIZGI' }, 'tr')).toContain('robot-line');
    expect(found({ query: 'webserver' })).toContain('robot-phone');
    expect(found({ query: 'mpu gy-521' })).toContain('robot-balance');
    expect(found({ query: 'qqq' })).toEqual([]);
  });
  it('puts what has the word in its title first', () => {
    const order = sortLessons(find({ query: 'servo' }).hits, 'order', 'en', 'servo').map((l) => l.title.en);
    const without = order.findIndex((t) => !/servo/i.test(t));
    expect(order.slice(without).some((t) => /servo/i.test(t))).toBe(false);
  });
});

describe('the filters', () => {
  it('work together', () => {
    const [esp, robots, both] = [found({ board: 'esp' }), found({ robot: 'yes' }), found({ board: 'esp', robot: 'yes' })];
    expect(both).toEqual(esp.filter((id) => robots.includes(id)));
    expect(both.length).toBeGreaterThan(4);
    expect(found({ board: 'none', language: 'arduino' })).toEqual([]);
    expect(found({ part: 'generic/hc-sr04' })).toContain('robot-avoid');
  });
  it('count what every choice would bring while the others stay', () => {
    const wanted = { query: 'light', topic: 'light', level: 'first' };
    const { counts, hits } = find(wanted);
    expect(counts.topic.get('light')).toBe(hits.length);
    for (const f of FACETS) {
      const values = new Set([...counts[f].keys(), 'none', 'avr', 'python', 'long', 'wireless', 'generic/hc-sr04']);
      for (const v of values) expect([f, v, counts[f].get(v) ?? 0]).toEqual([f, v, found({ ...wanted, [f]: v }).length]);
    }
  });
  it('forgive a slip of the finger and say what was searched instead', () => {
    expect(find({ query: 'ultrasnic' })).toMatchObject({ instead: expect.stringMatching(/^ultrasonic$/i) });
    expect(find({ query: 'potansiometre' }, 'tr').hits).toEqual(find({ query: 'potansiyometre' }, 'tr').hits);
    expect(find({ query: 'servo' })).not.toHaveProperty('instead');
    expect(find({ query: 'qwertyuiop' })).toEqual(expect.objectContaining({ hits: [] }));
  });
  it('are quick with a thousand examples', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ ...all[i % all.length]!, id: `e${i}`, order: i }));
    findLessons(many, { query: 'x' }, entries, 'en');
    const start = performance.now();
    findLessons(many, { query: 'light', topic: 'light' }, entries, 'en');
    findLessons(many, { query: 'lihgt' }, entries, 'en');
    expect(performance.now() - start).toBeLessThan(600);
  });
});

it('sorts by day, minutes and name', () => {
  const [a, b, c] = [{ ...of('heart'), added: '2027-01-02' }, { ...of('clock'), added: '2027-01-02' }, of('fan')];
  const ids = (sort: 'order' | 'new' | 'short' | 'name', lang: 'tr' | 'en' = 'en') => sortLessons([a, b, c], sort, lang).map((l) => l.id);
  expect(ids('order')).toEqual(['fan', 'clock', 'heart']);
  expect(ids('new')).toEqual(['heart', 'clock', 'fan']);
  expect(ids('short')).toEqual(['heart', 'clock', 'fan']);
  expect(ids('name')).toEqual([a, b, c].map((l) => [l.title.en, l.id] as const).sort((x, y) => x[0].localeCompare(y[0], 'en')).map(([, id]) => id));
});

describe('the address', () => {
  const full: View = { query: 'ışık & ses', topic: 'light', level: 'first', board: 'avr', language: 'arduino', time: 'short', robot: 'yes', part: 'generic/led-5mm', sort: 'new', per: 48, page: 3 };
  it('says everything that is set, and nothing else', () => {
    expect(writeView(EMPTY)).toBe('');
    expect(writeView({ ...EMPTY, part: 'generic/led-5mm', page: 2 })).toBe('part=generic/led-5mm&page=2');
    expect(readView(writeView(full))).toEqual(full);
    expect(readView('')).toEqual(EMPTY);
    expect(writeView({ ...EMPTY, query: ' a\ud800 b ' })).toBe('q=a+b');
  });
  it('leaves out what it does not know', () => {
    expect(readView('topic=cooking&level=&board=avr&part=../../x&sort=loud&per=1000&page=-2&robot=no')).toEqual({ ...EMPTY, board: 'avr' });
    expect(readView('page=2.5&per=12&q=%F0%9F')).toMatchObject({ page: 1, per: 12 });
  });
  it('goes back to the first page with every other filter', () => {
    expect(withPick(full, 'topic', undefined)).toEqual({ ...full, topic: undefined, page: 1 });
    expect(withPick(full, 'topic', undefined)).not.toHaveProperty('topic');
    expect(withPick(EMPTY, 'level', 'first')).toEqual({ ...EMPTY, level: 'first' });
    expect([isFiltered(EMPTY), isFiltered({ ...EMPTY, sort: 'new', page: 4 }), isFiltered(full)]).toEqual([false, false, true]);
  });
});

describe('the pages', () => {
  it('are as many as needed', () => expect([0, 1, 24, 25, 1000].map((n) => pagesOf(n, 24))).toEqual([1, 1, 1, 2, 42]));
  it('keep the first example in view when there are more or fewer on a page', () => {
    expect(withPer({ ...EMPTY, page: 3 }, 12)).toMatchObject({ per: 12, page: 5 });
    expect(withPer({ ...EMPTY, per: 12, page: 6 }, 48)).toMatchObject({ per: 48, page: 2 });
  });
  it('show seven numbers from eight pages on', () => {
    expect(pageNumbers(2, 3)).toEqual([1, 2, 3]);
    expect(pageNumbers(1, 42)).toEqual([1, 2, 3, 4, 5, null, 42]);
    expect(pageNumbers(4, 42)).toEqual([1, 2, 3, 4, 5, null, 42]);
    expect(pageNumbers(5, 42)).toEqual([1, null, 4, 5, 6, null, 42]);
    expect(pageNumbers(39, 42)).toEqual([1, null, 38, 39, 40, 41, 42]);
    for (let p = 1; p <= 9; p++) expect(pageNumbers(p, 9)).toHaveLength(7);
  });
});
