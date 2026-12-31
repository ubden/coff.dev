// The frame around every page: head, navigation, path and footer. What stands inside is written by the other files.
import type { Lang } from './library.ts';

export const REPOSITORY = 'https://github.com/ubden/coff.dev';
export const LICENCE = 'https://creativecommons.org/licenses/by-sa/4.0/';
export const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Keeps a number and its unit on one line, and the letter of a transistor with its word. */
export const glue = (s: string): string => s.replace(/(\d) (?=(?:[mµkM]?[VAWΩF]|mAh|[kMG]?Hz|[KM]B|°C|mm|cm|kΩ|MΩ)(?![\p{L}\d]))/gu, '$1\u00a0').replace(/(?<= [NP]) (?=kanal)/g, '\u00a0');
/** The preview is the program itself, not a page to read: a search engine shall show the front page in its place. */
export const keepOut = (html: string, home: string): string => html.replace(/<head>/i, `<head>\n    <meta name="robots" content="noindex">\n    <link rel="canonical" href="${home}">`);
export const pick = (lang: Lang) => (tr: string, en: string): string => (lang === 'tr' ? tr : en);

/** Writes addresses as they are needed on one page: from there, so that they hold wherever the site lies. */
export interface Links {
  /** Another page in the same language: "parts/infineon/irlz44n/". */
  page: (path: string) => string;
  /** A file that both languages share. */
  file: (path: string) => string;
  /** A screen of the program that runs in the browser: "#/parts/infineon/irlz44n". */
  demo: (screen: string) => string;
  /** The whole address, for machines: canonical links, sitemaps, data. */
  full: (path: string, lang?: Lang) => string;
}

export interface Page {
  lang: Lang;
  /** Address without the language: "parts/infineon/irlz44n/". The front page is "". */
  path: string;
  title: string;
  description: string;
  /** What the path at the top calls it. */
  name: string;
  /** The pages above it, without the front page. */
  above: [name: string, path: string][];
  body: (to: Links) => string;
  /** What the page is, for search engines. */
  data?: (to: Links) => object[];
  /** Day of the last change, if the data says it. */
  changed?: string;
  /** Pictures that lie beside the page. */
  pictures?: string[];
}

/** Address of a page below the root. */
export const place = (lang: Lang, path: string): string => (lang === 'tr' ? 'tr/' : '') + path;

/** `whole`: every address in full, for the page that answers at any wrong address. */
export function linksOf(home: string, lang: Lang, path: string, whole = false): Links {
  const up = whole ? home : '../'.repeat(place(lang, path).split('/').length - 1);
  // From a Turkish page the root of the language is one step nearer than the root of the site.
  const near = whole ? home + place(lang, '') : lang === 'tr' ? up.slice(3) : up;
  return {
    page: (p) => near + p || './',
    file: (p) => up + p || './',
    demo: (screen) => `${up}demo/?lang=${lang}${screen}`,
    full: (p, l = lang) => home + place(l, p),
  };
}

export const MARK = '<svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true"><circle cx="16" cy="16" r="11" fill="none" stroke="#c8d0d4" stroke-width="5"/><circle cx="16" cy="16" r="5.2" fill="#2fd86f"/></svg>';
/** Before anything is drawn, or a light page would start dark. The program keeps the choice under the same name. */
const LOOK = `<script>document.documentElement.classList.add('js');try{const l=new URLSearchParams(location.search).get('look')??JSON.parse(localStorage.getItem('coff.look'));if(l==='light')document.documentElement.dataset.look=l}catch{}</script>`;
const json = (o: object) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

export const publisher = { '@type': 'Organization', name: 'Ubden', url: REPOSITORY.replace(/\/[^/]+$/, '') };

function crumbs(p: Page, to: Links): { html: string; data: object } {
  const list: [string, string][] = [['Coff.dev', ''], ...p.above, [p.name, p.path]];
  const t = pick(p.lang);
  return {
    html: `<nav class="crumbs" aria-label="${t('Yol', 'Path')}"><ol>${list.map(([name, path], i) => `<li>${i === list.length - 1 ? `<span aria-current="page">${esc(name)}</span>` : `<a href="${to.page(path)}">${esc(name)}</a>`}</li>`).join('')}</ol></nav>`,
    data: { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: list.map(([name, path], i) => ({ '@type': 'ListItem', position: i + 1, name, item: to.full(path) })) },
  };
}

