import { lineIn } from '../../files.ts';
import { hash } from '../builtins.ts';
import { Op } from '../code.ts';
import { andThen as then, call, Call, got, Later, type Steps } from '../later.ts';
import { attrs as entries, computer, func, kind, MISSING, text, type Table } from '../native.ts';
import { binary, compare, contains, delItem, equal, getItem, length, setItem } from '../operate.ts';
import { Gen, qualified, type Runner } from '../runner.ts';
import { format, repr, str } from '../show.ts';
import * as V from '../value.ts';
import { ATTRIBUTE_ERROR, bare, Bound, Class, Dict, era, Exc, Fn, hinted, Instance, isInt, Module, Native, OBJECT, OS_ERROR, raise, StaticMethod, SYSTEM_EXIT, Tuple, TYPE_ERROR, VALUE_ERROR, type Named, type Value } from '../value.ts';
import { EXCEPTION_GROUP, groupOf } from './errors.ts';

/** What classes, functions and objects have in Python 3: their documents and notes, dataclasses, Enum and ABC. */

/** Puts methods into a class of the language that only Python 3 has. */
export function more(cls: Class, table: Table): void {
  cls.more ??= new Map();
  for (const [k, v] of entries(table, true)) cls.more.set(k, v);
}

/** What `vars(obj)` and `obj.__dict__` give: whoever changes it changes the object. */
class Attributes extends Dict {
  private o: Instance | Fn | undefined;
  constructor(o: Instance | Fn) {
    super(o.attrs);
    this.o = o;
  }
  override set(k: Value, v: Value): void {
    super.set(k, v);
    if (this.o && typeof k === 'string') ((this.o as Fn).attrs ??= new Map()).set(k, v);
  }
  override delete(k: Value): boolean {
    this.o?.attrs?.delete(k as string);
    return super.delete(k);
  }
}

const homeOf = (m: Runner, o: Value): string => (o instanceof Fn ? o.module.name : o instanceof Class && typeof o.attrs.get('__module__') === 'string' ? (o.attrs.get('__module__') as string) : o instanceof Instance ? homeOf(m, o.cls) : 'builtins');

/** Attributes that MicroPython does not have. Undefined: Python 3 has none of this name either, or the runner knows it. */
function look(m: Runner, o: Value, name: string): Value | undefined {
  if (o instanceof Fn) {
    const own = o.attrs?.get(name);
    if (own !== undefined) return own;
    switch (name) {
      case '__doc__': return o.code.doc ?? null;
      case '__name__': return o.code.name;
      case '__qualname__': return qualified(o);
      case '__module__': return o.module.name;
      case '__dict__': return new Attributes(o);
      case '__annotations__': return new Dict();
      case '__defaults__': return o.defaults.length ? new Tuple(o.defaults) : null;
      case '__call__': return o;
    }
    return undefined;
  }
  if (o instanceof Bound) {
    if (name === '__self__') return o.self;
    if (name === '__func__') return o.fn;
    return o.fn instanceof Fn || o.fn instanceof Native ? m.look(o.fn, name) : undefined;
  }
  if (o instanceof Class) {
    if (name === '__doc__') return o.attrs.get('__doc__') ?? null;
    if (name === '__mro__') return new Tuple(o.order);
    if (name === '__module__') return homeOf(m, o);
    if (name === '__annotations__') return o.attrs.get(name) ?? new Dict();
    if (name === '__abstractmethods__') return new V.PySet(o.abstract ?? [], true);
    if (o.find(name) !== undefined) return undefined;
    if (name === 'mro') return func('mro()', () => [...o.order]);
    const v = o.meta?.find(name);
    return v === undefined ? undefined : v instanceof V.Field ? v.get(m, o as never) : new Bound(o, v);
  }
  if (o instanceof Exc) {
    if (name === '__cause__') return o.cause ?? null;
    if (name === '__context__') return o.context ?? null;
    if (name === '__suppress_context__') return o.cause !== undefined;
    if (name === '__traceback__') return new Trace(TRACE, o);
    if (o.cls.is(OS_ERROR)) {
      if (name === 'errno') return o.args.length > 1 ? o.args[0] : null;
      if (name === 'strerror') return o.args[1] ?? null;
      if (name === 'filename') return o.args[2] ?? null;
    }
    if (o.cls.is(EXCEPTION_GROUP) && (name === 'message' || name === 'exceptions')) return name === 'message' ? (o.args[0] ?? null) : new Tuple(groupOf(o));
    if (o.cls.is(SYSTEM_EXIT) && name === 'code') return o.args.length > 1 ? new Tuple(o.args) : (o.args[0] ?? null);
    if (o.cls.is(V.IMPORT_ERROR) && (name === 'msg' || name === 'name')) return name === 'msg' ? (o.args[0] ?? null) : (o.of instanceof Module ? o.of.name : /^No module named '([^']*)'/.exec(str(o.args[0]))?.[1] ?? null);
  }
  if (name === '__dict__' && o instanceof Instance) return new Attributes(o);
  if (name === '__doc__') return null;
  if (name === '__module__') return o instanceof Instance ? homeOf(m, o) : undefined;
  if (name === '__name__' && o instanceof Gen) return o.name;
  if (name === '__self__' && o instanceof Native) return null;
  return undefined;
}

