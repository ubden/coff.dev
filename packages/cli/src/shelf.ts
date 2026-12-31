import { fold, mended, titleOf, vocabularyOf, type Item, type Lang } from '@coff/catalog';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KINDS = [['boards', 'board.json'], ['parts', 'part.json']] as const;
/** Brand and model, as a folder. Nothing that leads out of the catalogue. */
const ID = /^[a-z0-9-]+\/[a-z0-9][a-z0-9.-]*$/;

interface Words {
  /** Its own names, the same with what others call it, and the rest of what is written about it. */
  own: string[];
  names: string[];
  rest: string;
}

/** The catalogue on the disk. A circuit only reads what it needs, a search reads all of it. */
export class Shelf {
  private readonly known = new Map<string, Item>();
  private everything: Item[] | undefined;
  /** What a search looks at, folded once: that takes longer than the search itself. */
  private readonly folded = { tr: new Map<Item, Words>(), en: new Map<Item, Words>() };
  private readonly root: string;

  constructor(root = ROOT) {
    this.root = root;
  }

  get(id: string): Item | undefined {
    const known = this.known.get(id);
    if (known || !ID.test(id)) return known;
    for (const [folder, file] of KINDS) {
      const path = join(this.root, folder, id, file);
      if (!existsSync(path)) continue;
      const item = JSON.parse(readFileSync(path, 'utf8')) as Item;
      this.known.set(id, item);
      return item;
    }
    return undefined;
  }

  /** The items with these ids, as far as they exist. */
  take(ids: Iterable<string>): Map<string, Item> {
    return new Map([...new Set(ids)].flatMap((id) => {
      const item = this.get(id);
      return item ? [[id, item] as const] : [];
    }));
  }

  get all(): Item[] {
    return (this.everything ??= KINDS.flatMap(([folder]) =>
      readdirSync(join(this.root, folder), { withFileTypes: true })
        .filter((brand) => brand.isDirectory())
        .flatMap((brand) => readdirSync(join(this.root, folder, brand.name)).flatMap((model) => this.get(`${brand.name}/${model}`) ?? [])),
    ));
  }

  private words(item: Item, lang: Lang): Words {
    const known = this.folded[lang].get(item);
    if (known) return known;
    const own = [item.name, `${item.brand} ${item.name}`, titleOf(item)[lang], item.id].map(fold);
    const names = [...own, ...(item.aliases ?? []).map(fold)];
    const words = { own, names, rest: fold([item.chip ?? '', item.category, item.summary.tr, item.summary.en, titleOf(item).tr, titleOf(item).en].join(' ')) };
    this.folded[lang].set(item, words);
    return words;
  }

  /** Items that hold every word in their name, their other names, their chip or their description, the best first. */
  find(words: string, { lang, kind }: { lang: Lang; kind?: Item['kind'] | undefined }): Item[] {
    const wanted = fold(words).split(/\s+/).filter(Boolean);
    const score = (item: Item): number => {
      const { own, names, rest } = this.words(item, lang);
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
    const length = (item: Item) => Math.min(...this.words(item, lang).own.map((n) => n.length));
    return this.all
      .filter((item) => !kind || item.kind === kind)
      .map((item) => ({ item, points: score(item) }))
      .filter((x) => x.points > 0)
      .sort((a, b) => b.points - a.points || Number(b.item.brand === 'Generic') - Number(a.item.brand === 'Generic') || length(a.item) - length(b.item) || a.item.id.localeCompare(b.item.id))
      .map((x) => x.item);
  }

  /** The same, and with a slip in the words those for what was most likely meant, which is then in `instead`. */
  search(words: string, { lang, kind }: { lang: Lang; kind?: Item['kind'] | undefined }): { found: Item[]; instead?: string } {
    const found = this.find(words, { lang, kind });
    if (found.length) return { found };
    const texts = this.all.map((i) => [i.brand, i.name, i.id, ...(i.aliases ?? []), i.chip ?? '', i.category, i.summary.tr, i.summary.en, titleOf(i).tr, titleOf(i).en].join(' '));
    const folded = texts.map(fold);
    const right = mended(words, vocabularyOf(texts), (w) => folded.some((t) => t.includes(w)));
    const others = right ? this.find(right, { lang, kind }) : [];
    return others.length ? { found: others, instead: right! } : { found };
  }

  /** Ids that look like one that does not exist. */
  near(id: string, lang: Lang): string[] {
    const model = id.slice(id.indexOf('/') + 1).replaceAll(/[-/]/g, ' ');
    const words = model.split(' ').filter((w) => w.length > 2);
    for (const w of [model, ...words]) {
      const found = this.find(w, { lang });
      if (found.length) return found.slice(0, 5).map((i) => i.id);
    }
    return [];
  }

  /** A file of the repository. */
  file = (...path: string[]): string => join(this.root, ...path);
}
