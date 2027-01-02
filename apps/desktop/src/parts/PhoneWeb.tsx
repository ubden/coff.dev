import type { Text } from '@coff/catalog';
import { nameOf } from '@coff/project';
import { fromBytes, toBytes, type AccessPoint } from '@coff/sketch';
import { memo, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Browser, type Hint, type Page } from '../net-browser.ts';
import { shortOf } from '../net-page.ts';
import type { Run } from '../run.ts';
import { useApp, useText } from '../store.ts';
import '../style-net.css';
import { NET } from '../texts-net.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** One phone lies on each desk, wherever it is shown. */
const phones = new WeakMap<Run, Browser>();
function phoneOf(run: Run): Browser {
  let phone = phones.get(run);
  if (!phone) phones.set(run, (phone = new Browser(run.net, () => run.time)));
  return phone;
}

/** Puts words into the places of a text. */
const put = (text: string, all: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => String(all[k] ?? ''));

/** The browser of the phone. It opens the web pages of the boards. `uid`: only when this board has something for it. */
export function PhoneWeb({ run, uid }: { run: Run; uid?: string }) {
  const { net } = run;
  const mine = (who: string) => uid === undefined || who === uid;
  const web = net.boards.some((h) => mine(h.uid) && (h.own || h.servers.size > 0)) || net.routers.some((r) => mine(r.uid) && r.wish.portal);
  const mqtt = [...net.broker.members].some((m) => mine(m.uid)) || [...net.broker.topics.values()].some((t) => t.from && mine(t.from));
  return web || mqtt ? <WebPhone run={run} web={web} mqtt={mqtt} /> : null;
}

function WebPhone({ run, web, mqtt }: { run: Run; web: boolean; mqtt: boolean }) {
  const text = useText();
  const phone = phoneOf(run);
  phone.turkish = useApp((s) => s.lang) === 'tr';
  const [, show] = useReducer((n: number) => n + 1, 0);
  const [tab, setTab] = useState<'web' | 'mqtt' | undefined>();
  /** The network whose password the phone asks for. */
  const [asking, setAsking] = useState<string>();
  const shown = useRef(-1);
  useEffect(() => {
    const look = () => {
      phone.look();
      if (phone.version === shown.current) return;
      shown.current = phone.version;
      show();
    };
    look();
    return run.source.subscribe!(look);
  }, [run, phone]);
  const join = (point: AccessPoint, password?: string) => {
    if (password === undefined && !phone.knows(point.name)) return setAsking(asking === point.name ? undefined : point.name);
    setAsking(undefined);
    run.act(() => phone.join(point.name, password));
    show();
  };
  const now = tab === 'mqtt' && mqtt ? 'mqtt' : tab === 'web' && web ? 'web' : web ? 'web' : 'mqtt';
  return (
    <section className="now">
      <h3>{text(web ? NET.title : NET.titleMqtt)}</h3>
      <div className="phone">
        {web && <Networks run={run} phone={phone} asking={asking} onJoin={join} />}
        {web && mqtt && (
          <div className="switch phone-tabs" role="group" aria-label={text(NET.title)}>
            {(['web', 'mqtt'] as const).map((t) => (
              <button key={t} type="button" aria-pressed={now === t} onClick={() => setTab(t)}>
                {text(NET[t])}
              </button>
            ))}
          </div>
        )}
        {now === 'web' ? <Web run={run} phone={phone} onChange={show} onJoin={join} /> : <Topics run={run} />}
      </div>
    </section>
  );
}

