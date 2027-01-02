import { brandOf, fold, mended, titleOf, vocabularyOf, type Vocabulary } from '@coff/catalog';
import { LEVELS, TOPICS, type Level, type Topic } from '@coff/project';
import type { Entry } from 'virtual:catalogue';
import type { Example } from './example.ts';

type Lang = 'tr' | 'en';

/** What a lesson runs on. Boards that run the same programs belong together. */
export const BRAINS = ['none', 'avr', 'esp', 'pico', 'pi', 'other'] as const;
export type Brain = (typeof BRAINS)[number];
/** Up to half an hour, up to an hour, longer. */
export const SPANS = ['short', 'hour', 'long'] as const;
export type Span = (typeof SPANS)[number];
export const LANGUAGES = ['arduino', 'python', 'assembly'] as const;

/** What the list can be filtered by, with the choices of each. A part is chosen from the catalogue. */
export const CHOICES = { topic: TOPICS, robot: ['yes'], level: LEVELS, part: null, board: BRAINS, language: LANGUAGES, time: SPANS } as const;
export type Facet = keyof typeof CHOICES;
export const FACETS = Object.keys(CHOICES) as Facet[];

export interface Wanted extends Partial<Record<Facet, string>> {
  query: string;
}

/** An example with everything that can be worked out from it. */
export interface Listed extends Example {
  /** The main subject comes first. */
  topics: Topic[];
  level: Level;
  brain: Brain;
}

export function brainOf(parts: readonly string[], entries: ReadonlyMap<string, Entry>): Brain {
  const board = parts.map((id) => entries.get(id)).find((e) => e?.kind === 'board');
  if (!board) return 'none';
  const chip = board.chip ?? '';
  return /^ESP/.test(chip) ? 'esp' : /^RP2/.test(chip) ? 'pico' : /^ATmega/i.test(chip) ? 'avr' : /^(BCM|RP3)/.test(chip) ? 'pi' : 'other';
}

/** On these floors something stands and turns. That is a machine, and a robot is what walks, drives, flies or has an arm. */
export const MACHINES: ReadonlySet<string> = new Set(['belt', 'aim', 'range', 'around', 'sun', 'paper']);
const RADIO = /wifi|web_?server|httpclient|websocket|mqtt|pubsubclient|^(arduino|nim|aio)?ble|bluetooth|esp_?now|^(network|u?socket|u?requests|urllib|http|flask)\b|rf24|^rh_|radiohead|rcswitch|^lora/i;
const RADIO_CHIPS = /\b(esp-?01s?|hc-0[56]|hc-12|nrf24l01|lora|bluetooth|zigbee|gsm|xbee)\b/i;
/** The catalogue calls everything on a board of its own a module. These shine, and these switch the current of something else. */
const LIGHTS = /neopixel|neomatrix|ws28\d\d|apa102|traffic light|led (ring|stick|module)/i;
const SWITCHES = /relay|mosfet/i;
/** The catalogue keeps everything a current comes from together. This is what changes it. */
const CHANGES_POWER = /regulator|converter|charger|solar/i;

/** What an example is about, the main subject first. An example with a robot that sees belongs to the robots and to the sensors. */
export function topicsOf(e: Example, entries: ReadonlyMap<string, Entry>): Topic[] {
  const parts = e.parts.map((id) => entries.get(id)).filter((p) => p !== undefined);
  const has = (category: Entry['category']) => parts.some((p) => p.category === category);
  const named = (p: Entry) => `${p.name} ${titleOf(p).en}`;
  const module = (names: RegExp) => parts.some((p) => p.category === 'module' && names.test(named(p)));
  const machine = !!e.place && MACHINES.has(e.place);
  const [moves, shows] = [!!e.place || has('motor'), has('display')];
  const about: Record<Topic, boolean> = {
    robots: !!e.place && !machine,
    motors: machine || (!e.place && has('motor')),
    wireless: e.libraries.some((l) => RADIO.test(l)) || module(RADIO_CHIPS),
    displays: shows,
    sensors: has('sensor'),
    sound: has('sound'),
    // Beside a motor or a display a light is only a sign.
    light: !moves && !shows && (has('led') || module(LIGHTS)),
    power: !e.language || parts.some((p) => p.category === 'power' && CHANGES_POWER.test(named(p))),
  };
  const found = (Object.keys(about) as Topic[]).filter((t) => about[t] && t !== e.topic);
  if (e.topic) found.unshift(e.topic);
  if (found.length) return found;
  // A board alone has its own light. With buttons or a card reader it is about what comes in.
  return [module(SWITCHES) ? 'power' : has('switch') || has('module') ? 'sensors' : 'light'];
}

/** A quarter of an hour, ten wires, fifteen lines or four kinds of parts more make it one point harder. */
export function levelOf(e: Example): Level {
  if (e.level) return e.level;
  const points = e.minutes / 15 + e.wires / 10 + e.lines / 15 + e.parts.length / 4;
  return points <= 5 ? 'first' : points <= 9 ? 'middle' : 'advanced';
}

