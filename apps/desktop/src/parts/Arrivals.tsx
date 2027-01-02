import '../style-share.css';
import type { Lang, Text } from '@coff/catalog';
import { BrokenChip, hasProgram, nameOf, testFolder, zip, type Project, type Scenario } from '@coff/project';
import { Trial } from '@coff/sketch';
import { useEffect, useRef, useState } from 'react';
import { closeAddress, showReport, useArrivals, type Report } from '../arrivals.ts';
import { fetchArrival, NoArrival, readAddress, type Address, type Arrival } from '../arrive.ts';
import { fileName } from '../files.ts';
import { handOver } from '../save.ts';
import { app, openArrival, say, useApp, useText } from '../store.ts';
import { counted, SHARE } from '../texts-share.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** The windows of projects that come in from other places. */
export function Arrivals() {
  const { address, report } = useArrivals();
  const id = useApp((s) => s.id);
  const route = useApp((s) => s.route);
  if (address) return <AddressDialog key={address.words} {...address} />;
  // Somebody may have opened another project in the meantime.
  return report && report.id === id && route.screen === 'desk' ? <ReportDialog key={report.id} {...report} /> : null;
}

/** Asks for an address, says what is there, and opens it only when the person wants that. */
function AddressDialog({ words, asked }: { words: string; asked: boolean }) {
  const text = useText();
  const box = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState(words);
  const [wrong, setWrong] = useState<Text | null>(null);
  const [work, setWork] = useState<AbortController | null>(null);
  const [found, setFound] = useState<{ address: Address; arrival: Arrival } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // The window would give the cursor to its first button.
  useEffect(() => (box.current?.showModal(), field.current?.focus()), []);
  useEffect(() => () => work?.abort(), [work]);

  const look = async () => {
    const address = readAddress(typed);
    if ('wrong' in address) return setWrong(address.wrong);
    const stop = new AbortController();
    setWrong(null);
    setWork(stop);
    try {
      setFound({ address, arrival: await fetchArrival(address, stop.signal) });
    } catch (e) {
      if (!stop.signal.aborted) setWrong(e instanceof NoArrival ? e.text : SHARE.noProject);
    }
    setWork(null);
  };
  const open = async () => {
    if (!found) return;
    closeAddress();
    try {
      await openArrival(found.arrival);
    } catch (e) {
      say(e instanceof BrokenChip ? e.words() : T.badFile);
    }
  };
  const size = found && sizeOf(found.arrival);
  const checked = readAddress(typed);

  return (
    <dialog ref={box} className="sheet share" aria-label={text(SHARE.addressTitle)} onClose={closeAddress}>
      <form
        className="sheet-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (found) void open();
          else if (!work) void look();
        }}
      >
        <header>
          <h2>{text(SHARE.addressTitle)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        {asked && !found && <p>{text(SHARE.asked)}</p>}
        <label className="share-field">
          <span>{text(SHARE.address)}</span>
          <input ref={field} type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://" value={typed} readOnly={!!work} onChange={(e) => (setTyped(e.target.value), setWrong(null), setFound(null))} />
        </label>
        {!found && <p className="quiet">{text(SHARE.addressHint)}</p>}
        {!('wrong' in checked) && (
          <p className="share-from">
            <span className="quiet">{text(SHARE.comesFrom)}</span> <strong>{checked.host}</strong>
          </p>
        )}
        {wrong && (
          <p className="note caution" role="alert">
            <Icon name="warn" />
            {text(wrong)}
          </p>
        )}
        {found && size && (
          <div className="share-found" role="status">
            <strong>{found.arrival.project?.name || found.arrival.name || text(T.untitled)}</strong>
            <span>{[counted(size.parts, SHARE.partsIn), counted(size.wires, SHARE.wiresIn), counted(size.programs, SHARE.programsIn)].map(text).join(' · ')}</span>
            <p className="quiet">{text(SHARE.safe)}</p>
          </div>
        )}
        <div className="actions">
          {found ? <button className="button main">{text(SHARE.openIt)}</button> : work ? <Button icon="stop" label={text(SHARE.stop)} onClick={() => work.abort()} /> : <button className="button main">{text(SHARE.look)}</button>}
          {work && <span role="status">{text(SHARE.looking)}</span>}
          {!work && <Button label={text(SHARE.leave)} onClick={() => box.current?.close()} />}
        </div>
      </form>
    </dialog>
  );
}

function sizeOf({ project, folder }: Arrival): { parts: number; wires: number; programs: number } {
  if (project) return { parts: project.items.length, wires: project.wires.length, programs: project.items.filter(hasProgram).length };
  return { parts: folder?.diagram.parts.length ?? 0, wires: folder?.diagram.connections?.length ?? 0, programs: folder?.texts.filter((f) => /\.ino$|(^|\/)main\.(py|cpp)$/i.test(f.name)).length ?? 0 };
}

