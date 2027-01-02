// The page of one board or part: everything the catalogue knows about it, as plain text and tables.
import { CATEGORY, FIT, FUNCTION_HELP, PIN_KIND } from '../apps/desktop/src/texts.ts';
import { FEATURES, fold, isLimitName, LIMITS, limitOf, type Item, type Limit, type LimitName, type Pin, type Text } from '../packages/catalog/src/index.ts';
import { fitPart, type Fit, type Lesson } from '../packages/project/src/index.ts';
import { doesHere } from '../packages/sketch/src/index.ts';
import { legNumbers, pinoutPicture } from './drawing.ts';
import { amount, contactsOf, describe, factsOf, familyOf, grouped, jobsOf, LANGS, number, pinName, SHELF, technical, titlesOf, usablePins, type Entry, type Lang, type Library } from './library.ts';
import { esc, glue, LICENCE, pick, publisher, REPOSITORY, type Links, type Page } from './page.ts';

/** The boards that most people have on their desk: the pages say which pin goes where on them. */
const DESK = ['arduino/uno-r3', 'doit/esp32-devkit-v1', 'raspberry-pi/pico'] as const;
/** Parts that beginners buy first. The page of a board says how they get along with it. */
const FIRST = ['generic/hc-sr04', 'aosong/dht22', 'generic/bme280-module', 'generic/ssd1306-128x64-i2c', 'towerpro/sg90', 'generic/relay-module-5v-1', 'generic/lcd1602-i2c', 'generic/hc-sr501', 'generic/l298n-module', 'generic/rfid-rc522', 'adafruit/neopixel-ring-16'];
/** With more contacts than this it is a breadboard: rows of holes, not pins with names. */
const HOLES = 200;

export const drawingFile = (e: Entry): string => `${e.path}${e.item.id.split('/')[1]}.svg`;
export const pinoutName = (e: Entry): string | undefined => (e.item.pins.length < HOLES ? `${e.path}${e.item.id.split('/')[1]}-pinout.svg` : undefined);
export const brandFolder = (item: Item): string => item.id.split('/')[0]!;
export const kindPath = (item: Pick<Item, 'category'>): string => `parts/kind/${item.category}/`;
export const brandPath = (item: Item): string => `parts/brand/${brandFolder(item)}/`;

/** What the pages of the items need from each other. Worked out once for both languages. */
export interface Neighbours {
  fits: ReadonlyMap<Entry, Fit[]>;
  used: ReadonlyMap<string, Lesson[]>;
  similar: ReadonlyMap<Entry, Entry[]>;
}

const SPLIT = /[^a-z0-9+.]+/;
/** The name of a model ("bme280", "l298n"), not a size or a voltage ("8x8", "3.3v"). */
const MODEL = /^(?!\d+[x.]?\d*[a-z]{0,2}$)(?=.*[a-z])(?=.*\d\d)[a-z0-9]{4,}$/;
/** Entries with the most rare words in common: the same chip counts for a lot, the word "sensor" for nothing. Parts of two kinds are alike only by a model: a chip and the module that carries it. */
function similarTo(lib: Library): Map<Entry, Entry[]> {
  const words = new Map(lib.entries.map((e) => [e, new Set(fold([e.label.en, e.item.name, e.item.chip ?? '', ...(e.item.aliases ?? [])].join(' ')).split(SPLIT).filter((w) => w.length > 1))]));
  const having = new Map<string, Entry[]>();
  for (const [e, own] of words)
    for (const w of own) {
      const same = having.get(w);
      if (same) same.push(e);
      else having.set(w, [e]);
    }
  const rare = (n: number) => Math.log(lib.entries.length / n);
  return new Map(
    lib.entries.map((e) => {
      const points = new Map<Entry, number>();
      for (const w of words.get(e)!) {
        const same = having.get(w)!;
        const model = MODEL.test(w);
        if (same.length < 100)
          for (const o of same) {
            if (o !== e && o.item.kind === e.item.kind && (model || o.item.category === e.item.category)) points.set(o, (points.get(o) ?? 0) + rare(same.length) * (model ? 2 : 1));
          }
      }
      return [e, [...points].filter(([, p]) => p > 4).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([o]) => o)];
    }),
  );
}