/** The places where an exception went through, for the module traceback. */
export class Trace extends Instance {
  readonly exc: Exc;
  constructor(cls: Class, exc: Exc) {
    super(cls);
    this.exc = exc;
  }
}
export const TRACE = kind('traceback', undefined, { tb_lineno: new V.Field((_, self: Trace) => lineIn(self.exc.trace.at(-1)?.spot.line ?? 1)), tb_next: null });

// ---- object and type

const underneath = function* (m: Runner, cls: Class, args: Value[], named: Named): Steps {
  const { native } = cls;
  if (cls.is(V.BASE_EXCEPTION)) return new Exc(cls, args);
  const o = new Instance(cls);
  if (native) o.native = yield* got(native.make!(m, native, args, named));
  return o;
};
more(OBJECT, {
  // `super().__new__(cls)` in a class that makes only one object, or a number with a method of its own.
  'static __new__(cls, *args, **named)': (m: Runner, cls: Value, args: Value[], named: Named) => {
    if (!(cls instanceof Class)) return raise(TYPE_ERROR, `object.__new__(X): X is not a type object (${V.typeOf(cls).name})`);
    return cls.native ? new Later(underneath(m, cls, args, named)) : cls.is(V.BASE_EXCEPTION) ? new Exc(cls, args) : new Instance(cls);
  },
  '__setattr__(name, value, /)': (m: Runner, self: Value, name: Value, v: Value) => m.setAttr(self, text(name), v, true),
  '__getattribute__(name, /)': (m: Runner, self: Value, name: Value) => m.attr(self, text(name)),
  '__delattr__(name, /)': (m: Runner, self: Value, name: Value) => m.delAttr(self, text(name)),
  '__format__(spec, /)': (_: Runner, self: Value, spec: Value) => format(self, text(spec)),
  '__sizeof__()': () => 48,
});
// These would take the place of a method of the program when they stood in the class, so they are found only by name.
const PLAIN = entries(
  {
    // `list.__repr__(self)` in a class made from list means the list, or the method of the program would call itself for ever.
    '__repr__()': (_: Runner, self: Value) => era.repr(V.bare(self)) ?? repr(V.bare(self)),
    '__str__()': (_: Runner, self: Value) => str(V.bare(self)),
    '__eq__(other, /)': (m: Runner, self: Value, other: Value) => ((self = V.bare(self)) instanceof Instance ? self === other || V.NOT_IMPLEMENTED : equal(m, self, other)),
    '__ne__(other, /)': (m: Runner, self: Value, other: Value) => !equal(m, V.bare(self), other),
    '__hash__()': (_: Runner, self: Value) => ((self = V.bare(self)) instanceof Instance ? V.idOf(self) >> 4 : hash(self)),
    '__init_subclass__(**named)': (_: Runner, _self: Value, named: Named) => (named.size ? raise(TYPE_ERROR, '__init_subclass__() takes no keyword arguments') : null),
  },
  true,
);

/** What a list, a text or a dict has besides, for `super().__setitem__(key, value)` in a class made from one of them. */
const BOX = entries(
  {
    '__len__()': (m: Runner, self: Value) => length(m, V.bare(self)),
    '__iter__()': (m: Runner, self: Value) => m.iterate(V.bare(self)),
    '__contains__(value, /)': (m: Runner, self: Value, v: Value) => contains(m, V.bare(self), v),
    '__getitem__(key, /)': (m: Runner, self: Value, key: Value) => getItem(m, V.bare(self), key),
    '__setitem__(key, value, /)': (m: Runner, self: Value, key: Value, v: Value) => setItem(m, V.bare(self), key, v),
    '__delitem__(key, /)': (m: Runner, self: Value, key: Value) => delItem(m, V.bare(self), key),
  },
  true,
);

