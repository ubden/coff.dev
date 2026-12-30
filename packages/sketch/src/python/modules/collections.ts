import { andThen as then } from '../later.ts';
import { apply, field, func, int, kind, MISSING, register, text, way } from '../native.ts';
import { compare, equal, place } from '../operate.ts';
import { Op } from '../code.ts';
import type { Runner } from '../runner.ts';
import { ARRAY, Class, hinted, INDEX_ERROR, Instance, ListIter, ORDERED_DICT, raise, Tuple, TUPLE, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';

/** array, collections and heapq. */

register('array uarray', { array: ARRAY });

/** A class of tuples whose places have names. */
export function tuples(name: string, names: string[]): Class {
  const cls = new Class(name, [TUPLE]);
  const how = way(`${name}(${names.join(', ')})`);
  const f = func(how, (_, ...values) => new Tuple(values, cls));
  cls.fields = names;
  cls.way = how;
  cls.make = (m, _cls, args, named) => apply(m, f, args, named);
  names.forEach((n, i) => cls.attrs.set(n, field((_, self: Tuple) => self.items[i])));
  return cls;
}

/** `namedtuple('Point', ('x', 'y'))` */
const namedtuple = (m: Runner, name: Value, fields: Value): Value => tuples(text(name), typeof fields === 'string' ? fields.replaceAll(',', ' ').split(/\s+/).filter(Boolean) : (m.items(fields) ?? raise(TYPE_ERROR, '')).map(text));

/** A row in which things are added and taken at both ends. It holds a fixed number of them. */
class Deque extends Instance {
  readonly list: Value[] = [];
  readonly most: number;
  /** Complains when it is full, instead of dropping the one at the other end. */
  readonly strict: boolean;
  constructor(cls: Class, most: number, strict: boolean) {
    super(cls);
    this.most = most;
    this.strict = strict;
  }
  add(v: Value, front: boolean): void {
    if (this.list.length >= this.most) {
      if (this.strict) raise(INDEX_ERROR, 'full');
      if (front) this.list.pop();
      else this.list.shift();
    }
    if (front) this.list.unshift(v);
    else this.list.push(v);
  }
  take(front: boolean): Value {
    if (!this.list.length) raise(INDEX_ERROR, 'empty');
    return front ? this.list.shift() : this.list.pop();
  }
}
const DEQUE = kind(
  'deque(iterable, maxlen=..., flags=0, /)',
  (m: Runner, cls: Class, items: Value, most: Value, flags: Value) => {
    if (most === MISSING || most === null) hinted(TYPE_ERROR, 'MicroPython\'da deque kaç öğe alacağını da ister: deque((), 10)', 'In MicroPython a deque also needs to know how many items it holds: deque((), 10)', 'function missing 1 required positional arguments');
    if (int(most) < 0) raise(VALUE_ERROR, '');
    const d = new Deque(cls, int(most), int(flags) === 1);
    m.take(16 + 4 * int(most));
    return then(m.all(items, (list) => (list.forEach((v) => d.add(v, false)), null)), () => d);
  },
  {
    'append(value, /)': (_: Runner, self: Deque, v: Value) => self.add(v, false),
    'appendleft(value, /)': (_: Runner, self: Deque, v: Value) => self.add(v, true),
    'pop()': (_: Runner, self: Deque) => self.take(false),
    'popleft()': (_: Runner, self: Deque) => self.take(true),
    'extend(values, /)': (m: Runner, self: Deque, v: Value) => m.all(v, (list) => (list.forEach((x) => self.add(x, false)), null)),
    '__len__()': (_: Runner, self: Deque) => self.list.length,
    '__iter__()': (_: Runner, self: Deque) => new ListIter(self.list),
    '__getitem__(i, /)': (_: Runner, self: Deque, i: Value) => self.list[place('deque', self.list.length, i)],
    '__setitem__(i, value, /)': (_: Runner, self: Deque, i: Value, v: Value) => void (self.list[place('deque', self.list.length, i)] = v),
    '__contains__(value, /)': (m: Runner, self: Deque, v: Value) => self.list.some((x) => equal(m, x, v)),
  },
);
register('collections ucollections', { OrderedDict: ORDERED_DICT, deque: DEQUE, 'namedtuple(name, fields, /)': namedtuple });

// ---- heapq: a list whose first item is always the smallest

const less = (m: Runner, a: Value, b: Value): boolean => compare(m, Op.LT, a, b);
const heap = (v: Value): Value[] => (Array.isArray(v) ? (v as Value[]) : raise(TYPE_ERROR, 'heap must be a list'));
function sink(m: Runner, list: Value[], i: number): void {
  for (;;) {
    let least = i;
    for (const c of [2 * i + 1, 2 * i + 2]) if (c < list.length && less(m, list[c], list[least])) least = c;
    if (least === i) return;
    [list[i], list[least]] = [list[least], list[i]];
    i = least;
  }
}
register('heapq uheapq', {
  'heappush(heap, value, /)': (m: Runner, v: Value, item: Value) => {
    const list = heap(v);
    list.push(item);
    for (let i = list.length - 1; i > 0; ) {
      const above = (i - 1) >> 1;
      if (!less(m, list[i], list[above])) break;
      [list[i], list[above]] = [list[above], list[i]];
      i = above;
    }
    m.took(10);
  },
  'heappop(heap, /)': (m: Runner, v: Value) => {
    const list = heap(v);
    if (!list.length) raise(INDEX_ERROR, 'empty heap');
    const first = list[0];
    const last = list.pop();
    if (list.length) {
      list[0] = last;
      sink(m, list, 0);
    }
    m.took(10);
    return first;
  },
  'heapify(heap, /)': (m: Runner, v: Value) => {
    const list = heap(v);
    for (let i = list.length >> 1; i >= 0; i--) sink(m, list, i);
  },
});
