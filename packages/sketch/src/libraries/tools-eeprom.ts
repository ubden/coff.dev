import { takes } from '../core.ts';
import { Lasting } from '../lasting.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine, type World } from '../machine.ts';
import { bytesInto, bytesOf } from './radio-bytes.ts';
import { AVR, isNum, sizeOf, typeName, WIDE, type Num, type Type } from '../types.ts';

/** The memory of each board, by the chip on it. */
const memories = new Lasting<Map<string, number[]>>();
/** The copy that the program worked with last, on boards that have one. */
const last = new WeakMap<World, number[]>();
/** Bytes that the chips have where it is not 1024. */
const SIZES: [RegExp, number][] = [[/2560|1284/, 4096], [/4809/, 256], [/tiny85|168/, 512], [/ra4m1/, 8192]];

/** On these boards the library works on a copy in the fast memory, and `commit` saves it. */
const copies = (m: { world: Pick<World, 'chip'> }): boolean => ['esp32', 'esp8266', 'rp2040'].includes(m.world.chip.family);

/** The bytes that this board has kept. Whoever gets them writes into them. */
export function eepromOf(world: Pick<World, 'net' | 'uid' | 'chip'>): number[] {
  const { model } = world.chip;
  const chips = memories.of(world, () => new Map());
  let bytes = chips.get(model);
  if (!bytes) chips.set(model, (bytes = new Array<number>(copies({ world }) ? 4096 : (SIZES.find(([chip]) => chip.test(model))?.[1] ?? 1024)).fill(255)));
  return bytes;
}

/** The memory that keeps its contents without power. */
class Eeprom {
  private readonly open = new WeakMap<Machine, number[]>();

  private saved(m: Machine): number[] {
    return eepromOf(m.world);
  }

  /** What the program works with. */
  bytes(m: Machine): number[] {
    if (!copies(m)) return this.saved(m);
    const open = this.open.get(m);
    if (!open) m.world.note('eeprom begin', 'EEPROM.begin(512); yazılmadığı için hiçbir şey okunmuyor ve saklanmıyor.', 'Nothing is read or stored because EEPROM.begin(512); is missing.');
    return open ?? [];
  }

  begin(m: Machine, size: number): number {
    takes(m, 0, 300);
    if (size <= 0 || size > 4096) return 0;
    const saved = this.saved(m);
    // The copy of the run before this one is gone. If it held something new, the person wonders where it is.
    if (last.get(m.world)?.some((b, i) => b !== saved[i])) m.world.note('eeprom commit', 'Program yeniden başlamadan önce EEPROM.commit(); yazılmadığı için son yazılanlar kayboldu.', 'What was written last is lost because EEPROM.commit(); was missing before the program started again.');
    const bytes = saved.slice(0, size);
    this.open.set(m, bytes);
    last.set(m.world, bytes);
    return 1;
  }
  commit(m: Machine): number {
    const bytes = this.bytes(m);
    const saved = this.saved(m);
    // A page of the flash is erased and written again.
    if (bytes.some((b, i) => b !== saved[i])) m.time += 20_000;
    bytes.forEach((b, i) => (saved[i] = b));
    return Number(bytes.length > 0);
  }

  private inside(m: Machine, at: number, count: number): boolean {
    const { length } = this.bytes(m);
    if (at >= 0 && at + count <= length) return true;
    if (length) m.world.note('eeprom end', `EEPROM ${length} baytlıktır: adresler 0 ile ${length - 1} arasında olur, burada ${at + count - 1} kullanılıyor.`, `The EEPROM has ${length} bytes: its addresses go from 0 to ${length - 1}, but ${at + count - 1} is used here.`);
    return false;
  }

  read(m: Machine, at: number, count: number): number[] {
    takes(m, 1.5 * count, 0.1 * count);
    return this.inside(m, at, count) ? this.bytes(m).slice(at, at + count) : new Array<number>(count).fill(copies(m) ? 0 : 255);
  }
  /** `always`: also bytes that are there already. Writing one takes 3.3 ms on the small chips. */
  write(m: Machine, at: number, values: readonly number[], always = false): void {
    if (!this.inside(m, at, values.length)) return;
    const bytes = this.bytes(m);
    values.forEach((value, i) => {
      takes(m, 2, 0.1);
      if (!always && bytes[at + i] === value) return;
      bytes[at + i] = value;
      if (!copies(m)) m.time += 3300;
    });
  }
}

