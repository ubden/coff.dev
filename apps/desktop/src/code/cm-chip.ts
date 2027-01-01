import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionStatus, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyField, historyKeymap, indentLess, indentMore, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { cppLanguage } from '@codemirror/lang-cpp';
import { bracketMatching, codeFolding, foldKeymap, indentUnit } from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from '@codemirror/search';
import { EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, type Command } from '@codemirror/view';
import type { Lang, Text } from '@coff/catalog';
import { CHIP_ROOM } from '@coff/project';
import { chipWords, type ChipWord } from '@coff/sketch';
import { PHRASES } from '../texts-code.ts';
import { CHIP_HELP } from '../texts-chips.ts';
import { el } from './cm-dom.ts';
import { difference } from './cm-edit.ts';
import type { Finding } from './cm-findings.ts';
import { keep, keptAs } from './cm-kept.ts';
import { calmDown, margin, marks, setFindings, talk } from './cm-marks.ts';
import { paint } from './cm-paint.ts';
import { searching } from './cm-search.ts';
import { brace, enter, semicolon, tab, type Stroke } from './cm-strokes.ts';

/** The editor for the two files of a chip. It looks and works like the one for programs of boards, without breakpoints and pins. */

/** Milliseconds after the last key until the chip on the desk changes. */
const PAUSE = 280;

export interface ChipWants {
  /** Under this name the undo steps are found again. */
  key: string;
  value: string;
  /** The program, or else the description. */
  program: boolean;
  lang: Lang;
  label: string;
  changed: (text: string) => void;
  /** The word that the cursor stands on. */
  help: (word: ChipWord | undefined) => void;
  steps: (undo: boolean, redo: boolean) => void;
  /** The text would be longer than a project can hold. */
  full: (letters: number) => void;
}

export interface ChipPen {
  set: (value: string) => void;
  mark: (source: string, findings: readonly Finding[]) => void;
  go: (line: number, col: number) => void;
  flush: () => string;
  undo: () => void;
  redo: () => void;
  search: () => void;
  close: () => void;
}

const stroke = (what: (source: string, from: number, to: number) => Stroke | undefined): Command => (view) => {
  const { state } = view;
  const { from, to } = state.selection.main;
  const s = what(state.doc.toString(), from, to);
  if (!s) return false;
  view.dispatch({ changes: s.change, selection: EditorSelection.cursor(s.cursor), scrollIntoView: true, userEvent: 'input' });
  return true;
};

const letters = EditorView.inputHandler.of((view, from, to, words) => {
  if (from !== to) return false;
  const source = view.state.doc.toString();
  if (words === ';' && semicolon(source, from)) {
    view.dispatch({ selection: { anchor: from + 1 }, userEvent: 'input.type' });
    return true;
  }
  const s = words === '}' && source[from] !== '}' ? brace(source, from) : undefined;
  if (!s) return false;
  view.dispatch({ changes: s.change, selection: { anchor: s.cursor }, scrollIntoView: true, userEvent: 'input.type' });
  return true;
});

const KINDS = { function: 'function', constant: 'constant', type: 'class', field: 'own' } as const;

/** Names of the interface and of the program itself, for the letters that were typed. */
function offers(text: (t: Text) => string) {
  const known = chipWords();
  // Those that every chip needs come first.
  const order = Object.keys(CHIP_HELP);
  const explained = (w: ChipWord): (() => HTMLElement) | undefined => {
    const says = CHIP_HELP[w.name];
    return says || w.way ? () => el('div', 'cm-explain', ...(w.way ? [el('code', '', w.way)] : []), ...(says ? [el('p', '', text(says))] : [])) : undefined;
  };
  const optionOf = (w: ChipWord, boost: number): Completion => {
    const info = explained(w);
    return { label: w.name, type: KINDS[w.kind], detail: w.kind === 'function' ? (w.way?.slice(w.way.indexOf('(')) ?? '') : '', boost, ...(info && { info }), apply: w.kind === 'function' ? called(w) : w.name };
  };
  const called = (w: ChipWord) => (view: EditorView, _: Completion, from: number, to: number) => {
    // The brackets are there already when a name is changed.
    const open = view.state.sliceDoc(to, to + 1) === '(';
    const empty = /\(\)$/.test(w.way ?? '');
    view.dispatch({ changes: { from, to, insert: open ? w.name : `${w.name}()` }, selection: { anchor: from + w.name.length + (open ? 0 : empty ? 2 : 1) }, userEvent: 'input.complete' });
  };
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[A-Za-z_]\w*/);
    const from = word?.from ?? context.pos;
    const before = context.state.sliceDoc(context.state.doc.lineAt(from).from, from);
    if (/\/\/|^\s*#|"[^"]*$/.test(before.replace(/"(?:\\.|[^"\\])*"/g, ''))) return null;
    const dot = /(^|[\s{,])\.$/.test(before);
    if (!dot && !context.explicit && (word?.to ?? from) - from < 2) return null;
    if (dot) return { from, options: [...known.values()].filter((w) => w.kind === 'field').map((w) => optionOf(w, 0)), validFor: /^\w*$/ };
    if (/(\.|->)$/.test(before)) return null;
    const source = context.state.doc.toString().replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"/g, ' ');
    const own = new Set([...source.matchAll(/[A-Za-z_]\w*/g)].map((m) => m[0]).filter((name) => !known.has(name) && name.length > 2));
    if (word) own.delete(word.text);
    return { from, options: [...[...known.values()].filter((w) => w.kind !== 'field').map((w) => optionOf(w, CHIP_HELP[w.name] ? 80 - order.indexOf(w.name) : 0)), ...[...own].map((label): Completion => ({ label, type: 'own', boost: 10 }))], validFor: /^\w*$/ };
  };
}

