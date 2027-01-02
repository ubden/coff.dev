import { findFaults, fold, mended, titleOf, vocabularyOf, type Fault, type Item, type Lang } from '@coff/catalog';
import { lessonProject, type Lesson, type Placed, type Project } from '@coff/project';
import { boardsWith, runsSketches, searchBuiltIn, type BuiltIn } from '@coff/sketch';

/** What a search has to know of a board or part. The list of the whole catalogue holds no more. */
export type Listed = Pick<Item, 'id' | 'kind' | 'brand' | 'name' | 'title' | 'category' | 'summary' | 'chip' | 'aliases'>;

interface Words {
  /** Its own names, the same with what others call it, and the rest of what is written about it. */
  own: string[];
  names: string[];
  rest: string;
}

/** What a search looks at, folded once: that takes longer than the search itself. */
const folded = { tr: new WeakMap<Listed, Words>(), en: new WeakMap<Listed, Words>() };

function wordsOf(item: Listed, lang: Lang): Words {
  const known = folded[lang].get(item);
  if (known) return known;
  const own = [item.name, `${item.brand} ${item.name}`, titleOf(item)[lang], item.id].map(fold);
  const names = [...own, ...(item.aliases ?? []).map(fold)];
  const words = { own, names, rest: fold([item.chip ?? '', item.category, item.summary.tr, item.summary.en, titleOf(item).tr, titleOf(item).en].join(' ')) };
  folded[lang].set(item, words);
  return words;
}

type By = { lang: Lang; kind?: Item['kind'] | undefined };