/** Where a type may begin in memory: the large chips want a number at an address that its size divides. */
function step(t: Type, wide: boolean): number {
  if (!wide) return 1;
  if (t.k === 'array') return step(t.of, wide);
  if (t.k === 'struct') return Math.max(1, ...t.fields.map((f) => step(f.type, wide)));
  return isNum(t) ? t.size : 4;
}

/** The fields of a struct with their places in memory. */
function* layout(t: Type & { k: 'struct' }, wide: boolean): Iterable<{ i: number; at: number; type: Type }> {
  let at = 0;
  for (const [i, { type }] of t.fields.entries()) {
    const each = step(type, wide);
    at = Math.ceil(at / each) * each;
    yield { i, at, type };
    at += sizeOf(type, wide ? WIDE : AVR);
  }
}
const wideOf = (m: Machine): boolean => m.world.chip.kind !== 'avr';
function lengthOf(t: Type, wide: boolean): number {
  if (t.k === 'array') return t.n * lengthOf(t.of, wide);
  if (t.k !== 'struct') return sizeOf(t, wide ? WIDE : AVR);
  let end = 0;
  for (const f of layout(t, wide)) end = f.at + lengthOf(f.type, wide);
  const each = step(t, wide);
  return Math.ceil(end / each) * each;
}

function putNumber(bytes: DataView, at: number, v: number, t: Num): void {
  if (t.float) return t.size === 8 ? bytes.setFloat64(at, v, true) : bytes.setFloat32(at, v, true);
  if (t.size === 8) return bytes.setBigInt64(at, BigInt(Math.trunc(v)), true);
  for (let i = 0; i < t.size; i++) bytes.setUint8(at + i, (v >> (8 * i)) & 255);
}
function getNumber(bytes: DataView, at: number, t: Num): number {
  if (t.float) return t.size === 8 ? bytes.getFloat64(at, true) : bytes.getFloat32(at, true);
  if (t.size === 8) return Number(t.signed ? bytes.getBigInt64(at, true) : bytes.getBigUint64(at, true));
  if (t.size === 4) return t.signed ? bytes.getInt32(at, true) : bytes.getUint32(at, true);
  if (t.size === 2) return t.signed ? bytes.getInt16(at, true) : bytes.getUint16(at, true);
  return t.signed ? bytes.getInt8(at) : bytes.getUint8(at);
}

/** A value of the program as bytes. */
function pack(m: Machine, bytes: DataView, at: number, v: unknown, t: Type): void {
  const wide = wideOf(m);
  if (isNum(t)) putNumber(bytes, at, v as number, t);
  else if (t.k === 'array') (v as unknown[]).forEach((x, i) => pack(m, bytes, at + i * lengthOf(t.of, wide), x, t.of));
  else if (t.k === 'struct') for (const f of layout(t, wide)) pack(m, bytes, at + f.at, (v as unknown[])[f.i], f.type);
  else unfit(m, t);
}
/** The other way round. Lists and structs are filled in where they are. */
function unpack(m: Machine, bytes: DataView, at: number, t: Type, into: unknown): unknown {
  const wide = wideOf(m);
  if (isNum(t)) return getNumber(bytes, at, t);
  const list = into as unknown[];
  if (t.k === 'array') list.forEach((x, i) => (list[i] = unpack(m, bytes, at + i * lengthOf(t.of, wide), t.of, x)));
  else if (t.k === 'struct') for (const f of layout(t, wide)) list[f.i] = unpack(m, bytes, at + f.at, f.type, list[f.i]);
  else unfit(m, t);
  return into;
}
const unfit = (m: Machine, t: Type): never => m.stop(`EEPROM ${t.k === 'string' ? 'bir String saklayamaz: içindeki harfler başka yerdedir. char dizisi kullan' : `"${typeName(t)}" türünü saklayamaz`}.`, `The EEPROM cannot keep ${t.k === 'string' ? 'a String, because its letters are somewhere else. Use a list of char' : `the type "${typeName(t)}"`}.`);

/** What lies behind a value that came as "any": lists arrive as an address, and their own type is gone. */
const whole = (v: unknown, t: Type): [unknown, Type] => (t.k === 'ptr' && v instanceof Ref ? [v.at, { k: 'array', of: t.to, n: v.at.length }] : [v, t]);

function put(m: Machine, e: Eeprom, at: number, value: unknown, type: Type): unknown {
  const [v, t] = whole(value, type);
  const bytes = new DataView(new ArrayBuffer(lengthOf(t, wideOf(m))));
  pack(m, bytes, 0, v, t);
  e.write(m, at, Array.from(new Uint8Array(bytes.buffer)));
  return value;
}
const fetch = (m: Machine, e: Eeprom, at: number, t: Type): DataView => new DataView(Uint8Array.from(e.read(m, at, lengthOf(t, wideOf(m)))).buffer);
function get(m: Machine, e: Eeprom, at: number, value: unknown, type: Type): void {
  const [v, t] = whole(value, type);
  unpack(m, fetch(m, e, at, t), 0, t, v);
}

