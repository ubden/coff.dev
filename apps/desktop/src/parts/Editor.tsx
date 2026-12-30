import type { Item } from '@coff/catalog';
import { wordsFor, wordsForPython, type Language, type Problem, type Word } from '@coff/sketch';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { highlight, plainWay } from '../highlight.ts';
import { useText } from '../store.ts';
import { T } from '../texts.ts';
import { helpAt, IMPORTS, indentAfter, indentOfPartner, suggest, wordStart, type Help } from '../writing.ts';

export type { Help };

/** Height of a line in the editor, in pixels. The style sheet uses the same. */
const LINE = 22;
/** The same for a line in the list of suggestions. */
const OFFER = 26;
const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };

export interface EditorHandle {
  /** Puts the cursor there and shows the place. */
  go: (line: number, col: number) => void;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  item: Item;
  language: Language;
  /** Places to underline. */
  problem?: Problem | undefined;
  warnings?: readonly Problem[];
  /** The line the program stands in front of. */
  here?: number | undefined;
  stops: ReadonlySet<number>;
  onStop: (line: number) => void;
  onHelp: (help: Help | null) => void;
  handle?: Ref<EditorHandle>;
}

/** A text field that colours the program, counts the lines and knows the commands. */
export function Editor({ value, onChange, item, language, problem, warnings = [], here, stops, onStop, onHelp, handle }: Props) {
  const text = useText();
  const field = useRef<HTMLTextAreaElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(0);
  /** Which suggestion is marked. Null while the list is closed. */
  const [choice, setChoice] = useState<number | null>(null);
  const python = language === 'python';
  const pieces = useMemo(() => highlight(value, python), [value, python]);
  const lines = useMemo(() => value.split('\n'), [value]);
  const words = useMemo(() => (python ? wordsForPython(value, item) : wordsFor(item, value)), [python, item, value]);
  const start = useMemo(() => wordStart(value, caret), [value, caret]);
  const fitting = useMemo(() => (choice === null ? [] : suggest(words, value, start, caret, python, item)), [choice, words, value, start, caret, python, item]);
  const [row, column] = placeOf(value, start);
  /** Where the list has no room below the line it goes above it, and it is no longer than the room. */
  const view = frame.current;
  const over = view ? row * LINE - view.scrollTop : 0;
  const under = view ? view.scrollTop + view.clientHeight - (row + 1) * LINE : Infinity;
  const above = under < fitting.length * OFFER + 22 && over > under;
  const offers = fitting.slice(0, Math.max(3, Math.floor((Math.max(over, under) - 22) / OFFER)));
  const open = offers.length > 0;
  const list = useId();

  useEffect(() => onHelp(helpAt(words, value, caret, python)), [words, value, caret, python]);
  useLayoutEffect(() => {
    const h: EditorHandle = {
      go: (line, col) => {
        const f = field.current;
        if (!f) return;
        const at = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0) + Math.min(col - 1, lines[line - 1]?.length ?? 0);
        f.focus();
        f.setSelectionRange(at, at);
        setCaret(at);
        reveal(line);
      },
    };
    if (typeof handle === 'function') handle(h);
    else if (handle) handle.current = h;
  });
  const reveal = (line: number) => {
    const f = frame.current;
    if (!f) return;
    const y = (line - 1) * LINE;
    if (y < f.scrollTop + LINE || y > f.scrollTop + f.clientHeight - 3 * LINE) f.scrollTop = Math.max(0, y - f.clientHeight / 2);
  };
  useEffect(() => {
    if (here) reveal(here);
  }, [here]);

  /** Types through the browser, so that its undo steps know about it. */
  const type = (words: string, from: number, to: number, select = from + words.length) => {
    const f = field.current!;
    f.focus();
    f.setSelectionRange(from, to);
    if (!(words ? document.execCommand('insertText', false, words) : document.execCommand('delete'))) {
      f.setRangeText(words, from, to, 'end');
      onChange(f.value);
    }
    f.setSelectionRange(select, select);
    setCaret(select);
  };

  // `from time import sleep` only names it.
  const isCalled = (word: Word) => word.kind === 'function' && value[caret] !== '(' && !(python && IMPORTS.test(value.slice(0, start)));
  const accept = (word: Word) => {
    const called = isCalled(word);
    const empty = called && word.ways.length > 0 && word.ways.every((w) => /\(\)$/.test(w));
    type(word.name + (called ? '()' : ''), start, caret, start + word.name.length + (called ? (empty ? 2 : 1) : 0));
    // After the typing, which would open the list again.
    setChoice(null);
  };

  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const f = e.currentTarget;
    const [a, b] = [f.selectionStart, f.selectionEnd];
    const act = (what: () => void) => {
      e.preventDefault();
      what();
    };
    const marked = open && choice !== null ? offers[choice % offers.length]! : undefined;
    // The word is complete already, so Enter means a new line.
    const complete = e.key === 'Enter' && marked?.name === value.slice(start, caret) && !isCalled(marked);
    if (complete) setChoice(null);
    else if (marked && choice !== null) {
      if (e.key === 'ArrowDown') return act(() => setChoice((choice + 1) % offers.length));
      if (e.key === 'ArrowUp') return act(() => setChoice((choice + offers.length - 1) % offers.length));
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) return act(() => accept(marked));
      if (e.key === 'Escape') return act(() => setChoice(null));
    }
    if (e.ctrlKey || e.metaKey) {
      if (e.key === '/') return act(() => note(a, b));
      if (e.key === ' ') return act(() => setChoice(0));
      return;
    }
    if (e.key === 'Escape') return act(() => f.blur());
    if (e.key === 'Tab') {
      const column = a - (value.lastIndexOf('\n', a - 1) + 1);
      if (a === b && !e.shiftKey) return act(() => type(python ? ' '.repeat(4 - (column % 4)) : '  ', a, b));
      return act(() => shift(a, b, e.shiftKey));
    }
    if (e.key === 'Enter') {
      const line = value.slice(value.lastIndexOf('\n', a - 1) + 1, a);
      if (python) return act(() => type(`\n${indentAfter(line)}`, a, b));
      const indent = /^[ \t]*/.exec(line)![0];
      const opens = /\{\s*$/.test(line);
      const closes = opens && value[b] === '}';
      return act(() => type(`\n${indent}${opens ? '  ' : ''}${closes ? `\n${indent}` : ''}`, a, b, a + 1 + indent.length + (opens ? 2 : 0)));
    }
    if (e.key === '}' && a === b) {
      const from = value.lastIndexOf('\n', a - 1) + 1;
      if (value[a] === '}') return act(() => (f.setSelectionRange(a + 1, a + 1), setCaret(a + 1)));
      if (!python && a - from >= 2 && /^\s+$/.test(value.slice(from, a))) return act(() => type('}', a - 2, a));
    }
    if (python && e.key === ':' && a === b) {
      const from = value.lastIndexOf('\n', a - 1) + 1;
      const line = value.slice(from, a);
      const indent = indentOfPartner(value.slice(0, from), line);
      if (indent !== undefined) return act(() => type(`${indent}${line.trimStart()}:`, from, a));
    }
    const quote = e.key === '"' || (python && e.key === "'");
    if ((e.key === ')' || e.key === ']' || quote) && a === b && value[a] === e.key) return act(() => (f.setSelectionRange(a + 1, a + 1), setCaret(a + 1)));
    const partner = quote || !/["']/.test(e.key) ? PAIRS[e.key] : undefined;
    // After a letter it is the end of a text or an apostrophe. But f"..." begins one.
    const ends = quote && /["'\p{L}\p{N}_]$/u.test(value.slice(0, a)) && !(python && /(?:^|[^\p{L}\p{N}_])[bfrBFR]{1,2}$/u.test(value.slice(0, a)));
    if (partner && a !== b) return act(() => type(e.key + value.slice(a, b) + partner, a, b));
    if (partner && /^[\s;:,)\]}]?$/.test(value[a] ?? '') && !ends) return act(() => type(e.key + partner, a, b, a + 1));
    // In front of a line it goes back by one step.
    if (python && e.key === 'Backspace' && a === b) {
      const spaces = /(?:^|\n)( +)$/.exec(value.slice(0, a))?.[1]?.length;
      if (spaces) return act(() => type('', a - (spaces % 4 || 4), a));
    }
    // Between an empty pair both go at once.
    if (e.key === 'Backspace' && a === b && a > 0 && PAIRS[value[a - 1]!] === value[a] && value[a] !== undefined) return act(() => type('', a - 1, a + 1));
  };

  /** The lines that are touched by the selection. */
  const block = (a: number, b: number): [number, number] => {
    const from = value.lastIndexOf('\n', a - 1) + 1;
    const end = value.indexOf('\n', b > a && value[b - 1] === '\n' ? b - 1 : b);
    return [from, end < 0 ? value.length : end];
  };
  const swap = (a: number, b: number, change: (line: string) => string) => {
    const [from, to] = block(a, b);
    const next = value.slice(from, to).split('\n').map(change).join('\n');
    const single = a === b;
    type(next, from, to);
    const f = field.current!;
    if (single) f.setSelectionRange(Math.max(from, a + next.length - (to - from)), Math.max(from, a + next.length - (to - from)));
    else f.setSelectionRange(from, from + next.length);
  };
  const shift = (a: number, b: number, back: boolean) => swap(a, b, (l) => (back ? l.replace(python ? /^ {1,4}|^\t/ : /^ {1,2}|^\t/, '') : l && `${python ? '    ' : '  '}${l}`));
  const note = (a: number, b: number) => {
    const [from, to] = block(a, b);
    const lines = value.slice(from, to).split('\n');
    const all = lines.every((l) => !l.trim() || (python ? /^\s*#/ : /^\s*\/\//).test(l));
    if (!python) return swap(a, b, (l) => (all ? l.replace(/^(\s*)\/\/ ?/, '$1') : l.trim() ? l.replace(/^(\s*)/, '$1// ') : l));
    // All in one column, so that the lines keep their places in the blocks when the sign goes away again.
    const column = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
    swap(a, b, (l) => (all ? l.replace(/^(\s*)# ?/, '$1') : l.trim() ? `${l.slice(0, column)}# ${l.slice(column)}` : l));
  };

  const marks = [...(problem ? [{ ...problem, kind: 'wrong' }] : []), ...warnings.map((w) => ({ ...w, kind: 'odd' }))].filter((m) => m.line >= 1 && m.line <= lines.length);
  return (
    <div className="editor" ref={frame}>
      <div className="editor-lines">
        {lines.map((_, i) => (
          <button key={i} type="button" tabIndex={-1} className={`${stops.has(i + 1) ? 'stop' : ''} ${problem?.line === i + 1 ? 'wrong' : ''}`} title={text(T.stopHere)} aria-pressed={stops.has(i + 1)} onClick={() => onStop(i + 1)}>
            {i + 1}
          </button>
        ))}
      </div>
      <div className="editor-page">
        {here !== undefined && <span className="editor-here" style={{ top: (here - 1) * LINE }} />}
        <pre aria-hidden="true">
          <Ink pieces={pieces} />
          {'\n'}
        </pre>
        {marks.map((m) => {
          const line = lines[m.line - 1]!;
          const from = widthOf(line.slice(0, m.col - 1));
          return <span key={`${m.kind}${m.line}.${m.col}.${m.text.en}`} className={`editor-mark ${m.kind}`} style={{ top: m.line * LINE - 3, left: `${from}ch`, width: `${Math.max(1, Math.min(m.length, Math.max(1, line.length - m.col + 1)))}ch` }} />;
        })}
        <textarea
          ref={field}
          value={value}
          aria-label={text(T.program)}
          aria-autocomplete="list"
          {...(open && { 'aria-controls': list, 'aria-activedescendant': `${list}${choice! % offers.length}` })}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          rows={lines.length}
          onChange={(e) => {
            const at = e.target.selectionStart;
            const typed = (e.nativeEvent as InputEvent).inputType === 'insertText';
            setCaret(at);
            setChoice(typed && /[\p{L}_][\p{L}\p{N}_]$|\.$/u.test(e.target.value.slice(0, at)) ? 0 : null);
            onChange(e.target.value);
          }}
          onSelect={(e) => {
            const at = e.currentTarget.selectionStart;
            if (at !== caret) (setCaret(at), setChoice(null));
          }}
          onBlur={() => setChoice(null)}
          onKeyDown={key}
        />
        {open && (
          <ul id={list} className="offers" role="listbox" aria-label={text(T.programOffers)} style={{ top: above ? row * LINE - 14 : (row + 1) * LINE + 2, left: `clamp(0px, ${column}ch, ${Math.max(0, (view ? view.scrollLeft + view.clientWidth : 400) - 312)}px)`, translate: above ? '0 -100%' : undefined }}>
            {offers.map((w, i) => (
              <li key={w.name} id={`${list}${i}`} role="option" aria-selected={i === choice! % offers.length} onPointerDown={(e) => (e.preventDefault(), accept(w))}>
                <code>{w.name}</code>
                <em>{w.kind === 'own' ? text(T.yourName) : shortWay(w, python)}</em>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export const Ink = ({ pieces }: { pieces: ReturnType<typeof highlight> }) => pieces.map(([words, ink], i) => (ink ? <span key={i} className={`ink-${ink}`}>{words}</span> : words));

const shortWay = (w: Word, python: boolean): string => {
  const way = w.ways[0];
  if (!way) return '';
  // A module that the program does not have yet: `import time`.
  if (way.startsWith('import ')) return way;
  return (python ? way.replace(/=[^,)]+/g, '').replace(/([(,] ?)\*, /g, '$1') : plainWay(way)).slice(w.name.length);
};

const widthOf = (words: string): number => [...words].reduce((n, c) => (c === '\t' ? n + 2 - (n % 2) : n + 1), 0);

const placeOf = (value: string, at: number): [row: number, column: number] => {
  const before = value.slice(0, at);
  return [before.split('\n').length - 1, widthOf(before.slice(before.lastIndexOf('\n') + 1))];
};
