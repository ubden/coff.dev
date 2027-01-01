import type { Library } from './library.ts';
import { Ref, type Machine } from './machine.ts';

const LIST = (name: string) => ({
  tr: `${name}(…) ilk sırada bir liste ister.`,
  en: `${name}(…) wants a list in the first place.`,
});

/** `qsort` and `bsearch` of C. A place in a list knows its list here, so the size of one item in bytes is not needed. */
export const SORTING: Library = {
  functions: {
    'void __all_there(const void* list, size_t count, text name)': (m: Machine, r: Ref | 0, count: number, name: string) => {
      if (!(r instanceof Ref)) return count ? m.stop(LIST(name).tr, LIST(name).en) : undefined;
      const there = r.at.length - r.i;
      if (count > there && r.at !== m.globals) m.stop(`${name}(…) ${count} elemanla çalışacak, ama listede ${there} tane var. Sayıyı şöyle bul: sizeof(liste) / sizeof(liste[0])`, `${name}(…) should work on ${count} items, but the list has ${there}. Count them like this: sizeof(list) / sizeof(list[0])`);
    },
    'void* __item(const void* list, size_t n)': (_m: Machine, r: Ref, n: number) => new Ref(r.at, r.i + n),
    /** Takes the one at `from` out and puts it in at `to`, before it. */
    'void __carry(void* list, size_t from, size_t to)': (m: Machine, r: Ref, from: number, to: number) => {
      m.time += 0.004 * (from - to);
      const one = r.at[r.i + from];
      for (let i = from; i > to; i--) r.at[r.i + i] = r.at[r.i + i - 1];
      r.at[r.i + to] = one;
    },
  },
  code: `
void qsort(void* list, size_t count, size_t size, int (*compare)(const void*, const void*)) {
  __all_there(list, count, "qsort");
  for (size_t i = 1; i < count; i++) {
    if (compare(__item(list, i - 1), __item(list, i)) <= 0) continue;
    size_t lo = 0, hi = i;
    while (lo < hi) { size_t m = (lo + hi) / 2; if (compare(__item(list, m), __item(list, i)) > 0) hi = m; else lo = m + 1; }
    __carry(list, i, lo);
  }
}
void* bsearch(const void* key, const void* list, size_t count, size_t size, int (*compare)(const void*, const void*)) {
  __all_there(list, count, "bsearch");
  size_t lo = 0, hi = count;
  while (lo < hi) {
    size_t m = (lo + hi) / 2;
    int way = compare(key, __item(list, m));
    if (!way) return __item(list, m);
    if (way < 0) hi = m; else lo = m + 1;
  }
  return NULL;
}`,
};

/** For a core: who uses one of these gets them without a line at the top, because Arduino.h has them too. */
export const SORTS = { qsort: 'stdlib.h', bsearch: 'stdlib.h' };
