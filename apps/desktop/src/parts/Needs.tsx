import { titleOf, type Item, type PropValues } from '@coff/catalog';
import type { Need } from '@coff/project';
import { useCallback } from 'react';
import { useApp } from '../store.ts';
import { useNumber } from './Pins.tsx';

/** The settings of a part as they are written on the bag: "10 kΩ", "red". */
function useSettings(): (item: Item, props: PropValues) => string {
  const lang = useApp((s) => s.lang);
  const number = useNumber();
  return useCallback(
    (item, props) =>
      Object.entries(item.props ?? {})
        .map(([name, p]) => {
          const value = props[name] ?? p.default;
          if (p.type === 'choice') return (p.options.find((o) => o.value === value)?.label[lang] ?? '').toLocaleLowerCase(lang);
          const n = Number(value);
          if (p.unit !== 'Ω' || n < 1000) return `${number(n)} ${p.unit}`;
          return n < 1e6 ? `${number(n / 1000)} kΩ` : `${number(n / 1e6)} MΩ`;
        })
        .filter(Boolean)
        .join(', '),
    [lang, number],
  );
}

/** Name to look for in a shop or a drawer, for example "Resistor, 220 Ω". */
export function useNeedName(): (n: Need) => string {
  const lang = useApp((s) => s.lang);
  const items = useApp((s) => s.items);
  const settings = useSettings();
  return useCallback(
    (n) => {
      const item = items.get(n.item);
      if (!item) return n.item;
      return [titleOf(item)[lang], settings(item, n.props)].filter(Boolean).join(', ');
    },
    [lang, items, settings],
  );
}
