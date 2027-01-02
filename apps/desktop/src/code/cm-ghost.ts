import { completionStatus } from '@codemirror/autocomplete';
import { Facet, Prec, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type Command, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { GHOST } from '../texts-ghost.ts';
import { talk } from './cm-marks.ts';

/** What a model would write next, in grey behind the cursor. It is no part of the program until somebody takes it. */

export interface GhostWriter {
  /** What belongs at this place. Empty: nothing. */
  next: (source: string, at: number, signal: AbortSignal) => Promise<string>;
  /** `key`: only when somebody asks, `pause`: also after the last letter. */
  when: () => 'off' | 'key' | 'pause';
  /** Why nothing came, for somebody who asked. */
  fails: (why: unknown) => void;
  /** Nothing is missing at this place. */
  nothing: () => void;
}

/** Milliseconds after the last letter until a model is asked by itself. */
const REST = 700;
/** After a failure nobody asks by itself for so many milliseconds. */
const SULK = 60_000;

interface Shown {
  at: number;
  /** Undefined while the model is still at it. */
  words?: string;
}
const show = StateEffect.define<Shown | null>();
const writing = Facet.define<GhostWriter, GhostWriter | undefined>({ combine: (all) => all[0] });

class Grey extends WidgetType {
  private readonly words: string | undefined;
  private readonly title: string;
  constructor(words: string | undefined, title: string) {
    super();
    this.words = words;
    this.title = title;
  }
  override eq(other: Grey): boolean {
    return other.words === this.words;
  }
  toDOM(view: EditorView): HTMLElement {
    const s = document.createElement('span');
    s.className = `cm-ghost ${this.words === undefined ? 'wait' : ''}`;
    s.textContent = this.words ?? '…';
    s.title = this.title;
    // The reader of a screen hears it once, see `announce`.
    s.setAttribute('aria-hidden', 'true');
    // A phone has no Tab.
    s.addEventListener('mousedown', (e) => (e.preventDefault(), take(view)));
    return s;
  }
  override get lineBreaks(): number {
    return (this.words?.split('\n').length ?? 1) - 1;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const shown = StateField.define<Shown | null>({
  create: () => null,
  update(now, tr) {
    for (const e of tr.effects) if (e.is(show)) return e.value;
    if (!now || (!tr.docChanged && !tr.selection)) return now;
    const at = tr.state.selection.main.head;
    // Whoever types what stands there in grey keeps the rest of it.
    if (now.words && tr.docChanged && at > now.at && tr.state.doc.length - tr.startState.doc.length === at - now.at) {
      const typed = tr.state.sliceDoc(now.at, at);
      if (now.words.startsWith(typed) && now.words.length > typed.length) return { at, words: now.words.slice(typed.length) };
    }
    return null;
  },
  provide: (f) =>
    EditorView.decorations.compute([f], (state): DecorationSet => {
      const now = state.field(f);
      return now ? Decoration.set(Decoration.widget({ widget: new Grey(now.words, state.facet(talk).text(GHOST.take)), side: 1 }).range(now.at)) : Decoration.none;
    }),
});

/** What stands there in grey now. */
export const ghostOf = (state: EditorState): string | undefined => state.field(shown, false)?.words;

/** Writes the whole of it, or only its next word. */
function put(view: EditorView, whole: boolean): boolean {
  const now = view.state.field(shown, false);
  if (!now?.words || view.state.readOnly) return false;
  const part = whole ? now.words : /^\s*(?:[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]+)/u.exec(now.words)?.[0] ?? now.words;
  const rest = now.words.slice(part.length);
  const at = now.at + part.length;
  view.dispatch({ changes: { from: now.at, insert: part }, selection: { anchor: at }, effects: show.of(rest ? { at, words: rest } : null), scrollIntoView: true, userEvent: 'input.complete' });
  view.focus();
  return true;
}
export const take: Command = (view) => completionStatus(view.state) !== 'active' && put(view, true);
export const word: Command = (view) => put(view, false);

/** A model may be asked here by itself: at the end of a line, where at most brackets follow. */
export function restful(state: EditorState): boolean {
  const { main, ranges } = state.selection;
  if (!main.empty || ranges.length > 1 || completionStatus(state) === 'active') return false;
  const line = state.doc.lineAt(main.head);
  return /^[\s)\]};,"']*$/.test(line.text.slice(main.head - line.from)) && state.doc.length > 0;
}

/** Asks, and throws away what comes too late. */
export class Asker {
  private timer = 0;
  private asked: AbortController | undefined;
  /** Nobody asks by itself before this moment. */
  private quiet = 0;
  private readonly view: EditorView;
  constructor(view: EditorView) {
    this.view = view;
  }
  update(u: ViewUpdate): void {
    if (!u.docChanged && !u.selectionSet) return;
    if (u.transactions.some((tr) => tr.effects.some((e) => e.is(show)))) return;
    this.stop();
    if (u.state.field(shown) || !u.docChanged || u.state.facet(writing)?.when() !== 'pause' || performance.now() < this.quiet) return;
    // Only after a person wrote something, not after a step back or a program that came from elsewhere.
    if (!u.transactions.some((tr) => tr.isUserEvent('input') || tr.isUserEvent('delete'))) return;
    this.timer = setTimeout(() => restful(this.view.state) && this.view.hasFocus && void this.ask(false), REST) as unknown as number;
  }
  stop(): void {
    clearTimeout(this.timer);
    this.asked?.abort();
    this.asked = undefined;
  }
  /** `loud`: somebody waits for it and wants to know why nothing came. */
  async ask(loud: boolean): Promise<void> {
    this.stop();
    const { view } = this;
    const { state } = view;
    const writer = state.facet(writing)!;
    const text = state.facet(talk).text;
    const mine = (this.asked = new AbortController());
    const at = state.selection.main.head;
    if (loud) view.dispatch({ effects: show.of({ at }) });
    try {
      const words = await writer.next(state.doc.toString(), at, mine.signal);
      if (this.asked !== mine) return;
      this.asked = undefined;
      view.dispatch({ effects: [show.of(words ? { at, words } : null), ...(words ? [EditorView.announce.of(`${text(GHOST.there)}: ${words}`)] : [])] });
      if (!words && loud) writer.nothing();
    } catch (e) {
      if (this.asked !== mine) return;
      this.asked = undefined;
      view.dispatch({ effects: show.of(null) });
      if (loud) writer.fails(e);
      else this.quiet = performance.now() + SULK;
    }
  }
  destroy(): void {
    this.stop();
  }
}
const plugin = ViewPlugin.fromClass(Asker);

/** Asks for the next words at the cursor. */
export const askGhost: Command = (view) => {
  const { state } = view;
  const { main, ranges } = state.selection;
  if ((state.facet(writing)?.when() ?? 'off') === 'off' || state.readOnly || !main.empty || ranges.length > 1) return false;
  void view.plugin(plugin)?.ask(true);
  return true;
};
export const drop: Command = (view) => {
  if (!view.state.field(shown, false) || completionStatus(view.state) === 'active') return false;
  view.plugin(plugin)?.stop();
  view.dispatch({ effects: show.of(null) });
  return true;
};

/** The grey words, and the keys for them. They stand before all others: without grey words each key means what it always does. */
export const ghost = (writer: GhostWriter): Extension => [
  writing.of(writer),
  shown,
  plugin,
  Prec.highest(
    keymap.of([
      { key: 'Alt-Enter', run: askGhost },
      { key: 'Tab', run: take },
      { key: 'Mod-ArrowRight', run: word },
      { key: 'Escape', run: drop },
    ]),
  ),
];
