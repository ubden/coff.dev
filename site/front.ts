// The front page: what the program does, shown with real circuits, and the ways into the library.
import { allProps, drawItem, type Item, type Text } from '../packages/catalog/src/index.ts';
import { COLUMNS, NOTE, ROWS, WORDS } from '../tools/compare.ts';
import { compact } from './drawing.ts';
import { RELEASES, type Download } from './downloads.ts';
import { all, jobsOf, LANGS, number, read, SHELF, type Lang, type Library } from './library.ts';
import { brands, brandName, KINDS, ofKind, searchField } from './lists.ts';
import { brandPath, kindPath } from './item.ts';
import { esc, LICENCE, pick, publisher, REPOSITORY, type Links, type Page } from './page.ts';
import { scenes, VIEW } from './scenes.ts';

/** Our own column comes first: a phone shows only that one beside the names. */
const ORDER = [3, 0, 1, 2] as const;

/** Examples that run on the page, the first one to begin with. */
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
  const { defs, bodies } = compact([drawItem(BOARD, allProps(BOARD, {}))], 'k');
  return `<svg id="board" role="img" aria-label="${esc(BOARD.name)}" viewBox="-5 -3 ${w + 10} ${h + 6}" font-weight="600" text-anchor="middle">${defs}${bodies[0]}<circle id="ring" r="1.75" cx="-9" cy="-9"/><g id="spots">${spots}</g></svg>`;
}

const { list, layers } = scenes();