const Sign = ({ d }: { d: string }) => (
  <svg className="icon" width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const WAVES = 'M2.5 9.5a13.5 13.5 0 0 1 19 0M5.8 13a8.8 8.8 0 0 1 12.4 0M9.1 16.4a4.1 4.1 0 0 1 5.8 0M12 19.8v.1';
const LOCK = 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3';

/** The networks that the phone sees. One tap goes into one. */
function Networks({ run, phone, asking, onJoin }: { run: Run; phone: Browser; asking: string | undefined; onJoin: (point: AccessPoint, password?: string) => void }) {
  const text = useText();
  const { net } = run;
  const standing = net.standing(net.phone, run.time);
  const reachable = net.pages(net.phone, run.time).length > 0;
  // Nothing to see in this network: the list is what helps.
  const [wanted, setWanted] = useState<boolean>();
  const { refused } = phone;
  const name = net.phone.link?.to.name ?? net.phone.wish?.name;
  const open = wanted ?? (!reachable && !phone.page && standing !== 'trying');
  const say: Partial<Record<typeof standing, Text>> = { trying: NET.joining, missing: NET.missing, lost: NET.lost };
  const join = (point: AccessPoint, password?: string) => {
    if (password !== undefined || phone.knows(point.name)) setWanted(undefined);
    onJoin(point, password);
  };
  const ask = asking ?? (refused && !refused.full ? refused.name : undefined);
  return (
    <div className="phone-net">
      <button type="button" className="phone-state" aria-expanded={open} onClick={() => setWanted(!open)}>
        <Sign d={WAVES} />
        <strong>{name === undefined ? text(NET.none) : fromBytes(name)}</strong>
        <span role="status">{say[standing] ? text(say[standing]) : (net.phone.link?.ip ?? '')}</span>
      </button>
      {(open || !!refused || !!asking) && (
        <ul aria-label={text(NET.networks)}>
          {net
            .points()
            .filter((p) => (!p.hidden || phone.isIn(p)) && !p.like)
            .map((p) => {
              const here = phone.isIn(p);
              const about = here ? NET.joined : refused?.full && refused.name === p.name ? NET.full : p === net.home ? NET.home : undefined;
              return (
                <li key={`${p.name} ${p.host?.uid ?? p.uid}`}>
                  <button type="button" className="phone-row" aria-current={here || undefined} onClick={() => (here ? setWanted(false) : join(p))}>
                    <span>{fromBytes(p.name)}</span>
                    {about && <em>{text(about)}</em>}
                    {p.password && !here && (
                      <span title={text(NET.locked)} role="img" aria-label={text(NET.locked)}>
                        <Sign d={LOCK} />
                      </span>
                    )}
                    {here && <Icon name="good" />}
                  </button>
                  {ask === p.name && !here && <Password point={p} wrong={refused?.name === p.name} onJoin={(words) => join(p, words)} />}
                </li>
              );
            })}
        </ul>
      )}
    </div>
  );
}

function Password({ point, wrong, onJoin }: { point: AccessPoint; wrong: boolean; onJoin: (words: string) => void }) {
  const text = useText();
  const [words, setWords] = useState('');
  const id = useId();
  return (
    <form
      className="phone-ask"
      onSubmit={(e) => {
        e.preventDefault();
        if (words) onJoin(toBytes(words));
      }}
    >
      <label htmlFor={id}>{text(NET.password)}</label>
      {wrong && (
        <p className="phone-wrong" role="alert">
          {text(NET.wrong)}
        </p>
      )}
      {/* The password is a line in a program that everybody at this desk can read. */}
      <input id={id} value={words} autoFocus autoComplete="off" spellCheck={false} onChange={(e) => setWords(e.target.value)} />
      <button type="button" className="press" onClick={() => setWords(fromBytes(point.password))}>
        {text(NET.fill)}
      </button>
      <button type="submit" className="button main" disabled={!words}>
        <span>{text(NET.join)}</span>
      </button>
    </form>
  );
}

/** The bar, the page and what there is to say about it. */
function Web({ run, phone, onChange, onJoin }: { run: Run; phone: Browser; onChange: () => void; onJoin: (point: AccessPoint) => void }) {
  const text = useText();
  const { net } = run;
  const [typed, setTyped] = useState<string>();
  const list = useId();
  const pages = net.pages(net.phone, run.time);
  const does = (what: () => void) => {
    setTyped(undefined);
    run.act(what);
    phone.look();
    onChange();
  };
  const send = (e: FormEvent) => {
    e.preventDefault();
    const to = typed ?? phone.address;
    // The next words start a new address.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (to.trim()) does(() => phone.type(to));
  };
  const all = [...run.programs.keys()];
  const stopped = all.length > 0 && all.every((u) => run.controller(u)?.problem);
  const still = run.paused ? NET.paused : stopped ? NET.stopped : phone.busy && run.pace < 1 ? NET.slow : undefined;
  return (
    <>
      <form className="phone-bar" onSubmit={send}>
        <Button look="plain" icon="back" label={text(NET.back)} disabled={!phone.canGoBack} onClick={() => does(() => phone.back())} />
        <input value={typed ?? phone.address} list={list} aria-label={text(NET.address)} placeholder={text(NET.address)} title={text(NET.hint)} inputMode="url" autoComplete="off" autoCapitalize="off" spellCheck={false} onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value)} onBlur={() => setTyped((t) => (t === phone.address ? undefined : t))} />
        <datalist id={list}>
          {pages.map((p) => (
            <option key={p.address} value={shortOf(p.address)} />
          ))}
        </datalist>
        {typed !== undefined && typed !== phone.address ? (
          <button type="submit" className="button soft phone-go">
            <span>{text(NET.go)}</span>
          </button>
        ) : (
          <>
            <Button look="plain" icon="turn" label={text(NET.reload)} disabled={!phone.address} onClick={() => does(() => phone.reload())} />
            {phone.address && <Button look="plain" icon="close" label={text(NET.start)} onClick={() => does(() => phone.home())} />}
          </>
        )}
      </form>
      <div className="phone-screen" aria-busy={phone.busy}>
        {phone.busy && !still && <i className="phone-line" />}
        {phone.page && <Frames phone={phone} run={run} onChange={onChange} />}
        {phone.login ? (
          <Login key={phone.login.address} phone={phone} onEnter={(name, secret) => does(() => phone.enter(name, secret))} />
        ) : phone.trouble ? (
          <Trouble run={run} phone={phone} />
        ) : (
          !phone.page && (phone.busy ? <Blank>{put(text(NET.loading), { address: phone.address })}</Blank> : <Start run={run} pages={pages} welcome={phone.welcome} onOpen={(to) => does(() => phone.open(to))} onJoin={onJoin} />)
        )}
        {still && (
          <p className="phone-still" role="status">
            <Icon name={run.paused ? 'pause' : 'info'} />
            <span>{text(still)}</span>
          </p>
        )}
      </div>
      <Hints phone={phone} />
    </>
  );
}

