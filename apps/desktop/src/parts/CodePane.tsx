import '../style-code.css';
import type { Item, Text } from '@coff/catalog';
import { nameOf, type End, type Items, type Placed, type Project } from '@coff/project';
import { build, languageOf, runsLinux, runsSketches, speaksPython, writtenPin, type Controller, type Language } from '@coff/sketch';
import { lazy, Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { aboutProgram } from '../assistant/asks.ts';
import { COMMANDS } from '../commands.ts';
import { lineAt, startOfLine } from '../code/cm-edit.ts';
import type { Finding } from '../code/cm-findings.ts';
import { setRoom, useRoom } from '../code/cm-kept.ts';
import { dockAt, LETTERS, USUAL } from '../code/cm-room.ts';
import { Ink } from '../code/Ink.tsx';
import { blinkFor } from '../code/start.ts';
import type { Place } from '../code/types.ts';
import { useCheck } from '../code/use-check.ts';
import { MOD } from '../files.ts';
import { piecesOf } from '../highlight.ts';
import { readPlot } from '../plot.ts';
import type { Loaded, Run } from '../run.ts';
import { namesOf } from '../names.ts';
import { useApp, useText } from '../store.ts';
import { CODE } from '../texts-code.ts';
import { FEED } from '../texts-feed.ts';
import { S } from '../texts-serial.ts';
import { SWAP } from '../texts-swap.ts';
import { STARTER, STARTER_LINUX, STARTER_PYTHON, T } from '../texts.ts';
import type { Help } from '../writing.ts';
import { Button, CopyButton } from './Button.tsx';
import { ChatAsk } from './ChatAsk.tsx';
import { Divider } from './Divider.tsx';
import type { EditorHandle } from './Editor.tsx';
import { Icon } from './Icon.tsx';
import { Plotter } from './Plotter.tsx';
import { asText, LineChoice, linesOf, LineWords, SerialSend } from './SerialSend.tsx';
import { plugIn, useWhyOff } from './why-off.ts';

// Both are loaded when somebody opens the code, so that the program opens as fast as before.
const Editor = lazy(() => import('./Editor.tsx'));
const Blocks = lazy(() => import('./Blocks.tsx').then((m) => ({ default: m.Blocks })));

export interface CodeHandle {
  /** What stands for a pin in the program that is open: its own number, or that of the board's pin its wires lead to. */
  pinsFor: (end: End) => string[];
  /** Writes at the cursor. */
  write: (words: string) => void;
}

interface Props {
  project: Project;
  items: Items;
  run: Run | null;
  /** Board that was picked in the drawing. */
  picked: string | undefined;
  onCode: (uid: string, code: string) => void;
  onLanguage: (uid: string, language: Language, code: string) => void;
  onSwap: (uid: string) => void;
  /** Switches the power on or off. */
  onPower: (on: boolean) => void;
  onClose: () => void;
  /** Pins to light up in the drawing. */
  onShow: (ends: readonly End[]) => void;
  /** The program has the whole window. Without onOnly there is no place beside it anyway. */
  only: boolean;
  onOnly: ((only: boolean) => void) | undefined;
  /** Ready blocks stand beside the program. */
  blocks: boolean;
  onBlocks: (open: boolean) => void;
  handle: Ref<CodeHandle>;
}

const NO_STOPS: readonly number[] = [];

/** The program of a board, and what it says. */
export function CodePane(props: Props) {
  const { project, items, picked, onClose } = props;
  const text = useText();
  const room = useRoom();
  const [chosen, setChosen] = useState<string | undefined>(picked);
  const names = useMemo(() => namesOf(project, items, text), [project, items, text]);
  const boards = project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item?.kind === 'board' ? [{ placed, item }] : [];
  });
  useEffect(() => {
    if (boards.some((b) => b.placed.uid === picked)) setChosen(picked);
  }, [picked]);
  const board = boards.find((b) => b.placed.uid === chosen) ?? boards.find((b) => runsSketches(b.item)) ?? boards[0];
  return (
    <section className="code-pane" aria-label={text(T.program)} style={{ '--letters': `${room.letters}px`, '--dock': `${room.dock * 100}%` } as React.CSSProperties}>
      {!board || !runsSketches(board.item) ? (
        <>
          <header>
            <strong>{text(T.program)}</strong>
            <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
          </header>
          <p className="quiet code-none">{text(board ? T.programSilent : T.programNoBoard)}</p>
        </>
      ) : (
        <BoardCode key={board.placed.uid} {...props} {...board}>
          {boards.length > 1 ? (
            <select aria-label={text(T.programOf)} value={board.placed.uid} onChange={(e) => setChosen(e.target.value)}>
              {boards.map((b) => (
                <option key={b.placed.uid} value={b.placed.uid}>
                  {names.get(b.placed.uid)}
                </option>
              ))}
            </select>
          ) : (
            <strong title={text(nameOf(board.placed, board.item))}>{text(nameOf(board.placed, board.item))}</strong>
          )}
        </BoardCode>
      )}
    </section>
  );
}

