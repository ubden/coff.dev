import type { Item, Text } from '@coff/catalog';
import type { End } from '@coff/project';
import { boardOf, build, LIBRARY_FOLDER, type Built, type Language, type More, type Problem } from '@coff/sketch';
import { textOf, withFile, type OpenFile } from '../program.ts';
import { applied, before, endOfLine, placeAt, startOfLine } from './cm-edit.ts';
import { guesses, repair, strangers, type Fix } from './cm-repairs.ts';
import { forChip } from './written.ts';
import type { Change, Mismatch } from './types.ts';

/** What is wrong in a program: each with its place in the text and, where it is clear, with what puts it right. */

export interface Finding {
  from: number;
  to: number;
  /** wrong: the program does not run. odd: it runs, but probably not as it was meant. */
  level: 'wrong' | 'odd';
  text: Text;
  fixes: readonly Fix[];
  /** Pins to light up in the drawing. */
  shows?: readonly End[];
  /** The file it is in, when that is not the program itself. */
  file?: string;
}

/** The library that a message misses, as a person would look for it. */
export const libraryIn = (says: string): string | undefined => /^(?:The library "([^"]+)" is not here yet|"([^"]+\.h)" was not found|There is no file "([^"]+\.h)"|No module called ([^\s.]+)\S* is known|The module (\S+) does not come with Coff|Coff has no module (\S+)\. A real board)/.exec(says)?.slice(1).find(Boolean);

/** The program that an open file belongs to. */
export interface Around {
  code: string;
  more: More;
  file: OpenFile;
}

/** More mistakes than this help nobody at once. */
const MOST = 6;
/** Milliseconds for looking behind the first mistake. Only a slow computer or a very long program needs that many. */
const PATIENCE = 200;

/** The letters that a problem is about. At the end of a line it is the letter before. */
export function rangeOf(source: string, problem: Problem): [from: number, to: number] {
  const from = placeAt(source, problem.line, problem.col);
  const to = Math.min(from + Math.max(1, problem.length), endOfLine(source, from));
  if (to > from) return [from, to];
  return [Math.max(startOfLine(source, from), from - 1), from];
}

/** Mistakes that are only found when the line was read to its end, so they may stand in front of the one before. */
const LATE = /^"[^"]+" is unknown|^There is no (?:function|type) named|" has no "/;

/** Whether the program reads better with a repair: the next mistake is a new one, in another line or further on. */
function helps(text: string, now: Problem, next: string, then: Problem | undefined, changes: readonly Change[]): boolean {
  if (!then) return true;
  const [was, at] = [placeAt(text, now.line, now.col), before(placeAt(next, then.line, then.col), changes)];
  if (then.text.en === now.text.en && at !== undefined && Math.abs(at - was) < 2) return false;
  if (LATE.test(then.text.en) || (/^Th(?:is|e) text /.test(now.text.en) && /never closed/.test(then.text.en))) return true;
  return at !== undefined && (at >= was || startOfLine(text, at) !== startOfLine(text, was));
}

