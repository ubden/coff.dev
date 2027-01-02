import { drawTurning, itemLights, itemScreens, itemTurning, toSvg, type Item, type Op, type Point, type PropValues } from '@coff/catalog';
import { itemGrips, needsPower, type Film, type Items, type Placed, type Project } from '@coff/project';

/** A recording that plays in a saved page. */
export interface PageFilm {
  film: Film;
  /** The same, made short by `packFilm`. */
  packed: string;
}

const LIVE = '#2fd86f';
const PRESSED = '#ffc531';
const SOUND = '#5cc8ff';
const FLOW = '#fff3c4';

const r = (v: number): number => Math.round(v * 100) / 100 + 0;

/** Parts whose moving pieces the recording draws. The drawing below has to leave them out. */
export function moversOf(film: Film, project: Project, items: Items): ReadonlySet<string> {
  return new Set(project.items.flatMap((p) => {
    const item = items.get(p.item);
    return item && itemTurning(item, p.props).length && film.tracks.some(([uid, what]) => uid === p.uid && (what === 'turn' || what === 'x' || what.startsWith('pin:closed:'))) ? [p.uid] : [];
  }));
}

/** Everything that a recording can switch on, dark at first. It lies on the drawing. */
export function filmLayer(project: Project, items: Items, film: Film, wires: ReadonlyMap<string, readonly Point[]>, esc: (s: string) => string): string {
  const has = new Set(film.tracks.map(([uid, what]) => `${uid} ${what}`));
  const movers = moversOf(film, project, items);
  const flow = [...wires].flatMap(([id, points]) =>
    has.has(`${id} wire`) ? [`<path data-flow="${esc(id)}" d="${points.map(([x, y], i) => `${i ? 'L' : 'M'}${r(x)} ${r(y)}`).join('')}" stroke="${FLOW}" stroke-width=".85" stroke-linecap="round" stroke-dasharray="0 6"/>`] : [],
  );
  const parts = project.items.map((p) => {
    const item = items.get(p.item);
    return item ? { p, item, inner: partLayer(p, item, has, movers.has(p.uid), esc) } : undefined;
  });
  return (
    `<g id="run" fill="none" pointer-events="none">` +
    parts.map((part) => (part?.inner ? `<g transform="${seat(part.p, part.item)}">${part.inner}</g>` : '')).join('') +
    `${flow.join('')}</g>`
  );
}

const seat = (p: Placed, { size: [w, h] }: Item): string => `translate(${r(p.at[0] + w / 2)} ${r(p.at[1] + h / 2)}) rotate(${p.rot}) translate(${r(-w / 2)} ${r(-h / 2)})`;