/** Says what came along from Wokwi, what did not, and what one can do about it. */
function ReportDialog({ brought }: Report) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const items = useApp((s) => s.items);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => box.current?.showModal(), []);
  const { project, unknown, lost, notes, libraries, scenarios, programs } = brought;
  const state = { built: SHARE.built, own: SHARE.own, missing: SHARE.missing, silent: SHARE.silent };
  return (
    <dialog ref={box} className="sheet share" aria-label={text(SHARE.broughtTitle)} onClose={() => showReport(null)} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="sheet-body">
        <header>
          <h2>{text(SHARE.broughtTitle)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        {(unknown.length > 0 || lost > 0) && (
          <section>
            <h3>{text(unknown.length ? SHARE.unknown : SHARE.leftOut)}</h3>
            {unknown.length > 0 && <p className="share-names">{unknown.map((u) => <code key={u}>{u.replace(/^(wokwi|board)-/, '')}</code>)}</p>}
            {lost > 0 && <p className="quiet">{text(counted(lost, unknown.length ? SHARE.lost : SHARE.lostPin))}</p>}
          </section>
        )}
        {notes.length > 0 && (
          <section>
            <h3>{text(SHARE.know)}</h3>
            <ul className="share-notes">
              {notes.map((n) => (
                <li key={n.en}>{text(n)}</li>
              ))}
            </ul>
          </section>
        )}
        {programs.size > 1 && (
          <section>
            <h3>{text(SHARE.programs)}</h3>
            <dl className="share-list">
              {[...programs].map(([uid, path]) => (
                <div key={uid}>
                  <dt>{boardName(project, uid, items, lang)}</dt>
                  <dd>
                    <code>{path}</code>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {libraries.length > 0 && (
          <section>
            <h3>{text(SHARE.libraries)}</h3>
            <dl className="share-list">
              {libraries.map((l) => (
                <div key={l.name} className={l.state === 'missing' ? 'caution' : undefined}>
                  <dt>{l.name}</dt>
                  <dd>
                    {text(state[l.state])}
                    {l.instead && <span className="quiet">{text(l.instead)}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {scenarios.length > 0 && <Scenarios project={project} scenarios={scenarios} />}
        <div className="actions">
          <Button look="main" label={text(SHARE.goOn)} onClick={() => box.current?.close()} />
        </div>
      </div>
    </dialog>
  );
}

function boardName(project: Project, uid: string, items: ReturnType<typeof app>['items'], lang: Lang): string {
  const placed = project.items.find((i) => i.uid === uid);
  const item = placed && items.get(placed.item);
  return item ? nameOf(placed, item)[lang] : uid;
}

/** Milliseconds that a test may take on this computer. */
const PATIENCE = 60_000;

/** Tests that came along can be tried here, and go out in a folder for git. */
function Scenarios({ project, scenarios }: { project: Project; scenarios: readonly Scenario[] }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const [results, setResults] = useState<Record<string, string[] | 'working'>>({});
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const go = async (s: Scenario) => {
    const tell = (result: string[] | 'working') => setResults((r) => ({ ...r, [s.file]: result }));
    // One step after the other with a breath between them, so that the window stays alive.
    const breath = () => new Promise((done) => setTimeout(done, 30));
    tell('working');
    await breath();
    const trial = new Trial({ project }, app().items, lang, { patience: PATIENCE });
    for (const [i, check] of s.checks.entries()) {
      if (gone.current) return;
      trial.check(check, text({ tr: `adım ${s.places[i]}`, en: `step ${s.places[i]}` }));
      if (trial.late) return tell([SHARE.late[lang]]);
      await breath();
    }
    tell(trial.problems);
  };
  const save = () => {
    const { items, history } = app();
    const files = testFolder(history.now, (id) => items.get(id), scenarios.filter((s) => s.checks.length));
    handOver(new Blob([zip(files)], { type: 'application/zip' }), `${fileName(history.now.name || text(T.untitled))}.zip`);
  };
  return (
    <section>
      <h3>{text(SHARE.tests)}</h3>
      <p className="quiet">{text(SHARE.testsText)}</p>
      <ul className="share-tests">
        {scenarios.map((s) => {
          const result = results[s.file];
          return (
            <li key={s.file}>
              <strong>{s.name || s.file}</strong>
              {!s.checks.length ? null : result === undefined || result === 'working' ? (
                <Button icon="play" label={text(result ? SHARE.trying : SHARE.tryIt)} disabled={!!result} onClick={() => void go(s)} />
              ) : (
                <span className={result.length ? 'share-bad' : 'share-good'} role="status">
                  <Icon name={result.length ? 'warn' : 'good'} />
                  {text(result.length ? SHARE.failed : SHARE.passed)}
                </span>
              )}
              {[...(Array.isArray(result) ? result : []), ...s.notes.map(text)].map((words) => (
                <p key={words} className="quiet">
                  {words}
                </p>
              ))}
            </li>
          );
        })}
      </ul>
      <Button icon="save" label={text(SHARE.saveTests)} onClick={save} />
    </section>
  );
}
