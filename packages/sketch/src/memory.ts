import { Ref, type Machine } from './machine.ts';

/** Memory that a program asked for and that has no type yet. */
const fresh = new WeakSet<unknown[]>();

/** So many bytes, all of them zero. */
export function memory(bytes: number): Ref {
  const list = new Array<number>(bytes).fill(0);
  fresh.add(list);
  return new Ref(list, 0);
}

/** Objects that lay in a smaller piece of memory before, until the larger one is looked at. */
const moved = new WeakMap<unknown[], unknown[]>();
/** A larger or smaller piece of memory with what was in the old one. */
export function resized(old: Ref, bytes: number): Ref {
  const next = memory(bytes);
  const kept = old.at.slice(old.i, old.i + bytes);
  if (kept.some((v) => typeof v !== 'number')) moved.set(next.at, kept);
  else for (const [i, v] of kept.entries()) next.at[i] = v;
  return next;
}

/**
 * The first look at such memory as a struct turns its bytes into as many of them as fit.
 * `tail`: the struct ends in a list without a length, so there is one struct, and the list gets the rest.
 */
export function shape(m: Machine, ref: unknown, size: number, make: (m: Machine) => unknown, tail?: { at: number; each: number; make: (m: Machine) => unknown }): unknown {
  if (!(ref instanceof Ref) || !fresh.has(ref.at)) m.same();
  else {
    fresh.delete(ref.at);
    const more = tail && Math.max(0, Math.floor((ref.at.length - tail.at) / tail.each));
    const count = tail ? 1 : Math.max(1, Math.floor(ref.at.length / size));
    ref.at.length = 0;
    const kept = moved.get(ref.at) ?? [];
    for (let i = 0; i < count; i++) ref.at.push(kept[i] ?? make(m));
    if (tail) {
      const list = (ref.at[0] as unknown[][]).at(-1)!;
      list.length = Math.min(list.length, more!);
      while (list.length < more!) list.push(tail.make(m));
    }
  }
  return ref;
}