/** `super().__add__(other)` in a class made from a number, a text or a list. */
const SUMS = entries(
  Object.fromEntries(([['add', Op.ADD], ['sub', Op.SUB], ['mul', Op.MUL], ['truediv', Op.DIV], ['floordiv', Op.FLOOR], ['mod', Op.MOD], ['pow', Op.POW], ['and', Op.AND], ['or', Op.OR], ['xor', Op.XOR], ['lt', Op.LT], ['le', Op.LE], ['gt', Op.GT], ['ge', Op.GE]] as const).map(([name, op]) => [
    `__${name}__(value, /)`,
    (m: Runner, self: Value, v: Value) => (op >= Op.LT ? compare(m, op, V.bare(self), V.bare(v)) : binary(m, op, false, V.bare(self), V.bare(v))),
  ])),
  true,
);
const SUMMED = new Set([V.INT, V.FLOAT, V.STR, V.LIST, V.TUPLE, V.BYTES]);

// ---- finishing a class

const isAbstract = (v: Value): boolean => (v instanceof Fn ? v.attrs?.get('__isabstractmethod__') === true : v instanceof V.Property ? isAbstract(v.get) || isAbstract(v.set) : v instanceof StaticMethod || v instanceof V.ClassMethod ? isAbstract(v.fn) : false);

function grow(m: Runner, cls: Class, named: Named): Value {
  const meta = named.get('metaclass');
  named.delete('metaclass');
  if (meta === ABC_META || meta === ENUM_META) cls.meta = meta as Class;
  else if (meta !== undefined && meta !== V.TYPE) hinted(TYPE_ERROR, 'Kendi yazdığın bir metaclass Coff\'ta çalışmaz. Çoğu iş __init_subclass__ ya da bir süsleyici (@) ile de yapılır.', 'A metaclass of your own does not work in Coff. Most things can be done with __init_subclass__ or a decorator (@) instead.', 'metaclasses are not supported');
  if (!cls.attrs.has('__module__')) cls.attrs.set('__module__', m.here.name);
  if (cls.meta === ABC_META) {
    const names = new Set([...cls.bases.flatMap((b) => b.abstract ?? []), ...[...cls.attrs].filter(([, v]) => isAbstract(v)).map(([k]) => k)]);
    const left = [...names].filter((n) => isAbstract(cls.find(n)));
    if (left.length) cls.abstract = left.sort();
  }
  if (cls.bases.includes(NAMED_TUPLE)) return named_(m, cls);
  if (cls.bases.includes(TYPED_DICT)) return V.DICT;
  return new Later(finish(m, cls, named));
}
function* finish(m: Runner, cls: Class, named: Named): Steps {
  for (const [name, v] of [...cls.attrs]) {
    const f = v instanceof Instance ? m.method(v, '__set_name__') : undefined;
    if (f !== undefined) yield* call(f, cls, name);
  }
  if (cls.meta === ENUM_META) yield* members(m, cls);
  const hook = cls.after(cls, '__init_subclass__');
  const f = hook instanceof V.ClassMethod ? hook.fn : hook;
  if (f !== undefined) yield new Call(f, [cls], named);
  else if (named.size) raise(TYPE_ERROR, `${cls.name}.__init_subclass__() takes no keyword arguments`);
  return cls;
}

// ---- abc

export const ABC_META = kind('ABCMeta', undefined, {}, V.TYPE);
export const ABC = new Class('ABC', [OBJECT], new Map<string, Value>([['__module__', 'abc']]));
ABC.meta = ABC_META;
computer('abc', {
  ABC,
  ABCMeta: ABC_META,
  'abstractmethod(fn, /)': (_: Runner, fn: Value) => {
    if (fn instanceof Fn) (fn.attrs ??= new Map()).set('__isabstractmethod__', true);
    return fn;
  },
});

// ---- enum

class Member extends Instance {
  declare readonly attrs: Map<string, Value>;
}
const listOf = (cls: Value): Member[] => [...((cls as Class).attrs.get('_member_map_') as Dict | undefined)?.values() ?? []] as Member[];
/** Two names for the same value are one member. */
const all = (cls: Value): Member[] => [...new Set(listOf(cls))].filter((x) => !(cls as Class).is(FLAG) || single(x.attrs.get('_value_')));
const single = (v: Value): boolean => !isInt(v) || (BigInt(v as number) > 0n && (BigInt(v as number) & (BigInt(v as number) - 1n)) === 0n);
const valueOf = (o: Value): Value => (o instanceof Member ? o.attrs.get('_value_') : o);

