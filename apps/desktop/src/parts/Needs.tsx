import { titleOf } from '@coff/catalog';
import { settingsOf, type Need } from '@coff/project';
import { useCallback } from 'react';
import { useApp } from '../store.ts';

/** Name to look for in a shop or a drawer, for example "Resistor, 220 Ω". */
export function useNeedName(): (n: Need) => string {
  const lang = useApp((s) => s.lang);
  const items = useApp((s) => s.items);
  return useCallback(
    (n) => {
      const item = items.get(n.item);
      return item ? [titleOf(item)[lang], ...settingsOf(item, n.props, lang)].join(', ') : n.item;
    },
    [lang, items],
  );
}
