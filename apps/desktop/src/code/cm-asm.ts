import { acceptCompletion, autocompletion, closeCompletion, completionStatus, selectedCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { EditorState, Prec, type Extension } from '@codemirror/state';
import { hoverTooltip, keymap } from '@codemirror/view';
import type { Text } from '@coff/catalog';
import type { ProgramFile } from '@coff/project';
import type { ChipPlan } from '@coff/sketch';
import { asmEnter, asmHelp, asmOffers } from './asm-words.ts';
import { el } from './cm-dom.ts';
import type { Own } from './cm-editor.ts';
import { findings, sayFinding, talk } from './cm-marks.ts';

/** The editor for a program in assembly: it knows the instructions, the registers of the chip and the names in the program. */
export function assemblyEditor(plan: ChipPlan, lang: 'tr' | 'en', files: () => readonly ProgramFile[]): Own {
  const text = (t: Text): string => t[lang];

  const offers = (context: CompletionContext): CompletionResult | null => {
    const source = context.state.doc.toString();
    const found = asmOffers(source, context.pos, plan, lang, files());
    if (!found?.offers.length) return null;
    const typed = source.slice(found.from, context.pos);
    if (!context.explicit && (typed.length < 2 || found.offers.some((o) => o.label.toLowerCase() === typed.toLowerCase()))) return null;
    return {
      from: found.from,
      filter: false,
      options: found.offers.slice(0, 200).map((o): Completion => ({ label: o.label, ...(o.detail && { detail: o.detail }), ...(o.info && { info: () => el('p', '', text(o.info!)) }), type: o.kind })),
    };
  };

  const hover = hoverTooltip(
    (view, pos) => {
      const { state } = view;
      const found = state.field(findings).list.filter((f) => f.from <= pos && pos <= f.to);
      const help = asmHelp(state.doc.toString(), pos, plan, lang, true);
      if (!found.length && !help) return null;
      const line = state.doc.lineAt(pos);
      const from = pos - /[.#]?\w*$/.exec(line.text.slice(0, pos - line.from))![0].length;
      return {
        pos: found[0]?.from ?? from,
        end: found[0]?.to ?? pos + /^\w*/.exec(line.text.slice(pos - line.from))![0].length,
        above: true,
        create: () => ({
          dom: el('div', 'cm-hover', ...found.map((f) => sayFinding(f, state.facet(talk))), ...(help ? [el('div', 'cm-explain', el('code', '', help.way ?? help.name), ...(help.says ? [el('p', '', text(help.says))] : []))] : [])),
        }),
      };
    },
    { hoverTime: 380, hideOnChange: true },
  );

  const extensions: Extension = [
    EditorState.languageData.of(() => [{ commentTokens: { line: ';' } }]),
    autocompletion({ override: [offers], icons: false, activateOnTypingDelay: 60, maxRenderedOptions: 40, tooltipClass: () => 'cm-offers', optionClass: (c) => (c.type ? `is-${c.type}` : '') }),
    Prec.highest(
      keymap.of([
        {
          key: 'Enter',
          run: (view) => {
            const chosen = completionStatus(view.state) === 'active' ? selectedCompletion(view.state) : null;
            if (!chosen) return false;
            // The word stands there already, so Enter means a new line.
            if (!view.state.sliceDoc(0, view.state.selection.main.head).endsWith(chosen.label)) return acceptCompletion(view);
            closeCompletion(view);
            return false;
          },
        },
        { key: 'Tab', run: acceptCompletion },
      ]),
    ),
    hover,
  ];
  return { written: 'assembly', extensions, enter: asmEnter, help: (source, at) => asmHelp(source, at, plan, lang) };
}
