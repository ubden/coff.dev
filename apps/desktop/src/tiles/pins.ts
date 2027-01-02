import type { Text } from '@coff/catalog';
import type { End } from '@coff/project';
import type { Can } from '@coff/tiles';
import { able, deskOf, DRIVEN, endsOf, forMemory, freeFor, HEARD, risksOf, spotText, type Spot } from '../code/links-desk.ts';
import { constantFor, readOf } from '../code/links-read.ts';
import type { Place } from '../code/types.ts';

/** The pins of the board for the blanks that want one. What is known about them comes from the same place as for the text. */

export interface PinRow {
  /** As the program writes it: the name of a constant, or the number. */
  word: string;
  /** What stands on the board. */
  pin: string;
  /** What hangs there. */
  hangs?: Text;
  /** Why one should think twice. */
  risk?: Text;
  ends: End[];
}

const wired = (s: Spot): boolean => s.hangs.length > 0 || !!s.light || !!s.button;

/** Only pins that can do it. Those with something on them come first. */
export function pinRows(source: string, place: Place, can: Can): PinRow[] {
  const desk = deskOf(place);
  if (!desk) return [];
  const read = readOf(source, place);
  return [...desk.spots.values()]
    .filter((s) => (!s.hidden || s.light || s.button) && !forMemory(s) && (can === 'any' || can === 'digital' || able(desk, s, can)))
    .sort((a, b) => Number(wired(b)) - Number(wired(a)) || Number(!!b.hangs.length) - Number(!!a.hangs.length) || a.n - b.n)
    .map((s) => {
      const [hangs, [risk]] = [spotText(desk, s), risksOf(s, can === 'analog')];
      return { word: (read && constantFor(read, s.n)) ?? s.word, pin: s.word, ...(hangs && { hangs }), ...(risk && { risk: risk.text }), ends: endsOf(desk, s) };
    });
}

/** What a pin has to be able to do whose number stands here, behind the name of a constant: `LED_PIN = 9`. Undefined: this number is no pin. */
export function pinAt(source: string, place: Place, at: number): Can | undefined {
  const read = readOf(source, place);
  if (!read?.pins.names.some((n) => n.at === at)) return undefined;
  const does = read.uses.filter((u) => u.written.at === at).flatMap((u) => u.asks.map((a) => a.how));
  return does.some((d) => d.reads) ? 'analog' : does.some((d) => d.pulses) ? 'pwm' : does.some((d) => d.wakes) ? 'interrupt' : 'digital';
}

/** What hangs on a pin, by every word for it in this program: 13, A0, LED_PIN. */
export function pinWords(source: string, place: Place, lang: 'tr' | 'en'): Map<string, string> {
  const out = new Map<string, string>();
  const desk = deskOf(place);
  if (!desk) return out;
  const read = readOf(source, place);
  for (const s of desk.spots.values()) {
    const text = spotText(desk, s)?.[lang];
    if (!text) continue;
    out.set(s.word, text).set(String(s.n), text);
    const name = read && constantFor(read, s.n);
    if (name) out.set(name, text);
  }
  return out;
}

/** The pin of a new block: one with something on it that fits, or else one that is free. `isHeard`: the block listens to it. */
export function pinFor(source: string, place: Place, can: Can, isHeard: boolean): string | undefined {
  const desk = deskOf(place);
  if (!desk) return undefined;
  const read = readOf(source, place);
  const wanted = isHeard ? HEARD : DRIVEN;
  const job = can === 'any' ? 'digital' : can;
  const fits = [...desk.spots.values()].filter((s) => !forMemory(s) && (job === 'digital' || able(desk, s, job)) && (s.hangs.some((h) => h.does.some((d) => wanted.includes(d))) || (isHeard ? !!s.button : !!s.light && !s.light.color)));
  // The one that the program does not use yet.
  const used = read?.pins.used ?? new Set<number>();
  const best = fits.find((s) => s.hangs.length && !used.has(s.n)) ?? fits.find((s) => s.hangs.length) ?? fits[0] ?? freeFor(desk, used, [job])[0];
  return best && ((read && constantFor(read, best.n)) ?? best.word);
}