const JOBS: Record<string, Text> = {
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
function pinWords(lang: Lang): Record<string, PinWords> {
  const t = pick(lang);
  const { ioVoltsMax: volts, ioMilliampsSafe: safe } = BOARD.limits!;
  const most: PinWords['limits'][number] = [t('Pine en çok', 'At most'), `${number(volts!.value, lang)} V`, volts!.where ?? ''];
  const gives: PinWords['limits'][number] = [t('Rahatça verdiği akım', 'Current it gives with ease'), `${number(safe!.value, lang)} mA`, safe!.where ?? ''];
  return Object.fromEntries(
    edge.map((p) => [
      p.id,
      { x: p.at[0], y: p.at[1], kind: JOBS[p.kind]![lang], can: jobsOf(p, lang).join(', '), note: (p.notes ?? []).map((n) => n.text[lang]).join(' '), limits: p.kind === 'io' ? [most, gives] : p.kind === 'input' ? [most] : [] },
    ]),
  );
}

/** Pages that people look for most among makers. */
const WANTED = ['arduino/uno-r3', 'doit/esp32-devkit-v1', 'raspberry-pi/pico', 'generic/bme280-module', 'aosong/dht22', 'generic/hc-sr04', 'generic/ssd1306-128x64-i2c', 'generic/l298n-module', 'infineon/irlz44n', 'onsemi/bc547b', 'texas-instruments/ne555p', 'texas-instruments/sn74hc595n'];

interface Count {
  boards: number;
  parts: number;
  lessons: number;
  faults: number;
}
/** What people ask before they try it, answered as it is today. */
function asked(count: Count, to: Links, lang: Lang): [question: string, answer: string][] {
  const t = pick(lang);
  const link = (path: string, name: string) => `<a href="${to.page(path)}">${name}</a>`;
  return [
    [t('Evde Arduino’m yok, yine de kullanabilir miyim?', 'Can I use it without an Arduino at home?'), t(`Evet. Kart, parçalar ve ölçü aletleri programın içindedir. ${link('examples/', `${count.lessons} hazır örnekten`)} biriyle başla ya da boş masada kendi devreni kur.`, `Yes. The boards, the parts and the meters are in the program. Start with one of ${link('examples/', `${count.lessons} finished examples`)} or build your own circuit on an empty desk.`)],
    [t('Ücretli mi, hesap ister mi?', 'Does it cost anything, or need an account?'), t('Hayır. Program açık kaynaktır, hesap istemez ve kullanım verisi toplamaz. Tarayıcıda dener ya da bilgisayarına kurarsın; kurulan program internetsiz çalışır.', 'No. The program is open source, asks for no account and collects no usage data. Try it in the browser or install it; the installed program works without the internet.')],
    [t('Hangi dille program yazılır?', 'Which languages can I program in?'), t("Arduino (C++) ve MicroPython, Raspberry Pi'de Python 3, AVR çipli Arduino kartlarında assembly. Program simülasyonda satır satır da izlenir, hatalar sade dille açıklanır.", 'Arduino (C++) and MicroPython, Python 3 on a Raspberry Pi, and assembly on Arduino boards with an AVR chip. You can follow the program line by line in the simulation, and mistakes are explained in plain words.')],
    [t('Bir parçanın pinlerini ya da sınırını nasıl bulurum?', 'How do I find the pins or the limits of a part?'), t(`Adını ${link('parts/', 'parça kataloğunda')} ara. Sayfasında pin çizimi, bağlantısı ve değerleri durur; programı kurman gerekmez.`, `Look up its name in the ${link('parts/', 'parts library')}. The page has a drawing of the pins, the wiring and the values, and you do not have to install anything.`)],
    [t('Değerler nereden geliyor?', 'Where do the values come from?'), t('Üreticinin belgesinden; markasız modüllerde şemasından ya da ölçü alan bir rehberden. Belgenin adı, yeri ve okunduğu gün yanında yazar. Belgede bulamadığımız değeri yazmıyoruz.', 'From the documents of the maker, and for modules without a brand from their circuit plan or a guide that measured them. The name of the document, the place in it and the day we read it stand beside the value. If we could not find a value, we leave it out.')],
    [t('Bir hata mesajı aldım, ne yapmalıyım?', 'I got an error message. What now?'), t(`${link('faults/', 'Hata listesinde')} ${count.faults} mesaj var: yükleme, derleme ve çalışma hataları, her biri için ne yapacağın adım adım yazılı.`, `The ${link('faults/', 'list of errors')} has ${count.faults} of them, from uploading, building and running, each with the steps to fix it.`)],
    [t('Gerçek karta program yükleyebilir miyim?', 'Can I upload to a real board?'), t(`Evet, ama bu bölüm yeni ve henüz gerçek kartlarla denenmedi. MicroPython doğrudan gider. Arduino programını önce Arduino IDE derler, çıkan dosyayı Coff.dev karta yazar. <a href="${REPOSITORY}/blob/main/docs/real-board.md">Hangi kartla ne çalışır (İngilizce)</a>`, `Yes, but this part is new and has not been tried with real boards yet. MicroPython goes straight on. The Arduino IDE builds an Arduino program first, and Coff.dev writes that file to the board. <a href="${REPOSITORY}/blob/main/docs/real-board.md">What works with which board</a>`)],
    [t('Çizimleri ödevimde ya da sitemde kullanabilir miyim?', 'May I use the drawings in my homework or on my site?'), t(`Evet. Çizimler ve örnekler <a href="${LICENCE}">CC BY-SA 4.0</a> ile açıktır: Coff.dev adını yaz, değiştirirsen aynı koşulla paylaş.`, `Yes. Drawings and examples are open under <a href="${LICENCE}">CC BY-SA 4.0</a>: name Coff.dev, and share your changes under the same terms.`)],
  ];
}
/** Examples with a page that somebody new looks for. */
const SHOWN = ['first-light', 'button', 'traffic-light', 'distance', 'servo', 'thermometer', 'weather', 'running-light', 'pico-light', 'robot-line', 'robot-avoid'];

function body(lang: Lang, lib: Library, files: Download[], version: string | undefined, to: Links): string {
  const t = pick(lang);
  const n = lang === 'tr' ? 0 : 1;
  const count: Count = { boards: lib.entries.filter((e) => e.item.kind === 'board').length, parts: lib.entries.filter((e) => e.item.kind === 'part').length, lessons: lib.lessons.length, faults: lib.faults.length };
  const { kits } = lib;
  const demo = to.demo('');
  const words = { fine: t('Sorun görünmüyor', 'No problem found'), fineText: t('Kablolar yeniden denetlendi.', 'The wires were checked again.'), fix: t('Kabloyu düzelt', 'Fix the wiring'), again: t('Yine yanlış bağla', 'Get it wrong again') };
  const source = BOARD.sources.find((s) => s.id === BOARD.limits!.ioVoltsMax!.source)?.title ?? '';
  const data = { words, faults: Object.fromEntries(list.map((s) => [s.id, { title: s.finding.title[lang], text: s.finding.text[lang] }])), pins: pinWords(lang), source, demo, live: Object.fromEntries(LIVE.map((x) => [x.id, x.say[lang]])) };
  const line = (a: string, b: string) => `<li><strong>${a}</strong> ${b}</li>`;
  const lessonTitle = (id: string) => esc(lib.lessons.find((x) => x.id === id)!.title[lang]);
  const lessonsIn = (k: number) => t(`${k} örnek`, `${k} examples`);
  return `<section class="first">
<div class="say">
<h1>${t('Önce burada yanlış yap.', 'Get it wrong here first.')}</h1>
<p class="lead">${t('Coff.dev açık kaynak bir Arduino ve ESP32 simülatörü: gerçek kartlar ve parçalarla devre kurar, programını çalıştırırsın. Kabloyu yanlış takarsan neyin bozulacağını söyler; masandaki kart sağlam kalır.', 'Coff.dev is an open source simulator for Arduino and ESP32: you build circuits with real boards and parts and run your program in them. Plug a wire into the wrong place and it tells you what would break, while the board on your desk stays in one piece.')}</p>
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
<div class="picks" role="group" aria-label="${t('Çalışan örnekler', 'Examples that run')}">
${LIVE.map((x, i) => `<button type="button" data-live="${x.id}" aria-pressed="${!i}">${lessonTitle(x.id)}</button>`).join('')}
</div>
<div id="stage" class="stage">
<img id="poster" src="${to.file('images/')}live-${LIVE[0]!.id}.webp" data-from="${to.file('images/')}" width="1600" height="900" alt="">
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
<p class="soft">${t('Bu, bir ESP32 kartı.', 'This is an ESP32 board.')} <a href="${to.page(`parts/${BOARD.id}/`)}">${t('Bütün pinleri ve sınırları', 'All its pins and limits')}</a></p>
</div>
</section>

<section id="library" class="library">
<div class="say"><h2>${t(`${number(count.boards, lang)} kart, ${number(count.parts, lang)} parça`, `${number(count.boards, lang)} boards, ${number(count.parts, lang)} parts`)}</h2><p>${t('Her kartın ve her parçanın bir sayfası var: pinout çizimi, I2C adresi, bağlantısı, dayandığı gerilim ve akım. Her değerin yanında alındığı belge yazar.', 'Every board and every part has a page of its own: a pinout drawing, the I2C address, the wiring, and the voltage and current it takes. Beside every value stands the document it comes from.')}</p></div>
${searchField(lang, to, 'BME280, IRLZ44N, ESP32')}
<div class="ways">
<div><h3>${t('Türüne göre', 'By kind')}</h3><ul class="counted">${KINDS.filter((k) => ofKind(lib, k).length).map((k) => `<li><a href="${to.page(kindPath({ category: k }))}">${esc(SHELF[k][lang])}</a> <span class="soft">${ofKind(lib, k).length}</span></li>`).join('')}</ul></div>
<div><h3>${t('Çok arananlar', 'Often looked up')}</h3><ul>${WANTED.map((id) => lib.byId.get(id)!).map((e) => `<li><a href="${to.page(e.path)}">${esc(e.label[lang])}</a></li>`).join('')}</ul></div>
<div><h3>${t('Markalar', 'Brands')}</h3><ul class="counted">${brands(lib).filter((b) => b.item.brand !== 'Generic').slice(0, 11).map((b) => `<li><a href="${to.page(brandPath(b.item))}">${esc(brandName(b, lang))}</a> <span class="soft">${b.entries.length}</span></li>`).join('')}<li><a href="${to.page('parts/')}#${t('markalar', 'brands')}">${t('Bütün markalar', 'All brands')}</a></li></ul></div>
</div>
</section>

<section class="wide">
<img src="${to.file('images/')}3d.webp" width="2400" height="1500" loading="lazy" alt="${t('Arduino, breadboard, adım motoru, sürücü ve kumanda kolu 3D görünümde', 'Arduino, breadboard, stepper motor, driver and joystick in the 3D view')}">
<div class="say"><h2>${t('Aynı devre, 3D', 'The same circuit in 3D')}</h2><p>${t('Çizimde kurduğunu tek tuşla masaya koy. Çevir, yaklaş, kablonun nereye gittiğini izle.', 'Put your drawing on the table with one click. Turn it, move closer and follow where a wire goes.')}</p></div>
</section>

<section id="compare" class="compare">
<h2>${t('Hangi araç neyi yapar', 'Which tool does what')}</h2>
<div class="scroll" tabindex="0" role="region" aria-label="${t('Karşılaştırma tablosu', 'Comparison table')}"><table>
<thead><tr><td></td>${ORDER.map((c) => `<th scope="col">${esc(COLUMNS[c][n])}</th>`).join('')}</tr></thead>
<tbody>${ROWS.map(([name, marks]) => `<tr><th scope="row">${esc(name[n])}</th>${ORDER.map((c) => `<td class="${marks[c]}">${WORDS[marks[c]][n]}</td>`).join('')}</tr>`).join('\n')}</tbody>
</table></div>
<p class="soft small">${esc(NOTE[n])}</p>
</section>

<section id="lessons" class="lessons">
<div class="say"><h2>${t(`${count.lessons} örnek, ${kits.length} kit`, `${count.lessons} examples, ${kits.length} kits`)}</h2><p>${t('Her örnek hazır bir devreyle başlar: ne nereye takılır, neden oraya takılır, program ne yapar. Elindeki parçaları işaretle, hangi örnekleri yapabileceğini gör.', 'Every example starts with a finished circuit: what goes where, why it goes there and what the program does. Tick the parts you own to see which examples you can build.')}</p></div>
<ul>${kits.map((k) => `<li><a href="${demo}#/kits/${k.id}"><img src="${to.file('images/')}kit-${k.id}.webp" width="900" height="600" loading="lazy" alt=""><strong>${esc(k.title[lang])}</strong><span>${lessonsIn(k.lessons.length)}</span></a></li>`).join('')}</ul>
<div class="more"><h3>${t('Okuyarak da bakabilirsin', 'Read them as pages')}</h3><p>${t('Her örneğin sayfasında devrenin çizimi, parça listesi, kablolar ve program durur.', 'Every example has a page with the circuit, the parts, the wires and the program.')}</p><ul class="names">${lib.lessons.filter((x) => SHOWN.includes(x.id)).map((x) => `<li><a href="${to.page(`examples/${x.id}/`)}">${esc(x.title[lang])}</a></li>`).join('')}<li><a href="${to.page('examples/')}">${t('Bütün örnekler', 'All examples')}</a></li></ul></div>
</section>

<section id="state" class="state-of">
<h2>${t('Nerede kaldık', 'Where we are')}</h2>
<div class="two">
<div><h3>${t('Bugün çalışıyor', 'Works today')}</h3><ul>
${line(t('Programın.', 'Your program.'), t("Arduino, MicroPython ve Raspberry Pi'de Python 3, satır satır da izlenir. Hata metinleri sade dille.", 'Arduino, MicroPython and Python 3 on a Raspberry Pi, line by line if you like. Mistakes are explained in plain words.'))}
${line(t('Gerçek değerler.', 'Real numbers.'), t('Bütün devrenin gerilimi ve akımı hesaplanır; ölçü aleti, osiloskop, bin kat yavaşlayan zaman.', 'Voltage and current of the whole circuit, with a meter, an oscilloscope and time that slows down a thousand times.'))}
${line(t('Frekans ve gürültü.', 'Frequency and noise.'), t('Bir ucu girişe, bir ucu çıkışa tak: hangi frekansın ne kadarı geçiyor, en çok hangi parça hışırdıyor, çizgi olarak gör.', 'Put one lead on the input and one on the output: see how much of every frequency arrives and which part hisses the most.'))}
${line(t('Ekran, sensör, motor.', 'Displays, sensors, motors.'), t('Alışılmış kütüphanelerine karşılık verirler. Kartın web sayfasını ekrandaki telefonda aç.', 'They answer to their usual libraries. Open the page of your board on a phone on the screen.'))}
${line(t('Kart değişimi.', 'Another board.'), t('Arduino’nun yerine ESP32 koy; kablolar ve program ona uysun.', 'Put an ESP32 in the place of an Arduino: the wires and the program follow.'))}
${line(t('Arıza sözlüğü.', 'Fault dictionary.'), `${t('Gördüğün hata metnini yapıştır, ne yapacağını oku.', 'Paste the error you see and read what to do.')} <a href="${to.page('faults/')}">${t(`${count.faults} hata ve çözümü`, `${count.faults} errors and their fixes`)}</a>`)}
</ul></div>
<div><h3>${t('Henüz yok', 'Not yet')}</h3><ul>
${line(t('Gerçek kart.', 'Your real board.'), t('Karta program yüklemek ve pinlerini çizimde göstermek yazıldı, ama masadaki bir kartla denenmedi.', 'Loading a program onto it and showing its pins in the drawing are written, but nobody has tried them with a board on a desk.'))}
${line(t('Kamera görüntüsü.', 'Camera pictures.'), t('Simülasyonda daha yok.', 'Not in the simulation so far.'))}
${line(t('Baskı devre çizimi.', 'Printed circuit boards.'), t('Bunun için başka bir program gerekir.', 'You need another program for these.'))}
</ul></div>
</div>
</section>

<section id="questions" class="questions">
<h2>${t('Sorular', 'Questions')}</h2>
<div>${asked(count, to, lang).map(([q, a]) => `<div><h3>${q}</h3><p>${a}</p></div>`).join('\n')}</div>
</section>

<section id="download" class="download">
<div class="say"><h2>${t('Bilgisayarına kur', 'Put it on your computer')}</h2>
<p>${t('Kurulan program internetsiz ve hesapsız çalışır, yeni sürümü kendisi bulur. Ücretsizdir.', 'The installed program works without the internet and without an account, and finds new versions by itself. It is free.')}</p></div>
${
  files.length
    ? `<ul>${files.map((f) => `<li><a href="${esc(f.url)}"><strong>${f.system}</strong><span>${esc(f.about[lang])}</span></a></li>`).join('')}</ul>
<p class="soft">${t(`Sürüm ${esc(version ?? '')}, önizleme. Paketler henüz imzalı değil; Windows ve macOS ilk açılışta uyarır.`, `Version ${esc(version ?? '')}, a preview. The packages are not signed yet, so Windows and macOS warn you the first time.`)} <a href="${RELEASES}">${t('Bütün paketler', 'All packages')}</a></p>`
    : `<p class="soon">${t('İlk önizleme sürümü hazırlanıyor. O çıkana kadar <a href="DEMO">tarayıcıda dene</a> ya da <a href="REPO#run-it-from-the-source">kaynağından çalıştır</a>.', 'The first preview is being prepared. Until it is out, <a href="DEMO">try it in the browser</a> or <a href="REPO#run-it-from-the-source">run it from the source</a>.').replace('DEMO', `${demo}#/`).replace('REPO#run-it-from-the-source', t(`${REPOSITORY}/blob/main/README.tr.md`, `${REPOSITORY}#run-it-from-the-source`))}</p>`
}
</section>
<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
<script src="${to.file('site.js')}" defer></script>`;
}

export function frontPages(lib: Library, files: Download[], version: string | undefined): Page[] {
  const pictures = all('site/images/*.webp').filter((f) => /3d|live-/.test(f)).map((f) => f.replace('site/', ''));
  return LANGS.map((lang): Page => {
    const t = pick(lang);
    const boards = lib.entries.filter((e) => e.item.kind === 'board').length;
    const about = t('Açık kaynak Arduino ve ESP32 simülatörü. Gerçek kart ve parçalarla devreni kur, programını çalıştır. Her parçanın pinout’u, bağlantısı ve sınırları burada.', 'Open source simulator for Arduino and ESP32. Build circuits with real boards and parts, run your program, and look up the pinout and limits of every part.');
    return {
      lang,
      path: '',
      title: t('Coff.dev: Arduino ve ESP32 simülatörü, parça kataloğu', 'Coff.dev: Arduino and ESP32 simulator with a parts library'),
      description: about,
      name: 'Coff.dev',
      above: [],
      body: (to) => body(lang, lib, files, version, to),
      data: (to) => [
        { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Coff.dev', url: to.full(''), inLanguage: lang, description: about, publisher, potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${to.full('parts/')}?q={search_term_string}` }, 'query-input': 'required name=search_term_string' } },
        {
          '@context': 'https://schema.org',
          '@type': 'SoftwareApplication',
          name: 'Coff.dev',
          url: to.full(''),
          description: about,
          applicationCategory: 'EducationalApplication',
          operatingSystem: 'Windows, macOS, Linux',
          ...(version && { softwareVersion: version }),
          ...(files.length && { downloadUrl: RELEASES }),
          isAccessibleForFree: true,
          license: 'https://opensource.org/license/mit',
          inLanguage: ['tr', 'en'],
          image: to.full('images/share.jpg', 'en'),
          featureList: t(`Devre simülasyonu, Arduino, MicroPython ve Python 3, ${boards} kart, 3D görünüm, ölçü aleti ve osiloskop`, `Circuit simulation, Arduino, MicroPython and Python 3, ${boards} boards, 3D view, meter and oscilloscope`),
          author: publisher,
        },
      ],
      changed: lib.entries.map((e) => e.item.review.date).sort().at(-1)!,
      pictures,
    };
  });
}
