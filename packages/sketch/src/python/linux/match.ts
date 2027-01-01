import { func } from '../native.ts';
import { getItem } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { Class, Dict, hinted, Instance, Range, Tuple, TYPE_ERROR, typeOf, type Value } from '../value.ts';

/** What the patterns behind `case` need. The parser turns `match` into if and elif, and these stand in their conditions. */

const listed = (m: Runner, v: Value): readonly Value[] | undefined => (Array.isArray(v) || v instanceof Tuple || v instanceof Range ? m.items(v) : undefined);

/** Whether it is a list or a tuple with so many values. `more`: at least so many. */
export const FITS = func('fits(v, count, more)', (m: Runner, v: Value, count: Value, more: Value) => {
  const n = listed(m, v)?.length;
  return n !== undefined && (more === true ? n >= Number(count) : n === count);
});
/** The values that `*rest` takes. */
export const REST = func('rest(v, from, behind)', (m: Runner, v: Value, from: Value, behind: Value) => listed(m, v)!.slice(Number(from), listed(m, v)!.length - Number(behind)));
export const HAS_KEYS = func('has_keys(v, keys)', (_: Runner, v: Value, keys: Value) => v instanceof Dict && (keys as Tuple).items.every((k) => v.has(k)));
export const OTHERS = func('others(v, keys)', (_: Runner, v: Value, keys: Value) => new Dict([...(v as Dict).map.values()].filter(([k]) => !(keys as Tuple).items.includes(k))));

/** Whether it is an object of this class and has all of these attributes. */
export const IS_A = func('is_a(v, cls, names)', (m: Runner, v: Value, cls: Value, names: Value) => {
  if (!(cls instanceof Class)) return hinted(TYPE_ERROR, 'case satırında parantezden önce bir sınıf adı olmalı.', 'In a case line there has to be the name of a class in front of the brackets.', 'called match pattern must be a class');
  return typeOf(v).is(cls) && (names as Tuple).items.every((n) => m.look(v, n as string) !== undefined);
});
const ITSELF = new Set(['int', 'float', 'str', 'bool', 'bytes', 'bytearray', 'list', 'tuple', 'dict', 'set', 'frozenset']);
/** `case Point(x, y)`: the attribute that stands at this place. `case int(n)` takes the value itself. */
export const PLACE = func('place(v, cls, i)', (m: Runner, v: Value, cls: Value, i: Value) => {
  if (!(v instanceof Instance) && ITSELF.has((cls as Class).name) && i === 0) return v;
  const list = m.look(cls, '__match_args__');
  if (!(list instanceof Tuple) || list.items[Number(i)] === undefined) return hinted(TYPE_ERROR, `${(cls as Class).name} sınıfı değerlerinin sırasını bilmiyor. Adlarını yaz: ${(cls as Class).name}(ad=...)`, `The class ${(cls as Class).name} does not know the order of its values. Write their names: ${(cls as Class).name}(name=...)`, `${(cls as Class).name}() accepts ${list instanceof Tuple ? list.items.length : 0} positional sub-patterns (${Number(i) + 1} given)`);
  return m.attr(v, getItem(m, list, i) as string);
});
