import type { Use } from './syntax.ts';
import type { Name, Sort, Tree } from './types.ts';

const INDEX = new WeakMap<readonly Name[], Map<string, Name[]>>();

/** All that have this name, whatever they are. */
export function named(names: readonly Name[], name: string): readonly Name[] {
  let index = INDEX.get(names);
  if (!index) {
    INDEX.set(names, (index = new Map()));
    for (const n of names) {
      const all = index.get(n.name);
      if (all) all.push(n);
      else index.set(n.name, [n]);
    }
  }
  return index.get(name) ?? [];
}

/** The one that is meant here: that of the innermost place around it, and there the last one. Where a name is made, that one is meant, though the program only knows it behind that line. */
export function meant(names: readonly Name[], { name, from, to }: Use): Name | undefined {
  let best: Name | undefined;
  let late: Name | undefined;
  for (const n of named(names, name)) {
    if (from === n.from) return n;
    if (from < n.reach.from || to > n.reach.to) {
      // A function may use what is made below it. That counts when nothing above fits.
      if (isEarly(n, from, to) && (!late || n.reach.to <= late.reach.to)) late = n;
      continue;
    }
    if (!best || n.reach.from > best.reach.from || (n.reach.from === best.reach.from && n.reach.to <= best.reach.to)) best = n;
  }
  return best ?? late;
}
const isEarly = (n: Name, from: number, to: number): boolean => !!n.early?.some((s) => from >= s.from && to <= s.to);

/** The names that can be used at this letter, the nearest first. Of two with the same name only the one that is meant. */
export function namesAt(tree: Tree, at: number, sorts?: readonly Sort[]): Name[] {
  return tree.names
    .filter((n) => ((at >= n.reach.from && at <= n.reach.to) || isEarly(n, at, at)) && meant(tree.names, { name: n.name, from: at, to: at }) === n && (!sorts || sorts.includes(n.sort)))
    .sort((a, b) => +isEarly(a, at, at) - +isEarly(b, at, at) || b.reach.from - a.reach.from || b.from - a.from);
}

/** A name that nobody has yet: `arm2`, `LED2_PIN`. */
export function fresh(taken: (name: string) => boolean, wanted: string): string {
  if (!taken(wanted)) return wanted;
  const [, stem, tail] = /^(.*?)(_PIN|Pin)?$/.exec(wanted)!;
  const [, base, number] = /^(.*?)(\d*)$/.exec(stem!)!;
  for (let n = Number(number || 1) + 1; ; n++) if (!taken(`${base}${n}${tail ?? ''}`)) return `${base}${n}${tail ?? ''}`;
}
