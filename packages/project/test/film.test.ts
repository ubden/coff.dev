import { describe, expect, it } from 'vitest';
import { FILM_ROOM, Filming, FilmReader, packFilm, readFilm, type Picture, type PinSource, type PinState } from '../src/index.ts';
import { build, catalogue as plain, item } from './fixtures.ts';

// A light whose drawing can shine.
const catalogue = new Map(plain).set('led', { ...plain.get('led')!, drawing: item('x', { pins: [], drawing: [{ use: 'led', at: [2.5, 2.5], color: 'red' }] }).drawing });

const project = build({ u: 'uno', r: { item: 'resistor', at: [100, 0] }, l: { item: 'led', at: [140, 0] } }, 'u.D2-r.1 r.2-l.A');

/** A circuit that is played by the test. */
class Stage implements PinSource {
  readonly kind = 'simulation';
  pins: Record<string, PinState> = {};
  picture: Picture | undefined;
  degrees: number | undefined;
  amps = 0;
  text = '';
  read = (uid: string, pin: string) => this.pins[`${uid} ${pin}`];
  screen = (uid: string) => (uid === 'l' ? this.picture : undefined);
  turn = (uid: string) => (uid === 'r' ? this.degrees : undefined);
  wire = (id: string) => (id === project.wires[0]!.id ? this.amps : 0);
  subscribe = () => () => undefined;
}
const dots = (version: number, on: (x: number, y: number) => number): Picture => {
  const pixels = new Uint8ClampedArray(128 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) new DataView(pixels.buffer).setUint32((y * 128 + x) * 4, on(x, y));
  return { width: 128, height: 64, version, pixels };
};

/** Lets a play run for some seconds and films it. */
function filmed(seconds: number, play: (stage: Stage, frame: number) => void): Filming {
  const stage = new Stage();
  const filming = new Filming(project, catalogue, stage, () => [['u', stage.text]], 'test', 1);
  for (let i = 0; i <= seconds * FILM_ROOM.rate; i++) {
    play(stage, i);
    if (!filming.shoot(i / FILM_ROOM.rate)) break;
  }
  return filming;
}

describe('a recording', () => {
  it('shows every moment again, forwards, backwards and out of order', () => {
    const play = (s: Stage, i: number) => {
      s.pins = { 'u D2': { on: i % 20 < 10, volts: i % 20 < 10 ? 4.98 : 0.02 }, 'l lit': { on: i % 20 < 10, level: 0.8, color: 0xff2200 } };
      s.degrees = i * 3;
      s.amps = i % 20 < 10 ? 0.0132 : 0;
      if (i % 7 === 0) s.picture = dots(i, (x, y) => ((x + i) % 16 < 4 && y > i % 64 ? 0xffffffff : 0x000000ff));
      if (i > 150) s.picture = undefined;
      if (i % 10 === 0) s.text += `line ${i}\n`;
    };
    const { film } = filmed(10, play);
    expect(film.frames).toBe(200);
    const reader = new FilmReader(film);
    const stage = new Stage();
    const states = Array.from({ length: 201 }, (_, i) => {
      play(stage, i);
      return { pin: stage.pins['u D2'], lit: stage.pins['l lit'], turn: stage.degrees, amps: stage.amps, text: stage.text, picture: stage.picture && [...stage.picture.pixels] };
    });
    for (const frame of [0, 9, 10, 11, 150, 151, 200, 60, 61, 7, 3, 149]) {
      reader.frame = frame;
      const s = states[frame]!;
      expect(reader.read('u', 'D2'), `${frame}`).toEqual(s.pin);
      expect(reader.read('l', 'lit')).toEqual(s.lit);
      expect(reader.turn('r')).toBe(s.turn);
      expect(reader.wire(project.wires[0]!.id) ?? 0).toBeCloseTo(s.amps, 3);
      expect(reader.said('u')).toBe(s.text);
      const shown = reader.screen('l');
      expect(shown && [...shown.pixels], `the picture at ${frame}`).toEqual(s.picture);
    }
    expect(reader.read('u', 'D3')).toBeUndefined();
    expect(reader.burnt('l')).toBe(false);
  });

  it('writes down only changes, and a picture that comes again only once', () => {
    const [a, b] = [dots(1, (x) => (x < 40 ? 0xffffffff : 0xff)), dots(2, (_, y) => (y < 9 ? 0xffffffff : 0xff))];
    const { film, bytes } = filmed(30, (s, i) => {
      s.pins = { 'u D2': { on: true, volts: 5 + (i % 2) * 0.01 } };
      s.picture = i % 2 ? a : b;
    });
    expect(film.shots).toHaveLength(2);
    expect(film.states).toHaveLength(1);
    expect(bytes).toBeLessThan(6000);
  });

  it('ends by itself after 30 seconds or when it is full', () => {
    expect(filmed(60, () => undefined).film.frames).toBe(FILM_ROOM.seconds * FILM_ROOM.rate);
    let seed = 1;
    const noise = filmed(30, (s, i) => void (s.picture = dots(i, () => ((seed = (seed * 48271) % 2147483647) | 0xff) >>> 0)));
    expect(noise.film.frames).toBeLessThan(FILM_ROOM.seconds * FILM_ROOM.rate);
    expect(noise.bytes).toBeLessThan(FILM_ROOM.bytes * 1.2);
    // A photo has more colours than a film keeps.
    expect(noise.film.colors.length).toBeLessThan(9000);
  });

  it('follows a serial window that forgets its first lines and one that is cleared', () => {
    const { film } = filmed(3, (s, i) => {
      if (i === 40) s.text = '';
      s.text = (s.text + `${i} ${'x'.repeat(60)}\n`).slice(-600);
    });
    const reader = new FilmReader(film);
    reader.frame = 39;
    expect(reader.said('u').split('\n').filter(Boolean).map((l) => parseInt(l, 10))).toEqual(Array.from({ length: 40 }, (_, i) => i));
    reader.frame = 41;
    expect(reader.said('u').split('\n').filter(Boolean).map((l) => parseInt(l, 10))).toEqual([40, 41]);
  });

  it('is short text in a page, and only a sound one is read', async () => {
    const { film } = filmed(5, (s, i) => ((s.degrees = i), (s.text += 'the same words\n'), (s.picture = dots(i, (x) => (x === i ? 0xffffffff : 0xff)))));
    const packed = await packFilm(film);
    expect(packed.length).toBeLessThan(JSON.stringify(film).length / 2);
    const stream = new Blob([Uint8Array.from(atob(packed), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    expect(readFilm(await new Response(stream).json())).toEqual(film);
    const change = (more: object) => readFilm({ ...structuredClone(film), ...more });
    expect(change({})).toBeDefined();
    for (const wrong of [{ film: 2 }, { frames: 1e9 }, { rate: 0 }, { colors: ['red'] }, { states: [[1, 'x']] }, { shots: [[128, 64, 0, 'AAAA']] }, { shots: [[99999, 64, -1, 'AAAA']] }, { shots: [[8, 8, -1, '<b>']] }, { tracks: [['u', 'turn', [1], []]] }, { said: [['u', [0], [5]]] }]) expect(change(wrong), JSON.stringify(wrong)).toBeUndefined();
    for (const wrong of [null, 'x', [], {}]) expect(readFilm(wrong)).toBeUndefined();
  });
});