const Blank = ({ children }: { children: ReactNode }) => <div className="phone-blank">{children}</div>;

/** What the phone shows before a page is open: where one can go. */
function Start({ run, pages, welcome, onOpen, onJoin }: { run: Run; pages: { uid: string; address: string }[]; welcome: string | undefined; onOpen: (address: string) => void; onJoin: (point: AccessPoint) => void }) {
  const text = useText();
  const { net } = run;
  const title = (uid: string) => {
    const placed = run.project.items.find((p) => p.uid === uid);
    const item = placed && run.items.get(placed.item);
    return item ? text(nameOf(placed, item)) : '';
  };
  const greeting = welcome && (
    <>
      <p>{text(NET.welcome)}</p>
      <button type="button" className="press phone-to" onClick={() => onOpen(welcome)}>
        <strong>{text(NET.welcomeOpen)}</strong>
        <span>{shortOf(welcome)}</span>
      </button>
    </>
  );
  if (pages.length)
    return (
      <Blank>
        {greeting}
        <p>{text(NET.open)}</p>
        {pages.map((p) => (
          <button key={p.address} type="button" className="press phone-to" onClick={() => onOpen(p.address)}>
            <strong>{shortOf(p.address)}</strong>
            <span>{title(p.uid)}</span>
          </button>
        ))}
      </Blank>
    );
  if (net.standing(net.phone, run.time) === 'trying') return <Blank>{text(NET.joining)}</Blank>;
  const others = net.points().filter((p) => p.host && !p.hidden && p !== net.phone.link?.to && p.host.servers.size > 0);
  return (
    <Blank>
      {greeting}
      <p>{text(others.length ? NET.other : net.phone.link ? NET.silent : NET.nowhere)}</p>
      {others.map((p) => (
        <button key={p.host!.uid} type="button" className="press phone-to" onClick={() => onJoin(p)}>
          <strong>{fromBytes(p.name)}</strong>
          <span>{title(p.host!.uid)}</span>
        </button>
      ))}
    </Blank>
  );
}

