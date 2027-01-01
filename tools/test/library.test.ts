// The pages of the library. The builder checks every page that it writes (site/check.ts); here is proven that this check
// sees mistakes, and that every board and part gets its two pages. Nothing is loaded from the internet.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { checkSite } from '../../site/check.ts';
import { compact, pinout } from '../../site/drawing.ts';
import { examplePages } from '../../site/examples.ts';
import { faultPages } from '../../site/faults.ts';
import { frontPages } from '../../site/front.ts';
import { itemPages, neighbours, otherNames } from '../../site/item.ts';
import { amount, library, shortName, usablePins } from '../../site/library.ts';
import { listsOf, searchList } from '../../site/lists.ts';
import { keepOut, linksOf, place, render, type Page } from '../../site/page.ts';

const HOMES = ['https://ubden.github.io/coff.dev/', 'https://coff.dev/'];
const lib = library();
const near = neighbours(lib);
const items = itemPages(lib, near);
const examples = examplePages(lib, new Map(lib.lessons.map((l) => [l, [100, 100]])));
const pages: Page[] = [...items, ...listsOf(lib), ...faultPages(lib), ...examples];
const page = (path: string, lang = 'en') => pages.find((p) => p.path === path && p.lang === lang)!;

/** Says which text is not there. The whole page would be too much to read. */
const missing = (html: string, texts: string[]) => texts.filter((x) => !html.includes(x));

