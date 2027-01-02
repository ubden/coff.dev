import { moreOf } from '../program.ts';
import type { Loaded } from '../run.ts';
import type { Checked } from '../parts/Editor.tsx';
import { findingsIn, fromMismatch, type Finding } from './cm-findings.ts';
import type { Place } from './types.ts';
import { wholeOf } from './whole.ts';
import { forChip } from './written.ts';

/** Everything that is wrong in the program of a board, in all of its files, and the names for the pins in the open one. `wires`: what compares it with the circuit, once that is loaded. */
export function findIn(source: string, place: Place, loaded: Loaded | undefined, wires: typeof import('./links.ts') | undefined): { findings: Finding[]; labels: Checked['labels'] } {
  const { board, file, project, item, language } = place;
  const findings = findingsIn(source, item, language, loaded, undefined, { code: board.code ?? source, more: moreOf(project, board), file });
  // In assembly pins are bits of registers, so there is nothing to compare with the wires.
  const known = forChip(language) ? undefined : wires;
  const whole = wholeOf(source, place);
  for (const m of known?.mismatches(whole.text, place) ?? []) {
    const [a, b] = [whole.split(m.from), whole.split(m.to)];
    if (a.file !== b.file || findings.some((f) => f.file === a.file && f.from < b.at && a.at < f.to)) continue;
    const f = fromMismatch({ ...m, from: a.at, to: b.at });
    findings.push({ ...f, fixes: f.fixes.flatMap((x) => {
      const own = whole.editOf(x.edit);
      return own && own.file === a.file ? [{ ...x, edit: own.edit }] : [];
    }), ...(a.file !== undefined && { file: a.file }) });
  }
  const labels = (known?.labels(whole.text, place) ?? []).flatMap((l) => (whole.split(l.at).file === file ? [{ ...l, at: whole.split(l.at).at }] : []));
  return { findings, labels };
}
