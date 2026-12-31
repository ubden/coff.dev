// The ways to a part: everything on one page, a page for each kind and each brand, and the short list that the search reads.
import { fold, type Category, type Item } from '../packages/catalog/src/index.ts';
import { brandFolder, brandPath, drawingFile, kindPath, usedIn } from './item.ts';
import { factsOf, fill, grouped, LANGS, number, SHELF, shortName, type Entry, type Lang, type Library } from './library.ts';
import { esc, glue, pick, type Links, type Page } from './page.ts';

/** Entries on one page of a list. */
const LONG = 60;
export const KINDS = Object.keys(SHELF) as Category[];
export const byName = (lang: Lang) => (a: Entry, b: Entry): number => a.label[lang].localeCompare(b.label[lang], lang, { numeric: true, sensitivity: 'base' });
export const ofKind = (lib: Library, kind: Category): Entry[] => lib.entries.filter((e) => e.item.category === kind);

/** The field that finds a part. Without a script it is not there: the lists below it hold everything. */
export function searchField(lang: Lang, to: Links, hint: string, big = false): string {
  const t = pick(lang);
  return `<form class="search${big ? ' big' : ''}" role="search" action="${to.page('parts/')}" data-list="${to.page('parts/list.json')}" data-root="${to.page('')}" hidden>
<label for="q">${t('Parça, kart ya da hata ara', 'Search a part, a board or an error')}</label>
<input id="q" name="q" type="search" placeholder="${esc(hint)}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-controls="found">
<p id="count" class="soft" role="status" data-none="${t('Bulunamadı. Daha kısa yaz ya da aşağıdaki listeye bak.', 'Nothing found. Write less, or look at the list below.')}" data-one="${t('sonuç', 'result')}" data-some="${t('sonuç', 'results')}"></p>
<ul id="found" class="rows"></ul>
</form>`;
}

const list = (entries: Entry[], lang: Lang, to: Links) =>
  `<ul class="pictures">${entries
    .map((e) => {
      const [w, h] = e.item.size;
      const facts = glue(factsOf(e.item, lang, true).join(' · '));
      return `<li><a href="${to.page(e.path)}"><img src="${to.file(drawingFile(e))}" width="${Math.round(w + 8)}" height="${Math.round(h + 8)}" loading="lazy" alt="${esc(e.label[lang])}"><strong>${esc(e.label[lang])}</strong></a><span class="soft">${esc(facts)}</span></li>`;
    })
    .join('\n')}</ul>`;

/** A description that would leave half of its place empty gets a second sentence. */
const long = (text: string, more: string) => (text.length > 90 ? text : fill(`${text}.`, [` ${more}`], 158, ''));

/** Cuts a long list into pages: "parts/kind/sensor/", "parts/kind/sensor/2/". */
function listPages(lang: Lang, path: string, entries: Entry[], words: { title: (page: string) => string; heading: string; intro: string; description: (page: string, names: string[]) => string; name: string }, more: (to: Links) => string): Page[] {
  const t = pick(lang);
  const pages = Math.ceil(entries.length / LONG);
  const at = (i: number) => (i ? `${path}${i + 1}/` : path);
  return Array.from({ length: pages }, (_, i): Page => {
    const own = entries.slice(i * LONG, (i + 1) * LONG);
    const which = i ? t(`, sayfa ${i + 1}`, `, page ${i + 1}`) : '';
    return {
      lang,
      path: at(i),
      title: words.title(which),
      description: words.description(which, [...new Set(own.map((e) => shortName(e.label[lang])))]),
      name: i ? t(`Sayfa ${i + 1}`, `Page ${i + 1}`) : words.name,
      above: [[t('Parçalar', 'Parts'), 'parts/'], ...(i ? [[words.name, path] as [string, string]] : [])],
      body: (to) => `<div class="list">
<h1>${esc(words.heading)}${i ? ` <span class="soft">${i + 1}/${pages}</span>` : ''}</h1>
<p class="lead">${esc(words.intro)}</p>
${list(own, lang, to)}
${pages > 1 ? `<nav class="pages" aria-label="${t('Listenin sayfaları', 'Pages of the list')}">${Array.from({ length: pages }, (_, k) => (k === i ? `<span aria-current="page">${k + 1}</span>` : `<a href="${to.page(at(k))}">${k + 1}</a>`)).join('')}</nav>` : ''}
${more(to)}
</div>`,
      data: (to) => [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: words.heading, url: to.full(at(i)), inLanguage: lang, mainEntity: { '@type': 'ItemList', numberOfItems: entries.length, itemListElement: own.map((e, k) => ({ '@type': 'ListItem', position: i * LONG + k + 1, name: e.label[lang], url: to.full(e.path) })) } }],
      changed: own.map((e) => e.item.review.date).sort().at(-1)!,
    };
  });
}

