import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { addCursorAbove, addCursorBelow, defaultKeymap, history, historyField, historyKeymap, indentLess, indentMore, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { cppLanguage } from '@codemirror/lang-cpp';
import { pythonLanguage } from '@codemirror/lang-python';
import { bracketMatching, codeFolding, foldGutter, foldKeymap, foldState, indentUnit } from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, searchKeymap } from '@codemirror/search';
import { ChangeSet, EditorSelection, EditorState, Prec, type Extension } from '@codemirror/state';
import { drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, rectangularSelection, type Command } from '@codemirror/view';
import type { Text } from '@coff/catalog';
import type { End } from '@coff/project';
import type { Words } from '@coff/sketch';
import type { Written } from '../highlight.ts';
import { CODE, PHRASES } from '../texts-code.ts';
import { T } from '../texts.ts';
import { helpAt, type Help } from '../writing.ts';
import { completion, shownBy, type Helper } from './cm-complete.ts';
import { icon } from './cm-dom.ts';
import { difference, valueAt } from './cm-edit.ts';
import type { Finding } from './cm-findings.ts';
import { askGhost, ghost, type GhostWriter } from './cm-ghost.ts';
import { keep, keptAs } from './cm-kept.ts';
import { labels, setLabels, type Label } from './cm-labels.ts';
import { lit as litPart, setLit } from './cm-lit.ts';
import { calmDown, findings, margin, marks, setFindings, setHere, setStops, stopLines, talk, toggleStop } from './cm-marks.ts';
import { paint } from './cm-paint.ts';
import { searching } from './cm-search.ts';
import { back, brace, colon, enter, semicolon, tab, type Stroke } from './cm-strokes.ts';
import { tips } from './cm-tips.ts';
import type { Edit, Offer, Place } from './types.ts';

/** The editor of the code window: CodeMirror with what a program for a board needs. */

/** Milliseconds after the last key until the rest of the window hears about it. */
const PAUSE = 280;
/** The same for what the cursor stands on. */
const GLANCE = 90;

export interface Wants {
  /** Under this name the undo steps are found again. */
  key: string;
  value: string;
  python: boolean;
  /** For a program that is neither a sketch nor Python: what reads, explains and offers in place of the usual. */
  own?: Own | undefined;
  lang: 'tr' | 'en';
  place: () => Place;
  words: (source: string) => Words;
  offers: (source: string, at: number) => { from: number; to: number; offers: Offer[] } | null;
  /** What the cursor stands on. */
  pinAt: (source: string, at: number) => readonly End[];
  /** The program after a pause, or at once when somebody needs it. */
  changed: (code: string) => void;
  /** Goes to where a name is written, also in another file. */
  jump: (source: string, at: number) => boolean;
  /** The line where a breakpoint can be, from this one on. */
  settle: (line: number) => number | undefined;
  stops: (lines: readonly number[]) => void;
  help: (help: Help | null) => void;
  shows: (ends: readonly End[]) => void;
  /** Something was put right with a button. */
  repaired: () => void;
  /** Why an offer could not be written into the program. */
  says: (why: Text) => void;
  /** Can be undone, can be done again. */
  steps: (undo: boolean, redo: boolean) => void;
  /** A model that writes on behind the cursor. */
  ghost: GhostWriter;
  /** The line that is being written. Its mistakes are told when the person stops. */
  busy: (line: number | undefined) => void;
  /** The letter where the cursor is, while a person works in the text. */
  at: (letter: number) => void;
}

export interface Own {
  written: Written;
  extensions: Extension;
  enter: (source: string, from: number, to: number) => Stroke;
  help: (source: string, at: number) => Help | null;
}

export interface Pen {
  view: EditorView;
  /** The program was changed by somebody else. */
  set: (value: string) => void;
  /** What is wrong in `source`. When the program has changed since, it is dropped. */
  mark: (source: string, findings: readonly Finding[], labels: readonly Label[]) => void;
  here: (line: number | undefined) => void;
  go: (line: number, col: number) => void;
  /** Tells about the last changes at once and returns the program. */
  flush: () => string;
  put: (edit: Edit) => void;
  /** Writes at the cursor, over the number that it touches. */
  write: (words: string) => void;
  undo: () => void;
  redo: () => void;
  search: () => void;
  /** Asks a model for the next words at the cursor. */
  next: () => void;
  /** The program stops in front of this line, or no longer. */
  stop: (line: number) => void;
  /** Lights up these letters: the block that is chosen beside the program. */
  light: (span: { from: number; to: number } | undefined) => void;
  close: () => void;
}

/** Does the same at each cursor. When one of them has nothing to do, the key means what it always does. */
const strokes = (what: (source: string, from: number, to: number) => Stroke | undefined, userEvent = 'input.type'): Command => (view) => {
  const { state } = view;
  if (state.readOnly) return false;
  const source = state.doc.toString();
  const all = state.selection.ranges.map((r) => what(source, r.from, r.to));
  if (all.some((s) => !s)) return false;
  let i = 0;
  const spec = state.changeByRange(() => {
    const { change, cursor } = all[i++]!;
    return { changes: change, range: EditorSelection.cursor(cursor) };
  });
  view.dispatch(state.update(spec, { scrollIntoView: true, userEvent }));
  return true;
};