/** `Color(2)`: the member with this value. */
function byValue(m: Runner, cls: Class, v: Value): Value {
  if (v instanceof Member && v.cls === cls) return v;
  const found = listOf(cls).find((x) => equal(m, valueOf(x), v));
  if (found) return found;
  if (cls.is(FLAG) && isInt(v)) return made(cls, undefined, v);
  const other = cls.find('_missing_');
  const wrong = (): never => raise(VALUE_ERROR, `${repr(v)} is not a valid ${cls.name}`);
  if (other === undefined) return wrong();
  return then(new Later(call(other instanceof V.ClassMethod ? other.fn : other, cls, v)), (r) => (r instanceof Member ? r : wrong()));
}
function made(cls: Class, name: string | undefined, v: Value): Member {
  const parts = name === undefined ? listOf(cls).filter((x) => single(valueOf(x)) && (BigInt(valueOf(x) as number) & BigInt(v as number)) !== 0n) : [];
  const o = new Member(cls);
  const called = name ?? (parts.map((x) => x.attrs.get('_name_')).join('|') || null);
  for (const [k, x] of [['_name_', called], ['name', called], ['_value_', v], ['value', v]] as const) o.attrs.set(k, x);
  if (cls.native) o.native = v;
  return o;
}
/** Turns `RED = 1` in the body of the class into a member. */
function* members(m: Runner, cls: Class): Steps {
  const map = new Dict();
  let last: Value;
  for (const [name, given] of [...cls.attrs]) {
    if (/^_.*_$|^__/.test(name) || given instanceof Fn || given instanceof Native || given instanceof V.Property || given instanceof StaticMethod || given instanceof V.ClassMethod || given instanceof Class) continue;
    let v = given;
    if (given instanceof Instance && given.cls === AUTO) {
      const n = last === undefined ? 0n : BigInt(last as number);
      v = cls.is(V.STR) ? name.toLowerCase() : cls.is(FLAG) ? V.small(n <= 0n ? 1n : 1n << BigInt(n.toString(2).length)) : V.small(n + 1n);
    }
    if (isInt(v)) last = v;
    if (cls.native === V.STR && typeof v !== 'string') raise(TYPE_ERROR, `${repr(v)} is not a string`);
    if (map.has(name)) raise(TYPE_ERROR, `'${name}' already defined as ${repr(valueOf(map.get(name)))}`);
    const twin = ([...map.values()] as Member[]).find((x) => equal(m, valueOf(x), v));
    const o = twin ?? made(cls, name, v);
    const init = twin ? undefined : cls.find('__init__');
    if (init instanceof Fn) yield new Call(init, [o, ...(v instanceof Tuple ? v.items : [v])]);
    map.set(name, o);
    cls.attrs.set(name, o);
    cls.attrs.set('_member_map_', map);
  }
  return null;
}
const ENUM_META = kind(
  'EnumType',
  undefined,
  {
    '__iter__()': (m: Runner, cls: Class) => m.iterate(all(cls)),
    '__reversed__()': (m: Runner, cls: Class) => m.iterate(all(cls).reverse()),
    '__len__()': (_: Runner, cls: Class) => all(cls).length,
    '__contains__(value, /)': (m: Runner, cls: Class, v: Value) => (v instanceof Member ? v.cls === cls : listOf(cls).some((x) => equal(m, valueOf(x), v))),
    '__getitem__(name, /)': (_: Runner, cls: Class, name: Value) => (cls.attrs.get('_member_map_') as Dict | undefined)?.get(name) ?? raise(V.KEY_ERROR, name),
    __members__: new V.Field((_, cls: Class) => new Dict(((cls.attrs.get('_member_map_') as Dict | undefined) ?? new Dict()).map.values())),
    /** `Color(1)`, or `Enum('Color', 'RED GREEN')`, which makes a class. */
    '__call__(value, names=None, *, start=1)': (m: Runner, cls: Class, v: Value, names: Value, start: Value) => {
      if (listOf(cls).length) return byValue(m, cls, v);
      const list = typeof names === 'string' ? names.replaceAll(',', ' ').split(/\s+/).filter(Boolean) : names instanceof Dict ? names.pairs() : (m.items(names) ?? raise(TYPE_ERROR, `${cls.name}.__call__() missing 1 required positional argument: 'names'`));
      return m.type(text(v), [cls], new Map(list.map((x, i) => (x instanceof Tuple ? [str(x.items[0]), x.items[1]] : [str(x), Number(start) + i]))));
    },
  },
  V.TYPE,
);
const AUTO = kind('auto()', (_: Runner, cls: Class) => new Instance(cls));
const ENUM = new Class('Enum', [OBJECT], entries({
  __module__: 'enum',
  '__repr__()': (_: Runner, self: Value) => (self instanceof Member ? `<${self.cls.name}${self.attrs.get('_name_') === null ? '' : `.${str(self.attrs.get('_name_'))}`}: ${repr(valueOf(self))}>` : ''),
  '__str__()': (_: Runner, self: Value) => (self instanceof Member ? `${self.cls.name}.${str(self.attrs.get('_name_'))}` : str(self)),
  '__format__(spec, /)': (_: Runner, self: Value, spec: Value) => format(str(self), text(spec)),
  '__hash__()': (_: Runner, self: Value) => V.idOf(self as object),
}, true));
ENUM.meta = ENUM_META;
/** Members that are numbers or texts at the same time show themselves as such. */
const plain = entries({ '__str__()': (_: Runner, self: Value) => str(bare(self)), '__format__(spec, /)': (_: Runner, self: Value, spec: Value) => format(bare(self), text(spec)) }, true);
const INT_ENUM = new Class('IntEnum', [V.INT, ENUM], new Map([['__module__', 'enum'], ...plain]));
const STR_ENUM = new Class('StrEnum', [V.STR, ENUM], new Map([['__module__', 'enum'], ...plain]));
const bits = (go: (a: bigint, b: bigint) => bigint) => (m: Runner, self: Value, other: Value) => {
  const cls = V.typeOf(self);
  return V.typeOf(other) === cls || (cls.native && isInt(other)) ? byValue(m, cls, V.small(go(BigInt(valueOf(self) as number), BigInt(valueOf(other) as number)))) : V.NOT_IMPLEMENTED;
};
const FLAG: Class = new Class('Flag', [ENUM], entries({
  __module__: 'enum',
  '__or__(other, /)': bits((a, b) => a | b),
  '__and__(other, /)': bits((a, b) => a & b),
  '__xor__(other, /)': bits((a, b) => a ^ b),
  '__invert__()': (m: Runner, self: Value) => byValue(m, V.typeOf(self), V.small(all(V.typeOf(self)).reduce((sum, x) => sum | BigInt(valueOf(x) as number), 0n) & ~BigInt(valueOf(self) as number))),
  '__bool__()': (_: Runner, self: Value) => valueOf(self) !== 0,
  '__contains__(other, /)': (_: Runner, self: Value, other: Value) => (BigInt(valueOf(self) as number) & BigInt(valueOf(other) as number)) === BigInt(valueOf(other) as number),
}, true));
const INT_FLAG = new Class('IntFlag', [V.INT, FLAG], new Map([['__module__', 'enum'], ...plain]));
for (const c of [INT_ENUM, STR_ENUM, FLAG, INT_FLAG]) c.meta = ENUM_META;
computer('enum', {
  Enum: ENUM, IntEnum: INT_ENUM, StrEnum: STR_ENUM, Flag: FLAG, IntFlag: INT_FLAG, auto: AUTO, EnumMeta: ENUM_META, EnumType: ENUM_META,
  'unique(cls, /)': (_: Runner, cls: Value) => {
    const map = (cls as Class).attrs.get('_member_map_') as Dict;
    const twins = [...map.map.values()].filter(([k, v]) => (v as Member).attrs.get('_name_') !== k).map(([k, v]) => `${str(k)} -> ${str((v as Member).attrs.get('_name_'))}`);
    return twins.length ? raise(VALUE_ERROR, `duplicate values found in <enum '${(cls as Class).name}'>: ${twins.join(', ')}`) : cls;
  },
});

