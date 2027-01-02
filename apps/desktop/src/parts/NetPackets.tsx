import { PACKETS, type End, type PacketKind, type Seen } from '@coff/sketch';
import { fileName } from '../files.ts';
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { dump, layersOf, sift } from '../net-layers.ts';
import type { Run } from '../run.ts';
import { handOver } from '../save.ts';
import { useApp, useText } from '../store.ts';
import { N } from '../texts-network.ts';
import { T } from '../texts.ts';
import { far } from '../ways.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { useNumber } from './numbers.ts';

/** Rows on the screen at most, and bytes of one packet. */
const ROWS = 200;
const BYTES = 512;

/** Everything that went through the air, and one packet byte by byte. */
export function NetPackets({ run, names }: { run: Run; names: ReadonlyMap<string, string> }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const [kind, setKind] = useState<PacketKind | null>(null);
  const [words, setWords] = useState('');
  /** The list stands still while somebody looks at one packet. */
  const [held, setHeld] = useState<{ list: readonly Seen[]; n: number } | null>(null);
  const rows = useRef<HTMLOListElement>(null);
  const watch = run.net.watch!;
  const all = held?.list ?? watch.list;
  const name = (e: End): string => (e.mac === run.net.phone.mac && text(N.phone)) || (e.uid && names.get(e.uid)) || e.name || (e.ip ? far.nameOf(e.ip) : text(N.everybody));
  const passed = sift(all, kind, words, name);
  const shown = passed.slice(-ROWS);
  const last = shown.at(-1)?.n;
  useLayoutEffect(() => {
    if (!held && rows.current) rows.current.scrollTop = rows.current.scrollHeight;
  }, [held, last]);
  const there = new Set(all.map((s) => s.kind));
  const picked = held && all.find((s) => s.n === held.n);
  /** The one row that the Tab key finds. The arrows lead from there to all others. */
  const stop = shown.some((s) => s.n === held?.n) ? held!.n : last;
  const walk = (e: KeyboardEvent) => {
    const row = (e.target as HTMLElement).closest('li');
    const next = e.key === 'ArrowDown' ? row?.nextElementSibling : e.key === 'ArrowUp' ? row?.previousElementSibling : null;
    const button = next?.querySelector('button');
    if (!button) return;
    e.preventDefault();
    button.click();
    button.focus();
  };
  const moment = (at: number) => at.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const say = (s: Seen) => s.say()[lang === 'tr' ? 0 : 1];
  const save = () => {
    const title = run.project.name || text(T.untitled);
    handOver(new Blob([watch.file(passed)], { type: 'application/vnd.tcpdump.pcap' }), `${fileName(title)}.pcap`);
  };
  return (
    <div className={`net-packets ${picked ? 'split' : ''}`}>
      <div className="net-bar">
        <input type="search" value={words} placeholder={text(N.filter)} aria-label={text(N.filter)} onChange={(e) => setWords(e.target.value)} />
        {there.size > 1 && (
          <div className="net-kinds" role="group" aria-label={text(N.kinds)}>
            {[null, ...PACKETS.filter((k) => there.has(k))].map((k) => (
              <button key={k ?? ''} type="button" className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>
                {k ?? text(N.all)}
              </button>
            ))}
          </div>
        )}
        {held && (
          <button type="button" className="chip net-live" onClick={() => setHeld(null)}>
            <Icon name="play" size={13} />
            {text(N.live)}
          </button>
        )}
        <Button look="plain" icon="save" label={text(N.savePackets)} title={text(N.savePacketsHint)} disabled={!passed.length} onClick={save} />
        <Button look="plain" icon="trash" label={text(N.clear)} disabled={!all.length} onClick={() => (watch.clear(), setHeld(null))} />
      </div>
      {shown.length ? (
        <ol ref={rows} aria-label={text(N.packets)} title={held ? undefined : text(N.pick)} onKeyDown={walk}>
          {shown.map((s) => (
            <li key={s.n}>
              <button type="button" aria-pressed={s.n === held?.n} tabIndex={s.n === stop ? 0 : -1} onClick={() => setHeld({ list: held?.list ?? [...watch.list], n: s.n })}>
                <time>{moment(s.at)} s</time>
                <b>{s.kind}</b>
                <span className="who" title={`${name(s.from)} → ${name(s.to)}`}>
                  <span>{name(s.from)}</span>
                  <span>→ {name(s.to)}</span>
                </span>
                <q>{say(s)}</q>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="quiet">{text(all.length ? N.noneLike : N.noPackets)}</p>
      )}
      {picked && (
        <div className="net-packet" role="region" aria-label={text(N.layers)}>
          <Button look="plain" icon="back" label={text(N.toList)} onClick={() => setHeld({ list: all, n: -1 })} />
          <Packet seen={picked} name={name} say={say(picked)} />
        </div>
      )}
    </div>
  );
}

function Packet({ seen, name, say }: { seen: Seen; name: (e: End) => string; say: string }) {
  const text = useText();
  const number = useNumber();
  const bytes = seen.pack();
  const layers = layersOf(bytes);
  const layerAt = (i: number) => layers.findIndex((l) => i >= l.from && i < l.from + l.size);
  const end = (e: End) => [name(e), e.ip, e.mac].filter((x, i, all) => x && all.indexOf(x) === i).join(' · ');
  return (
    <>
      <p className="net-say">
        <strong>{seen.kind}</strong> {say}
      </p>
      <dl>
        <dt>{text(N.from)}</dt>
        <dd>{end(seen.from)}</dd>
        <dt>{text(N.to)}</dt>
        <dd>{end(seen.to)}</dd>
      </dl>
      <p className="quiet">{text(N.packetNo).replace('{n}', number(seen.n)).replace('{at}', number(Math.round(seen.at * 1e4) / 1e4)).replace('{size}', number(bytes.length))}</p>
      <ul className="net-layers" title={text(N.layers)}>
        {layers.map((l, i) => (
          <li key={l.from} className={`layer-${i}`}>
            {l.name ?? text(N.content)} <span>{number(l.size)}</span>
          </li>
        ))}
      </ul>
      <pre tabIndex={0}>
        {dump(bytes, BYTES).map((row, r) => (
          <div key={row.at}>
            <i>{row.at}</i>
            {row.bytes.map((b, i) => (
              <span key={i} className={`layer-${layerAt(r * 16 + i)}`}>
                {b}
              </span>
            ))}
            <em>{row.letters}</em>
          </div>
        ))}
        {bytes.length > BYTES && text(N.moreBytes).replace('{n}', number(bytes.length - BYTES))}
      </pre>
    </>
  );
}
