import type { Controller, Language } from '@coff/sketch';
import { useEffect, useRef, useState } from 'react';
import { CURVES, readPlot, type Plot } from '../plot.ts';
import { sheetOf, spanOf, stepOf, type Span } from '../scale.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { LEADS } from './Meter.tsx';
import { useNumber } from './numbers.ts';

/** The colours of the meter and three more, in an order in which neighbours can be told apart by everybody. */
const COLORS = [...LEADS.slice(0, 3), { dark: '#d28e05', light: '#f2a600' }, { dark: '#e24d8b', light: '#ee7fac' }, { dark: '#0aac23', light: '#008a17' }].slice(0, CURVES);
/** Pixels from one printed line to the next. */
const STEP = 4;

/** Draws the numbers that a program prints as curves, as the plotter of the Arduino IDE does. */
export function Plotter({ controller, language = 'arduino' }: { controller: Controller; language?: Language }) {
  const text = useText();
  const number = useNumber();
  const look = useApp((s) => s.look);
  const lang = useApp((s) => s.lang);
  const digits = useRef(number);
  digits.current = number;
  const canvas = useRef<HTMLCanvasElement>(null);
  const over = useRef<number | null>(null);
  const scale = useRef<Span>(undefined);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [heads, setHeads] = useState<{ name: string; value: number | undefined }[]>([]);

  useEffect(() => {
    let [frame, seen, size, pointed]: [number, number, string, number | null] = [0, -1, '', null];
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const c = canvas.current;
      if (!c) return;
      const now = `${c.clientWidth} ${c.clientHeight}`;
      if (controller.received === seen && now === size && pointed === over.current) return;
      [seen, size, pointed] = [controller.received, now, over.current];
      const plot = readPlot(controller.text, Math.max(50, Math.min(400, Math.floor((c.clientWidth - 70) / STEP))));
      const last = plot.names.map((name, i) => ({ name, value: plot.rows.findLast((r) => r[i] !== undefined)?.[i] }));
      setHeads((old) => (JSON.stringify(old) === JSON.stringify(last) ? old : last));
      scale.current = paint(c, plot, hidden, look, scale.current, over.current, digits.current);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [controller, hidden, look, lang]);

  const point = (x: number | null) => void (over.current = x);
  const alone = heads.length === 1 && heads[0]!.name === '1';
  return (
    <div className="plotter">
      <div className="curves">
        {heads.map(({ name, value }, i) => (
          <button
            key={name}
            type="button"
            aria-pressed={!hidden.has(name)}
            title={text(hidden.has(name) ? T.curveShow : T.curveHide)}
            onClick={() => {
              const next = new Set(hidden);
              if (!next.delete(name)) next.add(name);
              scale.current = undefined;
              setHidden(next);
            }}
          >
            <i style={{ background: COLORS[i]![look] }} />
            {!alone && <span>{name}</span>}
            <b>{value === undefined ? '' : number(value)}</b>
          </button>
        ))}
      </div>
      <canvas ref={canvas} role="img" aria-label={text(T.plotter)} onPointerMove={(e) => point(e.nativeEvent.offsetX)} onPointerLeave={() => point(null)} />
      {!heads.length && <p>{text(language === 'python' ? T.plotterEmptyPython : T.plotterEmpty)}</p>}
    </div>
  );
}

function paint(canvas: HTMLCanvasElement, { names, rows }: Plot, hidden: ReadonlySet<string>, look: 'dark' | 'light', scale: Span | undefined, over: number | null, number: (n: number) => string): Span | undefined {
  const sheet = sheetOf(canvas);
  const shown = names.flatMap((name, i) => (hidden.has(name) ? [] : [{ name, i, color: COLORS[i]![look] }]));
  const values = shown.flatMap(({ i }) => rows.flatMap((r) => r[i] ?? []));
  if (!sheet || !values.length) return scale;
  const { g, w, h, ink } = sheet;
  const [least, most] = values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
  const span = spanOf(least, most, Math.max(Math.abs(most) * 1e-3, 1e-3), scale);
  const { low, high } = span;
  const step = stepOf(high - low);

  g.font = `400 12px ${ink('--sans')}`;
  const marks: number[] = [];
  for (let v = Math.ceil(low / step - 1e-6) * step; v <= high + step * 1e-6; v += step) marks.push(Number(v.toPrecision(12)));
  const words = marks.map((v) => number(v));
  const left = Math.max(...words.map((t) => g.measureText(t).width)) + 14;
  const [right, top, bottom] = [w - 12, 8, h - 10];
  const x = (n: number) => left + n * Math.max(STEP, Math.min(24, (right - left) / Math.max(rows.length - 1, 1)));
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top);
  g.lineWidth = 1;
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  marks.forEach((v, i) => {
    g.strokeStyle = ink(v === 0 ? '--edge-strong' : '--edge');
    g.beginPath();
    g.moveTo(left, Math.round(y(v)) + 0.5);
    g.lineTo(right, Math.round(y(v)) + 0.5);
    g.stroke();
    g.fillStyle = ink('--soft');
    g.fillText(words[i]!, left - 6, y(v));
  });

  g.lineWidth = 2;
  g.lineJoin = 'round';
  for (const { i, color } of shown) {
    g.strokeStyle = g.fillStyle = color;
    g.beginPath();
    let count = 0;
    rows.forEach((r, n) => {
      if (r[i] === undefined) return;
      g.lineTo(x(n), y(r[i]!));
      count++;
    });
    if (count > 1) g.stroke();
    else {
      const n = rows.findIndex((r) => r[i] !== undefined);
      g.arc(x(n), y(rows[n]?.[i] ?? low), 4, 0, 7);
      g.fill();
    }
  }

  if (over === null || over < left || over > right) return span;
  const n = Math.min(rows.length - 1, Math.max(0, Math.round((over - left) / (x(1) - x(0)))));
  const read = shown.flatMap((c) => (rows[n]![c.i] === undefined ? [] : [{ ...c, value: number(rows[n]![c.i]!) }]));
  if (!read.length) return span;
  g.strokeStyle = ink('--soft');
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(Math.round(x(n)) + 0.5, top);
  g.lineTo(Math.round(x(n)) + 0.5, bottom);
  g.stroke();
  g.font = `500 13px ${ink('--sans')}`;
  const wide = Math.max(...read.map((r) => g.measureText(r.value).width)) + 26;
  const box = x(n) + 10 + wide > right ? x(n) - 10 - wide : x(n) + 10;
  g.fillStyle = ink('--panel');
  g.strokeStyle = ink('--edge-strong');
  g.beginPath();
  g.roundRect(box, top + 2, wide, read.length * 18 + 8, 8);
  g.fill();
  g.stroke();
  g.textAlign = 'left';
  read.forEach(({ value, color }, k) => {
    const line = top + 2 + 13 + k * 18;
    g.fillStyle = color;
    g.fillRect(box + 8, line - 6, 3, 12);
    g.fillStyle = ink('--text');
    g.fillText(value, box + 16, line);
  });
  return span;
}