type Side = 'problems' | 'serial' | 'plot' | 'values';

function BoardCode({ project, items, placed, item, run, only, onOnly, blocks, onBlocks, handle, onCode, onLanguage, onSwap, onPower, onClose, onShow, children }: Props & { placed: Placed; item: Item; children: ReactNode }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const room = useRoom();
  const { uid } = placed;
  const linux = runsLinux(item);
  const language = languageOf(item, placed.language);
  const python = language === 'python';
  const starter = (l: Language) => (linux ? STARTER_LINUX : l === 'python' ? STARTER_PYTHON : STARTER)[lang];
  // The language goes into the project too, so that everybody who reads it knows.
  const write = (code: string) => (linux && !placed.language ? onLanguage(uid, language, code) : onCode(uid, code));
  // The editor knows only one kind of line end, and whoever changes the text counts in it.
  const value = (placed.code ?? starter(language)).replace(/\r\n?/g, '\n');
  /** Offered as long as nothing was written. */
  const blink = !linux && value === starter(language) ? blinkFor(item, language)?.[lang] : undefined;
  /** What was written in the other language, for the way back. */
  const other = useRef<string>(undefined);
  const editor = useRef<EditorHandle>(null);
  const [help, setHelp] = useState<Help | null>(null);
  const [stops, setStops] = useState(NO_STOPS);
  const [steps, setSteps] = useState({ undo: false, redo: false });
  const [side, setSide] = useState<Side>('serial');
  /** The line that is being written. A half written word is no mistake yet. */
  const [busy, setBusy] = useState<number>();
  const loaded = run?.programs.get(uid);
  const controller = run?.controller(uid);
  const fresh = loaded?.source === value && loaded.language === language;
  const place = useMemo((): Place => ({ project, items, board: placed, item, language }), [project, items, placed, item, language]);
  const hurry = useRef(false);
  const checked = useCheck(value, place, fresh ? loaded : undefined, controller, hurry);
  const list = checked.findings.filter((f) => lineAt(checked.source, f.from) !== busy);
  const wrong = checked.source === value ? list.find((f) => f.level === 'wrong') : undefined;
  const crashed = fresh && !!controller?.problem;
  // Line numbers belong to the program they were set in. The board may still run the one before.
  useEffect(() => (fresh ? controller?.stopAt(new Set(stops)) : undefined), [controller, stops, fresh]);

  const go = (f: Finding) => editor.current?.go(lineAt(checked.source, f.from), f.from - startOfLine(checked.source, f.from) + 1);
  const start = () => {
    const code = editor.current?.flush() ?? value;
    if (placed.code === undefined) write(code);
    const { problem } = build(code, item, language);
    if (problem) editor.current?.go(problem.line, problem.col);
    setSide((now) => (problem ? 'problems' : now === 'problems' ? 'serial' : now));
    if (run) run.start(uid, code, language);
    else onPower(true);
  };
  useImperativeHandle(handle, () => ({
    pinsFor: ([owner, pin]) => (owner === uid ? [pin] : (editor.current?.leads([owner, pin]) ?? [])).flatMap((id) => writtenPin(item, id, python ? 'python' : undefined) ?? []),
    write: (words) => editor.current?.write(words),
  }));
  const running = !!controller && !controller.problem;
  const same = running && fresh;
  const halted = same && run!.paused;
  const over = same && controller.machine.over;
  /** The program waits, because its board is off. */
  const dark = useWhyOff(project, items, run, placed);
  return (
    <>
      <header>
        {children}
        <Button look="plain" icon="swap" label={text(SWAP.title)} onClick={() => onSwap(uid)} />
        {linux && <span className="quiet">Python 3</span>}
        {speaksPython(item) && !linux && (
          <select
            className="code-language"
            aria-label={text(T.programLanguage)}
            value={language}
            onChange={(e) => {
              const wanted = e.target.value as Language;
              const now = editor.current?.flush() ?? value;
              const written = other.current ?? starter(wanted);
              other.current = now;
              onLanguage(uid, wanted, written);
            }}
          >
            <option value="arduino">Arduino</option>
            <option value="python">MicroPython</option>
          </select>
        )}
        {!linux && (
          <button type="button" className="code-blocks-toggle" aria-pressed={blocks} title={text(CODE.blocksHint)} onClick={() => onBlocks(!blocks)}>
            <Icon name="blocks" />
            <span>{text(CODE.blocks)}</span>
          </button>
        )}
        <Button look="plain" icon="undo" label={`${text(T.undo)} (${MOD}Z)`} disabled={!steps.undo} onClick={() => editor.current?.undo()} />
        <Button look="plain" icon="redo" label={`${text(T.redo)} (${MOD}Y)`} disabled={!steps.redo} onClick={() => editor.current?.redo()} />
        <Button look="plain" icon="search" label={`${text(CODE.search)} (${MOD}F)`} onClick={() => editor.current?.search()} />
        <label className="button plain code-letters" title={text(CODE.letters)}>
          <Icon name="letters" />
          <select aria-label={text(CODE.letters)} value={room.letters} onChange={(e) => setRoom({ letters: Number(e.target.value) })}>
            {LETTERS.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <CopyButton label={text(T.copyCode)} words={() => editor.current?.flush() ?? value} plain />
        {onOnly && <Button look="plain" icon={only ? 'narrow' : 'wide'} label={text(only ? CODE.narrow : CODE.wide)} aria-pressed={only} onClick={() => onOnly(!only)} />}
        <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
      </header>
      <div
        className="code-body"
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          start();
        }}
      >
        <Suspense
          fallback={
            <pre className="editor waiting" aria-busy="true" aria-label={text(CODE.loading)}>
              <Ink pieces={piecesOf(value, python)} />
            </pre>
          }
        >
          <Editor
            handle={editor}
            name={`${useApp((s) => s.id)}.${uid}`}
            value={value}
            place={place}
            letters={room.letters}
            onChange={write}
            checked={checked}
            here={same && run && (run.paused || run.pace < 0.2) ? controller.machine.line : undefined}
            settle={(line) => {
              // An empty line or a brace does nothing: the next line that does something is meant.
              const lines = build(editor.current?.flush() ?? value, item, language).program?.lines;
              const at = lines ? Math.min(...[...lines].filter((l) => l >= line)) : line;
              return Number.isFinite(at) ? at : undefined;
            }}
            onStops={setStops}
            onHelp={useCallback((h: Help | null) => setHelp((now) => (now?.name === h?.name && now?.way === h?.way ? now : h)), [])}
            onShow={onShow}
            onRepaired={() => (hurry.current = true)}
            onSteps={(undo, redo) => setSteps({ undo, redo })}
            onBusy={setBusy}
          />
        </Suspense>
        {blocks && !linux && (
          <Suspense fallback={null}>
            <Blocks place={place} source={value} onEdit={(edit) => editor.current?.put(edit, value)} onShow={onShow} onClose={() => (onBlocks(false), onShow([]))} />
          </Suspense>
        )}
      </div>
      <div className="code-help">
        {dark ? (
          <>
            <button type="button" className="cm-fix" onClick={() => plugIn(project, uid)}>
              {text(FEED.plugIn)}
            </button>
            <p>{dark}</p>
          </>
        ) : help ? (
          <p title={COMMANDS[help.name] && text(COMMANDS[help.name]!)}>
            <code>{help.way ?? help.name}</code> {COMMANDS[help.name] && text(COMMANDS[help.name]!)}
          </p>
        ) : (
          <>
            {blink && (
              <button type="button" className="cm-fix" title={text(CODE.blinkHint)} onClick={() => (editor.current ? editor.current.put({ changes: [{ from: 0, to: value.length, insert: blink }] }, value) : write(blink))}>
                {text(CODE.blink)}
              </button>
            )}
            <p>{text(CODE.hint)}</p>
          </>
        )}
      </div>
      <div className="code-run">
        <Button look={same ? 'soft' : 'main'} icon={same ? 'turn' : 'play'} label={text(same ? T.programAgain : T.programRun)} title={`${MOD}Enter`} onClick={() => (same ? run!.reset(uid) : start())} />
        {run && (
          <>
            <Button look="plain" icon="stop" label={text(T.programStop)} onClick={() => onPower(false)} />
            {same && <Button look="plain" icon={halted ? 'play' : 'pause'} label={text(halted ? T.timeGo : T.timeStop)} onClick={() => run.setPaused(!run.paused)} />}
            {same && <Button look="plain" icon="step" label={text(T.programStep)} onClick={() => run.step(uid)} />}
          </>
        )}
        <span className={`code-state ${wrong || dark ? 'wrong' : same && !over ? 'on' : ''}`} role="status">
          {text(crashed ? T.programStopped : wrong ? T.programWrong : dark ? CODE.noPower : over ? T.programOver : halted ? T.timeStopped : same ? T.programOn : running && !controller.machine.over ? T.programChanged : T.programReady).replace('{}', String(wrong ? lineAt(checked.source, wrong.from) : (controller?.machine.line ?? '')))}
        </span>
      </div>
      <Monitor
        controller={controller}
        project={project}
        items={items}
        variables={fresh ? loaded : undefined}
        language={language}
        terminal={linux}
        dock={{
          side,
          onSide: setSide,
          count: list.length,
          bad: list.some((f) => f.level === 'wrong'),
          problems: list.length ? (
            <ul className="problems">
              {list.map((f) => (
                <Problem key={`${f.from}.${f.text.en}`} finding={f} line={lineAt(checked.source, f.from)} onGo={() => go(f)} onFix={(edit) => editor.current?.put(edit, checked.source)} onShow={onShow} />
              ))}
            </ul>
          ) : (
            <p className="problems-none">
              <Icon name="good" />
              {text(CODE.noProblems)}
            </p>
          ),
        }}
      />
    </>
  );
}

