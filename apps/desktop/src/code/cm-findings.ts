import type { Item, Text } from '@coff/catalog';
import type { End } from '@coff/project';
import { boardOf, build, type Built, type Language, type Problem } from '@coff/sketch';
import { applied, before, endOfLine, placeAt, startOfLine } from './cm-edit.ts';
import { guesses, repair, strangers, type Fix } from './cm-repairs.ts';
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
export function findingsIn(source: string, item: Item, language: Language, first?: Built, patience = PATIENCE): Finding[] {
  const python = language === 'python';
  const out: Finding[] = [];
  const start = performance.now();
  let [text, built] = [source, first ?? build(source, item, language)];
  /** Repairs so far, each counted in the text before it. */
  const done: (readonly Change[])[] = [];
  const back = (at: number): number | undefined => done.toReversed().reduce<number | undefined>((p, changes) => (p === undefined ? p : before(p, changes)), at);
  const add = (level: Finding['level'], says: Text, range: readonly [number, number], fix: Fix | undefined): void => {
    const [a, b] = [back(range[0]), back(range[1])];
    // What follows out of a mistake that is marked already waits until that one is gone.
    if (a === undefined || b === undefined || out.some((f) => f.from < b && a < f.to)) return;
    // What was put in before may stand between the places of this repair.
    const changes = fix?.edit.changes.map((c) => ({ from: back(c.from), to: back(c.to), insert: c.insert }));
    const whole = changes?.every((c): c is Change => c.from !== undefined && c.to !== undefined && c.to >= c.from);
    out.push({ from: a, to: b, level, text: says, fixes: fix && whole ? [{ label: fix.label, edit: { changes: changes as Change[] } }] : [] });
  };
  for (let problem = built.problem; problem; problem = built.problem) {
    const now = problem;
    const own = repair(text, now, python);
    let better: { text: string; built: Built } | undefined;
    // Better no button than one that does not help.
    const guess = [...guesses(text, now, python), own].find(({ fix }) => {
      if (!fix) return false;
      const next = applied(text, fix.edit.changes);
      const after = build(next, item, language);
      if (!helps(text, now, next, after.problem, fix.edit.changes)) return false;
      better = { text: next, built: after };
      return true;
    });
    const told = guess ?? own;
    add('wrong', told.says ?? now.text, told.range ?? rangeOf(text, now), guess?.fix);
    if (!guess || !better || out.length >= MOST || done.length >= 2 * MOST || performance.now() - start > patience) break;
    done.push(guess.fix!.edit.changes);
    ({ text, built } = better);
  }
  for (const w of built.program?.warnings ?? []) {
    const { says = w.text, range = rangeOf(text, w), fix } = repair(text, w, python);
    add('odd', says, range, fix);
  }
  if (python && built.program) for (const { says, range, fix } of strangers(text, item)) add('odd', says, range, fix);
  return out.sort((a, b) => a.from - b.from);
}

/** What the program says while it runs, at its place. */
export const said = (source: string, problem: Problem, level: Finding['level']): Finding => {
  const [from, to] = rangeOf(source, problem);
  return { from, to, level, text: problem.text, fixes: [] };
};

/** Notes of a running program that are about one pin: `mode 2`, `analog wifi 4`. */
const OF_PIN = /^(?:mode|pin|pull|floating|analog(?: wifi)?|pwm|ledc|touch|flash|echo|rgb) (\d+)$/;

/**
 * What a running program notes and was not found before. The comparison with the circuit often says the same about a pin, with a button
 * that puts it right: once is enough.
 */
export function noted(source: string, notes: ReadonlyMap<string, Problem>, found: readonly Finding[], item: Item, uid: string): Finding[] {
  const ids = boardOf(item)?.ids;
  const told = (n: number) => found.some((f) => f.shows?.some(([owner, id]) => owner === uid && ids?.get(n)?.includes(id)) || source.slice(f.from, f.to) === `${n}`);
  return [...notes].flatMap(([key, note]) => {
    const pin = OF_PIN.exec(key)?.[1];
    const f = said(source, note, 'odd');
    return (pin && told(Number(pin))) || found.some((x) => x.from === f.from && x.text.en === f.text.en) ? [] : [f];
  });
}

/** Where the program and the circuit do not fit. */
export const fromMismatch = (m: Mismatch): Finding => ({ from: m.from, to: Math.max(m.to, m.from + 1), level: 'odd', text: m.text, fixes: m.fixes ?? [], ...(m.shows && { shows: m.shows }) });
