import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';

/** The letters of the block that is chosen beside the program. */
export const setLit = StateEffect.define<{ from: number; to: number } | undefined>({ map: (span, changes) => span && { from: changes.mapPos(span.from, -1), to: changes.mapPos(span.to, 1) } });

const part = Decoration.mark({ class: 'cm-lit' });
const line = Decoration.line({ class: 'cm-lit-line' });

export const lit: Extension = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let set = value.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setLit)) continue;
      const length = tr.state.doc.length;
      const [from, to] = e.value ? [Math.min(e.value.from, length), Math.min(e.value.to, length)] : [0, 0];
      const [a, b] = [tr.state.doc.lineAt(from), tr.state.doc.lineAt(to)];
      // Several lines light up as a whole, or the ends would look torn.
      set = from === to ? Decoration.none : a.number === b.number ? Decoration.set([part.range(from, to)]) : Decoration.set(Array.from({ length: b.number - a.number + 1 }, (_, i) => line.range(tr.state.doc.line(a.number + i).from)));
    }
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});
