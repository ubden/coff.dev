import { itemLights, itemTurning, type Item } from '@coff/catalog';
import { isHeard } from './ears.ts';
import { itemGrips } from './grips.ts';
import { needsPower } from './lamps.ts';
import type { Picture, PinSource, PinState } from './live.ts';
import { buildNets } from './nets.ts';
import type { Items, Project } from './project.ts';
import { limited } from './zip.ts';

/** A recording ends by itself after this time, or when so much has happened that it would get too big. */
export const FILM_ROOM = { seconds: 30, bytes: 3_000_000, rate: 20 } as const;

/** Something that changes: what it belongs to, what it is, the frames of each change counted from the one before, and the values from then on. */
export type Track = [uid: string, what: string, at: number[], values: number[]];

/** A picture on a display: its size, the picture it is made from (-1: a dark one), and the dots that are different. */
export type Shot = [width: number, height: number, from: number, dots: string];

/**
 * What a circuit did for some seconds. Only changes are written down:
 * `pin:D13` is the number of a state (with several names between tabs for holes in one piece of metal), `screen` that of a picture (-1: off), `turn` degrees, `x` and `y` how far a stick leans, `wire` amperes, `burnt` 0 or 1.
 */
export interface Film {
  film: 1;
  name: string;
  /** Milliseconds since 1970. */
  made: number;
  /** Pictures in a second, and how many there are. */
  rate: number;
  frames: number;
  /** On (0 or 1), brightness, colour and volts of a pin or a light. */
  states: (number | null)[][];
  tracks: Track[];
  /** Red, green, blue and how much it covers, as 0xrrggbbaa. */
  colors: number[];
  shots: Shot[];
  /** What came over the serial line of a board, in pieces. "\f": the window was cleared. */
  said: [uid: string, at: number[], texts: string[]][];
}

/** Numbers of any size, small ones in a single byte, as text. */
function pack(numbers: readonly number[]): string {
  let bytes = '';
  for (let n of numbers) {
    for (; n > 127; n = Math.floor(n / 128)) bytes += String.fromCharCode((n % 128) + 128);
    bytes += String.fromCharCode(n);
  }
  return btoa(bytes);
}
function unpack(text: string): number[] {
  const out: number[] = [];
  let [n, factor] = [0, 1];
  for (const c of atob(text)) {
    const b = c.charCodeAt(0);
    n += (b & 127) * factor;
    if (b > 127) factor *= 128;
    else (out.push(n), ([n, factor] = [0, 1]));
  }
  return out;
}

/** Colours that a film keeps apart. More of them are rounded. */
const COLORS = 4096;
/** Letters of the serial window that a film keeps, and how many from before it began. */
const [LETTERS, EARLIER] = [200_000, 2000];
/** The same picture often comes again, as in something that blinks. */
const REMEMBERED = 12;

const round = (n: number, places: number): number => Math.round(n * 10 ** places) / 10 ** places + 0;

/** Names under which the drawing asks for the lights and contacts of an item. */
function signalsOf(item: Item, props: Project['items'][number]['props']): string[] {
  const lights = itemLights(item, props).flatMap(({ signal }) => (signal ? [signal.slice(signal.indexOf(':') + 1), ...(needsPower(item, signal) ? ['power'] : [])] : []));
  const rod = item.works?.as === 'solenoid' && itemTurning(item, props).length ? ['closed:0'] : [];
  const contacts = itemGrips(item, props).flatMap((g) => [g.pin, g.contact].flatMap((c) => (c === undefined ? [] : [`closed:${c}`])));
  return [...lights, ...contacts, ...rod, 'closed', ...(isHeard(item) ? ['sound'] : [])];
}

