import type { Item } from '../packages/catalog/src/index.ts';
import { BUILT_IN } from '../packages/sketch/src/library-list.ts';

/** Things that are not wrong by themselves, but that somebody should look at once more. */

const plain = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const KNOWN = BUILT_IN.flatMap((l) => [l.name, ...l.heads.map((h) => h.replace(/\.h$/, ''))]).map(plain).filter((n) => n.length > 1);
const known = (name: string): boolean => KNOWN.some((k) => k === name || (name.length > 4 && k.includes(name)) || (k.length > 4 && name.startsWith(k)));

/** Every English text that a person reads somewhere at this item. */
function textsOf(part: unknown): string[] {
  if (!part || typeof part !== 'object') return [];
  const { tr, en } = part as { tr?: unknown; en?: unknown };
  return typeof tr === 'string' && typeof en === 'string' ? [en] : Object.values(part).flatMap(textsOf);
}

/** A name as libraries have it: with a number, a line below, or a capital in the middle. "LCD" and "Use" are words. */
const LIKE_A_NAME = /\d|_|[a-z][A-Z]|[A-Z]{5}/;
const BEFORE = /\b([A-Za-z]\w*(?:-\w+)?(?:,? (?:and |or )?[A-Z]\w*(?:-\w+)?)*) librar(?:y|ies)\b/g;
const AFTER = /\blibrar(?:y|ies) ([A-Z]\w*(?:-\w+)?(?:,? (?:and |or )[A-Z]\w*(?:-\w+)?)*)/g;

/** Libraries that the texts of an item tell a person to use and that no program here can load. */
export function strangeLibraries(item: Item): string[] {
  const { summary, guide, pins, limits, drawing } = item;
  const names = textsOf([summary, guide, pins, limits, drawing])
    .flatMap((text) => [...text.matchAll(BEFORE), ...text.matchAll(AFTER)])
    .flatMap((found) => found[1]!.split(/,? (?:and|or) |, /))
    .map((name) => name.replace(/^(?:the|an?) /i, ''))
    .filter((name) => LIKE_A_NAME.test(name) && !known(plain(name)) && !name.split(' ').some((word) => LIKE_A_NAME.test(word) && known(plain(word))));
  return [...new Set(names)];
}

/** Ground pins that are no one wire inside: numbered ones such as GND1 and GND2, or some without any note. A note that says "not joined" settles it. */
export function loneGrounds(item: Item): string[] {
  const grounds = item.pins.filter((p) => p.kind === 'ground');
  const groups: Set<string>[] = [];
  for (const { id } of grounds) {
    const joined = item.joined?.find((group) => group.includes(id)) ?? [id];
    if (!groups.some((g) => g.has(id))) groups.push(new Set(joined));
  }
  if (groups.length < 2) return [];
  const open = groups.flatMap((group) => {
    const notes = grounds.filter((p) => group.has(p.id)).flatMap((p) => p.notes ?? []);
    return notes.some((n) => /not (fully )?joined/.test(n.text.en)) ? [] : [{ name: [...group][0]!, noted: notes.length > 0 }];
  });
  const same = open.filter(({ name }) => open.some((o) => o.name !== name && /\d$/.test(name) && o.name.replace(/\d+$/, '') === name.replace(/\d+$/, '')));
  const silent = open.filter((o) => !o.noted);
  return (same.length ? same : silent.length > 1 ? silent : []).map((o) => o.name);
}

export const hintsFor = (item: Item): string[] => [
  ...strangeLibraries(item).map((name) => `names the library ${name}, which the simulator does not have`),
  ...(loneGrounds(item).length ? [`ground pins ${loneGrounds(item).join(', ')}: join them if the sheet says that they are one wire, else write a note that says where each goes`] : []),
];
