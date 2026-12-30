// Writes the page of the project into site/dist: node site/build.ts [address of the page]
// The preview of the program lies beside it, if "npm run build" has written one.
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { allProps, drawItem, toSvg, type Fault, type Item, type Text } from '../packages/catalog/src/index.ts';
import type { Kit, Lesson } from '../packages/project/src/index.ts';
import { COLUMNS, NOTE, ROWS, WORDS } from '../tools/compare.ts';
import { downloads, RELEASES, type Download } from './downloads.ts';
import { read, scenes, VIEW } from './scenes.ts';

const root = new URL('../', import.meta.url);
const out = new URL('dist/', import.meta.url);
const HOME = `${(process.argv[2] || 'https://coff.dev').replace(/\/+$/, '')}/`;
const REPOSITORY = 'https://github.com/ubden/coff.dev';

type Lang = 0 | 1;
/** Our own column comes first: a phone shows only that one beside the names. */
const ORDER = [3, 0, 1, 2] as const;
const CODE = ['tr', 'en'] as const;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const all = (pattern: string) => globSync(pattern, { cwd: root });
const count = { boards: all('boards/*/*/board.json').length, parts: all('parts/*/*/part.json').length, lessons: all('content/lessons/*.json').length, faults: read<Fault[]>('content/faults.json').length };
const kits = all('content/kits/*.json').map((f) => read<Kit>(f.replaceAll('\\', '/'))).sort((a, b) => a.order - b.order);
const { list, layers } = scenes();

/** Lessons that run on the page, the first one to begin with. */
const LIVE: { id: string; say: Text }[] = [
  { id: 'robot-hexapod', say: { tr: 'On iki servo, altı bacak. Parçalarına ayır, ayak izini izle.', en: 'Twelve servos, six legs. Take it apart, or follow its trail.' } },
  { id: 'ball-game', say: { tr: 'Kumanda kolunu fareyle tut, topu kaçırma.', en: 'Hold the joystick with your mouse and do not miss the ball.' } },
  { id: 'robot-belt', say: { tr: 'Renk sensörü küplere bakar, servolar kutusuna iter.', en: 'A colour sensor looks at the cubes, servos push them into their box.' } },
  { id: 'touch-piano', say: { tr: 'Ekrandaki renkli çubuklara dokun, sesi aç.', en: 'Touch the coloured bars on the display, with your sound on.' } },
  { id: 'weather', say: { tr: 'Sensörü ısıt, ekrandaki değeri izle.', en: 'Warm the sensor up and watch the value on the display.' } },
];

// The board that explains itself.
const BOARD = read<Item>('boards/espressif/esp32-devkitc-v4/board.json');
const edge = BOARD.pins.filter((p) => p.side);
function boardPicture(): string {
  const [w, h] = BOARD.size;
  const spots = edge.map((p) => `<circle cx="${p.at[0]}" cy="${p.at[1]}" r="1.27" data-pin="${esc(p.id)}"/>`).join('');
  return toSvg(drawItem(BOARD, allProps(BOARD, {})), [-5, -3, w + 10, h + 6], 'k')
    .replace(/^<svg /, `<svg id="board" role="img" aria-label="${esc(BOARD.name)}" `)
    .replace(/<\/svg>$/, `<circle id="ring" r="1.75" cx="-9" cy="-9"/><g id="spots">${spots}</g></svg>`);
}
const KINDS: Record<string, Text> = {
  io: { tr: 'Giriş ve çıkış', en: 'Input and output' },
  input: { tr: 'Yalnız giriş', en: 'Input only' },
  output: { tr: 'Çıkış', en: 'Output' },
  rail: { tr: 'Karttan çıkan besleme', en: 'Power out of the board' },
  ground: { tr: 'GND, eksi uç', en: 'GND, the minus side' },
  supply: { tr: 'Kartın beslendiği yer', en: 'Power into the board' },
  control: { tr: 'Kartı yöneten pin', en: 'Controls the board' },
  passive: { tr: 'Bağlantı', en: 'Connection' },
};
interface PinWords {
  x: number;
  y: number;
  kind: string;
  can: string;
  note: string;
  limits: [name: string, value: string, where: string][];
}
function pinWords(l: Lang): Record<string, PinWords> {
  const lang = CODE[l];
  const { ioVoltsMax: volts, ioMilliampsSafe: safe } = BOARD.limits!;
  const number = (v: number | null) => (v ?? 0).toLocaleString(lang);
  const most: PinWords['limits'][number] = [l ? 'At most' : 'Pine en çok', `${number(volts!.value)} V`, volts!.where ?? ''];
  const gives: PinWords['limits'][number] = [l ? 'Current it gives with ease' : 'Rahatça verdiği akım', `${number(safe!.value)} mA`, safe!.where ?? ''];
  return Object.fromEntries(
    edge.map((p) => [
      p.id,
      { x: p.at[0], y: p.at[1], kind: KINDS[p.kind]![lang], can: (p.functions ?? []).join(', '), note: (p.notes ?? []).map((n) => n.text[lang]).join(' '), limits: p.kind === 'io' ? [most, gives] : p.kind === 'input' ? [most] : [] },
    ]),
  );
}

