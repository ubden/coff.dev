import { exactly, long } from '../exact.ts';
import { Ref, TWIN, type Machine, type Twin } from '../machine.ts';
import { AVR, isNum, placed, sizeOf, tailOf, typeName, WIDE, type Num, type Struct, type Type } from '../types.ts';

const wideOf = (m: Machine): boolean => m.world.chip.kind !== 'avr';

/** The fields of a struct with their places in memory. */
function layout(t: Struct, wide: boolean): { at: number; bit: number; type: Type }[] {
  const all = wide ? layouts.wide : layouts.narrow;
  let found = all.get(t);
  if (!found) {
    const { spots } = placed(t, wide ? WIDE : AVR);
    all.set(t, (found = t.fields.map(({ type }, i) => ({ ...spots[i]!, type }))));
  }
  return found;
}
const layouts = { wide: new WeakMap<Struct, ReturnType<typeof layout>>(), narrow: new WeakMap<Struct, ReturnType<typeof layout>>() };
/** Unions are made of bytes already. */
const lies = new WeakMap<object, Uint8Array>();

/** A field that has only some bits of its number. */
function putBits(bytes: DataView, at: number, v: number, t: Num, bit: number): void {
  const whole: Num = { ...t, signed: false, name: '' };
  if (t.size === 2) {
    const all = ((1 << t.bits!) - 1) << bit;
    return bytes.setUint16(at, (bytes.getUint16(at, true) & ~all) | ((Math.trunc(v) << bit) & all), true);
  }
  const mask = ((1n << BigInt(t.bits!)) - 1n) << BigInt(bit);
  const old = BigInt(getNumber(bytes, at, whole));
  putNumber(bytes, at, Number((old & ~mask) | ((BigInt(Math.trunc(v)) << BigInt(bit)) & mask)), whole);
}
function getBits(bytes: DataView, at: number, t: Num, bit: number): number {
  const v = BigInt(getNumber(bytes, at, { ...t, signed: false, name: '' })) >> BigInt(bit);
  return Number(t.signed ? BigInt.asIntN(t.bits!, v) : BigInt.asUintN(t.bits!, v));
}
const isBits = (t: Type): t is Num => isNum(t) && t.bits !== undefined;

function putNumber(bytes: DataView, at: number, v: number, t: Num): void {
  if (t.float) return t.size === 8 ? bytes.setFloat64(at, v, true) : bytes.setFloat32(at, v, true);
  if (t.size === 8) return bytes.setBigInt64(at, exactly(v) ?? BigInt(Math.trunc(v)), true);
  for (let i = 0; i < t.size; i++) bytes.setUint8(at + i, (v >> (8 * i)) & 255);
}
function getNumber(bytes: DataView, at: number, t: Num): number {
  if (t.float) return t.size === 8 ? bytes.getFloat64(at, true) : bytes.getFloat32(at, true);
  if (t.size === 8) return long(t.signed ? bytes.getBigInt64(at, true) : bytes.getBigUint64(at, true));
  if (t.size === 4) return t.signed ? bytes.getInt32(at, true) : bytes.getUint32(at, true);
  if (t.size === 2) return t.signed ? bytes.getInt16(at, true) : bytes.getUint16(at, true);
  if (t.name === 'bool') return Number(bytes.getUint8(at) > 0);
  return t.signed ? bytes.getInt8(at) : bytes.getUint8(at);
}

