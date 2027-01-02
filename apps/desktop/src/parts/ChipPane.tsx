import '../style-code.css';
import '../style-chips.css';
import { OWN, readPicture, titleOf } from '@coff/catalog';
import { changedChip, chipItem, isModelChip, nameOf, type Items, type Project, type Wire } from '@coff/project';
import { OwnChip, ownItem, type ChipWord } from '@coff/sketch';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { said, type Finding } from '../code/cm-findings.ts';
import { setRoom, useRoom } from '../code/cm-kept.ts';
import { dockAt, USUAL } from '../code/cm-room.ts';
import { MOD } from '../files.ts';
import { draftOf, keepChip, keepDraft, keptAs, openChip, saveChip, saveZip, takeAway, useChips } from '../own-chips.ts';
import type { Run } from '../run.ts';
import { app, edit, say, useApp, useText } from '../store.ts';
import { CHIP_HELP, CHIPS } from '../texts-chips.ts';
import { CODE } from '../texts-code.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import type { ChipEditorHandle } from './ChipEditor.tsx';
import { ChipLook } from './ChipLook.tsx';
import { ChipPicture } from './ChipPicture.tsx';
import { Divider } from './Divider.tsx';
import { Icon } from './Icon.tsx';

const ChipEditor = lazy(() => import('./ChipEditor.tsx'));

interface Props {
  project: Project;
  items: Items;
  run: Run | null;
  /** Name of the chip in the project. */
  name: string;
  /** What is picked in the drawing. */
  picked: string | undefined;
  onPower: (on: boolean) => void;
  /** Shows the program of a board, or closes the column when there is none. */
  onClose: (board?: string) => void;
}

type Side = 'program' | 'look' | 'description';
type Place = 'program' | 'description';
interface Row {
  place?: Place;
  finding: Finding;
  line?: number;
}

const plain = (text: string): string => text.replace(/\r\n?/g, '\n');
/** Lines of the log that are shown. */
const LINES = 400;