function partLayer(p: Placed, item: Item, has: ReadonlySet<string>, moves: boolean, esc: (s: string) => string): string {
  const uid = esc(p.uid);
  const props: PropValues | undefined = p.props;
  const out: string[] = [];
  const middle: Point = [item.size[0] / 2, item.size[1] / 2];
  if (has.has(`${p.uid} burnt`)) out.push(`<rect data-burnt="${uid}" width="${r(item.size[0])}" height="${r(item.size[1])}" rx="1" fill="#1d1410" opacity=".62"/>`);
  if (moves)
    itemTurning(item, props).forEach((t, i) => {
      const spot = `${r(t.at[0])} ${r(t.at[1])} ${r(t.start)} ${t.leans ?? 0}${t.slides ? ` ${t.slides.contact} ${t.slides.by.join(' ')}` : ''}`;
      out.push(`<g data-move="${uid}" data-spot="${spot}" transform="translate(${r(t.at[0])} ${r(t.at[1])}) rotate(${r(t.start)})">${piece(drawTurning(t), `m${uid}${i}`)}</g>`);
    });
  if (has.has(`${p.uid} screen`))
    for (const s of itemScreens(item, props))
      out.push(`<image data-screen="${uid}" x="${r(-s.size[0] / 2)}" y="${r(-s.size[1] / 2)}" width="${r(s.size[0])}" height="${r(s.size[1])}" preserveAspectRatio="none" transform="translate(${r(s.at[0])} ${r(s.at[1])}) rotate(${r(s.rot)})"/>`);
  if (item.category !== 'breadboard')
    for (const pin of item.pins)
      if (pin.kind !== 'rail' && pin.kind !== 'supply' && has.has(`${p.uid} pin:${pin.id}`)) out.push(light(uid, esc(pin.id), '', `<circle cx="${r(pin.at[0])}" cy="${r(pin.at[1])}" r=".94" fill="${LIVE}" stroke="#0a1418" stroke-width=".12"/>`));
  for (const l of itemLights(item, props)) {
    const name = l.signal?.slice(l.signal.indexOf(':') + 1);
    if (!name || !has.has(`${p.uid} pin:${name}`)) continue;
    const [x, y] = [r(l.at[0]), r(l.at[1])];
    const bar = l.to && `M${x} ${y}L${r(l.to[0])} ${r(l.to[1])}`;
    const line = (width: number, color: string, opacity: number) => `<path d="${bar}" stroke="${color}" stroke-width="${r(width)}" stroke-linecap="round" opacity="${opacity}"/>`;
    const disc = (radius: number, color: string, opacity: number) => `<circle cx="${x}" cy="${y}" r="${r(radius)}" fill="${color}" opacity="${opacity}"/>`;
    const own = l.square ? `<path d="M${r(x - l.r)} ${r(y - l.r)}h${r(2 * l.r)}v${r(2 * l.r)}h${r(-2 * l.r)}z" fill="currentColor" opacity=".85"/>` : disc(l.r, 'currentColor', 0.85);
    out.push(light(uid, esc(name), `${l.signal!.startsWith('pin-low:') ? ' data-low' : ''}${needsPower(item, l.signal!) ? ' data-fed' : ''} color="${esc(l.color)}"`, bar ? line(4.4 * l.r, 'currentColor', 0.16) + line(2 * l.r, 'currentColor', 1) + line(0.7 * l.r, '#fff', 0.35) : disc(l.r * 2.6, 'currentColor', 0.12) + disc(l.r * 1.7, 'currentColor', 0.2) + own + disc(l.r * 0.55, '#fff', 0.55)));
  }
  const grips = itemGrips(item, props);
  for (const g of grips) if ((g.does === 'press' || g.does === 'touch') && has.has(`${p.uid} pin:closed:${g.pin ?? g.contact}`)) out.push(light(uid, esc(`closed:${g.pin ?? g.contact}`), '', `<circle cx="${r(g.at[0])}" cy="${r(g.at[1])}" r="${r(Math.max(1.4, Math.min(...g.size) * 0.45))}" fill="${PRESSED}" opacity=".6"/>`));
  if (!grips.length && has.has(`${p.uid} pin:closed`)) out.push(light(uid, 'closed', '', `<circle cx="${r(middle[0])}" cy="${r(middle[1])}" r="${r(Math.max(2, Math.min(...item.size) * 0.4))}" fill="${PRESSED}" opacity=".6"/>`));
  if (has.has(`${p.uid} pin:sound`)) {
    const reach = Math.min(...item.size) / 2;
    out.push(light(uid, 'sound', '', [0.7, 1, 1.3].map((f, i) => `<circle cx="${r(middle[0])}" cy="${r(middle[1])}" r="${r(reach * f)}" stroke="${SOUND}" stroke-width=".35" opacity="${0.75 - i * 0.22}"/>`).join('')));
  }
  return out.join('');
}

const light = (uid: string, name: string, more: string, inner: string): string => `<g data-on="${uid}" data-name="${name}"${more} style="display:none">${inner}</g>`;

/** Only what is inside of the picture, with names for its colours that no other picture uses. */
const piece = (ops: Op[], prefix: string): string => toSvg(ops, [0, 0, 1, 1], prefix.replace(/[^\w-]/g, '_')).replace(/^<svg [^>]*>|<\/svg>$/g, '');

