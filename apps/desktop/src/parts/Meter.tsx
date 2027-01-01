import { crossingOf, distortionOf, nameOf, spectrumOf, toCsv, toVcd, waveOf, type End, type Items, type Project, type Trace, type Wave } from '@coff/project';
import { useEffect, useRef, useState } from 'react';
import { fileName } from '../files.ts';
import { Frequencies, ViewSwitch, type View } from './Frequencies.tsx';
import { handOver } from '../save.ts';
import { clampOn, touch, type Leads } from '../leads.ts';
import type { Run } from '../run.ts';
import { sheetOf, spanOf, stepOf } from '../scale.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { F } from '../texts-frequency.ts';
import { M } from '../texts-messages.ts';
import { O } from '../texts-meter.ts';
import { useAnswer } from './answer.ts';
import { Currents } from './Currents.tsx';
import { Icon } from './Icon.tsx';
import { Messages } from './Messages.tsx';
import { useNumber, usePercent } from './numbers.ts';
import { Resistances } from './Resistances.tsx';
import { TriggerBar, type Watch } from './TriggerBar.tsx';
import { paintSpectrum, type Band } from './spectrum.ts';

/**
 * Colours of the red leads, checked against both backgrounds and for colour blindness. Three is as many
 * as everybody can tell apart; the letters say it again.
 */
export const LEADS = [
  { letter: 'A', dark: '#338ced', light: '#257de0' },
  { letter: 'B', dark: '#e76624', light: '#f47230' },
  { letter: 'C', dark: '#00a888', light: '#00b894' },
] as const;

/** Seconds that fit on the screen. */
const SPANS = [1, 2, 5].flatMap((n) => [-6, -5, -4, -3, -2, -1, 0, 1].map((e) => n * 10 ** e)).sort((a, b) => a - b).slice(2, 23);
/** Moments that are looked at for a frequency. */
const MOMENTS = 20_000;
/** Periods in a spectrum when nobody chose a time, and milliseconds from one to the next. */
const PERIODS = 40;
const SPECTRUM_EVERY = 120;
/** Below this the wave stands still on the screen, above it moves with the time. */
const STANDS = 0.6;

const nice = (least: number) => SPANS.find((s) => s >= least * 0.999) ?? SPANS.at(-1)!;

export interface Channel {
  place: number;
  letter: string;
  color: string;
  end: End;
}

/** A channel with its recorded volts. */
interface Line extends Channel {
  read: (i: number) => number;
}

interface Screen {
  from: number;
  span: number;
  low: number;
  high: number;
  /** The level somebody waits for, in the colour of its lead, and the moment at which it was crossed. */
  trigger?: { level: number; color: string; at: number | undefined } | undefined;
}

interface Props {
  run: Run;
  leads: Leads;
  project: Project;
  items: Items;
  blackNext: boolean;
  setBlackNext: (next: boolean) => void;
  setLeads: (leads: Leads) => void;
  /** Wires with the ammeter in them. */
  clamps: readonly string[];
  setClamps: (clamps: string[]) => void;
  onClose: () => void;
}