/** Writes a film while the circuit runs. */
export class Filming {
  readonly film: Film;
  /** Rough size of the film so far. */
  bytes = 0;
  private readonly source: PinSource;
  private readonly texts: () => Iterable<readonly [uid: string, text: string]>;
  /** What to look at: the pin that is asked, and the name of its track. */
  private readonly pins: [uid: string, pin: string, what: string][];
  private readonly project: Project;
  private readonly tracks = new Map<string, { track: Track; last: number; value: number }>();
  private readonly states = new Map<string, number>();
  private readonly colors = new Map<number, number>();
  private readonly seen = new Map<string, { version: number; picture: Picture; shot: number; dots: Uint32Array }>();
  private readonly recent: { shot: number; dots: Uint32Array; width: number }[] = [];
  private readonly told = new Map<string, { said: Film['said'][number]; last: number; text: string }>();
  private letters = 0;

  constructor(project: Project, items: Items, source: PinSource, texts: () => Iterable<readonly [uid: string, text: string]>, name: string, made = Date.now()) {
    this.film = { film: 1, name, made, rate: FILM_ROOM.rate, frames: 0, states: [], tracks: [], colors: [], shots: [], said: [] };
    this.source = source;
    this.texts = texts;
    this.project = project;
    // A pin that is not joined with anything has nothing to say.
    const nets = buildNets(project, items);
    this.pins = project.items.flatMap((p): [string, string, string][] => {
      const item = items.get(p.item);
      if (!item) return [];
      if (item.category === 'breadboard') {
        const rows = new Map<number, string[]>();
        for (const { id } of item.pins) {
          const net = nets.of(p.uid, id);
          if (net?.contacts.some((c) => c.placed !== p)) rows.set(net.id, [...(rows.get(net.id) ?? []), id]);
        }
        return [...rows.values()].map((holes) => [p.uid, holes[0]!, `pin:${holes.join('\t')}`]);
      }
      const names = [...item.pins.map((pin) => pin.id).filter((pin) => nets.of(p.uid, pin)), ...signalsOf(item, p.props)];
      return [...new Set(names)].map((pin) => [p.uid, pin, `pin:${pin}`]);
    });
  }

  /** Looks at everything once. False: the film is full. */
  shoot(seconds: number): boolean {
    const { film, source } = this;
    const frame = Math.min(FILM_ROOM.seconds * film.rate, Math.floor(seconds * film.rate + 1e-6));
    if (film.frames && frame <= film.frames) return true;
    film.frames = frame;
    for (const [uid, pin, what] of this.pins) this.note(frame, uid, what, this.state(this.tracks.get(`${uid} ${what}`)?.value, source.read(uid, pin)), -1);
    for (const { uid } of this.project.items) {
      const turn = source.turn?.(uid);
      if (turn !== undefined) this.note(frame, uid, 'turn', round(turn, 0));
      const lean = source.lean?.(uid);
      if (lean) (this.note(frame, uid, 'x', round(lean[0], 1)), this.note(frame, uid, 'y', round(lean[1], 1)));
      this.note(frame, uid, 'burnt', source.burnt?.(uid) ? 1 : 0, 0);
      this.note(frame, uid, 'screen', this.shot(uid, source.screen?.(uid)), -1);
    }
    for (const { id } of this.project.wires) {
      const amps = source.wire?.(id) ?? 0;
      const before = this.tracks.get(`${id} wire`)?.value ?? 0;
      // A few percent more or less are not worth a line.
      if (Math.abs(amps - before) > Math.max(2e-5, Math.abs(before) * 0.08)) this.note(frame, id, 'wire', Number(amps.toPrecision(2)), 0);
    }
    for (const [uid, text] of this.texts()) this.listen(frame, uid, text);
    return frame < FILM_ROOM.seconds * film.rate && this.bytes < FILM_ROOM.bytes;
  }

