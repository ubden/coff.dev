import type { Target } from '@coff/canvas';
import { type Item, type Lang } from '@coff/catalog';
import { nameOf, type Items, type Project } from '@coff/project';
import { belongs, KINDS, type Kind } from '../mentions.ts';

export type Named = string | { words: string; targets: Target[] };

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** Such a name was given by the program, and nobody writes it. */
const NUMBERED = /^i\d+$/;

/** How a Turkish ending begins: -i, -yi, -nin, -ler, -de, -ten, -le, -ca, -ki. */
const END = '(?:[’\']?(?:[yns]?[aeıiuü]|l[ae]|[dt][aeıiuü]|c[ae]|k[iı])\\p{Ll}{0,5})?';

/** A name in a sentence. A Turkish word goes on with an ending, and its last letter may turn soft: direnç, dirence. */
function named(name: string, lang: Lang): RegExp {
  const words = escape(name.trim());
  const soft = words.replace(/ç$/i, '[çc]').replace(/k$/i, '[kğg]').replace(/t$/i, '[td]').replace(/p$/i, '[pb]');
  return new RegExp(lang === 'tr' ? `(?<![\\p{L}\\p{N}_/-])${soft}${END}(?![\\p{L}\\p{N}_/]|-[\\p{L}\\p{N}])` : `(?<![\\p{L}\\p{N}_/-])${words}(?:['’]s|e?s)?(?![\\p{L}\\p{N}_/]|-[\\p{L}\\p{N}])`, 'giu');
}

/** Finds in a sentence what stands on the desk. */
export function finderOn(project: Project, items: Items, lang: Lang): (words: string) => Named[] {
  const placed = project.items.flatMap((p) => {
    const item = items.get(p.item);
    return item ? [{ p, item }] : [];
  });
  const ways: { find: RegExp; targets: (words: string) => Target[] }[] = [];
  const all = (uids: string[]) => (): Target[] => uids.map((uid) => ({ type: 'item', uid }));
  const byUid = new Map(placed.map(({ p, item }) => [p.uid, item]));
  const pinOf = (uid: string, item: Item | undefined, name: string): Target[] => {
    const pin = item?.pins.find((p) => p.id === name || p.id === `D${name}` || p.label === name) ?? item?.pins.find((p) => p.functions?.includes(name) || (name === 'GND' && p.kind === 'ground'));
    return pin ? [{ type: 'pin', uid, pin: pin.id }] : [];
  };

  // "uno.D9" is how the tools write a pin.
  if (placed.length) ways.push({ find: new RegExp(`(?<![\\p{L}\\p{N}_.-])(?:${placed.map(({ p }) => escape(p.uid)).join('|')})\\.[\\p{L}\\p{N}_+-]+`, 'gu'), targets: (words) => {
    const dot = words.indexOf('.');
    const uid = words.slice(0, dot);
    return pinOf(uid, byUid.get(uid), words.slice(dot + 1));
  } });

  // Things with the same name light up together.
  const together = new Map<string, string[]>();
  const add = (name: string, uid: string) => {
    const key = name.trim().toLocaleLowerCase(lang);
    if (key.length > 1) together.set(key, [...new Set([...(together.get(key) ?? []), uid])]);
  };
  for (const { p, item } of placed) {
    if (!NUMBERED.test(p.uid)) add(p.uid, p.uid);
    add(nameOf(p, item)[lang], p.uid);
    if (item.category !== 'breadboard') add(item.name, p.uid);
    if (item.category === 'led') add('LED', p.uid);
  }
  for (const [name, uids] of [...together].sort((a, b) => b[0].length - a[0].length)) ways.push({ find: named(name, lang), targets: all(uids) });
  for (const kind of Object.keys(KINDS) as Kind[]) {
    const uids = placed.filter(({ item }) => belongs(item, kind)).map(({ p }) => p.uid);
    if (uids.length) ways.push({ find: KINDS[kind][lang], targets: all(uids) });
  }

  // With one board, "D9" and "pin 13" are pins of that board.
  const boards = placed.filter(({ item }) => item.kind === 'board');
  const [board] = boards;
  if (board && boards.length === 1) {
    const names = ['GND', ...board.item.pins.map((p) => p.id)].filter((id) => /[A-Za-z]/.test(id) && id.length > 1).sort((a, b) => b.length - a.length);
    const { uid } = board.p;
    if (names.length) ways.push({ find: new RegExp(`(?<![\\p{L}\\p{N}_.])(?:${names.map(escape).join('|')})(?![\\p{L}\\p{N}_])`, 'gu'), targets: (words) => pinOf(uid, board.item, words) });
    ways.push({ find: /(?<![\p{L}\p{N}_.])(?:pin\s+\d{1,2}(?![\p{N}.,]*\p{N})(?!\s*(?:(?:[munk]?[VWΩ]|mA)(?!\p{L})|%|volt|amp|ohm))|\d{1,2}(?:\.| numaralı)\s*pin\p{Ll}{0,6})/giu, targets: (words) => pinOf(uid, board.item, /\d+/.exec(words)![0]) });
  }

  return (words) => {
    const hits: { at: number; end: number; targets: Target[] }[] = [];
    for (const { find, targets } of ways)
      for (const m of words.matchAll(find)) {
        const [at, end] = [m.index, m.index + m[0].length];
        if (hits.some((h) => at < h.end && h.at < end)) continue;
        const found = targets(m[0]);
        if (found.length) hits.push({ at, end, targets: found });
      }
    if (!hits.length) return [words];
    const out: Named[] = [];
    let at = 0;
    for (const h of hits.sort((a, b) => a.at - b.at)) {
      if (h.at > at) out.push(words.slice(at, h.at));
      out.push({ words: words.slice(h.at, h.end), targets: h.targets });
      at = h.end;
    }
    if (at < words.length) out.push(words.slice(at));
    return out;
  };
}
