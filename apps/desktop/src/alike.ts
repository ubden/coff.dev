import type { Category, Text } from '@coff/catalog';
import { titleOf } from '@coff/catalog';

interface Listed {
  id: string;
  kind: 'board' | 'part';
  brand: string;
  name: string;
  title?: Text;
  category: Category;
  chip?: string;
  job?: string;
}

/** "Temperature sensor, large (TMP36)" is a temperature sensor. */
const plain = (e: Listed): string =>
  titleOf(e as Parameters<typeof titleOf>[0])
    .en.toLowerCase()
    .replace(/\(.*?\)/g, '')
    .split(',')[0]!
    .trim();

/** Words that say how large something is, and not what it does. */
const SIZES = /^[\d.,×x/-]+$|^(mm|cm|v|a|ma|ω|kω|pin|pins|small|large|big|mini|tiny|the|a|an|with|for|and|of|to|from|module|breakout|on|in)$/;
const wordsOf = (e: Listed): string[] => plain(e).split(/\s+/).filter((w) => w && !SIZES.test(w));

/** Other parts that do the same job, the best first: those that measure the same, work the same or are called the same. */
export function alike<E extends Listed>(id: string, entries: readonly E[], most = 6): E[] {
  const one = entries.find((e) => e.id === id);
  if (!one || one.category === 'breadboard') return [];
  const wanted = one.category === 'sensor' ? one.job?.split('+') : undefined;
  const words = wordsOf(one);
  const score = (e: E): number => {
    if (e.id === id || e.kind !== one.kind || e.category !== one.category) return 0;
    const shared = words.filter((w) => wordsOf(e).includes(w)).length / Math.max(1, words.length);
    if (one.kind === 'board') return e.chip === one.chip ? 2 + shared : 0;
    if (wanted && e.job) {
      const has = new Set(e.job.split('+'));
      // One that measures more can take its place as well.
      return wanted.every((w) => has.has(w)) ? 3 + shared - (has.size - wanted.length) / 10 : 0;
    }
    if (one.job || e.job) return one.job === e.job ? 2 + shared : 0;
    return words.length && shared === 1 && wordsOf(e).every((w) => words.includes(w)) ? 2 : 0;
  };
  return entries
    .map((e) => ({ e, s: score(e) }))
    .filter(({ s }) => s > 0)
    .sort((a, b) => b.s - a.s || Number(b.e.brand === 'generic') - Number(a.e.brand === 'generic') || a.e.id.localeCompare(b.e.id))
    .slice(0, most)
    .map(({ e }) => e);
}
