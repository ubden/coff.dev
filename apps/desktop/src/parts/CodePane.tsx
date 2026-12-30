import type { Item } from '@coff/catalog';
import { nameOf, type Items, type Placed, type Project } from '@coff/project';
import { build, runsSketches, speaksPython, type Controller, type Language, type Problem } from '@coff/sketch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { COMMANDS } from '../commands.ts';
import { MOD } from '../files.ts';
import { readPlot } from '../plot.ts';
import type { Loaded, Run } from '../run.ts';
import { useApp, useText } from '../store.ts';
import { SWAP } from '../texts-swap.ts';
import { STARTER, STARTER_PYTHON, T } from '../texts.ts';
import { Button, CopyButton } from './Button.tsx';
import { Editor, type EditorHandle, type Help } from './Editor.tsx';
import { Icon } from './Icon.tsx';
import { Plotter } from './Plotter.tsx';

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
}

const NO_STOPS: ReadonlySet<number> = new Set();

/** The program of a board, and what it says. */
export function CodePane(props: Props) {
  const { project, items, picked, onClose } = props;
  const text = useText();
  const [chosen, setChosen] = useState<string | undefined>(picked);
  const boards = project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item?.kind === 'board' ? [{ placed, item }] : [];
  });
  useEffect(() => {
    if (boards.some((b) => b.placed.uid === picked)) setChosen(picked);
  }, [picked]);
  const board = boards.find((b) => b.placed.uid === chosen) ?? boards.find((b) => runsSketches(b.item)) ?? boards[0];
  return (
    <section className="code-pane" aria-label={text(T.program)}>
      {!board || !runsSketches(board.item) ? (
        <>
          <header>
            <strong>{text(T.program)}</strong>
            <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
          </header>
          <p className="quiet code-none">{text(board ? T.programLinux : T.programNoBoard)}</p>
        </>
      ) : (
        <BoardCode key={board.placed.uid} {...props} {...board}>
          {boards.length > 1 ? (
            <select aria-label={text(T.programOf)} value={board.placed.uid} onChange={(e) => setChosen(e.target.value)}>
              {boards.map((b) => (
                <option key={b.placed.uid} value={b.placed.uid}>
                  {text(nameOf(b.placed, b.item))}
                </option>
              ))}
            </select>
          ) : (
            <strong>{text(nameOf(board.placed, board.item))}</strong>
          )}
        </BoardCode>
      )}
    </section>
  );
}

function BoardCode({ placed, item, run, onCode, onLanguage, onSwap, onPower, onClose, children }: Props & { placed: Placed; item: Item; children: React.ReactNode }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { uid } = placed;
  const language = placed.language ?? 'arduino';
  const starter = (l: Language) => (l === 'python' ? STARTER_PYTHON : STARTER)[lang];
  const value = placed.code ?? starter(language);
  /** What was written in the other language, for the way back. */
  const other = useRef<string>(undefined);
  const editor = useRef<EditorHandle>(null);
  const [help, setHelp] = useState<Help | null>(null);
  const [stops, setStops] = useState(NO_STOPS);
  const loaded = run?.programs.get(uid);
  const controller = run?.controller(uid);
  const fresh = loaded?.source === value && loaded.language === language;
  const check = useCheck(value, item, language, fresh ? loaded : undefined);
  const crashed = fresh ? controller?.problem : undefined;
  const problem = crashed ?? check.problem;
  const notes = fresh && controller ? [...controller.notes.values()] : [];
  const warnings = [...check.warnings, ...notes].filter((w) => !problem || w.line !== problem.line);
  useEffect(() => controller?.stopAt(stops), [controller, stops]);

  const start = () => {
    if (placed.code === undefined) onCode(uid, value);
    const { problem } = build(value, item, language);
    if (problem) editor.current?.go(problem.line, problem.col);
    if (run) run.start(uid, value, language);
    else onPower(true);
  };
  const running = !!controller && !controller.problem;
  const same = running && fresh;
  const halted = same && run!.paused;
  return (
    <>
      <header>
        {children}
        <Button look="plain" icon="swap" label={text(SWAP.title)} onClick={() => onSwap(uid)} />
        {speaksPython(item) && (
          <select
            aria-label={text(T.programLanguage)}
            value={language}
            onChange={(e) => {
              const wanted = e.target.value as Language;
              const written = other.current ?? starter(wanted);
              other.current = value;
              onLanguage(uid, wanted, written);
            }}
          >
            <option value="arduino">Arduino</option>
            <option value="python">MicroPython</option>
          </select>
        )}
        <CopyButton label={text(T.copyCode)} words={() => value} plain />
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
        <Editor
          handle={editor}
          item={item}
          language={language}
          value={value}
          onChange={(code) => onCode(uid, code)}
          problem={problem}
          warnings={warnings}
          here={same && run && (run.paused || run.pace < 0.2) ? controller.machine.line : undefined}
          stops={stops}
          onStop={(line) => {
            // An empty line or a brace does nothing: the next line that does something is meant.
            const lines = build(value, item, language).program?.lines;
            const at = stops.has(line) || !lines ? line : Math.min(...[...lines].filter((l) => l >= line));
            if (Number.isFinite(at)) setStops(new Set(stops.has(at) ? [...stops].filter((l) => l !== at) : [...stops, at]));
          }}
          onHelp={useCallback((h: Help | null) => setHelp((now) => (now?.name === h?.name && now?.way === h?.way ? now : h)), [])}
        />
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
        <span className={`code-state ${problem ? 'wrong' : same ? 'on' : ''}`}>{text(crashed ? T.programStopped : problem ? T.programWrong : halted ? T.timeStopped : same ? T.programOn : running ? T.programChanged : T.programReady).replace('{}', String(problem?.line ?? controller?.machine.line ?? ''))}</span>
      </div>
      <div className="code-words" aria-live="polite">
        {problem ? (
          <Message problem={problem} level="danger" onGo={(p) => editor.current?.go(p.line, p.col)} />
        ) : warnings.length ? (
          warnings.slice(0, 3).map((w) => <Message key={`${w.line}.${w.col}.${w.text.en}`} problem={w} level="caution" onGo={(p) => editor.current?.go(p.line, p.col)} />)
        ) : help ? (
          <p className="code-help">
            <code>{help.way ?? help.name}</code> {COMMANDS[help.name] && text(COMMANDS[help.name]!)}
          </p>
        ) : (
          <p className="code-help">{text(T.programHint)}</p>
        )}
      </div>
      <Monitor controller={controller} variables={fresh ? loaded : undefined} language={language} />
    </>
  );
}

