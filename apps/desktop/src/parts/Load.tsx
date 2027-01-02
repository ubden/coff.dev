import { BoardTrouble, kilobytes, readDrive, saidBy, type Drive, type EspFile, type Step } from '@coff/board-link';
import type { Text } from '@coff/catalog';
import { runsLinux, runsSketches, speaksPython } from '@coff/sketch';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { entries } from 'virtual:catalogue';
import { loadCopies, useCopies, type Copy } from '../board/backups.ts';
import type { Wish } from '../board/door.ts';
import { targetOf } from '../board/idf-build.ts';
import { watchLive } from '../board/live.ts';
import { loading, namedBy, type Job, type Tab } from '../board/loading.ts';
import { endsFor, placesIn, planFor, reachOf } from '../board/pick.ts';
import { meantPlace, type Place } from '../board/places.ts';
import { deskBoards, type DeskBoard } from '../board/program.ts';
import { browserSerial } from '../link.ts';
import { app, useApp, useItem, useText } from '../store.ts';
import '../style-link.css';
import '../style-load.css';
import { FILES } from '../texts-files.ts';
import { fill, LOAD } from '../texts-load.ts';
import { T } from '../texts.ts';
import { Button, CopyButton } from './Button.tsx';
import { packFolder } from './FolderBox.tsx';
import { Icon, type IconName } from './Icon.tsx';
import { Copies, FilesOnBoard, Talk } from './LoadTabs.tsx';

const BOARDS = entries.filter((e) => runsSketches(e) || runsLinux(e)).sort((a, b) => a.name.localeCompare(b.name));
const TABS: readonly [Tab, Text][] = [
  ['load', LOAD.tabLoad],
  ['files', LOAD.tabFiles],
  ['talk', LOAD.tabTalk],
  ['copies', LOAD.tabCopies],
];

export function Remark({ look, icon, words, alert, children }: { look?: 'caution' | 'danger' | 'good'; icon: IconName; words: Text; alert?: boolean; children?: ReactNode }) {
  const text = useText();
  return (
    <div className={`note ${look ?? ''}`} {...(alert && { role: 'alert' })}>
      <Icon name={icon} />
      <div>
        {text(words)}
        {children}
      </div>
    </div>
  );
}