export const FILM_STYLE = `
.film{display:flex;align-items:center;gap:12px;padding:9px 20px;background:var(--panel);border-top:1px solid var(--edge)}
.film button{flex:none;min-width:92px;padding:6px 14px;border-radius:9px;background:#086488;color:#fff;font-weight:600;text-align:center}
:root[data-look=dark] .film button{background:var(--pick);color:var(--panel)}
.film input{flex:1;min-width:0;accent-color:var(--pick)}
.film output{flex:none;color:var(--soft);font-variant-numeric:tabular-nums}
#run image{image-rendering:pixelated}
.said{max-height:210px;white-space:pre-wrap;overflow-wrap:anywhere}
.now{color:var(--live);font-variant-numeric:tabular-nums}
@media print{.film,.said-box,#run{display:none}}
`;

/** The button, the time bar and what the boards print. `linux`: those that print into a terminal. */
export function filmBar(film: Film, names: ReadonlyMap<string, string>, linux: ReadonlySet<string>, lang: 'tr' | 'en', esc: (s: string) => string): { bar: string; said: string } {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  return {
    bar: `<div class="film" role="group" aria-label="${t('Kayıt', 'Recording')}" hidden><button type="button" id="play">${t('Oynat', 'Play')}</button><input type="range" id="time" min="0" max="${film.frames}" value="0" step="1" aria-label="${t('Kayıttaki an', 'Moment of the recording')}"><output id="clock"></output></div>`,
    said: film.said.map(([uid]) => `<div class="said-box" hidden><h2>${linux.has(uid) ? 'Terminal' : t('Seri port', 'Serial port')}${film.said.length > 1 ? ` · ${esc(names.get(uid) ?? '')}` : ''}</h2><pre class="said" data-said="${esc(uid)}" tabindex="0"></pre></div>`).join(''),
  };
}

