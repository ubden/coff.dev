import type { Item, Prop } from './types.ts';

export type PropValues = Record<string, string | number>;

/**
 * What was chosen if the item knows it, otherwise the default. Files written by hand or by a newer version can hold
 * anything. A number that is too small or too large becomes the nearest one that the item has.
 */
export function propOf(item: Pick<Item, 'props'>, values: PropValues | undefined, name: string): string | number | undefined {
  const prop = item.props?.[name];
  const value = values?.[name];
  if (!prop) return value;
  if (prop.type === 'text') return fitsText(prop, value) ? value : prop.default;
  if (prop.type === 'choice') return prop.options.some((o) => o.value === value) ? value : prop.default;
  return typeof value === 'number' && !Number.isNaN(value) ? Math.min(prop.max, Math.max(prop.min, value)) : prop.default;
}

/** Whether these words can stand in a setting for text. Letters count as bytes, because that is how a radio sends them. */
export function fitsText(prop: Extract<Prop, { type: 'text' }>, value: unknown): value is string {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return false;
  const size = new TextEncoder().encode(value).length;
  return size <= prop.most && (size >= (prop.least ?? 0) || (!size && prop.least !== 1));
}

/** All settings of an item, filled up with the defaults. */
export function allProps(item: Pick<Item, 'props'>, values?: PropValues): PropValues {
  return Object.fromEntries(Object.keys(item.props ?? {}).map((name) => [name, propOf(item, values, name)!]));
}