/** Voltmeter and oscilloscope in one, whose leads sit on pins of the drawing. The other side lists the messages. */
export function Meter({ run, leads, project, items, blackNext, setBlackNext, setLeads, clamps, setClamps, onClose }: Props) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const [side, setSide] = useState<'volts' | 'amps' | 'ohms' | 'talks' | 'waves'>(clamps.length ? 'amps' : 'volts');
  const [apart, setApart] = useState(false);
  const [view, setView] = useState<View>('times');
  const volts = side === 'volts';
  // A click on a wire asks for its current, one on a pin for its voltage.
  const before = useRef({ clamps: clamps.length, leads });
  useEffect(() => {
    if (clamps.length > before.current.clamps) setSide('amps');
    else if (leads !== before.current.leads) setSide((now) => (now === 'amps' ? 'volts' : now));
    before.current = { clamps: clamps.length, leads };
  }, [clamps, leads]);
  const [loose, setLoose] = useState(false);
  const [watch, setWatch] = useState<Watch | null>(null);
  /** With `once`: when somebody began to wait, and the moment that came. */
  const once = useRef<{ since: number; caught?: number; stopped?: boolean }>({ since: 0 });
  const [caught, setCaught] = useState(false);
  const look = useApp((s) => s.look);
  const number = useNumber();
  const percent = usePercent();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const over = useRef<number | null>(null);

  const black = leads.black;
  const channels: Channel[] = leads.red.flatMap((end, place) => {
    if (!end) return [];
    const { letter, dark, light } = LEADS[place]!;
    return [{ place, letter, color: look === 'light' ? light : dark, end }];
  });

  const ends = channels.map((c) => c.end);
  const spreads = useAnswer(loose && volts && ends.length ? JSON.stringify([run.mark, ends, black]) : '', () => run.spread(ends, black));

  const trace = run.trace;
  const waves = new Map<number, Wave>();
  if (trace)
    for (const c of channels) {
      const read = run.reader(c.end, black);
      if (!read) continue;
      const oldest = trace.time(Math.max(0, trace.length - MOMENTS));
      const look = (span: number) => waveOf(trace, read, Math.max(run.time - span, oldest), run.time);
      // A short look follows a change at once, slow waves need a longer one.
      const wave = [1, 20].map((s) => look(s * run.pace)).find((w) => w?.hertz) ?? look(chosen ?? 5 * run.pace);
      if (wave) waves.set(c.place, wave);
    }
  const first = channels.map((c) => waves.get(c.place)).find((w) => w?.hertz);
  const span = chosen ?? nice(first?.hertz ? (apart ? PERIODS : 3) / first.hertz : 5 * run.pace);
  const floats = (c: Channel) => run.solved.volts(...c.end) === undefined || (black && run.solved.volts(...black) === undefined);
  const shown = channels.filter((c) => !floats(c));

  const watched = watch && !apart ? (shown.find((c) => c.place === watch.place) ?? shown[0]) : undefined;
  const state = { shown, span, black, apart, watch, watched, hertz: first?.hertz, lead: first && channels.find((c) => waves.get(c.place) === first) };
  const latest = useRef(state);
  latest.current = state;
  const scale = useRef<{ low: number; high: number }>({ low: 0, high: 5 });
  const levels = useRef({ low: 0, high: 5 });
  const spectrum = useRef<{ due: number; bands: Band[]; for: string }>({ due: 0, bands: [], for: '' });

  const draw = () => {
    const c = canvas.current;
    if (!c) return;
    const { shown, span, black, apart, hertz, lead, watch, watched } = latest.current;
    const lines = shown.flatMap((s): Line[] => {
      const read = run.reader(s.end, black);
      return read ? [{ ...s, read }] : [];
    });
    const trace = run.trace;
    let from = run.time - span;
    if (apart) {
      const wanted = JSON.stringify([span, black, shown.map((s) => [s.end, s.color])]);
      if (trace && (spectrum.current.for !== wanted || (!run.paused && performance.now() > spectrum.current.due))) {
        const start = performance.now();
        const bands = lines.flatMap((l): Band[] => {
          const rises = waveOf(trace, l.read, from, run.time)?.rises ?? [];
          // Whole periods give the sharpest answer.
          const [begin, end] = rises.length > 4 ? [rises[0]!, rises.at(-1)!] : [from, run.time];
          const found = spectrumOf(trace, l.read, begin, end);
          return found ? [{ letter: l.letter, color: l.color, spectrum: found }] : [];
        });
        spectrum.current = { bands, for: wanted, due: performance.now() + Math.max(SPECTRUM_EVERY, 10 * (performance.now() - start)) };
      }
      return paintSpectrum(c, spectrum.current.bands, over.current, { hertz: (hz) => hertzText(hz, number), volts: (v) => voltsText(v, number) });
    }
    const guide = lead && run.reader(lead.end, black);
    const waited = watched && run.reader(watched.end, black);
    let at: number | undefined;
    if (trace && watch && waited) {
      // The crossing stands a tenth from the left. The rest of the screen has to be there before it counts.
      const [oldest, due] = [trace.time(0), run.time - 0.9 * span];
      if (!watch.once) at = crossingOf(trace, waited, watch, Math.max(oldest, due - Math.max(span * 20, run.pace)), due);
      else {
        // The time goes on again: wait for the next one.
        if (once.current.stopped && !run.paused) {
          once.current = { since: run.time };
          queueMicrotask(() => setCaught(false));
        }
        const { since } = once.current;
        if (once.current.caught === undefined && run.time > since) {
          const seen = crossingOf(trace, waited, watch, Math.max(oldest, since), due);
          if (seen !== undefined) {
            once.current = { since, caught: seen };
            queueMicrotask(() => (run.setPaused(true), (once.current.stopped = true), setCaught(true)));
          }
        }
        at = once.current.caught;
      }
      if (at !== undefined) from = at - 0.1 * span;
    } else if (trace && guide && hertz && span * hertz >= 1 && span <= STANDS * run.pace) {
      const wave = waveOf(trace, guide, Math.max(from - 2.2 / hertz, trace.time(0)), run.time);
      const start = wave?.rises.findLast((t) => t + 0.9 * span <= run.time);
      if (start !== undefined) from = start - 0.1 * span;
    }
    scale.current = fitScale(trace, lines, from, span, scale.current);
    levels.current = { ...scale.current };
    paint(c, trace, lines, { from, span, ...scale.current, ...(watch && watched && { trigger: { level: watch.level, color: watched.color, at } }) }, over.current, { text, number });
  };
  useEffect(() => run.source.subscribe(draw), [run]);
  useEffect(draw);
  useEffect(() => {
    const size = new ResizeObserver(draw);
    if (canvas.current) size.observe(canvas.current);
    return () => size.disconnect();
  }, [side]);

  const step = (by: number) => setChosen(SPANS[Math.max(0, Math.min(SPANS.length - 1, SPANS.indexOf(nice(span)) + by))]!);
  const hover = (x: number | null) => {
    over.current = x;
    draw();
  };

  const wait = (next: Watch | null) => {
    if (next?.once) {
      once.current = { since: run.time };
      setCaught(false);
      if (run.paused) run.setPaused(false);
    } else if (watch?.once && caught && run.paused) run.setPaused(false);
    setWatch(next);
  };
  /** A click on the screen chooses the level to wait for. */
  const aim = (y: number) => {
    const c = canvas.current;
    if (!c || !watch || apart) return;
    const { low, high } = levels.current;
    const [top, bottom] = [TOP, c.clientHeight - BOTTOM];
    const level = low + ((bottom - Math.max(top, Math.min(bottom, y))) / (bottom - top)) * (high - low);
    wait({ ...watch, level: Number(level.toPrecision(2)) });
  };

  /** The first lead on a line of messages: the drawing knows their bytes, not their volts. */
  const spoken = channels.find(({ end: [uid, pin] }) => {
    const c = run.controller(uid);
    return c && c.carries.has(c.board.numbers.get(pin) ?? -1);
  })?.end[1];

  /** Everything that is on the screen now, as a table. */
  const saveRecording = (as: 'csv' | 'vcd') => {
    if (!trace) return;
    const lines = shown.flatMap((c) => {
      const read = run.reader(c.end, black);
      return read ? [{ name: `${c.letter} ${endName(c.end, project, items, text)}`, read }] : [];
    });
    const file = `${fileName(project.name || text(T.untitled))} - ${text(T.meter)}.${as}`;
    if (as === 'vcd') return handOver(new Blob([toVcd(trace, lines, run.time - span, run.time)], { type: 'text/plain' }), file);
    const first = Math.max(0, trace.find(run.time - span) - 1);
    const rows = Array.from({ length: trace.length - first }, (_, i) => [Number(trace.time(first + i).toFixed(9)), ...lines.map((l) => Number(l.read(first + i).toFixed(4)))]);
    handOver(new Blob([toCsv([['s', ...lines.map((l) => `${l.name} (V)`)], ...rows], lang)], { type: 'text/csv' }), file);
  };

  const foot = (
    <li className="black">
      <button type="button" className="chip" aria-pressed={blackNext} onClick={() => (black ? setLeads({ ...leads, black: null }) : setBlackNext(!blackNext))}>
        <i />
        {black ? endName(black, project, items, text) : blackNext ? text(T.blackNext) : text(T.blackGround)}
        {black && <Icon name="close" size={14} />}
      </button>
      {side !== 'ohms' && channels.length > (volts ? 0 : 1) && (
        <button type="button" className="chip" aria-pressed={loose} title={text(F.realHint)} onClick={() => setLoose(!loose)}>
          ± {text(F.real)}
        </button>
      )}
      {volts && shown.length > 0 && (
        <>
          <button
            type="button"
            className="chip"
            aria-pressed={!!watch}
            title={text(O.triggerHint)}
            onClick={() => {
              const c = shown[0]!;
              const wave = waves.get(c.place);
              setApart(false);
              wait(watch ? null : { place: c.place, falls: false, once: false, level: wave ? Number(((wave.low + wave.high) / 2).toPrecision(2)) : 1.5 });
            }}
          >
            {text(O.trigger)}
          </button>
          <button type="button" className="chip" aria-pressed={apart} title={text(O.spectrumHint)} onClick={() => (setWatch(null), setApart(!apart))}>
            {text(O.spectrum)}
          </button>
          {(['csv', 'vcd'] as const).map((as) => (
            <button key={as} type="button" className="chip" aria-label={text(O[as])} title={text(O[as])} onClick={() => saveRecording(as)}>
              <Icon name="save" size={14} /> {as.toUpperCase()}
            </button>
          ))}
        </>
      )}
    </li>
  );

  return (
    <section className="meter" aria-label={text(T.meter)}>
      <header>
        <div className="switch" role="group">
          <button type="button" aria-pressed={volts} title={text(T.meterHint)} onClick={() => setSide('volts')}>
            {text(M.volts)}
          </button>
          <button type="button" aria-pressed={side === 'amps'} title={text(O.ampsHint)} onClick={() => setSide('amps')}>
            {text(O.amps)}
          </button>
          <button type="button" aria-pressed={side === 'ohms'} title={text(O.hint)} onClick={() => setSide('ohms')}>
            {text(O.ohms)}
          </button>
          <button type="button" aria-pressed={side === 'talks'} title={text(M.hint)} onClick={() => setSide('talks')}>
            {text(M.messages)}
          </button>
          <button type="button" aria-pressed={side === 'waves'} title={text(F.hint)} onClick={() => setSide('waves')}>
            {text(F.frequency)}
          </button>
        </div>
        {side === 'waves' ? <ViewSwitch view={view} setView={setView} /> : side !== 'ohms' && <TimeSwitch run={run} />}
        <div className="spans" role="group" aria-label={text(T.span)} hidden={!volts}>
          <button type="button" className="button plain" aria-label={text(T.spanLess)} title={text(T.spanLess)} onClick={() => step(-1)}>
            <Icon name="minus" />
          </button>
          <button type="button" className="chip" aria-pressed={chosen === null} title={text(T.spanAuto)} onClick={() => setChosen(chosen === null ? span : null)}>
            {seconds(span, number)}
          </button>
          <button type="button" className="button plain" aria-label={text(T.spanMore)} title={text(T.spanMore)} onClick={() => step(1)}>
            <Icon name="plus" />
          </button>
        </div>
        <button type="button" className="button plain" aria-label={text(T.close)} title={text(T.close)} onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      {side === 'ohms' ? (
        <Resistances run={run} channels={channels} black={black} project={project} items={items} onOff={(end) => setLeads(touch(leads, end, false))}>
          {foot}
        </Resistances>
      ) : side === 'amps' ? (
        <Currents run={run} wires={clamps.flatMap((id) => project.wires.find((w) => w.id === id) ?? [])} project={project} items={items} onOff={(id) => setClamps(clampOn(clamps, id))} />
      ) : side === 'talks' ? (
        <Messages run={run} project={project} items={items} />
      ) : side === 'waves' ? (
        <Frequencies view={view} run={run} channels={channels} black={black} project={project} items={items} loose={loose} onOff={(end) => setLeads(touch(leads, end, false))}>
          {foot}
        </Frequencies>
      ) : (
        <>
          <div className="scope">
            <canvas ref={canvas} role="img" aria-label={text(apart ? O.spectrumChart : T.scope)} onPointerMove={(e) => hover(e.nativeEvent.offsetX)} onPointerLeave={() => hover(null)} onClick={(e) => aim(e.nativeEvent.offsetY)} />
            {!channels.length && <p>{text(T.meterEmpty)}</p>}
            {watch && watched && <TriggerBar watch={{ ...watch, place: watched.place }} channels={shown} caught={caught} onChange={wait} />}
          </div>
          <ul className="leads">
            {channels.map((c, i) => {
              const wave = waves.get(c.place);
              const spread = spreads?.[i];
              const now = run.solved.volts(...c.end);
              const zero = black ? run.solved.volts(...black) : 0;
              const known = now !== undefined && zero !== undefined;
              const swings = wave && wave.high - wave.low > 0.05;
              const read = apart && trace && wave?.hertz ? run.reader(c.end, black) : undefined;
              const rough = read && distortionOf(trace!, read, wave!.rises);
              const facts = known && wave ? [...(wave.hertz ? [hertzText(wave.hertz, number), percent(wave.duty!)] : []), ...(wave.high - wave.low > 0.05 ? [`${tidy(wave.low, number)} ${wave.low < 0 ? '…' : '–'} ${tidy(wave.high, number)} V`] : [])] : [];
              return (
                <li key={c.place}>
                  <i style={{ background: c.color }}>{c.letter}</i>
                  <span>
                    <b>{known ? `${tidy(wave?.hertz ? wave.mean : now - zero, number)} V` : text(T.pinFloats)}</b>
                    <em>{facts.length ? facts.join(' · ') : endName(c.end, project, items, text)}</em>
                    {known && wave && !apart && swings && <em>{text(O.rms).replace('{}', tidy(wave.rms, number))}</em>}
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
                </li>
              );
            })}
            {spoken && (
              <li className="talks">
                <button type="button" className="chip" onClick={() => setSide('talks')}>
                  {text(M.here).replace('{}', spoken)}
                </button>
              </li>
            )}
            {foot}
          </ul>
        </>
      )}
    </section>
  );
}