/** Items that hold every word in their name, their other names, their chip or their description, the best first. */
export function searchParts<T extends Listed>(all: readonly T[], words: string, { lang, kind }: By): T[] {
  const wanted = fold(words).split(/\s+/).filter(Boolean);
  const score = (item: Listed): number => {
    const { own, names, rest } = wordsOf(item, lang);
    if (!wanted.every((w) => names.some((n) => n.includes(w)) || rest.includes(w))) return 0;
    const whole = wanted.join(' ');
    // What stands in brackets behind a title only tells which one it is. A name counts more than what others call it or compare it with.
    const bare = (n: string) => n.replace(/ \(.*/, '') === whole;
    if (own.some(bare)) return 7;
    if (own.some((n) => n.startsWith(whole))) return 6;
    if (names.some(bare)) return 5;
    if (names.some((n) => n.startsWith(whole))) return 4;
    if (names.some((n) => wanted.every((w) => n.includes(w)))) return 3;
    return wanted.every((w) => names.some((n) => n.includes(w))) ? 2 : 1;
  };
  // "Arduino Uno" means the Uno R3 before the Uno Mini Limited Edition: the name with the least behind the words.
  const length = (item: Listed) => Math.min(...wordsOf(item, lang).own.map((n) => n.length));
  return all
    .filter((item) => !kind || item.kind === kind)
    .map((item) => ({ item, points: score(item) }))
    .filter((x) => x.points > 0)
    .sort((a, b) => b.points - a.points || Number(b.item.brand === 'Generic') - Number(a.item.brand === 'Generic') || length(a.item) - length(b.item) || a.item.id.localeCompare(b.item.id))
    .map((x) => x.item);
}

/** What a search found. With a slip in the words it is what fits the words that were most likely meant, and those are in `instead`. */
export interface Found<T> {
  found: T[];
  instead?: string;
}

function forgiving<T>(words: string, search: (words: string) => T[], texts: () => string[]): Found<T> {
  const found = search(words);
  if (found.length) return { found };
  const all = texts();
  const plain = all.map(fold);
  // A long text has no slip, and each of its words would be compared with every word there is.
  const right = words.length > 100 ? undefined : mended(words, vocabularyOf(all), (w) => plain.some((t) => t.includes(w)));
  const others = right ? search(right) : [];
  return others.length ? { found: others, instead: right! } : { found };
}

export const findParts = <T extends Listed>(all: readonly T[], words: string, by: By): Found<T> =>
  forgiving(words, (w) => searchParts(all, w, by), () => all.map((i) => [i.brand, i.name, i.id, ...(i.aliases ?? []), i.chip ?? '', i.category, i.summary.tr, i.summary.en, titleOf(i).tr, titleOf(i).en].join(' ')));

/** Stands before what was found for other words than those somebody wrote. */
export const tellInstead = (instead: string | undefined): string[] => (instead ? [`Nothing found for these words. Results for "${instead}":`] : []);

/** Ids that look like one that does not exist. */
export function nearParts(all: readonly Listed[], id: string, lang: Lang): string[] {
  const model = id.slice(id.indexOf('/') + 1).replaceAll(/[-/]/g, ' ').slice(0, 100);
  // Each word is a search through the whole catalogue.
  const words = model.split(' ').filter((w) => w.length > 2).slice(0, 6);
  for (const w of [model, ...words]) {
    const found = searchParts(all, w, { lang });
    if (found.length) return found.slice(0, 5).map((i) => i.id);
  }
  return [];
}

/** What a list has to know of an example. */
export type ListedExample = Pick<Lesson, 'id' | 'title' | 'summary'> & { parts: readonly string[] };

export function findExamples(all: readonly ListedExample[], words: string): Found<ListedExample> {
  const texts = all.map((l) => [l.id, l.title.tr, l.title.en, l.summary.tr, l.summary.en, ...l.parts].join(' '));
  const plain = texts.map(fold);
  const search = (query: string) => {
    const wanted = fold(query).split(/\s+/).filter(Boolean);
    return all.filter((_, i) => wanted.every((w) => plain[i]!.includes(w)));
  };
  return forgiving(words, search, () => texts);
}

/** What an example promises names the texts of its English program, so that is the one to try the promises with. */
export const PROMISED: Lang = 'en';

/** An example keeps its circuit, its program in two languages and what it promises side by side. Here the program is on its board. */
export function circuitOf(lesson: Pick<Lesson, 'project' | 'code' | 'files' | 'language' | 'chips' | 'others'>, runs: (p: Placed) => boolean, lang: Lang): Project {
  const { code, files, language } = lesson;
  const project = lessonProject(lesson, lang);
  const program = code?.[lang];
  if (!program) return project;
  const more = files?.[lang];
  return { ...project, items: project.items.map((p) => (p.code === undefined && runs(p) ? { ...p, code: program, ...(more && { files: more }), ...(language && { language }) } : p)) };
}

// What the tools answer. The line for each part is in tell.ts.

export const tellExamples = ({ found, instead }: Found<ListedExample>, lang: Lang, most = Infinity): string =>
  (found.length ? [...tellInstead(instead), ...found.slice(0, most).map((l) => `example:${l.id}  ${l.title[lang]}. ${l.summary[lang]}`), ...(found.length > most ? [`${found.length - most} more. Search with words to see them.`] : [])] : ['Nothing found.']).join('\n');

export function tellFaults(all: Fault[], message: string, lang: Lang): string {
  const found = findFaults(all, message).slice(0, 3);
  return (found.length ? found.flatMap((f) => [`# ${f.title[lang]}`, f.meaning[lang], ...f.fix.map((x, i) => `${i + 1}. ${x[lang]}`), '']) : ['Nothing found.']).join('\n');
}

const IN = { arduino: '', python: ' [MicroPython]', linux: ' [Python 3, Raspberry Pi]', microbit: ' [MicroPython]' } as const;
/** One line for each built in library: `Servo  Servo.h  Servo motors`. */
export const libraryLines = (list: readonly BuiltIn[], lang: Lang): string[] =>
  list.map((l) => `${l.name}  ${l.heads.join(' ')}  ${l.about[lang]}${IN[l.language]}${l.chips ? ` [${boardsWith(l)![lang]}]` : ''}`);

export function tellLibraries(all: readonly Listed[], lang: Lang, words = ''): string {
  const found = libraryLines(searchBuiltIn(words), lang);
  return ['# Libraries: name, headers or modules, use, boards if not all have it', ...(found.length ? found : ['Nothing found.']), ...(words ? [] : ['', '# Boards that run programs', all.filter(runsSketches).map((i) => i.id).join(', ')])].join('\n');
}