const MARK = '<svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true"><circle cx="16" cy="16" r="11" fill="none" stroke="#c8d0d4" stroke-width="5"/><circle cx="16" cy="16" r="5.2" fill="#2fd86f"/></svg>';
const TAB = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%2314232a'/%3E%3Ccircle cx='16' cy='16' r='7' fill='none' stroke='%23c8d0d4' stroke-width='3'/%3E%3Ccircle cx='16' cy='16' r='3.4' fill='%232fd86f'/%3E%3C/svg%3E";

function page(l: Lang, files: Download[], version: string | undefined): string {
  const lang = CODE[l];
  const t = (tr: string, en: string) => (l ? en : tr);
  const up = l ? '' : '../';
  const demo = `${up}demo/?lang=${lang}`;
  const words = { fine: t('Sorun görünmüyor', 'No problem found'), fineText: t('Kablolar yeniden denetlendi.', 'The wires were checked again.'), fix: t('Kabloyu düzelt', 'Fix the wiring'), again: t('Yine yanlış bağla', 'Get it wrong again') };
  const source = BOARD.sources.find((s) => s.id === BOARD.limits!.ioVoltsMax!.source)?.title ?? '';
  const data = { words, faults: Object.fromEntries(list.map((s) => [s.id, { title: s.finding.title[lang], text: s.finding.text[lang] }])), pins: pinWords(l), source, demo, live: Object.fromEntries(LIVE.map((x) => [x.id, x.say[lang]])) };
  const title = t('Coff.dev: önce burada yanlış yap', 'Coff.dev: get it wrong here first');
  const about = t('Gerçek kartlar ve parçalarla açık kaynak elektronik laboratuvarı. Devreyi kur, programını yaz, çalışırken izle. Windows, macOS, Linux.', 'An open source electronics lab with real boards and parts. Build the circuit, write the program and watch it run. Windows, macOS, Linux.');
  const line = (a: string, b: string) => `<li><strong>${a}</strong> ${b}</li>`;
  const lessonTitle = (id: string) => esc(read<Lesson>(`content/lessons/${id}.json`).title[lang]);
  const lessonsIn = (n: number) => t(`${n} ders`, `${n} lessons`);
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title}</title>
<meta name="description" content="${about}">
<link rel="canonical" href="${HOME}${l ? '' : 'tr/'}">
<link rel="alternate" hreflang="en" href="${HOME}"><link rel="alternate" hreflang="tr" href="${HOME}tr/"><link rel="alternate" hreflang="x-default" href="${HOME}">
<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:description" content="${about}"><meta property="og:url" content="${HOME}${l ? '' : 'tr/'}"><meta property="og:image" content="${HOME}images/share.jpg"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${TAB}">
<link rel="stylesheet" href="${up}site.css">
</head>
<body>
<header class="top">
<a class="brand" href="#">${MARK}Coff<span>.dev</span></a>
<nav><a href="#live">${t('Dene', 'Try it')}</a><a href="#compare">${t('Karşılaştır', 'Compare')}</a><a href="#lessons">${t('Dersler', 'Lessons')}</a><a href="#download">${t('İndir', 'Download')}</a><a href="${REPOSITORY}">GitHub</a><a href="${l ? 'tr/' : '../'}" lang="${l ? 'tr' : 'en'}" hreflang="${l ? 'tr' : 'en'}">${l ? 'Türkçe' : 'English'}</a></nav>
</header>
<main>
<section class="first">
<div class="say">
<h1>${t('Önce burada yanlış yap.', 'Get it wrong here first.')}</h1>
<p class="lead">${t('Coff.dev, gerçek kartların ve parçaların olduğu bir elektronik laboratuvarı. Kabloyu yanlış takarsan neyin bozulacağını söyler; masandaki kart sağlam kalır.', 'Coff.dev is an electronics lab with real boards and parts. Plug a wire into the wrong place and it tells you what would break, while the board on your desk stays in one piece.')}</p>
<fieldset><legend>${t('Bir hata seç', 'Pick a mistake')}</legend>
${list.map((s, i) => `<label><input type="radio" name="fault" value="${s.id}"${i ? '' : ' checked'}><span>${esc(s.title[lang])}</span></label>`).join('\n')}
</fieldset>
<p class="go"><a class="button main" href="${demo}#/">${t('Tarayıcıda dene', 'Try it in the browser')}</a><a class="button" href="#download">${t('İndir', 'Download')}</a></p>
</div>
<div class="show">
<svg id="desk" viewBox="${VIEW.join(' ')}" role="img" aria-label="${t('Arduino Uno ve breadboard ile kurulmuş devre', 'A circuit with an Arduino Uno and a breadboard')}">${layers}</svg>
<div id="finding" class="finding" aria-live="polite"><div><strong>${esc(list[0]!.finding.title[lang])}</strong><p>${esc(list[0]!.finding.text[lang])}</p></div><button type="button" class="button" id="fix">${words.fix}</button></div>
</div>
</section>