/** A value of the program as the bytes that lie in the memory of its chip. */
function pack(m: Machine, bytes: DataView, at: number, v: unknown, t: Type): void {
  const wide = wideOf(m);
  if (isNum(t)) putNumber(bytes, at, v as number, t);
  else if (lies.has(v as object)) new Uint8Array(bytes.buffer, bytes.byteOffset + at).set(lies.get(v as object)!);
  else if (t.k === 'array') (v as unknown[]).forEach((x, i) => pack(m, bytes, at + i * sizeOf(t.of, wide ? WIDE : AVR), x, t.of));
  else if (t.k === 'struct') layout(t, wide).forEach((f, i) => (isBits(f.type) ? putBits(bytes, at + f.at, (v as number[])[i]!, f.type, f.bit) : pack(m, bytes, at + f.at, (v as unknown[])[i], f.type)));
  else unfit(m, t);
}
/** The other way round. Lists and structs are filled in where they are. */
function unpack(m: Machine, bytes: DataView, at: number, t: Type, into: unknown): unknown {
  const wide = wideOf(m);
  if (isNum(t)) return getNumber(bytes, at, t);
  const list = into as unknown[];
  if (t.k === 'array') list.forEach((x, i) => (list[i] = unpack(m, bytes, at + i * sizeOf(t.of, wide ? WIDE : AVR), t.of, x)));
  else if (t.k === 'struct') layout(t, wide).forEach((f, i) => (list[i] = isBits(f.type) ? getBits(bytes, at + f.at, f.type, f.bit) : unpack(m, bytes, at + f.at, f.type, list[i])));
  else unfit(m, t);
  return into;
}
function unfit(m: Machine, t: Type): never {
  if (t.k === 'string') return m.stop('Bir String böyle gönderilemez: harfleri başka bir yerde durur ve karşı tarafa yalnız onların adresi gider. char dizisi kullan: char yazi[20];', 'A String cannot be sent like this: its letters lie somewhere else, and only their address would reach the other side. Use a list of char: char words[20];');
  return m.stop(`"${typeName(t)}" türü böyle gönderilemez: karşı tarafa yalnız bir adres gider.`, `The type "${typeName(t)}" cannot be sent like this: only an address would reach the other side.`);
}

/** The items that lie one after the other from an address on, each with its place in bytes. */
function* items(m: Machine, v: Ref, t: Type, count: number): Iterable<{ i: number; at: number; size: number }> {
  const size = sizeOf(t, wideOf(m) ? WIDE : AVR);
  // A variable stands alone. What lies behind it in the list belongs to somebody else.
  const alone = v.at === m.globals || v.at === m['stack'];
  for (let i = 0, at = 0; at < count && v.i + i < v.at.length && (!i || !alone); i++, at += size) yield { i: v.i + i, at, size };
}

/** What lies at addresses that have become a `void *`, which says nothing about it. Single variables are remembered by their place. */
const kinds = new WeakMap<object, Type | Map<number, Type>>();
/** An address is about to lose its type, as `uint16_t line[240]` does in the field `const void *tx_buffer` of a struct. */
export const keepKind = (of: Type) => (m: Machine, v: unknown): unknown => {
  m.same();
  if (!(v instanceof Ref)) return v;
  if (v.at !== m.globals && v.at !== m['stack']) return kinds.set(v.at, of), v;
  const all = kinds.get(v.at);
  if (all instanceof Map) all.set(v.i, of);
  else kinds.set(v.at, new Map([[v.i, of]]));
  return v;
};
const kindOf = ({ at, i }: Ref): Type | undefined => {
  const k = kinds.get(at);
  return k instanceof Map ? k.get(i) : k;
};
/** Such an address gets a type again. When it is another one than before, the program sees the same bytes in another way. */
export const findKind = (as: Type) => (m: Machine, v: unknown): unknown => {
  m.same();
  const of = v instanceof Ref ? kindOf(v) : undefined;
  return of && isNum(of) && (isNum(as) ? of.size !== as.size : plain(as)) ? seenAs(m, v as Ref, of, as) : v;
};

/** Structs that end in a list without a length, with the length that it has in this piece of memory. */
const grown = new WeakMap<Type, Map<number, Type>>();
const first = new WeakMap<Type, Type>();
function grow(t: Type, n: number): Type {
  if (t.k !== 'struct' || !n) return t;
  let all = grown.get(t);
  if (!all) grown.set(t, (all = new Map()));
  let type = all.get(n);
  if (!type) {
    const last = t.fields.at(-1)!;
    all.set(n, (type = { ...t, fields: [...t.fields.slice(0, -1), { ...last, type: { ...last.type, n } as Type }] }));
    first.set(type, t);
  }
  return type;
}
/** The type of what lies there, with all that lies in such a list. */
function full(m: Machine, v: Ref, t: Type): Type {
  if (!tailOf(t, wideOf(m) ? WIDE : AVR)) return t;
  const list = (v.at[v.i] as unknown[] | undefined)?.at(-1);
  return grow(t, Array.isArray(list) ? list.length : 0);
}

