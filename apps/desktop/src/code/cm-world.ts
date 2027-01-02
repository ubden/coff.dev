import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyField, historyKeymap, redo, undo } from '@codemirror/commands';
import { bracketMatching, indentUnit, StreamLanguage, type StreamParser } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { EditorState, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap } from '@codemirror/view';
import type { Text } from '@coff/catalog';
import { OWN_ROOM } from '@coff/project';
import { PHRASES } from '../texts-code.ts';
import { difference } from './cm-edit.ts';
import { keep, keptAs } from './cm-kept.ts';
import { calmDown, margin, marks, setFindings, talk } from './cm-marks.ts';
import { paint } from './cm-paint.ts';
import { searching } from './cm-search.ts';

/** The editor for the program of a world. It looks like the one for programs of boards. */

/** Milliseconds after the last key until the world is built again. */
const PAUSE = 700;

const WORDS = new Set('async await break case catch class const continue default delete do else extends finally for function if in instanceof let new of return static super switch this throw try typeof var void while yield'.split(' '));
const VALUES = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);

/** Just enough of JavaScript to give its words their colours. */
const script: StreamParser<{ quote: string; note: boolean }> = {
  startState: () => ({ quote: '', note: false }),
  token(s, state) {
    if (state.note || s.match('/*')) {
      state.note = !s.match(/^.*?\*\//);
      if (state.note) s.skipToEnd();
      return 'comment';
    }
    if (!state.quote && s.eatSpace()) return null;
    if (!state.quote && s.match('//')) return s.skipToEnd(), 'comment';
    if (!state.quote && /["'`]/.test(s.peek() ?? '')) state.quote = s.next()!;
    if (state.quote) {
      for (let c = s.next(); c !== undefined && c !== null; c = s.next()) {
        if (c === '\\') s.next();
        else if (c === state.quote) return (state.quote = ''), 'string';
      }
      // Only a text in such quotes goes on in the next line.
      if (state.quote !== '`') state.quote = '';
      return 'string';
    }
    if (s.match(/^(?:0x[\da-f]+|\d+(?:\.\d*)?(?:e[+-]?\d+)?|\.\d+)/i)) return 'number';
    const word = s.match(/^[\p{L}_$][\p{L}\p{N}_$]*/u) as RegExpMatchArray | null;
    if (word) return WORDS.has(word[0]) ? 'keyword' : VALUES.has(word[0]) ? 'atom' : s.match(/^\s*\(/, false) ? 'variableName.function' : 'variableName';
    s.next();
    return 'operator';
  },
  languageData: { commentTokens: { line: '//' }, closeBrackets: { brackets: ['(', '[', '{', "'", '"', '`'] } },
};

export interface WorldWants {
  /** Under this name the undo steps are found again. */
  key: string;
  value: string;
  lang: 'tr' | 'en';
  label: string;
  changed: (code: string) => void;
}
export interface WorldPen {
  /** The program was changed by somebody else. */
  set: (value: string) => void;
  /** What is wrong in a line of `source`. Without words nothing is wrong any more. */
  mark: (source: string, line: number | undefined, why: Text | undefined) => void;
  go: (line: number) => void;
  undo: () => void;
  redo: () => void;
  close: () => void;
}

const FIELDS = { history: historyField };
const plain = (text: string): string => text.replace(/\r\n?/g, '\n');

export function openWorldEditor(parent: HTMLElement, w: WorldWants): WorldPen {
  const text = (t: Text) => t[w.lang];
  let told = plain(w.value);
  let timer = 0;
  const flush = () => {
    clearTimeout(timer);
    const now = view.state.doc.toString();
    if (now !== told) w.changed((told = now));
  };
  const extensions: Extension[] = [
    margin(() => undefined, ''),
    marks,
    highlightSpecialChars(),
    history(),
    drawSelection(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    highlightSelectionMatches({ minSelectionLength: 2, highlightWordAroundCursor: false }),
    StreamLanguage.define(script),
    paint(false),
    bracketMatching(),
    closeBrackets(),
    indentUnit.of('  '),
    EditorState.tabSize.of(2),
    EditorState.changeFilter.of((t) => t.newDoc.length <= OWN_ROOM.code || t.newDoc.length <= t.startState.doc.length),
    EditorState.phrases.of(Object.fromEntries(Object.entries(PHRASES).map(([k, v]) => [k, v[w.lang]]))),
    EditorView.contentAttributes.of({ 'aria-label': w.label, autocapitalize: 'off', autocorrect: 'off' }),
    talk.of({ text, repair: () => undefined, shows: () => undefined }),
    searching(text),
    // Tab goes on to the next control, as in every other form. Ctrl+] moves a line in.
    keymap.of([...closeBracketsKeymap, ...searchKeymap.filter((k) => k.key !== 'Mod-Alt-g'), ...historyKeymap, ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter')]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) {
        clearTimeout(timer);
        timer = window.setTimeout(flush, PAUSE);
      }
      if (u.focusChanged && !u.view.hasFocus) flush();
    }),
  ];
  const before = keptAs(w.key);
  let state: EditorState | undefined;
  try {
    state = before && EditorState.fromJSON(before.state, { extensions }, FIELDS);
  } catch {
    // What was kept does not fit: begin anew.
  }
  const view = new EditorView({ parent, state: state ?? EditorState.create({ doc: told, extensions }) });
  const adopt = (next: string): void => {
    const changes = difference(view.state.doc.toString(), next);
    told = next;
    if (changes) view.dispatch({ changes, userEvent: 'set' });
    clearTimeout(timer);
  };
  adopt(told);
  window.addEventListener('coff:leaving', flush);
  return {
    set(value) {
      const next = plain(value);
      if (next !== told) adopt(next);
    },
    mark(source, line, why) {
      if (view.state.doc.toString() !== plain(source)) return;
      const at = line === undefined || line > view.state.doc.lines ? undefined : view.state.doc.line(Math.max(1, line));
      const from = at ? at.from + /^\s*/.exec(at.text)![0].length : 0;
      view.dispatch({ effects: setFindings.of(at && why ? [{ from: Math.min(from, at.to), to: at.to, level: 'wrong', text: why, fixes: [] }] : []) });
    },
    go(line) {
      const { from } = view.state.doc.line(Math.max(1, Math.min(view.state.doc.lines, line)));
      view.dispatch({ selection: { anchor: from }, effects: [EditorView.scrollIntoView(from, { y: 'center' }), calmDown.of(null)] });
      view.focus();
    },
    undo: () => (undo(view), view.focus()),
    redo: () => (redo(view), view.focus()),
    close() {
      flush();
      window.removeEventListener('coff:leaving', flush);
      keep(w.key, { text: view.state.doc.toString(), state: view.state.toJSON(FIELDS), stops: [], top: view.scrollDOM.scrollTop });
      view.destroy();
    },
  };
}
