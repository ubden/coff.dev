import { findParts, nearParts, type Found, type Stock } from '@coff/assistant';
import type { Item, Lang } from '@coff/catalog';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const KINDS = [['boards', 'board.json'], ['parts', 'part.json']] as const;
/** Brand and model, as a folder. Nothing that leads out of the catalogue. */
const ID = /^[a-z0-9-]+\/[a-z0-9][a-z0-9.-]*$/;

/** The catalogue on the disk. A circuit only reads what it needs, a search reads all of it. */
export class Shelf implements Stock {
  private readonly known = new Map<string, Item>();
  private everything: Item[] | undefined;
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

  /** The best first. With a slip in the words those for what was most likely meant. */
  search(words: string, by: { lang: Lang; kind?: Item['kind'] | undefined }): Found<Item> {
    return findParts(this.all, words, by);
  }

  near(id: string, lang: Lang): string[] {
    return nearParts(this.all, id, lang);
  }

  /** A file of the repository. */
  file = (...path: string[]): string => join(this.root, ...path);
}
