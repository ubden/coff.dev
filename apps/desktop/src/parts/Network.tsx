import '../style-network.css';
import type { Text } from '@coff/catalog';
import type { Items, Project } from '@coff/project';
import { fromBytes, Router, type AccessPoint, type Asked, type Host } from '@coff/sketch';
import { useEffect, useMemo, useReducer, useRef } from 'react';
import { openFilms, useFilms } from '../films.ts';
import { namesOf } from '../names.ts';
import type { Apology } from '../net-served.ts';
import type { Run } from '../run.ts';
import { installed } from '../shell.ts';
import { useApp, useText } from '../store.ts';
import { N, REFUSED, STANDS, WHY } from '../texts-network.ts';
import { allowHome, closeDoor, far, forbidHome, hitch, keyOf, openDoor, openNetwork, setInternet, useWays, type NetTab } from '../ways.ts';
import { Button, CopyButton } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { NetDevice } from './NetDevice.tsx';
import { NetPackets } from './NetPackets.tsx';
import { useNumber } from './numbers.ts';

/** Puts words into the places of a text. */
const put = (text: string, all: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => String(all[k] ?? ''));

/** Whether the window of the network is open. The meter and the recordings have the same place, and the one that was opened last gets it. */
export function useNetwork(run: Run | null, metering: boolean, stopMeter: () => void): boolean {
  const { open } = useWays();
  const filming = useFilms().open;
  // Before the time goes on, so that not one packet is missing.
  if (run) hitch(run);
  useEffect(() => {
    if (open) (stopMeter(), openFilms(false));
  }, [open]);
  useEffect(() => {
    if (metering || filming) openNetwork(false);
  }, [metering, filming]);
  // A page in the browser lives as long as its circuit.
  useEffect(() => closeDoor, [run]);
  return open;
}

export function NetworkToggle() {
  const text = useText();
  const { open } = useWays();
  return (
    <button type="button" className="toggle net-toggle" aria-pressed={open} title={text(N.hint)} onClick={() => openNetwork(!open)}>
      <Icon name="net" />
      {text(N.title)}
    </button>
  );
}

const TABS: readonly NetTab[] = ['who', 'packets', 'internet', 'page', 'device'];

interface Props {
  project: Project;
  items: Items;
  run: Run | null;
  onPower: () => void;
  /** Puts a part on the desk. */
  onTake: (entry: { id: string }) => void;
}

/** The network: who is in it, what goes through it, and its ways to the real world. */
export function Network({ project, items, run, onPower, onTake }: Props) {
  const text = useText();
  const { tab } = useWays();
  const [, show] = useReducer((n: number) => n + 1, 0);
  const seen = useRef('');
  const tabs = useRef<HTMLDivElement>(null);
  // On a narrow screen not all of them fit next to each other.
  useEffect(() => void tabs.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [tab]);
  useEffect(() => {
    // A few times a second is enough to read along, however much goes through the air.
    const timer = setInterval(() => {
      const now = `${far.version} ${run?.net.version} ${run?.net.watch?.version} ${Math.floor(run?.time ?? 0)}`;
      if (now !== seen.current) show();
      seen.current = now;
    }, 250);
    return () => clearInterval(timer);
  }, [run]);
  const names = useMemo(() => namesOf(project, items, text), [project, items, text]);
  // In the list of packets there is little room, and people know a router by the name of its network.
  const short = new Map(names);
  for (const [i, r] of (run?.net.routers ?? []).entries()) {
    const same = run!.net.routers.filter((o) => o.name === r.name);
    short.set(r.uid, fromBytes(r.name) + (same.length > 1 ? ` (${i + 1})` : ''));
  }
  const wait = (
    <div className="net-wait">
      <p className="quiet">{text(N.noPower)}</p>
      <Button look="main" icon="bolt" label={text(N.power)} onClick={onPower} />
    </div>
  );
  return (
    <section className="network" aria-label={text(N.title)}>
      <header>
        <strong>{text(N.title)}</strong>
        <div ref={tabs} className="net-tabs switch" role="group" aria-label={text(N.title)}>
          {TABS.map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => openNetwork(true, t)}>
              {text(N[t])}
              {t === 'internet' && far.on && <i className="net-on" />}
            </button>
          ))}
        </div>
        <Button look="plain" icon="close" label={text(N.close)} onClick={() => openNetwork(false)} />
      </header>
      {tab === 'internet' ? (
        <Internet names={names} />
      ) : tab === 'device' ? (
        <NetDevice />
      ) : tab === 'page' && !installed() ? (
        <div className="net-body">
          <p className="quiet">{text(N.pageShell)}</p>
        </div>
      ) : !run ? (
        wait
      ) : tab === 'who' ? (
        <Who run={run} names={names} onTake={onTake} />
      ) : tab === 'packets' ? (
        <NetPackets key={run.net.watch ? 'on' : ''} run={run} names={short} />
      ) : (
        <Page run={run} names={names} />
      )}
    </section>
  );
}

