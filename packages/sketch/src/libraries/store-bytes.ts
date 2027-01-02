import { exactly, long } from '../exact.ts';
import type { Functions } from '../library.ts';
import { Ref, type Machine, type Native } from '../machine.ts';
import { AVR, isNum, sizeOf, typeName, WIDE, type Num, type Type } from '../types.ts';

/** How a program sees its own values in memory: the lowest byte first, and on large chips with gaps in a struct. */
const sizes = (m: Machine) => (m.world.chip.kind === 'avr' ? AVR : WIDE);
export const lengthOf = (m: Machine, t: Type): number => sizeOf(t, sizes(m));

const align = (m: Machine, t: Type): number => {
  if (m.world.chip.kind === 'avr') return 1;
  if (t.k === 'array') return align(m, t.of);
  return t.k === 'struct' ? Math.max(1, ...t.fields.map((f) => align(m, f.type))) : lengthOf(m, t);
};
function* fields(m: Machine, t: Type & { k: 'struct' }): Iterable<[i: number, at: number, type: Type]> {
  let at = 0;
  for (const [i, { type }] of t.fields.entries()) {
    const step = align(m, type);
    at = Math.ceil(at / step) * step;
    yield [i, at, type];
    at += lengthOf(m, type);
  }
}
const unfit = (m: Machine, t: Type): never =>
  t.k === 'string'
    ? m.stop('Bir String böyle saklanamaz: içindeki harfler başka yerdedir. char dizisi kullan.', 'A String cannot be stored this way, because its letters are somewhere else. Use a list of char.')
    : m.stop(`"${typeName(t)}" türü bayt bayt saklanamaz.`, `The type "${typeName(t)}" cannot be stored byte by byte.`);

function put(m: Machine, to: DataView, at: number, v: unknown, t: Type): void {
  if (isNum(t)) {
    if (t.float) return t.size === 8 ? to.setFloat64(at, v as number, true) : to.setFloat32(at, v as number, true);
    if (t.size === 8) return to.setBigInt64(at, exactly(v as number) ?? BigInt(Math.trunc(v as number)), true);
    for (let i = 0; i < t.size; i++) to.setUint8(at + i, ((v as number) >> (8 * i)) & 255);
  } else if (t.k === 'array') (v as unknown[]).forEach((x, i) => put(m, to, at + i * lengthOf(m, t.of), x, t.of));
  else if (t.k === 'struct') for (const [i, place, type] of fields(m, t)) put(m, to, at + place, (v as unknown[])[i], type);
  else unfit(m, t);
}

/** `old`: lists and structs are filled in where they are. */
function take(m: Machine, from: DataView, at: number, t: Type, old: unknown): unknown {
  if (isNum(t)) return number(from, at, t);
  const list = old as unknown[];
  if (t.k === 'array') list.forEach((x, i) => (list[i] = take(m, from, at + i * lengthOf(m, t.of), t.of, x)));
  else if (t.k === 'struct') for (const [i, place, type] of fields(m, t)) list[i] = take(m, from, at + place, type, list[i]);
  else unfit(m, t);
  return old;
}
function number(from: DataView, at: number, t: Num): number {
  if (t.float) return t.size === 8 ? from.getFloat64(at, true) : from.getFloat32(at, true);
  if (t.size === 8) return long(t.signed ? from.getBigInt64(at, true) : from.getBigUint64(at, true));
  if (t.size === 4) return t.signed ? from.getInt32(at, true) : from.getUint32(at, true);
  if (t.size === 2) return t.signed ? from.getInt16(at, true) : from.getUint16(at, true);
  return t.signed ? from.getInt8(at) : from.getUint8(at);
}

/** A single value as bytes. */
export function toBytes(m: Machine, v: unknown, t: Type): number[] {
  const bytes = new Uint8Array(lengthOf(m, t));
  put(m, new DataView(bytes.buffer), 0, v, t);
  return [...bytes];
}
/** Fills a value with bytes and gives it back. Numbers come as a new value. */
export const fromBytes = (m: Machine, bytes: readonly number[], t: Type, old?: unknown): unknown => take(m, new DataView(Uint8Array.from(bytes).buffer), 0, t, old);

/** What an address leads to, for functions that take a place and a count of bytes. */
const target = (m: Machine, v: unknown, t: Type): [Ref, Type] =>
  t.k === 'ptr' && v instanceof Ref ? [v, t.to] : m.stop('Burada bir adres gerekiyor. Tek bir değişken için önüne & yaz.', 'An address is needed here. Write & in front of a single variable.');
const inside = (m: Machine, to: Ref, t: Type, count: number): void => {
  const room = (to.at.length - to.i) * lengthOf(m, t);
  if (count > room) m.stop(`Değişkende ${room} bayt var, burada ${count} bayt isteniyor.`, `The variable has ${room} bytes, but ${count} are asked for here.`);
};

/** The first `count` bytes behind an address. */
export function bytesAt(m: Machine, v: unknown, t: Type, count: number): number[] {
  const [from, one] = target(m, v, t);
  inside(m, from, one, count);
  const each = lengthOf(m, one);
  return Array.from({ length: Math.ceil(count / each) }, (_, i) => toBytes(m, from.at[from.i + i], one)).flat().slice(0, count);
}
/** Puts bytes behind an address. A value of which some bytes are missing keeps those that it had. */
export function putAt(m: Machine, v: unknown, t: Type, bytes: readonly number[]): void {
  const [to, one] = target(m, v, t);
  inside(m, to, one, bytes.length);
  const each = lengthOf(m, one);
  for (let i = 0; i * each < bytes.length; i++) {
    const old = to.at[to.i + i];
    const part = bytes.slice(i * each, (i + 1) * each);
    to.at[to.i + i] = fromBytes(m, part.length < each ? [...part, ...toBytes(m, old, one).slice(part.length)] : part, one, old);
  }
}

const num = (name: string, size: Num['size'], signed: boolean, float = false): Num => ({ k: 'num', name, size, signed, ...(float && { float }) });
/** Kinds of numbers for functions that are written once for each. 0: as wide as an int of the chip. */
const KINDS: [name: string, size: Num['size'] | 0, signed: boolean, float?: boolean][] = [
  ['bool', 1, false], ['char', 1, true], ['int8_t', 1, true], ['uint8_t', 1, false], ['int16_t', 2, true], ['uint16_t', 2, false], ['int', 0, true], ['unsigned int', 0, false],
  ['int32_t', 4, true], ['uint32_t', 4, false], ['int64_t', 8, true], ['uint64_t', 8, false], ['float', 4, true, true], ['double', 0, true, true],
];
/** Writes the same function for each kind of number. `text` gets the name of the type. */
export const forNumbers = (text: (type: string) => string, native: (t: (m: Machine) => Num) => Native): Functions =>
  Object.fromEntries(KINDS.map(([name, size, signed, float]) => [
    text(name),
    native((m) => {
      const { int, double, charSigned } = sizes(m);
      return num(name, size || ((float ? double : int) as Num['size']), name === 'char' ? charSigned : signed, float);
    }),
  ]));