// ---- dataclasses

class Place extends Instance {
  readonly name: string = '';
  type: Value = null;
  init: Value;
  factory: Value;
  readonly inInit: boolean;
  readonly inRepr: boolean;
  readonly inCompare: boolean;
  late: boolean | undefined;
  constructor(cls: Class, init: Value, factory: Value, inInit: boolean, inRepr: boolean, inCompare: boolean, late: boolean | undefined) {
    super(cls);
    this.init = init;
    this.factory = factory;
    this.inInit = inInit;
    this.inRepr = inRepr;
    this.inCompare = inCompare;
    this.late = late;
  }
}
const NOTHING = new Instance(new Class('_MISSING_TYPE', [OBJECT]));
const PLACE = kind('Field', undefined, {
  name: new V.Field((_, self: Place) => self.name),
  type: new V.Field((_, self: Place) => self.type),
  default: new V.Field((_, self: Place) => (self.init === MISSING ? NOTHING : self.init)),
  default_factory: new V.Field((_, self: Place) => (self.factory === MISSING ? NOTHING : self.factory)),
});
const KW_ONLY = new Instance(new Class('_KW_ONLY_TYPE', [OBJECT]));
const FROZEN = new Class('FrozenInstanceError', [ATTRIBUTE_ERROR], new Map<string, Value>([['__module__', 'dataclasses']]));
const placesOf = (cls: Class): Map<string, Place> => (cls.find('__dataclass_fields__') as { map: Map<string, Place> } | undefined)?.map ?? new Map<string, Place>();
class Places {
  readonly map: Map<string, Place>;
  constructor(map: Map<string, Place>) {
    this.map = map;
  }
}
const own = (m: Runner, o: Value, names: readonly Place[]): Tuple => new Tuple(names.map((p) => m.look(o, p.name) ?? null));

