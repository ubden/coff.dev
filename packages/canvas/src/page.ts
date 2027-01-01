import { toSvg, type Point } from '@coff/catalog';
import { buildNets, namesOf, partsList, runsLinux, toDesk, wireList, writeProject, type Items, type Project } from '@coff/project';
import type { Look } from './desk.ts';
import { CODE_SCRIPT, CODE_STYLE, pagePrograms } from './page-code.ts';
import { FILM_SCRIPT, FILM_STYLE, filmBar, filmLayer, moversOf, type PageFilm } from './page-film.ts';
import { drawSheet, INK } from './sheet.ts';
import { WIRE_TONES } from './wire.ts';

export interface PageOptions {
  lang: 'tr' | 'en';
  look: Look;
  title: string;
  /** Name of the program, for the line at the end. */
  brand: string;
  /** A recording that can be played in the page. */
  film?: PageFilm | undefined;
}

const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** JSON inside a page: nothing in it may end the element it stands in. */
const json = (value: unknown): string => JSON.stringify(value).replace(/[<\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

const PROJECT = '<script type="application/json" id="coff-project">';

const FILM = '<script type="text/plain" id="film-data">';

/** The project inside a saved page, or nothing if it is another kind of file. */
export function projectInPage(text: string): string | undefined {
  const at = text.indexOf(PROJECT);
  return at < 0 ? undefined : text.slice(at + PROJECT.length, text.indexOf('</script>', at));
}

/** The recording inside a saved page, packed as `packFilm` does it. */
export function filmInPage(text: string): string | undefined {
  const at = text.indexOf(FILM);
  return at < 0 ? undefined : text.slice(at + FILM.length, text.indexOf('</script>', at));
}

/** The circuit as a page of its own. It opens in every browser, without the internet, and shows where each pin goes. */
export function sheetPage(project: Project, items: Items, { lang, look, title, brand, film }: PageOptions): string {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const sheet = drawSheet(project, items, { lang, ground: 'none', dark: look === 'dark', ...(film && { still: moversOf(film.film, project, items) }) });
  const nets = buildNets(project, items);
  const names = namesOf(project, items, lang);
  const lines = wireList(project, items, lang);
  const mm = (v: number) => Math.round(v * 100) / 100;

  // Holes of a breadboard are not told, only what stands in them.
  const pins = project.items.flatMap((p) => {
    const item = items.get(p.item);
    if (!item || item.category === 'breadboard') return [];
    return item.pins.map((pin) => {
      const [x, y] = toDesk(p, item, pin.at);
      return { ...(film && { uid: p.uid, id: pin.id }), x: mm(x), y: mm(y), pin: pin.label ?? pin.id, of: names.get(p.uid) ?? p.item, use: (pin.functions ?? []).join(', '), net: nets.of(p.uid, pin.id)?.id ?? -1 };
    });
  });
  const way = (points: readonly Point[]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${mm(x)} ${mm(y)}`).join('');
  const wires = project.wires.flatMap((w, i) => {
    const points = sheet.wires.get(w.id);
    return points ? [{ d: way(points), from: lines[i]!.from, to: lines[i]!.to, tone: WIRE_TONES[w.color] ?? WIRE_TONES.green!, net: nets.of(...w.from)?.id ?? -1 }] : [];
  });

  const hits =
    (film ? filmLayer(project, items, film.film, sheet.wires, esc) : '') +
    `<g id="marks" fill="none" stroke-linecap="round" stroke-linejoin="round"></g><g id="hits" fill="transparent">` +
    wires.map((w, i) => `<path d="${w.d}" fill="none" stroke="transparent" stroke-width="2.6" data-wire="${i}"/>`).join('') +
    pins.map((p, i) => `<circle cx="${p.x}" cy="${p.y}" r="1.25" data-pin="${i}"/>`).join('') +
    '</g>';
  const svg = toSvg(sheet.ops, sheet.box).replace(/^<svg /, `<svg role="img" aria-label="${esc(t('Devrenin çizimi', 'Drawing of the circuit'))}" `).replace(/<\/svg>$/, `${hits}</svg>`);

  const parts = partsList(project, items, lang)
    .map((p) => `<tr><td>${p.count}</td><td>${esc(p.name)}${p.value ? `<i>${esc(p.value)}</i>` : ''}</td></tr>`)
    .join('');
  const list = wires.map((w, i) => `<li><button type="button" aria-pressed="false" data-wire="${i}"><b style="background:${w.tone}"></b><span>${esc(w.from)}</span><span>${esc(w.to)}</span></button></li>`).join('');
  // For the keyboard, and for joints without a wire: the drawing itself only answers to a pointer.
  const pinList = pins.map((p, i) => `<li><button type="button" aria-pressed="false" data-pin="${i}"><b></b><span>${esc(p.pin)}</span><span>${esc(p.of)}</span></button></li>`).join('');
  const words = { start: t('Bir pine ya da kabloya tıkla, nereye gittiğini gör.', 'Click a pin or a wire to see where it goes.'), joined: t('Bağlı olduğu yerler', 'Connected to'), free: t('Hiçbir yere bağlı değil.', 'Not connected to anything.'), wire: t('Kablo', 'Wire'), copied: t('Kopyalandı', 'Copied'), play: t('Oynat', 'Play'), pause: t('Duraklat', 'Pause'), old: t('Bu tarayıcı kaydı açamıyor. Daha yeni bir tarayıcıda dene.', 'This browser cannot open the recording. Try a newer one.') };
  const run = film && filmBar(film.film, names, new Set(project.items.flatMap((p) => (runsLinux(items.get(p.item)) ? [p.uid] : []))), lang, esc);

  return `<!doctype html>
<html lang="${lang}" data-look="${look}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<title>${esc(title)}</title>
<style>${STYLE}${CODE_STYLE}${film ? FILM_STYLE : ''}</style>
</head>
<body>
<main>
<div class="view">${svg}<div class="zoom"><button type="button" data-zoom="1.4" aria-label="${t('Yakınlaştır', 'Zoom in')}">+</button><button type="button" data-zoom="0.714" aria-label="${t('Uzaklaştır', 'Zoom out')}">−</button><button type="button" data-zoom="0" aria-label="${t('Hepsini göster', 'Show everything')}">⤢</button></div></div>
${run?.bar ?? ''}${pagePrograms(project, items, lang, esc)}
</main>
<aside>
<h1>${esc(title)}</h1>
<div id="card" aria-live="polite"><p>${words.start}</p></div>
${run?.said ?? ''}
<h2>${t('Malzemeler', 'Parts')}</h2>
<table>${parts}</table>
${list && `<h2>${t('Bağlantılar', 'Connections')}</h2>\n<ul class="wires">${list}</ul>`}
${pinList && `<details><summary>${t('Bütün pinler', 'All pins')}</summary>\n<ul class="wires">${pinList}</ul></details>`}
<footer>${t(`${esc(brand)} ile yapıldı. Bu dosyayı ${esc(brand)} ile açarsan devreyi değiştirebilirsin.`, `Made with ${esc(brand)}. Open this file with ${esc(brand)} to change the circuit.`)}</footer>
</aside>
${PROJECT}${writeProject(project).replaceAll('<', '\\u003c')}</script>
<script type="application/json" id="data">${json({ pins, wires: wires.map(({ tone: _, ...w }) => w), words, box: sheet.box.map(mm) })}</script>
${film ? `${FILM}${film.packed}</script>\n` : ''}<script>${SCRIPT.replace('/* more */', () => CODE_SCRIPT + (film ? FILM_SCRIPT : ''))}</script>
</body>
</html>
`;
}

const STYLE = `
:root{color-scheme:light;--page:#f0f5f6;--sky:#d3e0e5;--panel:#f9fbfb;--card:#ecf2f4;--edge:#d3dee2;--text:#13232a;--soft:#4a606a;--pick:#0a86b4;--live:#129447}
:root[data-look=dark]{color-scheme:dark;--page:#0c1216;--sky:#1b2c33;--panel:#111a1f;--card:#18242a;--edge:#22323a;--text:#e8eef0;--soft:#a3b4bb;--pick:#6fd8ff;--live:#2fd86f}
*{box-sizing:border-box;scrollbar-width:thin}
html,body{height:100%;margin:0}
body{display:grid;grid-template-columns:minmax(0,1fr) 340px;font:400 15px/1.5 "Instrument Sans","Segoe UI",system-ui,sans-serif;color:var(--text);background:linear-gradient(170deg,var(--sky),var(--page) 70%) fixed}
[hidden]{display:none!important}
main{display:grid;grid-template-rows:minmax(0,1fr) auto auto;grid-template-columns:minmax(0,1fr);min-height:0}
.view{position:relative;min-height:0;overflow:hidden}
svg{display:block;width:100%;height:100%;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none}
svg.moving{cursor:grabbing}
#hits *{cursor:pointer}
#marks *{pointer-events:none}
.zoom{position:absolute;right:14px;bottom:14px;display:grid;border:1px solid var(--edge);border-radius:10px;background:var(--panel);overflow:hidden}
.zoom button{width:38px;height:36px;font-size:18px;text-align:center}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer;text-align:start}
button:hover{background:var(--card)}
:focus-visible{outline:2px solid var(--pick);outline-offset:-2px}
aside{overflow:auto;padding:22px 20px;background:var(--panel);border-left:1px solid var(--edge)}
h1{margin:0 0 14px;font-size:24px;line-height:1.2}
h2{margin:26px 0 8px;font-size:15px}
h3{margin:12px 0 2px;font-size:14px}
summary{margin-top:26px;font-weight:700;cursor:pointer}
p{margin:0}
#card{padding:14px 16px;border-radius:12px;background:var(--card);overflow-wrap:anywhere}
#card strong{display:block;font-size:18px}
#card ul,.wires{margin:0;padding:0;list-style:none}
.soft{color:var(--soft)}
table{width:100%;border-collapse:collapse}
td{padding:6px 0;border-top:1px solid var(--edge);vertical-align:top}
td:first-child{width:34px;color:var(--soft)}
td i{display:block;font-style:normal;color:var(--soft);font-size:13.5px}
.wires button{display:grid;grid-template-columns:18px 1fr 1fr;gap:4px;align-items:center;width:100%;padding:6px 4px;border-top:1px solid var(--edge);font-size:13.5px;line-height:1.35}
.wires button[aria-pressed=true]{background:var(--card)}
.wires b{width:10px;height:10px;border-radius:50%;box-shadow:0 0 0 1px #0004}
footer{margin-top:26px;color:var(--soft);font-size:13px}
@media (max-width:760px){body{display:block;overflow:auto}main{display:block}.view{height:62vh}aside{border-left:0;border-top:1px solid var(--edge)}}
@media print{:root[data-look]{color-scheme:light;--text:#13232a;--soft:#4a606a;--edge:#d3dee2}html,body{height:auto}body{display:flex;flex-direction:column;background:none}main{display:contents}.view{height:auto}.view,aside,.programs{flex:none;overflow:visible}svg{height:auto;max-height:150mm}svg text[fill="${INK.dark}"]{fill:${INK.light}}.wires b{print-color-adjust:exact;-webkit-print-color-adjust:exact}tr,li{break-inside:avoid}.zoom,#card,#marks,footer,aside details{display:none}aside{border:0;padding:0;background:none}}
`;

/** Runs in the saved page, so it is plain JavaScript without any help from outside. */
const SCRIPT = `
(() => {
  const { pins, wires, words, box } = JSON.parse(document.getElementById('data').textContent);
  const svg = document.querySelector('svg'), marks = document.getElementById('marks'), card = document.getElementById('card');
  const make = (name, given, into) => { const e = document.createElementNS('http://www.w3.org/2000/svg', name); for (const k in given) e.setAttribute(k, given[k]); return into.appendChild(e); };
  const say = (name, text, into, kind) => { const e = document.createElement(name); e.textContent = text; if (kind) e.className = kind; return into.appendChild(e); };
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name);
  let picked = '', volts = () => '';

  const mark = (what, i) => {
    marks.replaceChildren();
    if (!what) return;
    const net = (what === 'pin' ? pins : wires)[i].net;
    const edge = '#0a1418';
    const line = (d, w, color, o) => make('path', { d, stroke: color, 'stroke-width': w, opacity: o }, marks);
    const ring = (p, r, color) => { make('circle', { cx: p.x, cy: p.y, r, stroke: edge, 'stroke-width': .5, opacity: .6 }, marks); make('circle', { cx: p.x, cy: p.y, r, stroke: color, 'stroke-width': .28 }, marks); };
    wires.forEach((w, k) => { if (what === 'wire' ? k === i : net >= 0 && w.net === net) line(w.d, 2, css('--pick'), .65); });
    pins.forEach((p, k) => { if (net >= 0 && p.net === net && !(what === 'pin' && k === i)) ring(p, 1.25, css('--live')); });
    if (what === 'pin') ring(pins[i], 1.4, css('--pick'));
  };
  const tell = (what, i) => {
    card.replaceChildren();
    for (const b of document.querySelectorAll('.wires button')) b.setAttribute('aria-pressed', !!what && b.dataset[what] === String(i));
    if (!what) return say('p', words.start, card);
    if (what === 'wire') { say('strong', words.wire, card); say('p', wires[i].from, card); say('p', wires[i].to, card); return; }
    const p = pins[i];
    say('strong', p.pin, card); say('p', p.of, card);
    if (p.use) say('p', p.use, card, 'soft');
    if (volts(p)) say('p', volts(p), card, 'now').setAttribute('aria-live', 'off');
    const others = p.net < 0 ? [] : pins.filter((q) => q !== p && q.net === p.net);
    if (!others.length) return say('p', words.free, card, 'soft');
    say('h3', words.joined, card);
    const list = say('ul', '', card);
    for (const q of others) say('li', q.of + ' ' + q.pin, list);
  };
  const of = (e) => { const h = e.target.closest?.('[data-pin],[data-wire]'); return h ? (h.dataset.pin === undefined ? ['wire', +h.dataset.wire] : ['pin', +h.dataset.pin]) : ['', 0]; };
  const pick = (what, i) => { picked = what && what + i === picked ? '' : what && what + i; const on = picked ? [what, i] : ['', 0]; chosen = on; mark(...on); tell(...on); };
  let chosen = ['', 0];

  // The part of the drawing that can be seen.
  let [x, y, w, h] = box;
  const show = () => {
    // The middle of the window stays on the drawing, so that it cannot get lost.
    x = Math.min(box[0] + box[2], Math.max(box[0], x + w / 2)) - w / 2; y = Math.min(box[1] + box[3], Math.max(box[1], y + h / 2)) - h / 2;
    svg.setAttribute('viewBox', [x, y, w, h].join(' '));
  };
  const scale = () => Math.min(svg.clientWidth / w, svg.clientHeight / h);
  const at = (cx, cy) => { const r = svg.getBoundingClientRect(), s = scale(); return [x + w / 2 + (cx - r.left - r.width / 2) / s, y + h / 2 + (cy - r.top - r.height / 2) / s]; };
  const zoom = (f, cx, cy) => {
    const nw = Math.min(box[2] * 2, Math.max(box[2] / 25, w / f)), k = nw / w, [px, py] = at(cx, cy);
    x = px - (px - x) * k; y = py - (py - y) * k; w = nw; h *= k; show();
  };
  const down = new Map();
  let moved = false;
  svg.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0016), e.clientX, e.clientY); }, { passive: false });
  svg.addEventListener('pointerdown', (e) => { if (e.button) return; down.set(e.pointerId, [e.clientX, e.clientY]); if (down.size === 1) moved = false; });
  addEventListener('pointermove', (e) => {
    const from = down.get(e.pointerId);
    if (!from) { if (e.pointerType === 'mouse' && svg.contains(e.target)) { const [what, i] = of(e); mark(...(what ? [what, i] : chosen)); } return; }
    // The button was let go where nobody told us.
    if (e.pointerType === 'mouse' && !e.buttons) return up(e);
    const to = [e.clientX, e.clientY], s = scale();
    if (!moved && Math.hypot(to[0] - from[0], to[1] - from[1]) < 5) return;
    moved = true; svg.classList.add('moving');
    const other = [...down].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      x -= (to[0] - from[0]) / 2 / s; y -= (to[1] - from[1]) / 2 / s;
      zoom(Math.hypot(to[0] - other[0], to[1] - other[1]) / Math.max(1, Math.hypot(from[0] - other[0], from[1] - other[1])), (to[0] + other[0]) / 2, (to[1] + other[1]) / 2);
    } else { x -= (to[0] - from[0]) / s; y -= (to[1] - from[1]) / s; show(); }
    down.set(e.pointerId, to);
  });
  svg.addEventListener('pointerleave', () => { if (!down.size) mark(...chosen); });
  const up = (e) => { if (down.delete(e.pointerId) && !down.size) svg.classList.remove('moving'); };
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  svg.addEventListener('click', (e) => { if (!moved) pick(...of(e)); });
  for (const b of document.querySelectorAll('.wires button')) b.addEventListener('click', () => { pick(...of({ target: b })); if (picked) svg.scrollIntoView({ block: 'nearest' }); });
  for (const b of document.querySelectorAll('[data-zoom]')) b.addEventListener('click', () => {
    const r = svg.getBoundingClientRect();
    if (+b.dataset.zoom) zoom(+b.dataset.zoom, r.left + r.width / 2, r.top + r.height / 2); else { [x, y, w, h] = box; show(); }
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') pick('', 0); });
/* more */})();
`;
