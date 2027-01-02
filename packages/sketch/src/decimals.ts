/** A number with so many digits behind its point. */
export function decimals(v: number, digits: number): string {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v < 0 ? '-inf' : 'inf';
  return v.toFixed(Math.max(0, Math.min(20, digits)));
}

/** The same as printf() of C and Python 3 write it: a number in the middle of two goes to the even one, so 4.25 is 4.2 and 4.75 is 4.8. */
export function evenly(v: number, digits: number): string {
  const text = decimals(v, digits);
  const shown = Math.max(0, Math.min(20, digits));
  if (!/[13579]$/.test(text) || !/^50*$/.test(v.toFixed(shown + 40).slice(-40))) return text;
  return v.toFixed(shown + 1).slice(0, shown ? -1 : -2);
}
