// Boards, parts, examples and faults as the pages need them: read once, with the names people type into a search.
import { existsSync, globSync, readFileSync } from 'node:fs';
import { fold, limitOf, LIMITS, titleOf, type Category, type Fault, type Item, type LimitName, type Text } from '../packages/catalog/src/index.ts';
import type { Kit, Lesson } from '../packages/project/src/index.ts';

export type Lang = 'tr' | 'en';
/** English comes first: it lives at the root and is what everybody gets who speaks neither. */
export const LANGS = ['en', 'tr'] as const;

const root = new URL('../', import.meta.url);
export const read = <T>(path: string): T => JSON.parse(readFileSync(new URL(path, root), 'utf8')) as T;
export const all = (pattern: string): string[] => globSync(pattern, { cwd: root }).map((f) => f.replaceAll('\\', '/')).sort();
export const itemOf = (id: string): Item => read(existsSync(new URL(`boards/${id}/board.json`, root)) ? `boards/${id}/board.json` : `parts/${id}/part.json`);

/** One board or part with its place on the page. */
export interface Entry {
  item: Item;
  /** Address without the language: "parts/infineon/irlz44n/". */
  path: string;
  /** The name with the model in front: "IRLZ44N N-channel MOSFET". No two entries share one. */
  label: Text;
}

export interface Library {
  entries: Entry[];
  byId: ReadonlyMap<string, Entry>;
  items: ReadonlyMap<string, Item>;
  lessons: Lesson[];
  kits: Kit[];
  faults: Fault[];
}

/** Things under the same key, in the order they come. */
export function grouped<T, K>(list: Iterable<T>, key: (x: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const x of list) {
    const k = key(x);
    const group = groups.get(k);
    if (group) group.push(x);
    else groups.set(k, [x]);
  }
  return groups;
}

// Made once: a new one for each of the many thousand numbers took a third of the whole build. "1000 V" gets no point
// for the thousands: beside "3,3 V" a Turkish "1.000 V" looks like one volt.
const NUMBERS = { tr: new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 3, useGrouping: 'min2' }), en: new Intl.NumberFormat('en-US', { maximumFractionDigits: 3, useGrouping: 'min2' }) };
export const number = (v: number, lang: Lang): string => NUMBERS[lang].format(v);

/** A value with its unit, in the size people say it: 47000 mA is 47 A, 0.022 Ω is 22 mΩ. */
export function amount(name: LimitName, value: number, lang: Lang): string {
  const { unit } = LIMITS[name];
  const say = (v: number, u: string) => (u === '%' ? (lang === 'tr' ? `%${number(v, lang)}` : `${number(v, lang)}%`) : u === '×' ? number(v, lang) : `${number(v, lang)} ${u}`);
  if (unit === 'mA' && Math.abs(value) >= 1000) return say(value / 1000, 'A');
  if (unit === 'mA' && value && Math.abs(value) < 0.1) return say(value * 1000, 'µA');
  if (unit === 'KB' && value >= 1024) return value >= 1024 * 1024 ? say(value / 1024 / 1024, 'GB') : say(value / 1024, 'MB');
  if (unit === 'Ω' && value < 1) return say(value * 1000, 'mΩ');
  if (unit === 'kHz' && value >= 1000) return say(value / 1000, 'MHz');
  if (unit === 'Hz' && value >= 1000) return say(value / 1000, 'kHz');
  if (unit === 'MHz' && value >= 1000) return say(value / 1000, 'GHz');
  return say(value, unit);
}

const MEASURE = /^[\d.,–-]+(?: ?[x×] ?[\d.,]+)* ?(?:inch|inç|V|VDC|W|mm|cm|m|A|mA|µH|µF|nF|kΩ|Ω|ohm|lights?|LEDs?|ışık|x|×|bit|cell|pil|channels?|kanal|pins?|pin|points?|nokta|MHz|kHz|kg|g)?(?=[ ,-]|$)/;
/** Names of people and shops keep their capital in the middle of a name. */
const PROPER = /^(?:Hall|Zener|Schottky|Schmitt|Darlington|Bluetooth|NeoPixel|Peltier|Fahrenheit|Nokia|Arduino|Raspberry|Grove|Feather|Wi-Fi|Ethernet|Triac|Diac|N kanal|P kanal|N-channel|P-channel|Laser type K|Geiger)/;
/** The first letter small, unless it belongs to a short form or to a name. */
export const small = (s: string, lang: Lang): string => (PROPER.test(s) || /^\S*[A-Z0-9].*?[A-Z0-9]/.test(s.split(/[ ,]/)[0]!) || /^(?!E-)[A-Z](?:[ -]|$)/.test(s) ? s : s[0]!.toLocaleLowerCase(lang) + s.slice(1));

