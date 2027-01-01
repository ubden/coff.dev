import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { Filming, packFilm, type End, type Items, type Project } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bringFilm, dropFilm, FilmPlay, FILMS_KEPT, filmsOf, forgetFilms, keepFilm, toDrop, type KeptFilm } from '../src/films.ts';
import { Run } from '../src/run.ts';

const load = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
const items: Items = new Map(['boards/arduino/uno-r3/board.json', 'parts/generic/led-5mm/part.json', 'parts/generic/resistor/part.json', 'parts/generic/ssd1306-128x64-i2c/part.json'].map(load).map((i) => [i.id, i]));
const place = (uid: string, item: string, more: object = {}) => ({ uid, item, at: [0, 0] as [number, number], rot: 0 as const, ...more });
const wire = (id: string, from: End, to: End) => ({ id, from, to, color: 'green' as const });

const code = `#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 oled(128, 64, &Wire, -1);
int n = 0;
void setup() {
  Serial.begin(9600);
  pinMode(9, OUTPUT);
  oled.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  oled.setTextColor(WHITE);
  oled.setTextSize(3);
}
void loop() {
  digitalWrite(9, HIGH);
  oled.clearDisplay();
  oled.setCursor(0, 0);
  oled.print(n);
  oled.display();
  Serial.println(n++);
  delay(300);
  digitalWrite(9, LOW);
  delay(300);
}
`;
const oled = items.get('generic/ssd1306-128x64-i2c')!;
const pin = (re: RegExp) => oled.pins.find((p) => re.test(p.id))!.id;
const project: Project = {
  format: 1,
  name: '',
  items: [place('u', 'arduino/uno-r3', { code }), place('d', 'generic/led-5mm'), place('r', 'generic/resistor', { props: { ohms: 220 } }), place('o', 'generic/ssd1306-128x64-i2c')],
  wires: [wire('a', ['u', 'D9'], ['r', '1']), wire('b', ['r', '2'], ['d', 'A']), wire('c', ['d', 'K'], ['u', 'GND1']), wire('e', ['u', '5V'], ['o', pin(/^(VCC|VDD|VIN)/)]), wire('f', ['u', 'GND2'], ['o', pin(/^GND/)]), wire('g', ['u', 'A4'], ['o', pin(/^SDA/)]), wire('h', ['u', 'A5'], ['o', pin(/^SCL|^SCK/)])],
};

describe('a recording of a running circuit', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the light, the display and the serial port as they were', { timeout: 60_000 }, async () => {
    const run = new Run(project, items, new Map(), () => undefined);
    expect(run.programs.get('u')?.problem).toBeUndefined();
    const filming = new Filming(project, items, { ...run.source, read: (uid, name) => run.moment.read(uid, name) }, () => [['u', run.controller('u')?.text ?? '']], 'x', 1);
    const seen: { lit: boolean; text: string; dots: number }[] = [];
    const amps: number[] = [];
    const dots = (pixels?: ArrayLike<number>) => Array.from({ length: (pixels?.length ?? 0) / 4 }, (_, i) => pixels![i * 4 + 3]!).filter((v) => v > 128).length;
    for (let i = 0; i <= 100; i++) {
      for (let k = 0; k < 3 && next; k++) {
        const f = next;
        next = undefined;
        f((clock += 1000 / 60));
      }
      filming.shoot(i / 20);
      amps.push(run.source.wire!('a')!);
      seen.push({ lit: !!run.source.read('d', 'lit')?.on, text: run.controller('u')!.text, dots: dots(run.source.screen!('o')?.pixels) });
    }
    expect(new Set(seen.map((s) => s.lit)).size).toBe(2);
    expect(new Set(seen.map((s) => s.dots)).size).toBeGreaterThan(3);
    const play = new FilmPlay('k', filming.film);
    for (const i of [0, 100, 37, 12, 88, 60]) {
      play.seek(i);
      const now = { lit: !!play.read('d', 'lit')?.on, text: play.reader.said('u'), dots: dots(play.screen('o')?.pixels) };
      expect(now, `frame ${i}`).toEqual(seen[i]);
      // A recording leaves out small changes of a current.
      expect(Math.abs((play.wire('a') ?? 0) - amps[i]!), `current of frame ${i}`).toBeLessThan(Math.max(5e-5, 0.15 * Math.abs(amps[i]!)));
    }
    // A pin that is switched has one of its two voltages at each moment, and nothing between them.
    const volts = seen.flatMap((_, i) => (play.seek(i), play.read('u', 'D9')?.volts ?? []));
    expect(volts).toHaveLength(101);
    expect(volts.filter((v) => v > 1 && v < 4).length).toBeLessThan(18);
    // Five seconds with a display are a few kilobytes.
    expect((await packFilm(filming.film)).length).toBeLessThan(12_000);
  });
});

describe('the list of recordings', () => {
  const film = (made: number) => ({ film: 1 as const, name: `n${made}`, made, rate: 20, frames: 40, states: [], tracks: [], colors: [], shots: [], said: [] });

  it('keeps the last ones of each project, also where nothing can be stored', async () => {
    for (let i = 1; i <= FILMS_KEPT.project + 2; i++) await keepFilm('desk', film(i));
    await keepFilm('other', film(1));
    expect((await filmsOf('desk')).map((f) => f.made)).toEqual([10, 9, 8, 7, 6, 5, 4, 3]);
    const undo = await dropFilm('desk/10');
    expect(await filmsOf('desk')).toHaveLength(7);
    undo();
    await vi.waitFor(async () => expect((await filmsOf('desk')).map((f) => f.made)[0]).toBe(10));
    await dropFilm('desk/10');
    const back = forgetFilms('desk');
    expect(await filmsOf('desk')).toHaveLength(0);
    back();
    await vi.waitFor(async () => expect(await filmsOf('desk')).toHaveLength(7));
    expect(await filmsOf('other')).toHaveLength(1);
  });

  it('takes one from a saved page once, and nothing that is broken', async () => {
    const packed = await packFilm(film(77));
    await bringFilm('page', packed);
    await bringFilm('page', packed);
    await bringFilm('page', 'nonsense');
    await bringFilm('page', btoa('nonsense'));
    expect((await filmsOf('page')).map((f) => [f.made, f.seconds])).toEqual([[77, 2]]);
  });

  it('makes room among all projects from the oldest on', () => {
    const list = Array.from({ length: FILMS_KEPT.all + 3 }, (_, i): KeptFilm => ({ key: `${i}`, id: `p${i}`, name: '', made: 100 + i, seconds: 1, packed: '' }));
    expect(toDrop(list, 'p5').map((f) => f.made)).toEqual([100, 101, 102]);
  });
});