/** What somebody finds on a shelf, in a sentence with the words of a search. */
const ABOUT: Record<Category, [tr: string, en: string]> = {
  board: ['Arduino, ESP32 ve diğer kartların pinout çizimleri: her pinin adı ve görevi, dayandığı gerilim ve verdiği akım.', 'Pinout drawings of Arduino, ESP32 and other boards: name and job of every pin, the voltage it takes and the current it gives.'],
  breadboard: ['Breadboard delikleri, rayları ve hangi deliğin hangisine bağlı olduğu.', 'Holes and rails of a breadboard, and which hole is connected to which.'],
  passive: ['Direnç, kondansatör ve bobin: nasıl bağlanır, değeri nasıl okunur, neye dayanır.', 'Resistors, capacitors and coils: how to connect them, how to read their values and what they can take.'],
  led: ['LED’lerin uçları, üstlerinde kalan gerilim, dayandıkları akım ve önlerine gereken direnç.', 'Legs and forward voltage of LEDs, the current they take and the resistor they need.'],
  switch: ['Düğme ve anahtarlar: hangi ucu hangisine bağlanır, bir pinden nasıl okunur.', 'Buttons and switches: which leg is connected to which, and how to read them with a pin.'],
  sensor: ['Sensörlerin pinleri, I2C adresleri, besleme gerilimleri ve Arduino, ESP32, Pico bağlantıları.', 'Pins, I2C addresses and supply voltages of the sensors, with their wiring to Arduino, ESP32 and Pico.'],
  display: ['OLED, TFT, LCD ve e-kâğıt ekranların pinleri, I2C adresleri ve bağlantıları.', 'Pins, I2C addresses and wiring of OLED, TFT, LCD and e-paper displays.'],
  motor: ['Motorların kabloları, gerilimleri, çektikleri akım ve hangi sürücüyle çalıştıkları.', 'Wires and voltages of motors, the current they draw and the driver they need.'],
  sound: ['Buzzer ve hoparlörlerin uçları, çalıştıkları gerilim ve bir pine nasıl bağlandıkları.', 'Legs and voltages of buzzers and speakers, and how to connect them to a pin.'],
  driver: ['Motor sürücülerinin pinleri, verdikleri akım ve bağlantıları.', 'Pins of the motor drivers, the current they give and how to wire them.'],
  module: ['Radyo, saat, röle, kart okuyucu ve başka modüllerin pinleri ve bağlantıları.', 'Pins and wiring of radio, clock, relay, card reader and other modules.'],
  semiconductor: ['Transistör, MOSFET ve diyotların bacakları, kazançları, kapı gerilimleri ve sınırları.', 'Pinouts, gains, gate voltages and limits of transistors, MOSFETs and diodes.'],
  chip: ['Mantık kapıları, yükselteçler, zamanlayıcılar ve öteki entegrelerin bacakları ve bağlantıları.', 'Pinouts and wiring of logic gates, op amps, timers and other chips.'],
  power: ['Regülatör, pil ve güç kaynaklarının uçları, giriş gerilimleri ve verdikleri akım.', 'Legs, input voltages and output currents of regulators, batteries and supplies.'],
};