const plain = (s: string) => fold(s).replace(/[^a-z0-9]/g, '');
/** A word that somebody would type to find exactly this: letters with digits, or a name that the maker gave it. */
function isModel(word: string, item: Item): boolean {
  if ((MEASURE.test(word) && !/^\d{4}[A-Z]$/.test(word)) || !/^[a-z]?[A-Z0-9]/.test(word)) return false;
  if (/\d/.test(word) && /[A-Za-z]/.test(word)) return true;
  return plain(`${item.brand} ${item.name} ${item.chip ?? ''} ${(item.aliases ?? []).join(' ')}`).includes(plain(word)) && (/\d{3}/.test(word) || /^[A-Z]/.test(word));
}

/** Two names in a row without saying a word twice: "Grove Relay" and "relay module" are "Grove Relay module". */
function join(first: string, then: string): string {
  const [had, more] = [first.split(' '), then.split(' ')];
  if (more.every((w) => had.some((h) => fold(h) === fold(w)))) return first;
  const own = had.filter((w) => !/^[A-Z]{3,}$/.test(w) || !more.includes(w));
  return [...own, ...(fold(own.at(-1) ?? '') === fold(more[0]!) ? more.slice(1) : more)].join(' ');
}

/** "N-channel MOSFET (IRLZ44N)" the way people look for it: "IRLZ44N N-channel MOSFET". */
function labelOf(item: Item, lang: Lang): string {
  const title = titleOf(item)[lang];
  if (item.kind === 'board') return item.brand === 'Generic' || plain(title).includes(plain(item.brand)) ? title : join(item.brand, title);
  const [, what = title, inside] = /^(.*) \(([^()]+)\)$/.exec(title) ?? [];
  const pieces = inside?.split(', ') ?? [];
  const model = pieces.find((w) => isModel(w, item));
  const rest = pieces.filter((w) => w !== model);
  if (model) return `${join(model, small(what, lang))}${rest.length ? ` (${rest.join(', ')})` : ''}`;
  if (!item.title) return title;
  // The title says no model. The number of the product does, or the chip that people buy a display by.
  const words = [item.category === 'display' && !/^PCF/.test(item.chip ?? '') ? (item.chip ?? '') : '', ...item.name.replace(/[()"]/g, ' ').split(/[ ,/]+/)];
  const found = words.find((w) => /^(?:[A-Z]{2,}-?[A-Z]*\d|[A-Z]\d{2,}|\d{2,}[A-Z]{2})[\w-]*$/.test(w) && !MEASURE.test(w));
  return !found || plain(title).includes(plain(found)) ? title : join(found, small(title, lang));
}

function withLabels(items: Item[]): Entry[] {
  const entries = items.map((item): Entry => ({ item, path: `parts/${item.id}/`, label: { tr: labelOf(item, 'tr'), en: labelOf(item, 'en') } }));
  // Two things with the same name: the brand tells them apart, then the size or the number of the maker.
  const more: ((item: Item) => string)[] = [(i) => (i.brand === 'Generic' ? '' : i.brand), (i) => i.name];
  for (const lang of LANGS)
    for (const say of more) {
      const same = grouped(entries, (e) => fold(e.label[lang]));
      for (const group of same.values()) if (group.length > 1) for (const e of group) if (say(e.item) && !fold(e.label[lang]).includes(fold(say(e.item)))) e.label = { ...e.label, [lang]: `${e.label[lang]}, ${say(e.item)}` };
    }
  return entries;
}

export function library(): Library {
  const items = [...all('boards/*/*/board.json'), ...all('parts/*/*/part.json')].map((f) => read<Item>(f));
  const entries = withLabels(items);
  return {
    entries,
    byId: new Map(entries.map((e) => [e.item.id, e])),
    items: new Map(items.map((i) => [i.id, i])),
    lessons: all('content/lessons/*.json').map((f) => read<Lesson>(f)),
    kits: all('content/kits/*.json').map((f) => read<Kit>(f)).sort((a, b) => a.order - b.order),
    faults: read<Fault[]>('content/faults.json'),
  };
}

export type Family = 'board' | 'mosfet' | 'jfet' | 'bipolar' | 'zener' | 'diode' | 'trigger' | 'coupler' | 'regulator' | 'other';
/** What people ask about depends on how the thing works, not only on its shelf. */
export function familyOf(item: Item): Family {
  const has = (n: LimitName) => !!item.limits[n];
  if (item.kind === 'board') return 'board';
  if (has('transferPercent')) return 'coupler';
  if (item.category === 'semiconductor') {
    if (has('closeVolts')) return 'jfet';
    if (has('thresholdVolts') || has('turnOnVolts')) return 'mosfet';
    if (has('gateMilliamps')) return 'trigger';
    if (has('currentGain')) return 'bipolar';
    if (has('zenerVolts')) return 'zener';
    if (has('forwardVolts')) return 'diode';
  }
  return has('dropoutVolts') ? 'regulator' : 'other';
}

/** The words that datasheets use. Somebody who knows them looks for them. */
export function technical(name: LimitName, family: Family): string | undefined {
  const shared: Partial<Record<LimitName, string>> = { supplyVoltsMin: 'VCC min', supplyVoltsMax: 'VCC max', forwardVolts: 'VF', reverseVoltsMax: 'VR', zenerVolts: 'VZ', zenerOhms: 'ZZ', dropoutVolts: 'dropout', gateVolts: 'VGT', gateMilliamps: 'IGT', holdMilliamps: 'IH', transferPercent: 'CTR', inputHighVoltsMin: 'VIH', onOhms: 'RDS(on)', thresholdVolts: 'VGS(th)', turnOnVolts: 'VGS', closeVolts: 'VGS(off)', openMilliamps: 'IDSS', baseVolts: 'VBE', currentGain: 'hFE', powerWattsMax: 'Ptot' };
  if (name === 'switchVoltsMax') return family === 'mosfet' || family === 'jfet' ? 'VDS' : family === 'bipolar' ? 'VCEO' : undefined;
  if (name === 'switchMilliampsMax') return family === 'mosfet' ? 'ID' : family === 'bipolar' ? 'IC' : undefined;
  if (name === 'forwardMilliampsMax') return family === 'diode' || family === 'zener' ? 'IF' : undefined;
  if ((name === 'turnOnVolts' || name === 'onOhms') && family !== 'mosfet') return undefined;
  return shared[name];
}

/**
 * A name without what is only useful to somebody who already chose: sizes, notes in brackets, plugs. A sensor for many
 * things is called by its model alone: "Grove BME280 temperature, humidity and pressure sensor" is "Grove BME280 sensor".
 */
export function shortName(label: string): string {
  const [first, ...rest] = label.replace(/ \([^()]*\)/g, '').split(', ');
  const words = first!.split(' ');
  const model = words.findLastIndex((w) => /\d{2}/.test(w));
  const listed = rest.find((r) => / (?:and|ve) /.test(r)) ?? (rest.length > 1 && words.length === model + 2 ? rest.at(-1) : undefined);
  if (!listed || model < 0) return first!;
  const [thing] = first!.split(' with ');
  return thing !== first ? thing! : `${words.slice(0, model + 1).join(' ')} ${listed.replace(/ with .*/, '').split(' ').at(-1)}`;
}

export const pinName = (p: Item['pins'][number]): string => p.label ?? p.id;
/** What else a pin does. Some of it is a voltage, which has a comma in Turkish: "3,2-4,2 V". */
export const jobsOf = (p: Item['pins'][number], lang: Lang): string[] => (p.functions ?? []).map((f) => (lang === 'tr' && /^\d[\d.-]* ?V\b/.test(f) ? f.replaceAll('.', ',') : f));
/** A chip has legs, a module has pins, and a motor has ends that are wires or tabs. */
export const contactsOf = (item: Item): 'legs' | 'ends' | 'pins' => (item.category === 'motor' ? 'ends' : item.kind === 'part' && item.pins.some((p) => p.style === 'lead') ? 'legs' : 'pins');

/** What the page answers, in the words of a search, the most wanted first. */
function aspects(item: Item, lang: Lang, wires: boolean): string[] {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const pins = t({ legs: 'bacak bağlantısı', ends: 'kablo bağlantısı', pins: 'pinout' }[contactsOf(item)], 'pinout');
  // Without an Arduino the Turkish words for the pins already say "wiring".
  const wiring = wires ? [t('Arduino bağlantısı', 'Arduino wiring')] : lang === 'en' ? ['wiring'] : [];
  const limits = t('sınırları', 'limits');
  const f = familyOf(item);
  if (f === 'board') return [pins, t('pin gerilimi', 'pin voltage'), t('akım sınırı', 'current limits')];
  if (f === 'mosfet' || f === 'jfet') return [pins, t('kapı gerilimi', 'gate voltage'), limits];
  if (f === 'bipolar') return [pins, t('kazancı', 'gain'), limits];
  if (f === 'trigger') return [pins, t('tetik akımı', 'gate current'), limits];
  if (f === 'zener') return [t('gerilimi', 'voltage'), t('yönü', 'polarity'), limits];
  if (f === 'diode') return [t('yönü', 'polarity'), t('gerilim düşümü', 'forward voltage'), limits];
  if (f === 'regulator') return [pins, t('giriş gerilimi', 'input voltage'), t('akımı', 'current')];
  if (item.category === 'breadboard') return [t('nasıl kullanılır', 'how to use it'), t('delikleri', 'holes and rails')];
  if (item.category === 'passive' || item.category === 'switch' || item.category === 'led' || item.category === 'power') return [t('nasıl bağlanır', 'how to connect it'), limits];
  if (item.i2c) return [pins, t('I2C adresi', 'I2C address'), ...wiring];
  return [pins, ...wiring, item.limits['supplyVoltsMax'] ? t('besleme gerilimi', 'supply voltage') : limits];
}

/** Letters that a search shows of a title. */
const ROOM = 60;
/** The title of a page: the name, then what the page answers. `whole`: never leave a part of the name out. */
function titleFor(entry: Entry, lang: Lang, wires: boolean, whole: boolean): string {
  const label = entry.label[lang];
  const words = aspects(entry.item, lang, wires);
  const short = shortName(label);
  // Displays and stepper motors are looked for by their size, so the size stays and an answer goes.
  const sized = /\d in(?:ch|ç)|NEMA/.test(label) ? 1 : 2;
  for (const [n, w] of [[label, 3], [label, 2], [label, sized], [short, 3], [short, 2], [label, 1], [short.split(' with ')[0]!, 2]] as const) {
    if (whole && n !== label) continue;
    const title = `${n}: ${words.slice(0, w).join(', ')}`;
    if (title.length <= ROOM) return title;
  }
  return label.length <= ROOM || whole ? label : label.slice(0, ROOM).replace(/[ ,(]+\S*$/, '');
}
/** The titles of all entries. No two are the same. `wires`: the page shows how to wire it to an Arduino. */
export function titlesOf(entries: Entry[], lang: Lang, wires: (e: Entry) => boolean): Map<Entry, string> {
  const titles = new Map(entries.map((e) => [e, titleFor(e, lang, wires(e), false)]));
  for (const group of grouped(entries, (e) => titles.get(e)!).values()) if (group.length > 1) for (const e of group) titles.set(e, titleFor(e, lang, wires(e), true));
  return titles;
}

/**
 * How many pins a program can use. A wire that comes out at two places counts once: SDA of an Uno is A4 again.
 * Input-only pins count too, but not the one for the reference voltage.
 */
export function usablePins(item: Item): { all: number; analog: number; pwm: number } {
  const free = item.pins.filter((p) => !p.optional && (p.kind === 'io' || p.kind === 'input') && !/^[AV]REF/.test(p.id));
  const same = new Map<string, string>();
  const wire = (id: string): string => (same.has(id) ? wire(same.get(id)!) : id);
  for (const p of free) {
    for (const n of p.notes ?? []) {
      const name = n.text.en.match(/same (?:wire|pin|line) as (?:the )?(\w+)/i)?.[1];
      const twin = name && free.find((x) => x !== p && (x.id === name || x.label === name || x.id === `D${name}`));
      if (twin && wire(twin.id) !== wire(p.id)) same.set(wire(p.id), wire(twin.id));
    }
  }
  const count = (job: RegExp) => new Set(free.filter((p) => p.functions?.some((f) => job.test(f))).map((p) => wire(p.id))).size;
  return { all: new Set(free.map((p) => wire(p.id))).size, analog: count(/^ADC/), pwm: count(/^PWM/) };
}

/** Short facts out of the data, the most asked first. Never a value that is not in it. `list`: beside a name in a list, where nobody has to be told what the page has. */
export function factsOf(item: Item, lang: Lang, list = false): string[] {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const has = (n: LimitName) => limitOf(item, n)?.value;
  const say = (n: LimitName) => amount(n, has(n)!, lang);
  const out: string[] = [];
  const named = item.pins.filter((p) => p.kind !== 'nc').map(pinName);
  const names = [...new Set(named)].join(', ');
  const f = familyOf(item);
  if (f === 'board') {
    const n = usablePins(item);
    if (item.chip) out.push(item.chip);
    out.push(n.analog ? t(`${n.all} kullanılabilir pin (${n.analog} analog)`, `${n.all} usable pins (${n.analog} analog)`) : t(`${n.all} kullanılabilir pin`, `${n.all} usable pins`));
    if (has('logicVolts') !== undefined) out.push(t(`${say('logicVolts')} sinyal`, `${say('logicVolts')} signals`));
    if (has('ioVoltsMax') !== undefined) out.push(t(`pine en çok ${say('ioVoltsMax')}`, `at most ${say('ioVoltsMax')} on a pin`));
    if (has('ioMilliampsSafe') !== undefined) out.push(t(`pinden ${say('ioMilliampsSafe')}`, `${say('ioMilliampsSafe')} from a pin`));
    return out;
  }
  if (item.pins.length <= 8 && names.length <= 46 && item.pins.length > 1) out.push(`${t({ legs: 'bacakları', ends: 'uçları', pins: 'pinleri' }[contactsOf(item)], { legs: 'legs', ends: 'connections', pins: 'pins' }[contactsOf(item)])} ${names}`);
  else if (item.pins.length > 1 && item.pins.length < 200) out.push(list ? t(`${item.pins.length} pin`, `${item.pins.length} pins`) : t(`${item.pins.length} pinin adı ve görevi`, `all ${item.pins.length} pins with names and jobs`));
  if (item.i2c) out.push(t(`I2C adresi ${item.i2c.addresses.slice(0, 3).join(', ')}`, `I2C address ${item.i2c.addresses.slice(0, 3).join(', ')}`));
  const [low, high] = [has('supplyVoltsMin'), has('supplyVoltsMax')];
  if (low !== undefined && high !== undefined) out.push(low === high ? t(`${say('supplyVoltsMax')} besleme`, `${say('supplyVoltsMax')} supply`) : t(`${number(low, lang)}-${say('supplyVoltsMax')} besleme`, `${number(low, lang)} to ${say('supplyVoltsMax')} supply`));
  else if (high !== undefined) out.push(t(`besleme en çok ${say('supplyVoltsMax')}`, `supply at most ${say('supplyVoltsMax')}`));
  if (has('zenerVolts') !== undefined) out.push(t(`${say('zenerVolts')} tutar`, `holds ${say('zenerVolts')}`));
  if (has('turnOnVolts') !== undefined) out.push(t(`${say('turnOnVolts')} ile tam açılır`, `fully open at ${say('turnOnVolts')}`));
  if (has('switchVoltsMax') !== undefined && has('switchMilliampsMax') !== undefined) out.push(t(`en çok ${say('switchVoltsMax')}, ${say('switchMilliampsMax')}`, `up to ${say('switchVoltsMax')} and ${say('switchMilliampsMax')}`));
  if (has('currentGain') !== undefined) out.push(t(`kazancı ${say('currentGain')}`, `gain ${say('currentGain')}`));
  if (has('onOhms') !== undefined && f === 'mosfet') out.push(t(`açıkken ${say('onOhms')}`, `${say('onOhms')} when open`));
  if ((f === 'diode' || item.category === 'led') && has('forwardVolts') !== undefined) out.push(t(`üstünde ${say('forwardVolts')} kalır`, `drops ${say('forwardVolts')}`));
  if (f === 'diode' && has('forwardMilliampsMax') !== undefined) out.push(t(`en çok ${say('forwardMilliampsMax')}`, `up to ${say('forwardMilliampsMax')}`));
  if (has('railMilliampsMax') !== undefined) out.push(t(`${say('railMilliampsMax')} verir`, `gives ${say('railMilliampsMax')}`));
  if (has('coilOhms') !== undefined) out.push(t(`bobini ${say('coilOhms')}`, `coil ${say('coilOhms')}`));
  if (has('capacityMilliampHours') !== undefined) out.push(say('capacityMilliampHours'));
  return out;
}

/** Joins parts while there is room: a search shows about 155 letters. */
export function fill(start: string, parts: string[], room = 156, between = ', '): string {
  let text = start;
  for (const p of parts) if (text.length + p.length + between.length <= room) text += (text === start ? '' : between) + p;
  return text;
}
/** As many of the sentences as there is room for. It stops at the first that does not fit: the next one leans on it. */
export function tell(start: string, sentences: string[], room = 158): string {
  let text = start;
  for (const s of sentences) {
    if (text.length + s.length + 1 > room) break;
    text += ` ${s}`;
  }
  return text;
}

export function describe(entry: Entry, lang: Lang): string {
  const { item } = entry;
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const ends = [
    item.guide?.length ? t(`${item.guide.length} adımda bağlantı, kaynaklı değerler.`, `Wiring in ${item.guide.length} steps, values with their source.`) : t('Değerler kaynağıyla.', 'Values with their source.'),
    t('Değerler kaynağıyla.', 'Values with their source.'),
  ];
  const facts = factsOf(item, lang);
  const body = fill(`${entry.label[lang]}: `, facts, 156 - ends[1]!.length - 2);
  const closed = (text: string) => `${text} ${ends.find((e) => text.length + e.length + 1 <= 158) ?? ''}`.trim();
  const text = closed(facts.length ? `${body}.` : `${entry.label[lang]}.`);
  // Little is known: the sentence of the catalogue says more.
  return text.length >= 90 ? text : closed(tell(facts.length ? `${body}.` : `${entry.label[lang]}.`, item.summary[lang].split(/(?<=\.) /)));
}

/** How the shelves are called on the page: whole words that also stand alone in a title. */
export const SHELF: Record<Category, Text> = {
  board: { tr: 'Arduino, ESP32 ve diğer kartlar', en: 'Arduino, ESP32 and other boards' },
  breadboard: { tr: 'Breadboard', en: 'Breadboards' },
  passive: { tr: 'Direnç, kondansatör ve bobin', en: 'Resistors, capacitors and coils' },
  led: { tr: 'LED ve ışık', en: 'LEDs and lights' },
  switch: { tr: 'Düğme ve anahtar', en: 'Buttons and switches' },
  sensor: { tr: 'Sensörler', en: 'Sensors' },
  display: { tr: 'Ekranlar', en: 'Displays' },
  motor: { tr: 'Motor ve servo', en: 'Motors and servos' },
  sound: { tr: 'Buzzer ve hoparlör', en: 'Buzzers and speakers' },
  driver: { tr: 'Motor sürücüler', en: 'Motor drivers' },
  module: { tr: 'Modüller', en: 'Modules' },
  semiconductor: { tr: 'Transistör, MOSFET ve diyot', en: 'Transistors, MOSFETs and diodes' },
  chip: { tr: 'Entegreler', en: 'Chips (ICs)' },
  power: { tr: 'Regülatör, pil ve güç', en: 'Regulators, batteries and power' },
};