// ---- Who is connected

const strength = (rssi: number): Text => (rssi >= -60 ? N.strong : rssi >= -75 ? N.good : rssi >= -85 ? N.weak : N.faint);

function Who({ run, names, onTake }: { run: Run; names: ReadonlyMap<string, string>; onTake: Props['onTake'] }) {
  const text = useText();
  const number = useNumber();
  const { net } = run;
  const phone = net.phone.link ?? net.phone.wish ? [net.phone] : [];
  const all = [...net.boards.filter((h) => h.link ?? h.own ?? h.wish), ...net.visitors, ...phone];
  const boards = all.some((h) => h.uid);
  const title = (h: Host) => (h.uid ? (names.get(h.uid) ?? h.name) : h === net.phone ? text(N.phone) : text(N.computer));
  const points = net.points().filter((p) => p instanceof Router || p.host || [...p.guests.keys()].length || p === net.home);
  const about = (p: AccessPoint) => {
    const box = p instanceof Router ? p : undefined;
    return [
      box && !box.plugged ? N.unplugged : undefined,
      put(text(N.channel), { n: p.channel }),
      p.password ? N.locked : N.open,
      p.hidden ? N.hidden : undefined,
      put(text(N.gateway), { ip: p.gateway }),
      box?.wish.portal ? N.portal : undefined,
      box ? (box.wish.internet ? N.online : N.offline) : p === net.home ? N.online : undefined,
    ]
      .flatMap((x) => (x === undefined ? [] : [typeof x === 'string' ? x : text(x)]))
      .join(' · ');
  };
  const people = (p: AccessPoint) => [...(p.host ? [p.host] : []), ...[...p.guests.keys()].filter((h) => h.link?.to === p)];
  const outside = all.filter((h) => !h.link && h.wish && h.wish.standing !== 'joined');
  return (
    <div className="net-body">
      {!boards && <p className="quiet">{text(N.nobody)}</p>}
      <div className="net-points">
        {points.map((p) => {
          const list = people(p);
          const owner = p.host?.uid ?? p.uid;
          return (
            <section key={`${owner} ${p.name}`}>
              <h3>
                {fromBytes(p.name)}{' '}
                {owner && <span>{names.get(owner)}</span>}
              </h3>
              <p className="quiet">{about(p)}</p>
              {list.length ? (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{text(N.name)}</th>
                      <th scope="col">{text(N.address)}</th>
                      <th scope="col">{text(N.signal)}</th>
                      <th scope="col">{text(N.mac)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((h) => {
                      const rssi = Math.round(net.signal(h, p));
                      const lost = h.link?.faint !== undefined;
                      return (
                        <tr key={h.mac}>
                          <th scope="row">{title(h)}</th>
                          <td>{h.at(p)}</td>
                          <td className={lost || rssi < -85 ? 'bad' : ''}>{h === p.host ? text(N.opened) : lost || rssi === -Infinity ? text(STANDS.lost) : `${text(strength(rssi))} (${number(rssi)} dBm)`}</td>
                          <td>{h.mac}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <p className="quiet">{text(N.empty)}</p>
              )}
            </section>
          );
        })}
        {outside.length > 0 && (
          <section>
            <h3>{text(N.outside)}</h3>
            <table>
              <tbody>
                {outside.map((h) => (
                  <tr key={h.mac}>
                    <th scope="row">{title(h)}</th>
                    <td>{put(text(N.wants), { name: fromBytes(h.wish!.name) })}</td>
                    <td className="bad">{text(h.wish!.standing === 'refused' && h.wish!.why ? REFUSED[h.wish!.why] : STANDS[h.wish!.standing])}</td>
                    <td>{h.mac}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
      {!net.routers.length && (
        <div className="net-foot">
          <p className="quiet">{put(text(N.ready), net.words)}</p>
          <Button icon="plus" label={text(N.putRouter)} onClick={() => onTake({ id: 'generic/wifi-router' })} />
        </div>
      )}
    </div>
  );
}

// ---- The way to the internet

function Internet({ names }: { names: ReadonlyMap<string, string> }) {
  const text = useText();
  const number = useNumber();
  const turkish = useApp((s) => s.lang) === 'tr';
  const how = (a: Asked) => (a.how === 'done' ? (a.status ? text(N.answered).replace('{n}', String(a.status)) : text(N.done)) : a.how === 'waits' ? text(N.waits) : a.why ? text(WHY[a.why]) : '');
  const list = [...far.asked].reverse();
  const may = (a: Asked) => a.why === 'local' && a.port !== 53 && !far.byHand.has(keyOf(a));
  return (
    <div className="net-body">
      <div className="net-way">
        <p>
          <strong role="status">{text(far.on ? N.isOpen : N.isShut)}</strong> {text(far.on ? (installed() ? N.corsShell : N.cors) : N.means)}
        </p>
        <Button look={far.on ? 'soft' : 'main'} icon={far.on ? 'lock' : 'net'} label={text(far.on ? N.shutIt : N.openIt)} onClick={() => setInternet(!far.on)} />
      </div>
      <p className="quiet">
        {text(N.limits)}
        {far.on && ` ${text(N.again)}`}
      </p>
      <h3>{text(N.asked)}</h3>
      {list.length ? (
        <>
          {!far.on && <p className="quiet">{text(N.stayed)}</p>}
          <table className="net-asked">
            <tbody>
              {list.map((a) => (
                <tr key={`${a.kind} ${a.by} ${keyOf(a)}`}>
                  <td>{a.kind}</td>
                  <th scope="row">{a.port === 80 || a.port === 443 || a.port === 53 || a.port === 123 ? a.host : keyOf(a)}</th>
                  <td>{names.get(a.by)}</td>
                  <td>{text(N.times).replace('{n}', number(a.count))}</td>
                  <td className={a.how === 'refused' || a.how === 'failed' ? 'bad' : ''}>
                    {how(a)}
                    {may(a) && <Button label={text(N.allow)} title={text(N.allowHint)} onClick={() => void allowHome(a.host, a.port, turkish)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <p className="quiet">{text(N.noneAsked)}</p>
      )}
      {far.byHand.size > 0 && (
        <>
          <h3>{text(N.allowed)}</h3>
          <ul className="net-allowed">
            {[...far.byHand].map((key) => (
              <li key={key}>
                <code>{key}</code>
                <Button icon="close" label={text(N.forbid)} onClick={() => forbidHome(key)} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ---- The page of a board in the real browser

const SORRY: Record<Parameters<Apology>[0], Text> = { paused: N.sayPaused, gone: N.sayGone, refused: N.sayRefused, empty: N.sayEmpty, late: N.sayLate, broken: N.sayBroken, other: N.sayOther };

function Page({ run, names }: { run: Run; names: ReadonlyMap<string, string> }) {
  const text = useText();
  const turkish = useApp((s) => s.lang) === 'tr';
  const { served, opening, trouble } = useWays();
  const boards = run.net.boards.filter((h) => h.servers.size > 0 && (h.link ?? h.own));
  const open = (uid: string, lan: boolean) => void openDoor(run, uid, lan, turkish, (why) => text(SORRY[why]), text(N.computer));
  const sad = trouble && <p className="note caution">{text(trouble === 'local' ? N.doorLan : trouble === 'many' ? N.doorMany : N.doorNo)}</p>;
  if (served?.address)
    return (
      <div className="net-body">
        <div className="net-door">
          <p>
            {names.get(served.uid)} <output>{served.address}</output>
          </p>
          <div>
            <Button look="main" icon="link" label={text(N.pageShow)} onClick={() => served.show()} />
            <CopyButton label={text(N.pageCopy)} words={() => served.address ?? ''} />
            <Button icon="close" label={text(N.pageShut)} onClick={closeDoor} />
          </div>
        </div>
        <label className="check">
          <input type="checkbox" checked={served.lan} disabled={opening} onChange={(e) => open(served.uid, e.target.checked)} />
          {text(N.pagePhone)}
        </label>
        <p className={served.lan ? 'note caution' : 'quiet'}>{text(served.lan ? N.pageLan : N.pageOwn)}</p>
      </div>
    );
  return (
    <div className="net-body">
      {sad}
      <p className="quiet">{text(boards.length ? N.pagePick : N.pageNone)}</p>
      <ul className="net-pages">
        {boards.map((h) => (
          <li key={h.uid}>
            <b>{names.get(h.uid)}</b>
            <span>{h.at((h.link?.to ?? h.own)!)}</span>
            <Button icon="key" label={text(opening ? N.pageOpening : N.pageOpen)} disabled={opening} onClick={() => open(h.uid, false)} />
          </li>
        ))}
      </ul>
    </div>
  );
}