function Problem({ finding, line, onGo, onFix, onShow }: { finding: Finding; line: number; onGo: () => void; onFix: (edit: Finding['fixes'][number]['edit']) => void; onShow: (ends: readonly End[]) => void }) {
  const text = useText();
  const { level, fixes, shows = [] } = finding;
  return (
    <li className={level} onPointerEnter={() => shows.length && onShow(shows)} onPointerLeave={() => shows.length && onShow([])}>
      <button type="button" title={text(CODE.toLine)} onClick={onGo}>
        <Icon name={level === 'wrong' ? 'danger' : 'warn'} size={17} />
        <b>{text(T.programLine).replace('{}', String(line))}</b>
        <span>{text(finding.text)}</span>
      </button>
      {fixes.map((f) => (
        <button key={f.label.en} type="button" className="cm-fix" onClick={() => onFix(f.edit)}>
          {text(f.label)}
        </button>
      ))}
      {level === 'wrong' && <ChatAsk about={aboutProgram({ line, text: finding.text })} />}
    </li>
  );
}

/** The monitor as the lower part of the code window: it lists the mistakes too, can be folded away and made larger. */
interface Dock {
  side: Side;
  onSide: (side: Side) => void;
  count: number;
  /** One of them keeps the program from running. */
  bad: boolean;
  problems: ReactNode;
}