function dataclass(_: Runner, cls: Value, o: { init: boolean; repr: boolean; eq: boolean; order: boolean; hash: boolean; frozen: boolean; late: boolean }): Value {
  if (!(cls instanceof Class)) return raise(TYPE_ERROR, 'dataclass() should be called on a class');
  const map = new Map<string, Place>();
  for (const base of [...cls.order.slice(1)].reverse()) for (const [k, p] of (base.attrs.get('__dataclass_fields__') as Places | undefined)?.map ?? []) map.set(k, p);
  let late = o.late;
  for (const [key, type] of (cls.attrs.get('__annotations__') as Dict | undefined)?.map.values() ?? []) {
    const name = str(key);
    if (type === KW_ONLY) {
      late = true;
      continue;
    }
    if (/ClassVar/.test(typeof type === 'string' ? type : V.typeOf(type).name)) continue;
    const given = cls.attrs.get(name);
    if (Array.isArray(given) || given instanceof Dict || given instanceof V.PySet) hinted(VALUE_ERROR, `${name} için bir liste ya da sözlük doğrudan yazılmaz, çünkü bütün nesneler aynı listeyi kullanırdı. Şöyle yaz: ${name}: ${V.typeOf(given).name} = field(default_factory=${V.typeOf(given).name})`, `A list or a dictionary cannot stand there for ${name}, because all objects would share it. Write: ${name}: ${V.typeOf(given).name} = field(default_factory=${V.typeOf(given).name})`, `mutable default <class '${V.typeOf(given).name}'> for field ${name} is not allowed: use default_factory`);
    const p = given instanceof Place ? given : new Place(PLACE, given ?? MISSING, MISSING, true, true, true, undefined);
    Object.assign(p, { name, type });
    p.late ??= late;
    map.set(name, p);
    if (given instanceof Place) {
      if (p.init === MISSING) cls.attrs.delete(name);
      else cls.attrs.set(name, p.init);
    }
  }
  const list = [...map.values()];
  cls.attrs.set('__dataclass_fields__', new Places(map));
  const early = list.filter((p) => p.inInit && !p.late);
  const optional = early.findIndex((p) => p.init !== MISSING || p.factory !== MISSING);
  const wrong = optional < 0 ? undefined : early.slice(optional).find((p) => p.init === MISSING && p.factory === MISSING);
  if (wrong) hinted(TYPE_ERROR, `${wrong.name} alanının varsayılan değeri yok ama ondan önceki ${early[optional]!.name} alanının var. Değeri olmayan alanlar önce yazılır.`, `The field ${wrong.name} has no value of its own, but ${early[optional]!.name} in front of it has one. Fields without a value come first.`, `non-default argument '${wrong.name}' follows default argument '${early[optional]!.name}'`);
  if (!cls.attrs.has('__match_args__')) cls.attrs.set('__match_args__', new Tuple(early.map((p) => p.name)));

  const taken = [...early, ...list.filter((p) => p.inInit && p.late)];
  const self = { name: 'self', needed: true };
  const params = [self, ...taken.map((p) => (p.init === MISSING && p.factory === MISSING ? { name: p.name, needed: true } : { name: p.name, needed: false, init: p.init }))];
  if (o.init) {
    cls.attrs.set('__init__', func({ name: `${cls.name}.__init__`, params, positional: 1 + early.length, unnamed: 1, more: false, moreNamed: false, text: cls.name }, function* (m: Runner, self: Value, ...values: Value[]): Steps {
      for (const [i, p] of taken.entries()) yield* got(m.setAttr(self, p.name, values[i] === MISSING ? yield* call(p.factory) : values[i], true));
      for (const p of list) if (!p.inInit && p.factory !== MISSING) yield* got(m.setAttr(self, p.name, yield* call(p.factory), true));
      const behind = m.method(self as Instance, '__post_init__');
      if (behind !== undefined) yield* call(behind);
      return null;
    }));
  }
  const add = (table: Table, over = false): void => {
    for (const [k, v] of entries(table, true)) if (over || !cls.attrs.has(k)) cls.attrs.set(k, v);
  };
  if (o.repr) add({ '__repr__()': (m: Runner, self: Value) => `${V.typeOf(self).name}(${list.filter((p) => p.inRepr).map((p) => `${p.name}=${repr(m.look(self, p.name))}`).join(', ')})` });
  const seen = list.filter((p) => p.inCompare);
  const by = (op: number) => (m: Runner, self: Value, other: Value) => (V.typeOf(self) === V.typeOf(other) ? compare(m, op, own(m, self, seen), own(m, other, seen)) : V.NOT_IMPLEMENTED);
  const hashes = cls.attrs.has('__eq__');
  if (o.eq) add({ '__eq__(other, /)': by(Op.EQ) });
  if (o.order) add({ '__lt__(other, /)': by(Op.LT), '__le__(other, /)': by(Op.LE), '__gt__(other, /)': by(Op.GT), '__ge__(other, /)': by(Op.GE) });
  if (o.hash || (o.eq && o.frozen && !hashes)) add({ '__hash__()': (m: Runner, self: Value) => V.idOf(m.keep(`hash ${String(V.keyOf(own(m, self, seen)))}`, () => ({}))) });
  if (o.frozen) {
    const no = (word: string) => (_: Runner, _self: Value, name: Value) => hinted(FROZEN, `Bu nesne frozen=True ile yapıldı, ${str(name)} artık değişmez. Yeni bir nesne için replace(...) kullanılır.`, `This object was made with frozen=True, so ${str(name)} does not change any more. Use replace(...) for a new one.`, `cannot ${word} field ${repr(name)}`);
    add({ '__setattr__(name, value, /)': no('assign to'), '__delattr__(name, /)': no('delete') });
  }
  return cls;
}
/** Turns an object and everything in it into dicts or tuples. */
function flat(m: Runner, v: Value, rows: boolean, first = true): Value {
  if (v instanceof Instance && !(v instanceof Exc) && placesOf(v.cls).size) {
    const list = [...placesOf(v.cls).values()].map((p) => [p.name, flat(m, m.look(v, p.name), rows, false)] as const);
    return rows ? new Tuple(list.map(([, x]) => x)) : new Dict(list);
  }
  if (first) raise(TYPE_ERROR, `${rows ? 'astuple' : 'asdict'}() should be called on dataclass instances`);
  if (Array.isArray(v)) return v.map((x) => flat(m, x, rows, false));
  if (v instanceof Tuple) return new Tuple(v.items.map((x) => flat(m, x, rows, false)), v.cls);
  if (v instanceof Dict) return new Dict([...v.map.values()].map(([k, x]) => [k, flat(m, x, rows, false)] as const));
  return v;
}
computer('dataclasses', {
  MISSING: NOTHING, KW_ONLY, FrozenInstanceError: FROZEN, Field: PLACE,
  'dataclass(cls=None, /, *, init=True, repr=True, eq=True, order=False, unsafe_hash=False, frozen=False, match_args=True, kw_only=False, slots=False, weakref_slot=False)': (m: Runner, cls: Value, init: Value, shows: Value, eq: Value, order: Value, hash: Value, frozen: Value, _args: Value, late: Value) => {
    const o = { init: m.truth(init), repr: m.truth(shows), eq: m.truth(eq), order: m.truth(order), hash: m.truth(hash), frozen: m.truth(frozen), late: m.truth(late) };
    return cls === null ? func('wrap(cls, /)', (m: Runner, c: Value) => dataclass(m, c, o)) : dataclass(m, cls, o);
  },
  'field(*, default=..., default_factory=..., init=True, repr=True, hash=None, compare=True, metadata=None, kw_only=None)': (m: Runner, init: Value, factory: Value, inInit: Value, inRepr: Value, _hash: Value, compares: Value, _data: Value, late: Value) => {
    if (init !== MISSING && factory !== MISSING) raise(VALUE_ERROR, 'cannot specify both default and default_factory');
    return new Place(PLACE, init, factory, m.truth(inInit), m.truth(inRepr), m.truth(compares), late === null ? undefined : m.truth(late));
  },
  'fields(object, /)': (_: Runner, o: Value) => {
    const cls = o instanceof Class ? o : V.typeOf(o);
    return cls.find('__dataclass_fields__') === undefined ? raise(TYPE_ERROR, 'must be called with a dataclass type or instance') : new Tuple([...placesOf(cls).values()]);
  },
  'asdict(object, /, *, dict_factory=None)': (m: Runner, o: Value) => flat(m, o, false),
  'astuple(object, /, *, tuple_factory=None)': (m: Runner, o: Value) => flat(m, o, true),
  'is_dataclass(object, /)': (_: Runner, o: Value) => (o instanceof Class ? o : V.typeOf(o)).find('__dataclass_fields__') !== undefined,
  *'replace(object, /, **changes)'(m: Runner, o: Value, changes: Named): Steps {
    const cls = V.typeOf(o);
    const named = new Map([...placesOf(cls).values()].filter((p) => p.inInit).map((p) => [p.name, changes.get(p.name) ?? m.look(o, p.name)]));
    for (const [k, v] of changes) named.set(k, v);
    return yield new Call(cls, [], named);
  },
});

