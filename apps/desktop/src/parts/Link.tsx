import type { Target } from '@coff/canvas';
import type { Text } from '@coff/catalog';
import { zip, type Items, type Project } from '@coff/project';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { entries, type Entry } from 'virtual:catalogue';
import { PortCable } from '../board/places.ts';
import { feeds } from '../link-ask.ts';
import { boardsNamed, browserSerial, libraryFiles, link, LinkSource, matches, SPEEDS, sureMatch, UsbTransport, type Match } from '../link.ts';
import { listPorts, portName, PortTransport, usualPort, type Port } from '../ports.ts';
import { handOver } from '../save.ts';
import { installed } from '../shell.ts';
import { app, say, useText } from '../store.ts';
import '../style-link.css';
import { LINK } from '../texts-link.ts';
import { T } from '../texts.ts';
import { Beside } from './Beside.tsx';
import { Button, CopyButton } from './Button.tsx';
import { Icon, type IconName } from './Icon.tsx';

/** The real board as the desk sees it. */
export interface Linked {
  /** A line is open. The simulation rests as long as it is. */
  open: boolean;
  /** Feeds the drawing. Null until it is clear which board on the desk is meant. */
  source: LinkSource | null;
  boards: Match[];
  match: Match | undefined;
}

const fill = (text: Text, word: string): Text => ({ tr: text.tr.replace('{}', word), en: text.en.replace('{}', word) });

/** Follows the board on the line. `id`: the project on the desk. `again`: opens the steps. */
export function useLink(id: string, project: Project, items: Items, again: () => void): Linked {
  // The panel looks at every change. The desk only has to know who is there.
  const { phase, board, trouble, chosen } = link;
  useSyncExternalStore(link.subscribe, () => [link.phase, link.reason === 'text', link.trouble, link.chosen, link.silent, link.board.hello?.board, link.board.hello?.chip].join());
  const open = phase === 'waiting' || phase === 'on';
  const boards = phase === 'on' && board.hello ? matches(board.hello, project, items) : [];
  const match = boards.find((m) => chosen === chosenAs(id, m.uid)) ?? sureMatch(boards);
  const uid = match?.uid;

  const source = useMemo(() => (uid === undefined ? null : new LinkSource(board, project, items, uid)), [board, uid, id]);
  useEffect(() => source?.follow(project, items, uid!), [source, project, items, uid]);
  useEffect(() => (source ? link.listen(() => source.changed()) : undefined), [source]);
  useEffect(() => (feeds(open ? source : null), () => feeds(null)), [source, open]);
  // What the desk said about it is not true any more.
  useEffect(() => {
    if (!open && app().notice?.text === LINK.noSimulation) say(null);
  }, [open]);
  useEffect(() => {
    if (trouble !== 'gone' || told.has(board)) return;
    told.add(board);
    if (link.air) say(LINK.goneAir);
    else say(LINK.gone, { label: LINK.again, run: () => (say(null), again()) });
  }, [trouble, board]);
  return { open, source, boards, match };
}

/** Boards whose end was told, so that it is not said again on the next visit to the desk. */
const told = new WeakSet<object>();

/** Two projects may give their boards the same name. */
const chosenAs = (id: string, uid: string): string => `${id} ${uid}`;

