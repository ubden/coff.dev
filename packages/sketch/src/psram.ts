import type { Functions } from './library.ts';
import { Ref, type Machine } from './machine.ts';
import { memory } from './memory.ts';

// The extra memory of an ESP32 (PSRAM). It is there when it is switched on in the options of the board and the board has one.

/** What of it a program holds, by the list that the bytes are in. */
const held = new WeakMap<Machine, Map<unknown[], number>>();
const holds = (m: Machine): Map<unknown[], number> => {
  if (!held.has(m)) held.set(m, new Map());
  return held.get(m)!;
};
/** The list of the free places takes about 2 KB of it. */
const OWN = 2_164;
export const extraSize = (m: Machine): number => Math.max(0, (m.world.chip.set?.psram ?? 0) - OWN);
export const extraFree = (m: Machine): number => extraSize(m) - [...holds(m).values()].reduce((sum, n) => sum + n, 0);

/** So many bytes of the extra memory. 0: there is none, or not so much of it is free. */
export function extra(m: Machine, bytes: number, quiet = false): Ref | 0 {
  const { set } = m.world.chip;
  if (!set?.psram) {
    if (!quiet)
      m.world.note('psram', set?.psram === 0 ? 'Kart ek belleği (PSRAM) bulamadı: bu kartta yok ya da türü ayarlarda yanlış seçili (QSPI, OPI). Bu yüzden istenen yer verilmedi.' : 'Ek bellek (PSRAM) kapalı, bu yüzden istenen yer verilmedi. Kartta varsa kartın ayarlarından aç, yoksa malloc() kullan.', set?.psram === 0 ? 'The board did not find its extra memory (PSRAM): it has none, or the wrong kind is chosen in its options (QSPI, OPI). So there is no room.' : 'The extra memory (PSRAM) is switched off, so there is no room. Switch it on in the options of the board if it has one, or use malloc().');
    return 0;
  }
  // Every piece has a few bytes in front of it that say how long it is.
  if (bytes + 16 > extraFree(m)) return 0;
  const got = memory(bytes);
  holds(m).set(got.at, bytes + 16);
  return got;
}
/** The program gives a piece back. */
export const giveBack = (m: Machine, place: unknown): void => void (place instanceof Ref && held.get(m)?.delete(place.at));

export const EXTRA_MEMORY: Functions = {
  'bool psramFound()': (m: Machine) => Number(extraSize(m) > 0),
  'bool psramInit()': (m: Machine) => Number(extraSize(m) > 0),
  'void* ps_malloc(size_t bytes)': (m: Machine, n: number) => extra(m, n),
  'void* ps_calloc(size_t count, size_t bytes)': (m: Machine, count: number, n: number) => extra(m, count * n),
  'void* ps_realloc(any place, size_t bytes)': (m: Machine, place: unknown, _type: unknown, n: number) => {
    const next = extra(m, n);
    if (!next || !(place instanceof Ref)) return next;
    const old = place.at.slice(place.i, place.i + n);
    for (const [i, v] of old.entries()) next.at[i] = v;
    giveBack(m, place);
    return next;
  },
};