// ---- typing: hints do nothing while the program runs

const HINT: Class = kind('_SpecialForm', undefined, {
  '__getitem__(of, /)': (_: Runner, self: Value) => self,
  '__or__(other, /)': (_: Runner, self: Value) => self,
  '__ror__(other, /)': (_: Runner, self: Value) => self,
  '__call__(*args, **named)': (_: Runner, self: Value) => self,
});
const hint = (name: string): Instance => {
  const o = new Instance(name === 'ClassVar' ? new Class('ClassVar', [HINT]) : HINT);
  o.attrs.set('__name__', name);
  return o;
};
const NAMED_TUPLE = new Class('NamedTuple', [OBJECT]);
const TYPED_DICT = new Class('TypedDict', [OBJECT]);
/** `class Point(NamedTuple):` with a hint for every place. */
function named_(m: Runner, cls: Class): Value {
  const names = ((cls.attrs.get('__annotations__') as Dict | undefined)?.keys() ?? []).map(str);
  return then(m.import('collections'), (mod) => then(new Later((function* () {
    const inits = names.map((n) => cls.attrs.get(n)).filter((v) => v !== undefined);
    return yield new Call((mod as Module).get('namedtuple'), [cls.name, names], new Map<string, Value>(inits.length ? [['defaults', inits]] : []));
  })()), (made) => {
    for (const [k, v] of cls.attrs) if (!names.includes(k) && k !== '__annotations__') (made as Class).attrs.set(k, v);
    return made;
  }));
}
const generic = (name: string): Class => new Class(name, [OBJECT]);
computer('typing', {
  ...Object.fromEntries('Any Union Optional Callable Iterable Iterator Sequence MutableSequence Mapping MutableMapping Generator Awaitable Coroutine AsyncIterator Collection Container Hashable Sized Literal ClassVar Final NoReturn Never Annotated Self TextIO BinaryIO IO Type Concatenate TypeAlias TypeGuard Required NotRequired SupportsInt SupportsFloat'.split(' ').map((n) => [n, hint(n)])),
  List: V.LIST, Dict: V.DICT, Set: V.SET, FrozenSet: V.FROZENSET, Tuple: V.TUPLE, Text: V.STR, NamedTuple: NAMED_TUPLE, TypedDict: TYPED_DICT, Generic: generic('Generic'), Protocol: generic('Protocol'), TYPE_CHECKING: false,
  'TypeVar(name, *constraints, bound=None, covariant=False, contravariant=False, default=None)': () => hint('TypeVar'),
  'ParamSpec(name)': () => hint('ParamSpec'),
  'NewType(name, of)': (_: Runner, _name: Value, of: Value) => of,
  'cast(type, value, /)': (_: Runner, _type: Value, v: Value) => v,
  'overload(fn, /)': (_: Runner, fn: Value) => fn,
  'final(fn, /)': (_: Runner, fn: Value) => fn,
  'override(fn, /)': (_: Runner, fn: Value) => fn,
  'runtime_checkable(cls, /)': (_: Runner, cls: Value) => cls,
  'get_type_hints(object, /)': (m: Runner, o: Value) => m.look(o, '__annotations__') ?? new Dict(),
});

