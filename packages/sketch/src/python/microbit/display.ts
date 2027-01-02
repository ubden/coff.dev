import { LightGrid } from '../../devices/aboard.ts';
import { Resume, wait, type Steps } from '../later.ts';
import { float, func, int, kind, type Table } from '../native.ts';
import type { Alarm, Runner } from '../runner.ts';
import { toBytes } from '../../lex.ts';
import { str } from '../show.ts';
import { bare, DONE, Float, hinted, Instance, isInt, Raised, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { bright, BRIGHTEST, IMAGE, letter, Picture, SIDE } from './image.ts';
import { asciiOf, rowsOf } from './letters.ts';
import { acquire, COLUMNS, PINS, release } from './pins.ts';

/** The 5 x 5 lights: pictures that stay, and others that follow each other while the program goes on or waits. */

/** What comes next on the lights. Undefined: that was the last one. */
type Next = (m: Runner) => Picture | undefined;
interface Run {
  next: Next;
  /** Microseconds that each one stays. */
  each: number;
  /** The lights go out behind the last one. */
  clear: boolean;
}
interface State {
  on: boolean;
  /** Quarter turns to the right. */
  turned: number;
  dots: number[];
  words: string;
  run: Run | undefined;
  alarm: Alarm | undefined;
  /** What went wrong while the next picture was fetched. */
  error: Raised | undefined;
}
const DARK = (): number[] => new Array<number>(SIDE * SIDE).fill(0);
const state = (m: Runner): State => m.keep('microbit lights', () => ({ on: true, turned: 0, dots: DARK(), words: '', run: undefined, alarm: undefined, error: undefined }));

/** The lights in the circuit. They hang on a pin for each row. */
const FIRST_ROW = 21;
export const gridOf = (m: Runner): LightGrid | undefined => m.world.bus.at(FIRST_ROW).map((c) => c.device).find((d) => d instanceof LightGrid);

/** Shows what the program has drawn. */
function light(m: Runner): void {
  const s = state(m);
  m.sync();
  const grid = gridOf(m);
  if (!grid) return;
  const spot = [(x: number, y: number) => [x, y], (x: number, y: number) => [y, 4 - x], (x: number, y: number) => [4 - x, 4 - y], (x: number, y: number) => [4 - y, x]][s.turned]!;
  grid.draw(
    s.on
      ? s.dots.map((_, i) => {
          const [x, y] = spot(i % SIDE, Math.floor(i / SIDE)) as [number, number];
          return s.dots[y * SIDE + x]!;
        })
      : DARK(),
  );
  grid.words = s.on ? s.words : '';
}
/** From now on the lights belong to the program in Python, and nothing is on them. */
export function startLights(m: Runner): void {
  light(m);
  const taken = COLUMNS.filter((n) => m.world.bus.wired(n));
  // On the real board these pins go on and off all the time while the lights work.
  m.at(m.time + 500_000, () => {
    if (taken.length && state(m).on) m.world.note('microbit columns', `Işık alanı açıkken pin${taken.join(', pin')} sürekli açılıp kapanır, çünkü sütunları onlar çalıştırır. Oraya bağlı parça için programa display.off() yaz, ya da kabloyu boş bir pine al: 0, 1, 2, 8, 12 ile 16 arası.`, `While the lights are on, pin${taken.join(', pin')} go on and off all the time, because they work for the columns. Write display.off() for the part that is wired there, or move its wire to a free pin: 0, 1, 2, 8, 12 to 16.`);
  });
}

function put(m: Runner, p: Picture): void {
  state(m).dots = Array.from({ length: SIDE * SIDE }, (_, i) => p.at(i % SIDE, Math.floor(i / SIDE)));
  light(m);
}

/** The board moves pictures on every 6 ms. */
const TICK = 6;
const rounded = (ms: number): number => Math.max(1, Math.ceil(ms / TICK)) * TICK * 1000;

function stop(m: Runner): void {
  const s = state(m);
  m.cancel(s.alarm);
  s.run = s.alarm = undefined;
}
/** Takes the next picture, or ends when there is none. */
function turn(m: Runner): void {
  const s = state(m);
  const { run } = s;
  if (!run) return;
  let next: Picture | undefined;
  try {
    next = run.next(m);
  } catch (e) {
    if (!(e instanceof Raised)) throw e;
    s.error = e;
  }
  if (next) put(m, next);
  else if (run.clear && !s.error) {
    run.clear = false;
    s.words = '';
    put(m, new Picture(SIDE, SIDE));
  } else return stop(m);
  s.alarm = m.at(m.time + run.each, turn);
}
function start(m: Runner, run: Run, words: string): void {
  stop(m);
  Object.assign(state(m), { run, words, error: undefined });
  turn(m);
}
function* done(m: Runner, waits: boolean): Steps {
  const s = state(m);
  if (waits) yield* wait(Infinity, () => (s.run ? undefined : true));
  else if (!s.error) return null;
  const { error } = s;
  s.error = undefined;
  if (error) throw error;
  return null;
}

/**
 * The text as the board sees it. It only has the letters of English, and reads each other one as two or more signs that it
 * does not know, so `ğ` becomes two question marks.
 */
function readable(m: Runner, words: string): string {
  const strange = [...new Set(Array.from(words).filter((c) => c > '\x7f'))];
  if (!strange.length) return words;
  const better = asciiOf(words);
  const show = (at: number): string => `${strange.slice(0, 6).join(', ')}${strange.length > 6 ? ', ...' : ''}${better && better.length <= 60 ? [`. Şöyle yaz: "${better}"`, `. Write it like this: "${better}"`][at] : '.'}`;
  m.world.note('microbit letters', `Kartın yalnız İngilizce harfleri var, ötekilerin yerinde soru işaretleri görünür: ${show(0)}`, `The board only has the letters of English and shows question marks for the others: ${show(1)}`);
  return Array.from(words, (c) => (c > '\x7f' ? '?'.repeat(toBytes(c).length) : c)).join('');
}

/** A list of pictures and letters one after the other. */
function following(m: Runner, v: Value, loop: boolean): Next {
  const picture = (x: Value): Picture | undefined => {
    const o = bare(x);
    if (o instanceof Picture) return o;
    if (typeof o === 'string') {
      if (o.length === 1 && o <= '\x7f') return letter(o);
      // The real board stops here without a word, and leaves the last picture on.
      m.world.note('microbit show words', `display.show bir listede yalnız resimleri ve tek harfleri gösterir, "${o.slice(0, 30)}" gelince durur. Kelimeler için display.scroll(...) yaz.`, `In a list, display.show only shows pictures and single letters, and it stops at "${o.slice(0, 30)}". Write display.scroll(...) for words.`);
      state(m).run!.clear = false;
      return undefined;
    }
    return hinted(TYPE_ERROR, 'display.show bir listenin içinde yalnız resimleri ve tek harfleri gösterir, örneğin [Image.HAPPY, "A"].', 'In a list, display.show only shows pictures and single letters, for example [Image.HAPPY, "A"].', 'not an image');
  };
  const items = m.items(v);
  if (items) {
    let i = 0;
    return () => {
      if (loop && i >= items.length) i = 0;
      return i < items.length ? picture(items[i++]) : undefined;
    };
  }
  if (loop) hinted(TYPE_ERROR, 'loop=True yalnız bir listeyle çalışır. Önce listeye çevir: display.show(list(...), loop=True)', 'loop=True only works with a list. Turn it into one first: display.show(list(...), loop=True)', `object of type '${typeOf(v).name}' has no len()`);
  // A generator makes its pictures one at a time, and perhaps without an end.
  const it = m.soon(m.iterate(v));
  return () => {
    const x = m.now(func('next()', function* (): Steps {
      return yield new Resume(it);
    }));
    return x === DONE ? undefined : picture(x);
  };
}

const asText = (m: Runner, v: Value): Value => {
  const o = bare(v);
  return o instanceof Float || isInt(o) ? str(o) : typeof o === 'string' ? readable(m, o) : o;
};
const SPEED = 150;
const millis = (v: Value): number => int(v);

/** The columns that go past when a text runs over the lights, each from the top. */
function columnsOf(words: string, wide: boolean): string[] {
  const out: string[] = [];
  Array.from(words).forEach((sign, i) => {
    const rows = rowsOf(sign);
    const column = (x: number): string => rows.map((r) => r[x]).join('');
    const empty = (x: number): boolean => !column(x).includes('#');
    // A letter is at least three lights wide. An empty column in front of it is left out, except at the very start.
    const last = wide ? 4 : !empty(4) ? 4 : !empty(3) ? 3 : 2;
    const first = !wide && i > 0 && empty(0) ? 1 : 0;
    for (let x = first; x <= last; x++) out.push(column(x));
    out.push('.....');
  });
  return [...out, ...new Array<string>(words ? 4 : 5).fill('.....')];
}
function running(words: string, wide: boolean, loop: boolean): Next {
  const columns = columnsOf(words, wide);
  let at = 0;
  return () => {
    if (at >= columns.length) {
      if (!loop) return undefined;
      at = 0;
    }
    at++;
    return new Picture(SIDE, SIDE, Uint8Array.from({ length: SIDE * SIDE }, (_, i) => (columns[at - SIDE + (i % SIDE)]?.[Math.floor(i / SIDE)] === '#' ? BRIGHTEST : 0)));
  };
}
/** Lets a text run over the lights and waits for its end. */
export function* scroll(m: Runner, words: string, delay = SPEED): Steps {
  start(m, { next: running(words, false, false), each: rounded(delay), clear: false }, words);
  return yield* done(m, true);
}

/** The lights go out while the board sleeps, and show the same as before when it wakes up. */
export const darken = (m: Runner): void => gridOf(m)?.draw(DARK());
export const relight = (m: Runner): void => light(m);

/** A program that gives up: a sad face and its number, until somebody presses RESET. */
export function* panic(m: Runner, code: number): Steps {
  m.world.note('microbit panic', `panic(${code}) programı durdurdu. Kart üzgün yüzü ve ${code} sayısını gösterir, yalnız yeniden başlatılınca devam eder.`, `panic(${code}) has stopped the program. The board shows a sad face and the number ${code}, and only goes on after a new start.`);
  m.stopAll();
  const all = [IMAGE.attrs.get('SAD') as Picture, ...Array.from(String(code), letter)];
  let i = 0;
  start(m, { next: () => all[i++ % all.length], each: 800_000, clear: false }, '');
  return yield* wait(Infinity);
}

/** Puts something on the lights at once, for what the board draws by itself. */
export function paint(m: Runner, dots: readonly number[]): void {
  stop(m);
  Object.assign(state(m), { dots: [...dots], words: '' });
  light(m);
}

const spotOf = (x: Value, y: Value): number => {
  const [a, b] = [int(x), int(y)];
  if (a < 0 || b < 0 || a >= SIDE || b >= SIDE) hinted(VALUE_ERROR, `(${a}, ${b}) ışığı yok. x ve y 0 ile 4 arasındadır: sol üstteki (0, 0), sağ alttaki (4, 4).`, `There is no light (${a}, ${b}). x and y go from 0 to 4: (0, 0) is at the top left, (4, 4) at the bottom right.`, 'index out of bounds');
  return b * SIDE + a;
};

const TABLE: Table = {
  *'show(image, delay=400, *, clear=False, wait=True, loop=False)'(m: Runner, _: Value, image: Value, delay: Value, clear: Value, waits: Value, loop: Value): Steps {
    const [clears, loops] = [m.truth(clear), m.truth(loop)];
    const v = asText(m, image);
    const each = rounded(millis(delay));
    m.took(20);
    if (v === '') {
      stop(m);
      return null;
    }
    const one = v instanceof Picture ? v : typeof v === 'string' && v.length === 1 ? letter(v) : undefined;
    if (one && !clears && !loops) {
      stop(m);
      state(m).words = typeof v === 'string' ? v : '';
      put(m, one);
      return null;
    }
    start(m, { next: following(m, v instanceof Picture ? [v] : v, loops), each, clear: clears }, typeof v === 'string' ? v : '');
    return yield* done(m, m.truth(waits));
  },
  *'scroll(text, delay=150, *, wait=True, monospace=False, loop=False)'(m: Runner, _: Value, v: Value, delay: Value, waits: Value, wide: Value, loop: Value): Steps {
    const words = asText(m, v);
    if (typeof words !== 'string') hinted(TYPE_ERROR, 'display.scroll bir yazı ya da sayı kaydırır. Resimler ve listeler için display.show(...) yaz.', 'display.scroll moves a text or a number over the lights. Write display.show(...) for pictures and lists.', "can't convert object to str implicitly");
    m.took(20);
    start(m, { next: running(words as string, m.truth(wide), m.truth(loop)), each: rounded(millis(delay)), clear: false }, words as string);
    return yield* done(m, m.truth(waits));
  },
  'clear()': (m: Runner) => {
    stop(m);
    state(m).words = '';
    put(m, new Picture(SIDE, SIDE));
  },
  'get_pixel(x, y, /)': (m: Runner, _: Value, x: Value, y: Value) => state(m).dots[spotOf(x, y)]!,
  'set_pixel(x, y, value, /)': (m: Runner, _: Value, x: Value, y: Value, v: Value) => {
    const s = state(m);
    const at = spotOf(x, y);
    s.dots[at] = bright(v);
    light(m);
  },
  'on()': (m: Runner) => {
    for (const n of COLUMNS) acquire(m, PINS[`pin${n}`]!, 'display');
    stop(m);
    state(m).on = true;
    light(m);
  },
  'off()': (m: Runner) => {
    state(m).on = false;
    for (const n of COLUMNS) release(m, n);
    light(m);
  },
  'is_on()': (m: Runner) => state(m).on,
  'read_light_level()': (m: Runner) => {
    if (!state(m).on) m.world.note('microbit light off', 'read_light_level ışığı 25 LED ile ölçer. display.off() yazılmışken ölçemez, 0 verir.', 'read_light_level measures with the 25 LEDs. It cannot do so after display.off() and gives 0.');
    m.sync();
    return state(m).on ? lightLevel(gridOf(m)?.site.sense('lux') ?? 0) : 0;
  },
  'rotate(angle, /)': (m: Runner, _: Value, v: Value) => {
    state(m).turned = Math.floor((((float(v) % 360) + 360) % 360 + 45) / 90) % 4;
    light(m);
  },
};
/** The LEDs are a rough measure: 0 is dark, and a lamp close by or the sun gives the most, 255. */
const FULL = 1000;
export const lightLevel = (lux: number): number => Math.round(255 * Math.min(1, lux / FULL));

export const DISPLAY = new Instance(kind('MicroBitDisplay', undefined, TABLE));