  /** `usual`: what is so without being written down. */
  private note(frame: number, uid: string, what: string, value: number, usual?: number): void {
    const key = `${uid} ${what}`;
    let t = this.tracks.get(key);
    if (value === (t ? t.value : usual)) return;
    if (!t) {
      t = { track: [uid, what, [], []], last: 0, value };
      this.tracks.set(key, t);
      this.film.tracks.push(t.track);
      this.bytes += key.length + 12;
    }
    t.track[2].push(frame - t.last);
    t.track[3].push(value);
    [t.last, t.value] = [frame, value];
    this.bytes += 7;
  }

  /** The number of a state. A voltage that trembles a little stays the same one. */
  private state(before: number | undefined, s: PinState | undefined): number {
    if (!s) return -1;
    let volts = s.volts === undefined ? null : round(s.volts, 2);
    const old = before === undefined ? undefined : this.film.states[before];
    if (volts !== null && old?.[3] != null && Math.abs(old[3] - volts) < 0.03) volts = old[3];
    const code: (number | null)[] = [s.on === undefined ? null : s.on ? 1 : 0, s.level === undefined ? null : round(s.level, 1) || (s.level > 0.004 ? 0.05 : 0), s.color ?? null, volts];
    while (code.at(-1) === null) code.pop();
    if (!code.length) return -1;
    const key = code.join();
    let i = this.states.get(key);
    if (i === undefined) {
      this.states.set(key, (i = this.film.states.length));
      this.film.states.push(code);
      this.bytes += 18;
    }
    return i;
  }

  private color(rgba: number): number {
    let i = this.colors.get(rgba);
    if (i !== undefined) return i;
    // Every channel loses its lower half, so that a photo has no more than a few thousand colours.
    if (this.colors.size >= COLORS) i = this.colors.get((rgba & 0xf0f0f0f0) >>> 0);
    if (i === undefined) {
      const kept = this.colors.size >= COLORS ? (rgba & 0xf0f0f0f0) >>> 0 : rgba;
      i = this.film.colors.length;
      this.film.colors.push(kept);
      this.colors.set(kept, i);
      this.bytes += 11;
    }
    this.colors.set(rgba, i);
    return i;
  }

  private shot(uid: string, picture: Picture | undefined): number {
    if (!picture) return -1;
    const before = this.seen.get(uid);
    if (before?.picture === picture && before.version === picture.version) return before.shot;
    const { width, height, pixels } = picture;
    const dots = new Uint32Array(width * height);
    for (let i = 0, p = 0; i < dots.length; i++, p += 4) dots[i] = ((pixels[p]! << 24) | (pixels[p + 1]! << 16) | (pixels[p + 2]! << 8) | pixels[p + 3]!) >>> 0;
    const same = (other: Uint32Array) => other.length === dots.length && other.every((d, i) => d === dots[i]);
    const known = this.recent.find((r) => r.width === width && same(r.dots));
    let shot = known?.shot;
    if (shot === undefined) {
      const base = before && before.dots.length === dots.length && before.picture.width === width ? before : undefined;
      const changes: number[] = [];
      let skipped = 0;
      for (let i = 0; i < dots.length; ) {
        if (dots[i] === (base?.dots[i] ?? 0)) {
          skipped++;
          i++;
          continue;
        }
        let end = i + 1;
        while (end < dots.length && dots[end] === dots[i]) end++;
        changes.push(skipped, end - i, this.color(dots[i]!));
        skipped = 0;
        i = end;
      }
      shot = this.film.shots.length;
      const text = pack(changes);
      this.film.shots.push([width, height, base ? base.shot : -1, text]);
      this.bytes += text.length + 16;
      this.recent.unshift({ shot, dots, width });
      this.recent.length = Math.min(this.recent.length, REMEMBERED);
    }
    this.seen.set(uid, { version: picture.version, picture, shot, dots });
    return shot;
  }

