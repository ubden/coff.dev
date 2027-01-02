import type { Lang, Text } from '@coff/catalog';
import { useEffect, useSyncExternalStore } from 'react';
import { MOD } from './files.ts';
import { ENTRIES, MENUS, type Entry } from './menu-list.ts';
import { ALSO } from './texts-menu.ts';

/** What a part of the app can do now. */
export interface Offer {
  run: () => void;
  /** Why not now. */
  not?: Text | false | undefined;
  /** It is switched on. */
  on?: boolean | undefined;
  /** Another name than usual, such as "Undo: Moved: LED". */
  label?: Text | (() => Text | undefined) | undefined;
}

export type Offers = Readonly<Record<string, Offer>>;

/** Who can offer commands. Where two of them offer the same one, the first counts: in the code window "undo" means the text. */
const SOURCES = ['code', 'desk', 'app'] as const;
export type Source = (typeof SOURCES)[number];

const sources = new Map<Source, Offers>();
const listeners = new Set<() => void>();
/** What can be seen of them. Only when that changes somebody has to draw again. */
let shown = '';
let version = 0;

const seen = (): string => JSON.stringify([...sources].map(([name, offers]) => [name, Object.entries(offers).map(([id, o]) => [id, o.not || 0, !!o.on, o.label])]));

function put(source: Source, offers: Offers | undefined): void {
  if (offers) sources.set(source, offers);
  else sources.delete(source);
  const now = seen();
  if (now === shown) return;
  shown = now;
  version++;
  for (const l of listeners) l();
}

/** Says what a part of the app can do, after each time that it was drawn. */
export function useOffers(source: Source, offers: Offers): void {
  useEffect(() => put(source, offers));
  useEffect(() => () => put(source, undefined), [source]);
}

export const offerOf = (id: string): Offer | undefined => SOURCES.map((s) => sources.get(s)?.[id]).find(Boolean);

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
/** Draws again when a command got another name or can or cannot be used any more. */
export const useMenu = (): number => useSyncExternalStore(subscribe, () => version);

/** One command as it stands in the menu now. */
export interface Line {
  entry: Entry;
  label: Text;
  key: string | undefined;
  on: boolean | undefined;
  not: Text | undefined;
}

export function lineOf(entry: Entry): Line {
  const offer = offerOf(entry.id);
  const label = typeof offer?.label === 'function' ? offer.label() : offer?.label;
  return { entry, label: label ?? entry.label, key: entry.key?.replace('Mod+', MOD), on: offer?.on, not: offer ? offer.not || undefined : entry.not };
}

/** Does it, if that is possible now. */
export function runCommand(id: string): boolean {
  const offer = offerOf(id);
  if (!offer || offer.not) return false;
  offer.run();
  return true;
}

/** Letters as somebody types them who is in a hurry: without dots and tails. */
export const folded = (words: string): string =>
  words
    .toLocaleLowerCase('tr')
    .replaceAll('ı', 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Commands for what somebody typed, the best first. Those that cannot be used now come last. */
export function findCommands(typed: string, lang: Lang, lines: readonly Line[] = ENTRIES.map(lineOf)): Line[] {
  const words = folded(typed).split(/\s+/).filter(Boolean);
  const menuOf = new Map(MENUS.flatMap((m) => m.groups.flat().map((e) => [e.id, m.label] as const)));
  const found = lines.flatMap((line, place) => {
    // What would be undone is told behind the name of the command. It is not what somebody looks for who wants to do just that.
    const own = (t: Text): string => (t[lang].startsWith(`${line.entry.label[lang]}:`) ? line.entry.label[lang] : t[lang]);
    const [name, usual] = [folded(own(line.label)), folded(line.entry.label[lang])];
    const rest = folded(`${name === usual ? '' : `${line.label.tr} ${line.label.en}`} ${line.entry.label.tr} ${line.entry.label.en} ${ALSO[line.entry.id] ?? ''} ${menuOf.get(line.entry.id)?.[lang] ?? ''}`);
    let score = 0;
    for (const w of words) {
      const at = (text: string): number => (text.startsWith(w) ? 0 : text.includes(` ${w}`) ? 1 : text.includes(w) ? 2 : 9);
      const best = Math.min(at(name), at(usual), at(rest) + 3);
      if (best > 5) return [];
      score += best;
    }
    return [{ line, score: score + (line.not ? 100 : 0), place }];
  });
  return found.sort((a, b) => a.score - b.score || a.place - b.place).map((f) => f.line);
}
