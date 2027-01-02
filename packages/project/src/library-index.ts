import { fold } from '@coff/catalog';

/** One version of a library that is on a public list. */
export interface ListedVersion {
  version: string;
  /** Where its archive lies, below `ARCHIVES`. MicroPython has no archives: there the name and the version lead to the files. */
  at?: string;
  size?: number;
  /** SHA-256 of the archive, in small hex digits. */
  sum?: string;
  /** What else it needs, with the versions that fit. */
  needs?: [name: string, versions?: string][];
}

/** A library on the public list of Arduino or of MicroPython. */
export interface ListedLibrary {
  name: string;
  about: string;
  author: string;
  licence?: string;
  /** Kinds of chips that it was made for. Left out: all. */
  chips?: string[];
  /** Headers that a program should include, where the list names them. */
  heads?: string[];
  /** The newest first. */
  versions: ListedVersion[];
}

export const ARCHIVES = 'https://downloads.arduino.cc/libraries/';
/** So many versions of a library are kept. Older ones are hardly ever wanted. */
const KEPT = 8;
/** More than both lists have by far. It keeps a broken one from filling the memory. */
const ROOM = { entry: 400_000, libraries: 60_000, versions: 600_000, letters: 200 } as const;

const words = (v: unknown, most: number = ROOM.letters): string => (typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most) : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, 40).map((w) => words(w, 80)).filter(Boolean) : []);

/** Below 0: the first one is older. `1.2.0-beta` is older than `1.2.0`. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => {
    const [main = '', early] = v.replace(/^v/i, '').split(/[-+](.*)/s);
    return { numbers: main.split('.').map((n) => parseInt(n, 10) || 0), early: v.includes('-') ? early : undefined };
  };
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i++) {
    const by = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (by) return by;
  }
  if (x.early === y.early) return 0;
  return x.early === undefined ? 1 : y.early === undefined ? -1 : x.early < y.early ? -1 : 1;
}

/** Whether a version is one of those that a library asks for, as in `>=1.2.0`, `^2.0.0` or `(>=1.0.0 && <2.0.0)`. Without a word, or with words that nobody understands, every one is. */
export function fitsVersion(version: string, wanted: string | undefined): boolean {
  const signs = wanted?.match(/&&|\|\||[()!]|(?:[<>]=?|[=^~])\s*[^\s()&|]+|[^\s()&|]+/g);
  if (!signs || signs.length > 40) return true;
  let at = 0;
  const one = (): boolean => {
    const sign = signs[at++];
    if (sign === '!') return !one();
    if (sign === '(') {
      const yes = either();
      if (signs[at++] !== ')') throw new Error('structure');
      return yes;
    }
    const [, how = '=', than = ''] = /^([<>]=?|[=^~])?\s*(v?\d.*)$/i.exec(sign ?? '') ?? [];
    if (!than) throw new Error('structure');
    const by = compareVersions(version, than);
    if (how === '^' || how === '~') {
      // The first number that is not 0 stays, or with ~ the first two.
      const numbers = than.replace(/^v/i, '').split(/[-+]/)[0]!.split('.').map(Number);
      const stays = how === '~' ? 2 : Math.max(1, numbers.findIndex((n) => n > 0) + 1);
      const mine = version.split(/[-+]/)[0]!.split('.').map(Number);
      return by >= 0 && numbers.slice(0, stays).every((n, i) => n === (mine[i] ?? 0));
    }
    return { '=': by === 0, '>': by > 0, '<': by < 0, '>=': by >= 0, '<=': by <= 0 }[how] ?? false;
  };
  const both = (): boolean => {
    let yes = one();
    while (signs[at] === '&&') (at++, (yes = one() && yes));
    return yes;
  };
  const either = (): boolean => {
    let yes = both();
    while (signs[at] === '||') (at++, (yes = both() || yes));
    return yes;
  };
  try {
    const yes = either();
    return at < signs.length || yes;
  } catch {
    return true;
  }
}

/**
 * Reads the list of Arduino libraries. It has more than 60 MB, so it comes in pieces and never lies in the memory as a whole:
 * each version of a library is an entry of its own, and only what a person chooses by is kept.
 */
