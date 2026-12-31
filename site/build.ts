// Writes the page of the project into site/dist: node site/build.ts [address of the page]
// The preview of the program lies beside it, if "npm run build" has written one.
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { Lesson } from '../packages/project/src/index.ts';
import { checkSite } from './check.ts';
import { downloads } from './downloads.ts';
import { itemFile, pinoutFile } from './drawing.ts';
import { circuitFile, circuitPicture, examplePages } from './examples.ts';
import { faultPages } from './faults.ts';
import { frontPages } from './front.ts';
import { drawingFile, itemPages, neighbours, pinoutName } from './item.ts';
import { LANGS, library } from './library.ts';
import { listsOf, searchField, searchList } from './lists.ts';
import { esc, footer, head, header, keepOut, linksOf, place, render, type Page } from './page.ts';

const started = performance.now();
const root = new URL('../', import.meta.url);
const out = new URL('dist/', import.meta.url);
const HOME = `${(process.argv[2] || 'https://coff.dev').replace(/\/+$/, '')}/`;

const { files, version } = await downloads();
const lib = library();
rmSync(out, { recursive: true, force: true });
const made = new Set<string>();
const write = (path: string, text: string) => {
  const folder = path.slice(0, path.lastIndexOf('/') + 1);
  if (!made.has(folder)) mkdirSync(new URL(folder, out), { recursive: true });
  made.add(folder);
  writeFileSync(new URL(path, out), text);
};

// Pictures
for (const e of lib.entries) {
  write(drawingFile(e), itemFile(e.item));
  const name = pinoutName(e);
  if (name) write(name, pinoutFile(e.item, `${e.label.en} · Coff.dev · CC BY-SA 4.0`));
}
const sizes = new Map<Lesson, [number, number]>();
for (const l of lib.lessons) {
  const { svg, size } = circuitPicture(l, lib);
  write(circuitFile(l), svg);
  sizes.set(l, size);
}

// Pages
const pages: Page[] = [...frontPages(lib, files, version), ...listsOf(lib), ...itemPages(lib, neighbours(lib)), ...examplePages(lib, sizes), ...faultPages(lib)];
for (const p of pages) write(`${place(p.lang, p.path)}index.html`, render(p, HOME));
for (const lang of LANGS) write(place(lang, 'parts/list.json'), searchList(lib, lang));

// The page for a wrong address answers from everywhere, so all its links are whole. It speaks both languages.
{
  const [en, tr] = LANGS.map((lang) => linksOf(HOME, lang, '', true));
  write(
    '404.html',
    `${head({ lang: 'en', title: 'Page not found · Coff.dev', description: 'This page has moved or never was. Search the parts, boards and errors of Coff.dev.' }, en!, '<meta name="robots" content="noindex">')}
<body>
${header('en', en!, tr!.page(''))}
<main id="main" class="lost">
<h1>There is nothing here.</h1>
<p class="lead">The page has moved or never was. Search for what you wanted, or start from the lists.</p>
${searchField('en', en!, 'BME280, IRLZ44N, ESP32', true)}
<ul class="names"><li><a href="${en!.page('parts/')}">Boards and parts</a></li><li><a href="${en!.page('examples/')}">Examples</a></li><li><a href="${en!.page('faults/')}">Errors and their fixes</a></li><li><a href="${en!.page('')}">Front page</a></li></ul>
<section lang="tr"><h2>Burada bir şey yok.</h2>
<p class="lead">Sayfa taşınmış ya da hiç olmamış. Aradığın şu listelerden birinde olabilir.</p>
<ul class="names"><li><a href="${tr!.page('parts/')}">Kartlar ve parçalar</a></li><li><a href="${tr!.page('examples/')}">Örnekler</a></li><li><a href="${tr!.page('faults/')}">Hatalar ve çözümleri</a></li><li><a href="${tr!.page('')}">Ana sayfa</a></li></ul></section>
</main>
${footer('en', en!)}
<script src="${HOME}page.js" defer></script>
</body>
</html>
`,
  );
}