/** The button in the bar of the desk. */
export function LinkToggle({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const text = useText();
  const known = link.phase === 'on' || link.reason === 'text';
  return (
    <button type="button" className="toggle link-toggle" aria-pressed={open} title={text(open ? LINK.leave : LINK.hint)} onClick={() => (open ? void link.disconnect() : onOpen())}>
      <Icon name="plug" />
      {text(!open ? LINK.title : known ? LINK.linked : LINK.waitingShort)}
    </button>
  );
}

/** Says over the drawing that nothing in it is simulated. */
export function LinkRibbon({ match }: { match: Match | undefined }) {
  const text = useText();
  if (!match) return null;
  if (link.silent) return <p className="ribbon">{text(LINK.silent)}</p>;
  return <p className="ribbon real">{text(fill(LINK.real, match.item.name))}</p>;
}

/** The lines for a program. True: these belong to the library. */
const LINES: readonly (readonly [words: string, ours: boolean])[] = [
  ['#include <CoffLink.h>', true],
  ['', false],
  ['void setup() {', false],
  ['  Serial.begin(115200);', true],
  ['  CoffLink.begin();', true],
  ['}', false],
  ['', false],
  ['void loop() {', false],
  ['  CoffLink.update();', true],
  ['  {}', false],
  ['}', false],
];

/** Speeds of the line. */
function Speed({ now, onChoose }: { now: number; onChoose: (speed: number) => void }) {
  const text = useText();
  return (
    <label className="link-speed" title={text(LINK.speedHint)}>
      {text(LINK.speed)}
      <select value={now} onChange={(e) => onChoose(Number(e.target.value))}>
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The ports of this computer while `look` is on. A board that is plugged in shows up by itself. Undefined in a browser, which keeps the list to itself. */
function usePorts(look: boolean): Port[] | undefined {
  const [ports, setPorts] = useState<Port[]>();
  useEffect(() => {
    if (!look || !installed()) return;
    let timer = 0;
    let over = false;
    const ask = async () => {
      const now = await listPorts().catch(() => []);
      if (over) return;
      setPorts((before) => (JSON.stringify(before) === JSON.stringify(now) ? before : now));
      timer = window.setTimeout(ask, 1200);
    };
    void ask();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [look]);
  return ports;
}

/** Only for whoever needs it: it brings all that is known about MicroPython boards along. */
const python = () => import('../link-python.ts');

function Step({ title, children }: { title: Text; children: ReactNode }) {
  const text = useText();
  return (
    <li>
      <div>
        <h3>{text(title)}</h3>
        {children}
      </div>
    </li>
  );
}

/**
 * The steps from a board in a box to a board in the drawing. `usual`: the speed in the program on the desk. `inPython`: that program is for MicroPython.
 * `pi`: one of the boards there is a Raspberry Pi.
 */
export function LinkDialog({ usual, inPython, pi, servo, onClose }: { usual: number; inPython: boolean; pi: boolean; servo: boolean; onClose: () => void }) {
  const text = useText();
  const [speed, setSpeed] = useState(usual);
  const [py, setPy] = useState(inPython);
  const box = useRef<HTMLDialogElement>(null);
  useSyncExternalStore(link.subscribe, () => `${link.phase} ${link.trouble}`);
  const { phase, trouble } = link;
  const serial = browserSerial();
  const open = phase === 'waiting' || phase === 'on';
  const ports = usePorts(!open);
  const [chosen, setChosen] = useState('');
  const port = usualPort(ports ?? [], chosen);
  const wasOpen = useRef(open);

  useEffect(() => box.current?.showModal(), []);
  // A browser shows its list of ports only shortly after a click, so this has to be there before.
  useEffect(() => void (py && python()), [py]);
  // The panel under the drawing goes on from here.
  useEffect(() => {
    if (open && !wasOpen.current) box.current?.close();
    wasOpen.current = open;
  }, [open]);

  const lines = LINES.map(([words, ours]) => [words.replace('{}', text(LINK.codeOwn)), ours] as const);
  const connect = async () => {
    if (py) {
      const { PythonTransport } = await python();
      await link.connect(new PythonTransport(installed() ? new PortCable(port) : new UsbTransport(serial!)));
    } else await link.connect(installed() ? new PortTransport(port) : new UsbTransport(serial!), speed);
  };
  const save = () => handOver(new Blob([zip(libraryFiles())], { type: 'application/zip' }), 'CoffLink.zip');
  return (
    <dialog ref={box} className="sheet link-dialog" aria-label={text(LINK.title)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="sheet-body">
        <header>
          <h2>{text(LINK.title)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        <p className="link-intro">
          {text(LINK.intro)} {!py && <strong>{text(LINK.onlyWords)}</strong>}
        </p>
        {pi && <Remark look="caution" icon="warn" words={LINK.notPi} />}
        <p className="note">
          <Icon name="info" />
          <span>{text(LINK.untried)}</span>
        </p>
        <div className="link-kind">
          <span>{text(LINK.kind)}</span>
          <div className="switch" role="group" aria-label={text(LINK.kind)}>
            {[false, true].map((kind) => (
              <button key={String(kind)} type="button" aria-pressed={py === kind} disabled={phase !== 'off'} onClick={() => setPy(kind)}>
                {text(kind ? LINK.kindPython : LINK.kindArduino)}
              </button>
            ))}
          </div>
        </div>
        {py ? (
          <ol className="link-steps">
            <Step title={LINK.pythonCode}>
              <p>{text(LINK.pythonCodeText)}</p>
              <p className="quiet">{text(LINK.pythonBoards)}</p>
            </Step>
            <Step title={LINK.portTitle}>
              <p>{text(installed() ? LINK.pythonPortChoose : LINK.pythonPort)}</p>
              <Remark look="caution" icon="warn" words={LINK.pythonStart} />
            </Step>
          </ol>
        ) : (
          <ol className="link-steps">
            <Step title={LINK.fileTitle}>
              <Button icon="save" label={text(LINK.fileSave)} onClick={save} />
              <p>{text(LINK.fileText)}</p>
              <kbd>{text(LINK.fileMenu)}</kbd>
            </Step>
            <Step title={LINK.codeTitle}>
              <p>{text(LINK.codeText)}</p>
              <div className="link-code">
                <pre tabIndex={0}>
                  {lines.map(([words, ours], i) => (
                    <span key={i} className={ours ? 'new' : ''}>
                      {words || ' '}
                    </span>
                  ))}
                </pre>
                <CopyButton plain label={text(LINK.codeCopy)} words={() => `${lines.map(([words]) => words).join('\n')}\n`} />
              </div>
              <p className="quiet">{text(LINK.codeWait)}</p>
              {servo && <p className="quiet">{text(LINK.codeServo)}</p>}
            </Step>
            <Step title={LINK.portTitle}>
              <p>{text(installed() ? LINK.portChoose : LINK.portText)}</p>
              <Remark look="caution" icon="warn" words={LINK.portStart} />
            </Step>
          </ol>
        )}
        {/* Always in sight: whoever comes back only needs this. */}
        <footer className="link-go">
          {!serial && !installed() ? (
            <Remark look="caution" icon="warn" words={LINK.noSerial} />
          ) : open ? (
            <Remark look="good" icon="good" words={LINK.already} />
          ) : (
            <>
              {trouble && <Remark look="danger" icon="danger" words={trouble === 'board' && link.words.length ? sentences(link.words) : LINK[trouble]} alert />}
              {ports && !ports.some((p) => p.usb) && <Remark look="caution" icon="warn" words={LINK.portNone} />}
              <div className="link-connect">
                {ports && ports.length > 0 && (
                  <label className="link-speed">
                    {text(LINK.port)}
                    <select value={port} onChange={(e) => setChosen(e.target.value)}>
                      {!port && <option value="" />}
                      {ports.map((p) => (
                        <option key={p.path} value={p.path}>
                          {portName(p)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <Button
                  look="main"
                  icon="plug"
                  label={text(phase !== 'opening' ? LINK.connect : installed() || py ? LINK.opening : LINK.choosing)}
                  disabled={(installed() && !port) || phase === 'opening'}
                  onClick={() => void connect()}
                />
                {!py && (
                  <>
                    <Speed now={speed} onChoose={setSpeed} />
                    <span className="quiet">{text(LINK.speedHint)}</span>
                  </>
                )}
              </div>
            </>
          )}
        </footer>
      </div>
    </dialog>
  );
}

const sentences = (words: readonly Text[]): Text => ({ tr: words.map((w) => w.tr).join(' '), en: words.map((w) => w.en).join(' ') });

function Remark({ look, icon, words, alert }: { look: 'caution' | 'danger' | 'good'; icon: IconName; words: Text; alert?: boolean }) {
  const text = useText();
  return (
    <p className={`note ${look}`} {...(alert && { role: 'alert' })}>
      <Icon name={icon} />
      <span>{text(words)}</span>
    </p>
  );
}

/** What the real board does and says, under the drawing. `onSteps`: shows the three steps again. */
export function LinkPane({ id, linked, onSteps, onTake, onShow }: { id: string; linked: Linked; onSteps: () => void; onTake: (entry: Entry) => void; onShow: (targets: Target[]) => void }) {
  const text = useText();
  useSyncExternalStore(link.subscribe, () => link.version);
  const { boards, match } = linked;
  const { phase, reason, silent, board, seeking, speed } = link;
  const waiting = phase === 'waiting' && (reason !== 'text' || seeking);
  return (
    <section className={`link-pane${link.reason === 'text' ? ' plain' : ''}`} aria-label={text(LINK.linked)}>
      <header className={match && !silent ? 'live' : ''}>
        <Icon name="plug" />
        <strong role="status">{waiting ? text(LINK.waiting) : match ? match.item.name : text(LINK.linked)}</strong>
        <Button icon="close" label={text(LINK.leave)} onClick={() => void link.disconnect()} />
      </header>
      <div className="link-state">
        {seeking ? (
          <p role="status">{text(fill(LINK.seeking, String(speed)))}</p>
        ) : phase === 'waiting' ? (
          reason === 'text' ? (
            <>
              <p>{text(LINK.text)}</p>
              <Button icon="book" label={text(LINK.steps)} onClick={onSteps} />
            </>
          ) : reason ? (
            <>
              <Remark look="caution" icon="warn" words={LINK[reason]} alert />
              {reason === 'noise' && <Button look="main" icon="search" label={text(LINK.seek)} onClick={() => void link.seek()} />}
              <Button icon="book" label={text(LINK.steps)} onClick={onSteps} />
            </>
          ) : (
            <p>{text(LINK.waitingText)}</p>
          )
        ) : (
          <>
            {silent && <Remark look="caution" icon="warn" words={link.air ? LINK.silentAir : link.python ? LINK.pythonSilent : LINK.silentText} />}
            {link.empty && <Remark look="caution" icon="warn" words={LINK.pythonEmpty} />}
            <Which id={id} boards={boards} match={match} onTake={onTake} />
            {match && <p className="measured">{text(LINK.measured)}</p>}
            {match && linked.source && <Beside source={linked.source} onShow={onShow} />}
          </>
        )}
        <p className="quiet">{text(LINK.untried)}</p>
      </div>
      {link.air ? <p className="monitor link-air quiet">{text(LINK.airText)}</p> : <Written words={board.text} />}
    </section>
  );
}

/** Lets the person say which board on the desk is meant, or puts it there. Nothing where it is clear. */
function Which({ id, boards, match, onTake }: { id: string; boards: Match[]; match: Match | undefined; onTake: (entry: Entry) => void }) {
  const text = useText();
  const said = link.board.hello?.board ?? '';
  const usual = boardsNamed(said).flatMap((b) => entries.find((e) => e.id === b) ?? [])[0];
  const missing = usual && !boards.some((m) => m.by === 'name');
  if (match && boards.length < 2) return null;
  return (
    <>
      {boards.length > 0 && (
        <>
          <p>
            {match ? text(LINK.which) : text(LINK.whichText)} {!match && <span className="quiet">{said ? text(fill(LINK.says, said)) : text(LINK.unnamed)}</span>}
          </p>
          <div className="link-boards" role="group" aria-label={text(LINK.which)}>
            {boards.map((m, i) => (
              <Button key={m.uid} icon="chip" label={boards.some((o) => o !== m && o.item === m.item) ? `${m.item.name} (${i + 1})` : m.item.name} aria-pressed={m === match} onClick={() => link.choose(chosenAs(id, m.uid))} />
            ))}
          </div>
        </>
      )}
      {!match && missing && (
        <>
          <p>{text(LINK.noBoard)}</p>
          <Button look="main" icon="plus" label={text(fill(LINK.put, usual.name))} onClick={() => onTake(usual)} />
        </>
      )}
      {!match && !usual && !boards.length && <p>{text(LINK.noBoardOther)}</p>}
    </>
  );
}

/** The text of the program on the real board. It comes from outside, so it is only ever shown as text. */
function Written({ words }: { words: string }) {
  const text = useText();
  const [line, setLine] = useState('');
  const paper = useRef<HTMLPreElement>(null);
  const low = useRef(true);
  useEffect(() => {
    const p = paper.current;
    if (p && low.current) p.scrollTop = p.scrollHeight;
  }, [words]);
  return (
    <div className="monitor">
      <header>
        <strong>{text(LINK.monitor)}</strong>
        {!link.python && <Speed now={link.speed} onChoose={(speed) => void link.setSpeed(speed)} />}
        {words && <Button look="plain" icon="trash" label={text(T.monitorClear)} onClick={() => link.clear()} />}
      </header>
      <pre
        ref={paper}
        tabIndex={0}
        aria-label={text(LINK.monitor)}
        onScroll={(e) => {
          const p = e.currentTarget;
          low.current = p.scrollTop + p.clientHeight > p.scrollHeight - 24;
        }}
      >
        {words || <em>{text(LINK.monitorEmpty)}</em>}
      </pre>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          link.send(line);
          setLine('');
        }}
      >
        <input value={line} aria-label={text(T.monitorSend)} placeholder={text(T.monitorSend)} onChange={(e) => setLine(e.target.value)} />
      </form>
    </div>
  );
}