const BYTE: Type = { k: 'num', name: 'uint8_t', size: 1, signed: false };
/** What lies at the address that a program gives a library. `t`: its type. */
export function target(m: Machine, v: unknown, t: Type): Type {
  if (t.k === 'ptr' && v instanceof Ref) return full(m, v, t.to.k === 'void' ? (kindOf(v) ?? BYTE) : t.to);
  if (t.k === 'ptr') return m.stop('Bu adres hiçbir yeri göstermiyor (nullptr).', 'This address points at nothing (nullptr).');
  return m.stop('Burada bir adres gerekiyor: değişkenin önüne & koy, örneğin &veri.', 'An address is needed here: put & in front of the variable, for example &data.');
}

/** Is this a list of plain whole numbers, and not a single variable? */
const many = (m: Machine, v: Ref, t: Type): t is Num => isNum(t) && !t.float && !t.bits && t.size <= 4 && t.name !== 'bool' && v.at !== m.globals && v.at !== m['stack'];

/** The first bytes at an address, as they lie in the memory of this chip. */
export function bytesOf(m: Machine, v: unknown, t: Type, count: number): number[] {
  const seen = v instanceof Ref ? views.get(v.at) : undefined;
  if (seen) {
    const [near, rest] = nearest(m, seen.ref, seen.of, (v as Ref).i * seen.size);
    return bytesOf(m, near, { k: 'ptr', to: seen.of }, rest + count).slice(rest);
  }
  if (typeof v === 'string') return Array.from({ length: count }, (_, i) => (i < v.length ? v.charCodeAt(i) & 255 : 0));
  const type = target(m, v, t);
  if (many(m, v as Ref, type)) {
    // Long lists of numbers, such as the colors of a picture.
    const { at, i } = v as Ref;
    const out = new Array<number>(count).fill(0);
    for (let n = 0, k = i; n < count && k < at.length; k++) for (let b = 0, x = at[k] as number; b < type.size && n < count; b++, x >>= 8) out[n++] = x & 255;
    return out;
  }
  const all = new Uint8Array(count);
  for (const { i, at, size } of items(m, v as Ref, type, count)) {
    const one = new Uint8Array(size);
    pack(m, new DataView(one.buffer), 0, (v as Ref).at[i], type);
    all.set(one.subarray(0, count - at), at);
  }
  return Array.from(all);
}

/** Puts bytes into the memory at an address. */
export function bytesInto(m: Machine, v: unknown, t: Type, bytes: readonly number[]): void {
  const seen = v instanceof Ref ? views.get(v.at) : undefined;
  if (seen) {
    const to: Type = { k: 'ptr', to: seen.of };
    const [near, rest] = nearest(m, seen.ref, seen.of, (v as Ref).i * seen.size);
    return bytesInto(m, near, to, [...bytesOf(m, near, to, rest), ...bytes]);
  }
  const type = target(m, v, t);
  const list = (v as Ref).at;
  if (type.k === 'num' && type.size === 1 && !type.signed && many(m, v as Ref, type)) {
    for (let n = 0, { i } = v as Ref; n < bytes.length && i < list.length; n++, i++) list[i] = bytes[n];
    return;
  }
  for (const { i, at, size } of items(m, v as Ref, type, bytes.length)) {
    const one = new Uint8Array(size);
    const some = bytes.slice(at, at + size);
    // The rest of a number or struct keeps its old bytes when fewer come in.
    if (some.length < size) pack(m, new DataView(one.buffer), 0, list[i], type);
    one.set(some);
    list[i] = unpack(m, new DataView(one.buffer), 0, type, list[i]);
  }
}

/** Fresh memory of this type with these bytes in it. */
export function typed(m: Machine, of: Type, bytes: readonly number[]): Ref {
  const list = Array.from({ length: Math.ceil(bytes.length / sizeOf(of, wideOf(m) ? WIDE : AVR)) }, () => fresh(m, of));
  const ref = new Ref(list, 0);
  bytesInto(m, ref, { k: 'ptr', to: of }, bytes);
  return keepKind(of)(m, ref) as Ref;
}

/** A list of registers that take a single byte or a half word in every place of the 32 bits, as those of the RP2040 do: 2.1.4 of its data sheet. */
export const REPEATS = Symbol('repeats');

/** The item in which the byte with this number lies, counted from an address, and its place inside. Long lists are not read from the start for it. */
function nearest(m: Machine, ref: Ref, of: Type, at: number): [item: Ref, rest: number] {
  const size = sizeOf(of, wideOf(m) ? WIDE : AVR);
  const n = Math.floor(at / size);
  return [new Ref(ref.at, ref.i + n), at - n * size];
}

