import '../style-scope.css';
import { findIn, lanesToRows, lanesToVcd, LOGIC_PINS, PROTOCOLS, readVcd, toCsv, tooLarge, VCD_MOST, type End, type Found, type Items, type Project, type Protocol, type Scope } from '@coff/project';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { fileName } from '../files.ts';
import { FORMATS, guess, readWith, roleOf, ROLES, rowsOf, type Decoder, type Row } from '../logic-capture.ts';
import { paintLogic, TALL, tallOf, type Stripe } from '../logic-paint.ts';
import type { Run } from '../run.ts';
import { handOver } from '../save.ts';
import { Eye } from '../scope-eye.ts';
import { setLanes, touchLane, useAnalyzing, type SetScope } from '../scope-state.ts';
import { secondsText } from '../scope-units.ts';
import { say, useApp, useText } from '../store.ts';
import { LOGIC } from '../texts-logic.ts';
import { T } from '../texts.ts';
import { Icon } from './Icon.tsx';
import { endName } from './Meter.tsx';
import { useNumber } from './numbers.ts';

/** Seconds that fit on the screen. */
const SPANS = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2].flatMap((e) => [1, 2, 5].map((n) => Number(`${n}e${e}`)));
const nice = (least: number): number => SPANS.find((s) => s >= least * 0.999) ?? SPANS.at(-1)!;
/** Milliseconds between two looks at a circuit at work. */
const EVERY = 120;
/** Share of the screen in front of a message. */
const LEAD_IN = 0.05;
const BAUDS = [1200, 2400, 4800, 9600, 19200, 31250, 38400, 57600, 115200, 250000];

interface View {
  from: number;
  span: number;
}
interface Opened {
  name: string;
  rows: Row[];
  seconds: number;
  left: number;
}