function Trouble({ run, phone }: { run: Run; phone: Browser }) {
  const text = useText();
  const { net } = run;
  const { why, address } = phone.trouble!;
  const host = /^\w+:\/\/([^/:]+)/.exec(address)?.[1] ?? '';
  // The most common mistake with a real phone: the right address in the wrong network.
  const other = why === 'lost' ? net.points().find((p) => p !== net.phone.link?.to && (p.gateway === host ? p.host : [...p.guests].some(([who, ip]) => ip === host && who !== net.phone))) : undefined;
  const why_ = /^https:/.test(address) && (why === 'refused' || why === 'internet') && net.near(net.phone, host) ? NET.secure : { address: NET.badAddress, offline: NET.offline, internet: NET.internet, name: NET.name, lost: NET.nobody, refused: NET.refusedPage, empty: NET.empty, broken: NET.broken, late: NET.late, loop: NET.loop, away: NET.away }[why];
  return (
    <Blank>
      <Icon name="warn" size={26} />
      <p role="alert">{other ? put(text(NET.elsewhere), { name: fromBytes(other.name) }) : text(why_)}</p>
    </Blank>
  );
}

function Login({ phone, onEnter }: { phone: Browser; onEnter: (name: string, secret: string) => void }) {
  const text = useText();
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const { realm, wrong } = phone.login!;
  return (
    <form
      className="phone-blank phone-ask"
      onSubmit={(e) => {
        e.preventDefault();
        onEnter(name, secret);
      }}
    >
      <Sign d={LOCK} />
      <p>
        {text(NET.login)}
        {realm && ` (${realm})`}
      </p>
      {wrong && (
        <p className="phone-wrong" role="alert">
          {text(NET.loginWrong)}
        </p>
      )}
      <input value={name} aria-label={text(NET.user)} placeholder={text(NET.user)} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
      <input value={secret} aria-label={text(NET.secret)} placeholder={text(NET.secret)} autoComplete="off" spellCheck={false} onChange={(e) => setSecret(e.target.value)} />
      <button type="submit" className="button main">
        <span>{text(NET.enter)}</span>
      </button>
    </form>
  );
}

const HINTS: Record<Hint, Text> = { letters: NET.letters, open: NET.stays, sync: NET.sync, internet: NET.missingFiles, status: NET.status, fault: NET.fault, box: NET.box };

function Hints({ phone }: { phone: Browser }) {
  const text = useText();
  const said = [...phone.hints].map(([what, about]) => {
    if (what === 'status') return [what, put(text(about === '404' ? NET.status404 : Number(about) >= 500 ? NET.status500 : NET.status), { code: about }), ''] as const;
    return [what, text(HINTS[what]), about] as const;
  });
  return (
    <div className="phone-hints" role="status">
      {said.map(([what, words, about]) => (
        <p key={what} className="note caution">
          <Icon name="info" />
          <span>
            {words}
            {about && <code>{about}</code>}
          </span>
        </p>
      ))}
    </div>
  );
}

/** A frame can be sent anywhere by its page. Only the window around it can forbid that, so it does. */
function wall(): void {
  if (document.head.querySelector('meta[http-equiv="Content-Security-Policy"][content*="frame-src"]')) return;
  const meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  meta.content = "frame-src 'none'";
  document.head.append(meta);
}

/** The page. The one before it stays until the new one is there, or every page would begin with a white flash. */
function Frames({ phone, run, onChange }: { phone: Browser; run: Run; onChange: () => void }) {
  const page = phone.page!;
  const before = useRef<Page>(undefined);
  const [there, setThere] = useState(0);
  const old = there === page.key ? undefined : before.current;
  const ready = useRef((key: number) => setThere(key));
  const change = useRef(onChange);
  change.current = onChange;
  useEffect(() => {
    if (there === page.key) before.current = page;
  }, [there, page]);
  useLayoutEffect(() => {
    wall();
    const strayed = (e: SecurityPolicyViolationEvent) => {
      if (!e.effectiveDirective.startsWith('frame-src')) return;
      phone.strayed();
      change.current();
    };
    document.addEventListener('securitypolicyviolation', strayed);
    return () => document.removeEventListener('securitypolicyviolation', strayed);
  }, [phone]);
  const shown = old && old.key !== page.key ? [old, page] : [page];
  return shown.map((p) => <Frame key={p.key} page={p} phone={phone} run={run} waiting={p === page && !!old && old !== page} onReady={ready.current} onChange={change} />);
}