/** The examples that a part is in. */
export function usedIn(lib: Library): Map<string, Lesson[]> {
  const pairs = lib.lessons.flatMap((l) => [...new Set(l.project.items.map((p) => p.item))].map((id): [string, Lesson] => [id, l]));
  return new Map([...grouped(pairs, ([id]) => id)].map(([id, own]) => [id, own.map(([, l]) => l)]));
}

export function neighbours(lib: Library): Neighbours {
  const boards = DESK.map((id) => lib.items.get(id)!);
  return { fits: new Map(lib.entries.filter((e) => e.item.kind === 'part' && e.item.pins.length < HOLES).map((e) => [e, boards.map((b) => fitPart(e.item, b))])), used: usedIn(lib), similar: similarTo(lib) };
}

/** Whether the page can say how to wire it to an Arduino Uno. */
const wired = (fit: Fit | undefined): boolean => !!fit && (fit.level === 'ok' || fit.level === 'extra') && fit.wiring.length > 1;

const td = (inside: string, head = '') => `<td${head ? ` data-h="${esc(head)}"` : ''}>${inside}</td>`;
/** A table whose empty columns are left out. On a phone every row becomes a small list, so each cell knows the name of its column. */
export function table(heads: string[], rows: string[][], about: string, kind = ''): string {
  const shown = heads.map((_, c) => rows.some((r) => r[c]));
  const cells = (r: string[]) => r.map((cell, c) => (!shown[c] ? '' : c === 0 ? `<th scope="row">${cell}</th>` : cell ? td(cell, heads[c]) : '<td></td>')).join('');
  return `<table${kind && ` class="${kind}"`}><caption>${esc(about)}</caption><thead><tr>${heads.map((h, c) => (shown[c] ? `<th scope="col">${esc(h)}</th>` : '')).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r)}</tr>`).join('\n')}</tbody></table>`;
}

/** What the letters on the legs of transistors and diodes stand for. */
const LETTERS: Record<string, Text> = {
  G: { tr: 'Gate (kapı)', en: 'Gate' },
  D: { tr: 'Drain (akaç)', en: 'Drain' },
  S: { tr: 'Source (kaynak)', en: 'Source' },
  B: { tr: 'Base (beyz)', en: 'Base' },
  C: { tr: 'Collector (kolektör)', en: 'Collector' },
  E: { tr: 'Emitter (emiter)', en: 'Emitter' },
  A: { tr: 'Anot', en: 'Anode' },
  K: { tr: 'Katot', en: 'Cathode' },
};

const says = (notes: Pin['notes'], lang: Lang) => (notes ?? []).map((n) => (n.level === 'info' ? esc(n.text[lang]) : `<span class="${n.level}">${esc(n.text[lang])}</span>`)).join(' ');

function pinTable(item: Item, lang: Lang): string {
  const t = pick(lang);
  const legs = legNumbers(item);
  // "No direction" is true for a leg of a resistor, but tells nobody anything.
  const kind = (p: Pin) => (p.kind === 'passive' ? '' : p.kind === 'control' && item.kind === 'part' ? t('Parçayı yöneten pin', 'Controls the part') : PIN_KIND[p.kind][lang]);
  const order = legs.size ? [...item.pins].sort((a, b) => legs.get(a.id)! - legs.get(b.id)!) : item.pins;
  const rows = order.map((p) => {
    const name = pinName(p);
    // "GPIO21" beside "D21" helps, "GND2" beside "GND" does not.
    const other = name !== p.id && fold(p.id.replace(/[_-]?\d+$/, '')) !== fold(name) && !(item.pins.filter((o) => pinName(o) === name).length > 1 && /_\d+$/.test(p.id)) ? ` <span class="soft">${esc(p.id)}</span>` : '';
    const letter = item.category === 'semiconductor' ? LETTERS[p.id] : undefined;
    const jobs = jobsOf(p, lang).filter((f) => f !== name && !(p.volts !== undefined && /^[\d.,]+ ?V$/.test(f))).map(esc);
    return [legs.size ? String(legs.get(p.id)) : '', `<b>${esc(name)}</b>${letter ? ` <span class="soft">${letter[lang]}</span>` : other}`, kind(p), jobs.join(', '), p.volts === undefined ? '' : `${number(p.volts, lang)} V`, says(p.notes, lang)];
  });
  const heads = [t('Bacak', 'Leg'), t('Ad', 'Name'), t('Türü', 'Kind'), t('Başka görevleri', 'Other jobs'), t('Gerilim', 'Voltage'), t('Bilmen gereken', 'Good to know')];
  const cut = legs.size ? 0 : 1;
  return table(heads.slice(cut), rows.map((r) => r.slice(cut)), t('Pinlerin adları ve görevleri', 'Names and jobs of the pins'), 'legs');
}

/** The words of the pin table, explained once. */
function glossary(item: Item, lang: Lang): string {
  const used = [...new Set(item.pins.flatMap((p) => p.functions ?? []))];
  const known = FUNCTION_HELP.flatMap(([match, help]): [string, Text][] => {
    const hits = used.filter((f) => match.test(f));
    return hits.length ? [[hits.length === 1 ? hits[0]! : hits[0]!.replace(/^(SPI|ADC|DAC|TOUCH).*/, '$1'), help]] : [];
  });
  return known.length ? `<dl class="words">${known.map(([w, help]) => `<div><dt>${esc(w)}</dt><dd>${esc(help[lang])}</dd></div>`).join('')}</dl>` : '';
}

const sourceLink = (item: Item, id: string, where = ''): string => {
  const source = item.sources.find((s) => s.id === id);
  return source ? `<a href="${esc(source.url)}">${esc(where || source.title)}</a>` : esc(where);
};

function limitRows(item: Item, lang: Lang): string[][] {
  const t = pick(lang);
  const family = familyOf(item);
  const name = (n: LimitName) => {
    const word = technical(n, family);
    return `${esc(LIMITS[n].label[lang])}${word ? ` <span class="soft">${esc(word)}</span>` : ''}`;
  };
  const value = (n: LimitName, l: Limit) => {
    if (!l.by) return amount(n, l.value, lang);
    const prop = item.props?.[l.by.prop];
    const word = (v: string) => (prop?.type === 'choice' ? (prop.options.find((o) => o.value === v)?.label[lang] ?? v) : `${v}${prop && 'unit' in prop ? ` ${prop.unit}` : ''}`);
    return Object.entries(l.by.values).map(([v, x]) => `${esc(word(v))}: ${amount(n, x, lang)}`).join('<br>');
  };
  const when = (l: Limit) => [l.when?.[lang], l.ofSupply === undefined ? '' : t(`beslemenin ${number(l.ofSupply, lang)} katı`, `${number(l.ofSupply, lang)} times the supply`)].filter(Boolean).map((s) => esc(s!)).join('. ');
  const rows = Object.entries(item.limits).flatMap(([n, l]) => (isLimitName(n) ? [[name(n), `<b>${glue(value(n, l))}</b>`, when(l), sourceLink(item, l.source, l.where)]] : []));
  // Pins with a value of their own, those with the same one in one row.
  const own = item.pins.flatMap((p) => Object.entries(p.limits ?? {}).flatMap(([n, l]) => (isLimitName(n) ? [{ pin: pinName(p), n: n as LimitName, l }] : [])));
  for (const group of grouped(own, ({ n, l }) => `${n}${l.value}${l.when?.en ?? ''}${l.where ?? ''}`).values()) {
    const { n, l } = group[0]!;
    const pins = [...new Set(group.map((g) => g.pin))];
    rows.push([`${name(n)}<br><span class="soft">${pins.length > 1 ? t('pinler', 'pins') : 'pin'} ${esc(pins.join(', '))}</span>`, `<b>${glue(value(n, l))}</b>`, when(l), sourceLink(item, l.source, l.where)]);
  }
  return rows;
}

/** The few values somebody looks for first. All of them follow in the table. */
function quick(item: Item, lang: Lang, wires: boolean): [string, string][] {
  const t = pick(lang);
  const has = (n: LimitName) => limitOf(item, n)?.value;
  // A value that holds only under a condition says so, if that fits beside it.
  const short = (n: LimitName) => {
    const when = item.limits[n]?.when?.[lang];
    return when && when.length < 60 ? `<span class="soft when">${esc(glue(when))}</span>` : '';
  };
  const wanted: Record<ReturnType<typeof familyOf>, LimitName[]> = {
    board: ['logicVolts', 'ioVoltsMax', 'ioMilliampsSafe', 'railMilliampsMax', 'supplyMilliamps', 'sleepMilliamps', 'clockMegahertz', 'flashKilobytes', 'ramKilobytes', 'psramKilobytes'],
    mosfet: ['switchVoltsMax', 'switchMilliampsMax', 'turnOnVolts', 'thresholdVolts', 'onOhms'],
    jfet: ['switchVoltsMax', 'closeVolts', 'openMilliamps'],
    bipolar: ['switchVoltsMax', 'switchMilliampsMax', 'currentGain', 'baseVolts', 'powerWattsMax'],
    zener: ['zenerVolts', 'powerWattsMax', 'zenerMilliamps', 'forwardVolts'],
    diode: ['forwardVolts', 'forwardMilliampsMax', 'reverseVoltsMax'],
    trigger: ['switchVoltsMax', 'switchMilliampsMax', 'gateMilliamps', 'gateVolts', 'holdMilliamps'],
    coupler: ['forwardVolts', 'transferPercent', 'switchVoltsMax', 'switchMilliampsMax'],
    regulator: ['supplyVoltsMin', 'supplyVoltsMax', 'railMilliampsMax', 'dropoutVolts'],
    other: ['supplyMilliamps', 'logicVolts', 'ioVoltsMax', 'switchVoltsMax', 'switchMilliampsMax', 'forwardVolts', 'coilOhms', 'capacityMilliampHours', 'bandwidthKilohertz', 'powerWattsMax', 'toneHertz', 'inductanceMicrohenries', 'voltsMax'],
  };
  const family = familyOf(item);
  const out: [string, string][] = [];
  if (item.kind === 'board') {
    const n = usablePins(item);
    if (item.chip) out.push([t('Çip', 'Chip'), esc(item.chip)]);
    const kinds = [...(n.analog ? [`${n.analog} analog`] : []), ...(n.pwm ? [`${n.pwm} PWM`] : [])].join(', ');
    out.push([t('Kullanılabilir pin', 'Usable pins'), `${n.all}${kinds && ` (${kinds})`}`]);
  }
  const [low, high] = [has('supplyVoltsMin'), has('supplyVoltsMax')];
  if (family === 'other' && low !== undefined && high !== undefined) out.push([t('Besleme', 'Supply'), low === high ? amount('supplyVoltsMax', high, lang) : t(`${number(low, lang)} ile ${number(high, lang)} V arası`, `${number(low, lang)} to ${number(high, lang)} V`)]);
  else if (family === 'other' && high !== undefined) out.push([LIMITS.supplyVoltsMax.label[lang], amount('supplyVoltsMax', high, lang)]);
  if (item.i2c) out.push([t('I2C adresi', 'I2C address'), item.i2c.addresses.map((a) => `<code>${esc(a)}</code>`).join(' ')]);
  for (const n of wanted[family]) if (has(n) !== undefined && out.length < 9 && !item.limits[n]!.by) out.push([`${esc(LIMITS[n].label[lang])}${technical(n, family) ? ` <span class="soft">${technical(n, family)}</span>` : ''}${short(n)}`, amount(n, has(n)!, lang)]);
  out.push([t('Simülatörde', 'In the simulator'), doesHere(item)[lang]]);
  if (item.features?.length) out.push([t('Üzerinde', 'On board'), item.features.map((f) => FEATURES[f.what][lang]).join(', ')]);
  if (wires) out.push([t('Arduino Uno ile', 'With an Arduino Uno'), `<a href="#${t('baglanti', 'wiring')}">${t('bağlantı tablosu', 'wiring table')}</a>`]);
  return out;
}

/** The name of a pin that somebody finds on the board and in the program. */
const boardPin = (board: Item, id: string): string => {
  const pin = board.pins.find((p) => p.id === id)!;
  const name = pinName(pin);
  // An Uno has its I2C wires twice, and most drawings show the other place.
  const twin = pin.notes?.map((n) => n.text.en.match(/^The same wire as (\w+)\.$/)?.[1]).find(Boolean);
  if (twin) return `${name} (${twin})`;
  return /^GPIO\d/.test(id) && name !== id ? `${name} (${id})` : /^[A-Z]/.test(name) && !/[←→]/.test(name) ? name : id.replace(/^(GND|3V3|5V|VIN)_?\d+$/, '$1');
};

function wiringTable(e: Entry, fits: Fit[], lib: Library, to: Links, lang: Lang): string {
  const t = pick(lang);
  const good = fits.flatMap((fit, i) => (fit.wiring.length && fit.level !== 'no' ? [{ fit, board: lib.byId.get(DESK[i]!)! }] : []));
  if (!good.length) return '';
  const pins = e.item.pins.filter((p) => good.some(({ fit }) => fit.wiring.some(([a]) => a === p.id)));
  const rows = pins.map((p) => [esc(pinName(p)), ...good.map(({ fit, board }) => esc(fit.wiring.filter(([a]) => a === p.id).map(([, b]) => boardPin(board.item, b)).join(', ')))]);
  const levels = good.map(({ fit, board }) => `<li><strong><a href="${to.page(board.path)}">${esc(board.label[lang])}</a>: ${esc(FIT[fit.level][lang].toLocaleLowerCase(lang))}.</strong> ${fit.reasons.filter((r) => r.level === fit.level || r.level === 'extra').map((r) => esc(r.text[lang])).join(' ')}</li>`);
  return `<h3>${t('Hangi pin nereye', 'Which pin goes where')}</h3>