const num = (name: string, size: Num['size'], signed: boolean, float = false): Num => ({ k: 'num', name, size, signed, ...(float && { float }) });
/** Every kind of number a program can have. `size` 0: as wide as an int of the chip. */
const NUMBERS: [name: string, size: Num['size'] | 0, signed: boolean, float?: boolean][] = [
  ['bool', 1, false], ['char', 1, true], ['int8_t', 1, true], ['uint8_t', 1, false], ['int16_t', 2, true], ['uint16_t', 2, false],
  ['int', 0, true], ['unsigned int', 0, false], ['int32_t', 4, true], ['uint32_t', 4, false], ['int64_t', 8, true], ['uint64_t', 8, false], ['float', 4, true, true], ['double', 0, true, true],
];
const typeFor = (m: Machine, [name, size, signed, float]: (typeof NUMBERS)[number]): Num => {
  const wide = wideOf(m);
  if (name === 'char') return num(name, 1, !wide);
  return num(name, size || (float ? (wide ? 8 : 4) : wide ? 4 : 2), signed, float);
};

/** Some functions belong to the library of the ESP32 alone, or to the chips that keep a copy. */
function only(m: Machine, name: string, here: boolean, hint: readonly [tr: string, en: string]): void {
  if (!here) m.stop(`Bu kartta EEPROM.${name}() yok. ${hint[0]}`, `This board has no EEPROM.${name}(). ${hint[1]}`);
}
const PUT = ['Sayılar için EEPROM.put(adres, değer); ve EEPROM.get(adres, değişken); yaz.', 'For numbers write EEPROM.put(address, value); and EEPROM.get(address, variable);'] as const;
const DIRECT = ['Burada her şey hemen saklanır, bu satırı sil.', 'Everything is stored at once here, so delete this line.'] as const;
const onEsp32 = (m: Machine, name: string): void => only(m, name, m.world.chip.family === 'esp32', PUT);
/** `EEPROM.writeInt(address, value)` and its brothers, by the kind of number. */
const NAMED: [name: string, type: string][] = [
  ['Byte', 'uint8_t'], ['Char', 'int8_t'], ['UChar', 'uint8_t'], ['Short', 'int16_t'], ['UShort', 'uint16_t'], ['Int', 'int32_t'], ['UInt', 'uint32_t'], ['Long', 'int32_t'], ['ULong', 'uint32_t'],
  ['Long64', 'int64_t'], ['ULong64', 'uint64_t'], ['Float', 'float'], ['Double', 'double'], ['Bool', 'bool'],
];

const methods: LibClass['methods'] = {
  'uint8_t read(int address)': (m: Machine, e: Eeprom, at: number) => e.read(m, at, 1)[0],
  'void write(int address, uint8_t value)': (m: Machine, e: Eeprom, at: number, v: number) => e.write(m, at, [v], true),
  'void update(int address, uint8_t value)': (m: Machine, e: Eeprom, at: number, v: number) => e.write(m, at, [v]),
  'uint16_t length()': (m: Machine, e: Eeprom) => e.bytes(m).length,
  'uint8_t& operator[](int address)': (m: Machine, e: Eeprom, at: number) => (e.read(m, at, 1), new Ref(e.bytes(m), at)),
  // The type of the variable says how many bytes belong to it.
  ...Object.fromEntries(NUMBERS.map((kind) => [
    `${kind[0]} get(int address, ${kind[0]}& value)`,
    (m: Machine, e: Eeprom, at: number, to: Ref) => {
      const t = typeFor(m, kind);
      return (to.at[to.i] = getNumber(fetch(m, e, at, t), 0, t));
    },
  ])),
  'void get(int address, any value)': get,
  'void put(int address, any value)': put,
  'bool begin(int size = 4096)': (m: Machine, e: Eeprom, size: number) => e.begin(m, size),
  'bool commit()': (m: Machine, e: Eeprom) => (only(m, 'commit', copies(m), DIRECT), e.commit(m)),
  'bool end()': (m: Machine, e: Eeprom) => (only(m, 'end', copies(m), DIRECT), e.commit(m)),
  ...Object.fromEntries(NAMED.flatMap(([name, type]) => {
    const kind = NUMBERS.find(([word]) => word === type)!;
    return [
      [`${type} read${name}(int address)`, (m: Machine, e: Eeprom, at: number) => {
        onEsp32(m, `read${name}`);
        const t = typeFor(m, kind);
        return getNumber(fetch(m, e, at, t), 0, t);
      }],
      [`size_t write${name}(int address, ${type} value)`, (m: Machine, e: Eeprom, at: number, value: number) => {
        onEsp32(m, `write${name}`);
        const t = typeFor(m, kind);
        put(m, e, at, value, t);
        return t.size;
      }],
    ];
  })),
  'size_t writeString(int address, text value)': (m: Machine, e: Eeprom, at: number, text: string) => {
    onEsp32(m, 'writeString');
    e.write(m, at, [...Array.from(text, (c) => c.charCodeAt(0) & 255), 0]);
    return text.length;
  },
  'String readString(int address)': (m: Machine, e: Eeprom, at: number) => {
    onEsp32(m, 'readString');
    const bytes = e.bytes(m).slice(at);
    const end = bytes.indexOf(0);
    takes(m, 20, 1);
    return end < 0 ? '' : String.fromCharCode(...bytes.slice(0, end));
  },
};

