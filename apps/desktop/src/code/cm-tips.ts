import { completionStatus } from '@codemirror/autocomplete';
import { Prec, StateEffect, StateField, type Extension, type Transaction } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap, showTooltip, type Tooltip } from '@codemirror/view';
import { CODE, meaning } from '../texts-code.ts';
import { ownerOf } from '../writing.ts';
import { signatureAt, type Signature } from './cm-calls.ts';
import { explain, type Helper } from './cm-complete.ts';
import { el } from './cm-dom.ts';
import { findings, sayFinding, talk } from './cm-marks.ts';

/** Small boxes at the program: which value comes now, and what a word means. */

const show = StateEffect.define<boolean>();

interface Tip {
  sign: Signature | undefined;
  /** The bracket of a call whose box was closed with Escape. */
  shut: number | undefined;
}

/** The values of a call, with the one that is being written in bold and explained. */
function box({ name, owner, params, now }: Signature, python: boolean, text: Helper['text']): HTMLElement {
  const head = el('code', '', `${owner ? `${owner}.` : ''}${name}(`);
  params.forEach((p, i) => head.append(i ? ', ' : '', el(i === now ? 'b' : 'span', p.spare ? 'spare' : '', p.name)));
  head.append(')');
  const param = params[now];
  const says = param && meaning(name, param.name, python);
  const more = param?.spare ? text(CODE.spare) : '';
  return el('div', 'cm-sign', head, ...(says || more ? [el('p', '', [says && text(says), more].filter(Boolean).join(' '))] : []));
}

export function tips(helper: Helper): Extension {
  const { place, text, words } = helper;
  const python = place().language === 'python';
  const at = (tr: Transaction): Signature | undefined => {
    const { main } = tr.state.selection;
    const source = tr.state.doc.toString();
    return main.empty || main.to - main.from < 40 ? signatureAt(words(source), source, main.from, python) : undefined;
  };
  const field = StateField.define<Tip>({
    create: () => ({ sign: undefined, shut: undefined }),
    update(tip, tr) {
      const asked = tr.effects.find((e) => e.is(show))?.value;
      if (asked === false) return { sign: undefined, shut: tip.sign?.open };
      const typed = tr.docChanged && (tr.isUserEvent('input') || tr.isUserEvent('delete'));
      const shut = tip.shut === undefined || asked ? undefined : tr.changes.mapPos(tip.shut, 1);
      if (!asked && !typed && !(tip.sign && (tr.docChanged || tr.selection))) return shut === tip.shut ? tip : { ...tip, shut };
      const sign = at(tr);
      // Only walking through the program with the cursor opens nothing.
      if (!sign || sign.open === shut || (!asked && !typed && sign.open !== tip.sign!.open)) return { sign: undefined, shut: sign ? shut : undefined };
      return { sign, shut };
    },
    provide: (f) => showTooltip.compute([f], (state): Tooltip | null => {
      const { sign } = state.field(f);
      return sign ? { pos: sign.open - sign.name.length + 1 > 0 ? sign.open : 0, above: true, strictSide: false, arrow: false, create: () => ({ dom: box(sign, python, text) }) } : null;
    }),
  });

  const hover = hoverTooltip(
    (view, pos, side) => {
      const { state } = view;
      const found = state.field(findings).list.filter((f) => f.from <= pos && pos <= f.to);
      const line = state.doc.lineAt(pos);
      const [left, right] = [/[\p{L}\p{N}_]*$/u.exec(line.text.slice(0, pos - line.from))![0].length, /^[\p{L}\p{N}_]*/u.exec(line.text.slice(pos - line.from))![0].length];
      const [from, to] = [pos - left, pos + right];
      let help: HTMLElement | null = null;
      if (to > from && !(from === pos && side < 0) && !(to === pos && side > 0)) {
        const source = state.doc.toString();
        const word = state.sliceDoc(from, to);
        const owner = ownerOf(source.slice(0, from), python);
        const all = words(source);
        const behind = all.behind?.(source.slice(0, from))?.get(word);
        const known = behind ? behind : owner ? all.members.get(owner)?.get(word) : (all.all.get(word) ?? { name: word, kind: 'constant' as const, ways: [] });
        const inside = view.domAtPos(pos).node.parentElement?.closest('.ink-note, .ink-text');
        help = known && !inside ? explain(known, source, owner, python, text) : null;
      }
      if (!found.length && !help) return null;
      return {
        pos: found[0]?.from ?? from,
        end: found[0]?.to ?? to,
        above: true,
        create: () => ({ dom: el('div', 'cm-hover', ...found.map((f) => sayFinding(f, state.facet(talk))), ...(help ? [help] : [])) }),
      };
    },
    { hoverTime: 380, hideOnChange: true },
  );

  return [
    field,
    hover,
    Prec.high(
      keymap.of([
        {
          key: 'Escape',
          run: (view) => {
            if (!view.state.field(field).sign || completionStatus(view.state) === 'active') return false;
            view.dispatch({ effects: show.of(false) });
            return true;
          },
        },
        { key: 'Mod-Shift-Space', run: (view) => (view.dispatch({ effects: show.of(true) }), true) },
      ]),
    ),
    EditorView.domEventHandlers({ blur: (_, view) => (view.state.field(field).sign && setTimeout(() => view.dispatch({ effects: show.of(false) })), false) }),
  ];
}
