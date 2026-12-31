import { RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView } from '@codemirror/view';
import { piecesOf } from '../highlight.ts';

const inks = new Map<string, Decoration>();
const ink = (name: string): Decoration => {
  let d = inks.get(name);
  if (!d) inks.set(name, (d = Decoration.mark({ class: `ink-${name}` })));
  return d;
};

/** Only what is on the screen gets its colours, so that long programs are written as fast as short ones. */
function colours(view: EditorView, python: boolean): DecorationSet {
  const out = new RangeSetBuilder<Decoration>();
  const { from, to } = view.viewport;
  let at = 0;
  for (const [words, name] of piecesOf(view.state.doc.toString(), python)) {
    const end = at + words.length;
    if (at >= to) break;
    if (name && end > from) out.add(Math.max(at, from), Math.min(end, to), ink(name));
    at = end;
  }
  return out.finish();
}

/** The same colours as in the lessons. */
export const paint = (python: boolean): Extension =>
  ViewPlugin.fromClass(
    class {
      marks: DecorationSet;
      constructor(view: EditorView) {
        this.marks = colours(view, python);
      }
      update(u: { docChanged: boolean; viewportChanged: boolean; view: EditorView }) {
        if (u.docChanged || u.viewportChanged) this.marks = colours(u.view, python);
      }
    },
    { decorations: (p) => p.marks },
  );