function Message({ problem, level, onGo }: { problem: Problem; level: 'danger' | 'caution'; onGo: (p: Problem) => void }) {
  const text = useText();
  return (
    <button type="button" className={`finding ${level}`} onClick={() => onGo(problem)}>
      <Icon name={level === 'danger' ? 'danger' : 'warn'} />
      <span>
        <strong>{text(T.programLine).replace('{}', String(problem.line))}</strong>
        {text(problem.text)}
      </span>
    </button>
  );
}

/** Reads the program while it is written, a moment after the last key. */
function useCheck(source: string, item: Item, language: Language, loaded: Loaded | undefined): { problem: Problem | undefined; warnings: readonly Problem[] } {
  const [state, setState] = useState<{ source: string; problem: Problem | undefined; warnings: readonly Problem[] }>({ source: '', problem: undefined, warnings: [] });
  const known = useMemo(() => loaded && { problem: loaded.problem, warnings: loaded.program?.warnings ?? [] }, [loaded]);
  useEffect(() => {
    if (known) return;
    const timer = setTimeout(() => {
      const { problem, program } = build(source, item, language);
      setState({ source, problem, warnings: program?.warnings ?? [] });
    }, 700);
    return () => clearTimeout(timer);
  }, [source, item, language, known]);
  return known ?? (state.source === source ? state : { problem: undefined, warnings: [] });
}

/** What the program writes, what it is told, and the values of its variables. */
export function Monitor({ controller, variables, language = 'arduino' }: { controller: Controller | undefined; variables?: Loaded | undefined; language?: Language }) {
  const text = useText();
  const [side, setSide] = useState<'serial' | 'plot' | 'values'>('serial');
  const [line, setLine] = useState('');
  const paper = useRef<HTMLPreElement>(null);
  const low = useRef(true);
  const words = controller?.text ?? '';
  const list = variables?.program?.values(controller?.machine) ?? [];
  useEffect(() => {
    const p = paper.current;
    if (p && low.current) p.scrollTop = p.scrollHeight;
  }, [words, side]);
  const plots = controller && (side === 'plot' || readPlot(words, 1).rows.length > 0);
  const showing = side === 'values' && list.length ? 'values' : side === 'plot' && plots ? 'plot' : 'serial';
  return (
    <div className="monitor">
      <header>
        <button type="button" aria-pressed={showing === 'serial'} onClick={() => setSide('serial')}>
          {text(T.monitor)}
        </button>
        {plots && (
          <button type="button" aria-pressed={showing === 'plot'} title={text(T.plotterHint)} onClick={() => setSide('plot')}>
            {text(T.plotter)}
          </button>
        )}
        {list.length > 0 && (
          <button type="button" aria-pressed={showing === 'values'} onClick={() => setSide('values')}>
            {text(T.values)}
          </button>
        )}
        {showing !== 'values' && words && <Button look="plain" icon="trash" label={text(T.monitorClear)} onClick={() => controller!.clear()} />}
      </header>
      {showing === 'values' ? (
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
            {words || <em>{text(language === 'python' ? T.monitorEmptyPython : T.monitorEmpty)}</em>}
          </pre>
          {controller && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                controller.send(line);
                setLine('');
              }}
            >
              <input value={line} aria-label={text(T.monitorSend)} placeholder={text(T.monitorSend)} onChange={(e) => setLine(e.target.value)} />
            </form>
          )}
        </>
      )}
    </div>
  );
}
