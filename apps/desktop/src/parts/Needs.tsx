import { titleOf } from '@coff/catalog';
import { settingsOf, type Items, type Need } from '@coff/project';
import { useCallback } from 'react';
import { useApp } from '../store.ts';

/** Name to look for in a shop or a drawer, for example "Resistor, 220 Ω". `known`: items with the chips of a lesson. */
export function useNeedName(known?: Items): (n: Need) => string {
  const lang = useApp((s) => s.lang);
  const all = useApp((s) => s.items);
  const items = known ?? all;
  return useCallback(
    (n) => {
      const item = items.get(n.item);
      return item ? [titleOf(item)[lang], ...settingsOf(item, n.props, lang)].join(', ') : n.item;
    },
    [lang, items],
  );
}