/** Letters that do more than stand there. */
const letters = (python: boolean) =>
  EditorView.inputHandler.of((view, from, to, words) => {
    if (from !== to || view.state.selection.ranges.length > 1) return false;
    const source = view.state.doc.toString();
    if (words === ';' && !python && semicolon(source, from)) {
      view.dispatch({ selection: { anchor: from + 1 }, userEvent: 'input.type' });
      return true;
    }
    const s = words === '}' && !python && source[from] !== '}' ? brace(source, from) : words === ':' && python ? colon(source, from) : undefined;
    if (!s) return false;
    view.dispatch({ changes: s.change, selection: { anchor: s.cursor }, scrollIntoView: true, userEvent: 'input.type' });
    return true;
  });

function extensions(w: Wants, helper: Helper, repair: (edit: Edit) => void): Extension {
  const { python, lang, own } = w;
  const wide = python || !!own;
  const text = (t: Text) => t[lang];
  const newline = strokes((source, from, to) => (own?.enter(source, from, to) ?? enter(source, from, to, python)), 'input');
  const indent: Command = (view) => {
    if (view.state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
    return strokes((source, at) => ({ change: { from: at, to: at, insert: tab(source, at, wide) }, cursor: at + tab(source, at, wide).length }))(view);
  };
  return [
    margin(w.settle, text(CODE.stop)),
    marks,
    litPart,
    foldGutter({
      markerDOM: (open) => {
        const s = document.createElement('span');
        s.className = `cm-fold ${open ? 'open' : ''}`;
        s.append(icon(open ? 'down' : 'to', 13));
        return s;
      },
    }),
    codeFolding(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    rectangularSelection(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    highlightSelectionMatches({ minSelectionLength: 2, highlightWordAroundCursor: false }),
    own ? own.extensions : python ? pythonLanguage : cppLanguage,
    paint(own?.written ?? python),
    bracketMatching(),
    // A single quote in a sketch is mostly a letter: '\n'. It is written faster than a second one is taken away.
    Prec.highest(EditorState.languageData.of(() => [{ closeBrackets: { brackets: own ? ['(', '"'] : python ? ['(', '[', '{', "'", '"', "'''", '"""'] : ['(', '[', '{', '"'], before: ')]}:;>,' } }])),
    closeBrackets(),
    own ? [] : letters(python),
    indentUnit.of(wide ? '    ' : '  '),
    EditorState.tabSize.of(own ? 8 : python ? 4 : 2),
    EditorState.phrases.of(Object.fromEntries(Object.entries(PHRASES).map(([k, v]) => [k, v[lang]]))),
    EditorView.contentAttributes.of({ 'aria-label': text(T.program), autocapitalize: 'off', autocorrect: 'off' }),
    EditorView.cursorScrollMargin.of({ x: 24, y: 44 }),
    talk.of({ text, repair, shows: (f) => w.shows(f?.shows ?? []) }),
    labels(text, w.shows),
    ghost(w.ghost),
    own ? [] : [completion(helper), tips(helper)],
    searching(text),
    Prec.high(
      EditorView.domEventHandlers({
        mousedown: (e, view) => {
          if (e.button || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
          const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
          if (at === null || !w.jump(view.state.doc.toString(), at)) return false;
          e.preventDefault();
          return true;
        },
      }),
    ),
    keymap.of([
      { key: 'F12', run: (view) => w.jump(view.state.doc.toString(), view.state.selection.main.head) },
      { key: 'Enter', run: newline, shift: newline },
      { key: 'Tab', run: indent, shift: indentLess },
      ...(python ? [{ key: 'Backspace', run: strokes((source, from, to) => (from === to ? back(source, from) : undefined), 'delete.backward') }] : []),
      // The window runs the program with this.
      { key: 'Mod-Enter', run: () => true },
      { key: 'Mod-Alt-ArrowUp', run: addCursorAbove },
      { key: 'Mod-Alt-ArrowDown', run: addCursorBelow },
      ...closeBracketsKeymap,
      ...searchKeymap.filter((k) => k.key !== 'Mod-Alt-g'),
      ...historyKeymap,
      ...foldKeymap,
      ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter'),
    ]),
  ];
}

const FIELDS = { history: historyField, folds: foldState };

export function openEditor(parent: HTMLElement, w: Wants): Pen {
  let told = w.value.replace(/\r\n?/g, '\n');
  let [pause, glance] = [0, 0];
  const put = (view: EditorView, edit: Edit, before = view.state.changes(), userEvent = 'input.complete'): void => {
    if (!edit.changes.length && edit.say) w.says(edit.say);
    const changes = before.compose(ChangeSet.of(edit.changes, before.newLength));
    const cursor = edit.cursor ?? changes.mapPos(view.state.selection.main.head, 1);
    view.dispatch({ changes, selection: { anchor: Math.min(cursor, changes.newLength) }, scrollIntoView: true, userEvent });
  };
  const helper: Helper = { place: w.place, text: (t) => t[w.lang], words: w.words, offers: w.offers, put };
  const flush = (): string => {
    clearTimeout(pause);
    pause = 0;
    const now = view.state.doc.toString();
    if (now !== told) {
      told = now;
      w.changed(now);
    }
    return now;
  };
  /** Whoever works with the blocks beside the program stays there with the keys. */
  const grab = (): void => void (document.activeElement?.closest('.tiles') || view.focus());
  /** One undo step of its own, and the program is read again at once. */
  const repair = (edit: Edit): void => {
    put(view, edit, undefined, 'input.repair');
    grab();
    w.repaired();
    flush();
  };
  let [stopsTold, stepsTold, lit] = ['', '', ''];
  let busyTold: number | undefined;
  const look = () => {
    const { state } = view;
    const source = state.doc.toString();
    const { head } = state.selection.main;
    w.help(w.own ? w.own.help(source, head) : helpAt(w.words(source), source, head, w.python));
    if (view.hasFocus) w.at(head);
    const ends = shownBy(state) ?? (view.hasFocus ? w.pinAt(source, head) : []);
    // Lit up already: it would blink again with every letter.
    if (ends.join('|') === lit) return;
    lit = ends.join('|');
    w.shows(ends);
  };
  const listen = EditorView.updateListener.of((u) => {
    if (u.docChanged) {
      clearTimeout(pause);
      pause = setTimeout(flush, PAUSE) as unknown as number;
    }
    if (u.docChanged || u.selectionSet || u.focusChanged || shownBy(u.state) !== shownBy(u.startState)) {
      clearTimeout(glance);
      glance = setTimeout(look, GLANCE) as unknown as number;
    }
    const lines = stopLines(u.state);
    if (lines.join() !== stopsTold) (stopsTold = lines.join()), w.stops(lines);
    const steps = `${undoDepth(u.state) > 0}${redoDepth(u.state) > 0}`;
    const { busy } = u.state.field(findings);
    const line = busy === undefined ? undefined : u.state.doc.lineAt(busy).number;
    if (line !== busyTold) (busyTold = line), w.busy(line);
    if (steps !== stepsTold) (stepsTold = steps), w.steps(undoDepth(u.state) > 0, redoDepth(u.state) > 0);
    if (u.focusChanged && !u.view.hasFocus) flush();
  });
  const all = [extensions(w, helper, repair), listen];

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
  // Somebody else may have changed the program while it was closed.
  adopt(told);
  if (before) {
    view.dispatch({ effects: setStops.of(before.stops.filter((n) => n <= view.state.doc.lines).map((n) => view.state.doc.line(n).from)) });
    requestAnimationFrame(() => (view.scrollDOM.scrollTop = before.top));
  }
  // The project is saved when the window closes, so it has to know the last letters before that.
  window.addEventListener('coff:leaving', flush);

  return {
    view,
    set: (value) => {
      const next = value.replace(/\r\n?/g, '\n');
      // What comes back is what the editor told before, and by now somebody may have written on.
      if (next !== told) adopt(next);
    },
    mark: (source, findings, labels) => {
      const { doc } = view.state;
      if (doc.length === source.length && doc.toString() === source) view.dispatch({ effects: [setFindings.of(findings), setLabels.of(labels)] });
    },
    here: (line) => {
      const { doc } = view.state;
      const effects = [setHere.of(line), ...(line && line <= doc.lines ? [EditorView.scrollIntoView(doc.line(line).from, { y: 'nearest', yMargin: 60 })] : [])];
      view.dispatch({ effects });
    },
    go: (line, col) => {
      const at = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)));
      const anchor = Math.min(at.from + Math.max(0, col - 1), at.to);
      view.dispatch({ selection: { anchor }, effects: [EditorView.scrollIntoView(anchor, { y: 'center' }), calmDown.of(null)] });
      view.focus();
    },
    flush,
    put: repair,
    write: (words) => {
      const { main } = view.state.selection;
      const [from, to] = main.empty ? valueAt(view.state.doc.toString(), main.head) : [main.from, main.to];
      view.dispatch({ changes: { from, to, insert: words }, selection: { anchor: from + words.length }, userEvent: 'input.complete', scrollIntoView: true });
      view.focus();
    },
    undo: () => (undo(view), grab()),
    redo: () => (redo(view), grab()),
    search: () => void openSearchPanel(view),
    next: () => (view.focus(), void askGhost(view)),
    stop: (line) => {
      const at = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines))).from;
      view.dispatch({ effects: toggleStop.of(at) });
    },
    light: (span) => view.dispatch({ effects: [setLit.of(span), ...(span && span.from <= view.state.doc.length ? [EditorView.scrollIntoView(span.from, { y: 'nearest', yMargin: 60 })] : [])] }),
    close: () => {
      flush();
      w.busy(undefined);
      clearTimeout(glance);
      window.removeEventListener('coff:leaving', flush);
      keep(w.key, { text: view.state.doc.toString(), state: view.state.toJSON(FIELDS), stops: stopLines(view.state), top: view.scrollDOM.scrollTop });
      view.destroy();
    },
  };
}
