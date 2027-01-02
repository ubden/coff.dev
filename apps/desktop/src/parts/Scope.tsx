import '../style-scope.css';
import { abreast, distortionOf, measureOf, spectrumOf, toCsv, toVcd, VOLT_STEPS, waveOf, type End, type Items, type Project, type Scope as Settings, type ScopeChannel, type Spread, type Wave } from '@coff/project';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fileName } from '../files.ts';
import { touch, type Leads } from '../leads.ts';
import type { Run } from '../run.ts';
import { handOver } from '../save.ts';
import { Eye, type Look } from '../scope-eye.ts';
import { apart as stripes, Layout, type Laid, type Sizes } from '../scope-layout.ts';
import { Glow, paintScope, paintTrails, placesOf, type Row, type Scene } from '../scope-paint.ts';
import type { SetScope } from '../scope-state.ts';
import { hertzText, secondsText, tidy, voltsText } from '../scope-units.ts';
import { useApp, useText } from '../store.ts';
import { F } from '../texts-frequency.ts';
import { M } from '../texts-messages.ts';
import { O } from '../texts-meter.ts';
import { SCOPE } from '../texts-scope.ts';
import { T } from '../texts.ts';
import { Icon } from './Icon.tsx';
import { endName, partName, type Channel } from './Meter.tsx';
import { useNumber, usePercent } from './numbers.ts';
import { CursorBar, Handle, LineSettings, ValueTable, type Named } from './ScopeTools.tsx';
import { paintSpectrum, type Band } from './spectrum.ts';
import { TriggerBar } from './TriggerBar.tsx';

/** Seconds that fit on the screen. */
export const SPANS = [1, 2, 5].flatMap((n) => [-6, -5, -4, -3, -2, -1, 0, 1].map((e) => Number(`${n}e${e}`))).sort((a, b) => a - b).slice(0, 23);
export const nice = (least: number): number => SPANS.find((s) => s >= least * 0.999) ?? SPANS.at(-1)!;
/** Moments that are looked at for a frequency. */
const MOMENTS = 20_000;
/** Periods in a spectrum when nobody chose a time, and milliseconds from one to the next. */
const PERIODS = 40;
const SPECTRUM_EVERY = 120;
/** UM10204: the longest time in which an I2C line may climb from 30 to 70 %, by its speed. */
const climbLimit = (hertz: number): number => (hertz <= 1e5 ? 1e-6 : hertz <= 4e5 ? 3e-7 : 1.2e-7);

/** What the channels do, for the list beside the screen and for the time that suits them. */
export function useSight(run: Run, channels: Channel[], black: End | null, scope: Settings, apart: boolean) {
  const eye = useRef<Eye>(null);
  const of = useRef(run);
  if (!eye.current || of.current !== run) [eye.current, of.current] = [new Eye(run), run];
  const trace = run.trace;
  const waves = new Map<number, Wave>();
  if (trace)
    for (const c of channels) {
      const read = run.reader(c.end, black);
      if (!read) continue;
      const oldest = trace.time(Math.max(0, trace.length - MOMENTS));
      const look = (span: number) => waveOf(trace, read, Math.max(run.time - span, oldest), run.time);
      // A short look follows a change at once, slow waves need a longer one.
      const wave = [1, 20].map((s) => look(s * run.pace)).find((w) => w?.hertz) ?? look(scope.span ?? 5 * run.pace);
      if (wave) waves.set(c.place, wave);
    }
  const first = channels.find((c) => waves.get(c.place)?.hertz);
  const hertz = first && waves.get(first.place)!.hertz!;
  const usual = hertz ? (apart ? PERIODS : 3) / hertz : (!apart && eye.current.usual(channels)) || 5 * run.pace;
  return { eye: eye.current, waves, span: scope.span ?? nice(usual), guide: first && hertz ? { end: first.end, hertz } : undefined };
}

interface Props {
  run: Run;
  sight: ReturnType<typeof useSight>;
  channels: Channel[];
  leads: Leads;
  setLeads: (leads: Leads) => void;
  project: Project;
  items: Items;
  scope: Settings;
  set: SetScope;
  apart: boolean;
  setApart: (apart: boolean) => void;
  spreads: (Spread | undefined)[] | undefined;
  onZoom: (by: 1 | -1) => void;
  onTalks: () => void;
  /** The black lead and what belongs to all instruments. */
  children: ReactNode;
}

