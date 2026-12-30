/** Things that have to be written out in place, because they change the variable they are given. */
export const MACROS: Record<string, string> = {
  ARDUINO: '10819',
  'bitSet(v, n)': '((v) |= (1UL << (n)))',
  'bitClear(v, n)': '((v) &= ~(1UL << (n)))',
  'bitToggle(v, n)': '((v) ^= (1UL << (n)))',
  'bitWrite(v, n, b)': '((b) ? ((v) |= (1UL << (n))) : ((v) &= ~(1UL << (n))))',
  '_BV(n)': '(1 << (n))',
  'ISR(v)': 'void v()',
};