const Frame = memo(function Frame({ page, phone, run, waiting, onReady, onChange }: { page: Page; phone: Browser; run: Run; waiting: boolean; onReady: (key: number) => void; onChange: { readonly current: () => void } }) {
  const text = useText();
  const frame = useRef<HTMLIFrameElement>(null);
  useLayoutEffect(() => {
    const inside = () => frame.current?.contentWindow ?? undefined;
    const hear = (e: MessageEvent) => {
      const d = e.data as Record<string, unknown> | null;
      // Only this very frame, and in it only this very page.
      if (!e.source || e.source !== inside() || typeof d !== 'object' || d?.token !== page.token) return;
      if (d.kind === 'ready') onReady(page.key);
      if (phone.page !== page) return;
      const before = phone.version;
      phone.hear(d);
      if (phone.version === before) return;
      // What the page wants starts right away, not with the next look at the numbers.
      run.act(() => phone.look());
      onChange.current();
    };
    const tell = (what: Record<string, unknown>) => inside()?.postMessage({ ...what, token: page.token }, '*');
    phone.tell = tell;
    window.addEventListener('message', hear);
    return () => {
      window.removeEventListener('message', hear);
      if (phone.tell === tell) phone.tell = undefined;
      if (phone.page === page) phone.unseen();
    };
  }, [page, phone, run, onReady, onChange]);
  return <iframe ref={frame} className={waiting ? 'waiting' : ''} title={put(text(NET.page), { address: shortOf(page.address) })} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" srcDoc={page.text} onLoad={() => onReady(page.key)} />;
});

/** What went through the broker, and a line to send something oneself. */
function Topics({ run }: { run: Run }) {
  const text = useText();
  const [topic, setTopic] = useState('');
  const [words, setWords] = useState('');
  const [kept, setKept] = useState(false);
  const { broker } = run.net;
  const all = [...broker.topics.values()].sort((a, b) => a.topic.localeCompare(b.topic));
  const title = (uid: string) => {
    const placed = run.project.items.find((p) => p.uid === uid);
    const item = placed && run.items.get(placed.item);
    return item ? text(nameOf(placed, item)) : text(NET.mine);
  };
  return (
    <>
      <div className="phone-screen phone-topics" role="region" aria-label={text(NET.topics)} tabIndex={0}>
        {all.length ? (
          <ul>
            {all.map((t) => (
              <li key={t.topic}>
                <button type="button" className="phone-row" onClick={() => setTopic(fromBytes(t.topic))}>
                  <span>{fromBytes(t.topic)}</span>
                  <strong>{fromBytes(t.words) || text(NET.nothing)}</strong>
                  <em>{[title(t.from), put(text(NET.count), { n: t.count }), ...(t.kept ? [text(NET.kept)] : [])].join(' · ')}</em>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Blank>{text(NET.noTopics)}</Blank>
        )}
      </div>
      <form
        className="phone-ask phone-post"
        onSubmit={(e) => {
          e.preventDefault();
          // A message goes to one topic. The signs for several are only for listening.
          if (topic.trim() && !/[+#]/.test(topic)) run.act(() => broker.post('', { topic: toBytes(topic.trim()), words: toBytes(words), kept }, run.time));
        }}
      >
        <input value={topic} aria-label={text(NET.topic)} placeholder={text(NET.topic)} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setTopic(e.target.value)} />
        <div className="phone-does">
          <input value={words} aria-label={text(NET.message)} placeholder={text(NET.message)} autoComplete="off" onChange={(e) => setWords(e.target.value)} />
          <button type="submit" className="button main" disabled={!topic.trim() || /[+#]/.test(topic)}>
            <span>{text(NET.send)}</span>
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />
          {text(NET.keep)}
        </label>
      </form>
      <p className="quiet phone-foot">{text(NET.broker)}</p>
    </>
  );
}
