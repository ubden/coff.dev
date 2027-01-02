import '../style-code.css';
import type { Item, Text } from '@coff/catalog';
import { kindOf, mainOf, nameOf, type End, type Items, type Placed, type ProgramFile, type Project } from '@coff/project';
import { boardOf, build, isApp, languageOf, LIBRARY_FOLDER, lineOf, optionsOf, placed as placeOf, runsLinux, runsSketches, speaksChip, writtenPin, type Controller, type Language } from '@coff/sketch';
import { lazy, Suspense, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { aboutProgram } from '../assistant/asks.ts';
import { useNoNext } from '../assistant/use-writes.ts';
import { COMMANDS } from '../commands.ts';
import { lineAt, placeAt, startOfLine } from '../code/cm-edit.ts';
import { libraryIn, type Finding } from '../code/cm-findings.ts';
import { keptAs, setRoom, useRoom } from '../code/cm-kept.ts';
import { boardsOf } from '../boards-alone.ts';
import { dockAt, LETTERS, USUAL } from '../code/cm-room.ts';
import { Ink } from '../code/Ink.tsx';
import { whereInAssembly } from '../code/asm-words.ts';
import { dropCompiled } from '../code/compiled.ts';
import { blinkAssembly, STARTER_ASSEMBLY } from '../code/start-asm.ts';
import { blinkIdf, countIdf, STARTER_IDF } from '../code/start-idf.ts';
import { blinkFor, STARTER_MICROBIT, startsIn } from '../code/start.ts';
import { forChip, keepIn } from '../code/written.ts';
import type { Edit, Place } from '../code/types.ts';
import { useCheck } from '../code/use-check.ts';
import { MOD } from '../files.ts';
import { piecesOf } from '../highlight.ts';
import { useOffers } from '../menu.ts';
import { setPanels, usePanels } from '../panels.ts';
import { readPlot } from '../plot.ts';
import { linesOf, moreOf, sameMore, textOf, whereIs, withText, type OpenFile } from '../program.ts';
import type { Loaded, Run } from '../run.ts';
import { namesOf } from '../names.ts';
import { app, edit, say, useApp, useText } from '../store.ts';
import { TILES } from '../tiles/texts-tiles.ts';
import type { TilesHandle } from '../tiles/TilesPane.tsx';
import { setView, speechOf, useView } from '../tiles/view-choice.ts';
import { ViewSwitch } from '../tiles/ViewSwitch.tsx';
import { changedFiles, lastOpen, noteOpen, setClosed, useClosed } from '../tabs.ts';
import { CODE } from '../texts-code.ts';
import { B } from '../texts-boards.ts';
import { D } from '../texts-desk.ts';
import { FEED } from '../texts-feed.ts';
import { MACHINE } from '../texts-machine.ts';
import { SHOP } from '../texts-library.ts';
import { M } from '../texts-menu.ts';
import { S } from '../texts-serial.ts';
import { USB } from '../texts-usb.ts';
import { SWAP } from '../texts-swap.ts';
import { TREE } from '../texts-tree.ts';
import { STARTER, STARTER_LINUX, STARTER_PYTHON, T } from '../texts.ts';
import type { Help } from '../writing.ts';
import { Button } from './Button.tsx';
import { ChatAsk } from './ChatAsk.tsx';
import { CodeLanguage } from './CodeLanguage.tsx';
import { Divider } from './Divider.tsx';
import type { EditorHandle } from './Editor.tsx';
import { bringFiles } from './bring.ts';
import { addFile, belongs, FileTabs, takePicked, type TabsHandle } from './FileTabs.tsx';
import { FileTree } from './FileTree.tsx';
import { Icon } from './Icon.tsx';
import { BoardOptions } from './BoardOptions.tsx';
import { OpenCompiled, takeCompiled } from './OpenCompiled.tsx';
import { Plotter } from './Plotter.tsx';
import { Popup } from './Popup.tsx';
import { useStacked } from './stacked.ts';
import { filledWith } from './Steps.tsx';
import { TextSteps } from './TextSteps.tsx';
import { asText, LineChoice, LineWords, sentLines, SerialSend } from './SerialSend.tsx';
import { UsbScreen } from './UsbScreen.tsx';
import { plugIn, useWhyOff } from './why-off.ts';

// Both are loaded when somebody opens the code, so that the program opens as fast as before.
const Editor = lazy(() => import('./Editor.tsx'));
const Libraries = lazy(() => import('./Libraries.tsx').then((m) => ({ default: m.Libraries })));
const SplitCode = lazy(() => import('./SplitCode.tsx'));
const Blocks = lazy(() => import('./Blocks.tsx').then((m) => ({ default: m.Blocks })));
const TilesPane = lazy(() => import('../tiles/TilesPane.tsx').then((m) => ({ default: m.TilesPane })));
const Machine = lazy(() => import('./Machine.tsx').then((m) => ({ default: m.Machine })));
const ChipPanel = lazy(() => import('./ChipPanel.tsx').then((m) => ({ default: m.ChipPanel })));

export interface CodeHandle {
  /** What stands for a pin in the program that is open: its own number, or that of the board's pin its wires lead to. */
  pinsFor: (end: End) => string[];
  /** Writes at the cursor. */
  write: (words: string) => void;
}

export interface CodeProps {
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
/** Letters that can be read from the last row of a class. */
const BIG_LETTERS = 22;
/** Below this many pixels the file tree lies over the program, as style-tree.css says. */
const TREE_OVER = 560;

/** The program of a board, and what it says. */
export function CodePane(props: CodeProps) {
  const { project, items, picked, onClose } = props;
  const text = useText();
  const room = useRoom();
  const { big } = usePanels();
  const letters = big ? Math.max(BIG_LETTERS, room.letters) : room.letters;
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
  // A program that was compiled elsewhere is looked at, not written.
  const Code = board && languageOf(board.item, board.placed.language) === 'compiled' ? Machine : BoardCode;
  return (
    <section className="code-pane" aria-label={text(T.program)} style={{ '--letters': `${letters}px`, '--dock': `${room.dock * 100}%` } as React.CSSProperties}>
      {!board || !runsSketches(board.item) ? (
        <>
          <header>
            <strong>{text(T.program)}</strong>
            <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
          </header>
          <p className="quiet code-none">{text(board ? T.programSilent : T.programNoBoard)}</p>
        </>
      ) : (
        <Suspense fallback={null}>
          <Code key={board.placed.uid} {...props} {...board} letters={letters}>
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
          </Code>
        </Suspense>
      )}
    </section>
  );
}

type Side = 'problems' | 'serial' | 'plot' | 'values' | 'chip' | 'usb';

function BoardCode({ project, items, placed, item, run, only, onOnly, blocks, onBlocks, handle, onCode, onLanguage, onSwap, onPower, onClose, onShow, letters, children }: CodeProps & { placed: Placed; item: Item; letters: number; children: ReactNode }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const id = useApp((s) => s.id);
  const room = useRoom();
  const { uid } = placed;
  const changed = useMemo(() => changedFiles(id, project, uid), [id, project, uid]);
  const linux = runsLinux(item);
  const language = languageOf(item, placed.language ?? (placed.code === undefined ? startsIn(item) : undefined));
  const python = language === 'python';
  const assembly = language === 'assembly';
  const starter = (l: Language) => (linux ? STARTER_LINUX : l === 'python' ? (startsIn(item) ? STARTER_MICROBIT : STARTER_PYTHON) : l === 'assembly' ? STARTER_ASSEMBLY : STARTER)[lang];
  // The language goes into the project too, so that everybody who reads it knows.
  const write = (code: string) => (python && !placed.language ? onLanguage(uid, language, code) : onCode(uid, code));
  const more = useMemo(() => moreOf(project, placed), [project.libraries, placed.files, placed.options]);
  // The editor knows only one kind of line end, and whoever changes the text counts in it.
  const main = (placed.code ?? starter(language)).replace(/\r\n?/g, '\n');
  /** The file that is open. It may be gone, for example after an undo step. */
  const [wanted, setFile] = useState<OpenFile>(() => lastOpen(`${id}.${uid}`).file);
  const file = wanted !== undefined && textOf(wanted, more) === undefined ? undefined : wanted;
  const value = file === undefined ? main : textOf(file, more)!.replace(/\r\n?/g, '\n');
  /** A program for ESP-IDF, which begins with app_main(). */
  const idf = !python && !assembly && isApp(main, more);
  /** Blocks, text or both. A file that has no blocks is shown as text. */
  const speech = speechOf(item, language, file);
  const wantedView = useView(id);
  const view = speech ? wantedView : 'code';
  const tiles = useRef<TilesHandle>(null);
  /** Offered as long as nothing was written. */
  const blink = file === undefined && !linux && value === (idf ? STARTER_IDF[lang] : starter(language)) ? (assembly ? blinkAssembly(item) : idf ? (blinkIdf(item) ?? countIdf) : blinkFor(item, language))?.[lang] : undefined;
  /** The words that the window of the libraries begins with. */
  const [shelf, setShelf] = useState<string>();
  /** Words for the search among the ready blocks. */
  const [sought, setSought] = useState('');
  const editor = useRef<EditorHandle>(null);
  const [help, setHelp] = useState<Help | null>(null);
  const [stops, setStops] = useState(NO_STOPS);
  const [steps, setSteps] = useState({ undo: false, redo: false });
  const panels = usePanels();
  const tabs = useRef<TabsHandle>(null);
  const body = useRef<HTMLDivElement>(null);
  /** The second file beside the first one. `null` stands for the program itself. */
  const [pair, setPair] = useState(() => lastOpen(`${id}.${uid}`).pair);
  const sideEditor = useRef<EditorHandle>(null);
  const [sideStops, setSideStops] = useState(NO_STOPS);
  const [sideSteps, setSideSteps] = useState({ undo: false, redo: false });
  /** Which of the two was used last: undo and search belong to that one. */
  const [onSide, setOnSide] = useState(false);
  /** The cursor was in the text last, and not on the desk. So "undo" in the menu means the text. */
  const [inText, setInText] = useState(false);
  const [side, setSide] = useState<Side>('serial');
  /** The line that is being written. A half written word is no mistake yet. */
  const [busy, setBusy] = useState<number>();
  const loaded = run?.programs.get(uid);
  const controller = run?.controller(uid);
  const fresh = loaded?.source === main && loaded.language === language && sameMore(loaded.more, more, placed);
  const place = useMemo((): Place => ({ project, items, board: placed, item, language, file }), [project, items, placed, item, language, file]);
  const hurry = useRef(false);
  const checked = useCheck(value, place, fresh ? loaded : undefined, controller, hurry);
  const list = [...checked.findings.filter((f) => lineAt(checked.source, f.from) !== busy), ...checked.others];
  const textIn = (f: OpenFile): string => (f === file ? checked.source : f === undefined ? main : (textOf(f, more) ?? ''));
  const wrong = checked.source === value ? list.find((f) => f.level === 'wrong') : undefined;
  const crashed = fresh && !!controller?.problem;
  /** Under this name the editor keeps the undo steps and stops of each file. */
  const keyOf = (f: OpenFile) => `${id}.${uid}${f === undefined ? '' : `/${f}`}`;
  const second = pair === undefined ? undefined : pair === null || textOf(pair, more) !== undefined ? { file: pair ?? undefined } : undefined;
  const two = !!second && second.file !== file && view === 'code';
  const names = (placed.files ?? []).map((f) => f.name).filter((n) => belongs(n, language));
  const closed = useClosed(`${id}.${uid}`);
  const stacked = useStacked(body, two || view === 'both', panels.tree);
  const stopsIn = (f: OpenFile) => (f === file ? stops : two && f === second.file ? sideStops : (keptAs(`${keyOf(f)}.${language}`)?.stops ?? NO_STOPS));
  // Line numbers belong to the program they were set in. The board may still run the one before.
  useEffect(() => {
    if (!fresh || !controller) return;
    const files = loaded.program?.files ?? [''];
    run!.stopAt(uid, new Set(files.flatMap((f, i) => stopsIn(i ? f : undefined).flatMap((l) => lineOf(files, i ? f : undefined, l) ?? []))));
  }, [controller, stops, sideStops, fresh, file, two]);

  /** What the editor does as soon as it shows another file. */
  const then = useRef<(e: EditorHandle) => void>(undefined);
  /** A button of a notice may be pressed long after it was made. */
  const shown = useRef(file);
  shown.current = file;
  useEffect(() => noteOpen(`${id}.${uid}`, { file, pair }), [id, uid, file, pair]);
  const show = (to: OpenFile, line?: number, col = 1) => {
    editor.current?.flush();
    if (to !== undefined && closed.includes(to)) setClosed(`${id}.${uid}`, closed.filter((n) => n !== to));
    if (to !== shown.current) {
      // It stands beside the program already: the two change places.
      if (second && second.file === to) {
        sideEditor.current?.flush();
        setSideStops(stopsIn(shown.current));
        setPair(shown.current ?? null);
      }
      then.current = line === undefined ? undefined : (e) => e.go(line, col);
      setStops(stopsIn(to));
      setBusy(undefined);
      setFile(to);
    } else if (line !== undefined) editor.current?.go(line, col);
    if (line !== undefined && view === 'tiles') requestAnimationFrame(() => tiles.current?.go(placeAt(textIn(to), line, col)));
  };
  useEffect(() => {
    if (editor.current) then.current?.(editor.current);
    then.current = undefined;
  }, [file]);
  const put = (to: OpenFile, change: Edit, source: string) => {
    if (to === file) return editor.current?.put(change, source);
    show(to);
    then.current = (e) => e.put(change, source);
  };
  const closeTab = (name: string) => {
    setClosed(`${id}.${uid}`, [...closed.filter((n) => names.includes(n) && n !== name), ...(name.startsWith(LIBRARY_FOLDER) ? [] : [name])]);
    if (name !== file) return;
    const left = names.filter((n) => n === name || !closed.includes(n));
    show(left[left.indexOf(name) - 1]);
  };
  const split = (to: OpenFile | 'none') => {
    sideEditor.current?.flush();
    setOnSide(false);
    if (to === 'none') return setPair(undefined);
    setSideStops(stopsIn(to));
    setPair(to ?? null);
  };
  /** The editor that undo, redo and the search belong to. */
  const acting = () => (two && onSide ? sideEditor.current : editor.current);
  useEffect(() => {
    const look = (e: Event) => {
      const to = e.target as Element | null;
      // Whoever opens the menu still means the place where he was before.
      if (!to?.closest || to === document.body || to.closest('.menus, .popup, dialog')) return;
      const code = to.closest('.code-pane');
      setInText(!!code);
      if (to.closest('.code-body')) setOnSide(!!to.closest('.code-side'));
    };
    window.addEventListener('focusin', look);
    window.addEventListener('pointerdown', look, true);
    return () => {
      window.removeEventListener('focusin', look);
      window.removeEventListener('pointerdown', look, true);
    };
  }, []);
  const go = (f: Finding) => show(f.file, lineAt(textIn(f.file), f.from), f.from - startOfLine(textIn(f.file), f.from) + 1);
  /** The program with the last letters, which the desk hears about a moment later. */
  const latest = () => {
    editor.current?.flush();
    sideEditor.current?.flush();
    const now = app().history.now;
    const board = now.items.find((i) => i.uid === uid) ?? placed;
    return { code: board.code?.replace(/\r\n?/g, '\n') ?? main, more: moreOf(now, board) };
  };
  const start = () => {
    const { code, more } = latest();
    if (placed.code === undefined && code === main) write(code);
    const { problem } = build(code, item, language, more);
    if (problem) show(problem.file, problem.line, problem.col);
    setSide((now) => (problem ? 'problems' : now === 'problems' ? 'serial' : now));
    if (run) run.start(uid, code, language, more);
    else onPower(true);
  };
  const bring = (files: readonly ProgramFile[]): void => show(bringFiles(uid, files, placed.code === undefined || main === starter(language), language, speaksChip(boardOf(item))));
  const openCompiled = (saved: string, name: string) => {
    const { code } = latest();
    keepIn(`${id}.${uid}`, language, code);
    onLanguage(uid, 'compiled', saved);
    say({ tr: MACHINE.opened.tr.replace('{}', name), en: MACHINE.opened.en.replace('{}', name) }, { label: T.undo, run: () => (onLanguage(uid, language, code), say(null)) });
  };
  useImperativeHandle(handle, () => ({
    pinsFor: ([owner, pin]) => (owner === uid ? [pin] : (editor.current?.leads([owner, pin]) ?? [])).flatMap((id) => writtenPin(item, id, language) ?? []),
    write: (words) => editor.current?.write(words),
  }));
  const says = help?.says ? text(help.says) : help && !help.own && COMMANDS[help.name] ? text(COMMANDS[help.name]!) : '';
  const running = !!controller && !controller.problem;
  const hand = run?.hand(uid);
  /** Another board goes on when this one is stopped or paused. */
  const several = boardsOf(project, items).length > 1;
  const same = running && fresh && !hand?.stopped;
  const halted = same && (run!.paused || !!hand?.paused);
  /** What the blocks say about mistakes, and what the variables hold. Both stay the same object as long as nothing has changed. */
  const calm = useMemo(() => ({ source: checked.source, findings: checked.findings.filter((f) => lineAt(checked.source, f.from) !== busy) }), [checked, busy]);
  const values = useMemo(() => (same && loaded.program ? () => loaded.program!.values(controller.machine, halted) : undefined), [same, loaded, controller, halted]);
  const over = same && controller.machine.over;
  /** The program waits, because its board is off. */
  const dark = useWhyOff(project, items, run, placed);
  /** The line that the program stands in front of, in its own file. */
  const at = same && loaded.program ? placeOf({ line: controller.machine.line, col: 1, length: 1 }, loaded.program.files) : undefined;
  // Step by step the program is followed into its other files.
  useEffect(() => {
    if (halted && at && at.file !== file && (at.file === undefined || textOf(at.file, more) !== undefined)) show(at.file);
  }, [halted, at?.line, at?.file]);
  /** `Line 3`, and the file it is in when that is another one than the program itself. */
  /** The file is named when it is not the one that everybody thinks of: a further one, or the program itself while another is open. */
  const lineWords = (words: string, line: number | '', f: OpenFile) => words.replace('{}', String(line)) + (line === '' || (f === undefined && (file === undefined || !words.includes('{}'))) ? '' : ` (${f?.replace('libraries/', '') ?? mainOf(language, idf)})`);
  const writeIn = (f: OpenFile) => (code: string) => void (f === undefined ? write(code) : app().id === id && edit(withText(app().history.now, uid, f, code), `code.${uid}.${f}`));
  const sourceOf = (f: OpenFile) => (f === undefined ? main : (textOf(f, more) ?? '').replace(/\r\n?/g, '\n'));
  const jumpFrom = (f: OpenFile) => (source: string, at: number) => {
    const spot = assembly ? whereInAssembly(source, at, f, main, more.files) : whereIs(source, at, f, main, more, python);
    if (!spot) return false;
    const there = spot.file === f ? source : sourceOf(spot.file);
    const line = lineAt(there, spot.at);
    const col = spot.at - startOfLine(there, spot.at) + 1;
    if (two && f === second.file && spot.file === f) sideEditor.current?.go(line, col);
    else show(spot.file, line, col);
    return true;
  };
  /** An empty line or a brace does nothing: the next line that does something is meant. */
  const settleIn = (f: OpenFile) => (line: number) => {
    const { code, more } = latest();
    const { program } = build(code, item, language, more);
    const at = program ? Math.min(...linesOf(program, f).filter((l) => l >= line)) : line;
    return Number.isFinite(at) ? at : undefined;
  };
  const hereIn = (f: OpenFile) => (at && at.file === f && run && (halted || run.pace < 0.2) ? at.line : undefined);
  const options = linux ? [] : optionsOf(item, 'arduino');
  const others: OpenFile[] = [undefined, ...names].filter((n) => n !== file);
  const can = two && onSide ? sideSteps : steps;
  const notRunning = !same && M.notNow;
  const stop = () => (several ? run!.alone([uid], { stopped: true, paused: false }) : onPower(false));
  const pause = () => (several && !run!.paused ? run!.alone([uid], { paused: !halted }) : run!.setPaused(!run!.paused));
  const words = (what: 'undo' | 'redo') => (): Text | undefined => {
    const told = acting()?.told(1)[what === 'undo' ? 'past' : 'future'][0];
    return told && { tr: `${T[what].tr}: ${told.tr}`, en: `${T[what].en}: ${told.en}` };
  };
  const program = useApp((s) => s.history.program);
  const noNext = useNoNext();
  useOffers('code', {
    ...(inText && {
      'edit.undo': { run: () => acting()?.undo(), not: !can.undo && M.noUndo, label: words('undo') },
      'edit.redo': { run: () => acting()?.redo(), not: !can.redo && M.noRedo, label: words('redo') },
      'edit.steps': { run: () => document.querySelector<HTMLElement>('.code-pane .steps-button button')?.click(), not: !can.undo && !can.redo && !program.past.length && !program.future.length && M.stepsNone },
    }),
    'program.run': { run: () => (same ? run!.reset(uid) : start()), ...(same && { label: T.programAgain }) },
    'program.stop': { run: stop, not: run ? !!hand?.stopped && M.notNow : M.notNow, ...(several && { label: B.stop }) },
    'program.pause': { run: pause, not: notRunning, on: halted },
    'program.step': { run: () => run!.step(uid), not: notRunning },
    'program.file': { run: () => tabs.current?.add() },
    'program.tree': { run: () => setPanels({ tree: !panels.tree }), on: panels.tree },
    'program.split': { run: () => split(two ? 'none' : others[0]), on: two, not: !others.length && TREE.needsTwo },
    'program.libraries': { run: () => (editor.current?.flush(), setShelf('')) },
    'program.blocks': { run: () => (setView('code'), onBlocks(view !== 'code' || !blocks)), on: blocks && view === 'code', not: linux && M.noPiece },
    'program.tiles': { run: () => setView('tiles'), on: view === 'tiles', not: !speech && TILES.noFile },
    'program.text': { run: () => setView('code'), on: view === 'code' },
    'program.beside': { run: () => setView('both'), on: view === 'both', not: !speech && TILES.noFile },
    'program.next': { run: () => (view === 'tiles' && setView('both'), acting()?.next()), not: noNext },
    'program.search': { run: () => (view === 'tiles' && setView('both'), acting()?.search()) },
    'program.find': { run: () => tabs.current?.find(), not: !names.length && TREE.needsTwo },
    'program.copy': { run: () => void navigator.clipboard.writeText(acting()?.flush() ?? value).then(() => say(T.copied), () => say(filledWith(M.noCopy, { tr: MOD, en: MOD }))) },
    'program.options': { run: () => document.querySelector<HTMLElement>('.code-pane .options-button button')?.click(), not: !options.length && M.noOptions },
  });
  return (
    <>
      <header>
        {children}
        <Button look="plain" icon="swap" label={text(SWAP.title)} onClick={() => onSwap(uid)} />
        {linux && <span className="quiet">Python 3</span>}
        <CodeLanguage item={item} language={language} idf={idf} name={`${id}.${uid}`} code={() => latest().code} starter={starter} onChange={(to, code) => (setFile(undefined), onLanguage(uid, to, code))} />
        {!!speechOf(item, language) && <ViewSwitch view={view} not={speech ? undefined : TILES.noFile} />}
        {!linux && !assembly && view === 'code' && (
          <button type="button" className="code-blocks-toggle" aria-pressed={blocks} title={text(CODE.blocksHint)} onClick={() => onBlocks(!blocks)}>
            <Icon name="blocks" />
            <span>{text(CODE.blocks)}</span>
          </button>
        )}
        <TextSteps editor={acting} can={can} items={items} />
        {options.length > 0 && (
          <Popup icon="chip" label={text(D.options)} className="options-button">
            {() => (
              <div className="options-popup">
                <BoardOptions placed={placed} item={item} />
              </div>
            )}
          </Popup>
        )}
        {/* Blocks have a size of their own. */}
        {view !== 'tiles' && (
          <label className="button plain code-letters" title={text(CODE.letters)}>
            <Icon name="letters" />
            <select aria-label={text(CODE.letters)} value={room.letters} onChange={(e) => setRoom({ letters: Number(e.target.value) })}>
              {LETTERS.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        {onOnly && <Button look="plain" icon={only ? 'narrow' : 'wide'} label={text(only ? CODE.narrow : CODE.wide)} aria-pressed={only} onClick={() => onOnly(!only)} />}
        <Button look="plain" icon="close" label={text(T.close)} onClick={onClose} />
      </header>
      <FileTabs
        placed={placed}
        language={language}
        linux={linux || (python && startsIn(item) === 'python')}
        code={main}
        more={more}
        open={file}
        bad={new Set(list.map((f) => f.file))}
        onOpen={show}
        onBring={bring}
        onLibraries={assembly ? undefined : () => (editor.current?.flush(), setShelf(''))}
        onCompiled={speaksChip(boardOf(item)) ? (f) => void takeCompiled(f, item, openCompiled) : undefined}
        closed={closed}
        onCloseTab={closeTab}
        changed={changed}
        tree={panels.tree}
        onTree={(tree) => setPanels({ tree })}
        handle={tabs}
      >
        <OpenCompiled item={item} onOpen={openCompiled} />
      </FileTabs>
      <div
        ref={body}
        className={`code-body many ${stacked ? 'stacked' : ''}`}
        data-view={view}
        style={{ '--split': `${panels.split * 100}fr`, '--split-rest': `${100 - panels.split * 100}fr` } as React.CSSProperties}
        {...dropCompiled((f) => void takeCompiled(f, item, openCompiled))}
        onDrop={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          // The editor writes a file where it lands. Between blocks there is no such place, so it comes as a file.
          if ((e.target as Element).closest('.tiles')) void takePicked([...e.dataTransfer.files]).then((found) => found.length && bring(found));
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
          e.preventDefault();
          start();
        }}
      >
        {panels.tree && (
          <FileTree
            placed={placed}
            names={names}
            language={language}
            idf={idf}
            open={file}
            bad={new Set(list.map((f) => f.file))}
            changed={changed}
            onOpen={(f) => {
              show(f);
              // In a small window it lies over the program.
              if ((body.current?.clientWidth ?? 0) <= TREE_OVER) setPanels({ tree: false });
            }}
            onAdd={(name) => addFile(placed, name, show)}
            onClose={() => setPanels({ tree: false })}
          />
        )}
        <Suspense
          fallback={
            <pre className="editor waiting" aria-busy="true" aria-label={text(CODE.loading)}>
              <Ink pieces={piecesOf(value, assembly ? 'assembly' : python)} />
            </pre>
          }
        >
          <Editor
            handle={editor}
            name={keyOf(file)}
            value={value}
            place={place}
            letters={letters}
            onChange={writeIn(file)}
            onJump={jumpFrom(file)}
            checked={checked}
            here={hereIn(file)}
            settle={settleIn(file)}
            onStops={setStops}
            onHelp={useCallback((h: Help | null) => setHelp((now) => (now?.name === h?.name && now?.way === h?.way ? now : h)), [])}
            onShow={onShow}
            onRepaired={() => (hurry.current = true)}
            onSteps={(undo, redo) => setSteps({ undo, redo })}
            onBusy={setBusy}
            onCursor={view === 'both' ? (letter) => tiles.current?.cursor(letter) : undefined}
          />
        </Suspense>
        {speech && view !== 'code' && (
          <Suspense fallback={<div className="tiles" aria-busy="true" />}>
            <TilesPane
              key={`${keyOf(file)}.${speech}`}
              name={keyOf(file)}
              value={value}
              speech={speech}
              place={place}
              editor={editor}
              handle={tiles}
              checked={calm}
              stops={stops}
              settle={settleIn(file)}
              here={hereIn(file)}
              values={values}
              starter={starter(language)}
              onChange={writeIn(file)}
              onShow={onShow}
              isBeside={view === 'both'}
              onText={(letter) => (view === 'tiles' && setView('both'), requestAnimationFrame(() => show(file, lineAt(value, letter), letter - startOfLine(value, letter) + 1)))}
            />
          </Suspense>
        )}
        {two && (
          <Suspense fallback={<div className="code-side" aria-busy="true" />}>
            <SplitCode
              key={keyOf(second.file)}
              place={{ ...place, file: second.file }}
              files={others}
              name={keyOf(second.file)}
              value={sourceOf(second.file)}
              letters={letters}
              loaded={fresh ? loaded : undefined}
              controller={controller}
              here={hereIn(second.file)}
              handle={sideEditor}
              onChange={writeIn(second.file)}
              onJump={jumpFrom(second.file)}
              onStops={setSideStops}
              onSteps={(undo, redo) => setSideSteps({ undo, redo })}
              onPick={split}
              settle={settleIn(second.file)}
              onClose={() => split('none')}
            />
          </Suspense>
        )}
        {blocks && !linux && !assembly && view === 'code' && (
          <Suspense fallback={null}>
            <Blocks key={sought} start={sought} place={file === undefined ? place : { ...place, file: undefined }} source={main} onEdit={(change) => put(undefined, change, main)} onShow={onShow} onClose={() => (onBlocks(false), setSought(''), onShow([]))} />
          </Suspense>
        )}
      </div>
      <div className="code-help">
        {dark ? (
          <>
            <button type="button" className="cm-fix" onClick={() => plugIn(project, uid, run)}>
              {text(FEED.plugIn)}
            </button>
            <p>{dark}</p>
          </>
        ) : help && view !== 'tiles' ? (
          <p title={says}>
            <code>{help.way ?? help.name}</code> {says}
          </p>
        ) : (
          <>
            {blink && (
              <button type="button" className="cm-fix" title={text(assembly ? MACHINE.blinkHint : CODE.blinkHint)} onClick={() => (editor.current ? editor.current.put({ changes: [{ from: 0, to: value.length, insert: blink }] }, value) : write(blink))}>
                {text(idf && !blinkIdf(item) ? CODE.count : CODE.blink)}
              </button>
            )}
            <p>{view !== 'code' ? text(TILES.hint) : file === undefined ? text(assembly ? MACHINE.hint : CODE.hint) : kindOf(file) === 'other' ? text(CODE.hintText) : text(CODE.hintFile).replace('{}', mainOf(language, idf))}</p>
          </>
        )}
      </div>
      <div className="code-run">
        <Button look={same ? 'soft' : 'main'} icon={same ? 'turn' : 'play'} label={text(same ? T.programAgain : T.programRun)} title={`${MOD}Enter`} onClick={() => (same ? run!.reset(uid) : start())} />
        {run && (
          <>
            <Button look="plain" icon="stop" label={text(several ? B.stop : T.programStop)} disabled={several && !!hand?.stopped} onClick={stop} />
            {same && <Button look="plain" icon={halted ? 'play' : 'pause'} label={text(several ? (halted ? B.goOn : B.pause) : halted ? T.timeGo : T.timeStop)} onClick={pause} />}
            {same && <Button look="plain" icon="step" label={text(T.programStep)} onClick={() => run.step(uid)} />}
          </>
        )}
        <span className={`code-state ${wrong || dark ? 'wrong' : same && !over ? 'on' : ''}`} role="status">
          {wrong && !crashed && view === 'tiles' && wrong.file === file ? text(TILES.wrong) : lineWords(text(crashed ? T.programStopped : wrong ? T.programWrong : dark ? (hand?.unplugged ? B.states.unplugged : CODE.noPower) : hand?.stopped ? B.states.stopped : over ? T.programOver : halted ? (run!.paused ? T.timeStopped : B.states.paused) : same ? T.programOn : running && !controller.machine.over ? T.programChanged : T.programReady), wrong ? lineAt(textIn(wrong.file), wrong.from) : (at?.line ?? controller?.machine.line ?? ''), crashed ? controller.problem!.file : wrong ? wrong.file : halted ? at?.file : undefined)}
        </span>
      </div>
      <Monitor
        controller={controller}
        project={project}
        items={items}
        variables={fresh ? loaded : undefined}
        idf={idf}
        halted={halted}
        language={language}
        terminal={linux}
        run={run ?? undefined}
        dock={{
          side,
          onSide: setSide,
          count: list.length,
          bad: list.some((f) => f.level === 'wrong'),
          still: halted,
          problems: list.length ? (
            <ul className="problems">
              {list.map((f) => (
                <Problem key={`${f.file}${f.from}.${f.text.en}`} finding={f} line={lineAt(textIn(f.file), f.from)} onGo={() => go(f)} onFix={(change) => put(f.file, change, textIn(f.file).replace(/\r\n?/g, '\n'))} onShow={onShow} onLook={(words) => (editor.current?.flush(), setShelf(words))} />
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
      {shelf !== undefined && !forChip(language) && (
        <Suspense fallback={null}>
          <Libraries
            project={project}
            placed={placed}
            item={item}
            language={python ? 'python' : 'arduino'}
            source={main}
            first={shelf}
            onClose={() => setShelf(undefined)}
            onWrite={(change) => (put(undefined, change, main), editor.current?.flush())}
            onOpen={(f, line, col) => (setShelf(undefined), show(f, line, col))}
            onBlock={(words) => (setShelf(undefined), setSought(words), onBlocks(true))}
          />
        </Suspense>
      )}
    </>
  );
}

function Problem({ finding, line, onGo, onFix, onShow, onLook }: { onLook: (words: string) => void; finding: Finding; line: number; onGo: () => void; onFix: (edit: Finding['fixes'][number]['edit']) => void; onShow: (ends: readonly End[]) => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { level, fixes, shows = [] } = finding;
  const library = libraryIn(finding.text.en);
  return (
    <li className={level} onPointerEnter={() => shows.length && onShow(shows)} onPointerLeave={() => shows.length && onShow([])}>
      <button type="button" title={text(CODE.toLine)} onClick={onGo}>
        <Icon name={level === 'wrong' ? 'danger' : 'warn'} size={17} />
        <b>{(finding.file ? `${finding.file.replace('libraries/', '')}, ${text(T.programLine).toLocaleLowerCase(lang)}` : text(T.programLine)).replace('{}', String(line))}</b>
        <span>{text(finding.text)}</span>
      </button>
      {fixes.map((f) => (
        <button key={f.label.en} type="button" className="cm-fix" onClick={() => onFix(f.edit)}>
          {text(f.label)}
        </button>
      ))}
      {library && (
        <button type="button" className="cm-fix" onClick={() => onLook(library)}>
          {text(SHOP.search)}
        </button>
      )}
      {level === 'wrong' && <ChatAsk about={aboutProgram({ file: finding.file, line, text: finding.text })} />}
    </li>
  );
}

/** The monitor as the lower part of the code window: it lists the mistakes too, can be folded away and made larger. */
export interface Dock {
  side: Side;
  onSide: (side: Side) => void;
  count: number;
  /** One of them keeps the program from running. */
  bad: boolean;
  /** The time stands still, so what the last step has changed can be shown. */
  still?: boolean;
  problems: ReactNode;
}

/** What the program writes, what it is told, and the values of its variables. */
export function Monitor({ controller, project, items, variables, halted = false, language = 'arduino', idf = false, terminal = runsLinux(controller?.item), run, dock }: { controller: Controller | undefined; run?: Run | undefined; project: Project; items: Items; variables?: Loaded | undefined; halted?: boolean; idf?: boolean; language?: Language; /** A Raspberry Pi has a terminal, not a serial line to the computer. */ terminal?: boolean; dock?: Dock }) {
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
  const lines = sentLines(controller);
  const line = lines.find((l) => l.pin === pin);
  const words = line ? asText(line.bytes) : (controller?.text ?? '');
  const python = language === 'python' && !terminal;
  const names = useMemo(() => namesOf(project, items, text), [project, items, text]);
  const list = variables?.program?.values(controller?.machine, halted) ?? [];
  const chip = forChip(language);
  useEffect(() => {
    const p = paper.current;
    if (p && low.current) p.scrollTop = p.scrollHeight;
  }, [words, side, folded]);
  const computer = controller?.computer;
  const plots = controller && !line && (side === 'plot' || readPlot(words, 1).rows.length > 0);
  const showing: Side = side === 'problems' && dock ? 'problems' : side === 'usb' && computer ? 'usb' : side === 'chip' && chip ? 'chip' : side === 'values' && list.length ? 'values' : side === 'plot' && plots ? 'plot' : 'serial';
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
        {computer && tab('usb', USB.tab, USB.hint)}
        {plots && tab('plot', T.plotter, T.plotterHint)}
        {list.length > 0 && tab('values', T.values)}
        {chip && tab('chip', MACHINE.chip, MACHINE.chipHint)}
        <span className="gap" />
        {!folded && showing === 'serial' && lines.length > 0 && <LineChoice lines={lines} value={line ? pin : ''} onChoose={setPin} names={names} />}
        {!folded && (showing === 'serial' || showing === 'plot') && !line && words && <Button look="plain" icon="trash" label={text(T.monitorClear)} onClick={() => controller!.clear()} />}
        {!folded && showing === 'usb' && <Button look="plain" icon="trash" label={text(USB.clear)} onClick={() => computer!.clear()} />}
        {dock && <Button look="plain" icon={folded ? 'up' : 'down'} label={text(folded ? CODE.unfold : CODE.fold)} aria-expanded={!folded} onClick={() => setRoom({ folded: !folded })} />}
      </header>
      {folded ? null : showing === 'problems' ? (
        dock!.problems
      ) : showing === 'usb' ? (
        <UsbScreen host={computer!} />
      ) : showing === 'chip' ? (
        <Suspense fallback={null}>
          <ChipPanel controller={controller} program={variables?.program} still={!!dock?.still} letters={room.letters} />
        </Suspense>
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
            {words || <em>{text(line ? S.silent : language === 'python' ? T.monitorEmptyPython : idf ? T.monitorEmptyIdf : chip ? MACHINE.silent : T.monitorEmpty)}</em>}
          </pre>
          {line && <LineWords line={line} names={names} />}
          {line ? line.into && <SerialSend key={line.pin} controller={controller!} run={run} over={line} /> : controller && <SerialSend controller={controller} run={run} terminal={terminal} python={python} waits={python && (!!controller.problem || words.endsWith('>>> '))} />}
        </>
      )}
    </div>
  );
}