  private listen(frame: number, uid: string, text: string): void {
    let t = this.told.get(uid);
    if (!t) {
      if (!text) return;
      t = { said: [uid, [], []], last: 0, text: '' };
      this.told.set(uid, t);
      this.film.said.push(t.said);
      t.text = text.length > EARLIER ? text.slice(0, -EARLIER) : '';
    }
    if (text === t.text) return;
    let fresh: string;
    if (text.startsWith(t.text)) fresh = text.slice(t.text.length);
    else {
      // The window forgets its first lines when there are many, and all of them when somebody clears it.
      const tail = t.text.slice(-200);
      const at = tail ? text.lastIndexOf(tail) : -1;
      fresh = at < 0 ? `\f${text}` : text.slice(at + tail.length);
    }
    t.text = text;
    if (this.letters + fresh.length > LETTERS) return;
    this.letters += fresh.length;
    this.bytes += fresh.length + 6;
    t.said[1].push(frame - t.last);
    t.said[2].push(fresh);
    t.last = frame;
  }
}

/** Shows a film at any moment of it. */
export class FilmReader implements Pick<PinSource, 'read' | 'screen' | 'turn' | 'lean' | 'wire' | 'burnt'> {
  readonly film: Film;
  frame = 0;
  private readonly tracks = new Map<string, { frames: number[]; values: number[] }>();
  private readonly shown = new Map<string, { shot: number; picture: Picture }>();
  private version = 0;

  constructor(film: Film) {
    this.film = film;
    for (const [uid, what, at, values] of film.tracks) {
      const track = { frames: summed(at), values };
      if (what.startsWith('pin:')) for (const pin of what.slice(4).split('\t')) this.tracks.set(`${uid} pin:${pin}`, track);
      else this.tracks.set(`${uid} ${what}`, track);
    }
  }

  get seconds(): number {
    return this.film.frames / this.film.rate;
  }

  private value(uid: string, what: string): number | undefined {
    const t = this.tracks.get(`${uid} ${what}`);
    const i = t ? lastUpTo(t.frames, this.frame) : -1;
    return i < 0 ? undefined : t!.values[i];
  }

  read(uid: string, pin: string): PinState | undefined {
    const s = this.film.states[this.value(uid, `pin:${pin}`) ?? -1];
    if (!s) return undefined;
    const [on, level, color, volts] = s;
    return { ...(on != null && { on: on === 1 }), ...(level != null && { level }), ...(color != null && { color }), ...(volts != null && { volts }) };
  }

  screen(uid: string): Picture | undefined {
    const shot = this.value(uid, 'screen') ?? -1;
    if (!this.film.shots[shot]) return undefined;
    let now = this.shown.get(uid);
    if (now?.shot === shot) return now.picture;
    // From the picture that is there, or from a dark one, through all that came between.
    const way: number[] = [];
    let at = shot;
    while (at >= 0 && at !== now?.shot) {
      way.unshift(at);
      at = this.film.shots[at]![2];
    }
    const [width, height] = this.film.shots[shot]!;
    if (at < 0 || !now || now.picture.width !== width || now.picture.height !== height) now = { shot: -1, picture: { width, height, version: 0, pixels: new Uint8ClampedArray(width * height * 4) } };
    const { pixels } = now.picture;
    for (const i of way) {
      const changes = unpack(this.film.shots[i]![3]);
      let dot = 0;
      for (let k = 0; k + 2 < changes.length; k += 3) {
        dot += changes[k]!;
        const color = this.film.colors[changes[k + 2]!] ?? 0;
        for (const end = Math.min(dot + changes[k + 1]!, width * height); dot < end; dot++) {
          pixels[dot * 4] = color >>> 24;
          pixels[dot * 4 + 1] = (color >>> 16) & 255;
          pixels[dot * 4 + 2] = (color >>> 8) & 255;
          pixels[dot * 4 + 3] = color & 255;
        }
      }
    }
    const next = { shot, picture: { width, height, version: ++this.version, pixels } };
    this.shown.set(uid, next);
    return next.picture;
  }