/** What the program writes, what it is told, and the values of its variables. */
export function Monitor({ controller, project, items, variables, language = 'arduino', terminal = runsLinux(controller?.item), dock }: { controller: Controller | undefined; project: Project; items: Items; variables?: Loaded | undefined; language?: Language; /** A Raspberry Pi has a terminal, not a serial line to the computer. */ terminal?: boolean; dock?: Dock }) {
  const text = useText();
  const room = useRoom();
  const folded = !!dock && room.folded;
  const [own, setOwn] = useState<Side>('serial');
  const side = dock?.side ?? own;
  const setSide = (to: Side) => {
    (dock?.onSide ?? setOwn)(to);
    // The tab that is open folds it away, any other opens it.
    if (dock) setRoom({ folded: !folded && to === showing });
  };
  const box = useRef<HTMLDivElement>(null);
  /** Pin of the serial line that is looked at. Empty: the one to the computer. */
  const [pin, setPin] = useState('');
  const paper = useRef<HTMLPreElement>(null);
  const low = useRef(true);
  const lines = linesOf(controller);
  const line = lines.find((l) => l.pin === pin);
  const words = line ? asText(line.bytes) : (controller?.text ?? '');
  const names = useMemo(() => namesOf(project, items, text), [project, items, text]);
  const list = variables?.program?.values(controller?.machine) ?? [];
  useEffect(() => {
    const p = paper.current;
    if (p && low.current) p.scrollTop = p.scrollHeight;
  }, [words, side, folded]);
  const plots = controller && !line && (side === 'plot' || readPlot(words, 1).rows.length > 0);
  const showing: Side = side === 'problems' && dock ? 'problems' : side === 'values' && list.length ? 'values' : side === 'plot' && plots ? 'plot' : 'serial';
  const tab = (to: Side, name: Text, hint?: Text, more?: ReactNode) => (
    <button type="button" aria-pressed={showing === to && !folded} title={hint && text(hint)} onClick={() => setSide(to)}>
      {text(name)}
      {more}
    </button>
  );
  const moveTo = (y: number) => {
    const pane = box.current!.parentElement!.getBoundingClientRect();
    setRoom({ dock: dockAt((pane.bottom - y) / pane.height, pane.height), folded: false });
  };
  return (
    <div className={`monitor ${folded ? 'folded' : ''}`} ref={box}>
      {dock && <Divider way="y" label={text(CODE.dock)} value={room.dock * 100} onDrag={moveTo} onStep={(way) => moveTo(box.current!.getBoundingClientRect().top + way * 24)} onReset={() => setRoom({ dock: USUAL.dock, folded: false })} />}
      <header>
        {dock && tab('problems', CODE.problems, undefined, dock.count > 0 && <b className={`count ${dock.bad ? 'wrong' : 'odd'}`}>{dock.count}</b>)}
        {tab('serial', terminal ? S.terminal : T.monitor)}
        {plots && tab('plot', T.plotter, T.plotterHint)}
        {list.length > 0 && tab('values', T.values)}
        <span className="gap" />
        {!folded && showing === 'serial' && lines.length > 0 && <LineChoice lines={lines} value={line ? pin : ''} onChoose={setPin} names={names} />}
        {!folded && (showing === 'serial' || showing === 'plot') && !line && words && <Button look="plain" icon="trash" label={text(T.monitorClear)} onClick={() => controller!.clear()} />}
        {dock && <Button look="plain" icon={folded ? 'up' : 'down'} label={text(folded ? CODE.unfold : CODE.fold)} aria-expanded={!folded} onClick={() => setRoom({ folded: !folded })} />}
      </header>
      {folded ? null : showing === 'problems' ? (
        dock!.problems
      ) : showing === 'values' ? (
        <dl className="values">
          {list.map((v) => (
            <div key={v.name}>
              <dt>{v.name}</dt>
              <dd>{controller ? v.value : '–'}</dd>
            </div>
          ))}
        </dl>
      ) : showing === 'plot' ? (
        <Plotter controller={controller!} language={language} />
      ) : (
        <>
          <pre
            ref={paper}
            tabIndex={0}
            onScroll={(e) => {
              const p = e.currentTarget;
              low.current = p.scrollTop + p.clientHeight > p.scrollHeight - 24;
            }}
          >
            {words || <em>{text(line ? S.silent : language === 'python' ? T.monitorEmptyPython : T.monitorEmpty)}</em>}
          </pre>
          {line ? <LineWords line={line} names={names} /> : controller && <SerialSend controller={controller} terminal={terminal} />}
        </>
      )}
    </div>
  );
}
