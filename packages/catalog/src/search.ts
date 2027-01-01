import { fold } from './faults.ts';

/** A word without what people leave out: "HC-SR04" and "hcsr04" are the same. */
const bare = (word: string): string => fold(word).replace(/[^\p{L}\p{N}]/gu, '');
const digits = (word: string): string => word.replace(/\D/g, '');
const sorted = (word: string): string => [...digits(word)].sort().join('');

/** How many slips are forgiven in a word of this length. Short words have too many neighbours. */
const allowed = (length: number): number => (length < 4 ? 0 : length < 7 ? 1 : 2);

/**
 * How many slips lead from `typed` to `word`: a letter that is wrong, missing or one too many, or two that swapped places.
 * The end of `word` may be missing, because the search goes along while somebody types. More than `most` slips are not counted out.
 */
export function slips(typed: string, word: string, most: number): number {
  let before: number[] = [];
  let last = Array.from({ length: word.length + 1 }, (_, i) => i);
  for (let i = 1; i <= typed.length; i++) {
    const row = [i];
    for (let j = 1; j <= word.length; j++) {
      const same = typed[i - 1] === word[j - 1];
      let least = Math.min(last[j - 1]! + Number(!same), last[j]! + 1, row[j - 1]! + 1);
      if (i > 1 && j > 1 && typed[i - 1] === word[j - 2] && typed[i - 2] === word[j - 1]) least = Math.min(least, before[j - 2]! + 1);
      row.push(least);
    }
    if (Math.min(...row) > most) return most + 1;
    [before, last] = [last, row];
  }
  return Math.min(...last);
}

/** The words that a list can be found by, each as it is written there and with how often it comes. */
export type Vocabulary = ReadonlyMap<string, { word: string; count: number }>;

export function vocabularyOf(texts: Iterable<string>): Vocabulary {
  const all = new Map<string, { word: string; count: number }>();
  for (const text of texts)
    for (const word of text.split(/[\s,;:!?()"“”/]+/)) {
      const key = bare(word);
      if (key.length < 2) continue;
      const known = all.get(key);
      const clean = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (!known) all.set(key, { word: clean, count: 1 });
      else {
        known.count++;
        // "Ultrasonic" at the beginning of a sentence is "ultrasonic" elsewhere. HC-SR04 is written small nowhere.
        if (clean === known.word.toLowerCase()) known.word = clean;
      }
    }
  return all;
}

/** The words that somebody most likely meant with one that is found nowhere. */
function meant(typed: string, known: Vocabulary): string | undefined {
  const key = bare(typed);
  const same = known.get(key);
  if (same) return same.word;
  const most = allowed(key.length);
  let best: { word: string; cost: number; count: number } | undefined;
  for (const [other, { word, count }] of known) {
    if (!most || other.length < key.length - most) continue;
    const found = slips(key, other, most);
    // A BMP180 is no slip of the finger for a BMP280. Digits may swap places, nothing more.
    if (found > most || (digits(key) !== digits(other) && sorted(key) !== sorted(other))) continue;
    // Among equals a word that ends here comes before one that goes on, and a common one before a rare one.
    const cost = found + (other.length - key.length > most ? 0.5 : 0) + (key[0] === other[0] ? 0 : 0.25);
    if (!best || cost < best.cost || (cost === best.cost && count > best.count)) best = { word, cost, count };
  }
  if (best) return best.word;
  // "arduinouno": two words without the space between them.
  for (let i = 3; i <= key.length - 3; i++) {
    const [a, b] = [known.get(key.slice(0, i)), known.get(key.slice(i))];
    if (a && b) return `${a.word} ${b.word}`;
  }
  return undefined;
}

/**
 * The search again with its slips of the finger put right, or nothing if there is none to be found.
 * `has` says whether a folded word is found somewhere as it stands: such words stay.
 */
export function mended(query: string, known: Vocabulary, has: (word: string) => boolean): string | undefined {
  const words = query.split(/\s+/).filter(Boolean);
  const right = words.map((w) => (has(fold(w)) ? w : meant(w, known)));
  return right.every((w) => w !== undefined) && right.some((w, i) => w !== words[i]) ? right.join(' ') : undefined;
}