export class IndexReader {
  private found = new Map<string, { version: string; of: Omit<ListedLibrary, 'versions' | 'name'>; versions: ListedVersion[] }>();
  /** What came of the entry that is being read. */
  private entry = '';
  private depth = 0;
  private quoted = false;
  private skip = false;
  private versions = 0;

  push(text: string): void {
    let from = this.depth > 1 ? 0 : -1;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (this.skip) this.skip = false;
      else if (this.quoted) {
        if (c === 92) this.skip = true;
        else if (c === 34) this.quoted = false;
      } else if (c === 34) this.quoted = true;
      else if (c === 123) {
        if (++this.depth === 2) from = i;
      } else if (c === 125 && --this.depth === 1) {
        this.take(this.entry + text.slice(from, i + 1));
        this.entry = '';
        from = -1;
      }
    }
    if (from >= 0) this.entry += text.slice(from);
    if (this.entry.length > ROOM.entry) throw new Error('structure');
  }

  private take(text: string): void {
    const e = JSON.parse(text) as Record<string, unknown>;
    const [name, version] = [words(e['name'], 80), words(e['version'], 40)];
    const url = typeof e['url'] === 'string' ? e['url'] : '';
    const sum = /^SHA-256:([0-9a-f]{64})$/i.exec(String(e['checksum']))?.[1]?.toLowerCase();
    // What cannot be fetched from the place that we know, and checked, is of no use.
    if (!name || !version || !sum || !isArchive(url)) return;
    if (++this.versions > ROOM.versions) throw new Error('structure');
    const needs = (Array.isArray(e['dependencies']) ? e['dependencies'].slice(0, 30) : []).flatMap((d: unknown): [string, string?][] => {
      const { name: n, version: v } = (d ?? {}) as Record<string, unknown>;
      return words(n, 80) ? [words(v, 80) ? [words(n, 80), words(v, 80)] : [words(n, 80)]] : [];
    });
    const one: ListedVersion = { version, at: url.slice(ARCHIVES.length), ...(typeof e['size'] === 'number' && { size: e['size'] }), sum, ...(needs.length && { needs }) };
    const old = this.found.get(name);
    if (old) {
      old.versions.push(one);
      if (compareVersions(version, old.version) <= 0) return;
      old.version = version;
    } else if (this.found.size >= ROOM.libraries) throw new Error('structure');
    const [chips, heads, licence] = [list(e['architectures']), list(e['providesIncludes']), words(e['license'], 60)];
    const of = { about: words(e['sentence']), author: words(e['author'], 120).replace(/\s*<[^>]*>?/g, ''), ...(licence && { licence }), ...(chips.length && !chips.includes('*') && { chips }), ...(heads.length && { heads }) };
    if (old) old.of = of;
    else this.found.set(name, { version, of, versions: [one] });
  }

  /** Everything that came. Throws an Error when the list ended in the middle or was none. */
  end(): ListedLibrary[] {
    if (this.depth || this.quoted || !this.found.size) throw new Error('structure');
    return [...this.found].map(([name, { of, versions }]) => ({ name, ...of, versions: versions.sort((a, b) => compareVersions(b.version, a.version)).slice(0, KEPT) }));
  }
}

/** Whether an archive lies where those of the list lie. */
export const isArchive = (url: string): boolean => url.startsWith(ARCHIVES) && url.length < 400 && /^[\w./+~@%-]+\.zip$/.test(url.slice(ARCHIVES.length)) && !/\.\.|\/\/|%2[ef]/i.test(url.slice(ARCHIVES.length));

/** The list of MicroPython. Its libraries are made of plain `.py` files. */
export function readModules(text: string): ListedLibrary[] {
  const all = (JSON.parse(text) as { packages?: unknown }).packages;
  if (!Array.isArray(all) || all.length > ROOM.libraries) throw new Error('structure');
  return all.flatMap((p: unknown) => {
    const e = (p ?? {}) as Record<string, unknown>;
    const name = words(e['name'], 80);
    const versions = list((e['versions'] as Record<string, unknown> | undefined)?.['py']).filter(isModuleWord);
    if (!isModuleWord(name) || !versions.length) return [];
    const licence = words(e['license'], 60);
    return [{ name, about: words(e['description']), author: words(e['author'], 120), ...(licence && { licence }), versions: versions.sort((a, b) => compareVersions(b, a)).slice(0, KEPT).map((version) => ({ version })) }];
  });
}

