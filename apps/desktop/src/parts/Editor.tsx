import type { Item } from '@coff/catalog';
import { wordsFor, type Language, type Problem, type Word, type Words } from '@coff/sketch';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { COMMANDS } from '../commands.ts';
import { highlight, plainWay } from '../highlight.ts';
import { useText } from '../store.ts';
import { T } from '../texts.ts';

/** Height of a line in the editor, in pixels. The style sheet uses the same. */
const LINE = 22;
const KEYWORDS = ['if', 'else', 'for', 'while', 'switch', 'case', 'break', 'return', 'int', 'long', 'float', 'bool', 'byte', 'String', 'const', 'void', 'unsigned', 'true', 'false'];
const PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"' };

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

/** What the word at the cursor means. */
export interface Help {
  name: string;
  way?: string | undefined;
}

/** A text field that colours the program, counts the lines and knows the commands. */
export function Editor({ value, onChange, item, language, problem, warnings = [], here, stops, onStop, onHelp, handle }: Props) {
  const text = useText();
  const field = useRef<HTMLTextAreaElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(0);
  /** Which suggestion is marked. Null while the list is closed. */
  const [choice, setChoice] = useState<number | null>(null);
  const pieces = useMemo(() => highlight(value, language === 'python'), [value, language]);
  const lines = useMemo(() => value.split('\n'), [value]);
  const words = useMemo(() => wordsFor(item, value), [item, value]);
  const start = useMemo(() => wordStart(value, caret), [value, caret]);
  const offers = useMemo(() => (choice === null ? [] : suggest(words, value, start, caret)), [choice, words, value, start, caret]);
  const open = offers.length > 0;

  useEffect(() => onHelp(helpAt(words, value, caret)), [words, value, caret]);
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

  const accept = (word: Word) => {
    setChoice(null);
    const called = word.kind === 'function' && value[caret] !== '(';
    const empty = called && word.ways.length > 0 && word.ways.every((w) => /\(\)$/.test(w));
    type(word.name + (called ? '()' : ''), start, caret, start + word.name.length + (called ? (empty ? 2 : 1) : 0));
  };

  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const f = e.currentTarget;
    const [a, b] = [f.selectionStart, f.selectionEnd];
    const act = (what: () => void) => {
      e.preventDefault();
      what();
    };
    if (open && choice !== null) {
      if (e.key === 'ArrowDown') return act(() => setChoice((choice + 1) % offers.length));
      if (e.key === 'ArrowUp') return act(() => setChoice((choice + offers.length - 1) % offers.length));
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.ctrlKey && !e.metaKey)) return act(() => accept(offers[choice % offers.length]!));
      if (e.key === 'Escape') return act(() => setChoice(null));
    }
    if (e.ctrlKey || e.metaKey) {
      if (e.key === '/') return act(() => note(a, b));
      if (e.key === ' ') return act(() => setChoice(0));
      return;
    }
    if (e.key === 'Escape') return act(() => f.blur());
    if (e.key === 'Tab') {
      if (a === b && !e.shiftKey) return act(() => type('  ', a, b));
      return act(() => shift(a, b, e.shiftKey));
    }
    if (e.key === 'Enter') {
      const line = value.slice(value.lastIndexOf('\n', a - 1) + 1, a);
      const indent = /^[ \t]*/.exec(line)![0];
      const opens = /\{\s*$/.test(line);
      const closes = opens && value[b] === '}';
      return act(() => type(`\n${indent}${opens ? '  ' : ''}${closes ? `\n${indent}` : ''}`, a, b, a + 1 + indent.length + (opens ? 2 : 0)));
    }
    if (e.key === '}' && a === b) {
      const from = value.lastIndexOf('\n', a - 1) + 1;
      if (value[a] === '}') return act(() => (f.setSelectionRange(a + 1, a + 1), setCaret(a + 1)));
      if (a - from >= 2 && /^\s+$/.test(value.slice(from, a))) return act(() => type('}', a - 2, a));
    }
    if ((e.key === ')' || e.key === ']' || e.key === '"') && a === b && value[a] === e.key) return act(() => (f.setSelectionRange(a + 1, a + 1), setCaret(a + 1)));
    const partner = PAIRS[e.key];
    if (partner && a !== b) return act(() => type(e.key + value.slice(a, b) + partner, a, b));
    if (partner && /^[\s;,)\]}]?$/.test(value[a] ?? '') && !(e.key === '"' && /[\w"]$/.test(value.slice(0, a)))) return act(() => type(e.key + partner, a, b, a + 1));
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
  const shift = (a: number, b: number, back: boolean) => swap(a, b, (l) => (back ? l.replace(/^ {1,2}|^\t/, '') : l && `  ${l}`));
  const note = (a: number, b: number) => {
    const [from, to] = block(a, b);
    const all = value.slice(from, to).split('\n').every((l) => !l.trim() || /^\s*\/\//.test(l));
    swap(a, b, (l) => (all ? l.replace(/^(\s*)\/\/ ?/, '$1') : l.trim() ? l.replace(/^(\s*)/, '$1// ') : l));
  };

  const [row, column] = placeOf(value, start);
  /** Where the list has no room below the line it goes above it. */
  const view = frame.current;
  const above = !!view && (row + 1) * LINE + 10 + offers.length * 26 > view.scrollTop + view.clientHeight && row * LINE - view.scrollTop > offers.length * 26;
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
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          rows={lines.length}
          onChange={(e) => {
            const at = e.target.selectionStart;
            const typed = (e.nativeEvent as InputEvent).inputType === 'insertText';
            setCaret(at);
            setChoice(typed && /[A-Za-z_]\w$|\.$/.test(e.target.value.slice(0, at)) ? 0 : null);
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
          <ul className="offers" role="listbox" style={{ top: above ? row * LINE - 14 : (row + 1) * LINE + 2, left: `clamp(0px, ${column}ch, ${Math.max(0, (view ? view.scrollLeft + view.clientWidth : 400) - 312)}px)`, translate: above ? '0 -100%' : undefined }}>
            {offers.map((w, i) => (
              <li key={w.name} role="option" aria-selected={i === choice! % offers.length} onPointerDown={(e) => (e.preventDefault(), accept(w))}>
                <code>{w.name}</code>
                <em>{w.kind === 'own' ? text(T.yourName) : shortWay(w)}</em>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export const Ink = ({ pieces }: { pieces: ReturnType<typeof highlight> }) => pieces.map(([words, ink], i) => (ink ? <span key={i} className={`ink-${ink}`}>{words}</span> : words));

const shortWay = (w: Word): string => (w.ways[0] ? plainWay(w.ways[0]).slice(w.name.length) : '');

const widthOf = (words: string): number => [...words].reduce((n, c) => (c === '\t' ? n + 2 - (n % 2) : n + 1), 0);

const placeOf = (value: string, at: number): [row: number, column: number] => {
  const before = value.slice(0, at);
  return [before.split('\n').length - 1, widthOf(before.slice(before.lastIndexOf('\n') + 1))];
};

const wordStart = (value: string, at: number): number => at - /\w*$/.exec(value.slice(0, at))![0].length;

/** Inside a comment or a text nothing is suggested. */
function isPlain(value: string, at: number): boolean {
  let done = 0;
  for (const [words, ink] of highlight(value.slice(0, at))) {
    done += words.length;
    if (done === at) return ink !== 'note' && ink !== 'text' && ink !== 'head';
  }
  return true;
}

function suggest(words: Words, value: string, start: number, at: number): Word[] {
  if (!isPlain(value, at)) return [];
  const typed = value.slice(start, at);
  const owner = value[start - 1] === '.' ? /(\w+)\.$/.exec(value.slice(0, start))?.[1] : undefined;
  if (value[start - 1] === '.' && !owner) return [];
  const from = owner ? words.members.get(owner)?.values() : words.all.values();
  if (!from || (!owner && !typed)) return [];
  const low = typed.toLowerCase();
  // The word that is being typed is no suggestion, unless it stands somewhere else too.
  const whole = typed + /^\w*/.exec(value.slice(at))![0];
  const alone = value.split(new RegExp(`\\b${whole}\\b`)).length <= 2;
  const list = [...from, ...(owner ? [] : KEYWORDS.map((name): Word => ({ name, kind: 'constant', ways: [] })))];
  const seen = new Set<string>();
  return list
    .filter((w) => w.name.toLowerCase().startsWith(low) && !(w.kind === 'own' && (w.name === typed || (w.name === whole && alone))) && !seen.has(w.name) && seen.add(w.name))
    .sort((a, b) => rank(a, typed) - rank(b, typed) || a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, 8);
}

/** The program's own names first, then commands that are explained, then the rest. */
const rank = (w: Word, typed: string): number => (w.name.startsWith(typed) ? 0 : 4) + (w.kind === 'own' ? 0 : w.name in COMMANDS ? 1 : 2);

/** The command at the cursor, or the one whose brackets it stands in. */
function helpAt(words: Words, value: string, caret: number): Help | null {
  const named = (name: string, end: number): Help | null => {
    const owner = /(\w+)\.\w*$/.exec(value.slice(0, end))?.[1];
    const word = owner ? words.members.get(owner)?.get(name) : words.all.get(name);
    const full = owner ? `${owner}.${name}` : name;
    if (!word || (word.kind === 'own' && !(name in COMMANDS))) return !owner && Object.hasOwn(COMMANDS, name) ? { name } : null;
    return { name: owner && !Object.hasOwn(COMMANDS, full) ? name : full, way: word.ways[0] && plainWay(word.ways[0]) };
  };
  if (!isPlain(value, caret)) return null;
  const end = caret + /^\w*/.exec(value.slice(caret))![0].length;
  const here = /[A-Za-z_]\w*$/.exec(value.slice(0, end));
  const found = here && named(here[0], end);
  if (found) return found;
  let depth = 0;
  for (let i = caret - 1; i >= 0 && !/[;{}]/.test(value[i]!); i--) {
    if (value[i] === ')') depth++;
    else if (value[i] === '(' && depth-- === 0) {
      const name = /([A-Za-z_]\w*)\s*$/.exec(value.slice(0, i));
      return name && named(name[1]!, name.index + name[1]!.length);
    }
  }
  return null;
}
