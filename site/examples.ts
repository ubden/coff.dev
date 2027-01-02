// Examples as pages: the circuit, the list of parts, every wire and the program.
import { titleOf } from '../packages/catalog/src/index.ts';
import { filesOf, lessonChips, lessonProject, mainOf, namesOf, settingsOf, needsOf, seatList, wireList, type Items, type Lesson } from '../packages/project/src/index.ts';
import { withChips } from '../packages/sketch/src/index.ts';
import { drawSheet } from '../packages/canvas/src/sheet.ts';
import { WIRE_COLOR } from '../apps/desktop/src/texts.ts';
import { svgFile } from './drawing.ts';
import { table } from './item.ts';
import { fill, LANGS, shortName, small, type Lang, type Library } from './library.ts';
import { esc, LICENCE, pick, publisher, type Links, type Page } from './page.ts';

/** With the chips that the example describes itself. */
const itemsOf = (l: Lesson, lib: Library): Items => withChips(lib.items, l.project);
/** What is needed, with its name, and with the page about it when there is one. */
const partsOf = (l: Lesson, lib: Library) => {
  const items = itemsOf(l, lib);
  return needsOf(l.project, items).map((n) => ({ ...n, item: items.get(n.item)!, label: lib.byId.get(n.item)?.label ?? titleOf(items.get(n.item)!), path: lib.byId.get(n.item)?.path }));
};

export const circuitFile = (l: Lesson): string => `examples/${l.id}/circuit.svg`;

/** The circuit as a picture. Names are left out: the list beside it has them in both languages. */
export function circuitPicture(l: Lesson, lib: Library): { svg: string; size: [number, number] } {
  const { ops, box } = drawSheet(l.project, itemsOf(l, lib), { lang: 'en', ground: 'none', named: false });
  const scale = Math.min(8, 1800 / Math.max(box[2], box[3]));
  return { svg: svgFile(ops, box, scale), size: [Math.round(box[2] * scale), Math.round(box[3] * scale)] };
}

const boardOf = (l: Lesson, lib: Library) => l.project.items.map((p) => lib.byId.get(p.item)).find((e) => e?.item.kind === 'board');
/** "Arduino Uno R3" is what the board is called, "Arduino" is what people type. */
const family = (l: Lesson, lib: Library): string | undefined => {
  const id = boardOf(l, lib)?.item.id;
  return !id ? undefined : id.startsWith('arduino/') ? 'Arduino' : id.includes('esp32') ? 'ESP32' : id.startsWith('raspberry-pi/pico') ? 'Raspberry Pi Pico' : id.startsWith('raspberry-pi/') ? 'Raspberry Pi' : boardOf(l, lib)!.label.en;
};