const PACES = [1, 0.1, 0.01, 0.001];

/** Lets the time run slower, or stops it. */
export function TimeSwitch({ run }: { run: Run }) {
  const text = useText();
  return (
    <div className="times">
      <button type="button" className="button plain" aria-label={text(run.paused ? T.timeGo : T.timeStop)} title={text(run.paused ? T.timeGo : T.timeStop)} aria-pressed={run.paused} onClick={() => run.setPaused(!run.paused)}>
        <Icon name={run.paused ? 'play' : 'pause'} />
      </button>
      <div className="switch" role="group" aria-label={text(T.pace)}>
        {PACES.map((pace) => (
          <button key={pace} type="button" aria-pressed={run.pace === pace} title={pace === 1 ? text(T.paceReal) : text(T.paceSlow).replace('{}', String(1 / pace))} onClick={() => run.setPace(pace)}>
            {pace === 1 ? '1×' : `1/${1 / pace}`}
          </button>
        ))}
      </div>
    </div>
  );
}

type Say = ReturnType<typeof useText>;
type Digits = (n: number) => string;

/** What a part is called in this project. */
export function partName(uid: string, project: Project, items: Items, text: Say): string {
  const placed = project.items.find((i) => i.uid === uid);
  const item = placed && items.get(placed.item);
  return item ? text(nameOf(placed, item)) : uid;
}