/** Ports and drives of this computer while `on`. A board that is plugged in shows up by itself. */
function usePlaces(on: boolean): { ports: Place[]; drives: Drive[] } {
  const [found, setFound] = useState<{ ports: Place[]; drives: Drive[] }>({ ports: [], drives: [] });
  useEffect(() => {
    if (!on || !loading.lists) return;
    let timer = 0;
    let over = false;
    const look = async () => {
      const now = { ports: await loading.ports().catch(() => []), drives: await loading.drives() };
      if (over) return;
      const words = (f: typeof now) => JSON.stringify([f.ports.map((p) => [p.key, p.name]), f.drives]);
      setFound((before) => (words(before) === words(now) ? before : now));
      timer = window.setTimeout(look, 1500);
    };
    void look();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [on]);
  return found;
}

/** Everything between a program and a real board: what is on it, what goes onto it, its files and its terminal. */
export function LoadWindow({ wish, onClose }: { wish: Wish; onClose: () => void }) {
  const text = useText();
  useSyncExternalStore(loading.subscribe, () => loading.version);
  const project = useApp((s) => s.history.now);
  const items = useApp((s) => s.items);
  const desk = useMemo(() => deskBoards(project, items), [project, items]);
  // `desk` and the uid of a board there, or its id in the catalogue.
  const [chosen, setChosen] = useState(() => {
    const first = desk.find((b) => b.uid === wish.uid) ?? desk.find((b) => !b.linux) ?? desk[0];
    return first ? `desk ${first.uid}` : '';
  });
  /** A copy on its way back. Its board has to be chosen first. */
  const [back, setBack] = useState<Copy | undefined>();
  const box = useRef<HTMLDialogElement>(null);
  const { tab, job, place } = loading;
  const places = usePlaces(!job);

  const mine = desk.find((b) => `desk ${b.uid}` === chosen);
  const id = mine?.id ?? (chosen.startsWith('desk ') ? '' : chosen);
  const item = useItem(id || undefined);
  const linux = !!item && runsLinux(item);
  const python = loading.brought?.files ?? mine?.python;

  useEffect(() => {
    box.current?.showModal();
    loading.show('load');
    void loadCopies();
  }, []);
  // A page that is closed leaves the board in order as far as it can.
  useEffect(() => {
    const leave = () => void loading.hide();
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, []);
  useEffect(() => {
    if (!item || linux) loading.setTarget(undefined);
    else loading.setTarget({ id: item.id, name: item.name, chip: item.chip ?? '', speaks: speaksPython(item), uid: mine?.uid }, mine && !mine.python ? 'file' : 'python');
  }, [item, linux, mine?.uid, !!mine?.python]);
  useEffect(() => {
    if (!back || item?.id !== back.id) return;
    loading.bring(back);
    setBack(undefined);
  }, [back, item]);

  const { ports, drives } = places;
  const before = useRef<string[]>([]);
  const fitting = drives.filter((d) => loading.way.kind === 'drive' && readDrive(d.info)?.takes === loading.way.takes);
  useEffect(() => {
    if (!loading.lists || job) return;
    loading.setPlace(meantPlace(ports, before.current, place, loading.settled, (p) => !!id && namedBy(p.usb) === id), true);
    before.current = ports.map((p) => p.key);
    if (loading.drive && !drives.some((d) => d.path === loading.drive)) loading.setDrive(undefined);
  }, [ports, drives, job, place, id]);
  // Nobody has to choose what the port says for sure.
  const named = namedBy(place?.usb);
  useEffect(() => {
    if (!chosen && named && entries.some((e) => e.id === named)) setChosen(named);
  }, [chosen, named]);

  // Buttons are switched off while something goes on, and the keyboard would fall out of the window with them.
  // It waits beside the stop button, and not on it: a key that is held down would stop the work at once.
  const pressed = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const rest = () => box.current?.querySelector<HTMLElement>('.load-now') ?? document.getElementById('load-pane');
    const lost = () => !document.activeElement || document.activeElement === document.body || document.activeElement.matches(':disabled, .load-now, #load-pane');
    if (job) {
      pressed.current = document.activeElement as HTMLElement | null;
      if (lost()) rest()?.focus();
    } else if (pressed.current && lost()) (pressed.current.isConnected && !pressed.current.matches(':disabled') ? pressed.current : rest())?.focus();
  }, [!!job]);

  const close = () => {
    if (!loading.job || loading.running) box.current?.close();
  };
  const live = () => {
    // The desk needs the port that this window may hold.
    box.current?.close();
    void watchLive(mine?.uid, item?.id, loading.kind === 'python');
  };
  const locked = !!job && !loading.running;
  useEffect(() => {
    if (!locked) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [locked]);
  return (
    <dialog
      ref={box}
      className="sheet load"
      aria-label={text(LOAD.title)}
      // Half a program is worth nothing. Whoever wants to end the writing presses stop.
      onCancel={(e) => e.target === box.current && locked && e.preventDefault()}
      onClose={(e) => {
        if (e.target !== box.current) return;
        // Some browsers let a second Escape through.
        if (loading.job && !loading.running) return box.current.showModal();
        void loading.hide();
        onClose();
      }}
      onClick={(e) => e.target === box.current && close()}
      // A file that misses the right spot must not open in the browser and take the page away.
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (!job && tab === 'load' && loading.target && loading.kind === 'file' && loading.way.kind !== 'none') void loading.pickFiles([...e.dataTransfer.files]);
      }}
    >
      <div className="sheet-body">
        <header>
          <h2>{text(LOAD.title)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} disabled={locked} onClick={close} />
        </header>
        <div className="tabs" role="tablist" aria-label={text(LOAD.title)}>
          {TABS.map(([name, label], i) => (
            <button
              key={name}
              type="button"
              role="tab"
              id={`load-${name}`}
              aria-selected={tab === name}
              aria-controls="load-pane"
              tabIndex={tab === name ? 0 : -1}
              onClick={() => loading.setTab(name)}
              onKeyDown={(e) => {
                const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
                if (!step) return;
                const next = TABS[(i + step + TABS.length) % TABS.length]![0];
                loading.setTab(next);
                document.getElementById(`load-${next}`)?.focus();
              }}
            >
              {text(label)}
            </button>
          ))}
        </div>
        <div id="load-pane" role="tabpanel" tabIndex={-1} aria-labelledby={`load-${tab}`}>
          {tab === 'load' && (
            <>
              <p className="quiet load-untried">{text(LOAD.untried)}</p>
              <ol className="link-steps">
                <StepBoard desk={desk} chosen={chosen} onChoose={setChosen} linux={linux} places={{ ports, drives: fitting }} python={python} what={wish.what} />
                {loading.target && !linux && (loading.target.speaks || loading.way.kind !== 'none') && <StepWhat mine={mine} python={python} />}
                {loading.target && !linux && <StepWrite python={python} what={wish.what} />}
              </ol>
              {!linux && (
                <div className="load-live">
                  <Button icon="wire" label={text(LOAD.live)} disabled={!!job} onClick={live} />
                  <p className="quiet">{text(LOAD.liveHint)}</p>
                </div>
              )}
            </>
          )}
          {tab === 'files' && <FilesOnBoard python={python} own={mine?.python} />}
          {tab === 'talk' && <Talk python={python} />}
          {tab === 'copies' && <Copies onBring={(copy) => (id !== copy.id && setChosen(copy.id), setBack(copy))} />}
        </div>
        <Now />
      </div>
    </dialog>
  );
}

