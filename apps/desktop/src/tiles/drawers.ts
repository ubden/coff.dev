import type { Text } from '@coff/catalog';
import { GROUPS, type Choice, type Kind, type Way } from '@coff/tiles';
import { folded } from '../menu.ts';
import { t } from '../texts.ts';

/** The drawers of the shelf. A drawer has a word, a sign and a colour, so that nobody needs the colour to find it. */
export type Drawer = 'parts' | 'events' | 'pins' | 'time' | 'if' | 'repeat' | 'math' | 'logic' | 'text' | 'data' | 'functions' | 'serial' | 'net' | 'store' | 'more' | 'mine';

const word = (id: string): Text => GROUPS.find((g) => g.id === id)?.say ?? t(id, id);

/** In the order of the shelf: first what hangs on the board, then what a first program needs. */
export const DRAWERS: readonly { id: Drawer; say: Text }[] = [
  { id: 'parts', say: t('Parçaların', 'Your parts') },
  { id: 'events', say: t('Başlangıç', 'Start') },
  { id: 'pins', say: t('Pinler', 'Pins') },
  { id: 'time', say: t('Bekle ve zaman', 'Wait and time') },
  { id: 'if', say: t('Eğer', 'If') },
  { id: 'repeat', say: t('Tekrar', 'Repeat') },
  { id: 'math', say: t('Sayılar', 'Numbers') },
  { id: 'logic', say: t('Koşullar', 'Truths') },
  { id: 'text', say: t('Yazı', 'Text') },
  { id: 'data', say: t('Değişkenler', 'Variables') },
  { id: 'functions', say: t('Fonksiyonlar', 'Functions') },
  { id: 'serial', say: t('Mesajlar', 'Messages') },
  { id: 'net', say: word('net') },
  { id: 'store', say: word('store') },
  { id: 'more', say: word('more') },
  { id: 'mine', say: t('Benim parçalarım', 'My pieces') },
];

const codesOf = (kind: Kind): string[] => Object.values(kind.code).flatMap((w) => (Array.isArray(w) ? (w as readonly Way[]) : [w as Way])).map((w) => (typeof w === 'string' ? w : w.code));

/** What decides and what repeats are one group for the program, and two for a person who looks for them. */
export function drawerOf(kind: Kind): Drawer {
  if (kind.group !== 'control') return kind.group;
  // A ready piece is written anew for every program that it is asked about, and always belongs to the same group.
  let drawer = CONTROL.get(kind);
  if (!drawer) CONTROL.set(kind, (drawer = codesOf(kind).some((c) => /^(?:if|else|elif|switch|case|default|match|try|except|finally)\b/.test(c)) ? 'if' : 'repeat'));
  return drawer;
}
const CONTROL = new WeakMap<Kind, Drawer>();

export interface Shelf {
  id: Drawer;
  say: Text;
  kinds: readonly Kind[];
  /** Not for the first days. */
  more: readonly Kind[];
}
/** The kinds by drawer. Empty drawers are left out. */
export function shelvesOf(kinds: readonly Kind[]): Shelf[] {
  return DRAWERS.flatMap(({ id, say }) => {
    const all = kinds.filter((k) => drawerOf(k) === id);
    return all.length ? [{ id, say, kinds: all.filter((k) => k.offer !== 'more'), more: all.filter((k) => k.offer === 'more') }] : [];
  });
}

const WORDS = new WeakMap<Kind, string>();
const wordsOf = (kind: Kind): string => {
  let words = WORDS.get(kind);
  if (words === undefined) {
    const drawer = DRAWERS.find((d) => d.id === drawerOf(kind))!.say;
    const choices = Object.values(kind.blanks ?? {}).flatMap((b) => (b.is === 'choice' ? b.of.flatMap((c) => [c.say.tr, c.say.en]) : []));
    WORDS.set(kind, (words = folded([kind.say.tr, kind.say.en, ...choices, ...codesOf(kind), drawer.tr, drawer.en].join(' ').replace(/[{}$]/g, ' '))));
  }
  return words;
};

/** Blocks with all these words, in Turkish, in English or as they are written in the program. Those whose sentence begins with them come first. */
export function search(kinds: readonly Kind[], query: string): Kind[] {
  const parts = folded(query).split(/\s+/).filter(Boolean);
  if (!parts.length) return [...kinds];
  const cost = (k: Kind): number => {
    const words = [k.say.tr, k.say.en, ...codesOf(k)].flatMap((s) => folded(s.replace(/\{\w+\}/g, '').trim()).split(/[\s(]+/));
    return (words.includes(parts[0]!) ? 0 : words.some((w) => w.startsWith(parts[0]!)) ? 1 : 3) + (k.offer === 'more' ? 2 : 0);
  };
  return kinds.filter((k) => parts.every((p) => wordsOf(k).includes(p))).map((k, i) => ({ k, i, c: cost(k) })).sort((a, b) => a.c - b.c || a.i - b.i).map((x) => x.k);
}

/** A word to choose as it is written in a program of this kind. */
export const codeFor = (code: Choice['code'], speech: string, lang: 'tr' | 'en'): string =>
  typeof code === 'string' ? code : ((code as Record<string, string>)[speech] ?? (speech === 'microbit' || speech === 'pi' ? code.python : undefined) ?? code[lang] ?? Object.values(code)[0] ?? '');

/** What somebody meant who found this block by a word in one of its blanks: for "smaller" the sign is set to that, and not to the first one. */
export function meantBy(kind: Kind, query: string, speech: string, lang: 'tr' | 'en'): Record<string, string> {
  const out: Record<string, string> = {};
  const own = folded([kind.say.tr, kind.say.en, ...codesOf(kind)].join(' ').replace(/\{\w+\}/g, ' '));
  for (const part of folded(query).split(/\s+/)) {
    if (part.length < 2 || own.includes(part)) continue;
    for (const [name, blank] of Object.entries(kind.blanks ?? {})) {
      if (blank.is !== 'choice' || name in out) continue;
      const one = blank.of.find((c) => !c.other && [c.say[lang], c.say.tr, c.say.en].some((s) => folded(s).split(/[\s(]+/).some((w) => w.startsWith(part))));
      if (one) out[name] = codeFor(one.code, speech, lang);
      if (one) break;
    }
  }
  return out;
}