export const listed = (e: Example, entries: ReadonlyMap<string, Entry>): Listed => ({ ...e, topics: topicsOf(e, entries), level: levelOf(e), brain: brainOf(e.parts, entries) });

const valuesOf: Record<Facet, (l: Listed) => readonly string[]> = {
  topic: (l) => l.topics,
  level: (l) => [l.level],
  board: (l) => [l.brain],
  language: (l) => (l.language ? [l.language] : []),
  time: (l) => [l.minutes <= 30 ? 'short' : l.minutes <= 60 ? 'hour' : 'long'],
  robot: (l) => (l.place ? ['yes'] : []),
  part: (l) => l.parts,
};

/** The words an example is found by. They are put together once, because every key that is typed goes through all of them. */
const said = new WeakMap<Listed, Partial<Record<Lang, string>>>();
function wordsOf(l: Listed, entries: ReadonlyMap<string, Entry>, lang: Lang): string {
  const known = said.get(l) ?? {};
  said.set(l, known);
  return (known[lang] ??= fold(spoken(l, entries, lang)));
}
const spoken = (l: Listed, entries: ReadonlyMap<string, Entry>, lang: Lang): string =>
  [
    l.title[lang],
    l.summary[lang],
    ...l.parts.map((id) => {
      const e = entries.get(id);
      return e ? `${brandOf(e) ?? ''} ${e.name} ${titleOf(e)[lang]} ${(e.aliases ?? []).join(' ')}` : id;
    }),
    ...l.libraries,
    l.language === 'assembly' ? 'Assembly assembler makine kodu machine code AVR' : l.language !== 'python' ? '' : l.brain === 'pi' ? 'Python 3' : 'MicroPython',
  ].join(' ');

export interface Found {
  /** In the order they came in. */
  hits: Listed[];
  /** For every filter how many there would be with each of its choices, while all other filters stay. */
  counts: Record<Facet, Map<string, number>>;
  /** What was searched in place of the typed words, when they are found nowhere. */
  instead?: string;
}

const vocabularies = new WeakMap<readonly Listed[], Partial<Record<Lang, Vocabulary>>>();
/** The typed words with their slips put right, if no example holds them as they stand. */
function meantBy(query: string, all: readonly Listed[], entries: ReadonlyMap<string, Entry>, lang: Lang): string | undefined {
  const typed = fold(query).split(/\s+/).filter(Boolean);
  const texts = all.map((l) => wordsOf(l, entries, lang));
  if (!typed.length || texts.some((t) => typed.every((w) => t.includes(w)))) return undefined;
  const known = vocabularies.get(all) ?? {};
  vocabularies.set(all, known);
  const right = mended(query, (known[lang] ??= vocabularyOf(all.map((l) => spoken(l, entries, lang)))), (w) => texts.some((t) => t.includes(w)));
  return right && texts.some((t) => fold(right).split(' ').every((w) => t.includes(w))) ? right : undefined;
}

/** Examples that hold every typed word and fit every filter. */
export function findLessons(all: readonly Listed[], { query, ...picks }: Wanted, entries: ReadonlyMap<string, Entry>, lang: Lang): Found {
  const instead = meantBy(query, all, entries, lang);
  const typed = fold(instead ?? query).split(/\s+/).filter(Boolean);
  const set = FACETS.filter((f) => picks[f] !== undefined);
  const counts = Object.fromEntries(FACETS.map((f) => [f, new Map<string, number>()])) as Found['counts'];
  const hits = all.filter((l) => {
    if (typed.length) {
      const words = wordsOf(l, entries, lang);
      if (!typed.every((w) => words.includes(w))) return false;
    }
    const misses = set.filter((f) => !valuesOf[f](l).includes(picks[f]!));
    // With one miss it still counts for the other choices of that filter.
    for (const f of misses.length ? (misses.length === 1 ? misses : []) : FACETS) for (const v of valuesOf[f](l)) counts[f].set(v, (counts[f].get(v) ?? 0) + 1);
    return !misses.length;
  });
  return { hits, counts, ...(instead && { instead }) };
}

export const SORTS = ['order', 'new', 'short', 'name'] as const;
export type Sort = (typeof SORTS)[number];

/** In the suggested order those that have the typed words in their title come first. */
export function sortLessons(hits: readonly Listed[], sort: Sort, lang: Lang, query = ''): Listed[] {
  if (sort === 'new') return hits.toSorted((a, b) => (b.added ?? '').localeCompare(a.added ?? '') || b.order - a.order);
  if (sort === 'short') return hits.toSorted((a, b) => a.minutes - b.minutes || a.order - b.order);
  if (sort === 'name') {
    const { compare } = new Intl.Collator(lang, { numeric: true });
    return hits.toSorted((a, b) => compare(a.title[lang], b.title[lang]));
  }
  const typed = fold(query).split(/\s+/).filter(Boolean);
  const named = (l: Listed) => Number(typed.length > 0 && typed.every((w) => fold(l.title[lang]).includes(w)));
  return hits.map((l) => [l, named(l)] as const).sort(([a, x], [b, y]) => y - x || a.order - b.order).map(([l]) => l);
}