export function endName([uid, pin]: End, project: Project, items: Items, text: Say): string {
  const placed = project.items.find((i) => i.uid === uid);
  const item = placed && items.get(placed.item);
  return item ? `${item.kind === 'board' ? '' : `${text(nameOf(placed, item))} `}${pin}`.trim() : pin;
}

/** Three digits, and nothing below a millivolt. */
const tidy = (v: number, number: Digits) => number(Math.abs(v) < 5e-4 ? 0 : Math.abs(v) < 1 ? Math.round(v * 1000) / 1000 : Number(v.toPrecision(3)));

function seconds(s: number, number: Digits): string {
  const [size, unit] = s >= 1 ? [1, 's'] : s >= 1e-3 ? [1e-3, 'ms'] : [1e-6, 'µs'];
  return `${number(Number((s / size).toPrecision(3)))} ${unit}`;
}

export const hertzText = (hz: number, number: Digits) => (hz >= 1e6 ? `${number(Number((hz / 1e6).toPrecision(3)))} MHz` : hz >= 1000 ? `${number(Number((hz / 1000).toPrecision(3)))} kHz` : `${number(Number(hz.toPrecision(3)))} Hz`);

/** 5 V, 20 mV or 3 µV. */
function voltsText(v: number, number: Digits): string {
  const [size, unit] = v >= 0.9995 ? [1, 'V'] : v >= 0.9995e-3 ? [1e-3, 'mV'] : [1e-6, 'µV'];
  return `${number(Number((v / size).toPrecision(3)))} ${unit}`;
}