/** Lists made by `seenAs`, with the memory behind them. */
const views = new WeakMap<object, { ref: Ref; of: Type; size: number }>();

/**
 * The memory at an address as items of another type: what `(uint8_t *)&data` gives. Whatever is read or
 * written there reads or changes the original. `of` and `as`: the types to which the addresses point.
 */
export function seenAs(m: Machine, ref: Ref, of: Type, as: Type): Ref {
  const size = (t: Type) => sizeOf(t, wideOf(m) ? WIDE : AVR);
  const known = views.get(ref.at);
  if (!known) of = full(m, ref, of);
  // Back again to what it was, or on to a third type.
  if (known) return sameKind(known.of, as) && !(ref.i * known.size % size(as)) ? new Ref(known.ref.at, known.ref.i + (ref.i * known.size) / size(as)) : seenAs(m, known.ref, known.of, as);
  const alone = ref.at === m.globals || ref.at === m['stack'];
  const all = size(of) * (alone ? 1 : ref.at.length - ref.i);
  // What comes behind the fields of such a struct belongs to the list at its end.
  const tail = tailOf(as, wideOf(m) ? WIDE : AVR);
  if (tail) as = grow(as, Math.max(0, Math.floor((all - tail.at) / tail.each)));
  const [each, from, to] = [size(as), { k: 'ptr', to: of } as Type, { k: 'ptr', to: as } as Type];
  const place = (key: string | symbol): number => (typeof key === 'string' && /^\d+$/.test(key) ? Number(key) : -1);
  const list = new Proxy(new Array<unknown>(tail && all ? 1 : Math.floor(all / each)).fill(0), {
    get(own, key) {
      const n = place(key);
      if (n < 0 || n >= own.length) return Reflect.get(own, key) as unknown;
      // The old item has the right form for a struct.
      const one = [isNum(as) ? 0 : fresh(m, as)];
      const [near, rest] = nearest(m, ref, of, n * each);
      bytesInto(m, new Ref(one, 0), to, bytesOf(m, near, from, rest + each).slice(rest));
      return written(one[0], () => bytesInto(m, near, from, [...bytesOf(m, near, from, rest), ...bytesOf(m, new Ref(one, 0), to, each)]));
    },
    set(own, key, value) {
      const n = place(key);
      if (n < 0 || n >= own.length) return Reflect.set(own, key, value);
      if (REPEATS in ref.at && each < size(of)) {
        const narrow = bytesOf(m, new Ref([value], 0), to, each);
        bytesInto(m, new Ref(ref.at, ref.i + Math.floor((n * each) / size(of))), from, Array.from({ length: size(of) }, (_, i) => narrow[i % each]!));
        return true;
      }
      const [near, rest] = nearest(m, ref, of, n * each);
      bytesInto(m, near, from, [...bytesOf(m, near, from, rest), ...bytesOf(m, new Ref([value], 0), to, each)]);
      return true;
    },
  });
  views.set(list, { ref, of, size: each });
  return new Ref(list, 0);
}
/** A struct or list that calls `save` whenever something in it changes. Numbers stay as they are. */
function written(v: unknown, save: () => void): unknown {
  if (!Array.isArray(v)) return v;
  return new Proxy(v, {
    get: (own, key) => written(Reflect.get(own, key), save),
    set: (own, key, value) => (Reflect.set(own, key, value), save(), true),
  });
}

/** What memcpy does: the first bytes at one address go to another one. */
export function copyBytes(m: Machine, to: unknown, toType: Type, from: unknown, fromType: Type, count: number): void {
  bytesInto(m, to, toType, bytesOf(m, from, fromType, count));
}
/** What memset does: so many bytes at an address all get the same value. */
export function fillBytes(m: Machine, to: unknown, type: Type, value: number, count: number): void {
  if (!value && to instanceof Ref && type.k === 'ptr' && !views.has(to.at)) {
    // Emptying also has to work for a struct with an address or a function in it, which has no bytes here.
    const size = sizeOf(type.to, wideOf(m) ? WIDE : AVR);
    if (type.to.k !== 'void' && !(count % size)) {
      for (const { i } of items(m, to, type.to, count)) to.at[i] = emptied(to.at[i], type.to);
      return;
    }
  }
  bytesInto(m, to, type, new Array<number>(count).fill(value & 255));
}
function emptied(v: unknown, t: Type): unknown {
  if (t.k === 'array') return (v as unknown[]).forEach((x, i, list) => (list[i] = emptied(x, t.of))), v;
  if (t.k === 'struct') return t.fields.forEach((f, i) => ((v as unknown[])[i] = emptied((v as unknown[])[i], f.type))), v;
  return t.k === 'string' ? '' : 0;
}

