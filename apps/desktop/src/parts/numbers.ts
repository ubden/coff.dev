import { useApp } from '../store.ts';

export function useNumber(): (n: number) => string {
  const lang = useApp((s) => s.lang);
  return (n) => n.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 3 });
}

/** A share as the language writes it: %25 or 25%. */
export function usePercent(): (share: number) => string {
  const lang = useApp((s) => s.lang);
  return (share) => share.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { style: 'percent' });
}
