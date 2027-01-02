import { byFileName, type OwnLibrary } from './files.ts';
import { pieces, same, sameCircuit, written } from './lanes.ts';
import type { Placed, Project } from './project.ts';

class Clash extends Error {}

/** What became of each thing that two people had before them. Whoever changed it wins. Throws a Clash when both did, each in another way. */
function both<T>(was: ReadonlyMap<string, T>, one: ReadonlyMap<string, T>, two: ReadonlyMap<string, T>): Map<string, T> {
  const out = new Map<string, T>();
  for (const key of new Set([...one.keys(), ...two.keys(), ...was.keys()])) {
    const [w, a, b] = [was.get(key), one.get(key), two.get(key)];
    if (!same(a, b) && !same(w, a) && !same(w, b)) throw new Clash();
    const now = same(w, a) ? b : a;
    if (now !== undefined) out.set(key, now);
  }
  return out;
}

const byUid = (p: Project): Map<string, Placed> => new Map(p.items.map((i) => [i.uid, i]));
const byName = (p: Project): Map<string, OwnLibrary> => new Map(p.libraries?.map((l) => [l.name, l]));

/**
 * One project out of two that were changed at the same time: one person moved a part, the other wrote in a program.
 * Nothing when both changed the same file of a program, or both the circuit.
 */
export function joined(before: Project, one: Project, two: Project): Project | undefined {
  const frame = sameCircuit(before, one) ? two : sameCircuit(before, two) || sameCircuit(one, two) ? one : undefined;
  if (!frame) return undefined;
  const [was, a, b, here] = [byUid(before), byUid(one), byUid(two), byUid(frame)];
  try {
    for (const [uid, p] of was) {
      // One took the board away and the other wrote a program for it.
      const other = frame === one ? b.get(uid) : a.get(uid);
      if (!here.has(uid) && !same([...pieces(p)], [...pieces(other)])) return undefined;
    }
    const items = frame.items.map((p): Placed => {
      const { code: _, files: __, language: ___, kept: ____, ...rest } = p;
      const [w, x, y] = [was.get(p.uid), a.get(p.uid), b.get(p.uid)];
      // What a board wrote itself is nothing that two people can quarrel about.
      const kept = same(w?.kept, x?.kept) ? y?.kept : x?.kept;
      // A board that only one of them has is new.
      const words = x && y ? written(both(pieces(w), pieces(x), pieces(y))) : written(pieces(p));
      return { ...rest, ...words, ...(kept !== undefined && { kept }) };
    });
    const libraries = [...both(byName(before), byName(one), byName(two)).values()].sort(byFileName);
    const { libraries: _, ...rest } = frame;
    return { ...rest, items, ...(libraries.length && { libraries }) };
  } catch (e) {
    if (e instanceof Clash) return undefined;
    throw e;
  }
}