/** The program is read again after each clear repair, so that three misspelled words are three marks and not one after the other. */
export function findingsIn(source: string, item: Item, language: Language, first?: Built, patience = PATIENCE, around: Around = { code: source, more: {}, file: undefined }): Finding[] {
  const python = language === 'python';
  const chip = forChip(language);
  const out: Finding[] = [];
  const start = performance.now();
  let program = withFile(around, around.file, source);
  const read = ({ code, more } = program): Built => build(code, item, language, more);
  let built = first ?? read();
  /** Repairs so far with their files, each counted in the text before it. */
  const done: { file: OpenFile; changes: readonly Change[] }[] = [];
  /** The file that is looked at now, and what it says after the repairs. */
  let file: OpenFile;
  let text = '';
  const look = (at: OpenFile): void => {
    file = at;
    text = at === undefined ? program.code : (textOf(at, program.more) ?? '');
  };
  const back = (at: number): number | undefined => done.toReversed().reduce<number | undefined>((p, d) => (p === undefined || d.file !== file ? p : before(p, d.changes)), at);
  const add = (level: Finding['level'], says: Text, range: readonly [number, number], fix: Fix | undefined): void => {
    const [a, b] = [back(range[0]), back(range[1])];
    // What follows out of a mistake that is marked already waits until that one is gone.
    if (a === undefined || b === undefined || out.some((f) => f.file === file && f.from < b && a < f.to)) return;
    // What was put in before may stand between the places of this repair.
    const changes = fix?.edit.changes.map((c) => ({ from: back(c.from), to: back(c.to), insert: c.insert }));
    const whole = changes?.every((c): c is Change => c.from !== undefined && c.to !== undefined && c.to >= c.from);
    out.push({ from: a, to: b, level, text: says, fixes: fix && whole ? [{ label: fix.label, edit: { changes: changes as Change[] } }] : [], ...(file !== undefined && { file }) });
  };
  for (let problem = built.problem; problem; problem = built.problem) {
    const now = problem;
    look(now.file);
    // What stands in a library is for its author. A button that changes it would only make things worse.
    if (file?.startsWith(LIBRARY_FOLDER) || chip) {
      add('wrong', now.text, rangeOf(text, now), undefined);
      break;
    }
    const own = repair(text, now, python);
    let better: { program: typeof program; built: Built } | undefined;
    // Better no button than one that does not help.
    const guess = [...guesses(text, now, python), own].find(({ fix }) => {
      if (!fix) return false;
      const next = applied(text, fix.edit.changes);
      const fixed = withFile(program, file, next);
      const after = read(fixed);
      // A mistake in another file is a new one.
      if (after.problem?.file === file && !helps(text, now, next, after.problem, fix.edit.changes)) return false;
      better = { program: fixed, built: after };
      return true;
    });
    const told = guess ?? own;
    add('wrong', told.says ?? now.text, told.range ?? rangeOf(text, now), guess?.fix);
    if (!guess || !better || out.length >= MOST || done.length >= 2 * MOST || performance.now() - start > patience) break;
    done.push({ file, changes: guess.fix!.edit.changes });
    ({ program, built } = better);
  }
  for (const w of built.program?.warnings ?? []) {
    if (w.file?.startsWith(LIBRARY_FOLDER)) continue;
    look(w.file);
    const { says = w.text, range = rangeOf(text, w), fix } = chip ? {} : repair(text, w, python);
    add('odd', says, range, fix);
  }
  if (python && built.program) for (const f of [undefined, ...(program.more.files ?? []).filter((x) => x.name.endsWith('.py')).map((x) => x.name)]) {
    look(f);
    for (const { says, range, fix } of strangers(text, item, program.more, program.code)) add('odd', says, range, fix);
  }
  return out.sort(inOrder);
}

/** By their places, those of the program itself first. */
export const inOrder = (a: Finding, b: Finding): number => (a.file === b.file ? a.from - b.from : a.file === undefined || (b.file !== undefined && a.file < b.file) ? -1 : 1);

/** What the program says while it runs, at its place. `source`: the text of the file it is about. */
export const said = (source: string, problem: Problem, level: Finding['level']): Finding => {
  const [from, to] = rangeOf(source, problem);
  return { from, to, level, text: problem.text, fixes: [], ...(problem.file !== undefined && { file: problem.file }) };
};

/** Notes of a running program that are about one pin: `mode 2`, `analog wifi 4`. */
const OF_PIN = /^(?:mode|pin|pull|floating|analog(?: wifi)?|pwm|ledc|touch|flash|echo|rgb) (\d+)$/;

/**
 * What a running program notes and was not found before. The comparison with the circuit often says the same about a pin, with a button
 * that puts it right: once is enough.
 */
export function noted(source: string, notes: ReadonlyMap<string, Problem>, found: readonly Finding[], item: Item, uid: string, textIn: (file: OpenFile) => string = () => source, language?: Language): Finding[] {
  const ids = boardOf(item, language)?.ids;
  const told = (n: number) => found.some((f) => f.shows?.some(([owner, id]) => owner === uid && ids?.get(n)?.includes(id)) || textIn(f.file).slice(f.from, f.to) === `${n}`);
  return [...notes].flatMap(([key, note]) => {
    const pin = OF_PIN.exec(key)?.[1];
    const f = said(textIn(note.file), note, 'odd');
    return (pin && told(Number(pin))) || found.some((x) => x.from === f.from && x.file === f.file && x.text.en === f.text.en) ? [] : [f];
  });
}

/** Where the program and the circuit do not fit. */
export const fromMismatch = (m: Mismatch): Finding => ({ from: m.from, to: Math.max(m.to, m.from + 1), level: 'odd', text: m.text, fixes: m.fixes ?? [], ...(m.shows && { shows: m.shows }) });