// Files that every page uses
for (const f of ['site.css', 'site.js', 'page.js', 'favicon.svg', 'images']) cpSync(new URL(f, import.meta.url), new URL(f, out), { recursive: true });
const ICONS = new URL('apps/desktop/src-tauri/icons/', root);
for (const [from, to] of [['32x32.png', '32.png'], ['128x128@2x.png', '256.png'], ['icon.png', '512.png']]) cpSync(new URL(from!, ICONS), new URL(`icons/${to}`, out));
cpSync(new URL('icon.ico', ICONS), new URL('favicon.ico', out));
write('site.webmanifest', JSON.stringify({ name: 'Coff.dev', short_name: 'Coff.dev', start_url: './', display: 'browser', background_color: '#0c1216', theme_color: '#0c1216', icons: [256, 512].map((n) => ({ src: `icons/${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })) }));
const FONTS = new URL('node_modules/@fontsource-variable/instrument-sans/', root);
for (const f of ['latin', 'latin-ext']) cpSync(new URL(`files/instrument-sans-${f}-wght-normal.woff2`, FONTS), new URL(`fonts/${f}.woff2`, out));
cpSync(new URL('LICENSE', FONTS), new URL('fonts/LICENSE', out));

// Sitemaps: one for the parts, whose number grows, and one for the rest
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n';
const entry = (p: Page) => {
  const at = (lang: Page['lang']) => HOME + place(lang, p.path);
  return `<url><loc>${at(p.lang)}</loc>${p.changed ? `<lastmod>${p.changed}</lastmod>` : ''}${[...LANGS.map((l) => [l, at(l)]), ['x-default', at('en')]].map(([l, a]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${a}"/>`).join('')}${(p.pictures ?? []).map((f) => `<image:image><image:loc>${esc(HOME + f)}</image:loc></image:image>`).join('')}</url>`;
};
const items = new Set(lib.entries.map((e) => e.path));
const maps = { 'sitemap-parts.xml': pages.filter((p) => items.has(p.path)), 'sitemap-pages.xml': pages.filter((p) => !items.has(p.path)) };
for (const [name, list] of Object.entries(maps)) write(name, `${XML}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${list.map(entry).join('\n')}\n</urlset>\n`);
write('sitemap.xml', `${XML}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${Object.entries(maps).map(([name, list]) => `<sitemap><loc>${HOME}${name}</loc><lastmod>${list.map((p) => p.changed ?? '').sort().at(-1)}</lastmod></sitemap>`).join('')}</sitemapindex>\n`);
write('robots.txt', `User-agent: *\nAllow: /\nSitemap: ${HOME}sitemap.xml\n`);

// The preview is a program, not a page to read: a search should lead to the pages that are.
const app = new URL('apps/desktop/dist/', root);
const preview = existsSync(new URL('index.html', app));
if (preview) {
  cpSync(app, new URL('demo/', out), { recursive: true });
  const index = new URL('demo/index.html', out);
  writeFileSync(index, keepOut(readFileSync(index, 'utf8'), HOME));
}

const { problems, count, largest } = checkSite(out, HOME, pages.filter((p) => p.lang === 'en').map((p) => p.path));
const bytes = globSync('**/*', { cwd: out }).reduce((sum, f) => sum + statSync(new URL(encodeURI(f.replaceAll('\\', '/')), out)).size, 0);
const seconds = Math.round((performance.now() - started) / 1000);
console.log(`${HOME}: ${lib.entries.length} boards and parts, ${lib.lessons.length} examples, ${lib.faults.length} errors, ${files.length} downloads, ${preview ? 'with' : 'without'} the preview`);
console.log(`${count} pages, ${(bytes / 1e6).toFixed(1)} MB, ${seconds} s; the largest page of a part is ${largest?.[0]} with ${Math.round((largest?.[1] ?? 0) / 1000)} KB`);
if (problems.length) {
  console.error(`${problems.length} problems:\n${problems.slice(0, 40).join('\n')}`);
  process.exitCode = 1;
}