  turn(uid: string): number | undefined {
    return this.value(uid, 'turn');
  }
  lean(uid: string): readonly [number, number] | undefined {
    const [x, y] = [this.value(uid, 'x'), this.value(uid, 'y')];
    return x === undefined || y === undefined ? undefined : [x, y];
  }
  wire(id: string): number | undefined {
    return this.value(id, 'wire');
  }
  burnt(uid: string): boolean {
    return this.value(uid, 'burnt') === 1;
  }

  /** What the serial window of a board had in it by now. */
  said(uid: string): string {
    const said = this.film.said.find((s) => s[0] === uid);
    if (!said) return '';
    const i = lastUpTo(summed(said[1]), this.frame);
    const text = said[2].slice(0, i + 1).join('');
    return text.slice(text.lastIndexOf('\f') + 1);
  }

  /** Frames at which something is printed or a state changes, for marks on the time bar. */
  get marks(): number[] {
    return this.film.said.flatMap(([, at]) => summed(at));
  }
}

function summed(steps: readonly number[]): number[] {
  let sum = 0;
  return steps.map((s) => (sum += s));
}

/** The last place in a rising list that is not beyond `most`, or -1. */
function lastUpTo(list: readonly number[], most: number): number {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle]! <= most) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** Checks a film that comes out of a file. Undefined: it is none, or something in it is wrong. */
export function readFilm(data: unknown): Film | undefined {
  const f = data as Film;
  const whole = (n: unknown, least: number, most: number): n is number => Number.isInteger(n) && (n as number) >= least && (n as number) <= most;
  const list = (v: unknown, most: number): v is unknown[] => Array.isArray(v) && v.length <= most;
  const word = (v: unknown, most = 80): v is string => typeof v === 'string' && v.length <= most;
  if (typeof f !== 'object' || f === null || f.film !== 1 || !word(f.name, 200) || typeof f.made !== 'number' || !whole(f.rate, 1, 60) || !whole(f.frames, 0, FILM_ROOM.seconds * 60)) return undefined;
  if (!list(f.states, 100_000) || !list(f.tracks, 20_000) || !list(f.colors, 70_000) || !list(f.shots, 10_000) || !list(f.said, 100)) return undefined;
  if (!f.states.every((s) => list(s, 4) && s.every((n) => n === null || Number.isFinite(n)))) return undefined;
  if (!f.colors.every((c) => whole(c, 0, 0xffffffff))) return undefined;
  const steps = (at: unknown, values: unknown): boolean => list(at, 10_000) && at.every((n) => whole(n, 0, 10_000)) && list(values, 10_000) && values.length === at.length;
  if (!f.tracks.every((t) => list(t, 4) && word(t[0]) && word(t[1], 20_000) && steps(t[2], t[3]) && t[3].every((n) => Number.isFinite(n)))) return undefined;
  if (!f.said.every((s) => list(s, 3) && word(s[0]) && steps(s[1], s[2]) && s[2].every((x) => word(x, 300_000)))) return undefined;
  // A picture is made from one that came before it, so there is no circle.
  if (!f.shots.every((s, i) => list(s, 4) && whole(s[0], 1, 2000) && whole(s[1], 1, 2000) && whole(s[2], -1, i - 1) && typeof s[3] === 'string' && s[3].length < 8_000_000 && /^[\w+/]*={0,2}$/.test(s[3]))) return undefined;
  return f;
}

/** A film as short text for a page: the browser unpacks it by itself. */
export async function packFilm(film: Film): Promise<string> {
  const stream = new Blob([JSON.stringify(film)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

/** Reads what `packFilm` made. Undefined: it is broken. */
export async function unpackFilm(packed: string): Promise<Film | undefined> {
  try {
    if (packed.length > 3 * FILM_ROOM.bytes) return undefined;
    const bytes = Uint8Array.from(atob(packed.trim()), (c) => c.charCodeAt(0));
    const text = await limited(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')), 4 * FILM_ROOM.bytes);
    return readFilm(JSON.parse(new TextDecoder().decode(text)));
  } catch {
    return undefined;
  }
}