/** A name or a version that can stand in an address as it is. */
export const isModuleWord = (w: string): boolean => /^[\w-][\w.+-]*$/.test(w) && !w.includes('..');

export interface ModuleFiles {
  /** The name of the file and the beginning of its SHA-256. */
  files: [name: string, sum: string][];
  needs: [name: string, version?: string][];
}

/** What a version of a module for MicroPython is made of. */
export function readModuleFiles(text: string): ModuleFiles {
  const { hashes, deps } = JSON.parse(text) as Record<string, unknown>;
  const pairs = (v: unknown): [string, string][] => (Array.isArray(v) ? v.slice(0, 200).flatMap((p: unknown): [string, string][] => (Array.isArray(p) && typeof p[0] === 'string' && typeof p[1] === 'string' ? [[p[0], p[1]]] : [])) : []);
  const files = pairs(hashes).filter(([, sum]) => /^[0-9a-f]{8,64}$/.test(sum));
  if (!files.length) throw new Error('structure');
  return { files, needs: pairs(deps).filter(([n]) => isModuleWord(n)).map(([n, v]) => (v === 'latest' ? [n] : [n, v])) };
}

const plain = (w: string): string => fold(w).replace(/[\s_.-]+/g, '');

/** The libraries that fit some words, the best first. Empty words find nothing. */
export function searchListed(all: readonly ListedLibrary[], wanted: string): ListedLibrary[] {
  const each = fold(wanted).replace(/[<>"]|#include/g, ' ').split(/\s+/).filter(Boolean);
  if (!each.length) return [];
  const whole = plain(each.join(' ').replace(/\.(h|hpp|py)\b/g, ''));
  if (!whole) return [];
  const good: { l: ListedLibrary; points: number }[] = [];
  for (const l of all) {
    const name = plain(l.name);
    const heads = (l.heads ?? []).map((h) => plain(h.replace(/\.(h|hpp)$/i, '')));
    let points = name === whole ? 100 : heads[0] === whole ? 90 : name.startsWith(whole) ? 60 : heads.includes(whole) ? 50 : name.includes(whole) || heads.some((h) => h.includes(whole)) ? 40 : 0;
    if (!points) {
      const [called, rest] = [fold(l.name), fold(`${l.about} ${l.author} ${(l.heads ?? []).join(' ')}`)];
      for (const w of each) {
        const p = called.includes(w) ? 6 : rest.includes(w) ? 2 : 0;
        if (!p) {
          points = 0;
          break;
        }
        points += p;
      }
    }
    if (points) good.push({ l, points });
  }
  return good.sort((a, b) => b.points - a.points || a.l.name.length - b.l.name.length || (a.l.name < b.l.name ? -1 : 1)).map((g) => g.l);
}

export interface Gathered {
  /** The library and everything that it needs, itself first. */
  all: { library: ListedLibrary; version: ListedVersion }[];
  /** Needed, but not on the list. */
  lost: string[];
}

/** What comes along with a library. `here`: this one is there already. */
export function gather(all: readonly ListedLibrary[], library: ListedLibrary, version: ListedVersion, here: (name: string) => boolean): Gathered {
  const out: Gathered = { all: [{ library, version }], lost: [] };
  const seen = new Set([library.name.toLowerCase()]);
  for (const { version: v } of out.all)
    for (const [name, wanted] of v.needs ?? []) {
      const low = name.toLowerCase();
      if (seen.has(low) || here(name)) continue;
      seen.add(low);
      const found = all.find((l) => l.name.toLowerCase() === low);
      const fits = found?.versions.find((o) => fitsVersion(o.version, wanted)) ?? found?.versions[0];
      // A chain that never ends would be a mistake in the list.
      if (found && fits && out.all.length < 30) out.all.push({ library: found, version: fits });
      else out.lost.push(name);
    }
  return out;
}
