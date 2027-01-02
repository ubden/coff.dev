// Chance that is the same on every computer and at every start: it only multiplies and adds whole numbers.

/** A whole number out of letters. */
export function seedOf(words: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** From 0 up to 1, always the same for the same two numbers. */
export function chance(seed: number, turn: number): number {
  let t = (seed + Math.imul(turn + 1, 0x6d2b79f5)) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Mostly near 0, two times out of three between -1 and 1. Never further than 2, as makers print the limits of their sensors. */
export function wobble(seed: number, turn: number): number {
  let sum = -6;
  for (let i = 0; i < 12; i++) sum += chance(seed + i * 7919, turn);
  return Math.max(-2, Math.min(2, sum));
}

/** Numbers that were worked out with sines differ in their last digit from one computer to another. This takes that digit away, so that no such difference can grow. */
export const settled = (v: number): number => Math.round(v * 1e7) / 1e7;