describe('the pages of the library', () => {
  it('has a page in Turkish and in English for every board and part', () => {
    const made = new Set(items.map((p) => place(p.lang, p.path)));
    expect(items).toHaveLength(2 * lib.items.size);
    for (const id of lib.items.keys()) for (const lang of ['tr', 'en'] as const) expect(made, id).toContain(place(lang, `parts/${id}/`));
  });

  it('gives every page its own title and description, at a length that a search shows', () => {
    for (const lang of ['tr', 'en']) {
      const own = pages.filter((p) => p.lang === lang);
      for (const what of ['title', 'description'] as const) {
        const texts = own.map((p) => p[what]);
        expect(texts.filter((x, i) => texts.indexOf(x) !== i)).toEqual([]);
      }
      expect(own.filter((p) => p.title.length > 65 || p.description.length > 165 || p.description.length < 50).map((p) => `${p.title} | ${p.description}`)).toEqual([]);
    }
  });

  it('cuts a name or a message only where a thought ends', () => {
    expect(shortName('Grove BME280 temperature, humidity and pressure sensor')).toBe('Grove BME280 sensor');
    expect(shortName('SparkFun BME688 gaz, basınç, nem ve sıcaklık sensörü, Qwiic kablolu')).toBe('SparkFun BME688 sensörü');
    expect(shortName('CD4027 aç, kapat, tersine çevir hafızası')).toBe('CD4027 hafızası');
    expect(shortName('Adafruit LTR390 ultraviolet (UV) light sensor')).toBe('Adafruit LTR390 ultraviolet light sensor');
    expect(shortName('VL53L1X laser distance sensor, 4 m')).toBe('VL53L1X laser distance sensor');
    expect(pages.filter((p) => /[,(=:]$|bağlantısı, bağlantısı/.test(p.title) || p.title.split('(').length !== p.title.split(')').length).map((p) => p.title)).toEqual([]);
  });

  it('shows the program of every board of an example', () => {
    const words = (lang: string) => render(examples.find((p) => p.path === 'examples/boat-by-radio/' && p.lang === lang)!, HOMES[0]!);
    expect(words('en')).toMatch(/The program of the other board: [^<]+<[\s\S]*\/\/ left wheel/);
    expect(words('tr')).toMatch(/Öteki kartın programı: [^<]+<[\s\S]*\/\/ sol çark/);
  });
  it('calls the examples examples, as the program does', () => {
    for (const p of [...frontPages(lib, [], undefined), ...examples].filter((x) => x.path === '' || x.path === 'examples/weather/')) {
      // The steps of an example are its own text.
      const text = render(p, HOMES[1]!).replace(/<ol class="steps">[\s\S]*?<\/ol>/g, '').replace(/<[^>]+>/g, ' ');
      expect(text.match(/.{0,30}(?:\bders(?:i|in|ler\S*|te)?\b|\blessons?\b).{0,30}/i)?.[0], p.path).toBeUndefined();
    }
  });

  it('writes links that hold at both addresses', () => {
    for (const home of HOMES) {
      const html = render(page('parts/infineon/irlz44n/', 'tr'), home);
      expect(html).toContain(`<link rel="canonical" href="${home}tr/parts/infineon/irlz44n/">`);
      expect(html).toContain(`hreflang="en" href="${home}parts/infineon/irlz44n/"`);
      const base = `${home}tr/parts/infineon/irlz44n/`;
      const to = linksOf(home, 'tr', 'parts/infineon/irlz44n/');
      expect(new URL(to.page('parts/'), base).href).toBe(`${home}tr/parts/`);
      expect(new URL(to.file('site.css'), base).href).toBe(`${home}site.css`);
      expect(new URL(to.demo('#/parts/infineon/irlz44n'), base).href).toBe(`${home}demo/?lang=tr#/parts/infineon/irlz44n`);
      // No address of this site stands in the text of the page as a whole one, except for machines.
      expect(html.slice(html.indexOf('<body')).includes(`"${home}`)).toBe(false);
    }
  });

  it('keeps the program in the browser out of the search results', () => {
    const html = keepOut(readFileSync('apps/desktop/index.html', 'utf8'), HOMES[0]!);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain(`<link rel="canonical" href="${HOMES[0]}">`);
  });

  it('tells what somebody looks for: pins, limits with their source, the I2C address and the wiring', () => {
    const mosfet = render(page('parts/infineon/irlz44n/'), HOMES[0]!);
    expect(missing(mosfet, ['<h1>IRLZ44N', '55 V', 'VGS(th)', 'Gate'])).toEqual([]);
    const sensor = render(page('parts/generic/bme280-module/'), HOMES[0]!);
    // The pins have the names that are printed on each board.
    expect(missing(sensor, ['0x76', '0x77', 'Which pin goes where', 'Arduino Uno', 'D21', 'GP4'])).toEqual([]);
    const chip = render(page('parts/texas-instruments/sn74hc595n/', 'tr'), HOMES[0]!);
    expect(missing(chip, ['Bacak', 'SRCLK', 'Nasıl bağlanır', 'Kaynaklar'])).toEqual([]);
    for (const html of [mosfet, sensor, chip]) expect(Buffer.byteLength(html)).toBeLessThan(60_000);
  });

  it('counts the pins of a board as its maker does', () => {
    const count = (id: string) => Object.values(usablePins(lib.byId.get(id)!.item));
    expect(count('arduino/uno-r3')).toEqual([20, 6, 6]);
    expect(count('arduino/nano')).toEqual([22, 8, 6]);
    expect(count('arduino/mega-2560-rev3')).toEqual([70, 16, 15]);
    expect(count('raspberry-pi/pico').slice(0, 2)).toEqual([26, 3]);
  });

  it('calls nothing by the name of another part', () => {
    const names = (id: string) => otherNames(lib.byId.get(id)!.item, lib);
    expect(names('infineon/irlz44n')).toEqual(['IRLZ44', 'IRLZ44NPbF']);
    expect(names('infineon/irfz44n')).not.toContain('IRLZ44N');
    expect(names('generic/bme280-module')).toContain('GY-BME280');
    const models = new Map(lib.entries.map((e) => [e.item.name.toLowerCase(), e.item.id]));
    for (const e of lib.entries) for (const n of otherNames(e.item, lib)) expect(models.get(n.toLowerCase()) ?? e.item.id, `${e.item.name} is not a ${n}`).toBe(e.item.id);
  });

  it('calls parts of two kinds alike only when they share a model', () => {
    const like = (id: string) => near.similar.get(lib.byId.get(id)!)!.map((e) => e.item);
    // A servo and a sensor share the word "robot"; the chip on a module has its name.
    expect([...new Set(like('towerpro/sg90').map((i) => i.category))]).toEqual(['motor']);
    expect(like('texas-instruments/pcf8574n').map((i) => i.id)).toContain('adafruit/pcf8574-breakout');
  });

  it('never fills a gap: a value that the catalogue does not have is not on the page', () => {
    for (const p of items.filter((_, i) => i % 97 === 0)) {
      // What the checkers noted about open points is folded away at the end and may use such words.
      const [text] = render(p, HOMES[1]!).split('<details');
      expect(text!.match(/.{30}(?:not stated|undefined<|>undefined|\bNaN\b|belirtilmemiş).{30}/)?.[0], p.path).toBeUndefined();
    }
  });

  it('says values the way people do', () => {
    expect(amount('switchMilliampsMax', 47000, 'en')).toBe('47 A');
    expect(amount('onOhms', 0.022, 'tr')).toBe('22 mΩ');
    expect(amount('forwardVolts', 0.55, 'tr')).toBe('0,55 V');
    expect(amount('reverseVoltsMax', 1000, 'tr')).toBe('1000 V');
    expect(amount('clockMegahertz', 2400, 'tr')).toBe('2,4 GHz');
    // A voltage that stands among the jobs of a pin has the comma of the language too.
    const jobs = (lang: string) => render(page('parts/weact/black-pill-f401cc/', lang), HOMES[0]!);
    expect([jobs('tr').includes('1,65-3,6 V'), jobs('en').includes('1.65-3.6 V')]).toEqual([true, true]);
  });

  it('lets the search find names, other names, addresses and messages', () => {
    const list = JSON.parse(searchList(lib, 'en')) as [string, string, string, string][];
    const having = (word: string) => list.filter(([, name, , more]) => `${name} ${more}`.toLowerCase().includes(word)).map(([path]) => path);
    expect(having('irlz44n')).toContain('parts/infineon/irlz44n/');
    expect(having('0x76')).toContain('parts/generic/bme280-module/');
    expect(having('not in sync')).toContain('faults/avr-not-in-sync/');
  });
});

describe('the drawings', () => {
  it('write a shape that comes again only once', () => {
    const pad = (x: number) => ({ op: 'path', d: `M${x} 1h2.35v2.15l-1.05 .75l-1.3 -.75z`, fill: '#c0a040', stroke: '#604810', width: 0.12 }) as const;
    const { defs, bodies } = compact([[pad(1), pad(5), pad(9), pad(13)]]);
    expect(`${defs}${bodies[0]}`.match(/h2\.35v2\.15/g)).toHaveLength(1);
  });

  it('put the names beside the pins, in the order of the legs', () => {
    const chip = lib.items.get('texas-instruments/sn74hc595n')!;
    const { marks, box } = pinout(chip);
    for (const p of chip.pins) expect(marks).toContain(p.label ?? p.id);
    expect(box[2]).toBeGreaterThan(chip.size[0]);
  });
});

describe('the check of the finished site', () => {
  const folder = mkdtempSync(join(tmpdir(), 'site-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const home = 'https://example.org/lab/';
  const put = (path: string, text: string) => {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const plain = (lang: 'tr' | 'en', path: string, body: string): Page => ({ lang, path, title: `${lang} ${path || 'front'}`, description: `A page for the test of the check, long enough for a search: ${lang} ${path}`, name: path, above: [], body: () => body });
  const site = (list: Page[]) => {
    for (const p of list) put(`${place(p.lang, p.path)}index.html`, render(p, home).replace(/<header class="top">[\s\S]*?<\/header>|<footer>[\s\S]*?<\/footer>/g, ''));
    for (const f of ['site.css', 'page.js', 'favicon.svg', 'icons/32.png', 'icons/256.png', 'site.webmanifest']) put(f, '');
    put('sitemap.xml', `<sitemap><loc>${home}map.xml</loc></sitemap>`);
    put('map.xml', list.map((p) => `<url><loc>${home}${place(p.lang, p.path)}</loc></url>`).join(''));
  };
  const good = () => (['en', 'tr'] as const).flatMap((lang) => [plain(lang, '', '<h1>Front</h1><a href="a/">A</a>'), plain(lang, 'a/', '<h1>A</h1><a href="../">up</a>')]);

  it('has nothing to say about a site without mistakes', () => {
    site(good());
    expect(checkSite(pathToFileURL(`${folder}/`), home, ['', 'a/']).problems).toEqual([]);
  });

  it('finds dead links, missing headings, pages that are the same, lost pages and a wrong sitemap', () => {
    const list = good();
    list[1]!.body = () => '<h2>No first heading</h2><a href="../gone/">x</a><img src="../site.css"><script type="application/ld+json">{"@type":</script>';
    list[1]!.title = list[0]!.title;
    list[0]!.body = () => '<h1>Front</h1><a href="a/">A</a><a href="#nowhere">x</a>';
    site(list);
    put('map.xml', `<url><loc>${home}</loc></url><url><loc>${home}old/</loc></url>`);
    const { problems } = checkSite(pathToFileURL(`${folder}/`), home, ['', 'a/', 'b/']);
    for (const text of ['0 times a heading of the first rank', 'leads to gone/, which is not there', 'leads to #nowhere, which is not there', 'picture without words', 'data that cannot be read', 'the same title', '/b/ was not written', 'names https://example.org/lab/old/', 'misses https://example.org/lab/a/', 'heading of rank 2 after rank 0']) expect(problems.join('\n')).toContain(text);
  });
});