/** So many bytes on the screen are read bit by bit for the table. */
const TABLE_BYTES = 4000;
const MATH = { light: '#13232a', dark: '#e8eef0' } as const;

/** The oscilloscope: its screen, the channels beside it, and what one may unfold. */
export function Scope({ run, sight, channels, leads, setLeads, project, items, scope, set, apart, setApart, spreads, onZoom, onTalks, children }: Props) {
  const text = useText();
  const number = useNumber();
  const percent = usePercent();
  const lang = useApp((s) => s.lang);
  const look = useApp((s) => s.look);
  const { eye, waves, span, guide } = sight;
  const { black } = leads;
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = useRef<number | null>(null);
  /** The channel whose settings are open. */
  const [open, setOpen] = useState<number | 'math' | null>(null);
  const [more, setMore] = useState(!!(scope.math || scope.cursors || scope.table || scope.glow !== undefined));
  const floats = (c: Channel) => run.solved.volts(...c.end) === undefined || !!(black && run.solved.volts(...black) === undefined);
  const shown = channels.filter((c) => !floats(c));
  const { trigger, math } = scope;

  const state = { shown, span, black, apart, scope, guide, look };
  const latest = useRef(state);
  latest.current = state;
  const layout = useRef(new Layout());
  const glow = useRef(new Glow());
  const spectrum = useRef<{ due: number; bands: Band[]; for: string }>({ due: 0, bands: [], for: '' });
  /** What is on the screen. */
  const now = useRef<{ look: Look; laid: Laid }>({ look: { picture: undefined, more: [], waits: false, caught: false }, laid: { boxes: false, lines: [] } });
  const [status, setStatus] = useState({ waits: false, caught: false, blank: false });
  const known = useRef(status);

  const draw = () => {
    const c = canvas.current;
    if (!c) return;
    const { shown, span, black, apart, scope, guide, look } = latest.current;
    const trace = run.trace;
    if (apart) return drawSpectrum(c);
    const seen = eye.look({ channels: shown, black, span, wide: Math.max(80, c.clientWidth - 74), scope, guide });
    const { picture, more } = seen;
    const from = picture?.from ?? run.time - span;
    const laid = layout.current.lay(picture?.lines ?? [], scope, from, from + span);
    now.current = { look: seen, laid };
    const rowsOf = (lines: Laid['lines']): Row[] =>
      lines.map(({ line, low, high }) => {
        const own = shown.find((s) => s.place === line.of);
        return { letter: own?.letter ?? 'M', color: own?.color ?? MATH[look], strip: line.strip, marks: line.marks, low, high, ...(line.of === 'math' && scope.math?.does === 'times' && { unit: 'V²' as const }) };
      });
    const rows = rowsOf(laid.lines);
    const watched = scope.trigger && laid.lines.findIndex((l) => l.line.of === (shown.find((s) => s.place === scope.trigger!.place) ?? shown[0])?.place);
    const axis = laid.boxes ? rows[rows.length > 1 ? laid.lines.findIndex((l) => l.line.of === picked.current) : 0] : undefined;
    const scene: Scene = { from, span, rows, boxes: laid.boxes, axis, ...(scope.trigger && watched !== undefined && watched >= 0 && { level: { row: rows[watched]!, volts: scope.trigger.level, at: picture?.at } }) };
    if (scope.glow !== undefined && trace) {
      const key = JSON.stringify([span, black, laid.lines.map((l) => [l.line.of, l.low, l.high]), look]);
      if (!run.paused)
        for (const old of [...more, ...(picture ? [picture] : [])]) {
          const lines = laid.lines.flatMap((l) => {
            const line = old.lines.find((o) => o.of === l.line.of);
            return line ? [{ ...l, line }] : [];
          });
          // The marks keep their room, or the lines would not lie on each other.
          const trails = rowsOf(lines).map((r, i) => ({ ...r, marks: rows[i]?.marks ?? [] }));
          glow.current.add(key, [c.clientWidth, c.clientHeight], scope.glow, (g) => paintTrails(g, c, { ...scene, from: old.from, rows: trails }));
        }
      scene.glow = glow.current;
    } else glow.current.clear();
    paintScope(c, scene, over.current, number, text(T.perBox));
    c.parentElement!.style.setProperty('--top', `${placesOf(c, scene).top}px`);
    const next = { waits: seen.waits, caught: seen.caught, blank: !!shown.length && !(run.paused ? picture?.lines.some((l) => l.strip.length > 2) : picture) };
    if (next.waits !== known.current.waits || next.caught !== known.current.caught || next.blank !== known.current.blank) {
      known.current = next;
      queueMicrotask(() => setStatus(next));
    }
  };

  const drawSpectrum = (c: HTMLCanvasElement) => {
    const { shown, span, black } = latest.current;
    const trace = run.trace;
    const wanted = JSON.stringify([span, black, shown.map((s) => [s.end, s.color])]);
    if (trace && (spectrum.current.for !== wanted || (!run.paused && performance.now() > spectrum.current.due))) {
      const start = performance.now();
      const bands = shown.flatMap((l): Band[] => {
        const read = run.reader(l.end, black);
        if (!read) return [];
        const from = run.time - span;
        const rises = waveOf(trace, read, from, run.time)?.rises ?? [];
        // Whole periods give the sharpest answer.
        const [begin, end] = rises.length > 4 ? [rises[0]!, rises.at(-1)!] : [from, run.time];
        const found = spectrumOf(trace, read, begin, end);
        return found ? [{ letter: l.letter, color: l.color, spectrum: found }] : [];
      });
      spectrum.current = { bands, for: wanted, due: performance.now() + Math.max(SPECTRUM_EVERY, 10 * (performance.now() - start)) };
    }
    paintSpectrum(c, spectrum.current.bands, over.current, { hertz: (hz) => hertzText(hz, number), volts: (v) => voltsText(v, number) });
  };

  useEffect(() => run.source.subscribe(() => draw()), [run, eye]);
  useEffect(draw);
  useEffect(() => {
    const size = new ResizeObserver(() => draw());
    if (canvas.current) size.observe(canvas.current);
    return () => size.disconnect();
  }, []);

  const hover = (x: number | null) => {
    over.current = x;
    draw();
  };

  const change = (next: Settings['trigger'] | undefined) => {
    // Somebody who waits for something new does not want to look at the old catch.
    if (trigger?.mode === 'single' && run.paused && status.caught) run.setPaused(false);
    else if (next?.mode === 'single' && run.paused) run.setPaused(false);
    set({ trigger: next });
  };
  /** A click on the screen chooses the level to wait for. */
  const aim = (y: number) => {
    const c = canvas.current;
    const { laid } = now.current;
    const line = trigger && !apart && (laid.lines.find((l) => l.line.of === trigger.place) ?? laid.lines[0]);
    if (!c || !trigger || !line) return;
    const top = Number.parseFloat(c.parentElement!.style.getPropertyValue('--top'));
    const bottom = c.clientHeight - 22;
    const level = line.low + ((bottom - Math.max(top, Math.min(bottom, y))) / (bottom - top)) * (line.high - line.low);
    change({ ...trigger, level: Number(level.toPrecision(2)) });
  };

  const { laid } = now.current;
  const picked = useRef<number | 'math' | null>(open);
  picked.current = open;
  const named: Named[] = laid.lines.flatMap(({ line, low, high }): Named[] => {
    const own = channels.find((c) => c.place === line.of);
    if (line.of !== 'math') return own ? [{ of: own.place, letter: own.letter, name: endName(own.end, project, items, text), color: own.color, unit: 'V', low, high }] : [];
    return math ? [{ of: 'math', letter: 'M', name: text(math.does === 'less' ? SCOPE.less : SCOPE.times), color: MATH[look], unit: math.does === 'less' ? 'V' : 'V²', low, high }] : [];
  });
  const channelOf = (place: number): ScopeChannel => scope.channels?.[place] ?? {};
  const plain = (c: ScopeChannel): ScopeChannel | null => (Object.keys(c).length ? c : null);
  /** Writes settings of some channels. What the screen had chosen by itself for the others stays as it is then. */
  const resize = (of: number | 'math', sizes: Sizes, done = true) => {
    const settled = laid.boxes && !laid.lines.some(({ line }) => sizesOf(line.of).div !== undefined || sizesOf(line.of).shift !== undefined) ? laid.lines : [];
    const at = (place: number): ScopeChannel | null => {
      const { div: _, shift: __, ...ways } = channelOf(place);
      const other = settled.find((l) => l.line.of === place);
      return plain(place === of ? { ...ways, ...sizes } : { ...channelOf(place), ...(other && { div: nearest(other.div), shift: other.shift }) });
    };
    const { div: _, shift: __, ...does } = math ?? { does: 'less' as const, of: [0, 1] as const };
    set({ channels: [0, 1, 2, 3].map(at), ...(of === 'math' && { math: { ...does, ...sizes } }) }, done);
  };
  const sizesOf = (of: number | 'math'): Sizes => (of === 'math' ? math : scope.channels?.[of]) ?? {};
  const separate = () => {
    const [from, to] = [now.current.look.picture?.from ?? 0, (now.current.look.picture?.from ?? 0) + span];
    if (laid.boxes) {
      const { div: _, shift: __, ...does } = math ?? { does: 'less' as const, of: [0, 1] as const };
      // Two fast lines part again by themselves, so they get one scale by hand.
      const fast = laid.lines.filter((l) => l.line.bus).length > 1 && laid.lines.every((l) => sizesOf(l.line.of).shift === undefined);
      return set({ channels: [0, 1, 2, 3].map((p) => plain({ ...without(channelOf(p)), ...(fast && laid.lines.some((l) => l.line.of === p) && { div: 1, shift: -2.5 }) })), ...(math && { math: does }) });
    }
    const places = stripes(laid.lines.map(({ line }) => {
      const m = measureOf(line.strip, line.strip.read, from, to);
      return [m?.low ?? 0, m?.high ?? 0] as const;
    }));
    const sizes = new Map(laid.lines.map((l, i) => [l.line.of, places[i]!]));
    set({ channels: [0, 1, 2, 3].map((p) => plain({ ...channelOf(p), ...sizes.get(p) })), ...(math && sizes.has('math') && { math: { ...math, ...sizes.get('math') } }) });
  };

  /** Everything that is on the screen now, as a table or a recording. */
  const save = (as: 'csv' | 'vcd') => {
    const drawn = now.current.look.picture;
    if (!drawn) return;
    const picture = eye.whole({ channels: shown, black, span, wide: 0, scope }, drawn);
    const { moments, reads } = abreast(picture.lines.map((l) => l.strip));
    const lines = picture.lines.map((l, i) => ({ name: `${named.find((n) => n.of === l.of)?.letter ?? ''} ${named.find((n) => n.of === l.of)?.name ?? ''}`.trim(), read: reads[i]!, unit: named.find((n) => n.of === l.of)?.unit ?? 'V' }));
    const file = `${fileName(project.name || text(T.untitled))} - ${text(T.meter)}.${as}`;
    if (as === 'vcd') return handOver(new Blob([toVcd(moments, lines, picture.from, picture.from + span)], { type: 'text/plain' }), file);
    const rows = Array.from({ length: moments.length }, (_, i) => [Number(moments.time(i).toFixed(9)), ...lines.map((l) => Number(l.read(i).toFixed(4)))]);
    handOver(new Blob([toCsv([['s', ...lines.map((l) => `${l.name} (${l.unit})`)], ...rows], lang)], { type: 'text/csv' }), file);
  };

  const spoken = channels.find((c) => laid.lines.some((l) => l.line.of === c.place && l.line.bus)) ?? channels.find(({ end: [uid, pin] }) => {
    const c = run.controller(uid);
    return c && c.carries.has(c.board.numbers.get(pin) ?? -1);
  });
  const { picture } = now.current.look;
  const exact = scope.table && !apart && picture && eye.whole({ channels: shown, black, span, wide: 0, scope }, picture, TABLE_BYTES);
  const values = exact ? named.map((n) => {
    const line = exact.lines.find((l) => l.of === n.of);
    const now = line && measureOf(line.strip, line.strip.read, exact.from, exact.from + span);
    if (!now || !(line.coarse || (line.of === 'math' && exact.lines.some((l) => l.coarse)))) return { ...n, now };
    // A band has no edges that could be measured.
    const { low, high, mean, rms, height } = now;
    return { ...n, now: { low, high, mean, rms, height, rises: [] } };
  }) : undefined;
  const places = channels.filter((c) => c.place in { 0: 0, 1: 0, 2: 0, 3: 0 });

  return (
    <>
      <div className="scope-side">
        {trigger && !apart && shown.length > 0 && (
          <TriggerBar trigger={{ ...trigger, place: (shown.find((c) => c.place === trigger.place) ?? shown[0]!).place }} channels={shown} caught={status.caught && run.paused} waits={status.waits && !run.paused} onChange={change} />
        )}
        {scope.cursors && !apart && shown.length > 0 && <CursorBar scope={scope} span={span} lines={named} set={set} />}
        <div className="scope">
          <canvas
            ref={canvas}
            role="img"
            aria-label={text(apart ? O.spectrumChart : T.scope)}
            onPointerMove={(e) => hover(e.nativeEvent.offsetX)}
            onPointerLeave={() => hover(null)}
            onClick={(e) => aim(e.nativeEvent.offsetY)}
            onWheel={(e) => !apart && e.deltaY && onZoom(e.deltaY > 0 ? 1 : -1)}
          />
          {!apart && shown.length > 0 && (
            <div className="scope-plot">
              {laid.boxes &&
                laid.lines.map(({ line, shift }) => {
                  const n = named.find((n) => n.of === line.of);
                  return (
                    n && (
                      <Handle key={`zero ${line.of}`} way="y" look="zero" value={shift} min={-4} max={4} step={0.1} color={n.color} label={text(SCOPE.placeHandle).replace('{}', n.letter)} says={number(shift)} onMove={(to, done) => resize(line.of, { ...sizesOf(line.of), shift: to }, done)}>
                        {n.letter}
                      </Handle>
                    )
                  );
                })}
              {scope.cursors?.times?.map((at, i) => (
                <Handle key={`time ${i}`} way="x" look="cursor" value={at} min={0} max={1} step={0.005} label={text(SCOPE.cursorTime).replace('{}', String(i + 1))} says={secondsText(at * span, number)} onMove={(to, done) => set({ cursors: { ...scope.cursors, times: i ? [scope.cursors!.times![0], to] : [to, scope.cursors!.times![1]] } }, done)}>
                  <span className="tag">{i + 1}</span>
                </Handle>
              ))}
              {scope.cursors?.volts?.map((at, i) => {
                const n = named.find((n) => n.of === scope.cursors!.of) ?? named[0];
                const volts = n ? n.low + ((at + 4) / 8) * (n.high - n.low) : 0;
                return (
                  <Handle key={`volt ${i}`} way="y" look="cursor" value={at} min={-4} max={4} step={0.05} label={text(SCOPE.cursorVolt).replace('{}', String(i + 1))} says={`${tidy(volts, number)} ${n?.unit ?? 'V'}`} onMove={(to, done) => set({ cursors: { ...scope.cursors, volts: i ? [scope.cursors!.volts![0], to] : [to, scope.cursors!.volts![1]] } }, done)}>
                    <span className="tag">{i + 1}</span>
                  </Handle>
                );
              })}
            </div>
          )}
          {!channels.length && <p>{text(T.meterEmpty)}</p>}
          {status.blank && !apart && (run.paused || trigger) && <p>{run.paused || !trigger ? text(SCOPE.stands) : text(SCOPE.nothing).replace('{}', voltsText(trigger.level, number))}</p>}
        </div>
        {values && <ValueTable rows={values} />}
      </div>
      <ul className="leads">
        {channels.map((c, i) => {
          const wave = waves.get(c.place);
          const spread = spreads?.[i];
          const volts = run.solved.volts(...c.end);
          const zero = black ? run.solved.volts(...black) : 0;
          const known = volts !== undefined && zero !== undefined;
          const swings = wave && wave.high - wave.low > 0.05;
          const read = apart && run.trace && wave?.hertz ? run.reader(c.end, black) : undefined;
          const rough = read && distortionOf(run.trace!, read, wave!.rises);
          const facts = known && wave ? [...(wave.hertz ? [hertzText(wave.hertz, number), percent(wave.duty!)] : []), ...(swings ? [`${tidy(wave.low, number)} ${wave.low < 0 ? '…' : '–'} ${tidy(wave.high, number)} V`] : [])] : [];
          const at = laid.lines.find((l) => l.line.of === c.place);
          const bus = !apart && at?.line.bus;
          const hertz = bus === 'i2c' && at?.line.climbs !== undefined ? run.fast.last(run.messages, c.end, run.time)?.hertz ?? 1e5 : undefined;
          return (
            <li key={c.place}>
              <button type="button" className="lead-letter" style={{ background: c.color }} aria-expanded={open === c.place} disabled={apart} aria-label={text(SCOPE.settings).replace('{}', c.letter)} title={text(SCOPE.settingsHint)} onClick={() => setOpen(open === c.place ? null : c.place)}>
                {c.letter}
              </button>
              <span>
                <b>{known ? `${tidy(wave?.hertz ? wave.mean : volts - zero, number)} V` : text(T.pinFloats)}</b>
                <em>{facts.length ? facts.join(' · ') : endName(c.end, project, items, text)}</em>
                {known && wave && !apart && swings && <em>{text(O.rms).replace('{}', tidy(wave.rms, number))}</em>}
                {bus && <em>{[bus === 'i2c' || bus === 'spi' ? bus.toUpperCase() : text(M[bus]), at!.line.line].join(' ')}</em>}
                {bus && at!.line.climbs !== undefined && (
                  <em title={text(SCOPE.climbsHint)}>{hertz ? text(SCOPE.climbs).replace('{0}', secondsText(at!.line.climbs, number)).replace('{1}', secondsText(climbLimit(hertz), number)) : text(SCOPE.climbsOnly).replace('{}', secondsText(at!.line.climbs, number))}</em>
                )}
                {rough !== undefined && <em title={text(O.distortionHint)}>{text(O.distortion).replace('{}', percent(rough))}</em>}
                {known && apart && wave && !swings && <em>{text(O.steady)}</em>}
                {known && spread && (
                  <em className="spread">
                    ± {spread.most ? `${text(F.between).replace('{0}', tidy(spread.low, number)).replace('{1}', tidy(spread.high, number))} · ${text(F.maker).replace('{}', partName(spread.most, project, items, text))}` : text(F.steady)}
                  </em>
                )}
              </span>
              <button type="button" className="button plain" aria-label={`${text(T.leadOff)}: ${endName(c.end, project, items, text)}`} title={text(T.leadOff)} onClick={() => setLeads(touch(leads, c.end, false))}>
                <Icon name="close" size={14} />
              </button>
              {open === c.place && !apart && at && (
                <LineSettings sizes={sizesOf(c.place)} shown={at} unit="V" channel={channelOf(c.place)} onSizes={(s) => resize(c.place, s)} onChannel={(ways) => set({ channels: [0, 1, 2, 3].map((p) => plain(p === c.place ? { ...sizesOnly(channelOf(p)), ...ways } : channelOf(p))) })} />
              )}
            </li>
          );
        })}
        {math && !apart && channels.length > 1 && (
          <li>
            <button type="button" className="lead-letter" style={{ background: MATH[look], color: 'var(--deep)' }} aria-expanded={open === 'math'} aria-label={text(SCOPE.settings).replace('{}', 'M')} title={text(SCOPE.settingsHint)} onClick={() => setOpen(open === 'math' ? null : 'math')}>
              M
            </button>
            <span className="math-of">
              {([0, 1] as const).map((n) => (
                <select key={n} aria-label={text(n ? SCOPE.second : SCOPE.first)} value={math.of[n]} onChange={(e) => set({ math: { ...math, of: n ? [math.of[0], +e.target.value] : [+e.target.value, math.of[1]] } })}>
                  {places.map((c) => (
                    <option key={c.place} value={c.place}>
                      {c.letter}
                    </option>
                  ))}
                </select>
              )).flatMap((s, n) => (n ? [<i key="sign">{math.does === 'less' ? '−' : '×'}</i>, s] : [s]))}
            </span>
            {open === 'math' && laid.lines.some((l) => l.line.of === 'math') && <LineSettings sizes={sizesOf('math')} shown={laid.lines.find((l) => l.line.of === 'math')!} unit={math.does === 'less' ? 'V' : 'V²'} onSizes={(s) => resize('math', s)} />}
          </li>
        )}
        {spoken && (
          <li className="talks">
            <button type="button" className="chip" onClick={onTalks}>
              {text(M.here).replace('{}', spoken.end[1])}
            </button>
          </li>
        )}
        <li className="black">
          {children}
          {shown.length > 0 && (
            <>
              <button
                type="button"
                className="chip"
                aria-pressed={!!trigger}
                title={text(O.triggerHint)}
                onClick={() => {
                  const c = shown[0]!;
                  const wave = waves.get(c.place);
                  setApart(false);
                  change(trigger ? undefined : { place: c.place, edge: 'up', mode: 'auto', level: wave && wave.high - wave.low > 0.05 ? Number(((wave.low + wave.high) / 2).toPrecision(2)) : 1.5 });
                }}
              >
                {text(O.trigger)}
              </button>
              <button type="button" className="chip" aria-pressed={apart} title={text(O.spectrumHint)} onClick={() => setApart(!apart)}>
                {text(O.spectrum)}
              </button>
              {!apart && (
                <button type="button" className="chip" aria-expanded={more} onClick={() => setMore(!more)}>
                  {text(SCOPE.more)} <Icon name={more ? 'up' : 'down'} size={13} />
                </button>
              )}
            </>
          )}
        </li>
        {more && !apart && shown.length > 0 && (
          <li className="black scope-more">
            <button type="button" className="chip" aria-pressed={!!scope.cursors} title={text(SCOPE.cursorsHint)} onClick={() => set({ cursors: scope.cursors ? undefined : { times: [0.3, 0.6] } })}>
              {text(SCOPE.cursors)}
            </button>
            <button type="button" className="chip" aria-pressed={!!scope.table} title={text(SCOPE.valuesHint)} onClick={() => set({ table: scope.table ? undefined : true })}>
              {text(SCOPE.values)}
            </button>
            {(shown.length > 1 || math) && (
              <>
                <button type="button" className="chip" aria-pressed={laid.boxes} title={text(SCOPE.spreadHint)} onClick={separate}>
                  {text(SCOPE.spread)}
                </button>
                {(['less', 'times'] as const).map((does) => (
                  <button
                    key={does}
                    type="button"
                    className="chip"
                    aria-pressed={math?.does === does}
                    title={text(does === 'less' ? SCOPE.lessHint : SCOPE.timesHint)}
                    onClick={() => set({ math: math?.does === does ? undefined : { does, of: math?.of ?? [shown[0]!.place, (shown[1] ?? shown[0]!).place] } })}
                  >
                    {text(SCOPE[does])}
                  </button>
                ))}
              </>
            )}
            <div className="glow-of" title={text(SCOPE.glowHint)}>
              <span id="glow-of">{text(SCOPE.glow)}</span>
              <div className="switch" role="group" aria-labelledby="glow-of">
                {([undefined, 1, 5, 0] as const).map((s) => (
                  <button key={String(s)} type="button" aria-pressed={scope.glow === s} onClick={() => set({ glow: s })}>
                    {s === undefined ? text(SCOPE.glowOff) : s ? text(SCOPE.glowSeconds).replace('{}', String(s)) : text(SCOPE.glowEver)}
                  </button>
                ))}
              </div>
            </div>
            {(['csv', 'vcd'] as const).map((as) => (
              <button key={as} type="button" className="chip" aria-label={text(O[as])} title={text(O[as])} onClick={() => save(as)}>
                <Icon name="save" size={14} /> {as.toUpperCase()}
              </button>
            ))}
          </li>
        )}
      </ul>
    </>
  );
}

const without = ({ div: _, shift: __, ...ways }: ScopeChannel): ScopeChannel => ways;
const sizesOnly = ({ div, shift }: ScopeChannel): Sizes => ({ ...(div !== undefined && { div }), ...(shift !== undefined && { shift }) });
const nearest = (div: number): number => VOLT_STEPS.reduce((a, b) => (Math.abs(b - div) < Math.abs(a - div) ? b : a));