/** What is going on, how it ended, and what to do when it went wrong. Always in sight. */
function Now() {
  const text = useText();
  const { job, trouble, done, question } = loading;
  if (!job && !trouble && !done && !question) return null;
  return (
    <footer className="load-now" tabIndex={-1}>
      {job && <Working job={job} />}
      {loading.again && (
        <Remark look="caution" icon="warn" words={LOAD.chooseAgain} alert>
          <Button look="main" icon="plug" label={text(LOAD.portChoose)} onClick={() => void loading.choose()} />
        </Remark>
      )}
      {question && (
        <Remark look="caution" icon="warn" words={question.words[0]!} alert>
          {question.words.slice(1).map((w) => (
            <p key={w.en}>{text(w)}</p>
          ))}
          <div className="actions">
            <Button look="main" label={text(LOAD.goOn)} onClick={question.go} />
          </div>
        </Remark>
      )}
      {trouble && <Trouble trouble={trouble} />}
      {done && (
        <div role="status">
          <Remark look="good" icon="good" words={done}>
            {loading.python && loading.tab !== 'talk' && (
              <div className="actions">
                <Button icon="code" label={text(LOAD.openTalk)} onClick={() => loading.setTab('talk')} />
              </div>
            )}
          </Remark>
        </div>
      )}
    </footer>
  );
}

function Trouble({ trouble }: { trouble: BoardTrouble }) {
  const text = useText();
  if (trouble.kind === 'stopped' && !trouble.half) return <Remark icon="info" words={trouble.text} />;
  return (
    <Remark look="danger" icon="danger" words={trouble.text} alert>
      {trouble.half && <p>{text(LOAD.half)}</p>}
      {trouble.todo && <p>{text(trouble.todo)}</p>}
      {trouble.said && (
        <figure className="load-said">
          <figcaption>{text(LOAD.said)}</figcaption>
          <pre tabIndex={0}>{trouble.said}</pre>
        </figure>
      )}
    </Remark>
  );
}

/** Milliseconds before a guess about the rest is worth something. */
const GUESS = 3000;
function timeLeft({ step, since }: Job): Text | undefined {
  const gone = performance.now() - since;
  if (!step?.all || gone < GUESS || step.done < step.all * 0.03) return undefined;
  const left = (gone / step.done) * (step.all - step.done) / 1000;
  const many = left < 90 ? fill(LOAD.seconds, Math.max(1, Math.round(left / 5) * 5)) : fill(LOAD.minutes, Math.round(left / 60));
  return { tr: LOAD.left.tr.replace('{}', many.tr), en: LOAD.left.en.replace('{}', many.en) };
}

