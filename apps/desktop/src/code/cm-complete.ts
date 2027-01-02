import { acceptCompletion, autocompletion, closeCompletion, completionStatus, hasNextSnippetField, moveCompletionSelection, nextSnippetField, pickedCompletion, prevSnippetField, selectedCompletion, snippet, snippetKeymap, startCompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSection } from '@codemirror/autocomplete';
import { Prec, type ChangeSet, type EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import type { Text } from '@coff/catalog';
import { headsOf, kindOf, type End } from '@coff/project';
import type { Word, Words } from '@coff/sketch';
import { COMMANDS, pythonCommand } from '../commands.ts';
import { plainWay } from '../highlight.ts';
import { T } from '../texts.ts';
import { ownerOf, suggest, wordStart } from '../writing.ts';
import { bareOf, headersAt, paramsOf, patternOf, signatureAt, valuesFor } from './cm-calls.ts';
import { el } from './cm-dom.ts';
import { fieldAt, kindAt } from './cm-idf.ts';
import type { Edit, Offer, Place } from './types.ts';

/** The list that opens while a program is written. */

/** What the list needs from around the editor. */
export interface Helper {
  place: () => Place;
  text: (t: Text) => string;
  words: (source: string) => Words;
  offers: (source: string, at: number) => { from: number; to: number; offers: Offer[] } | null;
  /** Puts an edit of an offer into the program, also far away from the cursor. The edit counts in the program after `before`. */
  put: (view: EditorView, edit: Edit, before: ChangeSet) => void;
}

interface Item extends Completion {
  word?: Word;
  pattern?: string | undefined;
  shows?: readonly End[];
  /** A plain value: the next place is ready after it. */
  value?: boolean;
}

const MOST = 40;
/** What belongs to the place comes first, words of the program follow. */
const FIRST: CompletionSection = { name: '', rank: 0, header: () => el('li', 'cm-rest') };
const REST: CompletionSection = { name: ' ', rank: 99, header: () => el('li', 'cm-rest') };

/** Whether a word stands in front of the cursor in full. In `#13` the sign still has to go, so there it does not. */
export const isWritten = (before: string, label: string): boolean => before.endsWith(label) && before.at(-label.length - 1) !== '#';

/** What belongs into the place and is typed so far. A word that stands there marked goes away with the first key. */
function whole(state: EditorState): { source: string; at: number } {
  const { from, to } = state.selection.main;
  const source = state.doc.toString();
  return { source: source.slice(0, from) + source.slice(to), at: from };
}

/** The groups keep the order in which they come. By itself the list would sort them by their letters. */
function groups(offers: readonly Offer[], text: Helper['text']): (o: Offer) => CompletionSection | undefined {
  const names = [...new Set(offers.map((o) => o.group && text(o.group)))];
  const all = new Map(names.map((name, rank) => [name, { name: name ?? '', rank, ...(!name && { header: () => el('li', 'cm-rest') }) }]));
  return (o) => (names.length > 1 || names[0] ? all.get(o.group && text(o.group)) : undefined);
}

const offerItem = (o: Offer, section: CompletionSection | undefined, { text, put }: Helper): Item => ({
  label: o.label,
  ...(o.detail && { detail: text(o.detail) }),
  ...(o.info && { info: () => el('p', '', text(o.info!)) }),
  ...(section && { section }),
  ...(o.shows && { shows: o.shows }),
  value: true,
  apply: (view, _, from, to) => {
    // The offer saw the program without what is marked. Both together are one step to undo.
    const { main } = view.state.selection;
    const cut = view.state.changes(main.empty ? [] : { from: main.from, to: main.to });
    put(view, o.apply(cut.apply(view.state.doc).toString(), from, Math.max(from, Math.min(to, main.from))), cut);
    if (o.more) startCompletion(view);
  },
});

/** How a command is written and what it does. */
export function explain(word: Word, source: string, owner: string | undefined, python: boolean, text: Helper['text']): HTMLElement | null {
  const says = COMMANDS[(word.kind === 'own' ? undefined : python ? pythonCommand(source, word.name, owner) : owner && Object.hasOwn(COMMANDS, `${owner}.${word.name}`) ? `${owner}.${word.name}` : word.name) ?? ' '];
  const ways = [...new Set(word.ways.map((w) => (python ? w : plainWay(w))))].filter((w) => w.includes('(') || (!python && /\W/.test(w)));
  if (!says && !ways.length) return null;
  return el('div', 'cm-explain', ...ways.slice(0, 3).map((w) => el('code', '', w)), ...(says ? [el('p', '', text(says))] : []));
}

/** `<Servo.h>`, and `"Lamp.h"` for a file of one's own. */
const inSigns = (name: string): string => (name.startsWith('"') ? name : `<${name}>`);

/** Headers beside the open file, and those of the libraries in the project. */
const ownHeaders = ({ project, board, file }: Place): string[] => [
  ...(board.files ?? []).filter((f) => kindOf(f.name) === 'header' && f.name !== file).map((f) => `"${f.name}"`),
  ...(project.libraries ?? []).filter((l) => l.language !== 'python').flatMap(headsOf),
];

const shortWay = (w: Word, python: boolean): string => {
  const way = w.ways[0];
  if (!way) return '';
  // A module that the program does not have yet: `import time`.
  if (way.startsWith('import ')) return way;
  // A field: its type.
  if (!python && !way.includes('(')) return way.slice(0, way.lastIndexOf(w.name)).trim();
  return (python ? way.replace(/=[^,)]+/g, '').replace(/([(,] ?)\*, /g, '$1') : plainWay(way)).slice(w.name.length);
};

/** Values that a command knows, for the place where the cursor stands. */
export function values(source: string, at: number, python: boolean, words: Words, all: boolean): { from: number; names: string[] } | undefined {
  const from = at - /[\w.]*$/.exec(source.slice(0, at))![0].length;
  const s = signatureAt(words, source, at, python);
  const param = s?.params[s.now];
  if (!s || !param) return undefined;
  const known = valuesFor(s.name, param.name, python, source);
  const way = known.length || python || s.owner ? undefined : words.all.get(s.name)?.ways.find((w) => paramsOf(w, false).length > s.now);
  const names = (way ? kindAt(way, s.now, words) : known).filter((v) => all || !/^\d/.test(v));
  const typed = source.slice(from, at).toLowerCase();
  const fitting = names.filter((v) => v.toLowerCase().startsWith(typed) || (typed && v.toLowerCase().includes(`.${typed}`)));
  // Between brackets of a call that stands inside of this place something else is meant.
  if (!fitting.length || (fitting.length === 1 && fitting[0]!.toLowerCase() === typed)) return undefined;
  // Behind `Image.` the usual ones stand first and all others below them.
  const dot = fitting.every((v) => v.toLowerCase().startsWith(typed)) ? typed.lastIndexOf('.') + 1 : 0;
  return { from: from + dot, names: fitting.map((v) => v.slice(dot)) };
}

export function completion(helper: Helper): Extension {
  const { place, text, words } = helper;

  const wordItems = (source: string, start: number, at: number): Item[] => {
    const { item, language } = place();
    const python = language === 'python';
    const owner = ownerOf(source.slice(0, start), python);
    return suggest(words(source), source, start, at, python, item, MOST).map((w) => {
      const pattern = patternOf(w, source, start, at, python);
      return {
        label: w.name,
        detail: w.kind === 'own' && !w.ways[0] ? text(T.yourName) : shortWay(w, python),
        type: w.kind,
        word: w,
        pattern,
        ...((w.kind !== 'own' || w.ways[0]) && { info: () => explain(w, source, owner, python, text) }),
        apply: (view: EditorView, c: Completion, from: number, to: number) => {
          if (pattern) snippet(pattern)(view, c, from, to);
          else view.dispatch({ changes: { from, to, insert: w.name }, selection: { anchor: from + w.name.length }, userEvent: 'input.complete', annotations: pickedCompletion.of(c) });
          if (pattern) openPlace(view);
        },
      };
    });
  };

  /** Lists for a place in the program: names behind @ and #, pins, values, libraries. Without them only words are left. */
  const forPlace = (source: string, at: number, all: boolean): CompletionResult | null => {
    const python = place().language === 'python';
    const headers = python ? undefined : headersAt(source, at, ownHeaders(place()));
    if (headers) {
      const { lead, names } = headers;
      const options = names.map((name): Item => ({ label: lead ? lead + inSigns(name) : name, apply: (view, _, from, to) => put(view, from, to, lead + inSigns(name)) }));
      return options.length ? { from: headers.from, to: headers.to, options, filter: false } : null;
    }
    const found = helper.offers(source, at);
    if (found?.offers.length) {
      const group = groups(found.offers, text);
      return { from: found.from, to: Math.max(found.to, at), options: found.offers.map((o) => offerItem(o, group(o), helper)), filter: false };
    }
    // `.clk_src = ` inside of the braces of a struct.
    const field = !python && /(?:^|[{,\n])[^\S\n]*\.[\w.]*(?:\s*=\s*\w*)?$/.test(source.slice(0, at)) ? fieldAt(bareOf(source, false), at, words(source)) : undefined;
    if (field?.fields?.length) return { from: field.from, options: field.fields.map((f): Item => ({ label: f.name, detail: f.way, type: 'constant', value: true, apply: (view, _, from, to) => (put(view, from, to, f.name + (f.deep ? '.' : ' = ')), openPlace(view)) })), filter: false };
    if (field?.values) return { from: field.from, options: field.values.map((name): Item => ({ label: name, value: true, apply: (view, _, from, to) => put(view, from, to, name) })), filter: false };
    const known = values(source, at, python, words(source), all);
    if (known) return { from: known.from, options: known.names.map((name): Item => ({ label: name, value: true, apply: (view, _, from, to) => put(view, from, to, name) })), filter: false };
    return null;
  };
  const put = (view: EditorView, from: number, to: number, insert: string): void => {
    const { main } = view.state.selection;
    view.dispatch({ changes: { from, to: to === main.from ? main.to : to, insert }, selection: { anchor: from + insert.length }, userEvent: 'input.complete' });
  };
  /** The next place to fill in may have a list of its own. */
  const openPlace = (view: EditorView): void => {
    const { source, at } = whole(view.state);
    if (forPlace(source, at, true)) startCompletion(view);
  };

  const source = (context: CompletionContext): CompletionResult | null => {
    const found = lists(context);
    if (!found || context.explicit) return found;
    // The word is complete. The list would only lie over what stands below.
    const typed = context.state.sliceDoc(found.from, context.pos);
    const done = found.options.some((o) => o.label === typed && !(o as Item).pattern) && !found.options.some((o) => o.label !== typed && o.label.startsWith(typed));
    return done ? null : found;
  };
  const lists = (context: CompletionContext): CompletionResult | null => {
    const { source, at } = whole(context.state);
    const first = forPlace(source, at, context.explicit);
    const start = wordStart(source, at);
    const typed = at - start;
    const wanted = context.explicit || typed > 1 || (typed === 1 && /[\p{L}_]/u.test(source[start]!) && !!first) || source[at - 1] === '.';
    const rest = wanted && !/^\s*#/.test(source.slice(source.lastIndexOf('\n', at - 1) + 1, at)) ? wordItems(source, start, at) : [];
    if (!first) return rest.length ? { from: start, options: rest, filter: false, getMatch: () => [0, typed] } : null;
    if (first.from !== start || !rest.length) return first;
    const known = new Set(first.options.map((o) => o.label));
    return { ...first, options: [...first.options.map((o) => ({ section: FIRST, ...o })), ...rest.filter((o) => !known.has(o.label)).map((o) => ({ ...o, section: REST }))] };
  };

  const isOpen = (view: EditorView): Item | undefined => (completionStatus(view.state) === 'active' ? (selectedCompletion(view.state) as Item | null) ?? undefined : undefined);
  const accept = (view: EditorView, on: boolean): boolean => {
    const item = isOpen(view);
    if (!item || !acceptCompletion(view)) return false;
    if (on && item.value && hasNextSnippetField(view.state)) advance(view);
    return true;
  };
  const advance = (view: EditorView): boolean => {
    if (!nextSnippetField(view)) return false;
    openPlace(view);
    return true;
  };

  return [
    autocompletion({ override: [source], defaultKeymap: false, icons: false, activateOnTypingDelay: 60, maxRenderedOptions: MOST, tooltipClass: () => 'cm-offers', optionClass: (c) => (c.type ? `is-${c.type}` : '') }),
    snippetKeymap.of([]),
    Prec.highest(
      keymap.of([
        { key: 'Ctrl-Space', run: startCompletion },
        { key: 'ArrowDown', run: moveCompletionSelection(true) },
        { key: 'ArrowUp', run: moveCompletionSelection(false) },
        { key: 'PageDown', run: moveCompletionSelection(true, 'page') },
        { key: 'PageUp', run: moveCompletionSelection(false, 'page') },
        { key: 'Escape', run: closeCompletion },
        {
          key: 'Enter',
          run: (view) => {
            const item = isOpen(view);
            // The word is complete already, so Enter means a new line.
            if (item && !item.pattern && isWritten(view.state.sliceDoc(0, view.state.selection.main.from), item.label)) {
              closeCompletion(view);
              return false;
            }
            return accept(view, false);
          },
        },
        { key: 'Tab', run: (view) => accept(view, true) || advance(view), shift: (view) => prevSnippetField(view) },
      ]),
    ),
  ];
}

/** Pins of the offer that is marked in the list. */
export const shownBy = (state: EditorState): readonly End[] | undefined => (completionStatus(state) === 'active' ? (selectedCompletion(state) as Item | null)?.shows : undefined);
