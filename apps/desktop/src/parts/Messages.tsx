import '../style-messages.css';
import { climateOf, type Items, type Project } from '@coff/project';
import type { Message } from '@coff/sketch';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { namesOf } from '../names.ts';
import type { Run } from '../run.ts';
import { hex, loudness, signalOf, wordsOf, type Signal } from '../signal.ts';
import { useText } from '../store.ts';
import { M } from '../texts-messages.ts';
import { Icon } from './Icon.tsx';
import { useNumber } from './numbers.ts';

/** Rows on the screen at most, and bytes in a row. */
const ROWS = 150;
const SHORT = 12;

const LEGEND = { i2c: M.legendI2c, spi: M.legendSpi, uart: M.legendUart, onewire: M.legendOnewire, dht: M.legendDht, lights: M.legendLights, i2s: M.legendI2s } as const;
const legendOf = ({ bus, mode = 0 }: Message) => (bus === 'spi' && (mode === 1 || mode === 2) ? M.legendSpiDown : LEGEND[bus]);

/** Sound goes on without an end, in many messages. Beside others only the beginning of each sound is worth a row. */
function begins(all: readonly Message[]): Message[] {
  const over = new Map<string, number>();
  return all.filter((m) => {
    if (m.bus !== 'i2s') return true;
    const key = `${m.from} ${Object.values(m.pins).join()} ${m.asks}`;
    const goesOn = Math.abs(m.at - (over.get(key) ?? -1)) < 1e-4;
    over.set(key, m.at + (m.count * 8) / (m.hertz ?? 1));
    return !goesOn;
  });
}