/** The logic analyzer: zeros and ones of many pins under each other, and the bytes in them. */
export function Analyzer({ run, lanes, project, items, scope, set }: { run: Run; lanes: readonly End[]; project: Project; items: Items; scope: Scope; set: SetScope }) {
  const text = useText();
  const number = useNumber();
  const lang = useApp((s) => s.lang);
  const look = useApp((s) => s.look);
  useAnalyzing(true);
  const [opened, setOpened] = useState<Opened | null>(null);
  /** What the screen shows while nothing moves. Nothing: the last moments. */
  const [view, setView] = useState<View | null>(null);
  const [chosen, setChosen] = useState<Decoder[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [what, setWhat] = useState('');
  const [hit, setHit] = useState<Found | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const over = useRef<[number, number] | null>(null);
  const eye = useMemo(() => new Eye(run), [run]);
  const stands = !!opened || run.paused;

  const pins = useMemo(() => lanes.map((end) => ({ end, name: endName(end, project, items, text) })), [lanes, project.items, items, lang]);
  const channels = useMemo(() => lanes.map((end, place) => ({ place, end })), [lanes]);
  const first = run.trace?.length ? run.trace.time(0) : 0;
  const all: View = opened ? { from: 0, span: Math.max(opened.seconds, 1e-9) } : { from: first, span: Math.max(run.time - first, 1e-6) };

  /** Where the screen stands when nobody moved it. */
  const usual = (): View => {
    if (opened) return { from: 0, span: all.span * 1.02 };
    const span = scope.logic?.span ?? nice(eye.usual(channels) ?? run.pace);
    // A message that is over before anybody sees it stands still.
    const m = span <= 0.6 * run.pace ? eye.said(channels, run.time - span * (1 - LEAD_IN)) ?? eye.said(channels, run.time) : undefined;
    return { from: m && m.at >= first ? m.at - LEAD_IN * span : run.time - span, span };
  };

  const capture = (from: number, to: number): Row[] => rowsOf(run, pins, from, to);
  /** While the time stands everything that was recorded is there at once. */
  const standing = useMemo(() => (opened ? opened.rows : run.paused ? capture(first, run.time) : undefined), [opened, run, run.paused, run.paused && run.time, pins]);
  const live = useRef<{ rows: Row[]; due: number; view?: View }>({ rows: [], due: 0 });
  const rows = standing ?? (live.current.rows.length === pins.length ? live.current.rows : pins.map((p): Row => ({ key: p.end.join(' '), name: p.name, lane: [[0, 2]], role: roleOf(p.end[1]) })));
  const roles = rows.map((r) => `${r.key} ${r.role ?? ''} ${r.mode ?? ''}`).join();
  const decoders = useMemo(() => (chosen ?? guess(rows)).map((d, id) => ({ ...d, id })), [chosen, roles]);

  /** Each line, and under it what was read out of it. */
  const plan = (rows: readonly Row[]): { stripe: Stripe; row?: Row; name: string; decoder?: Decoder }[] => {
    const read = decoders.map((d) => ({ d, found: readWith(d, rows) }));
    return rows.flatMap((row) => [
      { stripe: { lane: row.lane }, row, name: row.name },
      ...read.flatMap(({ d, found }) => {
        const way = d.kind === 'spi' ? (d.rows['MOSI'] === row.key ? 0 : d.rows['MISO'] === row.key ? 1 : undefined) : d.rows[ROLES[d.kind][0]] === row.key ? -1 : undefined;
        return way === undefined ? [] : [{ stripe: { found: way < 0 ? found : found.filter((f) => f.way === way || f.kind === 'edge') }, name: text(LOGIC[d.kind]), decoder: d }];
      }),
    ]);
  };
  const still = useMemo(() => standing && plan(standing), [standing, decoders, lang]);
  const shape = still ?? plan(rows.map((r) => ({ ...r, lane: [] })));
  const tall = shape.reduce((sum, s) => sum + tallOf(s.stripe), 0) + TALL.times;

  const hits = useMemo(() => (still && what.trim() ? still.flatMap((s) => ('found' in s.stripe ? findIn(s.stripe.found, what) : [])).sort((a, b) => a.from - b.from) : []), [still, what]);
  const place = hit ? hits.indexOf(hit) : -1;

  const draw = () => {
    const c = canvas.current;
    if (!c || !rows.length) return;
    let now = view ?? undefined;
    let stripes = still?.map((s) => s.stripe);
    if (!stripes) {
      const wanted = scope.logic?.span;
      if (performance.now() > live.current.due || (wanted && wanted !== live.current.view?.span) || live.current.rows.length !== pins.length) {
        const start = performance.now();
        const next = usual();
        // The bytes on the left edge begin before it.
        live.current = { rows: capture(next.from - next.span * 0.3, next.from + next.span), view: next, due: start + Math.max(EVERY, 6 * (performance.now() - start)) };
      }
      now = live.current.view;
      stripes = plan(live.current.rows).map((s) => s.stripe);
    }
    now ??= usual();
    shown.current = now;
    paintLogic(c, { stripes, ...now, hit: hit ?? undefined }, over.current, number, text(T.perBox));
  };
  const shown = useRef<View>({ from: 0, span: 1 });
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => run.source.subscribe(() => latest.current()), [run]);
  useEffect(draw);
  useEffect(() => {
    const size = new ResizeObserver(() => latest.current());
    if (canvas.current) size.observe(canvas.current);
    return () => size.disconnect();
  }, [rows.length > 0, look]);
  // The time goes on: what somebody looked at is over.
  useEffect(() => {
    if (!stands) setView(null);
  }, [stands]);

  const fit = ({ from, span }: View): View => ({ span, from: Math.max(all.from - span * 0.5, Math.min(all.from + all.span - span * 0.5, from)) });
  const halt = () => {
    if (!opened && !run.paused) run.setPaused(true);
  };
  const zoom = (by: 1 | -1, at = 0.5) => {
    const now = shown.current;
    const span = by < 0 ? (SPANS.findLast((s) => s < now.span * 0.999) ?? SPANS[0]!) : (SPANS.find((s) => s > now.span * 1.001) ?? SPANS.at(-1)!);
    if (stands) setView(fit({ span, from: now.from + (now.span - span) * at }));
    if (!opened) set({ logic: { pins: lanes, span } });
  };
  const move = (shares: number) => {
    halt();
    setView(fit({ span: shown.current.span, from: shown.current.from + shown.current.span * shares }));
  };
  /** A wheel over the lines changes the time and does not move the page. */
  const wheel = useRef(zoom);
  wheel.current = zoom;
  useEffect(() => {
    const c = canvas.current;
    const turn = (e: WheelEvent) => {
      if (e.shiftKey || !e.deltaY) return;
      e.preventDefault();
      wheel.current(e.deltaY > 0 ? 1 : -1, e.offsetX / (c!.clientWidth || 1));
    };
    c?.addEventListener('wheel', turn, { passive: false });
    return () => c?.removeEventListener('wheel', turn);
  }, [rows.length > 0]);

  const keys = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey) return;
    const does: Record<string, () => void> = {
      ArrowLeft: () => move(e.shiftKey ? -0.9 : -0.1),
      ArrowRight: () => move(e.shiftKey ? 0.9 : 0.1),
      '+': () => zoom(-1),
      '=': () => zoom(-1),
      '-': () => zoom(1),
      Home: () => (halt(), setView({ ...shown.current, from: all.from })),
      End: () => (halt(), setView({ ...shown.current, from: all.from + all.span - shown.current.span })),
    };
    if (!does[e.key]) return;
    e.preventDefault();
    e.stopPropagation();
    does[e.key]!();
  };
  const grip = useRef<{ x: number; from: number } | null>(null);
  const drag = (e: PointerEvent<HTMLCanvasElement>) => {
    const { offsetX, offsetY } = e.nativeEvent;
    over.current = [offsetX, offsetY];
    const held = grip.current;
    if (!held) return draw();
    if (Math.abs(offsetX - held.x) < 3 && !stands) return;
    halt();
    setView(fit({ span: shown.current.span, from: held.from - ((offsetX - held.x) / e.currentTarget.clientWidth) * shown.current.span }));
  };

  /** Goes to the next place at which the byte stands. The first time it begins at what one sees. */
  const seek = (by: 1 | -1) => {
    halt();
    if (!hits.length) return;
    const now = shown.current;
    const k = place >= 0 ? (place + by + hits.length) % hits.length : by > 0 ? Math.max(0, hits.findIndex((h) => h.from >= now.from)) : Math.max(0, hits.findLastIndex((h) => h.to <= now.from + now.span));
    const next = hits[k]!;
    setHit(next);
    // A byte that is too small to read comes nearer.
    const span = Math.min(now.span, nice((next.to - next.from) * 40));
    setView(fit({ span, from: next.from - span * 0.3 }));
  };

  const open = async (file: File | undefined) => {
    if (!file) return;
    const read = file.size > VCD_MOST * 1.1 ? tooLarge() : readVcd(await file.text());
    if ('problem' in read) return say({ tr: `${LOGIC.broken.tr} ${read.problem.tr}`, en: `${LOGIC.broken.en} ${read.problem.en}` });
    say(null);
    setOpened({ name: file.name, seconds: read.seconds, left: read.left, rows: read.lanes.map((l, i) => ({ key: String(i), name: l.name, lane: l.lane, role: roleOf(l.name) })) });
    setView(null);
    setChosen(null);
    setHit(null);
  };
  const find = () => {
    const talks = new Map<string, End>();
    for (const m of run.messages) for (const pin of Object.values(m.pins)) talks.set(`${m.from} ${pin}`, [m.from, pin]);
    if (!talks.size) return say(LOGIC.findNone);
    const all = [...lanes, ...[...talks].flatMap(([key, end]) => (lanes.some((l) => l.join(' ') === key) ? [] : [end]))];
    setLanes(all);
    say(all.length > LOGIC_PINS ? { tr: LOGIC.findMany.tr.replace('{}', String(LOGIC_PINS)), en: LOGIC.findMany.en.replace('{}', String(LOGIC_PINS)) } : null);
  };
  const save = (as: 'vcd' | 'csv') => {
    const from = opened ? 0 : first;
    const to = opened ? opened.seconds : run.time;
    const rows = standing ?? capture(from, to);
    const name = `${opened ? opened.name.replace(/\.vcd$/i, '') : fileName(project.name || text(T.untitled))} - ${text(LOGIC.logic)}.${as}`;
    handOver(new Blob([as === 'vcd' ? lanesToVcd(rows, from, to) : toCsv(lanesToRows(rows, from, to), lang)], { type: as === 'vcd' ? 'text/plain' : 'text/csv' }), name);
  };

  const change = (id: number, next: Decoder | null) => setChosen(decoders.flatMap(({ id: i, ...d }) => (i === id ? (next ? [next] : []) : [d])));
  /** A decoder with the lines that suit it, or the first ones that there are. */
  const fresh = (kind: Protocol): Decoder => guess(rows).find((d) => d.kind === kind) ?? { kind, rows: Object.fromEntries(ROLES[kind].flatMap((r, i) => (r.endsWith('?') ? [] : [[r, rows[i % rows.length]!.key]]))) };

  return (
    <div className="analyzer">
      <div className="analyzer-bar">
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            seek(1);
          }}
        >
          <input
            type="search"
            value={what}
            placeholder={text(LOGIC.search)}
            aria-label={text(LOGIC.search)}
            title={text(LOGIC.searchHint)}
            onChange={(e) => {
              setWhat(e.target.value);
              setHit(null);
              // Only what stands can be searched.
              if (e.target.value.trim()) halt();
            }}
          />
          <button type="button" className="button plain" aria-label={text(LOGIC.before)} title={text(LOGIC.before)} disabled={!hits.length} onClick={() => seek(-1)}>
            <Icon name="up" size={15} />
          </button>
          <button type="submit" className="button plain" aria-label={text(LOGIC.next)} title={text(LOGIC.next)} disabled={!hits.length}>
            <Icon name="down" size={15} />
          </button>
          <span role="status">{!what.trim() || !still ? '' : hits.length ? text(LOGIC.hits).replace('{0}', place < 0 ? '–' : String(place + 1)).replace('{1}', String(hits.length)) : text(LOGIC.noHits)}</span>
        </form>
        <div className="stepper" role="group" aria-label={text(T.span)}>
          <button type="button" className="button plain" aria-label={text(LOGIC.less)} title={text(LOGIC.less)} onClick={() => zoom(-1)}>
            <Icon name="plus" size={15} />
          </button>
          <span>{secondsText(view?.span ?? (opened ? usual().span : scope.logic?.span) ?? nice(eye.usual(channels) ?? run.pace), number)}</span>
          <button type="button" className="button plain" aria-label={text(LOGIC.more)} title={text(LOGIC.more)} onClick={() => zoom(1)}>
            <Icon name="minus" size={15} />
          </button>
        </div>
        {stands && (
          <button type="button" className="chip" onClick={() => setView({ from: all.from, span: all.span * 1.02 })}>
            {text(LOGIC.whole)}
          </button>
        )}
        {stands && !opened && (
          <button type="button" className="chip" title={text(LOGIC.liveHint)} onClick={() => run.setPaused(false)}>
            {text(LOGIC.live)}
          </button>
        )}
        {!opened && (
          <button type="button" className="chip" onClick={find}>
            {text(LOGIC.find)}
          </button>
        )}
        {rows.length > 0 && (
          <button type="button" className="chip" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
            {text(LOGIC.decoders)} <Icon name={choosing ? 'up' : 'down'} size={13} />
          </button>
        )}
        <span className="files">
          {opened && (
            <button type="button" className="chip" title={text(LOGIC.back)} onClick={() => (setOpened(null), setView(null), setChosen(null), setHit(null))}>
              {opened.name} <Icon name="close" size={13} />
            </button>
          )}
          <button type="button" className="chip" title={text(LOGIC.openHint)} aria-label={text(LOGIC.open)} onClick={() => input.current?.click()}>
            <Icon name="open" size={14} /> <b>{text(LOGIC.open)}</b>
          </button>
          <input ref={input} type="file" accept=".vcd" hidden onChange={(e) => (void open(e.target.files?.[0]), (e.target.value = ''))} />
          {rows.length > 0 &&
            (['csv', 'vcd'] as const).map((as) => (
              <button key={as} type="button" className="chip" aria-label={text(as === 'csv' ? LOGIC.saveCsv : LOGIC.saveVcd)} title={text(as === 'csv' ? LOGIC.saveCsv : LOGIC.saveVcd)} onClick={() => save(as)}>
                <Icon name="save" size={14} /> {as.toUpperCase()}
              </button>
            ))}
        </span>
      </div>
      {choosing && rows.length > 0 && (
        <ul className="decoders">
          {decoders.map(({ id, ...d }) => (
            <li key={id}>
              <strong>{text(LOGIC[d.kind])}</strong>
              {ROLES[d.kind].map((r) => {
                const role = r.replace('?', '');
                return (
                  <label key={role}>
                    {role}
                    <select
                      value={d.rows[role] ?? ''}
                      onChange={(e) => {
                        const { [role]: _, ...others } = d.rows;
                        change(id, { ...d, rows: e.target.value ? { ...others, [role]: e.target.value } : others });
                      }}
                    >
                      {r.endsWith('?') && <option value="">{text(LOGIC.none)}</option>}
                      {rows.map((row) => (
                        <option key={row.key} value={row.key}>
                          {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              })}
              {d.kind === 'spi' && (
                <>
                  <label>
                    {text(LOGIC.mode)}
                    <select value={d.mode ?? 0} onChange={(e) => change(id, { ...d, mode: +e.target.value })}>
                      {[0, 1, 2, 3].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {text(LOGIC.order)}
                    <select value={d.low ? 1 : 0} onChange={(e) => change(id, { ...d, low: e.target.value === '1' })}>
                      <option value={0}>{text(LOGIC.largeFirst)}</option>
                      <option value={1}>{text(LOGIC.smallFirst)}</option>
                    </select>
                  </label>
                </>
              )}
              {d.kind === 'uart' && (
                <>
                  <label>
                    {text(LOGIC.baud)}
                    <select
                      value={d.baud ?? ''}
                      onChange={(e) => {
                        const { baud: _, ...others } = d;
                        change(id, { ...others, ...(e.target.value && { baud: +e.target.value }) });
                      }}
                    >
                      <option value="">{text(LOGIC.baudAuto)}</option>
                      {BAUDS.map((b) => (
                        <option key={b}>{b}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {text(LOGIC.format)}
                    <select value={d.format ?? '8N1'} onChange={(e) => change(id, { ...d, format: e.target.value })}>
                      {FORMATS.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              <button type="button" className="button plain" aria-label={`${text(LOGIC.decoderOff)}: ${text(LOGIC[d.kind])}`} title={text(LOGIC.decoderOff)} onClick={() => change(id, null)}>
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
          <li>
            <label>
              {text(LOGIC.decoder)}
              <select value="" onChange={(e) => setChosen([...decoders.map(({ id: _, ...d }) => d), fresh(e.target.value as Protocol)])}>
                <option value="">…</option>
                {PROTOCOLS.map((p) => (
                  <option key={p} value={p}>
                    {text(LOGIC[p])}
                  </option>
                ))}
              </select>
            </label>
          </li>
        </ul>
      )}
      {rows.length ? (
        <div className="analyzer-screen" ref={stage} role="group" tabIndex={0} aria-label={text(LOGIC.chart)} onKeyDown={keys}>
          <ul style={{ height: tall }}>
            {shape.map(({ row, name, stripe }, i) => (
              <li key={i} className={row ? '' : 'found'} style={{ height: tallOf(stripe) }}>
                <span title={name}>
                  {name} {row?.role && !name.includes(row.role) && <em>{row.role}</em>}
                </span>
                {row && !opened && (
                  <button type="button" className="button plain" aria-label={`${text(LOGIC.takeOff)}: ${name}`} title={text(LOGIC.takeOff)} onClick={() => touchLane(lanes, lanes.find((l) => l.join(' ') === row.key)!)}>
                    <Icon name="close" size={13} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <canvas
            ref={canvas}
            style={{ height: tall }}
            onPointerDown={(e) => {
              if (e.button) return;
              grip.current = { x: e.nativeEvent.offsetX, from: shown.current.from };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={drag}
            onPointerUp={() => (grip.current = null)}
            onPointerCancel={() => (grip.current = null)}
            onPointerLeave={() => ((over.current = null), draw())}
          />
        </div>
      ) : (
        <p className="quiet">{text(LOGIC.empty)}</p>
      )}
      {!!opened?.left && <p className="quiet">{text(LOGIC.left).replace('{}', String(opened.left))}</p>}
    </div>
  );
}
