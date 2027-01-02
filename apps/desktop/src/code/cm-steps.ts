import { historyField } from '@codemirror/commands';
import { ChangeSet, type EditorState, type Text as Doc } from '@codemirror/state';
import type { Text } from '@coff/catalog';
import { M } from '../texts-menu.ts';

/** So many letters of a change are told. */
const LETTERS = 34;
/** So many steps are told in each direction. */
const MOST = 40;

/** A step of the editor as it is kept: how to take it back. */
interface Event {
  changes?: unknown;
  mapped?: unknown;
}

const clean = (words: string): string => words.replace(/\s+/g, ' ').trim();
const short = (words: string): string => (words.length > LETTERS ? `${words.slice(0, LETTERS - 1).trimEnd()}…` : words);

/** What one step did, in words. `back`: how it is taken back, `after`: the text behind it. */
function tell(back: ChangeSet, after: Doc): Text {
  let [wrote, erased, line] = ['', '', 0];
  back.iterChanges((from, to, _a, _b, inserted) => {
    const words = after.sliceString(from, Math.min(to, from + 400));
    // Whoever begins a new line writes in that one, although the step begins at the end of the line before.
    if (!line) line = after.lineAt(from + Math.max(0, words.search(/\S/))).number;
    wrote += `${words} `;
    erased += `${inserted.sliceString(0, 400)} `;
  });
  const [a, b] = [short(clean(wrote)), short(clean(erased))];
  const words: Text = a && b ? { tr: M.changedTo.tr.replace('{0}', b).replace('{1}', a), en: M.changedTo.en.replace('{0}', b).replace('{1}', a) } : a || b ? { tr: (a ? M.wrote : M.erased).tr.replace('{}', a || b), en: (a ? M.wrote : M.erased).en.replace('{}', a || b) } : { tr: (wrote.trim() === '' && wrote.length > 1 ? M.wrote : M.erased).tr.replace('{}', M.spaces.tr), en: (wrote.length > 1 ? M.wrote : M.erased).en.replace('{}', M.spaces.en) };
  return { tr: `${words.tr} (${M.atLine.tr.replace('{}', String(line))})`, en: `${words.en} (${M.atLine.en.replace('{}', String(line))})` };
}

function walk(events: readonly Event[], start: Doc, undone: boolean, most: number): Text[] {
  const out: Text[] = [];
  let doc = start;
  try {
    for (const event of [...events].reverse()) {
      if (!event.changes || out.length >= most) break;
      const back = ChangeSet.fromJSON(event.changes);
      // A step that was undone is kept the other way round: how to do it again.
      out.push(undone ? tell(back.invert(doc), back.apply(doc)) : tell(back, doc));
      doc = back.apply(doc);
      // Somebody else changed the text in between. What lies before that is counted from another text.
      if (event.mapped) break;
    }
  } catch {
    // A change that does not fit ends the list. Undo itself goes on working.
  }
  return out;
}

/** The last steps in a text: those that can be undone from the last one back, and those that can be done again, the next one first. */
export function textSteps(state: EditorState, most = MOST): { past: Text[]; future: Text[] } {
  const json = state.toJSON({ history: historyField }) as { history?: { done: Event[]; undone: Event[] } };
  return { past: walk(json.history?.done ?? [], state.doc, false, most), future: walk(json.history?.undone ?? [], state.doc, true, most) };
}