function body(l: Lesson, lang: Lang, lib: Library, size: [number, number], to: Links): string {
  const t = pick(lang);
  const board = boardOf(l, lib);
  const needs = partsOf(l, lib);
  const items = itemsOf(l, lib);
  const wires = wireList(l.project, items, lang);
  const seats = seatList(l.project, items, lang);
  const others = lib.lessons.filter((o) => o !== l && family(o, lib) === family(l, lib)).sort((a, b) => Math.abs(a.order - l.order) - Math.abs(b.order - l.order)).slice(0, 6);
  const more = [...(l.files?.[lang] ?? []), ...filesOf(l.project.libraries)];
  const chips = Object.entries(lessonChips(l, lang) ?? {}).flatMap(([name, chip]) => [{ name: `${name}.chip.json`, text: chip.description }, { name: `${name}.chip.c`, text: chip.program }]);
  const names = namesOf(l.project, items, lang);
  const further = lessonProject(l, lang).items.filter((i) => i.code);
  const files = (list: { name: string; text: string }[]) => list.map((f) => `\n<h3><code>${esc(f.name)}</code></h3>\n<pre tabindex="0"><code>${esc(f.text.trimEnd())}</code></pre>`).join('');
  return `<article class="item example">
<header>
<h1>${esc(l.title[lang])}</h1>
<p class="lead">${esc(l.summary[lang])}</p>
</header>
<p class="go">${l.code ? `<a class="button main" href="${to.demo(`#/live/${l.id}`)}">${t('Tarayıcıda çalıştır', 'Run it in the browser')}</a>` : ''}<a class="button${l.code ? '' : ' main'}" href="${to.demo(`#/examples/${l.id}`)}">${t('Adım adım yap', 'Build it step by step')}</a><span class="soft">${t(`Yaklaşık ${l.minutes} dakika`, `About ${l.minutes} minutes`)}</span></p>
<figure class="circuit"><img src="${to.file(circuitFile(l))}" width="${size[0]}" height="${size[1]}" alt="${esc(t(`${l.title.tr} devresi: ${needs.map((n) => n.label.tr).join(', ')}`, `Circuit of ${l.title.en}: ${needs.map((n) => n.label.en).join(', ')}`))}"></figure>
<section><h2>${t('Gerekenler', 'What you need')}</h2>
<ul class="rows">${needs.map((n) => `<li>${n.path === undefined ? esc(n.label[lang]) : `<a href="${to.page(n.path)}">${esc(n.label[lang])}</a>`} <span class="soft">${[n.count > 1 ? t(`${n.count} tane`, `${n.count} pieces`) : '', ...settingsOf(n.item, n.props, lang)].filter(Boolean).map(esc).join(' · ')}</span></li>`).join('')}${wires.length ? `<li>${t('Jumper kablo', 'Jumper wires')} <span class="soft">${wires.length}</span></li>` : ''}</ul></section>
${seats.length || wires.length ? `<section><h2>${t('Bağlantı', 'Wiring')}</h2>
${seats.length ? table([t('Parça', 'Part'), t('Breadboard deliği', 'Hole in the breadboard')], seats.map((s) => [esc(s.name), esc(s.holes)]), t('Breadboard üzerindeki yerleri', 'Places on the breadboard')) : ''}
${wires.length ? table([t('Buradan', 'From'), t('Buraya', 'To'), t('Kablo', 'Wire')], wires.map((w) => [esc(w.from), esc(w.to), `<span class="wire ${w.color}"></span>${esc(WIRE_COLOR[w.color][lang])}`]), t('Kablolar', 'Wires')) : ''}</section>` : ''}
<section><h2>${t('Adım adım', 'Step by step')}</h2>
<ol class="steps">${l.steps.map((s) => `<li><strong>${esc(s.title[lang])}</strong> ${esc(s.text[lang])}</li>`).join('\n')}</ol></section>
${l.code ? `<section><h2>${l.language === 'assembly' ? t('Assembly programı', 'The program in assembly') : l.language === 'python' ? (family(l, lib) === 'Raspberry Pi' ? t('Python programı', 'The Python program') : t('MicroPython programı', 'The MicroPython program')) : t('Arduino programı', 'The Arduino program')}</h2>
${more.length ? `<h3><code>${mainOf(l.language)}</code></h3>\n` : ''}<pre tabindex="0"><code>${esc(l.code[lang].trimEnd())}</code></pre>${files(more)}</section>` : ''}
${further.map((i) => `<section><h2>${esc(t(`Öteki kartın programı: ${names.get(i.uid)}`, `The program of the other board: ${names.get(i.uid)}`))}</h2>
${i.files?.length ? `<h3><code>${mainOf(i.language)}</code></h3>\n` : ''}<pre tabindex="0"><code>${esc(i.code!.trim())}</code></pre>${files(i.files ?? [])}</section>`).join('\n')}
${chips.length ? `<section><h2>${t('Kendi çipinin dosyaları', 'The files of its own chip')}</h2>${files(chips)}</section>` : ''}
${l.questions.length ? `<section><h2>${t('Düşün', 'Think about it')}</h2>${l.questions.map((q) => `<h3>${esc(q.ask[lang])}</h3><p>${esc(q.answer[lang])}</p>`).join('')}</section>` : ''}
${others.length ? `<section><h2>${t('Benzer örnekler', 'More examples')}</h2><ul class="rows">${others.map((o) => `<li><a href="${to.page(`examples/${o.id}/`)}">${esc(o.title[lang])}</a> <span class="soft">${esc(o.summary[lang])}</span></li>`).join('')}</ul></section>` : ''}
${board ? `<p class="on">${t('Kartın pinleri:', 'Pins of the board:')} <a href="${to.page(board.path)}">${esc(board.label[lang])}</a></p>` : ''}
</article>`;
}

/** The summary in whole sentences, and after it the names of the parts as far as there is room. */
function about(l: Lesson, lang: Lang, lib: Library): string {
  let text = '';
  for (const s of l.summary[lang].split(/(?<=[.?]) /)) {
    if (text && text.length + s.length > 110) break;
    text += `${s} `;
  }
  const parts = partsOf(l, lib).filter((e) => e.item.category !== 'breadboard').map((e) => small(shortName(e.label[lang]), lang));
  const start = `${text}${pick(lang)('Parçalar: ', 'Parts: ')}`;
  const all = fill(start, [...new Set(parts)], 154);
  // The board alone is no list of parts.
  return all === start || (parts.length > 1 && all === `${start}${parts[0]}` && text.length > 60) ? text.trim() : `${all}.`;
}

export function examplePages(lib: Library, sizes: ReadonlyMap<Lesson, [number, number]>): Page[] {
  return LANGS.flatMap((lang) => {
    const t = pick(lang);
    const title = (l: Lesson): string => {
      const name = l.title[lang];
      const board = family(l, lib);
      const own = board && !name.includes(board.split(' ').at(-1)!) ? `${name} (${board})` : name;
      const tails = l.code ? [t('devre, bağlantı ve kod', 'circuit, wiring and code'), t('devre ve kod', 'circuit and code'), t('kod', 'code')] : [t('devre ve bağlantı', 'circuit and wiring'), t('devre', 'circuit')];
      return tails.map((x) => `${own}: ${x}`).find((x) => x.length <= 60) ?? (own.length <= 65 ? own : name);
    };
    const lessons = [...lib.lessons].sort((a, b) => a.order - b.order);
    const groups = [...new Set(lessons.map((l) => family(l, lib)))];
    const overview: Page = {
      lang,
      path: 'examples/',
      title: t(`${lessons.length} Arduino ve ESP32 projesi: devre, bağlantı ve kod`, `${lessons.length} Arduino and ESP32 projects: circuit, wiring and code`),
      description: t(`Yeni başlayanlar için ${lessons.length} hazır devre: LED, buton, sensör, ekran, motor, robot. Parça listesi, kablolar, program ve tarayıcıda simülasyon.`, `${lessons.length} finished circuits for beginners: LED, button, sensor, display, motor, robot. Parts list, wires, program and a simulation in the browser.`),
      name: t('Örnekler', 'Examples'),
      above: [],
      body: (to) => `<div class="list">
<h1>${t('Örnek devreler ve programlar', 'Example circuits and programs')}</h1>
<p class="lead">${t('Her örnekte devrenin çizimi, parça listesi, kabloların tablosu ve program var. Programı olanlar tarayıcıda da çalışır.', 'Every example has a drawing of the circuit, a list of parts, a table of the wires and the program. Those with a program also run in the browser.')}</p>
${groups.map((g) => `<section><h2>${g ? esc(t(`${g} ile`, `With ${g}`)) : t('Kart gerekmeyenler', 'Without a board')}</h2><ul class="rows">${lessons.filter((l) => family(l, lib) === g).map((l) => `<li><a href="${to.page(`examples/${l.id}/`)}">${esc(l.title[lang])}</a> <span class="soft">${esc(l.summary[lang])}</span></li>`).join('\n')}</ul></section>`).join('\n')}
</div>`,
      data: (to) => [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: t('Örnek devreler ve programlar', 'Example circuits and programs'), url: to.full('examples/'), inLanguage: lang }],
    };
    return [
      overview,
      ...lessons.map((l): Page => {
        const page: Page = {
          lang,
          path: `examples/${l.id}/`,
          title: title(l),
          description: about(l, lang, lib),
          name: l.title[lang],
          above: [[t('Örnekler', 'Examples'), 'examples/']],
          body: (to) => body(l, lang, lib, sizes.get(l)!, to),
          data: (to) => [
            {
              '@context': 'https://schema.org',
              '@type': 'LearningResource',
              name: l.title[lang],
              description: l.summary[lang],
              url: to.full(page.path),
              inLanguage: lang,
              learningResourceType: 'tutorial',
              educationalLevel: 'beginner',
              timeRequired: `PT${l.minutes}M`,
              isAccessibleForFree: true,
              license: LICENCE,
              author: publisher,
              publisher,
              image: { '@type': 'ImageObject', contentUrl: to.full(circuitFile(l), 'en'), license: LICENCE, creditText: 'Coff.dev', creator: publisher, acquireLicensePage: LICENCE, copyrightNotice: 'Ubden' },
              teaches: l.summary[lang],
            },
          ],
          pictures: [circuitFile(l)],
        };
        return page;
      }),
    ];
  });
}