export const EEPROM: Library = {
  classes: { EEPROMClass: { make: { '()': () => new Eeprom() }, methods } },
  objects: { EEPROM: ['EEPROMClass', () => new Eeprom()] },
};

/** The same memory without the library, by its addresses: `eeprom_read_byte((uint8_t *)5)`. */
const direct = new Eeprom();
const homes = new WeakMap<Machine, Map<unknown, number>>();
const taken = new WeakMap<Machine, number>();
/** A number is the address itself. A variable that is marked with EEMEM gets a place when it is used first. */
function addressOf(m: Machine, where: unknown, t: Type): number {
  if (!(where instanceof Ref)) return Number(where);
  const own = t.k === 'ptr' ? lengthOf(t.to, wideOf(m)) : 1;
  let known = homes.get(m);
  if (!known) homes.set(m, (known = new Map()));
  // Single variables stand among all the others of the program, those of a list lie one after the other.
  const single = where.at === m.globals;
  const [key, i] = single ? [where.i, 0] : [where.at, where.i];
  let at = known.get(key);
  if (at === undefined) {
    known.set(key, (at = taken.get(m) ?? 0));
    taken.set(m, at + own * (single ? 1 : where.at.length));
  }
  return at + i * own;
}
const WORDS: [name: string, type: string][] = [['byte', 'uint8_t'], ['word', 'uint16_t'], ['dword', 'uint32_t'], ['float', 'float']];
/** avr/eeprom.h */
export const AVR_EEPROM: Library = {
  functions: Object.fromEntries([
    ...WORDS.flatMap(([name, type]) => {
      const kind = NUMBERS.find(([word]) => word === type)!;
      const set = (always: boolean) => (m: Machine, where: unknown, t: Type, value: number) => {
        const own = typeFor(m, kind);
        const bytes = new DataView(new ArrayBuffer(own.size));
        putNumber(bytes, 0, value, own);
        direct.write(m, addressOf(m, where, t), Array.from(new Uint8Array(bytes.buffer)), always);
      };
      return [
        [`${type} eeprom_read_${name}(any address)`, (m: Machine, where: unknown, t: Type) => getNumber(fetch(m, direct, addressOf(m, where, t), typeFor(m, kind)), 0, typeFor(m, kind))],
        [`void eeprom_write_${name}(any address, ${type} value)`, set(true)],
        [`void eeprom_update_${name}(any address, ${type} value)`, set(false)],
      ] as [string, (m: Machine, ...values: never[]) => unknown][];
    }),
    ['void eeprom_read_block(any to, any address, size_t count)', (m: Machine, to: unknown, toType: Type, where: unknown, t: Type, count: number) => bytesInto(m, to, toType, direct.read(m, addressOf(m, where, t), count))],
    ...[true, false].map((always) => [`void eeprom_${always ? 'write' : 'update'}_block(any from, any address, size_t count)`, (m: Machine, from: unknown, fromType: Type, where: unknown, t: Type, count: number) => direct.write(m, addressOf(m, where, t), bytesOf(m, from, fromType, count), always)]),
    ['void eeprom_busy_wait()', () => 0],
    ['bool eeprom_is_ready()', () => 1],
  ]) as Library['functions'] & object,
  constants: { E2END: 1023 },
  instead: { esp32: 'EEPROM.h', esp8266: 'EEPROM.h', rp2040: 'EEPROM.h', other: 'EEPROM.h' },
};