function kindPages(lib: Library, lang: Lang): Page[] {
  const t = pick(lang);
  const used = usedIn(lib);
  return KINDS.flatMap((kind) => {
    const own = ofKind(lib, kind).sort(byName(lang));
    if (!own.length) return [];
    const name = SHELF[kind][lang];
    const about = ABOUT[kind][lang === 'tr' ? 0 : 1];
    // By name the list begins with "1N34A". The parts of the examples are those that people know.
    const known = new Set(own.filter((e) => used.has(e.item.id)).sort((a, b) => used.get(b.item.id)!.length - used.get(a.item.id)!.length).map((e) => shortName(e.label[lang])));
    const ask = ['board', 'sensor', 'display', 'driver', 'module'].includes(kind) ? t('pinout ve bağlantı', 'pinout and wiring') : kind === 'semiconductor' || kind === 'chip' ? t('bacak bağlantıları', 'pinouts and limits') : t('pinler ve değerler', 'pins and values');
    return listPages(
      lang,
      kindPath({ category: kind }),
      own,
      {
        title: (page) => `${name}: ${ask}${page}`,
        heading: name,
        intro: `${about} ${t(`Listede ${own.length} kayıt var.`, `There are ${own.length} in the list.`)}`,
        description: (page, names) => {
          if (page) return long(fill(`${name}${page}: `, names, 154), about);
          const start = `${about} ${t('Listede:', 'In the list:')} `;
          const told = fill(start, known.size ? [...known] : names, 154);
          return told === start ? about : `${told}.`;
        },
        name,
      },
      (to) => `<nav class="shelves" aria-label="${t('Öteki türler', 'Other kinds')}"><h2>${t('Öteki türler', 'Other kinds')}</h2><ul>${KINDS.filter((k) => k !== kind && ofKind(lib, k).length).map((k) => `<li><a href="${to.page(kindPath({ category: k }))}">${esc(SHELF[k][lang])}</a> <span class="soft">${ofKind(lib, k).length}</span></li>`).join('')}</ul></nav>`,
    );
  });
}

export interface Brand {
  folder: string;
  item: Item;
  entries: Entry[];
}
export const brands = (lib: Library): Brand[] => [...grouped(lib.entries, (e) => brandFolder(e.item))].map(([folder, entries]) => ({ folder, item: entries.find((e) => e.item.kind === 'board')?.item ?? entries[0]!.item, entries })).sort((a, b) => b.entries.length - a.entries.length || a.folder.localeCompare(b.folder));
export const brandName = (b: Brand, lang: Lang): string => (b.item.brand === 'Generic' ? pick(lang)('Markasız', 'No brand') : b.item.brand);

function brandPages(lib: Library, lang: Lang): Page[] {
  const t = pick(lang);
  return brands(lib).flatMap((b) => {
    const own = [...b.entries].sort(byName(lang));
    const none = b.item.brand === 'Generic';
    const name = none ? t('Markasız modüller ve parçalar', 'Modules and parts without a brand') : b.item.brand;
    const boards = own.filter((e) => e.item.kind === 'board').length;
    const parts = own.length - boards;
    const what = boards && parts ? t('kartları ve parçaları', 'boards and parts') : boards ? t(boards > 1 ? 'kartları' : 'kartı', boards > 1 ? 'boards' : 'board') : t('parçaları', 'parts');
    const heading = none ? name : `${name} ${what}`;
    return listPages(
      lang,
      brandPath(b.item),
      own,
      {
        title: (page) => {
          const what = t('pinout ve değerler', 'pinout and values');
          if (none) return `${name}: ${t('pinler, bağlantı', 'pinout, wiring')}${page}`;
          // A search shows about 65 letters.
          const whole = `${heading}: ${what}${page}`;
          return whole.length > 65 ? `${name}: ${what}${page}` : whole;
        },
        heading,
        intro: none
          ? t(`Birçok üreticinin aynı biçimde yaptığı ${own.length} kart ve parça. Pinleri, bağlantıları ve sınırları kaynağıyla.`, `${own.length} boards and parts that many makers build the same way. Pins, wiring and limits with their source.`)
          : t(`${name} ürünlerinden ${own.length} kayıt. Pinleri, bağlantıları ve sınırları kaynağıyla.`, `${own.length} ${own.length === 1 ? 'entry' : 'entries'} by ${name}. Pins, wiring and limits with their source.`),
        description: (page, names) => long(fill(`${heading}${page}: `, names.map((n) => (n.startsWith(`${name} `) && n.length > name.length + 3 ? n.slice(name.length + 1) : n)), 154), t('Pinout çizimi, pinlerin görevleri, bağlantı ve kaynağıyla sınırlar.', 'Pinout drawing, jobs of the pins, wiring and limits with their source.')),
        name,
      },
      (to) => `<p class="on"><a href="${to.page('parts/')}">${t('Bütün parçalar ve markalar', 'All parts and brands')}</a></p>`,
    );
  });
}