${table([esc(t('Parçanın pini', 'Pin of the part')), ...good.map(({ board }) => board.label[lang])], rows, t(`${e.label.tr} için bağlantı`, `Wiring of the ${e.label.en}`))}
<ul class="fits">${levels.join('')}</ul>`;
}

const linkTo = (e: Entry, to: Links, lang: Lang, more = '') => `<li><a href="${to.page(e.path)}">${esc(e.label[lang])}</a>${more}</li>`;

function addresses(item: Item, lang: Lang): string {
  if (!item.i2c) return '';
  const t = pick(lang);
  const { addresses: list, leg, legs, bare } = item.i2c;
  const name = (id: string) => esc(pinName(item.pins.find((p) => p.id === id) ?? { id, at: [0, 0], kind: 'control' }));
  const code = (a: string) => `<code>${esc(a)}</code>`;
  const joined: [keyof NonNullable<typeof leg>, string][] = [['ground', 'GND'], ['plus', t('artı', 'plus')], ['sda', 'SDA'], ['scl', 'SCL']];
  const how = leg
    ? `<ul>${joined.flatMap(([k, word]) => (leg[k] ? [`<li>${t(`${name(leg.pin)} pini ${word} ucuna bağlıysa`, `${name(leg.pin)} on ${word}`)}: ${code(leg[k]!)}</li>`] : [])).join('')}</ul>`
    : legs?.length
      ? `<p>${t(`Adresi ${legs.map(name).join(', ')} ${legs.length > 1 ? 'pinleri' : 'pini'} seçer. Boş ya da GND'ye bağlı pin 0, artıya bağlı pin 1 sayılır.`, `The ${legs.length > 1 ? 'pins' : 'pin'} ${legs.map(name).join(', ')} ${legs.length > 1 ? 'choose' : 'chooses'} the address. A pin that is loose or on GND counts 0, a pin on plus counts 1.`)}</p>`
      : '';
  return `<section><h2 id="i2c">${t('I2C adresi', 'I2C address')}</h2>
