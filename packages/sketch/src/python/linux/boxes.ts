import { Op } from '../code.ts';
import { andThen as then, call, type Steps } from '../later.ts';
import { apply, computer, field, func, int, kind, text } from '../native.ts';
import { binary, compare, equal, getItem, place } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { repr } from '../show.ts';
import * as V from '../value.ts';
import { Class, Dict, INDEX_ERROR, Instance, ListIter, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';

/** collections, itertools, functools, operator, heapq, bisect, copy, contextlib and array. */

const kept = (m: Runner, v: Value, i: number): Value[] => (m.items(v) ?? raise(TYPE_ERROR, `deque() argument ${i} must be iterable`)) as Value[];
class Deque extends Instance {
  list: Value[] = [];
  readonly most: number | undefined;
  constructor(cls: Class, most: number | undefined) {
    super(cls);
    this.most = most;
  }
  add(v: Value, front: boolean): void {
    if (front) this.list.unshift(v);
    else this.list.push(v);
    // With a limit the one at the other end falls out.
    if (this.most !== undefined && this.list.length > this.most) {
      if (front) this.list.pop();
      else this.list.shift();
    }
  }
}
const at = (d: Deque, i: Value): number => place('deque', d.list.length, i);
const DEQUE: Class = kind('deque(iterable=None, maxlen=None)', (m: Runner, cls: Class, items: Value, most: Value) => {
  if (most !== null && int(most) < 0) raise(VALUE_ERROR, 'maxlen must be non-negative');
  const d = new Deque(cls, most === null ? undefined : int(most));
  return items === null ? d : then(m.all(items, (list) => (list.forEach((v) => d.add(v, false)), null)), () => d);
}, {
  __module__: 'collections',
  'append(value, /)': (_: Runner, self: Deque, v: Value) => self.add(v, false),
  'appendleft(value, /)': (_: Runner, self: Deque, v: Value) => self.add(v, true),
  'pop()': (_: Runner, self: Deque) => (self.list.length ? self.list.pop() : raise(INDEX_ERROR, 'pop from an empty deque')),
  'popleft()': (_: Runner, self: Deque) => (self.list.length ? self.list.shift() : raise(INDEX_ERROR, 'pop from an empty deque')),
  'extend(values, /)': (m: Runner, self: Deque, v: Value) => m.all(v, (list) => ([...list].forEach((x) => self.add(x, false)), null)),
  'extendleft(values, /)': (m: Runner, self: Deque, v: Value) => m.all(v, (list) => ([...list].forEach((x) => self.add(x, true)), null)),
  'clear()': (_: Runner, self: Deque) => void (self.list = []),
  'copy()': (_: Runner, self: Deque) => ((d) => ((d.list = [...self.list]), d))(new Deque(self.cls, self.most)),
  'count(value, /)': (m: Runner, self: Deque, v: Value) => self.list.filter((x) => equal(m, x, v)).length,
  'index(value, /)': (m: Runner, self: Deque, v: Value) => ((i) => (i < 0 ? raise(VALUE_ERROR, `${repr(v)} is not in deque`) : i))(self.list.findIndex((x) => equal(m, x, v))),
  'insert(i, value, /)': (_: Runner, self: Deque, i: Value, v: Value) => {
    if (self.list.length === self.most) raise(INDEX_ERROR, 'deque already at its maximum size');
    self.list.splice(int(i), 0, v);
  },
  'remove(value, /)': (m: Runner, self: Deque, v: Value) => {
    const i = self.list.findIndex((x) => equal(m, x, v));
    if (i < 0) raise(VALUE_ERROR, 'deque.remove(x): x not in deque');
    self.list.splice(i, 1);
  },
  'reverse()': (_: Runner, self: Deque) => void self.list.reverse(),
  'rotate(n=1, /)': (_: Runner, self: Deque, n: Value) => {
    const size = self.list.length;
    if (size) self.list.unshift(...self.list.splice(size - (((int(n) % size) + size) % size)));
  },
  maxlen: field((_, self: Deque) => self.most ?? null),
  '__len__()': (_: Runner, self: Deque) => self.list.length,
  '__bool__()': (_: Runner, self: Deque) => self.list.length > 0,
  '__iter__()': (_: Runner, self: Deque) => new ListIter(self.list),
  '__reversed__()': (_: Runner, self: Deque) => new ListIter([...self.list].reverse()),
  '__getitem__(i, /)': (_: Runner, self: Deque, i: Value) => (i instanceof V.Slice ? raise(TYPE_ERROR, 'sequence index must be integer, not \'slice\'') : self.list[at(self, i)]),
  '__setitem__(i, value, /)': (_: Runner, self: Deque, i: Value, v: Value) => void (self.list[at(self, i)] = v),
  '__delitem__(i, /)': (_: Runner, self: Deque, i: Value) => void self.list.splice(at(self, i), 1),
  '__contains__(value, /)': (m: Runner, self: Deque, v: Value) => self.list.some((x) => equal(m, x, v)),
  '__eq__(other, /)': (m: Runner, self: Deque, o: Value) => o instanceof Deque && equal(m, self.list, o.list),
  '__add__(other, /)': (_: Runner, self: Deque, o: Value) => (o instanceof Deque ? ((d) => ([...self.list, ...o.list].forEach((v) => d.add(v, false)), d))(new Deque(self.cls, self.most)) : V.NOT_IMPLEMENTED),
  '__repr__()': (_: Runner, self: Deque) => `deque(${repr(self.list)}${self.most === undefined ? '' : `, maxlen=${self.most}`})`,
});

const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;
/** `Point(x=1, y=2)`: a tuple whose places have names. */
function namedtuple(m: Runner, name: Value, names: Value, rename: Value, defaults: Value): Value {
  const fields = (typeof names === 'string' ? names.replaceAll(',', ' ').split(/\s+/).filter(Boolean) : kept(m, names, 2).map(text)).map((n, i, all) => (m.truth(rename) && (!NAME.test(n) || n.startsWith('_') || all.indexOf(n) < i) ? `_${i}` : n));
  for (const n of fields) if (!NAME.test(n)) raise(VALUE_ERROR, `Type names and field names must be valid identifiers: ${repr(n)}`);
  for (const [i, n] of fields.entries()) {
    if (n.startsWith('_') && !m.truth(rename)) raise(VALUE_ERROR, `Field names cannot start with an underscore: ${repr(n)}`);
    if (fields.indexOf(n) < i) raise(VALUE_ERROR, `Encountered duplicate field name: ${repr(n)}`);
  }
  const inits = defaults === null ? [] : kept(m, defaults, 4);
  const cls = new Class(text(name), [V.TUPLE]);
  const from = fields.length - inits.length;
  const how = { name: `${text(name)}.__new__`, params: fields.map((n, i) => ({ name: n, needed: i < from, ...(i >= from && { init: inits[i - from] }) })), positional: fields.length, unnamed: 0, more: false, moreNamed: false, text: '' };
  const make = func(how, (_: Runner, ...values: Value[]) => new Tuple(values, cls));
  cls.fields = fields;
  cls.make = (m, _cls, args, named) => apply(m, make, args, named);
  cls.way = how;
  const put = (key: string, v: Value) => cls.attrs.set(key, v);
  put('__module__', '__main__');
  put('_fields', new Tuple(fields));
  put('_field_defaults', new Dict(inits.map((v, i) => [fields[from + i], v] as const)));
  put('__match_args__', new Tuple(fields));
  put('_asdict', func('_asdict(self)', (_: Runner, self: Value) => new Dict((self as Tuple).items.map((v, i) => [fields[i], v] as const))));
  put('_replace', func('_replace(self, **named)', (_: Runner, self: Value, named: Map<string, Value>) => {
    const extra = [...named.keys()].filter((k) => !fields.includes(k));
    if (extra.length) raise(TYPE_ERROR, `Got unexpected field names: ${repr(extra)}`);
    return new Tuple((self as Tuple).items.map((v, i) => (named.has(fields[i]!) ? named.get(fields[i]!) : v)), cls);
  }));
  put('_make', new V.StaticMethod(func('_make(iterable)', (m: Runner, v: Value) => m.all(v, (list) => (list.length === fields.length ? new Tuple([...list], cls) : raise(TYPE_ERROR, `Expected ${fields.length} arguments, got ${list.length}`))))));
  fields.forEach((n, i) => put(n, field((_, self: Tuple) => self.items[i])));
  return cls;
}

computer('collections', { deque: DEQUE, OrderedDict: V.ORDERED_DICT, 'namedtuple(typename, field_names, *, rename=False, defaults=None, module=None)': namedtuple }, `
class defaultdict(dict):
    def __init__(self, default_factory=None, /, *args, **kwargs):
        if default_factory is not None and not callable(default_factory):
            raise TypeError('first argument must be callable or None')
        super().__init__(*args, **kwargs)
        self.default_factory = default_factory
    def __missing__(self, key):
        if self.default_factory is None:
            raise KeyError(key)
        value = self[key] = self.default_factory()
        return value
    def copy(self):
        return defaultdict(self.default_factory, self)
    __copy__ = copy
    def __repr__(self):
        return f'defaultdict({self.default_factory!r}, {dict(self)!r})'

class Counter(dict):
    def __init__(self, iterable=None, /, **kwargs):
        super().__init__()
        self.update(iterable, **kwargs)
    def __missing__(self, key):
        return 0
    def update(self, iterable=None, /, **kwargs):
        if iterable is not None:
            if isinstance(iterable, dict):
                for key, n in iterable.items():
                    self[key] = self.get(key, 0) + n
            else:
                get = self.get
                for key in iterable:
                    self[key] = get(key, 0) + 1
        for key, n in kwargs.items():
            self[key] = self.get(key, 0) + n
    def subtract(self, iterable=None, /, **kwargs):
        if iterable is not None:
            for key, n in Counter(iterable).items():
                self[key] = self[key] - n
        for key, n in kwargs.items():
            self[key] = self[key] - n
    def most_common(self, n=None):
        pairs = sorted(self.items(), key=lambda p: p[1], reverse=True)
        return pairs if n is None else pairs[:n]
    def elements(self):
        for key, n in self.items():
            for _ in range(n):
                yield key
    def total(self):
        return sum(self.values())
    def copy(self):
        return Counter(self)
    def __add__(self, other):
        return self._merge(other, lambda a, b: a + b)
    def __sub__(self, other):
        return self._merge(other, lambda a, b: a - b)
    def __or__(self, other):
        return self._merge(other, max)
    def __and__(self, other):
        return self._merge(other, min)
    def _merge(self, other, work):
        if not isinstance(other, Counter):
            return NotImplemented
        out = Counter()
        for key in list(self) + [k for k in other if k not in self]:
            n = work(self[key], other[key])
            if n > 0:
                out[key] = n
        return out
    def __repr__(self):
        if not self:
            return 'Counter()'
        return 'Counter({' + ', '.join(f'{k!r}: {n!r}' for k, n in self.most_common()) + '})'

class ChainMap:
    def __init__(self, *maps):
        self.maps = list(maps) or [{}]
    def __getitem__(self, key):
        for m in self.maps:
            if key in m:
                return m[key]
        raise KeyError(key)
    def __setitem__(self, key, value):
        self.maps[0][key] = value
    def __delitem__(self, key):
        del self.maps[0][key]
    def __contains__(self, key):
        return any(key in m for m in self.maps)
    def __iter__(self):
        d = {}
        for m in reversed(self.maps):
            d.update(m)
        return iter(d)
    def __len__(self):
        return len(set().union(*self.maps))
    def get(self, key, default=None):
        return self[key] if key in self else default
    def keys(self):
        return list(self)
    def values(self):
        return [self[k] for k in self]
    def items(self):
        return [(k, self[k]) for k in self]
    def new_child(self, m=None):
        return ChainMap({} if m is None else m, *self.maps)
    def __repr__(self):
        return f"ChainMap({', '.join(map(repr, self.maps))})"

class UserDict(dict):
    @property
    def data(self):
        return self
class UserList(list):
    @property
    def data(self):
        return self
`);
/** Only to be named in type hints and in isinstance. */
const seen = (name: string, ...tests: string[]): Class => kind(name, undefined, { __module__: 'collections.abc', 'static __subclasshook__(cls, /)': () => tests.length });
computer('collections.abc', Object.fromEntries(['Iterable', 'Iterator', 'Generator', 'Sequence', 'MutableSequence', 'Mapping', 'MutableMapping', 'Callable', 'Hashable', 'Sized', 'Container', 'Collection', 'Set', 'Awaitable', 'Coroutine'].map((n) => [n, seen(n)])));

computer('itertools', {}, `
def count(start=0, step=1):
    while True:
        yield start
        start += step
def cycle(iterable):
    kept = []
    for x in iterable:
        yield x
        kept.append(x)
    while kept:
        for x in kept:
            yield x
def repeat(object, times=None):
    if times is None:
        while True:
            yield object
    for _ in range(times):
        yield object
def accumulate(iterable, func=None, *, initial=None):
    total = initial
    first = initial is None
    if not first:
        yield total
    for x in iterable:
        if first:
            total = x
            first = False
        else:
            total = total + x if func is None else func(total, x)
        yield total
class chain:
    def __new__(cls, *iterables):
        return cls.from_iterable(iterables)
    @staticmethod
    def from_iterable(iterables):
        for it in iterables:
            for x in it:
                yield x
def compress(data, selectors):
    return (d for d, s in zip(data, selectors) if s)
def dropwhile(predicate, iterable):
    it = iter(iterable)
    for x in it:
        if not predicate(x):
            yield x
            break
    for x in it:
        yield x
def takewhile(predicate, iterable):
    for x in iterable:
        if not predicate(x):
            break
        yield x
def filterfalse(predicate, iterable):
    for x in iterable:
        if not (x if predicate is None else predicate(x)):
            yield x
def groupby(iterable, key=None):
    group, kept, now = [], None, None
    first = True
    for x in iterable:
        now = x if key is None else key(x)
        if not first and now != kept:
            yield kept, iter(group)
            group = []
        first = False
        kept = now
        group.append(x)
    if not first:
        yield kept, iter(group)
def islice(iterable, *args):
    s = slice(*args)
    start, stop, step = s.start or 0, s.stop, 1 if s.step is None else s.step
    if start < 0 or step < 1 or (stop is not None and stop < 0):
        raise ValueError('Indices for islice() must be None or an integer: 0 <= x <= sys.maxsize.')
    if stop == 0:
        return
    i, due = 0, start
    for x in iterable:
        if stop is not None and i >= stop:
            return
        if i == due:
            yield x
            due += step
        i += 1
        if stop is not None and i >= stop:
            return
def pairwise(iterable):
    it = iter(iterable)
    for a in it:
        break
    else:
        return
    for b in it:
        yield a, b
        a = b
def batched(iterable, n, *, strict=False):
    if n < 1:
        raise ValueError('n must be at least one')
    batch = []
    for x in iterable:
        batch.append(x)
        if len(batch) == n:
            yield tuple(batch)
            batch = []
    if batch:
        if strict:
            raise ValueError('batched(): incomplete batch')
        yield tuple(batch)
def starmap(function, iterable):
    for args in iterable:
        yield function(*args)
def tee(iterable, n=2):
    kept = list(iterable)
    return tuple(iter(kept) for _ in range(n))
def zip_longest(*iterables, fillvalue=None):
    its = [iter(i) for i in iterables]
    going = len(its)
    while going:
        row = []
        for i, it in enumerate(its):
            if it is None:
                row.append(fillvalue)
                continue
            try:
                row.append(next(it))
            except StopIteration:
                going -= 1
                if not going:
                    return
                its[i] = None
                row.append(fillvalue)
        yield tuple(row)
def product(*iterables, repeat=1):
    pools = [tuple(p) for p in iterables] * repeat
    def go(i):
        if i == len(pools):
            yield ()
            return
        for x in pools[i]:
            for rest in go(i + 1):
                yield (x,) + rest
    return go(0)
def permutations(iterable, r=None):
    pool = tuple(iterable)
    def go(left, r):
        if r == 0:
            yield ()
            return
        for i in range(len(left)):
            for rest in go(left[:i] + left[i + 1:], r - 1):
                yield (left[i],) + rest
    r = len(pool) if r is None else r
    return go(pool, r) if r <= len(pool) else iter(())
def combinations(iterable, r):
    pool = tuple(iterable)
    def go(start, r):
        if r == 0:
            yield ()
            return
        for i in range(start, len(pool) - r + 1):
            for rest in go(i + 1, r - 1):
                yield (pool[i],) + rest
    return go(0, r)
def combinations_with_replacement(iterable, r):
    pool = tuple(iterable)
    def go(start, r):
        if r == 0:
            yield ()
            return
        for i in range(start, len(pool)):
            for rest in go(i, r - 1):
                yield (pool[i],) + rest
    return go(0, r)
`);

computer('functools', {}, `
_MISSING = object()
def reduce(function, iterable, initial=_MISSING, /):
    it = iter(iterable)
    if initial is _MISSING:
        try:
            initial = next(it)
        except StopIteration:
            raise TypeError('reduce() of empty iterable with no initial value') from None
    for x in it:
        initial = function(initial, x)
    return initial
class partial:
    def __init__(self, func, /, *args, **keywords):
        if not callable(func):
            raise TypeError('the first argument must be callable')
        self.func = func
        self.args = args
        self.keywords = keywords
    def __call__(self, /, *args, **keywords):
        return self.func(*self.args, *args, **{**self.keywords, **keywords})
    def __repr__(self):
        parts = [repr(self.func)] + [repr(a) for a in self.args] + [f'{k}={v!r}' for k, v in self.keywords.items()]
        return f"functools.partial({', '.join(parts)})"
class partialmethod:
    def __init__(self, func, /, *args, **keywords):
        self.func = func
        self.args = args
        self.keywords = keywords
    def __get__(self, obj, cls=None):
        return partial(self.func, obj, *self.args, **self.keywords)
def update_wrapper(wrapper, wrapped, assigned=(), updated=()):
    for name in ('__module__', '__name__', '__qualname__', '__doc__'):
        try:
            setattr(wrapper, name, getattr(wrapped, name))
        except AttributeError:
            pass
    wrapper.__wrapped__ = wrapped
    return wrapper
def wraps(wrapped, assigned=(), updated=()):
    return lambda wrapper: update_wrapper(wrapper, wrapped)
def lru_cache(maxsize=128, typed=False):
    from collections import namedtuple
    if callable(maxsize):
        return lru_cache(128)(maxsize)
    info = namedtuple('CacheInfo', 'hits misses maxsize currsize')
    def decorate(fn):
        kept = {}
        hits = misses = 0
        def wrapper(*args, **named):
            nonlocal hits, misses
            key = (args, tuple(named.items())) if named else args
            if key in kept:
                hits += 1
                if maxsize is not None:
                    kept[key] = kept.pop(key)
                return kept[key]
            misses += 1
            value = fn(*args, **named)
            if maxsize is not None and len(kept) >= maxsize:
                if not maxsize:
                    return value
                del kept[next(iter(kept))]
            kept[key] = value
            return value
        def clear():
            nonlocal hits, misses
            kept.clear()
            hits = misses = 0
        wrapper.cache_info = lambda: info(hits, misses, maxsize, len(kept))
        wrapper.cache_clear = clear
        return update_wrapper(wrapper, fn)
    return decorate
def cache(fn):
    return lru_cache(None)(fn)
class cached_property:
    def __init__(self, func):
        self.func = func
        self.name = func.__name__
        self.__doc__ = func.__doc__
    def __set_name__(self, owner, name):
        self.name = name
    def __get__(self, obj, cls=None):
        if obj is None:
            return self
        value = obj.__dict__.get(self.name, _MISSING)
        if value is _MISSING:
            value = obj.__dict__[self.name] = self.func(obj)
        return value
def cmp_to_key(mycmp):
    class K:
        def __init__(self, obj):
            self.obj = obj
        def __lt__(self, other):
            return mycmp(self.obj, other.obj) < 0
        def __gt__(self, other):
            return mycmp(self.obj, other.obj) > 0
        def __eq__(self, other):
            return mycmp(self.obj, other.obj) == 0
    return K
def total_ordering(cls):
    own = [n for n in ('__lt__', '__le__', '__gt__', '__ge__') if n in cls.__dict__]
    if not own:
        raise ValueError('must define at least one ordering operation: < > <= >=')
    base = getattr(cls, own[0])
    if own[0] == '__lt__':
        less = base
    elif own[0] == '__gt__':
        less = lambda a, b: base(b, a)
    elif own[0] == '__le__':
        less = lambda a, b: base(a, b) and not a == b
    else:
        less = lambda a, b: not base(a, b)
    ways = {'__lt__': less, '__gt__': lambda a, b: less(b, a), '__le__': lambda a, b: less(a, b) or a == b, '__ge__': lambda a, b: not less(a, b)}
    for name, way in ways.items():
        if name not in own:
            setattr(cls, name, way)
    return cls
def singledispatch(func):
    kinds = {}
    def find(cls):
        for c in cls.__mro__:
            if c in kinds:
                return kinds[c]
        return func
    def register(cls, fn=None):
        if fn is None:
            if isinstance(cls, type):
                return lambda f: register(cls, f)
            fn, cls = cls, next(iter(cls.__annotations__.values()))
        kinds[cls] = fn
        return fn
    def wrapper(*args, **named):
        return find(type(args[0]))(*args, **named)
    wrapper.register = register
    wrapper.dispatch = find
    return update_wrapper(wrapper, func)
`);

const two = (op: number) => (m: Runner, a: Value, b: Value) => (op >= Op.LT ? compare(m, op, a, b) : binary(m, op, false, a, b));
computer('operator', {
  'add(a, b, /)': two(Op.ADD), 'sub(a, b, /)': two(Op.SUB), 'mul(a, b, /)': two(Op.MUL), 'truediv(a, b, /)': two(Op.DIV), 'floordiv(a, b, /)': two(Op.FLOOR), 'mod(a, b, /)': two(Op.MOD), 'pow(a, b, /)': two(Op.POW), 'and_(a, b, /)': two(Op.AND), 'or_(a, b, /)': two(Op.OR), 'xor(a, b, /)': two(Op.XOR), 'lshift(a, b, /)': two(Op.SHL), 'rshift(a, b, /)': two(Op.SHR),
  'lt(a, b, /)': two(Op.LT), 'le(a, b, /)': two(Op.LE), 'gt(a, b, /)': two(Op.GT), 'ge(a, b, /)': two(Op.GE), 'eq(a, b, /)': (m: Runner, a: Value, b: Value) => equal(m, a, b), 'ne(a, b, /)': (m: Runner, a: Value, b: Value) => !equal(m, a, b),
  'not_(a, /)': (m: Runner, a: Value) => !m.truth(a), 'truth(a, /)': (m: Runner, a: Value) => m.truth(a), 'is_(a, b, /)': (_: Runner, a: Value, b: Value) => a === b,
  'getitem(a, b, /)': (m: Runner, a: Value, b: Value) => getItem(m, a, b),
}, `
def neg(a): return -a
def pos(a): return +a
def inv(a): return ~a
invert = inv
def abs(a): return a if a >= 0 else -a
def contains(a, b): return b in a
def concat(a, b): return a + b
def setitem(a, b, c): a[b] = c
def delitem(a, b): del a[b]
def itemgetter(item, /, *items):
    if not items:
        return lambda obj: obj[item]
    items = (item,) + items
    return lambda obj: tuple(obj[i] for i in items)
def _part(obj, path):
    for name in path.split('.'):
        obj = getattr(obj, name)
    return obj
def attrgetter(attr, /, *attrs):
    if not attrs:
        return lambda obj: _part(obj, attr)
    attrs = (attr,) + attrs
    return lambda obj: tuple(_part(obj, a) for a in attrs)
def methodcaller(name, /, *args, **named):
    return lambda obj: getattr(obj, name)(*args, **named)
`);

computer('heapq', {}, `
def heappush(heap, item):
    heap.append(item)
    _up(heap, len(heap) - 1)
def _up(heap, i):
    x = heap[i]
    while i > 0:
        above = (i - 1) >> 1
        if not x < heap[above]:
            break
        heap[i] = heap[above]
        i = above
    heap[i] = x
def _down(heap, i):
    n, x = len(heap), heap[i]
    while 2 * i + 1 < n:
        c = 2 * i + 1
        if c + 1 < n and heap[c + 1] < heap[c]:
            c += 1
        if not heap[c] < x:
            break
        heap[i] = heap[c]
        i = c
    heap[i] = x
def heappop(heap):
    last = heap.pop()
    if heap:
        first, heap[0] = heap[0], last
        _down(heap, 0)
        return first
    return last
def heapify(heap):
    for i in range(len(heap) // 2 - 1, -1, -1):
        _down(heap, i)
def heappushpop(heap, item):
    if heap and heap[0] < item:
        item, heap[0] = heap[0], item
        _down(heap, 0)
    return item
def heapreplace(heap, item):
    first, heap[0] = heap[0], item
    _down(heap, 0)
    return first
def nlargest(n, iterable, key=None):
    return sorted(iterable, key=key, reverse=True)[:n]
def nsmallest(n, iterable, key=None):
    return sorted(iterable, key=key)[:n]
def merge(*iterables, key=None, reverse=False):
    return iter(sorted([x for it in iterables for x in it], key=key, reverse=reverse))
`);
computer('bisect', {}, `
def bisect_right(a, x, lo=0, hi=None, *, key=None):
    hi = len(a) if hi is None else hi
    while lo < hi:
        mid = (lo + hi) // 2
        if x < (a[mid] if key is None else key(a[mid])):
            hi = mid
        else:
            lo = mid + 1
    return lo
def bisect_left(a, x, lo=0, hi=None, *, key=None):
    hi = len(a) if hi is None else hi
    while lo < hi:
        mid = (lo + hi) // 2
        if (a[mid] if key is None else key(a[mid])) < x:
            lo = mid + 1
        else:
            hi = mid
    return lo
bisect = bisect_right
def insort_right(a, x, lo=0, hi=None, *, key=None):
    a.insert(bisect_right(a, x if key is None else key(x), lo, hi, key=key), x)
def insort_left(a, x, lo=0, hi=None, *, key=None):
    a.insert(bisect_left(a, x if key is None else key(x), lo, hi, key=key), x)
insort = insort_right
`);

/** A copy of its own, and with `deep` also of all that is in it. */
function* copied(m: Runner, v: Value, deep: Map<object, Value> | undefined): Steps {
  if (v === null || typeof v !== 'object') return v;
  const there = deep?.get(v);
  if (there !== undefined) return there;
  const keep = <T extends Value>(x: T): T => (deep?.set(v as object, x), x);
  const go = deep ? (x: Value) => copied(m, x, deep) : undefined;
  if (Array.isArray(v)) {
    const out: Value[] = keep([]);
    for (const x of v as Value[]) out.push(go ? yield* go(x) : x);
    return out;
  }
  if (v instanceof Tuple) {
    if (!go) return v;
    const items: Value[] = [];
    for (const x of v.items) items.push(yield* go(x));
    return keep(items.every((x, i) => x === v.items[i]) ? v : new Tuple(items, v.cls));
  }
  if (v instanceof Dict) {
    const out = keep(new Dict(undefined, v.ordered));
    for (const [k, x] of [...v.map.values()]) out.set(k, go ? yield* go(x) : x);
    return out;
  }
  if (v instanceof V.PySet) return v.frozen ? v : keep(new V.PySet([...v.map.values()] as Value[]));
  if (v instanceof V.Bytes) return v.fixed ? v : keep(new V.Bytes(v.data.slice(), false));
  if (v instanceof V.NumberList) return keep(new V.NumberList(v.code, v.data.slice() as never));
  if (v instanceof Deque) {
    const out = keep(new Deque(v.cls, v.most));
    for (const x of v.list) out.list.push(go ? yield* go(x) : x);
    return out;
  }
  if (v instanceof Instance && v.constructor === Instance) {
    const own = m.method(v, deep ? '__deepcopy__' : '__copy__');
    if (own !== undefined) return keep(yield* call(own, ...(deep ? [new Dict()] : [])));
    if (v.cls.meta?.attrs.has('__iter__')) return v;
    const out = keep(new Instance(v.cls));
    if (v.native !== undefined) out.native = yield* copied(m, v.native, deep ?? new Map());
    for (const [k, x] of v.attrs) out.attrs.set(k, go ? yield* go(x) : x);
    return out;
  }
  // Functions, classes and modules are the same thing everywhere.
  if (v instanceof Instance || v instanceof V.Iter) raise(TYPE_ERROR, `cannot pickle '${typeOf(v).name}' object`);
  return v;
}
computer('copy', {
  *'copy(x)'(m: Runner, v: Value): Steps {
    return yield* copied(m, v, undefined);
  },
  *'deepcopy(x, memo=None)'(m: Runner, v: Value): Steps {
    return yield* copied(m, v, new Map());
  },
});

computer('contextlib', {}, `
class _Manager:
    def __init__(self, gen):
        self.gen = gen
    def __enter__(self):
        try:
            return next(self.gen)
        except StopIteration:
            raise RuntimeError("generator didn't yield") from None
    def __exit__(self, typ, value, traceback):
        if typ is None:
            try:
                next(self.gen)
            except StopIteration:
                return False
            raise RuntimeError("generator didn't stop")
        try:
            self.gen.throw(value)
        except StopIteration as e:
            return e is not value
        except BaseException as e:
            if e is value:
                return False
            raise
        raise RuntimeError("generator didn't stop after throw()")
    def __call__(self, func):
        def inner(*args, **named):
            with self:
                return func(*args, **named)
        return inner
def contextmanager(func):
    from functools import wraps
    @wraps(func)
    def helper(*args, **named):
        return _Manager(func(*args, **named))
    return helper
class suppress:
    def __init__(self, *exceptions):
        self._exceptions = exceptions
    def __enter__(self):
        pass
    def __exit__(self, typ, value, traceback):
        return typ is not None and issubclass(typ, self._exceptions)
class closing:
    def __init__(self, thing):
        self.thing = thing
    def __enter__(self):
        return self.thing
    def __exit__(self, *info):
        self.thing.close()
class nullcontext:
    def __init__(self, enter_result=None):
        self.enter_result = enter_result
    def __enter__(self):
        return self.enter_result
    def __exit__(self, *info):
        pass
class redirect_stdout:
    def __init__(self, new_target):
        self._new = new_target
    def __enter__(self):
        import sys
        self._old, sys.stdout = sys.stdout, self._new
        return self._new
    def __exit__(self, *info):
        import sys
        sys.stdout = self._old
`);
computer('array', { array: V.ARRAY, typecodes: 'bBuhHiIlLqQfd' });