/** Everything the boards and parts tell each other, and one message bit by bit. */
export function Messages({ run, project, items }: { run: Run; project: Project; items: Items }) {
  const text = useText();
  const number = useNumber();
  const [bus, setBus] = useState<Message['bus'] | null>(null);
  /** The list stands still while somebody looks at one message. */
  const [held, setHeld] = useState<{ list: Message[]; n: number } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  // What goes on being written must not change under a click.
  const all = held?.list ?? [...run.messages];
  const kinds = [...new Set(all.map((m) => m.bus))].sort();
  const shown = (bus ? all.filter((m) => m.bus === bus) : kinds.length > 1 ? begins(all) : all).slice(-ROWS);
  const last = shown.at(-1)?.n;
  useLayoutEffect(() => {
    if (!held && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [held, last]);
  const picked = held && all.find((m) => m.n === held.n);
  const names = useMemo(() => namesOf(project, items, text), [project, items, text]);
  const name = (uid: string) => names.get(uid) ?? '';
  /** With one program on the desk the lines belong to its board, so a row only names the other side. */
  const who = (m: Message, whole = run.programs.size > 1 || !run.controller(m.from)) => {
    // The first line of an Uno and its kind also goes to the USB cable.
    const wired = run.controller(m.from)?.board;
    const cable = m.bus === 'uart' && wired?.chip.uarts[0] && wired.numbers.get(m.pins['TX'] ?? '') === wired.chip.uarts[0].tx;
    const other = [...m.to.map(name), ...(cable ? [text(M.computer)] : [])].join(', ') || (m.address === undefined ? text(M.noEar) : `0x${hex(m.address)}`);
    return `${whole ? `${name(m.from)} ` : ''}${m.asks ? '←' : '→'} ${other}`;
  };
  const label = (b: Message['bus']) => (b === 'i2c' || b === 'spi' ? b.toUpperCase() : text(M[b]));
  const amount = (n: number) => (n === 1 ? text(M.oneByte) : text(M.bytes).replace('{}', number(n)));

  /** What was said, as short as possible. */
  const gist = (m: Message) => {
    if (m.bus === 'i2c' && m.answer !== 0) return <em className="bad">{text(m.answer === 2 ? M.nobody : M.refused)}</em>;
    // Over one wire the board writes first, and then it may read.
    const bytes = m.bus === 'onewire' || m.bus === 'dht' ? [...m.sent, ...m.back] : m.asks ? m.back : m.sent;
    if (!m.count) return <em>{text(m.bus === 'onewire' ? (m.slots?.some(([what]) => what === 'alone') ? M.nobody : M.search) : m.bus === 'dht' ? M.nobody : M.probe)}</em>;
    if (!bytes.length) return <em>{amount(m.count)}</em>;
    const air = m.bus === 'dht' ? climateOf(bytes) : undefined;
    if (air) return <>{`${number(air.celsius)} °C, ${text(M.percent).replace('{}', number(air.wet))}`}</>;
    if (m.bus === 'i2s') {
      const loud = Math.ceil(loudness(m) * 100);
      return <>{[number((m.hertz ?? 0) / 2 / (m.wide ?? 16) / 1e3), String(m.wide), number(loud)].reduce((words, n, i) => words.replace(`{${i}}`, n), text(loud ? M.sound : M.silence))}</>;
    }
    const words = m.bus === 'uart' ? wordsOf(bytes) : undefined;
    if (words) return <q>{words.trim()}</q>;
    return (
      <code>
        {bytes.slice(0, SHORT).map(hex).join(' ')}
        {m.count > SHORT && ' …'}
      </code>
    );
  };

  return (
    <div className="messages">
      <div className="messages-bar">
        {kinds.length > 1 &&
          [null, ...kinds].map((b) => (
            <button key={b ?? ''} type="button" className="chip" aria-pressed={bus === b} onClick={() => setBus(b)}>
              {b ? label(b) : text(M.all)}
            </button>
          ))}
        {held && (
          <button type="button" className="chip live" onClick={() => setHeld(null)}>
            <Icon name="play" size={13} />
            {text(M.live)}
          </button>
        )}
        {all.length > 0 && !held && (
          <button type="button" className="button plain" aria-label={text(M.clear)} title={text(M.clear)} onClick={() => run.act(() => run.forgetMessages())}>
            <Icon name="trash" size={16} />
          </button>
        )}
      </div>
      {shown.length ? (
        <ol ref={list} className={run.programs.size > 1 ? 'pairs' : ''}>
          {shown.map((m) => (
            <li key={m.n}>
              <button type="button" aria-pressed={m.n === held?.n} onClick={() => setHeld({ list: all, n: m.n })}>
                <time>{number(Math.round(m.at * 1e4) / 1e4)} s</time>
                <b>{label(m.bus)}</b>
                <span className="who" title={who(m, true)}>
                  {/* Both names keep a part of the room, however long they are. */}
                  {who(m).split(/ (?=[←→] )/).map((name, i, { length }) => (
                    <span key={name} style={{ minWidth: `min(${name.length / 2 + 0.4}em, ${length < 2 ? 100 : i ? 55 : 45}%)` }}>
                      {name}
                    </span>
                  ))}
                </span>
                {gist(m)}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="quiet">{text(run.programs.size ? M.empty : M.noProgram)}</p>
      )}
      <div className="message">
        {picked ? (
          <>
            <p className="message-head">
              <strong>
                {label(picked.bus)}: {who(picked, true)}
              </strong>
              {[
                ...(picked.address === undefined ? [] : [`0x${hex(picked.address)}`, text(picked.asks ? M.reads : M.writes)]),
                amount(picked.count),
                ...(picked.hertz ? [picked.hertz >= 1e6 ? `${number(picked.hertz / 1e6)} MHz` : picked.hertz >= 1e4 && picked.bus !== 'uart' ? `${number(picked.hertz / 1e3)} kHz` : `${number(picked.hertz)} ${picked.bus === 'uart' ? 'baud' : 'Hz'}`] : []),
                Object.entries(picked.pins)
                  .map(([what, pin]) => `${what} ${pin}`)
                  .join(', '),
              ].join(' · ')}
            </p>
            {picked.sent.length || picked.back.length || picked.bus === 'i2c' || picked.slots?.length ? (
              <>
                <Bits signal={signalOf(picked)} more={text(M.more)} number={number} />
                <p className="quiet">
                  {text(legendOf(picked))} {text(M.drawn)}
                </p>
              </>
            ) : (
              <p className="quiet">{text(M.picture)}</p>
            )}
          </>
        ) : (
          shown.length > 0 && <p className="quiet">{text(M.pick)}</p>
        )}
      </div>
    </div>
  );
}

const BIT = 13;
const TALL = 20;
const GAP = 9;
const TOP = 22;
const LEFT = 44;

/** The wires of a message with the meaning of each bit above them. */
function Bits({ signal: { lines, marks, wide, more }, more: words, number }: { signal: Signal; more: string; number: (n: number) => string }) {
  const y = (row: number, level: 0 | 1) => TOP + row * (TALL + GAP) + (level ? 3 : TALL);
  const high = TOP + lines.length * (TALL + GAP);
  const x = (at: number) => LEFT + at * BIT;
  return (
    <div className="bits">
      <svg width={LEFT + wide * BIT + (more ? 110 : 8)} height={high} role="img" aria-label={marks.map((m) => m.label).join(' ')}>
        {marks.map((m) => (
          <g key={m.from} className={`mark ${m.kind} ${m.good === false ? 'no' : ''}`}>
            <rect x={x(m.from) + 0.5} y={0.5} width={(m.to - m.from) * BIT - 1} height={high - 2} rx={3} />
            <text x={x((m.from + m.to) / 2)} y={14}>
              {m.kind === 'answer' ? (m.good ? 'A' : 'N') : m.label === 'START' ? 'S' : m.label === 'STOP' ? 'P' : m.label}
              <title>{m.label}</title>
            </text>
          </g>
        ))}
        {lines.map(({ name, steps }, row) => (
          <g key={name}>
            <text className="wire" x={0} y={y(row, 0) - 4}>
              {name}
            </text>
            <path
              d={steps
                .map(([at, level], i) => (i ? `H${x(at)}V${y(row, level)}` : `M${x(at)} ${y(row, level)}`))
                .join('')
                .concat(`H${x(wide)}`)}
            />
          </g>
        ))}
        {more > 0 && (
          <text className="wire" x={x(wide) + 8} y={14}>
            {words.replace('{}', number(more))}
          </text>
        )}
      </svg>
    </div>
  );
}
