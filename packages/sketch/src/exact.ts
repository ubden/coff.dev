/**
 * Numbers of 8 bytes that come as a whole: from a library, such as the number that is burnt into a sensor, from bytes, or
 * as a long number in the program. A number in here keeps 53 bits exactly, so the last digits of a longer one would be
 * lost. They are kept beside it. Two numbers that lie closer together than that cannot be told apart.
 */
const known = new Map<number, bigint>();
/** More of them than this are not kept: the oldest goes first. */
const MOST = 4096;

/** The number that the program gets for this one. */
export function long(whole: bigint): number {
  const v = Number(whole);
  if (Math.abs(v) <= Number.MAX_SAFE_INTEGER) return v;
  if (known.size >= MOST && !known.has(v)) known.delete(known.keys().next().value!);
  known.set(v, whole);
  return v;
}
/** No number of 8 bytes is that large, so it stands for the largest one: `~0ULL`. */
const TOP = 2 ** 64;
/** All digits of such a number, when they are known. */
export const exactly = (v: number): bigint | undefined => (v === TOP ? 2n ** 64n - 1n : Math.abs(v) > Number.MAX_SAFE_INTEGER ? known.get(v) : undefined);
