import '../style-frequency.css';
import { bandOf, decibels, nameOf, toCsv, type Curve, type End, type Items, type NoSweep, type PassBand, type Project, type Sweep } from '@coff/project';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fileName } from '../files.ts';
import type { Run } from '../run.ts';
import { handOver } from '../save.ts';
import { sheetOf } from '../scale.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { F } from '../texts-frequency.ts';
import { Icon } from './Icon.tsx';
import { endName, hertzText, type Channel } from './Meter.tsx';
import { useNumber, usePercent } from './Pins.tsx';

/** How much arrives, how far it shifts, and what the circuit hisses by itself. */
export type View = 'times' | 'degrees' | 'noise';
const VIEWS = ['times', 'degrees', 'noise'] as const satisfies readonly View[];

/** At most this share of the time of the computer goes into working it out again and again. */
const SHARE = 0.06;
/** Decibels from the top to the bottom of the chart at most. What is weaker is as good as gone. */
const DEEP = 100;

type Digits = (n: number) => string;
/** With a real minus, which stands clear of the digits. */
const signed = (n: number, number: Digits) => number(n + 0).replace('-', '−');
interface Shown extends Channel {
  curve: Curve;
  band: PassBand | undefined;
}

export function ViewSwitch({ view, setView }: { view: View; setView: (view: View) => void }) {
  const text = useText();
  return (
    <div className="switch" role="group" aria-label={text(F.frequency)}>
      {VIEWS.map((v) => (
        <button key={v} type="button" aria-pressed={view === v} title={text(F[`${v}Hint`])} onClick={() => setView(v)}>
          {text(F[v])}
        </button>
      ))}
    </div>
  );
}

interface Props {
  view: View;
  run: Run;
  /** The first one is where the signal goes in. */
  channels: Channel[];
  black: End | null;
  project: Project;
  items: Items;
  onOff: (end: End) => void;
  children: ReactNode;
}

