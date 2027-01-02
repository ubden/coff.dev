import { boardOf, brings, LIBRARIES, standIn } from '@coff/sketch';
import { headerOf, namesFor, type Kind, type Tree } from '@coff/tiles';
import type { Place } from '../code/types.ts';

/** What needs a radio on the board. */
const RADIO: Readonly<Record<string, string>> = { WiFi: 'wifi', MDNS: 'wifi', network: 'wifi', BLEDevice: 'bluetooth-le' };

/** Is this object on the board of this desk, without a line in the program that makes it? An UNO has no Serial1, and its chip keeps no files. */
export function hereOn({ item, language }: Pick<Place, 'item' | 'language'>): (name: string) => boolean {
  const board = language === 'python' ? undefined : boardOf(item, language);
  const known = new Map<string, boolean>();
  const look = (name: string): boolean => {
    if (RADIO[name] && !item.features?.some((f) => f.what === RADIO[name])) return false;
    if (!board || board.always.some((lib) => lib.objects && Object.hasOwn(lib.objects, name))) return true;
    const header = headerOf(name);
    const lib = header === undefined ? undefined : LIBRARIES[header];
    if (!lib) return false;
    const other = standIn(header!, lib, board.chip.family, board.macros);
    const own = other === undefined ? lib : LIBRARIES[other];
    return !!own && (own === lib || brings(own, name)) && !own.lacks?.(board.macros);
  };
  return (name) => {
    if (!known.has(name)) known.set(name, look(name));
    return known.get(name)!;
  };
}

/** For a new block that works with an object which nobody has made: the first one that this board has. */
export function readyFor(tree: Tree, kind: Kind, isHere: (name: string) => boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, blank] of Object.entries(kind.blanks ?? {})) {
    if (blank.is !== 'name' || !blank.ready?.length || isHere(blank.ready[0]!)) continue;
    const [first] = namesFor(tree, blank, tree.text.length);
    const ready = first === blank.ready[0] ? blank.ready.find(isHere) : undefined;
    if (ready) out[name] = ready;
  }
  return out;
}
