import type { Text } from '@coff/catalog';
import { Facet, RangeSet, RangeSetBuilder, StateEffect, StateField, type EditorState, type Extension, type Transaction } from '@codemirror/state';
import { Decoration, EditorView, gutter, GutterMarker, keymap, lineNumberMarkers, lineNumbers, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { button, el, icon } from './cm-dom.ts';
import type { Finding } from './cm-findings.ts';
import type { Fix } from './cm-repairs.ts';
import type { Edit } from './types.ts';

/** What stands at the lines of a program: mistakes with their words below them, breakpoints, and the line that runs. */

/** Milliseconds without a key after which the line that is being written is marked too. */
const CALM = 1300;

export const setFindings = StateEffect.define<readonly Finding[]>();
export const setHere = StateEffect.define<number | undefined>();
export const toggleStop = StateEffect.define<number>();
export const setStops = StateEffect.define<readonly number[]>();
/** Nobody is writing any more: the line of the cursor is marked too. */
export const calmDown = StateEffect.define<null>();

/** What the marks need from around the editor. */
export interface Talk {
  text: (t: Text) => string;
  repair: (edit: Edit) => void;
  shows: (f: Finding | null) => void;
}
export const talk = Facet.define<Talk, Talk>({ combine: (all) => all[0] ?? { text: (t) => t.en, repair: () => undefined, shows: () => undefined } });

interface Found {
  list: readonly Finding[];
  /** Start of the line that is being written. A half written word is no mistake yet. */
  busy: number | undefined;
}

/** Changes of the text move a repair along with it. */
const moved = (fix: Fix, tr: Transaction): Fix => ({
  label: fix.label,
  edit: {
    changes: fix.edit.changes.map((c) => {
      const from = tr.changes.mapPos(c.from, -1);
      return { from, to: Math.max(from, tr.changes.mapPos(c.to, 1)), insert: c.insert };
    }),
  },
});

export const findings = StateField.define<Found>({
  create: () => ({ list: [], busy: undefined }),
  update(value, tr) {
    let { list, busy } = value;
    if (tr.docChanged) {
      // Whoever changes the place itself is putting it right.
      list = list.flatMap((f) => (tr.changes.touchesRange(f.from, f.to) ? [] : [{ ...f, from: tr.changes.mapPos(f.from, 1), to: tr.changes.mapPos(f.to, -1), fixes: f.fixes.map((x) => moved(x, tr)) }]));
      if (tr.isUserEvent('input') || tr.isUserEvent('delete')) busy = tr.state.doc.lineAt(tr.state.selection.main.head).from;
      else busy = undefined;
    } else if (tr.selection && busy !== undefined && tr.state.doc.lineAt(tr.state.selection.main.head).from !== busy) busy = undefined;
    for (const e of tr.effects) {
      if (e.is(setFindings)) list = e.value.filter((f) => f.to <= tr.state.doc.length && f.from < f.to);
      if (e.is(calmDown)) busy = undefined;
    }
    return list === value.list && busy === value.busy ? value : { list, busy };
  },
  provide: (f) => EditorView.decorations.compute([f], (state) => marksOf(state)),
});

const WORSE = { wrong: 1, odd: 0 };

/** The mistakes of each line, the worst first. The line that is being written comes later. */
function byLine(state: EditorState): Map<number, Finding[]> {
  const lines = new Map<number, Finding[]>();
  const { list, busy } = state.field(findings);
  for (const f of list) {
    const { from } = state.doc.lineAt(f.from);
    if (from !== busy) lines.set(from, [...(lines.get(from) ?? []), f]);
  }
  for (const list of lines.values()) list.sort((a, b) => WORSE[b.level] - WORSE[a.level]);
  return lines;
}

const underline = { wrong: Decoration.mark({ class: 'cm-wrong' }), odd: Decoration.mark({ class: 'cm-odd' }) };

function marksOf(state: EditorState): DecorationSet {
  const lines = byLine(state);
  const marks = [...lines.values()].flat().map((f) => underline[f.level].range(f.from, f.to));
  for (const [from, found] of lines) {
    // The words hang on the start of the line below. On the end of their own, a letter typed there would join both lines.
    const { to } = state.doc.lineAt(from);
    const last = to === state.doc.length;
    marks.push(Decoration.widget({ widget: new Says(found, state.facet(talk)), side: last ? 1 : -1, block: true }).range(last ? to : to + 1));
  }
  return Decoration.set(marks, true);
}

/** The words of a mistake with its buttons. */
export function sayFinding(f: Finding, { text, repair, shows }: Talk): HTMLElement {
  const line = el('div', `cm-says-line ${f.level}`, icon(f.level === 'wrong' ? 'danger' : 'warn', 15), el('span', '', text(f.text)));
  if (f.fixes.length) line.append(el('span', 'cm-says-fixes', ...f.fixes.map((x) => button('cm-fix', text(x.label), () => repair(x.edit)))));
  if (f.shows?.length) {
    line.addEventListener('mouseenter', () => shows(f));
    line.addEventListener('mouseleave', () => shows(null));
  }
  return line;
}

class Says extends WidgetType {
  readonly found: readonly Finding[];
  readonly talk: Talk;
  constructor(found: readonly Finding[], talk: Talk) {
    super();
    this.found = found;
    this.talk = talk;
  }
  override eq(other: Says): boolean {
    return JSON.stringify(this.found) === JSON.stringify(other.found);
  }
  override get estimatedHeight(): number {
    return 34 * this.found.length;
  }
  override toDOM(): HTMLElement {
    return el('div', 'cm-says', el('div', 'cm-says-in', ...this.found.map((f) => sayFinding(f, this.talk))));
  }
  // Buttons work, everything else is no place for the cursor.
  override ignoreEvent(): boolean {
    return true;
  }
}

/** Moves the program up when the words below the cursor's line open behind the lower edge. The line itself stays in sight. */
function uncover(view: EditorView): void {
  const { node } = view.domAtPos(view.state.doc.lineAt(view.state.selection.main.head).from);
  const line = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line');
  const says = line?.nextElementSibling;
  if (!line || !says?.classList.contains('cm-says')) return;
  const { scrollDOM } = view;
  const top = scrollDOM.getBoundingClientRect().top + scrollDOM.clientTop;
  const hidden = says.getBoundingClientRect().bottom - top - scrollDOM.clientHeight;
  if (hidden > 0) scrollDOM.scrollTop += Math.min(hidden, line.getBoundingClientRect().top - top);
}

/** Shows the words below the line that was being written, once the person stops. */
const wait = ViewPlugin.fromClass(
  class {
    timer = 0;
    update(u: ViewUpdate) {
      if (!u.docChanged) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        if (u.view.state.field(findings).busy === undefined) return;
        u.view.dispatch({ effects: calmDown.of(null) });
        uncover(u.view);
      }, CALM) as unknown as number;
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);

/** Goes to the next mistake below the cursor, and from the last to the first. */
function next(view: EditorView, way: 1 | -1): boolean {
  const { list } = view.state.field(findings);
  if (!list.length) return false;
  const { head } = view.state.selection.main;
  const f = way > 0 ? (list.find((f) => f.from > head) ?? list[0]!) : (list.findLast((f) => f.from < head) ?? list.at(-1)!);
  view.dispatch({ selection: { anchor: f.from }, effects: [EditorView.scrollIntoView(f.from, { y: 'center' }), calmDown.of(null)] });
  return true;
}

/** Does what the first button of the mistake at the cursor does. */
function repairHere(view: EditorView): boolean {
  const { head } = view.state.selection.main;
  const line = view.state.doc.lineAt(head);
  const near = view.state.field(findings).list.filter((f) => f.fixes.length && f.from <= line.to && f.to >= line.from);
  const f = near.find((f) => f.from <= head && head <= f.to) ?? near[0];
  if (!f) return false;
  view.state.facet(talk).repair(f.fixes[0]!.edit);
  return true;
}

// ---- breakpoints

/** Places where lines begin. */
export const stops = StateField.define<readonly number[]>({
  create: () => [],
  update(value, tr) {
    let list = value;
    if (tr.docChanged && list.length) list = [...new Set(list.map((p) => tr.state.doc.lineAt(tr.changes.mapPos(p, 1)).from))];
    for (const e of tr.effects) {
      if (e.is(setStops)) list = e.value;
      if (e.is(toggleStop)) list = list.includes(e.value) ? list.filter((p) => p !== e.value) : [...list, e.value].sort((a, b) => a - b);
    }
    return list;
  },
});

export const stopLines = (state: EditorState): number[] => state.field(stops).map((p) => state.doc.lineAt(p).number);

// ---- the line that runs

const hereLine = Decoration.line({ class: 'cm-here' });
export const here = StateField.define<number | undefined>({
  create: () => undefined,
  update: (value, tr) => tr.effects.reduce<number | undefined>((v, e) => (e.is(setHere) ? e.value : v), value),
  provide: (f) => EditorView.decorations.compute([f, 'doc'], (state) => {
    const line = state.field(f);
    return line && line <= state.doc.lines ? Decoration.set([hereLine.range(state.doc.line(line).from)]) : Decoration.none;
  }),
});

// ---- the margin

class Flag extends GutterMarker {
  readonly stop: boolean;
  readonly level: Finding['level'] | undefined;
  constructor(stop: boolean, level: Finding['level'] | undefined) {
    super();
    this.stop = stop;
    this.level = level;
  }
  override eq(other: Flag): boolean {
    return other.stop === this.stop && other.level === this.level;
  }
  override toDOM(): Node {
    if (this.stop) return el('span', 'cm-stop');
    return el('span', `cm-flag ${this.level}`, icon(this.level === 'wrong' ? 'danger' : 'warn', 14));
  }
}
const WIDEST = new Flag(true, undefined);

class Marked extends GutterMarker {
  override elementClass = 'cm-line-wrong';
}
const marked = new Marked();

function flags(state: EditorState): RangeSet<GutterMarker> {
  const out = new RangeSetBuilder<GutterMarker>();
  const lines = byLine(state);
  const at = state.field(stops);
  for (const from of [...new Set([...lines.keys(), ...at])].sort((a, b) => a - b)) out.add(from, from, new Flag(at.includes(from), lines.get(from)?.[0]?.level));
  return out.finish();
}

/**
 * Line numbers with a place for marks in front of them. A click makes a breakpoint; `settle` says where it can be,
 * because an empty line does nothing.
 */
export function margin(settle: (line: number) => number | undefined, hint: string): Extension {
  const stop = (view: EditorView, at: number): boolean => {
    const line = view.state.doc.lineAt(at);
    const wanted = view.state.field(stops).includes(line.from) ? line.number : settle(line.number);
    if (wanted && wanted <= view.state.doc.lines) view.dispatch({ effects: toggleStop.of(view.state.doc.line(wanted).from) });
    return true;
  };
  const click = (view: EditorView, line: { from: number }, e: Event): boolean => (e as MouseEvent).button === 0 && stop(view, line.from);
  return [
    gutter({ class: 'cm-flags', markers: (view) => flags(view.state), initialSpacer: () => WIDEST, domEventHandlers: { mousedown: click } }),
    lineNumbers({ domEventHandlers: { mousedown: click } }),
    lineNumberMarkers.compute([findings], (state) => RangeSet.of([...byLine(state)].filter(([, list]) => list[0]!.level === 'wrong').map(([from]) => marked.range(from)), true)),
    ViewPlugin.define((view) => {
      view.dom.querySelector('.cm-lineNumbers')?.setAttribute('title', hint);
      return {};
    }),
    keymap.of([{ key: 'F9', run: (view) => stop(view, view.state.selection.main.head) }]),
  ];
}

export const marks: Extension = [
  findings,
  stops,
  here,
  wait,
  keymap.of([
    { key: 'F8', run: (view) => next(view, 1), shift: (view) => next(view, -1), preventDefault: true },
    { key: 'Mod-.', run: repairHere, preventDefault: true },
  ]),
];