function everything(lib: Library, lang: Lang): Page {
  const t = pick(lang);
  const boards = lib.entries.filter((e) => e.item.kind === 'board').length;
  const parts = lib.entries.length - boards;
  const kinds = KINDS.map((k) => ({ k, own: ofKind(lib, k).sort(byName(lang)) })).filter(({ own }) => own.length);
  return {
    lang,
    path: 'parts/',
    title: t(`Parça kataloğu: ${number(lib.entries.length, lang)} kart ve parçanın pinout’u`, `Parts library: pinout of ${number(lib.entries.length, lang)} boards and parts`),
    description: t(`${boards} kart ve ${parts} parça: Arduino, ESP32, sensör, ekran, transistör, entegre. Pinleri, bağlantıları, I2C adresleri ve sınırları kaynağıyla.`, `${boards} boards and ${parts} parts: Arduino, ESP32, sensors, displays, transistors, chips. Pins, wiring, I2C addresses and limits with their source.`),
    name: t('Parçalar', 'Parts'),
    above: [],
    body: (to) => `<div class="list">
<h1>${t('Kartlar ve parçalar', 'Boards and parts')}</h1>
<p class="lead">${t(`${boards} kart ve ${parts} parça. Her birinin sayfasında pin çizimi, bağlantısı ve kaynağıyla birlikte sınırları var.`, `${boards} boards and ${parts} parts. Each has a page with a drawing of its pins, its wiring and its limits with their source.`)}</p>
${searchField(lang, to, 'BME280, IRLZ44N, 0x3C', true)}
<div id="rest">
<nav class="shelves" aria-label="${t('Türler', 'Kinds')}"><ul>${kinds.map(({ k, own }) => `<li><a href="#${k}">${esc(SHELF[k][lang])}</a> <span class="soft">${own.length}</span></li>`).join('')}</ul></nav>
${kinds
  .map(
    ({ k, own }) => `<section><h2 id="${k}">${esc(SHELF[k][lang])} <span class="soft">${own.length}</span></h2>
<ul class="names">${own.map((e) => `<li><a href="${to.page(e.path)}">${esc(e.label[lang])}</a></li>`).join('\n')}</ul>
<p class="on"><a href="${to.page(kindPath({ category: k }))}">${t('Çizimleriyle gör', 'See them with their drawings')}</a></p></section>`,
  )
  .join('\n')}
<section><h2 id="${t('markalar', 'brands')}">${t('Markalar', 'Brands')}</h2>
<ul class="names">${brands(lib).map((b) => `<li><a href="${to.page(brandPath(b.item))}">${esc(brandName(b, lang))}</a> <span class="soft">${b.entries.length}</span></li>`).join('')}</ul></section>
</div>
</div>`,
    data: (to) => [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: t('Kartlar ve parçalar', 'Boards and parts'), url: to.full('parts/'), inLanguage: lang }],
    changed: lib.entries.map((e) => e.item.review.date).sort().at(-1)!,
  };
}

export const listsOf = (lib: Library): Page[] => LANGS.flatMap((lang) => [everything(lib, lang), ...kindPages(lib, lang), ...brandPages(lib, lang)]);

/** What the search reads: address, name, the shelf, and words that are not in the name. Errors keep their messages whole, one in a line. */
export function searchList(lib: Library, lang: Lang): string {
  const words = (label: string, more: string[]) => {
    const had = new Set(fold(label).split(/\s+/));
    return [...new Set(fold(more.join(' ')).split(/\s+/))].filter((w) => w && !had.has(w)).join(' ');
  };
  return JSON.stringify([
    ...lib.entries.map((e) => {
      const { item } = e;
      const label = e.label[lang];
      return [e.path, label, SHELF[item.category][lang], words(label, [item.brand, item.name, item.chip ?? '', ...(item.aliases ?? []), ...(item.i2c?.addresses ?? []), item.title?.[lang === 'tr' ? 'en' : 'tr'] ?? ''])];
    }),
    ...lib.lessons.map((l) => [`examples/${l.id}/`, l.title[lang], pick(lang)('Örnek', 'Example'), '']),
    ...lib.faults.map((f) => [`faults/${f.id}/`, f.title[lang], pick(lang)('Hata', 'Error'), f.codes.map(fold).join('\n')]),
  ]);
}
