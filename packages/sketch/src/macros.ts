/** Things that have to be written out in place, because they change the variable they are given. */
export const MACROS: Record<string, string> = {
  ARDUINO: '10819',
  // inttypes.h: how printf writes numbers of these sizes.
  ...Object.fromEntries([...'dioux', 'X'].flatMap((l) => [['8', ''], ['16', ''], ['32', 'l'], ['64', 'll'], ['PTR', '']].map(([bits, size]) => [`PRI${l}${bits}`, `"${size}${l}"`]))),
  // Types of avr/pgmspace.h, which other boards know too.
  PGM_P: 'const char *',
  PGM_VOID_P: 'const void *',
  'bitSet(v, n)': '((v) |= (1UL << (n)))',
  'bitClear(v, n)': '((v) &= ~(1UL << (n)))',
  'bitToggle(v, n)': '((v) ^= (1UL << (n)))',
  'bitWrite(v, n, b)': '((b) ? ((v) |= (1UL << (n))) : ((v) &= ~(1UL << (n))))',
  '_BV(n)': '(1 << (n))',
  'ISR(v)': 'void v()',
  'EVERY_N_MILLISECONDS(n)': 'if (every_n_(n))',
  'EVERY_N_MILLIS(n)': 'if (every_n_(n))',
  'EVERY_N_SECONDS(n)': 'if (every_n_((n) * 1000UL))',
};