export function header(lang: Lang, to: Links, other: string): string {
  const t = pick(lang);
  const link = (path: string, name: string, more = '') => `<a href="${to.page(path)}"${more}>${name}</a>`;
  return `<a class="skip" href="#main">${t('İçeriğe geç', 'Skip to the content')}</a>
<header class="top">
<a class="brand" href="${to.page('')}">${MARK}Coff<span>.dev</span></a>
<nav aria-label="${t('Sayfalar', 'Pages')}">${link('parts/', t('Parçalar', 'Parts'))}${link('examples/', t('Örnekler', 'Examples'))}${link('faults/', t('Hatalar', 'Errors'))}${link('#compare', t('Karşılaştır', 'Compare'))}${link('#download', t('İndir', 'Download'))}<a href="${REPOSITORY}">GitHub</a></nav>
<div class="set"><a href="${other}" lang="${lang === 'tr' ? 'en' : 'tr'}" hreflang="${lang === 'tr' ? 'en' : 'tr'}">${lang === 'tr' ? 'English' : 'Türkçe'}</a><button type="button" id="look" aria-label="${t('Açık ya da koyu görünüm', 'Light or dark look')}"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4.4" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>
</header>`;
}

export function footer(lang: Lang, to: Links): string {
  const t = pick(lang);
  return `<footer>
<div><p class="maker">Ubden®</p><p>${t(`Program MIT ya da Apache-2.0 ile, çizimler ve örnekler <a href="${LICENCE}">CC BY-SA 4.0</a> ile, pin verileri CC0 ile açıktır. Kullanım verisi toplanmaz.`, `The program is open under MIT or Apache-2.0, drawings and examples under <a href="${LICENCE}">CC BY-SA 4.0</a>, pin data under CC0. No usage data is collected.`)}</p></div>
<div><p><a href="mailto:support@ubden.com">support@ubden.com</a> · <a href="${REPOSITORY}">GitHub</a> · <a href="${to.page('parts/')}">${t('Bütün parçalar', 'All parts')}</a></p><p class="soft">${t('Kart ve marka adları sahiplerinindir; burada yalnız ürünü tanımlamak için geçer.', 'Names of boards and brands belong to their owners and are only used to say which product is meant.')}</p></div>
</footer>`;
}

export function head(p: Pick<Page, 'lang' | 'title' | 'description'>, to: Links, more: string): string {
  return `<!doctype html>
<html lang="${p.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
${more}
<link rel="icon" href="${to.file('favicon.svg')}" type="image/svg+xml"><link rel="icon" href="${to.file('icons/32.png')}" sizes="32x32"><link rel="apple-touch-icon" href="${to.file('icons/256.png')}"><link rel="manifest" href="${to.file('site.webmanifest')}">
<link rel="stylesheet" href="${to.file('site.css')}">
${LOOK}
</head>`;
}

/** The whole text of a page. */
export function render(p: Page, home: string): string {
  const to = linksOf(home, p.lang, p.path);
  const front = p.path === '';
  const path = front ? undefined : crumbs(p, to);
  const data = [...(path ? [path.data] : []), ...(p.data?.(to) ?? [])];
  const here = to.full(p.path);
  const more = `<link rel="canonical" href="${here}">
<link rel="alternate" hreflang="en" href="${to.full(p.path, 'en')}"><link rel="alternate" hreflang="tr" href="${to.full(p.path, 'tr')}"><link rel="alternate" hreflang="x-default" href="${to.full(p.path, 'en')}">
<meta property="og:type" content="${front ? 'website' : 'article'}"><meta property="og:site_name" content="Coff.dev"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}"><meta property="og:url" content="${here}"><meta property="og:locale" content="${p.lang === 'tr' ? 'tr_TR' : 'en_US'}"><meta property="og:image" content="${home}images/share.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">
${data.map(json).join('\n')}`;
  const other = to.file(place(p.lang === 'tr' ? 'en' : 'tr', p.path));
  return `${head(p, to, more)}
<body${front ? ' class="front"' : ''}>
${header(p.lang, to, other)}
<main id="main">
${path?.html ?? ''}
${p.body(to)}
</main>
${footer(p.lang, to)}
<script src="${to.file('page.js')}" defer></script>
</body>
</html>
`;
}
