import { nameOf } from '@coff/project';
import { bytesOf, CAN, Handset, hexOf, HOW, shortUuid, textOf, type Attribute, type Char, type How, type Near, type Service } from '@coff/sketch';
import { useEffect, useId, useReducer, useRef, useState, type ReactNode } from 'react';
import { isNumber, orElse, sayValue, serviceName, UART, valueName } from '../ble-names.ts';
import type { Run } from '../run.ts';
import { useApp, useText } from '../store.ts';
import '../style-ble.css';
import '../style-net.css';
import '../style-talk.css';
import { BLE, BLE_FAULTS } from '../texts-ble.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** One phone lies on each desk, wherever it is shown. */
const phones = new WeakMap<Run, Handset>();
function phoneOf(run: Run): Handset {
  let phone = phones.get(run);
  if (!phone) phones.set(run, (phone = new Handset(run.net.air, () => run.time)));
  return phone;
}

/** Puts words into the places of a text. */
const put = (text: string, all: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => String(all[k] ?? ''));

/** The phone finds the boards with Bluetooth LE and uses their values. `uid`: only when this board has its Bluetooth on. */
export function PhoneBle({ run, uid }: { run: Run; uid?: string }) {
  const { air } = run.net;
  const on = air.radios.some((r) => r !== air.phone && (uid === undefined || air.uidOf(r) === uid));
  return on ? <Desk run={run} /> : null;
}

function Desk({ run }: { run: Run }) {
  const text = useText();
  const phone = phoneOf(run);
  const [, show] = useReducer((n: number) => n + 1, 0);
  const shown = useRef(-1);
  useEffect(() => {
    const look = () => {
      if (phone.version === shown.current) return;
      shown.current = phone.version;
      show();
    };
    if (phone.state === 'free') phone.search(true);
    look();
    const quiet = run.source.subscribe!(look);
    return () => {
      quiet();
      phone.search(false);
    };
  }, [run, phone]);
  // Whoever is not connected any more looks for the devices again.
  const free = phone.state === 'free';
  useEffect(() => {
    if (free) phone.search(true);
  }, [free, phone]);
  const does = (what: () => void) => {
    run.act(what);
    show();
  };
  const name = phone.to?.name ?? text(BLE.noName);
  return (
    <section className="now">
      <h3>{text(BLE.title)}</h3>
      <div className="phone">
        <div className="ble-top">
          <Sign />
          <strong>{free ? text(BLE.near) : name}</strong>
          {/* The name needs the room, and the button beside it says as well that there is a connection. */}
          <span role="status" className={free ? '' : 'talk-unseen'}>
            {text(free ? BLE.looking : phone.state === 'joined' ? BLE.connected : { tr: '', en: '' })}
          </span>
          {phone.state === 'joined' && <Button icon="close" label={text(BLE.leave)} onClick={() => does(() => phone.leave())} />}
        </div>
        {phone.state === 'joined' ? (
          <Joined phone={phone} still={run.paused} onDo={does} />
        ) : (
          <Screen still={run.paused}>
            {free ? (
              <Nearby run={run} phone={phone} onConnect={(mac) => does(() => phone.connect(mac))} />
            ) : (
              <div className="phone-blank">
                <p>{put(text(phone.state === 'calling' ? BLE.calling : BLE.asking), { name })}</p>
                <Button label={text(BLE.cancel)} onClick={() => does(() => phone.leave())} />
              </div>
            )}
          </Screen>
        )}
        <Foot phone={phone} onDo={does} />
      </div>
    </section>
  );
}

const Sign = () => (
  <svg className="icon" width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6.5 7.5l11 9-5.5 5V2.5l5.5 5-11 9" />
  </svg>
);

function Screen({ still, children }: { still: boolean; children: ReactNode }) {
  const text = useText();
  return (
    <div className="phone-screen ble">
      {children}
      {still && (
        <p className="phone-still" role="status">
          <Icon name="pause" />
          <span>{text(BLE.paused)}</span>
        </p>
      )}
    </div>
  );
}

/** From here on a phone shows one bar more. */
const BARS = [-90, -78, -66, -54];

