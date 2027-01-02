import type { Text } from '@coff/catalog';
import type { End } from '@coff/project';
import { boardOf, planOf, wordsFor, wordsForPython, type Words } from '@coff/sketch';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type Ref } from 'react';
import { leads } from '../code/blocks.ts';
import { assemblyEditor } from '../code/cm-asm.ts';
import { textSteps } from '../code/cm-steps.ts';
import { openEditor, type Pen, type Wants } from '../code/cm-editor.ts';
import type { Finding } from '../code/cm-findings.ts';
import type { Label } from '../code/cm-labels.ts';
import { offersAt, pinAt } from '../code/links.ts';
import { pinOfPort } from '../code/asm-pins.ts';
import type { Block, Edit, Place } from '../code/types.ts';
import { wholeOf } from '../code/whole.ts';
import { ghostWriter } from '../assistant/finish.ts';
import { useBlocks } from '../content.ts';
import { allFiles, moreOf } from '../program.ts';
import { say, useApp } from '../store.ts';
import type { Help } from '../writing.ts';

export interface EditorHandle {
  /** Puts the cursor there and shows the place. */
  go: (line: number, col: number) => void;
  /** Tells about the last letters at once and returns the whole program. */
  flush: () => string;
  /** Does what a button for a repair or a block says. When the program is no longer the one it was made for, nothing happens. */
  put: (edit: Edit, source: string) => void;
  /** Writes at the cursor. */
  write: (words: string) => void;
  /** Pins of the board that a pin of a part is wired to. */
  leads: (end: End) => string[];
  undo: () => void;
  redo: () => void;
  search: () => void;
  /** Asks the assistant for the next words at the cursor. */
  next: () => void;
  /** The last steps in words, so many in each direction. */
  told: (most?: number) => { past: Text[]; future: Text[] };
  /** The program stops in front of this line, or no longer. */
  stop: (line: number) => void;
  /** Lights up the letters of a block that is chosen beside the program. */
  light: (span: { from: number; to: number } | undefined) => void;
}

/** What was found out about a program, a moment after it was written. */
export interface Checked {
  source: string;
  findings: readonly Finding[];
  labels: readonly Label[];
  /** What was found in the other files of the program. */
  others: readonly Finding[];
}

interface Props {
  /** Under this name its undo steps are found again. */
  name: string;
  value: string;
  onChange: (value: string) => void;
  /** Goes to where the name at this place is written. False: nobody knows. */
  onJump: (source: string, at: number) => boolean;
  place: Place;
  /** Pixels of the letters. */
  letters: number;
  checked: Checked;
  /** The line the program stands in front of. */
  here: number | undefined;
  /** The line for a breakpoint, from this one on. */
  settle: (line: number) => number | undefined;
  onStops: (lines: readonly number[]) => void;
  onHelp: (help: Help | null) => void;
  /** Pins that light up in the drawing. */
  onShow: (ends: readonly End[]) => void;
  onRepaired: () => void;
  onSteps: (undo: boolean, redo: boolean) => void;
  /** The line that is being written, until the person stops. */
  onBusy: (line: number | undefined) => void;
  /** The letter where the cursor is. */
  onCursor?: ((letter: number) => void) | undefined;
  handle: Ref<EditorHandle>;
}

/** The program as it is written. It is loaded when somebody opens the code for the first time. */
export default function Editor(props: Props) {
  const { name, value, place, letters, checked, here, handle } = props;
  const lang = useApp((s) => s.lang);
  const { language } = place;
  const python = language === 'python';
  const host = useRef<HTMLDivElement>(null);
  const pen = useRef<Pen>(null);
  const latest = useRef(props);
  latest.current = props;
  const ready = useRef<readonly Block[]>([]);
  ready.current = useBlocks();

  // Another program gets its own editor before the text below is set, or its text would land in the one that is leaving.
  useLayoutEffect(() => {
    let last: { source: string; project: Place['project']; words: Words } | undefined;
    const now = () => latest.current;
    const plan = language === 'assembly' ? planOf(boardOf(place.item)?.chip.model ?? '') : undefined;
    const wants: Wants = {
      key: `${name}.${language}`,
      value: now().value,
      python,
      own: plan && assemblyEditor(plan, lang, () => now().place.board.files ?? []),
      lang,
      place: () => now().place,
      words: (source) => {
        const { item, project, board, file } = now().place;
        if (last?.source !== source || last.project !== project) {
          const more = moreOf(project, board);
          last = { source, project, words: python ? wordsForPython(source, item, more) : wordsFor(item, source, allFiles(board.code ?? '', more, false).flatMap((f) => (f.file === file ? [] : [f.text]))) };
        }
        return last.words;
      },
      offers: (source, at) => plan ? null : offersAt(source, at, now().place, lang, ready.current),
      pinAt: (source, at) => {
        if (plan) return pinOfPort(source, at, now().place);
        const { text, start } = wholeOf(source, now().place);
        return pinAt(text, start + at, now().place);
      },
      // The other language has its own editor. What this one still had to say is too late then.
      changed: (code) => now().name === name && now().place.language === language && now().onChange(code),
      jump: (source, at) => now().onJump(source, at),
      settle: (line) => now().settle(line),
      stops: (lines) => now().onStops(lines),
      help: (h) => now().onHelp(h),
      shows: (ends) => now().onShow(ends),
      repaired: () => now().onRepaired(),
      says: (why) => say(why),
      steps: (undo, redo) => now().onSteps(undo, redo),
      busy: (line) => now().onBusy(line),
      ghost: ghostWriter(() => now().place),
      at: (letter) => now().onCursor?.(letter),
    };
    const made = openEditor(host.current!, wants);
    pen.current = made;
    return () => {
      made.close();
      pen.current = null;
    };
  }, [name, language, lang]);

  // At once, and not after the next letter: what the editor told a moment ago comes back here.
  useLayoutEffect(() => pen.current?.set(value), [value]);
  useEffect(() => pen.current?.mark(checked.source, checked.findings, checked.labels), [checked, name, language, lang]);
  useEffect(() => pen.current?.here(here), [here, name, language, lang]);
  useEffect(() => pen.current?.view.requestMeasure(), [letters]);
  useImperativeHandle(handle, () => ({
    go: (line, col) => pen.current?.go(line, col),
    flush: () => pen.current?.flush() ?? latest.current.value,
    put: (edit, source) => void (pen.current?.flush() === source && pen.current.put(edit)),
    write: (words) => pen.current?.write(words),
    leads: (end) => leads(latest.current.place, end),
    undo: () => pen.current?.undo(),
    redo: () => pen.current?.redo(),
    search: () => pen.current?.search(),
    next: () => pen.current?.next(),
    told: (most) => (pen.current ? textSteps(pen.current.view.state, most) : { past: [], future: [] }),
    stop: (line) => pen.current?.stop(line),
    light: (span) => pen.current?.light(span),
  }));

  return <div className="editor" ref={host} />;
}