<p>${list.length > 1 ? t(`${code(list[0]!)} adresiyle gelir. Seçilebilen adresler: ${list.map(code).join(', ')}.`, `It comes with the address ${code(list[0]!)}. It can have ${list.map(code).join(', ')}.`) : t(`Adresi ${code(list[0]!)}, değiştirilemez.`, `Its address is ${code(list[0]!)} and cannot be changed.`)} ${bare ? t('SDA ve SCL için direnç getirmez; ikisini de 4,7 kΩ ile artıya bağla.', 'It brings no resistors for SDA and SCL along: connect each to plus through 4.7 kΩ.') : ''} ${t('Kaynak:', 'Source:')} ${sourceLink(item, item.i2c.source)}</p>${how}</section>`;
}

const plain = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, '');
const calledBy = (item: Item) => [plain(item.id.split('/').at(-1)!), plain(item.name)];
const taken = new WeakMap<Library, Set<string>>();
/**
 * Names under which it is sold. The other names of the catalogue are words for its search: plain words, the chip on a board and even relatives
 * are among them, and an IRFZ44N is no IRLZ44N. Only the model itself, written shorter or longer, is a name.
 */
export function otherNames(item: Item, lib: Library): string[] {
  let all = taken.get(lib);
  if (!all) taken.set(lib, (all = new Set(lib.entries.flatMap((e) => calledBy(e.item)))));
  const own = calledBy(item);
  const model = item.name.split(' ')[0]!;
  return (item.aliases ?? []).filter((a) => {
    const p = plain(a);
    // One word without a number is a family ("Grove"), a size is no name either.
    if (p.length < 4 || !/^[A-Z0-9]/.test(a) || !/[\d ]/.test(a) || /inch/.test(a) || all.has(p)) return false;
    return own.some((o) => p.includes(o) || (o.includes(p) && p.length >= o.length / 2)) || (item.kind !== 'board' && /\d/.test(model) && plain(model).length > 4 && p.endsWith(plain(model)));
  });
}

function body(e: Entry, lang: Lang, lib: Library, near: Neighbours, to: Links): string {
  const { item } = e;
  const t = pick(lang);
  const label = e.label[lang];
  const fits = near.fits.get(e) ?? [];
  const lessons = near.used.get(item.id) ?? [];
  const similar = near.similar.get(e) ?? [];
  const pins = item.pins.length < HOLES && item.pins.length > 0;
  const limits = limitRows(item, lang);
  const danger = grouped(item.pins.flatMap((p) => (p.notes ?? []).filter((n) => n.level === 'danger').map((n) => ({ pin: pinName(p), text: n.text[lang] }))), (n) => n.text);
  const things = item.drawing.flatMap((s) => (s.title ? [{ title: s.title[lang], info: s.info?.[lang] ?? '' }] : [])).filter((x, i, a) => a.findIndex((y) => y.title === x.title && y.info === x.info) === i);
  const wiring = wiringTable(e, fits, lib, to, lang);
  const picture = pinoutName(e);
  const alt = pins ? t(`${label} çizimi ve pinlerinin adları`, `Drawing of the ${label} with the names of its pins`) : t(`${label} çizimi`, `Drawing of the ${label}`);
  const made = item.brand === 'Generic' ? item.name : item.name.toLowerCase().includes(item.brand.toLowerCase()) ? item.name : `${item.brand} ${item.name}`;
  // Names under which people know it, without the one that the page has already.
  const aliases = [made, ...otherNames(item, lib)].filter((x, i, a) => fold(x) !== fold(label) && a.findIndex((y) => fold(y) === fold(x)) === i);
  const ids = { pins: t('pinler', 'pins'), values: t('degerler', 'values'), wiring: t('baglanti', 'wiring'), sources: t('kaynaklar', 'sources') };
  const jump = [...(pins ? [[ids.pins, t({ legs: 'Bacaklar', ends: 'Uçlar', pins: 'Pinler' }[contactsOf(item)], 'Pins')]] : []), ...(limits.length ? [[ids.values, t('Değerler', 'Values')]] : []), ...(item.guide?.length || wiring ? [[ids.wiring, t('Bağlantı', 'Wiring')]] : []), ...(lessons.length ? [[t('ornekler', 'examples'), t('Örnekler', 'Examples')]] : []), [ids.sources, t('Kaynaklar', 'Sources')]] as [string, string][];
  const partners = item.kind === 'board' ? FIRST.map((id) => lib.byId.get(id)!).map((p) => ({ p, fit: fitPart(p.item, item) })).filter(({ fit }) => fit.level !== 'unknown') : [];
  return `<article class="item">
