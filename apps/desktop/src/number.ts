/** "4,7", "4.7" and "4.7k" all count. Anything else gives undefined. */
export function readNumber(typed: string): number | undefined {
  const m = /^\s*(\d*(?:[.,]\d*)?)\s*([kKM]?)\s*$/.exec(typed);
  if (!m || !/\d/.test(m[1]!)) return undefined;
  return Number(m[1]!.replace(',', '.')) * { '': 1, k: 1e3, K: 1e3, M: 1e6 }[m[2] as '' | 'k' | 'K' | 'M'];
}