/** Part of the program of a saved page: unpacks the recording and shows any moment of it. */
export const FILM_SCRIPT = `
  const film = document.getElementById('film-data');
  if (film) (async () => {
    const all = (s) => [...document.querySelectorAll(s)], byId = (id) => document.getElementById(id);
    let data;
    try {
      const packed = Uint8Array.from(atob(film.textContent), (c) => c.charCodeAt(0));
      data = JSON.parse(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
    } catch { const p = document.createElement('p'); p.className = 'film soft'; p.textContent = words.old; document.querySelector('.film').replaceWith(p); return; }
    const summed = (steps) => { let n = 0; return steps.map((s) => (n += s)); };
    const tracks = new Map(), said = new Map();
    for (const [uid, what, at, values] of data.tracks) { const track = { at: summed(at), values }; for (const pin of what.startsWith('pin:') ? what.slice(4).split('\\t').map((n) => 'pin:' + n) : [what]) tracks.set(uid + ' ' + pin, track); }
    for (const [uid, at, texts] of data.said) said.set(uid, { at: summed(at), texts });
    let frame = 0;
    const last = (list) => { let a = 0, b = list.length; while (a < b) { const m = (a + b) >> 1; if (list[m] <= frame) a = m + 1; else b = m; } return a - 1; };
    const value = (uid, what) => { const track = tracks.get(uid + ' ' + what); return track && track.values[last(track.at)]; };
    const state = (uid, pin) => data.states[value(uid, 'pin:' + pin) ?? -1];

    const numbers = (text) => { const bytes = atob(text), out = []; let n = 0, f = 1; for (let i = 0; i < bytes.length; i++) { const b = bytes.charCodeAt(i); n += (b & 127) * f; if (b > 127) f *= 128; else { out.push(n); n = 0; f = 1; } } return out; };
    const paint = (screen, shot) => {
      const way = [];
      let at = shot;
      while (at >= 0 && at !== screen.shot) { way.unshift(at); at = data.shots[at][2]; }
      const [w, h] = data.shots[shot];
      if (at < 0 || !screen.dots) screen.dots = new ImageData(w, h);
      const { data: dots } = screen.dots;
      for (const i of way) { const c = numbers(data.shots[i][3]); let d = 0; for (let k = 0; k < c.length; k += 3) { d += c[k]; const color = data.colors[c[k + 2]]; for (const end = Math.min(d + c[k + 1], w * h); d < end; d++) dots.set([color >>> 24, (color >>> 16) & 255, (color >>> 8) & 255, color & 255], d * 4); } }
      screen.shot = shot;
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').putImageData(screen.dots, 0, 0);
      screen.e.setAttribute('href', canvas.toDataURL());
    };

    const set = (e, on) => { if (e.shown !== on) e.style.display = (e.shown = on) ? '' : 'none'; };
    const lights = all('[data-on]').map((e) => ({ e, uid: e.dataset.on, name: e.dataset.name, low: 'low' in e.dataset, fed: 'fed' in e.dataset, own: e.getAttribute('color') }));
    const moves = all('[data-move]').map((e) => ({ e, uid: e.dataset.move, spot: e.dataset.spot.split(' ').map((n) => (/^[a-z]/i.test(n) ? n : Number(n))) }));
    const screens = all('[data-screen]').map((e) => ({ e, uid: e.dataset.screen, shot: -1 }));
    const flows = all('[data-flow]').map((e) => ({ e, id: e.dataset.flow })), burnt = all('[data-burnt]'), texts = all('[data-said]');
    const show = () => {
      for (const { e, uid, name, low, fed, own } of lights) {
        const s = state(uid, name), on = !!s && (low ? s[0] === 0 : s[0] === 1) && !(fed && state(uid, 'power')?.[0] === 0);
        set(e, on);
        if (!on || own === null) continue;
        e.setAttribute('color', s[2] == null ? own : '#' + s[2].toString(16).padStart(6, '0'));
        e.setAttribute('opacity', .3 + .7 * (s[1] ?? 1));
      }
      for (const { e, uid, spot: [x, y, start, leans, contact, bx, by] } of moves) {
        const slid = contact !== undefined && state(uid, 'closed:' + contact)?.[0] === 1;
        const [dx, dy] = slid ? [bx, by] : [(value(uid, 'x') ?? 0) * leans, (value(uid, 'y') ?? 0) * leans];
        e.setAttribute('transform', 'translate(' + (x + dx) + ' ' + (y + dy) + ') rotate(' + (start + (value(uid, 'turn') ?? 0)) + ')');
      }
      for (const s of screens) { const shot = value(s.uid, 'screen') ?? -1; set(s.e, shot >= 0); if (shot >= 0 && shot !== s.shot) paint(s, shot); }
      for (const { e, id } of flows) { const amps = value(id, 'wire') ?? 0; set(e, Math.abs(amps) > 5e-5); e.setAttribute('stroke-dashoffset', -Math.sign(amps) * (frame / data.rate) * (5 + 7 * Math.log10(1 + Math.abs(amps) * 1000)) % 6); }
      for (const e of burnt) set(e, value(e.dataset.burnt, 'burnt') === 1);
      for (const e of texts) {
        const s = said.get(e.dataset.said), text = s.texts.slice(0, last(s.at) + 1).join(''), now = text.slice(text.lastIndexOf('\\f') + 1);
        if (e.textContent !== now) { e.textContent = now; e.scrollTop = e.scrollHeight; }
      }
      const clock = (f) => { const s = Math.floor(f / data.rate); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
      time.value = frame; time.setAttribute('aria-valuetext', clock(frame));
      byId('clock').textContent = clock(frame) + ' / ' + clock(data.frames);
      const line = document.querySelector('.now');
      if (line) line.textContent = volts(pins[chosen[1]]);
    };
    const number = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 2 });
    volts = (p) => { const v = state(p.uid, p.id)?.[3]; return v == null ? '' : number.format(v) + ' V'; };

    const play = byId('play'), time = byId('time');
    let playing = 0, before = 0, exact = 0;
    const step = (now) => {
      exact = Math.min(data.frames, exact + ((now - before) / 1000) * data.rate); before = now;
      if (Math.floor(exact) !== frame) { frame = Math.floor(exact); show(); }
      if (exact < data.frames) playing = requestAnimationFrame(step); else stop();
    };
    const stop = () => { cancelAnimationFrame(playing); playing = 0; play.textContent = words.play; };
    play.addEventListener('click', () => {
      if (playing) return stop();
      if (frame >= data.frames) exact = 0;
      play.textContent = words.pause; before = performance.now(); playing = requestAnimationFrame(step);
    });
    time.addEventListener('input', () => { exact = frame = +time.value; show(); });
    for (const e of all('.film,.said-box')) e.hidden = false;
    show();
  })();
`;