/** What the circuit does to signals of every frequency, as a curve. */
export function Frequencies({ view, run, channels, black, project, items, onOff, children }: Props) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const number = useNumber();
  const percent = usePercent();
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = useRef<number | null>(null);
  const [input, ...outputs] = channels;
  const answer = useSweep(run, input, outputs, black);
  const sweep = typeof answer === 'object' ? answer : undefined;
  const shown = outputs.flatMap((c, i): Shown[] => {
    const curve = sweep?.curves[i];
    return curve ? [{ ...c, curve, band: bandOf(sweep.hertz, curve.times) }] : [];
  });

  const draw = () => {
    if (canvas.current) paint(canvas.current, view, sweep?.hertz ?? [], shown, over.current, number);
  };
  useEffect(draw);
  const drawNow = useRef(draw);
  drawNow.current = draw;
  useEffect(() => {
    const size = new ResizeObserver(() => drawNow.current());
    if (canvas.current) size.observe(canvas.current);
    return () => size.disconnect();
  }, []);

  const uidName = (uid: string) => {
    const placed = project.items.find((i) => i.uid === uid);
    const item = placed && items.get(placed.item);
    return item ? text(nameOf(placed, item)) : uid;
  };
  const notes = [...(sweep?.stuck ?? []).map((uid) => ({ uid, words: F.stuck })), ...(sweep?.gaps ?? []).filter((g) => (g.what === 'noise') === (view === 'noise')).map((g) => ({ uid: g.uid, words: g.what === 'noise' ? F.noiseless : F.speedless }))];
  const seen = new Set<string>();
  const empty = !input ? F.none : !outputs.length ? F.one : typeof answer === 'string' ? F[answer] : undefined;

  const words = ({ curve, band }: Shown): [string, string] => {
    if (view === 'noise') {
      const [loudest] = curve.makers;
      return [amount(curve.hum, 'V', number), [...(loudest ? [`${text(F.maker).replace('{}', uidName(loudest.uid))}, ${percent(loudest.share)}`] : []), `${hertzText(sweep!.hertz[0]!, number)} – ${hertzText(sweep!.hertz.at(-1)!, number)}`].join(' · ')];
    }
    if (!band) return [text(F.nothing), ''];
    const corner = band.to ?? band.from;
    const range = band.from && band.to ? `${hertzText(band.from, number)} – ${hertzText(band.to, number)}` : corner ? text(band.to ? F.upTo : F.above).replace('{}', hertzText(corner, number)) : text(F.all);
    if (view === 'times') return [range, text(F.most).replace('{}', `${timesText(band.top, number)} (${dbText(band.top, number)})`)];
    const at = corner ?? sweep!.hertz.at(-1)!;
    return [`${signed(Math.round(curve.degrees[nearest(sweep!.hertz, at)]!), number)}°`, hertzText(at, number)];
  };

  const save = () => {
    const heads = shown.flatMap((c) => [`×`, 'dB', '°', 'V/√Hz'].map((unit) => `${c.letter} ${endName(c.end, project, items, text)} (${unit})`));
    const rows = sweep!.hertz.map((f, i) => [Number(f.toPrecision(6)), ...shown.flatMap(({ curve }) => [curve.times[i]!, decibels(curve.times[i]!), curve.degrees[i]!, curve.noise[i]!].map((n) => (Number.isFinite(n) ? Number(n.toPrecision(6)) : '')))]);
    handOver(new Blob([toCsv([['Hz', ...heads], ...rows], lang)], { type: 'text/csv' }), `${fileName(project.name || text(T.untitled))} - ${text(F.frequency)}.csv`);
  };
  const point = (x: number | null) => {
    over.current = x;
    draw();
  };

  return (
    <>
      <div className="scope">
        <canvas ref={canvas} role="img" aria-label={`${text(F.chart)}: ${text(F[view])}`} onPointerMove={(e) => point(e.nativeEvent.offsetX)} onPointerLeave={() => point(null)} />
        {empty && <p>{text(empty)}</p>}
      </div>
      <ul className="leads">
        {channels.map((c) => {
          const own = shown.find((s) => s.place === c.place);
          const [bold, small] = c === input ? [text(F.input), ''] : own ? words(own) : ['', ''];
          return (
            <li key={c.place} className={c === input || !bold ? 'wave words' : 'wave'}>
              <i style={{ background: c.color }}>{c.letter}</i>
              <span>
                <b>{bold || endName(c.end, project, items, text)}</b>
                <em>{small || (bold && endName(c.end, project, items, text))}</em>
              </span>
              <button type="button" className="button plain" aria-label={`${text(T.leadOff)}: ${endName(c.end, project, items, text)}`} title={text(T.leadOff)} onClick={() => onOff(c.end)}>
                <Icon name="close" size={14} />
              </button>
            </li>
          );
        })}
        {children}
        {notes
          .map(({ uid, words }) => text(words).replace('{}', uidName(uid)))
          .filter((words) => !seen.has(words) && seen.add(words))
          .map((words) => (
            <li key={words} className="note">
              {words}
            </li>
          ))}
        {shown.length > 0 && (
          <li className="save">
            <button type="button" className="chip" onClick={save}>
              <Icon name="save" size={14} /> {text(F.save)}
            </button>
          </li>
        )}
      </ul>
    </>
  );
}

/** Works it out again whenever the circuit or a lead changed, but never so often that the drawing would falter. */
function useSweep(run: Run, input: Channel | undefined, outputs: readonly Channel[], black: End | null): Sweep | NoSweep | undefined {
  const [answer, setAnswer] = useState<Sweep | NoSweep>();
  const known = useRef('');
  const due = useRef(0);
  const wanted = input && outputs.length ? JSON.stringify([run.mark, input.end, outputs.map((o) => o.end), black]) : '';
  useEffect(() => {
    if (wanted === known.current) return;
    if (!wanted) {
      known.current = '';
      return setAnswer(undefined);
    }
    const timer = setTimeout(() => {
      const start = performance.now();
      setAnswer(run.sweep(input!.end, outputs.map((o) => o.end), black));
      known.current = wanted;
      due.current = performance.now() + (performance.now() - start) / SHARE;
    }, Math.max(0, due.current - performance.now()));
    return () => clearTimeout(timer);
  });
  return wanted ? answer : undefined;
}