<section id="live" class="live">
<div class="say"><h2>${t('Şimdi çalıştır', 'Now make it run')}</h2><p>${t('Program, simülasyondaki bir ESP32’nin içinde çalışır; her servoyu ve her pikseli o yönetir. Birini seç, başlat, eline al.', 'The program runs inside of a simulated ESP32 and drives every servo and every pixel. Pick one, start it and take it into your hands.')}</p></div>
<div class="picks" role="group" aria-label="${t('Çalışan dersler', 'Lessons that run')}">
${LIVE.map((x, i) => `<button type="button" data-live="${x.id}" aria-pressed="${!i}">${lessonTitle(x.id)}</button>`).join('')}
</div>
<div id="stage" class="stage">
<img id="poster" src="${up}images/live-${LIVE[0]!.id}.webp" data-from="${up}images/" width="1600" height="900" alt="">
<a id="start" class="button main" href="${demo}#/live/${LIVE[0]!.id}">${t('Başlat', 'Start')}</a>
</div>
<p id="hint" class="soft">${esc(LIVE[0]!.say[lang])}</p>
</section>

<section id="pins" class="pins">
<div class="board">${boardPicture()}</div>
<div class="say">
<h2>${t('Bir pine dokun', 'Touch a pin')}</h2>
<p>${t('Çizimdeki her pin ne işe yaradığını ve neye dayandığını söyler. Değerler üreticinin belgesinden gelir, yeri de yanında yazar. Doğrulayamadığımız değer “bilinmiyor” diye görünür.', 'Every pin in a drawing tells what it is for and what it can take. The values come from the maker’s documents, with the place noted beside them. A value we could not confirm says “unknown”.')}</p>
<div id="pin" class="card" aria-live="polite"></div>
<p class="soft">${t(`Bugün ${count.boards} kart ve ${count.parts} parça var. Hedef 188 kart ve 1.076 parça.`, `Today there are ${count.boards} boards and ${count.parts} parts. The goal is 188 boards and 1,076 parts.`)} <a href="${demo}#/parts">${t('Kataloğa bak', 'Browse the catalogue')}</a></p>
</div>
</section>

<section class="wide">
<img src="${up}images/3d.webp" width="2400" height="1500" loading="lazy" alt="${t('Arduino, breadboard, adım motoru, sürücü ve kumanda kolu 3D görünümde', 'Arduino, breadboard, stepper motor, driver and joystick in the 3D view')}">
<div class="say"><h2>${t('Aynı devre, 3D', 'The same circuit in 3D')}</h2><p>${t('Çizimde kurduğunu tek tuşla masaya koy. Çevir, yaklaş, kablonun nereye gittiğini izle.', 'Put your drawing on the table with one click. Turn it, move closer and follow where a wire goes.')}</p></div>
</section>