const sameKind = (a: Type, b: Type): boolean => (first.get(a) ?? a) === (first.get(b) ?? b) || (isNum(a) && isNum(b) && a.size === b.size && a.signed === b.signed && !a.float === !b.float);
/** An empty value of a type that consists of others. */
const fresh = (m: Machine, t: Type): unknown => (t.k === 'array' ? Array.from({ length: t.n }, () => fresh(m, t.of)) : t.k === 'struct' ? (t.union ? united(m, t) : t.fields.map((f) => fresh(m, f.type))) : 0);

/** Can a value of this type be written down in bytes? */
const plain = (t: Type): boolean => isNum(t) || (t.k === 'array' ? plain(t.of) : t.k === 'struct' && t.fields.every((f) => plain(f.type)));

/** A list or struct that lies in these bytes. Whatever is read or written there reads or changes them at once. */
function lying(m: Machine, bytes: DataView, at: number, t: Type): unknown[] {
  const wide = wideOf(m);
  const each = t.k === 'array' ? sizeOf(t.of, wide ? WIDE : AVR) : 0;
  const spots = t.k === 'struct' ? layout(t, wide) : undefined;
  const own = new Array<unknown>(t.k === 'array' ? t.n : spots!.length).fill(0);
  const parts: (unknown[] | undefined)[] = [];
  const place = (key: string | symbol): number => (typeof key === 'string' && /^\d+$/.test(key) && Number(key) < own.length ? Number(key) : -1);
  const spot = (n: number) => (spots ? spots[n]! : { at: n * each, bit: 0, type: (t as { of: Type }).of });
  const twin: Twin = {
    copy: () => united(m, t as Struct, bytes.buffer.slice(bytes.byteOffset + at, bytes.byteOffset + at + sizeOf(t, wide ? WIDE : AVR)) as ArrayBuffer),
    take: (from) => {
      if (!(from as { [TWIN]?: Twin })[TWIN]) return false;
      const other = new DataView(new ArrayBuffer(sizeOf(t, wide ? WIDE : AVR)));
      pack(m, other, 0, from, t);
      for (let i = 0; i < other.byteLength; i++) bytes.setUint8(at + i, other.getUint8(i));
      return true;
    },
  };
  const made = new Proxy(own, {
    get(list, key) {
      if (key === TWIN) return t.k === 'struct' && t.union ? twin : undefined;
      const n = place(key);
      if (n < 0) return Reflect.get(list, key) as unknown;
      const s = spot(n);
      // An address has no bytes here. It is there for the field that it was given to.
      if (!plain(s.type)) return list[n];
      if (isBits(s.type)) return getBits(bytes, at + s.at, s.type, s.bit);
      return isNum(s.type) ? getNumber(bytes, at + s.at, s.type) : (parts[n] ??= lying(m, bytes, at + s.at, s.type));
    },
    set(list, key, value) {
      const n = place(key);
      if (n < 0) return Reflect.set(list, key, value);
      const s = spot(n);
      if (!plain(s.type)) list[n] = value;
      else if (isBits(s.type)) putBits(bytes, at + s.at, value as number, s.type, s.bit);
      else pack(m, bytes, at + s.at, value, s.type);
      return true;
    },
  });
  if (t.k === 'struct' && t.union && plain(t)) lies.set(made, new Uint8Array(bytes.buffer, bytes.byteOffset + at, sizeOf(t, wide ? WIDE : AVR)));
  return made;
}
/** A union: all of its fields lie in the same bytes. */
export const united = (m: Machine, t: Struct, bytes?: ArrayBuffer): unknown[] => lying(m, new DataView(bytes ?? new ArrayBuffer(sizeOf(t, wideOf(m) ? WIDE : AVR))), 0, t);
