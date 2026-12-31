// The fault dictionary: a page for each entry, because people paste the message they see into a search.
import { STAGE } from '../apps/desktop/src/texts.ts';
import type { Fault } from '../packages/catalog/src/index.ts';
import { LANGS, tell, type Lang, type Library } from './library.ts';
import { searchField } from './lists.ts';
import { esc, pick, publisher, type Links, type Page } from './page.ts';

const FAMILY: Record<Fault['family'][number], string> = { avr: 'Arduino', esp32: 'ESP32', esp8266: 'ESP8266', rp2: 'Raspberry Pi Pico', stm32: 'STM32' };
const STAGES = ['upload', 'build', 'run', 'wiring'] as const;

/** Messages as somebody would type them into a search, without the parts that differ from one computer to the next. */
const messages = (f: Fault) => f.codes.map((c) => c.replace(/ Core\s+0 panic'ed/, '').replace(/ \S+\.h:/, '').replace(/ "[^"]*[/\\][^"]*"/, '').replace(/^(Guru Meditation Error): /, '$1 ').replace(/\s{2,}/g, ' ').replace(/(?:; see|: resp=|[\s:;,.=(]+)$/, ''));

/** The message itself comes first: that is what people paste. */
function titleOf(f: Fault, lang: Lang): string {
  const t = pick(lang);
  const name = f.title[lang];
  const tails = [t('nedeni ve çözümü', 'cause and fix'), t('ne yapmalı', 'how to fix it'), t('çözümü', 'fix')];
  const fits = (list: string[]) => list.find((x) => x.length <= 60);
  const codes = messages(f).filter((c) => /[a-z]{3}/i.test(c));
  if (!codes.length) return fits([...(f.codes[0] ? [`${name} (${f.codes[0]})`] : []), ...tails.map((x) => `${name}: ${x}`)]) ?? name;
  const board = f.family.length === 1 && f.family[0] !== 'avr' ? FAMILY[f.family[0]!] : '';
  const forms = codes.flatMap((c) => [...(board && !c.includes(board) ? [`${board} ${c}`] : []), c, c.replace(/^avrdude: (?:\w+\(\): )?/, '')]);
  // A message that is too long is cut where one of its clauses ends, never in the middle of one.
  const clauses = codes.flatMap((c) => /^(.{12,44}?)\s*[,:!(](?!.*[,:!(])/.exec(c.slice(0, 45))?.[1] ?? []);
  return fits([...forms.flatMap((c) => tails.map((x) => `${c}: ${x}`)), ...forms, ...[...clauses, name].map((c) => `${c}: ${tails[0]}`)]) ?? name;
}

/** What happened, in as many whole sentences as a search engine shows, and the first thing to do if there is room. */
function about(f: Fault, lang: Lang): string {
  return tell(`${f.title[lang]}.`, [...f.meaning[lang].split(/(?<=[.?]) /), f.fix[0]![lang].split(/(?<=[.?]) /)[0]!]);
}

function body(f: Fault, lang: Lang, lib: Library, to: Links): string {
  const t = pick(lang);
  const near = lib.faults.filter((o) => o !== f && o.stage === f.stage).map((o) => ({ o, same: o.family.filter((x) => f.family.includes(x)).length + (o.family.length === f.family.length ? 0.5 : 0) })).sort((a, b) => b.same - a.same).slice(0, 7);
  return `<article class="item fault">
<header>
<h1>${esc(f.title[lang])}</h1>
<p class="soft">${esc([STAGE[f.stage][lang], ...f.family.map((x) => FAMILY[x])].join(' · '))}</p>
${f.codes.length ? `<div class="codes">${f.codes.filter((c) => !f.codes.some((o) => o !== c && o.includes(c))).map((c) => `<code>${esc(c)}</code>`).join('')}</div>` : ''}
</header>
<section><h2>${t('Ne oldu', 'What happened')}</h2><p class="lead">${esc(f.meaning[lang])}</p></section>
<section><h2>${t('Ne yapmalısın', 'What to do')}</h2><ol class="steps">${f.fix.map((x) => `<li>${esc(x[lang])}</li>`).join('')}</ol>
<p class="go"><a class="button main" href="${to.demo(`#/faults?q=${encodeURIComponent(f.title[lang])}`)}">${t('Arıza sözlüğünde aç', 'Open in the fault dictionary')}</a></p></section>
<section><h2>${t('Kaynaklar', 'Sources')}</h2><ul class="sources">${f.sources.map((s) => `<li><a href="${esc(s.url)}">${esc(s.title)}</a></li>`).join('')}</ul></section>
<section><h2>${t('Yakın hatalar', 'Related errors')}</h2><ul class="rows">${near.map(({ o }) => `<li><a href="${to.page(`faults/${o.id}/`)}">${esc(o.title[lang])}</a>${o.codes[0] ? ` <code>${esc(o.codes[0])}</code>` : ''}</li>`).join('')}</ul></section>
</article>`;
}

export function faultPages(lib: Library): Page[] {
  return LANGS.flatMap((lang) => {
    const t = pick(lang);
    const name = t('Hatalar', 'Errors');
    const overview: Page = {
      lang,
      path: 'faults/',
      title: t(`Arduino ve ESP32 hataları: ${lib.faults.length} hatanın çözümü`, `Arduino and ESP32 errors: ${lib.faults.length} messages and fixes`),
      description: t('avrdude, esptool, derleme hataları, Guru Meditation, brownout ve bağlantı hataları: mesajın ne dediği ve ne yapacağın, sade dille.', 'avrdude, esptool, compile errors, Guru Meditation, brownout and wiring faults: what the message means and what to do, in plain words.'),
      name,
      above: [],
      body: (to) => `<div class="list">
<h1>${t('Hata mesajları ve çözümleri', 'Error messages and how to fix them')}</h1>
<p class="lead">${t(`Arduino, ESP32 ve Pico ile çalışırken görülen ${lib.faults.length} hata. Gördüğün mesajı bul, ne olduğunu ve ne yapacağını oku.`, `${lib.faults.length} errors that show up with Arduino, ESP32 and Pico. Find the message you see, read what happened and what to do.`)}</p>
${searchField(lang, to, 'stk500_recv, Guru Meditation, brownout', true)}
<div id="rest">
${STAGES.map((stage) => `<section><h2 id="${stage}">${STAGE[stage][lang]}</h2><ul class="rows">${lib.faults.filter((f) => f.stage === stage).map((f) => `<li><a href="${to.page(`faults/${f.id}/`)}">${esc(f.title[lang])}</a>${f.codes[0] ? ` <code>${esc(f.codes[0])}</code>` : ''}</li>`).join('\n')}</ul></section>`).join('\n')}
</div>
</div>`,
      data: (to) => [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: t('Hata mesajları ve çözümleri', 'Error messages and how to fix them'), url: to.full('faults/'), inLanguage: lang }],
    };
    return [
      overview,
      ...lib.faults.map((f): Page => {
        const page: Page = {
          lang,
          path: `faults/${f.id}/`,
          title: titleOf(f, lang),
          description: about(f, lang),
          name: f.title[lang],
          above: [[name, 'faults/']],
          body: (to) => body(f, lang, lib, to),
          data: (to) => [{ '@context': 'https://schema.org', '@type': 'TechArticle', headline: page.title, description: page.description, inLanguage: lang, url: to.full(page.path), isAccessibleForFree: true, author: publisher, publisher, ...(f.sources.length && { dateModified: f.sources.map((s) => s.accessed).sort().at(-1) }) }],
          ...(f.sources.length && { changed: f.sources.map((s) => s.accessed).sort().at(-1)! }),
        };
        return page;
      }),
    ];
  });
}