<section id="compare" class="compare">
<h2>${t('Hangi araç neyi yapar', 'Which tool does what')}</h2>
<div class="scroll" tabindex="0" role="region" aria-label="${t('Karşılaştırma tablosu', 'Comparison table')}"><table>
<thead><tr><td></td>${ORDER.map((c) => `<th scope="col">${esc(COLUMNS[c][l])}</th>`).join('')}</tr></thead>
<tbody>${ROWS.map(([name, marks]) => `<tr><th scope="row">${esc(name[l])}</th>${ORDER.map((c) => `<td class="${marks[c]}">${WORDS[marks[c]][l]}</td>`).join('')}</tr>`).join('\n')}</tbody>
</table></div>
<p class="soft small">${esc(NOTE[l])}</p>
</section>

<section id="lessons" class="lessons">
<div class="say"><h2>${t(`${count.lessons} ders, ${kits.length} kit`, `${count.lessons} lessons, ${kits.length} kits`)}</h2><p>${t('Her ders hazır bir devreyle başlar: ne nereye takılır, neden oraya takılır, program ne yapar. Elindeki parçaları işaretle, hangi dersleri yapabileceğini gör.', 'Every lesson starts with a finished circuit: what goes where, why it goes there and what the program does. Tick the parts you own to see which lessons you can build.')}</p></div>
<ul>${kits.map((k) => `<li><a href="${demo}#/kits/${k.id}"><img src="${up}images/kit-${k.id}.webp" width="900" height="600" loading="lazy" alt=""><strong>${esc(k.title[lang])}</strong><span>${lessonsIn(k.lessons.length)}</span></a></li>`).join('')}</ul>
</section>

<section id="state" class="state-of">
<h2>${t('Nerede kaldık', 'Where we are')}</h2>
<div class="two">
<div><h3>${t('Bugün çalışıyor', 'Works today')}</h3><ul>
${line(t('Programın.', 'Your program.'), t('Arduino ve MicroPython, satır satır da izlenir. Hata metinleri sade dille.', 'Arduino and MicroPython, line by line if you like. Mistakes are explained in plain words.'))}
${line(t('Gerçek değerler.', 'Real numbers.'), t('Bütün devrenin gerilimi ve akımı hesaplanır; ölçü aleti, osiloskop, bin kat yavaşlayan zaman.', 'Voltage and current of the whole circuit, with a meter, an oscilloscope and time that slows down a thousand times.'))}
${line(t('Frekans ve gürültü.', 'Frequency and noise.'), t('Bir ucu girişe, bir ucu çıkışa tak: hangi frekansın ne kadarı geçiyor, en çok hangi parça hışırdıyor, çizgi olarak gör.', 'Put one lead on the input and one on the output: see how much of every frequency arrives and which part hisses the most.'))}
${line(t('Ekran, sensör, motor.', 'Displays, sensors, motors.'), t('Alışılmış kütüphanelerine karşılık verirler. Kartın web sayfasını ekrandaki telefonda aç.', 'They answer to their usual libraries. Open the page of your board on a phone on the screen.'))}
${line(t('Kart değişimi.', 'Another board.'), t('Arduino’nun yerine ESP32 koy; kablolar ve program ona uysun.', 'Put an ESP32 in the place of an Arduino: the wires and the program follow.'))}
${line(t('Arıza sözlüğü.', 'Fault dictionary.'), t(`Gördüğün hata metnini yapıştır, ne yapacağını oku. ${count.faults} kayıt.`, `Paste the error you see and read what to do. ${count.faults} entries.`))}
</ul></div>
<div><h3>${t('Henüz yok', 'Not yet')}</h3><ul>
${line(t('Gerçek kart.', 'Your real board.'), t('Pinlerini çizimde göstermek yazıldı ama masadaki bir kartla denenmedi. Karta program yükleme sırada.', 'Showing its pins in the drawing is written, but nobody has tried it with a board on a desk. Uploading a program comes next.'))}
${line(t('Bluetooth ve kamera görüntüsü.', 'Bluetooth and camera pictures.'), t('Simülasyonda daha yok.', 'Not in the simulation so far.'))}
${line(t('Baskı devre çizimi.', 'Printed circuit boards.'), t('Bunun için başka bir program gerekir.', 'You need another program for these.'))}
</ul></div>
</div>
</section>