/** The program and the look of a chip of one's own. What is changed here changes the chip on the desk at once. */
export function ChipPane({ project, items, run, name, picked, onPower, onClose }: Props) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const id = useApp((s) => s.id);
  const room = useRoom();
  const { mine } = useChips();
  const chip = project.chips![name]!;
  const [side, setSide] = useState<Side>('program');
  const key = `${id}/${name}`;
  /** A description with a mistake stays here, and the chip on the desk as it was. */
  const [draft, setDraft] = useState(() => draftOf(key));
  const description = draft ?? plain(chip.description);
  const program = plain(chip.program);
  const [off, setOff] = useState<readonly Wire[]>([]);
  const [word, setWord] = useState<ChipWord>();
  const [steps, setSteps] = useState({ undo: false, redo: false });
  const [showing, setShowing] = useState<'problems' | 'log'>('problems');
  const editor = useRef<ChipEditorHandle>(null);
  const then = useRef<[line: number, col: number]>(undefined);
  const dock = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLPreElement>(null);

  const setBroken = (to: string | undefined) => {
    keepDraft(key, to);
    setDraft(to);
  };
  // An undo step of the desk brings an older description, and the broken one is over.
  const last = useRef(chip.description);
  useEffect(() => {
    if (last.current !== chip.description) setBroken(undefined);
    last.current = chip.description;
  }, [chip.description]);

  const write = (change: { description?: string; program?: string; picture?: string }, what = '') => {
    // The editor speaks a moment after the last key. The desk may be another one by then.
    const now = app();
    const old = now.history.now.chips?.[name];
    if (now.id !== id || !old) return;
    if (change.description !== undefined) {
      const { item } = chipItem(name, { ...old, ...change });
      if (!item) return setBroken(change.description);
      setBroken(undefined);
      last.current = change.description;
    }
    const made = changedChip(now.history.now, name, change, off);
    setOff(made.off);
    edit(made.project, `chip.${name}.${change.program === undefined ? `look.${what}` : 'program'}`);
  };

  const own = ownItem(name, chip);
  const item = items.get(OWN + name) ?? own.item;
  // On the desk there may be more than one of it. The one that is picked tells what it does.
  const mates = project.items.filter((i) => i.item === OWN + name);
  const shown = mates.find((i) => i.uid === picked) ?? mates[0];
  const device = shown && run?.device(shown.uid);
  const live = device instanceof OwnChip ? device : undefined;
  const on = !!live?.runner.on;
  const problem = live?.problem ?? own.problem;
  const log = live?.log ?? [];

  const look = useMemo(() => chipItem(name, { ...chip, description }).mistakes, [name, chip, description]);
  const inLook = useMemo(() => look.map((m) => said(description, m, m.note ? 'odd' : 'wrong')), [look, description]);
  const inProgram = useMemo(() => [...(problem ? [said(program, problem, 'wrong')] : []), ...own.warnings.map((w) => said(program, w, 'odd'))], [problem, own, program]);
  const marked = useMemo(() => (side === 'program' ? { source: program, list: inProgram } : { source: description, list: inLook }), [side, program, description, inProgram, inLook]);
  const rows: Row[] = [
    ...inLook.map((finding, i): Row => ({ place: 'description', finding, line: look[i]!.line })),
    ...inProgram.map((finding, i): Row => ({ place: 'program', finding, line: problem ? (i ? own.warnings[i - 1]!.line : problem.line) : own.warnings[i]!.line })),
    ...[...(live?.notes.values() ?? []), ...(off.length ? [{ tr: CHIPS.off.tr.replace('{}', String(off.length)), en: CHIPS.off.en.replace('{}', String(off.length)) }] : [])].map((words): Row => ({ finding: { from: 0, to: 0, level: 'odd', text: words, fixes: [] } })),
  ];
  const bad = rows.some((r) => r.finding.level === 'wrong');

  const go = (place: Place, line: number, col = 1) => {
    if (side === place) return editor.current?.go(line, col);
    then.current = [line, col];
    editor.current?.flush();
    setSide(place);
  };
  const turnTo = (to: Side) => {
    editor.current?.flush();
    setWord(undefined);
    setSide(to);
  };
  const start = () => {
    editor.current?.flush();
    const now = app().history.now.chips?.[name];
    const wrong = now && ownItem(name, now).problem;
    if (wrong) go('program', wrong.line, wrong.col);
    // Switched off and on again, everything begins anew.
    if (run) onPower(false);
    setTimeout(() => onPower(true));
  };
  useEffect(() => {
    const p = paper.current;
    if (p) p.scrollTop = p.scrollHeight;
  }, [log.length, showing]);

  const kept = keptAs(mine, { name, chip });
  /** The chip as it is now. Of a description with a mistake nothing can be kept. */
  const whole = () => {
    editor.current?.flush();
    if (draftOf(key) !== undefined) say(CHIPS.lastGood);
    return { name, chip: app().history.now.chips?.[name] ?? chip };
  };
  const boards = project.items.filter((i) => items.get(i.item)?.kind === 'board');
  const names = Object.keys(project.chips!).filter((n) => !isModelChip(project.chips![n]!));
  const title = (n: string): string => {
    const i = items.get(OWN + n) ?? ownItem(n, project.chips![n]!).item;
    return i ? text(titleOf(i)) : n;
  };
  const tab = (to: Side, words: string) => (
    <button type="button" aria-pressed={side === to} onClick={() => turnTo(to)}>
      {words}
    </button>
  );
  const low = (to: typeof showing, words: string, more?: ReactNode) => (
    <button
      type="button"
      aria-pressed={showing === to && !room.folded}
      onClick={() => {
        setRoom({ folded: !room.folded && showing === to });
        setShowing(to);
      }}
    >
      {words}
      {more}
    </button>
  );
  const moveTo = (y: number) => {
    const pane = dock.current!.parentElement!.getBoundingClientRect();
    setRoom({ dock: dockAt((pane.bottom - y) / pane.height, pane.height), folded: false });
  };
  const says = word && CHIP_HELP[word.name];
  const wrongLine = look.find((m) => !m.note);
  const state = wrongLine
    ? text(CHIPS.wrongLook).replace('{}', String(wrongLine.line))
    : problem
      ? text(live?.problem && !own.problem ? CHIPS.stopped : CHIPS.wrong).replace('{}', String(problem.line))
      : on
        ? text(CHIPS.runs)
        : !shown
          ? text(CHIPS.notHere)
          : run
            ? text(CHIPS.noPower)
            : text(CHIPS.ready);

  return (
    <section
      className="code-pane chip-pane"
      aria-label={text(CHIPS.pane)}
      style={{ '--letters': `${room.letters}px`, '--dock': `${room.dock * 100}%` } as CSSProperties}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        start();
      }}
    >
      <header>
        {names.length > 1 || boards.length ? (
          <select
            aria-label={text(CHIPS.pane)}
            value={name}
            onChange={(e) => {
              editor.current?.flush();
              // The program of a board is written in the other window.
              const [, board] = e.target.value.split('board.');
              if (board) onClose(board);
              else openChip(e.target.value);
            }}
          >
            <optgroup label={text(CHIPS.chips)}>
              {names.map((n) => (
                <option key={n} value={n}>
                  {title(n)}
                </option>
              ))}
            </optgroup>
            {boards.length > 0 && (
              <optgroup label={text(CHIPS.boards)}>
                {boards.map((b) => (
                  <option key={b.uid} value={`board.${b.uid}`}>
                    {text(nameOf(b, items.get(b.item)!))}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        ) : (
          <strong>{title(name)}</strong>
        )}
        {side !== 'look' && (
          <>
            <Button look="plain" icon="undo" label={`${text(T.undo)} (${MOD}Z)`} disabled={!steps.undo} onClick={() => editor.current?.undo()} />
            <Button look="plain" icon="redo" label={`${text(T.redo)} (${MOD}Y)`} disabled={!steps.redo} onClick={() => editor.current?.redo()} />
            <Button look="plain" icon="search" label={`${text(CODE.search)} (${MOD}F)`} onClick={() => editor.current?.search()} />
          </>
        )}
        <Button look="plain" icon="save" label={text(CHIPS.asFile)} onClick={() => saveChip(whole())} />
        <Button look="plain" icon="box" label={text(CHIPS.asZip)} onClick={() => saveZip(whole())} />
        <Button look="plain" icon="trash" label={text(CHIPS.away)} onClick={() => (takeAway(name), onClose())} />
        <Button look="plain" icon="close" label={text(T.close)} onClick={() => onClose()} />
      </header>
      <div className="chip-tabs">
        <div className="switch" role="group" aria-label={text(CHIPS.pane)}>
          {tab('program', text(CHIPS.program))}
          {tab('look', text(CHIPS.look))}
          {tab('description', text(CHIPS.description))}
        </div>
        <button type="button" className="chip-keep" disabled={kept === 'same'} onClick={() => keepChip(whole()) || say(CHIPS.notKept)}>
          <Icon name={kept === 'same' ? 'good' : 'plus'} size={16} />
          {text(kept === 'same' ? CHIPS.kept : kept ? CHIPS.renew : CHIPS.keep)}
        </button>
      </div>
      <div className="code-body">
        {side === 'look' ? (
          <ChipLook
            description={description}
            picture={chip.picture}
            item={item}
            onChange={(description, what, picture) => {
              if (picture === undefined) return write({ description }, what);
              // The chip on the desk is drawn anew once the browser has the picture.
              void readPicture(picture).then(() => write({ description, picture }, what));
            }}
            onFile={() => (wrongLine ? go('description', wrongLine.line, wrongLine.col) : turnTo('description'))}
          />
        ) : (
          <Suspense fallback={<pre className="editor waiting" aria-busy="true" aria-label={text(CODE.loading)}>{side === 'program' ? program : description}</pre>}>
            <ChipEditor
              key={side}
              handle={(h) => {
                editor.current = h;
                const to = then.current;
                if (h && to) {
                  then.current = undefined;
                  requestAnimationFrame(() => h.go(...to));
                }
              }}
              name={`chip.${key}.${side}`}
              program={side === 'program'}
              label={side === 'program' ? 'chip.c' : 'chip.json'}
              value={side === 'program' ? program : description}
              onChange={(words) => write(side === 'program' ? { program: words } : { description: words })}
              findings={marked}
              onHelp={setWord}
              onSteps={(undo, redo) => setSteps({ undo, redo })}
            />
          </Suspense>
        )}
        {side === 'description' && <ChipPicture item={item} />}
      </div>
      <div className="code-help">
        {side === 'program' ? (
          <p>
            {word ? (
              <>
                <code>{word.way ?? word.name}</code> {says && says[lang]}
              </>
            ) : (
              text(CHIPS.hint)
            )}
          </p>
        ) : (
          <p>{text(side === 'look' ? CHIPS.lookHint : CHIPS.descriptionHint)}</p>
        )}
      </div>
      <div className="code-run">
        <Button look={on ? 'soft' : 'main'} icon={on ? 'turn' : 'play'} label={text(on ? CHIPS.again : CHIPS.start)} title={`${MOD}Enter`} onClick={start} />
        {run && <Button look="plain" icon="stop" label={text(T.programStop)} onClick={() => onPower(false)} />}
        <span className={`code-state ${wrongLine || problem ? 'wrong' : on ? 'on' : ''}`} role="status" title={run && shown && !on && !problem ? text(CHIPS.noPowerText) : undefined}>
          {state}
        </span>
      </div>
      <div className={`monitor ${room.folded ? 'folded' : ''}`} ref={dock}>
        <Divider way="y" label={text(CODE.dock)} value={room.dock * 100} onDrag={moveTo} onStep={(way) => moveTo(dock.current!.getBoundingClientRect().top + way * 24)} onReset={() => setRoom({ dock: USUAL.dock, folded: false })} />
        <header>
          {low('problems', text(CODE.problems), rows.length > 0 && <b className={`count ${bad ? 'wrong' : 'odd'}`}>{rows.length}</b>)}
          {low('log', text(CHIPS.log))}
          <span className="gap" />
          <Button look="plain" icon={room.folded ? 'up' : 'down'} label={text(room.folded ? CODE.unfold : CODE.fold)} aria-expanded={!room.folded} onClick={() => setRoom({ folded: !room.folded })} />
        </header>
        {room.folded ? null : showing === 'log' ? (
          <pre ref={paper} tabIndex={0} aria-label={text(CHIPS.log)}>
            {log.length ? log.slice(-LINES).map((l) => l.text).join('\n') : <em>{text(on ? CHIPS.logEmpty : CHIPS.logOff)}</em>}
          </pre>
        ) : rows.length ? (
          <ul className="problems">
            {rows.map(({ place, finding, line }, i) => (
              <li key={`${i}${finding.text.en}`} className={finding.level}>
                <button type="button" title={place && text(CHIPS.toLine)} disabled={!place} onClick={() => place && go(place, line!, 1)}>
                  <Icon name={finding.level === 'wrong' ? 'danger' : 'warn'} size={17} />
                  {place && <b>{place === 'description' ? `chip.json, ${text(T.programLine).toLocaleLowerCase(lang).replace('{}', String(line))}` : text(T.programLine).replace('{}', String(line))}</b>}
                  <span>{text(finding.text)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="problems-none">
            <Icon name="good" />
            {text(CODE.noProblems)}
          </p>
        )}
      </div>
    </section>
  );
}