<header>
<h1>${esc(glue(label)).replace(/[NP]-channel/, '<span class="whole">$&</span>')}</h1>
<p class="lead">${esc(item.summary[lang])}</p>
</header>
<div class="desk">
<figure>${pinoutPicture(item, to.file(drawingFile(e)), alt)}${picture ? `<figcaption><a href="${to.file(picture)}" download>${t('Çizimi indir (SVG)', 'Save the drawing (SVG)')}</a> <span class="soft">CC BY-SA 4.0</span></figcaption>` : ''}</figure>
<div class="facts">
<dl>${quick(item, lang, wired(fits[0])).map(([a, b]) => `<div><dt>${a}</dt><dd>${glue(b)}</dd></div>`).join('')}</dl>
<p class="go"><a class="button main" href="${to.demo(`#/parts/${item.id}`)}">${t('Programda aç', 'Open in the program')}</a><a class="button" href="${to.page('#download')}">${t('Programı indir', 'Download the program')}</a></p>
<nav class="jump" aria-label="${t('Bu sayfada', 'On this page')}">${jump.map(([id, name]) => `<a href="#${id}">${name}</a>`).join('')}</nav>
</div>
</div>
${pins ? `<section><h2 id="${ids.pins}">${t({ legs: 'Bacakları', ends: 'Uçları', pins: 'Pinleri' }[contactsOf(item)], 'Pinout')}</h2>${pinTable(item, lang)}${glossary(item, lang)}</section>` : ''}
${limits.length ? `<section><h2 id="${ids.values}">${t('Değerler ve sınırlar', 'Values and limits')}</h2><p class="soft">${t('Her değer bir belgeden gelir; bağlantı belgeyi açar. Burada olmayan bir değer belgelerde bulunamamıştır.', 'Every value comes from a document, and the link opens it. A value that is missing here was not found in one.')}</p>${table([t('Değer', 'Value'), '', t('Koşul', 'Condition'), t('Kaynak', 'Source')], limits, t('Değerler ve sınırlar', 'Values and limits'))}</section>` : ''}
${addresses(item, lang)}
${item.guide?.length || wiring || danger.size ? `<section><h2 id="${ids.wiring}">${t('Nasıl bağlanır', 'How to connect it')}</h2>
${danger.size ? `<div class="beware"><h3>${t('Dikkat', 'Watch out')}</h3><ul>${[...danger].map(([text, list]) => `<li><strong>${esc([...new Set(list.map((n) => n.pin))].slice(0, 8).join(', '))}:</strong> ${esc(text)}</li>`).join('')}</ul></div>` : ''}
${item.guide?.length ? `<ol class="steps">${item.guide.map((s) => `<li>${esc(s.text[lang])}</li>`).join('')}</ol>` : ''}
${wiring}</section>` : ''}
${lessons.length ? `<section><h2 id="${t('ornekler', 'examples')}">${t('Bununla yapılan örnekler', 'Examples that use it')}</h2><ul class="names">${lessons.slice(0, 14).map((l) => `<li><a href="${to.page(`examples/${l.id}/`)}">${esc(l.title[lang])}</a></li>`).join('')}</ul></section>` : ''}
${partners.length ? `<section><h2>${t('Çok kullanılan parçalar bu kartla çalışır mı', 'Do common parts work with this board')}</h2>${table([t('Parça', 'Part'), t('Sonuç', 'Result'), t('Neden', 'Why')], partners.map(({ p, fit }) => [`<a href="${to.page(p.path)}">${esc(p.label[lang])}</a>`, `<span class="fit ${fit.level}">${esc(FIT[fit.level][lang])}</span>`, fit.reasons.filter((r) => r.level === fit.level).slice(0, 2).map((r) => esc(r.text[lang])).join(' ')]), t('Parçaların bu karta uygunluğu', 'How parts get along with this board'))}</section>` : ''}
${things.length ? `<section><h2>${item.kind === 'board' ? t('Kartın üzerinde ne var', 'What is on the board') : t('Üzerinde ne var', 'What is on it')}</h2><dl class="things">${things.map((x) => `<div><dt>${esc(x.title)}</dt>${x.info ? `<dd>${esc(x.info)}</dd>` : ''}</div>`).join('')}</dl></section>` : ''}
${similar.length ? `<section><h2>${item.kind === 'board' ? t('Benzer kartlar', 'Similar boards') : t('Benzer parçalar', 'Similar parts')}</h2><ul class="rows">${similar.map((s) => linkTo(s, to, lang, `<span class="soft">${esc(glue(factsOf(s.item, lang, true).slice(0, 3).join(' · ')))}</span>`)).join('')}</ul></section>` : ''}
<section><h2 id="${ids.sources}">${t('Kaynaklar', 'Sources')}</h2>
<ul class="sources">${item.sources.map((s) => `<li><a href="${esc(s.url)}">${esc(s.title)}</a> <span class="soft">${t(`${day(s.accessed, lang)} tarihinde okundu`, `read on ${day(s.accessed, lang)}`)}</span></li>`).join('')}</ul>
<p>${item.review.state === 'checked' ? t('Pinler ve değerler bu belgelerle ikinci kez karşılaştırıldı.', 'The pins and the values were compared with these documents a second time.') : t('Bu sayfa taslaktır: pinler ve değerler belgelerle daha ikinci kez karşılaştırılmadı.', 'This page is a draft: nobody has compared the pins and the values a second time yet.')} <a href="${REPOSITORY}/issues">${t('Yanlış bulduysan yaz', 'Tell us if you find a mistake')}</a>.</p>
<details lang="en"><summary>${t('Çizimin ölçüleri ve açık kalanlar (İngilizce)', 'Where the drawing comes from and what is still open')}</summary><p>${esc(item.drawingSource)}</p>${item.review.open ? `<p>${esc(item.review.open)}</p>` : ''}</details>
</section>
<section class="also">${aliases.length ? `<h2>${t('Başka adları', 'Other names')}</h2><p>${esc(aliases.join(', '))}</p>` : ''}
<p class="on">${t('Devamı:', 'More:')} <a href="${to.page(kindPath(item))}">${esc(SHELF[item.category][lang])}</a> · <a href="${to.page(brandPath(item))}">${item.brand === 'Generic' ? t('Markasız modüller', 'Modules without a brand') : esc(item.brand)}</a></p></section>
</article>`;
}

const DAY = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } as const;
const DAYS = { tr: new Intl.DateTimeFormat('tr-TR', DAY), en: new Intl.DateTimeFormat('en-GB', DAY) };
const day = (date: string, lang: Lang): string => DAYS[lang].format(new Date(`${date}T00:00:00Z`));

function data(e: Entry, lang: Lang, lib: Library, page: Page, to: Links): object[] {
  const { item } = e;
  const picture = pinoutName(e) ?? drawingFile(e);
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: page.title,
      description: page.description,
      inLanguage: lang,
      url: to.full(page.path),
      dateModified: item.review.date,
      isAccessibleForFree: true,
      author: publisher,
      publisher,
      about: { '@type': 'Thing', name: e.label[lang], description: item.summary[lang], ...(otherNames(item, lib).length && { alternateName: otherNames(item, lib).slice(0, 12) }) },
      citation: item.sources.map((s) => ({ '@type': 'CreativeWork', name: s.title, url: s.url })),
      image: { '@type': 'ImageObject', contentUrl: to.full(picture, 'en'), url: to.full(picture, 'en'), name: e.label[lang], license: LICENCE, acquireLicensePage: `${REPOSITORY}#license`, creditText: 'Coff.dev', creator: publisher, copyrightNotice: 'Ubden' },
    },
  ];
}

export function itemPages(lib: Library, near: Neighbours): Page[] {
  return LANGS.flatMap((lang) => {
    const t = pick(lang);
    const titles = titlesOf(lib.entries, lang, (e) => wired(near.fits.get(e)?.[0]));
    return lib.entries.map((e): Page => {
      const page: Page = {
        lang,
        path: e.path,
        title: titles.get(e)!,
        description: describe(e, lang),
        name: e.label[lang],
        above: [[t('Parçalar', 'Parts'), 'parts/'], [CATEGORY[e.item.category][lang], kindPath(e.item)]],
        body: (to) => body(e, lang, lib, near, to),
        data: (to) => data(e, lang, lib, page, to),
        changed: e.item.review.date,
        pictures: [pinoutName(e) ?? drawingFile(e)],
      };
      return page;
    });
  });
}