function Nearby({ run, phone, onConnect }: { run: Run; phone: Handset; onConnect: (mac: string) => void }) {
  const text = useText();
  const { list } = phone;
  const board = (uid: string | undefined) => {
    const placed = run.project.items.find((p) => p.uid === uid);
    const item = placed && run.items.get(placed.item);
    return item ? text(nameOf(placed, item)) : '';
  };
  /** What a device says besides its name. */
  const about = ({ uid, seen, open }: Near): string => {
    // An iBeacon: number of Apple, 0x02 0x15, then the name of the place, two numbers and the strength at one metre.
    const beacon = seen.maker.find((m) => m.length === 25 && m[0] === 0x4c && m[1] === 0 && m[2] === 2 && m[3] === 0x15);
    const services = [...new Set(seen.services.map((s) => serviceName(s)).filter((s) => s !== undefined).map(text))];
    return [board(uid), ...services, ...(beacon ? [put(text(BLE.beacon), { major: beacon[20]! * 256 + beacon[21]!, minor: beacon[22]! * 256 + beacon[23]! })] : []), ...(open ? [] : [text(BLE.only)])].filter(Boolean).join(' · ');
  };
  if (!list.length)
    return (
      <div className="phone-blank">
        {phone.fault && <Fault phone={phone} />}
        <p>{text(BLE.nobody)}</p>
      </div>
    );
  return (
    <div className="ble-list">
      {phone.fault && <Fault phone={phone} />}
      <ul aria-label={text(BLE.near)}>
        {list.map((n) => {
          const inside = (
            <>
              <strong>{n.name ?? text(BLE.noName)}</strong>
              <em>{about(n)}</em>
              <span title={put(text(BLE.strength), { dbm: n.rssi })}>
                <Bars rssi={n.rssi} />
                {n.rssi} dBm
              </span>
            </>
          );
          return (
            <li key={n.mac}>
              {n.open ? (
                <button type="button" className="ble-one" title={put(text(BLE.connect), { name: n.name ?? n.mac })} onClick={() => onConnect(n.mac)}>
                  {inside}
                </button>
              ) : (
                <div className="ble-one">{inside}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const Bars = ({ rssi }: { rssi: number }) => (
  <i className="ble-bars" aria-hidden="true">
    {BARS.map((least, i) => (
      <i key={least} className={rssi >= least ? 'on' : ''} style={{ height: `${(i + 1) * 25}%` }} />
    ))}
  </i>
);

function Fault({ phone }: { phone: Handset }) {
  const text = useText();
  return (
    <p className="ble-fault" role="alert">
      <Icon name="info" />
      <span>{text(BLE_FAULTS[phone.fault!.why])}</span>
    </p>
  );
}

/** The services of the device. One for a terminal gets a view of its own. */
function Joined({ phone, still, onDo }: { phone: Handset; still: boolean; onDo: (what: () => void) => void }) {
  const text = useText();
  const [rx, tx] = [phone.find(UART.rx), phone.find(UART.tx)];
  const [tab, setTab] = useState<'terminal' | 'values'>('terminal');
  const now = rx && tx ? tab : 'values';
  // The first two are in every device.
  const always = phone.services.filter((s) => ['1800', '1801'].includes(shortUuid(s.uuid)));
  const own = phone.services.filter((s) => !always.includes(s));
  return (
    <>
      {rx && tx && (
        <div className="switch phone-tabs" role="group" aria-label={text(BLE.view)}>
          {(['terminal', 'values'] as const).map((t) => (
            <button key={t} type="button" aria-pressed={now === t} onClick={() => setTab(t)}>
              {text(BLE[t])}
            </button>
          ))}
        </div>
      )}
      <Screen still={still}>
        {now === 'terminal' ? (
          <Terminal phone={phone} rx={rx!} tx={tx!} onDo={onDo} />
        ) : (
          <div className="ble-list">
            {phone.fault && !phone.fault.what && <Fault phone={phone} />}
            {own.map((s) => (
              <Offer key={s.start} service={s} phone={phone} onDo={onDo} />
            ))}
            <details>
              <summary>{text(BLE.always)}</summary>
              {always.map((s) => (
                <Offer key={s.start} service={s} phone={phone} onDo={onDo} />
              ))}
            </details>
          </div>
        )}
      </Screen>
    </>
  );
}

function Offer({ service, phone, onDo }: { service: Service; phone: Handset; onDo: (what: () => void) => void }) {
  const text = useText();
  const name = serviceName(service.uuid);
  return (
    <section className="ble-service">
      <header>
        <strong>{text(name ?? BLE.service)}</strong>
        <code>{shortUuid(service.uuid)}</code>
      </header>
      {service.chars.map((c) => (
        <Value key={c.handle} c={c} phone={phone} onDo={onDo} />
      ))}
    </section>
  );
}

function Value({ c, phone, onDo }: { c: Char; phone: Handset; onDo: (what: () => void) => void }) {
  const text = useText();
  const turkish = useApp((s) => s.lang) === 'tr';
  const known = phone.known.get(c);
  // Many programs give a value a name of their own in the descriptor 2901.
  const own = c.descs.find((d) => shortUuid(d.uuid) === '2901');
  const named = own && phone.known.get(own);
  const name = (named && textOf(named.bytes)) || text(valueName(c.uuid) ?? BLE.value);
  const other = known && orElse(c.uuid, known.bytes);
  const tells = !!(c.flags & (CAN.notify | CAN.indicate));
  const hears = phone.hearing.has(c);
  const label = (what: { tr: string; en: string }) => `${text(what)}: ${name}`;
  return (
    <article className="ble-value">
      <header>
        <strong>{name}</strong>
        <code>{shortUuid(c.uuid)}</code>
      </header>
      {known && (
        <div className="ble-now">
          <output>{sayValue(c.uuid, known.bytes, turkish) || (known.bytes.length ? hexOf(known.bytes) : text(BLE.empty))}</output>
          <span>{[hexOf(known.bytes.slice(0, 20)) + (known.bytes.length > 20 ? ' …' : ''), ...(other ? [put(text(BLE.orElse), { what: other })] : []), ...(known.times > 1 ? [put(text(BLE.times), { n: known.times })] : [])].filter(Boolean).join(' · ')}</span>
        </div>
      )}
      {(!!(c.flags & CAN.read) || tells) && (
        <div className="ble-does">
          {!!(c.flags & CAN.read) && (
            <button type="button" className="press" aria-label={label(BLE.read)} onClick={() => onDo(() => phone.read(c))}>
              {text(BLE.read)}
            </button>
          )}
          {tells && (
            <button type="button" className="press" aria-label={label(BLE.hear)} aria-pressed={hears} onClick={() => onDo(() => phone.hear(c, !hears))}>
              {text(BLE.hear)}
            </button>
          )}
        </div>
      )}
      {!!(c.flags & (CAN.write | CAN.quick)) && <Write c={c} name={name} known={known?.bytes} onWrite={(bytes) => onDo(() => phone.write(c, bytes))} />}
      {phone.fault?.what === c && <Fault phone={phone} />}
    </article>
  );
}

/** Writes a value: as text, as a number or byte by byte. */
function Write({ c, name, known, onWrite }: { c: Attribute; name: string; known: readonly number[] | undefined; onWrite: (bytes: number[]) => void }) {
  const text = useText();
  const [words, setWords] = useState('');
  const [chosen, setChosen] = useState<How>();
  const about = useId();
  const how = chosen ?? (isNumber(c.uuid, known) ? 'number' : 'text');
  const bytes = bytesOf(words, how);
  // "60" as text is two signs. Whoever means the number gets to know it before it goes.
  const says = !words || (how === 'text' && !/^\s*-?\d+\s*$/.test(words)) ? '' : bytes ? put(text(how === 'text' ? BLE.asText : BLE.goes), { hex: hexOf(bytes) }) : text(how === 'number' ? BLE.badNumber : BLE.badHex);
  return (
    <form
      className="ble-write"
      onSubmit={(e) => {
        e.preventDefault();
        if (bytes) onWrite(bytes);
      }}
    >
      <input value={words} aria-label={`${text(BLE.write)}: ${name}`} aria-describedby={about} placeholder={text(BLE.write)} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setWords(e.target.value)} />
      <button type="submit" className="button main" disabled={!bytes?.length}>
        <span>{text(BLE.send)}</span>
      </button>
      <div>
        <select value={how} aria-label={text(BLE.how)} onChange={(e) => setChosen(e.target.value as How)}>
          {HOW.map((h) => (
            <option key={h} value={h}>
              {text(BLE[h])}
            </option>
          ))}
        </select>
        <p id={about}>{says}</p>
      </div>
    </form>
  );
}

/** Lines that are shown at most. */
const SHOWN = 60;
/** Words without the line end behind them. A sign stands for a line that is empty. */
const tidy = (words: string): string => words.replace(/\r\n?/g, '\n').replace(/\n$/, '') || '↵';

/** A terminal over the service of Nordic. */
function Terminal({ phone, rx, tx, onDo }: { phone: Handset; rx: Char; tx: Char; onDo: (what: () => void) => void }) {
  const text = useText();
  const [words, setWords] = useState('');
  const [end, setEnd] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
  const low = useRef(true);
  // The terminal listens as soon as it is open.
  useEffect(() => {
    if (!phone.hearing.has(tx)) phone.hear(tx, true);
  }, [phone, tx]);
  const lines = phone.went.filter((w) => w.what === rx || w.what === tx).slice(-SHOWN);
  const { version } = phone;
  useEffect(() => {
    const p = paper.current;
    if (p && low.current) p.scrollTop = p.scrollHeight;
  }, [version]);
  return (
    <div className="ble-terminal">
      <div
        ref={paper}
        className="talk-paper"
        role="log"
        // A sensor that reports every second would keep a screen reader talking.
        aria-live="off"
        aria-label={text(BLE.said)}
        tabIndex={0}
        onScroll={(e) => {
          const p = e.currentTarget;
          low.current = p.scrollTop + p.clientHeight > p.scrollHeight - 24;
        }}
      >
        {lines.length ? (
          <ol>
            {lines.map((l) => (
              <li key={l.n} className={l.mine ? 'mine' : ''}>
                {l.mine && <span className="talk-unseen">{text(BLE.mine)} </span>}
                {tidy(textOf(l.bytes) ?? hexOf(l.bytes))}
              </li>
            ))}
          </ol>
        ) : (
          <p>{text(BLE.nothing)}</p>
        )}
      </div>
      {phone.fault && <Fault phone={phone} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!words && !end) return;
          onDo(() => phone.write(rx, bytesOf(words + (end ? '\n' : ''), 'text')!));
          setWords('');
        }}
      >
        <input value={words} aria-label={text(BLE.words)} placeholder={text(BLE.words)} autoComplete="off" onChange={(e) => setWords(e.target.value)} />
        <button type="submit" className="button main">
          <span>{text(BLE.send)}</span>
        </button>
      </form>
      <label className="check">
        <input type="checkbox" checked={end} onChange={(e) => setEnd(e.target.checked)} />
        {text(BLE.end)}
      </label>
    </div>
  );
}

/** From a hand's width up to the other end of a large room. */
const [CLOSE, FAR] = [0.05, 20];

function Foot({ phone, onDo }: { phone: Handset; onDo: (what: () => void) => void }) {
  const text = useText();
  const turkish = useApp((s) => s.lang) === 'tr';
  const { away } = phone.air;
  const metres = away < 1 ? `${Math.round(away * 100)} cm` : `${turkish ? away.toFixed(1).replace('.', ',') : away.toFixed(1)} m`;
  return (
    <div className="ble-foot">
      <label>
        {text(BLE.away)}
        <output>{metres}</output>
        {/* Twice as far is always the same step, as with the signal. */}
        <input type="range" min={0} max={1} step={0.005} value={Math.log(away / CLOSE) / Math.log(FAR / CLOSE)} aria-valuetext={metres} onChange={(e) => onDo(() => (phone.air.away = CLOSE * (FAR / CLOSE) ** e.target.valueAsNumber))} />
      </label>
      <label className="check">
        <input type="checkbox" checked={phone.calls} onChange={(e) => onDo(() => phone.call(e.target.checked))} />
        {text(BLE.calls)}
      </label>
    </div>
  );
}
