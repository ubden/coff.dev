import type { GoesOn } from '../engine.ts';
import { names } from './builtins.ts';
import type { Runner } from './runner.ts';
import { Later } from './later.ts';
import { BUILTINS, Raised, type Value } from './value.ts';

/** The beginning that all of them have. */
const shared = (words: readonly string[]): string => {
  let n = words[0]!.length;
  for (const w of words) while (!w.startsWith(words[0]!.slice(0, n))) n--;
  return words[0]!.slice(0, n);
};

/** What the key Tab does at the prompt of a board. Nothing of the program runs for it, so what a property would give back stays unknown. */
export function goesOn(m: Runner, line: string): GoesOn {
  const none = { line, choices: [] };
  const [, owners, start] = /((?:[\p{L}_][\p{L}\d_]*\.)*)((?:[\p{L}_][\p{L}\d_]*)?)$/u.exec(line)!;
  const before = line.slice(0, line.length - owners!.length - start!.length);
  // The word goes on with a number in front of it, such as `3.`, or behind a call, whose value nobody knows yet.
  if (/[\p{L}\d_.]$/u.test(before) || (!owners && !start)) return none;
  const inside = (o: Value): string[] => names(m, o);
  const from = /^\s*from\s+([\w.]+)\s+import\s[\w\s,]*$/.exec(before)?.[1];
  let list: string[];
  if (!owners && /^\s*(?:import|from)\s+(?:[\w.]+\s*,\s*)*$/.test(before)) list = m.importable();
  else if (from) {
    const [there, library] = [m.modules.get(from), m.libraries.get(from)];
    // A module that is written in Python has to run before anybody knows its names.
    if (owners || (!there && (!library || library.source))) return none;
    list = there ? inside(there) : [...library!.open(m).keys()];
  } else if (!owners) {
    list = inside(m.main).filter((n) => n.startsWith(start!));
    if (!list.length) list = [...BUILTINS.keys()];
  } else {
    let o: Value | undefined = m.main;
    try {
      for (const name of owners.slice(0, -1).split('.')) {
        o = m.look(o, name);
        if (o === undefined || o instanceof Later) return none;
      }
    } catch (e) {
      if (e instanceof Raised) return none;
      throw e;
    }
    list = inside(o);
  }
  const found = [...new Set(list)].filter((n) => n.startsWith(start!) && /^[\p{L}_]/u.test(n) && (start || !n.startsWith('_'))).sort();
  if (!found.length) return none;
  const more = shared(found);
  return more.length > start!.length ? { line: line + more.slice(start!.length), choices: [] } : { line, choices: found.length > 1 ? found : [] };
}