function Working({ job }: { job: Job }) {
  const text = useText();
  const { step, doing, endless } = job;
  const words: Text = endless || !step ? doing : LOAD.steps[step.doing as Step['doing']];
  const left = endless ? undefined : timeLeft(job);
  const share = !endless && step?.all ? Math.floor((step.done / step.all) * 100) : undefined;
  return (
    <div className="load-job">
      <div>
        <strong role="status">{text(words)}</strong>
        <span className="quiet">{[share !== undefined && `%${share}`.replace(/^%(\d+)$/, text({ tr: '%$1', en: '$1%' })), left && text(left)].filter(Boolean).join(' · ')}</span>
      </div>
      <Button icon="stop" label={text(LOAD.stop)} onClick={() => loading.stop()} />
      {!loading.running && <progress aria-label={text(words)} {...(share === undefined ? {} : { value: share, max: 100 })} />}
      {(step?.doing === 'write' || step?.doing === 'erase') && !endless && <span className="quiet">{text(LOAD.pull)}</span>}
    </div>
  );
}

/** Which board, and behind which port. */
function StepBoard({ desk, chosen, onChoose, linux, places, python, what }: { desk: DeskBoard[]; chosen: string; onChoose: (chosen: string) => void; linux: boolean; places: { ports: Place[]; drives: Drive[] }; python: EspFile[] | undefined; what: Wish['what'] }) {
  const text = useText();
  const { target, place, way, kind, job, seen, fits } = loading;
  const [kept, setKept] = useState<Uint8Array | undefined>();
  const serial = browserSerial();
  const reaches = loading.lists || !!serial;
  const named = namedBy(place?.usb);
  const { ports, drives } = places;
  const now = loading.drive && drives.some((d) => d.path === loading.drive) ? `drive ${loading.drive}` : drives.length && (!place || loading.way.kind === 'drive') && kind === 'file' ? `drive ${drives[0]!.path}` : (place?.key ?? '');
  const ready = !!target && !job && (now !== '' || !!place);
  const isDesk = desk.length > 0;
  const options = (
    <>
      {BOARDS.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </>
  );
  return (
    <li>
      <div>
        <h3>{text(LOAD.stepBoard)}</h3>
        <div className="load-fields">
          <label className="field">
            <span>{text(LOAD.board)}</span>
            <select value={chosen} disabled={!!job} onChange={(e) => onChoose(e.target.value)}>
              {!chosen && <option value="">{text(LOAD.chooseBoard)}</option>}
              {isDesk ? (
                <>
                  <optgroup label={text(LOAD.onDesk)}>
                    {desk.map((b, i) => (
                      <option key={b.uid} value={`desk ${b.uid}`}>
                        {desk.some((o) => o !== b && o.id === b.id) ? `${b.name} (${i + 1})` : b.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={text(LOAD.allBoards)}>{options}</optgroup>
                </>
              ) : (
                options
              )}
            </select>
          </label>
          {!linux && loading.lists && (ports.length > 0 || drives.length > 0) && (
            <label className="field">
              <span>{text(LOAD.port)}</span>
              <select
                value={now}
                disabled={!!job}
                onChange={(e) => {
                  const { value } = e.target;
                  if (value.startsWith('drive ')) loading.setDrive(value.slice(6));
                  else {
                    loading.setDrive(undefined);
                    loading.setPlace(ports.find((p) => p.key === value));
                  }
                }}
              >
                {!now && <option value="" />}
                {drives.map((d) => (
                  <option key={d.path} value={`drive ${d.path}`}>
                    {`${readDrive(d.info)?.name ?? ''} (${text(LOAD.drive)} ${d.path})`}
                  </option>
                ))}
                {ports.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!linux && !loading.lists && serial && (
            <div className="field">
              <span>{text(LOAD.port)}</span>
              <div className="load-port">
                {place && <strong>{place.name}</strong>}
                <Button icon="plug" label={text(place ? LOAD.portOther : LOAD.portChoose)} disabled={!!job} onClick={() => void loading.choose()} />
              </div>
            </div>
          )}
        </div>
        {linux && <Remark icon="info" words={LOAD.linux} />}
        {!linux && !reaches && <Remark look="caution" icon="warn" words={LOAD.noSerial} />}
        {!linux && loading.lists && !loading.done && !ports.some((p) => p.usb) && !drives.length && (
          <Remark look="caution" icon="warn" words={LOAD.portNone}>
            <p>{text(LOAD.portDriver)}</p>
          </Remark>
        )}
        {target && place && fits === false && <Remark look="danger" icon="danger" words={fill(LOAD.differs, entries.find((e) => e.id === named)?.name ?? text(fill(LOAD.makerOnly, (place.usb && saidBy(place.usb).maker) ?? place.name)), target.name)} />}
        {target && place && fits && <p className="load-fits">{text(LOAD.fits)}</p>}
        {target && place && fits === undefined && way.kind !== 'none' && <p className="quiet">{text(LOAD.unsure)}</p>}
        {target && way.kind === 'none' && !target.speaks && <Remark look="caution" icon="warn" words={LOAD.noWay} />}
        {target && reaches && (
          <>
            {!loading.python && <p className="quiet">{text(kind === 'python' ? LOAD.startsPython : LOAD.starts)}</p>}
            <div className="actions">
              <Button look={!seen && !loading.picked && (kind === 'python' || what === 'look') ? 'main' : 'soft'} icon="search" label={text(kind === 'python' ? (loading.python ? (python ? LOAD.connectAgain : LOAD.lookAgain) : LOAD.connect) : seen ? LOAD.lookAgain : LOAD.look)} disabled={!ready} onClick={() => void loading.look(python)} />
              {!ready && !job && <span className="quiet">{text(LOAD.noPlace)}</span>}
            </div>
          </>
        )}
        {seen && (
          <section className="load-seen" aria-label={text(LOAD.seen)}>
            <h4>{text(LOAD.seen)}</h4>
            <dl>
              {seen.rows.map(({ label, value }, i) => (
                <div key={i}>
                  <dt>{text(label)}</dt>
                  <dd>{text(value)}</dd>
                </div>
              ))}
            </dl>
            {seen.image && seen.image.length > 0 && target && (
              <Button icon="save" label={text(kept === seen.image ? LOAD.keptNow : LOAD.keepNow)} disabled={!!job || kept === seen.image} onClick={() => (setKept(seen.image), void loading.keepSeen())} />
            )}
            {seen.words.length > 0 && (
              <details>
                <summary>{text(LOAD.words)}</summary>
                <p className="quiet">{text(LOAD.wordsHint)}</p>
                <ul className="load-words">
                  {seen.words.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </div>
    </li>
  );
}

/** The program: files of the project, or a file that was built somewhere else. */
function StepWhat({ mine, python }: { mine: DeskBoard | undefined; python: EspFile[] | undefined }) {
  const text = useText();
  const { target, way, kind, compared, job } = loading;
  const ends = endsFor(way);
  const state = (name: string) => compared?.find((c) => c.name === name)?.state;
  return (
    <li>
      <div>
        <h3>{text(LOAD.stepWhat)}</h3>
        {target!.speaks && way.kind !== 'none' && (
          <div className="switch load-kind" role="group" aria-label={text(LOAD.stepWhat)}>
            {(['python', 'file'] as const).map((k) => (
              <button key={k} type="button" aria-pressed={kind === k} disabled={!!job} onClick={() => loading.setKind(k)}>
                {text(k === 'python' ? LOAD.kindPython : fill(LOAD.kindFile, ends))}
              </button>
            ))}
          </div>
        )}
        {kind === 'python' ? (
          <>
            {loading.brought && (
              <div className="load-from">
                <span>{text(fill(LOAD.fromCopy, loading.brought.name))}</span>
                <Button icon="undo" label={text(LOAD.useProject)} disabled={!!job} onClick={() => loading.dropBrought(mine?.python)} />
              </div>
            )}
            {python ? (
              <ul className="load-files">
                {python.map((f) => (
                  <li key={f.name}>
                    <Icon name="code" />
                    <span>{f.name}</span>
                    <small>{text(kilobytes(f.data.length))}</small>
                    {state(f.name) && <em className={state(f.name)}>{text({ new: LOAD.stateNew, changed: LOAD.stateChanged, same: LOAD.stateSame }[state(f.name)!])}</em>}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{text(mine ? LOAD.noPython : LOAD.noProject)}</p>
            )}
            {loading.missing.length > 0 && <Remark look="caution" icon="warn" words={{ tr: fill(LOAD.missing, loading.missing.join(', '), loading.missing[0]!).tr, en: fill(LOAD.missing, loading.missing.join(', '), loading.missing[0]!).en }} />}
            {!loading.python && <p className="quiet">{text(ends ? fill(LOAD.needsPython, ends) : LOAD.needsPythonBare)}</p>}
          </>
        ) : (
          way.kind !== 'none' && <PickFile ends={ends} mine={mine} />
        )}
      </div>
    </li>
  );
}

function PickFile({ ends, mine }: { ends: string; mine: DeskBoard | undefined }) {
  const text = useText();
  const { picked, job, way, target } = loading;
  const input = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const many = way.kind === 'esp';
  /** ESP-IDF leaves its files in a folder, with a list of their places. */
  const idf = way.kind === 'esp' && way.chip !== 'ESP8266' && (!mine || mine.idf !== undefined);
  const microbit = way.kind === 'drive' && way.takes === '.hex';
  const code = mine && app().history.now.items.find((i) => i.uid === mine.uid)?.code;
  const last = way.kind === 'avr' ? LOAD.how3hex : way.kind === 'esp' ? (way.chip === 'ESP8266' ? LOAD.how3bin8266 : LOAD.how3bin) : LOAD.how3uf2;
  return (
    <div className="load-pick">
      {!microbit && <p>{text(mine?.built ? LOAD.builtHere : mine?.idf !== undefined ? LOAD.cannotBuildIdf : LOAD.cannotBuild)}</p>}
      {mine?.built?.eeprom && <Remark look="caution" icon="warn" words={LOAD.noEeprom} />}
      <div className="actions">
        {mine?.built && <Button look={picked ? 'soft' : 'main'} icon="code" label={text(LOAD.takeDesk)} disabled={!!job} onClick={() => loading.pick([mine.built!.file])} />}
        {mine?.idf !== undefined && <Button look={picked ? 'soft' : 'main'} icon="open" label={text(LOAD.pickBuild)} disabled={!!job} onClick={() => folder.current?.click()} />}
        <Button look={picked || mine?.built || mine?.idf !== undefined ? 'soft' : 'main'} icon="open" label={text(picked ? LOAD.pickOther : fill(LOAD.pick, ends))} disabled={!!job} onClick={() => input.current?.click()} />
        {idf && !mine && <Button look="soft" icon="open" label={text(LOAD.pickBuild)} disabled={!!job} onClick={() => folder.current?.click()} />}
        {!picked && <span className="quiet">{text(LOAD.pickDrop)}</span>}
      </div>
      <input
        ref={input}
        type="file"
        accept={ends}
        multiple={many}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          void loading.pickFiles(files);
        }}
      />
      {idf && (
        <input
          ref={folder}
          type="file"
          webkitdirectory=""
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void loading.pickBuild(files);
          }}
        />
      )}
      {picked && (
        <p className="load-picked">
          <Icon name="good" />
          <span>
            <strong>{picked.names.join(', ')}</strong> {picked.says.map(text).join(', ')}
          </span>
        </p>
      )}
      {picked?.warns.map((w) => (
        <Remark key={w.en} look="caution" icon="warn" words={w} />
      ))}
      {picked?.kind === 'esp' && way.kind === 'esp' && (picked.files.length > 1 || planFor(picked, way.chip).trouble || Object.keys(picked.at).length > 0) && (
        <table className="load-places">
          <thead>
            <tr>
              <th>{text(LOAD.file)}</th>
              <th>{text(LOAD.address)}</th>
            </tr>
          </thead>
          <tbody>
            {placesIn(picked, way.chip).map((f) => (
              <tr key={f.name}>
                <td>
                  {f.name} <small>{text(f.kind)}</small>
                </td>
                <td>
                  <Address key={f.at} name={f.name} at={f.at} disabled={!!job} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {microbit ? (
        <p className="quiet">{text(LOAD.microbitHow)}</p>
      ) : mine?.idf !== undefined && way.kind === 'esp' ? (
        <HowIdf folder={mine.idf} chip={way.chip} />
      ) : (
        <details className="load-how">
          <summary>{text(LOAD.how)}</summary>
          <ol>
            <li>{text(fill(LOAD.how1, target!.name))}</li>
            <li>{text(LOAD.how2)}</li>
            <li>{text({ tr: fill(LOAD.how3, last.tr).tr, en: fill(LOAD.how3, last.en).en })}</li>
          </ol>
          {code && !mine.python && !mine.built && <CopyButton label={text(LOAD.copyCode)} words={() => code} />}
        </details>
      )}
    </div>
  );
}

/** The way from the program on the desk to the files that ESP-IDF builds. */
function HowIdf({ folder, chip }: { folder: string; chip: string }) {
  const text = useText();
  const project = useApp((s) => s.history.now);
  const items = useApp((s) => s.items);
  const line = (words: Text, command: string) => {
    const [before, after] = text(words).split('{}');
    return (
      <li>
        {before}
        <code>{command}</code>
        {after}
      </li>
    );
  };
  return (
    <details className="load-how">
      <summary>{text(LOAD.howIdf)}</summary>
      <ol>
        {line(LOAD.howIdf1, folder)}
        {line(LOAD.howIdf2, `idf.py set-target ${targetOf(chip)}`)}
        {line(LOAD.howIdf3, 'idf.py build')}
        <li>{text(LOAD.howIdf4)}</li>
      </ol>
      <Button icon="save" label={text(FILES.saveZip)} onClick={() => packFolder(project, items, project.name || text(T.untitled))} />
    </details>
  );
}

/** Where a file belongs in the memory of an ESP32, as people write it: `0x10000`. */
function Address({ name, at, disabled }: { name: string; at: string; disabled: boolean }) {
  const text = useText();
  const [words, setWords] = useState(at);
  const done = () => {
    const typed = words.trim();
    const n = /^(0x[\da-f]{1,8}|\d{1,10})$/i.test(typed) ? Number(typed) : undefined;
    // What is no number does not stay there, as if the file went to it.
    if (typed && n === undefined) setWords(at);
    else if (typed !== at) loading.setAt(name, n);
  };
  return <input value={words} size={10} spellCheck={false} placeholder="0x10000" disabled={disabled} aria-label={text(fill(LOAD.addressOf, name))} onChange={(e) => setWords(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && done()} />;
}

/** What gets lost, the copy, and the button that begins. */
function StepWrite({ python, what }: { python: EspFile[] | undefined; what: Wish['what'] }) {
  const text = useText();
  const { kind, way, picked, compared, job, place } = loading;
  const plan = picked?.kind === 'esp' && way.kind === 'esp' ? planFor(picked, way.chip) : undefined;
  if (kind === 'python') {
    if (!python || !compared) return null;
    const changed = compared.filter((c) => c.state === 'changed').map((c) => c.name);
    const same = compared.every((c) => c.state === 'same');
    const others = python.some((f) => f.name !== 'main.py');
    return (
      <li>
        <div>
          <h3>{text(LOAD.stepWrite)}</h3>
          {same ? <p>{text(LOAD.allSame)}</p> : changed.length ? <Remark look="caution" icon="warn" words={fill(LOAD.lostFiles, changed.join(', '))} /> : <p>{text(LOAD.lostNothing)}</p>}
          {changed.length > 0 && <Keep />}
          <div className="load-choices">
            <div>
              <Button look={what === 'once' ? 'soft' : 'main'} icon={same ? 'turn' : 'load'} label={text(same ? LOAD.talkRestart : LOAD.saveMain)} disabled={!!job} onClick={() => void (same ? loading.restart() : loading.saveFiles(python))} />
              <p className="quiet">{text(same ? LOAD.restartHint : LOAD.saveMainHint)}</p>
            </div>
            {python.some((f) => f.name === 'main.py') && (
              <div>
                <Button look={what === 'once' ? 'main' : 'soft'} icon="play" label={text(LOAD.once)} disabled={!!job} onClick={() => void loading.runOnce(python)} />
                <p className="quiet">{text(others ? LOAD.onceFiles : LOAD.onceHint)}</p>
              </div>
            )}
          </div>
        </div>
      </li>
    );
  }
  if (!picked || way.kind === 'none') return null;
  const byHand = way.kind === 'drive' && !loading.lists;
  if (byHand) return <ByHand name={picked.names[0]!} pico={way.takes === '.uf2'} board={way.chip} />;
  const whole = plan?.plan?.pieces.some((p) => p.kind === 'whole' || p.kind === 'firmware') ? plan.plan : undefined;
  return (
    <li>
      <div>
        <h3>{text(LOAD.stepWrite)}</h3>
        {plan?.trouble ? (
          <Remark look="danger" icon="danger" words={plan.trouble.text}>{plan.trouble.todo && <p>{text(plan.trouble.todo)}</p>}</Remark>
        ) : (
          <>
            <Remark look="caution" icon="warn" words={whole ? { tr: fill(LOAD.lostWhole, kilobytes(reachOf(whole)).tr).tr, en: fill(LOAD.lostWhole, kilobytes(reachOf(whole)).en).en } : LOAD.lost} />
            {way.kind === 'drive' ? <p className="quiet">{text(LOAD.keepNotDrive)}</p> : way.kind === 'esp' && way.chip === 'ESP8266' ? <p className="quiet">{text(LOAD.keepNot)}</p> : <Keep slow={way.kind === 'esp'} />}
            <div className="actions">
              <Button look="main" icon="load" label={text(LOAD.write)} disabled={!!job || (way.kind !== 'drive' && !place)} onClick={() => void loading.write()} />
              {way.kind !== 'drive' && !place && <span className="quiet">{text(LOAD.noPlace)}</span>}
            </div>
          </>
        )}
      </div>
    </li>
  );
}

export function Keep({ slow }: { slow?: boolean }) {
  const text = useText();
  const { lasting } = useCopies();
  return (
    <label className="load-keep">
      <input type="checkbox" checked={loading.keep} disabled={!!loading.job} onChange={(e) => loading.setKeep(e.target.checked)} />
      <span>
        {text(LOAD.keep)}
        <small>
          {text(lasting ? LOAD.keepHint : LOAD.copiesLost)}
          {slow && ` ${text(LOAD.keepSlow)}`}
        </small>
      </span>
    </label>
  );
}

/** A browser cannot write to a drive. The person can. */
function ByHand({ name, pico, board }: { name: string; pico: boolean; board: string }) {
  const text = useText();
  const steps = pico ? [LOAD.copyPico1, fill(LOAD.copyPico2, board === 'RP2350' ? 'RP2350' : 'RPI-RP2', name), LOAD.copyPico3] : [LOAD.copyBit1, fill(LOAD.copyBit2, name), LOAD.copyBit3];
  return (
    <li>
      <div>
        <h3>{text(LOAD.copyTitle)}</h3>
        <Remark look="caution" icon="warn" words={LOAD.lost} />
        <p>{text(LOAD.copyWhy)}</p>
        <ol className="load-hand">
          {steps.map((s) => (
            <li key={s.en}>{text(s)}</li>
          ))}
        </ol>
      </div>
    </li>
  );
}