const nearest = (hertz: readonly number[], f: number): number => {
  const place = (Math.log(f / hertz[0]!) / Math.log(hertz.at(-1)! / hertz[0]!)) * (hertz.length - 1);
  return Math.min(hertz.length - 1, Math.max(0, Math.round(place)));
};

const round = (n: number, digits = 3) => Number(n.toPrecision(digits));
const timesText = (times: number, number: Digits) => `×${times >= 0.001 ? number(round(times, times < 0.1 ? 2 : 3)) : '0'}`;
const dbText = (times: number, number: Digits) => `${signed(times > 0 ? Math.round(decibels(times) * 10) / 10 : -Infinity, number)} dB`;

/** A number with the word for thousands that fits: 12.4 µV. */
function amount(n: number, unit: string, number: Digits): string {
  const [size, letter] = ([[1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']] as const).find(([s]) => n >= s * 0.9995) ?? [1e-12, 'p'];
  return `${number(round(n / size))} ${letter}${unit}`;
}

/** The scale of a view: from where to where, the lines across it with their words, and the place of a value. */
function scaleOf(view: View, shown: Shown[], number: Digits): { low: number; high: number; lines: { at: number; words: string; strong?: boolean }[]; place: (c: Curve, i: number) => number } {
  if (view === 'noise') {
    const all = shown.flatMap((c) => [...c.curve.noise]).filter((n) => n > 0);
    const [low, high] = all.length ? [Math.floor(Math.log10(Math.min(...all)) + 1e-9), Math.ceil(Math.log10(Math.max(...all)) - 1e-9)] : [-9, -7];
    // What a capacitor swallows completely is not worth a long chart.
    const from = Math.max(low, high - 5);
    const to = Math.max(high, from + 2);
    return { low: from, high: to, lines: Array.from({ length: to - from + 1 }, (_, i) => ({ at: from + i, words: amount(10 ** (from + i), 'V/√Hz', number) })), place: (c, i) => Math.log10(Math.max(c.noise[i]!, 1e-300)) };
  }
  const values = shown.flatMap((c) => (view === 'times' ? [...c.curve.times].map((t) => decibels(Math.max(t, 1e-12))) : [...c.curve.degrees]));
  let [low, high] = [Math.min(0, ...values), Math.max(0, ...values)];
  if (view === 'times') low = Math.max(low, high - DEEP);
  const step = view === 'times' ? (high - low > 50 ? 20 : 10) : [15, 30, 45, 90, 180, 360].find((s) => (high - low) / s <= 5)!;
  low = Math.floor(low / step + 1e-6) * step;
  high = Math.ceil(high / step - 1e-6) * step;
  if (high - low < 3 * step) low = high - 3 * step;
  const lines = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => {
    const at = low + i * step;
    return { at, words: `${signed(at, number)}${view === 'times' ? ' dB' : '°'}`, strong: at === 0 };
  });
  return { low, high, lines, place: view === 'times' ? (c, i) => decibels(Math.max(c.times[i]!, 1e-12)) : (c, i) => c.degrees[i]! };
}

function paint(canvas: HTMLCanvasElement, view: View, hertz: readonly number[], shown: Shown[], over: number | null, number: Digits): void {
  const sheet = sheetOf(canvas);
  if (!sheet || !hertz.length || !shown.length) return;
  const { g, w, h, ink } = sheet;
  const { low, high, lines, place } = scaleOf(view, shown, number);
  g.font = `400 12px ${ink('--sans')}`;
  const [left, right, top, bottom] = [Math.max(...lines.map((l) => g.measureText(l.words).width)) + 14, w - 26, 12, h - 22];
  const [first, last] = [Math.log10(hertz[0]!), Math.log10(hertz.at(-1)!)];
  const x = (f: number) => left + ((Math.log10(f) - first) / (last - first)) * (right - left);
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top);

  g.lineWidth = 1;
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  const across = Math.max(1, Math.ceil((lines.length * 15) / (bottom - top)));
  lines.forEach(({ at, words, strong }, i) => {
    if (i % across && !strong) return;
    g.strokeStyle = ink(strong ? '--edge-strong' : '--edge');
    g.beginPath();
    g.moveTo(left, Math.round(y(at)) + 0.5);
    g.lineTo(right, Math.round(y(at)) + 0.5);
    g.stroke();
    g.fillStyle = ink('--soft');
    g.fillText(words, left - 6, y(at));
  });
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const wide = (right - left) / (last - first);
  for (let ten = Math.ceil(first - 1e-6); ten <= last + 1e-6; ten++) {
    const at = Math.round(x(10 ** ten)) + 0.5;
    g.strokeStyle = ink('--edge');
    g.beginPath();
    g.moveTo(at, top);
    g.lineTo(at, bottom);
    g.stroke();
    if (wide < 46 && (ten - Math.ceil(first)) % 2) continue;
    g.fillStyle = ink('--soft');
    g.fillText(hertzText(10 ** ten, number), Math.min(at, w - 22), h - 5);
  }

  g.save();
  g.beginPath();
  g.rect(left, top - 4, right - left, bottom - top + 8);
  g.clip();
  g.lineWidth = 2;
  g.lineJoin = 'round';
  for (const c of shown) {
    g.strokeStyle = c.color;
    g.beginPath();
    hertz.forEach((f, i) => g.lineTo(x(f), y(place(c.curve, i))));
    g.stroke();
  }
  // The places where half of the power is left.
  if (view !== 'noise')
    for (const { band, curve, color } of shown)
      for (const f of [band?.from, band?.to]) {
        if (f === undefined) continue;
        g.fillStyle = color;
        g.strokeStyle = ink('--deep');
        g.beginPath();
        g.arc(x(f), y(view === 'times' ? decibels(band!.top * Math.SQRT1_2) : place(curve, nearest(hertz, f))), 5, 0, 2 * Math.PI);
        g.fill();
        g.stroke();
      }
  g.restore();

  let taken = -Infinity;
  g.font = `600 13px ${ink('--sans')}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  for (const { c, at } of shown.map((c) => ({ c, at: Math.min(bottom, Math.max(top, y(place(c.curve, hertz.length - 1)))) })).sort((a, b) => a.at - b.at)) {
    const line = Math.min(Math.max(at, taken + 14, top + 2), bottom);
    taken = line;
    g.fillStyle = c.color;
    g.fillRect(right + 4, line - 6, 3, 12);
    g.fillStyle = ink('--text');
    g.fillText(c.letter, right + 11, line);
  }

  if (over === null || over < left || over > right) return;
  const i = nearest(hertz, 10 ** (first + ((over - left) / (right - left)) * (last - first)));
  const at = Math.round(x(hertz[i]!)) + 0.5;
  g.strokeStyle = ink('--soft');
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(at, top);
  g.lineTo(at, bottom);
  g.stroke();
  g.font = `500 13px ${ink('--sans')}`;
  const rows = shown.map((c) => {
    const { times, degrees, noise } = c.curve;
    return { c, words: view === 'times' ? `${timesText(times[i]!, number)} (${dbText(times[i]!, number)})` : view === 'degrees' ? `${signed(round(degrees[i]!), number)}°` : amount(noise[i]!, 'V/√Hz', number) };
  });
  const head = hertzText(hertz[i]!, number);
  const boxWide = Math.max(g.measureText(head).width + 18, ...rows.map((r) => g.measureText(r.words).width + 38));
  const tall = (rows.length + 1) * 19 + 8;
  const box = Math.max(left + 4, at + 12 + boxWide > right ? at - 12 - boxWide : at + 12);
  g.fillStyle = ink('--panel');
  g.strokeStyle = ink('--edge-strong');
  g.beginPath();
  g.roundRect(box, top + 6, boxWide, tall, 8);
  g.fill();
  g.stroke();
  g.fillStyle = ink('--soft');
  g.fillText(head, box + 9, top + 20);
  rows.forEach(({ c, words }, n) => {
    const line = top + 20 + (n + 1) * 19;
    g.fillStyle = c.color;
    g.fillRect(box + 9, line - 6, 3, 12);
    g.fillStyle = ink('--soft');
    g.fillText(c.letter, box + 16, line);
    g.fillStyle = ink('--text');
    g.fillText(words, box + 30, line);
  });
}