/** Volts from the bottom to the top of the screen. It stays as it is while everything fits well. */
function fitScale(trace: Trace | undefined, shown: Line[], from: number, span: number, now: { low: number; high: number }): { low: number; high: number } {
  if (!trace?.length || !shown.length) return now;
  let [low, high] = [0, 0];
  const last = Math.min(trace.length - 1, trace.find(from + span));
  for (const c of shown)
    for (let i = Math.max(0, trace.find(from) - 1); i <= last; i++) {
      const v = c.read(i);
      if (v < low) low = v;
      if (v > high) high = v;
    }
  return spanOf(low, high, 0.5, now);
}

/** Room above and below the lines, in pixels. */
const TOP = 12;
const BOTTOM = 22;

function paint(canvas: HTMLCanvasElement, trace: Trace | undefined, shown: Line[], { from, span, low, high, trigger }: Screen, over: number | null, { text, number }: { text: Say; number: Digits }): void {
  const sheet = sheetOf(canvas);
  if (!sheet) return;
  const { g, w, h, ink } = sheet;
  const [left, right, top, bottom] = [44, w - 26, TOP, h - BOTTOM];
  const x = (t: number) => left + ((t - from) / span) * (right - left);
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top);

  g.font = `400 12px ${ink('--sans')}`;
  g.lineWidth = 1;
  const step = stepOf(high - low);
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (let v = Math.ceil(low / step - 1e-6) * step; v <= high + step * 1e-6; v += step) {
    g.strokeStyle = ink(Math.abs(v) < step * 1e-6 ? '--edge-strong' : '--edge');
    g.beginPath();
    g.moveTo(left, Math.round(y(v)) + 0.5);
    g.lineTo(right, Math.round(y(v)) + 0.5);
    g.stroke();
    g.fillStyle = ink('--soft');
    g.fillText(`${number(Number(v.toFixed(3)))} V`, left - 6, y(v));
  }
  g.strokeStyle = ink('--edge');
  g.beginPath();
  for (let i = 0; i <= 5; i++) {
    const at = Math.round(left + ((right - left) * i) / 5) + 0.5;
    g.moveTo(at, top);
    g.lineTo(at, bottom);
  }
  g.stroke();
  g.fillStyle = ink('--soft');
  g.textBaseline = 'alphabetic';
  g.textAlign = 'center';
  g.fillText(text(T.perBox).replace('{}', seconds(span / 5, number)), (left + right) / 2, h - 5);
  if (!trace?.length) return;

  const first = Math.max(0, trace.find(from) - 1);
  const last = Math.min(trace.length - 1, trace.find(from + span));
  g.save();
  g.beginPath();
  g.rect(left, top - 4, right - left, bottom - top + 8);
  g.clip();
  g.lineWidth = 2;
  g.lineJoin = 'round';
  for (const c of shown) {
    g.strokeStyle = c.color;
    g.beginPath();
    // Many moments share one column of the screen: its lowest and its highest point are enough.
    let column = Number.NaN;
    let [least, most, end] = [0, 0, 0];
    const close = () => {
      if (Number.isNaN(column)) return;
      if (most - least > 0.5) {
        g.lineTo(column, least);
        g.lineTo(column, most);
      }
      g.lineTo(column, end);
    };
    for (let i = first; i <= last; i++) {
      const at = Math.round(x(trace.time(i)) * 2) / 2;
      const high = y(c.read(i));
      if (at !== column) {
        close();
        g.lineTo(at, high);
        [column, least, most] = [at, high, high];
      }
      [least, most, end] = [Math.min(least, high), Math.max(most, high), high];
    }
    close();
    g.stroke();
  }
  g.restore();

  if (trigger && trigger.level >= low && trigger.level <= high) {
    const at = Math.round(y(trigger.level)) + 0.5;
    g.strokeStyle = g.fillStyle = trigger.color;
    g.lineWidth = 1;
    g.setLineDash([5, 5]);
    g.beginPath();
    g.moveTo(left, at);
    g.lineTo(right, at);
    if (trigger.at !== undefined) {
      g.moveTo(Math.round(x(trigger.at)) + 0.5, top);
      g.lineTo(Math.round(x(trigger.at)) + 0.5, bottom);
    }
    g.stroke();
    g.setLineDash([]);
    g.beginPath();
    g.moveTo(left, at - 6);
    g.lineTo(left + 8, at);
    g.lineTo(left, at + 6);
    g.fill();
  }

  // Letters at the ends, moved apart where the lines meet.
  let taken = -Infinity;
  g.font = `600 13px ${ink('--sans')}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  for (const { c, at } of shown.map((c) => ({ c, at: y(c.read(last)) })).sort((a, b) => a.at - b.at)) {
    const place = Math.min(Math.max(at, taken + 14, top + 2), bottom);
    taken = place;
    g.fillStyle = c.color;
    g.fillRect(right + 4, place - 6, 3, 12);
    g.fillStyle = ink('--text');
    g.fillText(c.letter, right + 11, place);
  }

  if (over === null || over < left || over > right || !shown.length) return;
  const time = from + ((over - left) / (right - left)) * span;
  if (time < trace.time(0)) return;
  const i = Math.max(0, trace.find(time) - 1);
  g.strokeStyle = ink('--soft');
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(Math.round(over) + 0.5, top);
  g.lineTo(Math.round(over) + 0.5, bottom);
  g.stroke();
  g.font = `500 13px ${ink('--sans')}`;
  const rows = shown.map((c) => ({ c, words: `${tidy(between(trace, c, i, time), number)} V` }));
  const wide = Math.max(...rows.map((r) => g.measureText(r.words).width)) + 38;
  const tall = rows.length * 19 + 10;
  const box = over + 12 + wide > right ? over - 12 - wide : over + 12;
  g.fillStyle = ink('--panel');
  g.strokeStyle = ink('--edge-strong');
  g.beginPath();
  g.roundRect(box, top + 6, wide, tall, 8);
  g.fill();
  g.stroke();
  rows.forEach(({ c, words }, n) => {
    const line = top + 6 + 14 + n * 19;
    g.fillStyle = c.color;
    g.fillRect(box + 9, line - 6, 3, 12);
    g.fillStyle = ink('--soft');
    g.fillText(c.letter, box + 16, line);
    g.fillStyle = ink('--text');
    g.fillText(words, box + 30, line);
  });
}

/** The voltage between two recorded moments. */
function between(trace: Trace, c: Line, i: number, time: number): number {
  const next = Math.min(i + 1, trace.length - 1);
  const [a, b] = [trace.time(i), trace.time(next)];
  const [from, to] = [c.read(i), c.read(next)];
  return b > a ? from + (to - from) * Math.min(1, Math.max(0, (time - a) / (b - a))) : to;
}