<section id="download" class="download">
<div class="say"><h2>${t('Bilgisayarına kur', 'Put it on your computer')}</h2>
<p>${t('Kurulan program internetsiz ve hesapsız çalışır, yeni sürümü kendisi bulur. Ücretsizdir.', 'The installed program works without the internet and without an account, and finds new versions by itself. It is free.')}</p></div>
${
  files.length
    ? `<ul>${files.map((f) => `<li><a href="${esc(f.url)}"><strong>${f.system}</strong><span>${esc(f.about[lang])}</span></a></li>`).join('')}</ul>
<p class="soft">${t(`Sürüm ${esc(version ?? '')}, önizleme. Paketler henüz imzalı değil; Windows ve macOS ilk açılışta uyarır.`, `Version ${esc(version ?? '')}, a preview. The packages are not signed yet, so Windows and macOS warn you the first time.`)} <a href="${RELEASES}">${t('Bütün paketler', 'All packages')}</a></p>`
    : `<p class="soon">${t('İlk önizleme sürümü hazırlanıyor. O çıkana kadar <a href="DEMO">tarayıcıda dene</a> ya da <a href="REPO#run-it-from-the-source">kaynağından çalıştır</a>.', 'The first preview is being prepared. Until it is out, <a href="DEMO">try it in the browser</a> or <a href="REPO#run-it-from-the-source">run it from the source</a>.').replace('DEMO', `${demo}#/`).replace('REPO#run-it-from-the-source', l ? `${REPOSITORY}#run-it-from-the-source` : `${REPOSITORY}/blob/main/README.tr.md`)}</p>`
}
</section>
</main>
<footer>
<div><p class="maker">Ubden®</p><p>${t('Program MIT ya da Apache-2.0 ile, çizimler ve dersler CC BY-SA 4.0 ile, pin verileri CC0 ile açıktır. Kullanım verisi toplanmaz.', 'The program is open under MIT or Apache-2.0, drawings and lessons under CC BY-SA 4.0, pin data under CC0. No usage data is collected.')}</p></div>
<div><p><a href="mailto:support@ubden.com">support@ubden.com</a> · <a href="${REPOSITORY}">GitHub</a></p><p class="soft">${t('Kart ve marka adları sahiplerinindir; burada yalnız ürünü tanımlamak için geçer.', 'Names of boards and brands belong to their owners and are only used to say which product is meant.')}</p></div>
</footer>
<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<script src="${up}site.js"></script>
</body>
</html>
`;
}

const { files, version } = await downloads();
rmSync(out, { recursive: true, force: true });
mkdirSync(new URL('tr/', out), { recursive: true });
for (const l of [0, 1] as const) writeFileSync(new URL(l ? 'index.html' : 'tr/index.html', out), page(l, files, version));
for (const f of ['site.css', 'site.js', 'images']) cpSync(new URL(f, import.meta.url), new URL(f, out), { recursive: true });
const FONTS = new URL('node_modules/@fontsource-variable/instrument-sans/', root);
for (const f of ['latin', 'latin-ext']) cpSync(new URL(`files/instrument-sans-${f}-wght-normal.woff2`, FONTS), new URL(`fonts/${f}.woff2`, out));
cpSync(new URL('LICENSE', FONTS), new URL('fonts/LICENSE', out));
writeFileSync(new URL('robots.txt', out), `User-agent: *\nAllow: /\nSitemap: ${HOME}sitemap.xml\n`);
writeFileSync(new URL('sitemap.xml', out), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['', 'tr/', 'demo/'].map((p) => `<url><loc>${HOME}${p}</loc></url>`).join('')}</urlset>\n`);
writeFileSync(new URL('404.html', out), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Coff.dev</title><link rel="stylesheet" href="${HOME}site.css"><main class="lost"><h1>There is nothing here.</h1><p class="lead">The page you want has moved or never was. <span lang="tr">Burada bir şey yok.</span></p><p class="go"><a class="button main" href="${HOME}">Coff.dev</a></p></main></html>\n`);
const app = new URL('apps/desktop/dist/', root);
if (existsSync(new URL('index.html', app))) cpSync(app, new URL('demo/', out), { recursive: true });
console.log(`${HOME}: ${count.boards} boards, ${count.parts} parts, ${count.lessons} lessons, ${files.length} downloads, ${existsSync(new URL('demo/index.html', out)) ? 'with' : 'without'} the preview`);
for (const f of globSync('dist/**/*.html', { cwd: new URL('.', import.meta.url) }).filter((f) => !f.includes('demo'))) console.log(f, Math.round(readFileSync(new URL(f.replaceAll('\\', '/'), import.meta.url)).length / 1024), 'KB');
