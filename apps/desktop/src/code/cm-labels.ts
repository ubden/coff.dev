import type { Text } from '@coff/catalog';
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view';
import type { End } from '@coff/project';
import { el } from './cm-dom.ts';
import { behind } from './cm-edit.ts';

/** Small words behind the pin numbers of a program: what hangs there. */

export interface Label {
  at: number;
  text: Text;
  shows: readonly End[];
}

export const setLabels = StateEffect.define<readonly Label[]>();

class Words extends WidgetType {
  readonly words: string;
  readonly shows: readonly End[];
  readonly light: (ends: readonly End[]) => void;
  constructor(words: string, shows: readonly End[], light: (ends: readonly End[]) => void) {
    super();
    this.words = words;
    this.shows = shows;
    this.light = light;
  }
  override eq(other: Words): boolean {
    return other.words === this.words && other.shows.join() === this.shows.join();
  }
  override toDOM(): HTMLElement {
    const label = el('span', 'cm-label', this.words);
    label.addEventListener('mouseenter', () => this.light(this.shows));
    label.addEventListener('mouseleave', () => this.light([]));
    return label;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

export function labels(text: (t: Text) => string, light: (ends: readonly End[]) => void): Extension {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(value, tr) {
      // A number that is being written says nothing yet about a pin.
      let set = tr.docChanged ? value.map(tr.changes).update({ filter: (from) => !tr.changes.touchesRange(tr.changes.invertedDesc.mapPos(from)) }) : value;
      for (const e of tr.effects) {
        if (e.is(setLabels)) set = Decoration.set(e.value.filter((l) => l.at <= tr.state.doc.length).map((l) => Decoration.widget({ widget: new Words(text(l.text), l.shows, light), side: 1 }).range(behind(tr.state.sliceDoc(), l.at))), true);
      }
      return set;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}