/** `int | None` in a hint or for isinstance. */
const UNION: Class = new Class('UnionType', [OBJECT], entries({ '__repr__()': (_: Runner, self: Tuple) => self.items.map((c) => (c instanceof Class ? c.name : repr(c))).join(' | ') }, true));

const either = (a: Value, b: Value): Value | undefined => {
  const of = (v: Value): readonly Value[] | undefined => (v instanceof Class ? [v] : v === null ? [V.NONE] : v instanceof Tuple && v.cls === UNION ? v.items : undefined);
  const [x, y] = [of(a), of(b)];
  return x && y && !(a === null && b === null) ? new Tuple([...new Set([...x, ...y])], UNION) : undefined;
};

const HOLDERS = new Set([V.LIST, V.DICT, V.STR, V.TUPLE, V.SET, V.BYTES, V.BYTEARRAY, V.ORDERED_DICT]);
/** Names that every object has, for those who ask for them. */
const looking = (m: Runner, o: Value, name: string): Value | undefined => {
  const v = look(m, o, name);
  if (v !== undefined || o instanceof Module) return v;
  const f = PLAIN.get(name) ?? (SUMS.has(name) && SUMMED.has(o instanceof Class ? o : V.typeOf(o)) ? SUMS.get(name) : BOX.has(name) && (o instanceof Class ? HOLDERS.has(o) : m.items(o)) ? BOX.get(name) : undefined);
  if (f === undefined) return undefined;
  return o instanceof Class ? (o.find(name) === undefined ? f : undefined) : V.typeOf(o).find(name) === undefined ? new Bound(o, f) : undefined;
};
Object.assign(era, { look: looking, grow, either });