function extensions(w: ChipWants): Extension {
  const text = (t: Text) => t[w.lang];
  const indent: Command = (view) => (view.state.selection.main.empty ? stroke((source, at) => ({ change: { from: at, to: at, insert: tab(source, at, false) }, cursor: at + tab(source, at, false).length }))(view) : indentMore(view));
  return [
    margin(() => undefined, ''),
    marks,
    codeFolding(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    highlightSelectionMatches({ minSelectionLength: 2, highlightWordAroundCursor: false }),
    // The description is no C++, whose grammar would find no pairs of brackets in it.
    ...(w.program ? [cppLanguage] : []),
    paint(false),
    bracketMatching(),
    Prec.highest(EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '"'], before: ')]}:;>,' } }])),
    closeBrackets(),
    ...(w.program ? [letters, autocompletion({ override: [offers(text)], icons: false, activateOnTypingDelay: 60, tooltipClass: () => 'cm-offers', optionClass: (c) => `is-${c.type}` })] : []),
    indentUnit.of('  '),
    EditorState.tabSize.of(2),
    EditorState.changeFilter.of((t) => {
      const letters = w.program ? CHIP_ROOM.program : CHIP_ROOM.description;
      if (t.newDoc.length <= letters || t.newDoc.length <= t.startState.doc.length) return true;
      w.full(letters);
      return false;
    }),
    EditorState.phrases.of(Object.fromEntries(Object.entries(PHRASES).map(([k, v]) => [k, v[w.lang]]))),
    EditorView.contentAttributes.of({ 'aria-label': w.label, autocapitalize: 'off', autocorrect: 'off' }),
    EditorView.cursorScrollMargin.of({ x: 24, y: 44 }),
    talk.of({ text, repair: () => undefined, shows: () => undefined }),
    searching(text),
    keymap.of([
      { key: 'Tab', run: (view) => (completionStatus(view.state) === 'active' && acceptCompletion(view)) || indent(view), shift: indentLess },
      { key: 'Enter', run: (view) => (completionStatus(view.state) === 'active' && acceptCompletion(view)) || stroke((source, from, to) => enter(source, from, to, false))(view) },
      // The window runs the chip with this.
      { key: 'Mod-Enter', run: () => true },
      ...closeBracketsKeymap,
      ...searchKeymap.filter((k) => k.key !== 'Mod-Alt-g'),
      ...historyKeymap,
      ...foldKeymap,
      ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter'),
    ]),
  ];
}

const FIELDS = { history: historyField };
const plain = (text: string): string => text.replace(/\r\n?/g, '\n');

export function openChipEditor(parent: HTMLElement, w: ChipWants): ChipPen {
  let told = plain(w.value);
  let pause = 0;
  const flush = (): string => {
    clearTimeout(pause);
    const now = view.state.doc.toString();
    if (now !== told) {
      told = now;
      w.changed(now);
    }
    return now;
  };
  let [word, stepsTold] = ['', ''];
  const listen = EditorView.updateListener.of((u) => {
    if (u.docChanged) {
      clearTimeout(pause);
      pause = window.setTimeout(flush, PAUSE);
    }
    if (u.docChanged || u.selectionSet) {
      const { head } = u.state.selection.main;
      const at = u.state.wordAt(head);
      const name = at ? u.state.sliceDoc(at.from, at.to) : '';
      if (name !== word) (word = name), w.help(w.program ? (chipWords().get(name) ?? chipWords().get(`.${name}`) ?? (CHIP_HELP[name] && { name, kind: 'function' })) : undefined);
    }
    const steps = `${undoDepth(u.state) > 0}${redoDepth(u.state) > 0}`;
    if (steps !== stepsTold) (stepsTold = steps), w.steps(undoDepth(u.state) > 0, redoDepth(u.state) > 0);
    if (u.focusChanged && !u.view.hasFocus) flush();
  });
  const all = [extensions(w), listen];
  const before = keptAs(w.key);
  let state: EditorState | undefined;
  try {
    state = before && EditorState.fromJSON(before.state, { extensions: all }, FIELDS);
  } catch {
    // What was kept does not fit: begin anew.
  }
  const view = new EditorView({ parent, state: state ?? EditorState.create({ doc: told, extensions: all }) });
  const adopt = (next: string): void => {
    const change = difference(view.state.doc.toString(), next);
    told = next;
    if (change) view.dispatch({ changes: change, userEvent: 'set' });
    clearTimeout(pause);
  };
  adopt(told);
  if (before) requestAnimationFrame(() => (view.scrollDOM.scrollTop = before.top));
  // The project is saved when the window closes, so it has to know the last letters before that.
  window.addEventListener('coff:leaving', flush);
  return {
    set: (value) => {
      const next = plain(value);
      // What comes back is what the editor told before, and by now somebody may have written on.
      if (next !== told) adopt(next);
    },
    mark: (source, findings) => {
      if (view.state.doc.toString() === source) view.dispatch({ effects: setFindings.of(findings) });
    },
    go: (line, col) => {
      const at = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
      const anchor = Math.min(at.from + Math.max(0, col - 1), at.to);
      view.dispatch({ selection: { anchor }, effects: [EditorView.scrollIntoView(anchor, { y: 'center' }), calmDown.of(null)] });
      view.focus();
    },
    flush,
    undo: () => (undo(view), view.focus()),
    redo: () => (redo(view), view.focus()),
    search: () => void openSearchPanel(view),
    close: () => {
      flush();
      window.removeEventListener('coff:leaving', flush);
      keep(w.key, { text: view.state.doc.toString(), state: view.state.toJSON(FIELDS), stops: [], top: view.scrollDOM.scrollTop });
      view.destroy();
    },
  };
}
