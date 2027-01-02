import { putChars, takes } from '../core.ts';
import { flashOf, type Kept } from '../devices/store-files.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { bytesAt, putAt } from './store-bytes.ts';

type Kind = Kept['type'];
const KINDS: Kind[] = ['I8', 'U8', 'I16', 'U16', 'I32', 'U32', 'I64', 'U64', 'STR', 'BLOB'];
/** Letters that fit into the name of a value and into the name of a group. */
const LONGEST = 15;
/** Places for values in the part of the flash that is meant for them: five pages of 126, each place with 32 bytes. */
export const PLACES = 630;
const PLACE = 32;
/** The same with the partition table of this board. Undefined: it has no such part. */
function placesIn({ world }: Machine): number | undefined {
  const { table } = world.chip.set ?? {};
  const part = table?.find((p) => p.type === 'data' && p.sub === 'nvs');
  return table ? part && Math.floor(part.size / 4096) * 126 : PLACES;
}

/** What programs call Preferences: values with a name that stay when the power is gone. */
class Preferences {
  private readonly open = new WeakMap<Machine, { name: string; readOnly: boolean }>();

  private group(m: Machine, make = false): Map<string, Kept> | undefined {
    const open = this.open.get(m);
    if (!open) {
      m.world.note('preferences begin', 'preferences.begin("oyun"); yazılmadığı ya da end(); ile bitirildiği için hiçbir değer okunmuyor ve saklanmıyor.', 'No value is read or stored, because preferences.begin("game"); is missing or end(); was called.');
      return undefined;
    }
    const { groups } = flashOf(m.world);
    let group = groups.get(open.name);
    if (!group && make) groups.set(open.name, (group = new Map()));
    return group;
  }
  private fits(m: Machine, name: string): boolean {
    if (name && name.length <= LONGEST) return true;
    m.world.note(`preferences name ${name}`, `"${name}" adı kullanılamaz. Bir ad en az 1, en çok ${LONGEST} harf olur.`, `The name "${name}" does not work. A name has 1 to ${LONGEST} letters.`);
    return false;
  }

  begin(m: Machine, name: string, readOnly: boolean): number {
    takes(m, 0, 200);
    if (this.open.has(m) || !this.fits(m, name)) return 0;
    if (!placesIn(m)) {
      m.world.note('no nvs', 'Belleğin paylaşımında nvs alanı yok, bu yüzden hiçbir değer saklanmıyor. partitions.csv dosyasına nvs, data, nvs, 0x9000, 0x5000, satırını ekle.', 'The partition table has no nvs area, so no value is stored. Add the line nvs, data, nvs, 0x9000, 0x5000, to partitions.csv.');
      return 0;
    }
    // Only a program that may write makes a new group.
    if (readOnly && !flashOf(m.world).groups.has(name)) return 0;
    this.open.set(m, { name, readOnly });
    this.group(m, true);
    return 1;
  }
  end(m: Machine): void {
    this.open.delete(m);
  }

  put(m: Machine, name: string, type: Kind, value: Kept['value'], text: string): boolean {
    const group = this.group(m, true);
    if (!group || !this.fits(m, name)) return false;
    const { readOnly, name: title } = this.open.get(m)!;
    if (readOnly) {
      m.world.note('preferences read', `"${title}" yalnız okumak için açıldı, bu yüzden "${name}" saklanmıyor. begin("${title}", false); yaz.`, `"${title}" was opened only for reading, so "${name}" is not stored. Write begin("${title}", false);`);
      return false;
    }
    const old = group.get(name);
    // The same value again costs nothing.
    if (old && old.type === type && String(old.value) === String(value)) return true;
    const kept: Kept = { type, value, text };
    if (placesOf(kept) > this.free(m) + (old ? placesOf(old) : 0)) {
      m.world.note('preferences full', 'Değerler için ayrılan yer doldu. Büyük veriler için LittleFS ile dosya kullan.', 'The room for values is full. Use a file with LittleFS for a lot of data.');
      return false;
    }
    group.set(name, kept);
    takes(m, 0, 100);
    return true;
  }

  /** Undefined: there is no such value, or it is of another kind. */
  get(m: Machine, name: string, type: Kind): Kept['value'] | undefined {
    takes(m, 0, 30);
    const kept = this.group(m)?.get(name);
    if (!kept || kept.type === type) return kept?.value;
    m.world.note(`preferences type ${name}`, `"${name}" başka bir türle saklandı, bu yüzden okunamıyor. Yazarken ve okurken aynı türü kullan: putInt ile getInt gibi.`, `"${name}" was stored as another type, so it cannot be read. Use the same type for writing and reading, such as putInt and getInt.`);
    return undefined;
  }

  has = (m: Machine, name: string): boolean => this.group(m)?.has(name) ?? false;
  typeOf = (m: Machine, name: string): number => {
    const kept = this.group(m)?.get(name);
    return kept ? KINDS.indexOf(kept.type) : KINDS.length;
  };
  remove(m: Machine, name?: string): boolean {
    const group = this.group(m);
    if (!group || this.open.get(m)!.readOnly) return false;
    takes(m, 0, 100);
    if (name !== undefined) return group.delete(name);
    group.clear();
    return true;
  }
  free(m: Machine): number {
    let used = 0;
    for (const group of flashOf(m.world).groups.values()) for (const kept of [undefined, ...group.values()]) used += kept ? placesOf(kept) : 1;
    return Math.max(0, placesIn(m)! - used);
  }
}

/** A number takes one place. Texts and lists take one for what they are and more for their bytes. */
export function placesOf({ type, value }: Kept): number {
  if (type === 'STR') return 1 + Math.ceil(((value as string).length + 1) / PLACE);
  return type === 'BLOB' ? 2 + Math.ceil((value as number[]).length / PLACE) : 1;
}

/** `putInt` and `getInt` and their brothers: name, type in the program, how it is kept, bytes. */
const NUMBERS: [name: string, type: string, kind: Kind, bytes: number][] = [
  ['Char', 'int8_t', 'I8', 1], ['UChar', 'uint8_t', 'U8', 1], ['Short', 'int16_t', 'I16', 2], ['UShort', 'uint16_t', 'U16', 2], ['Int', 'int32_t', 'I32', 4], ['UInt', 'uint32_t', 'U32', 4],
  ['Long', 'int32_t', 'I32', 4], ['ULong', 'uint32_t', 'U32', 4], ['Long64', 'int64_t', 'I64', 8], ['ULong64', 'uint64_t', 'U64', 8], ['Bool', 'bool', 'U8', 1], ['Float', 'float', 'BLOB', 4], ['Double', 'double', 'BLOB', 8],
];
const hex = (bytes: readonly number[]): string => bytes.slice(0, 16).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ') + (bytes.length > 16 ? ' …' : '');
/** Numbers with a point are kept as their bytes, so they can also be read with getBytes. */
const split = (v: number, bytes: number): number[] => [...new Uint8Array(bytes === 4 ? new Float32Array([v]).buffer : new Float64Array([v]).buffer)];
const join = (bytes: number[]): number => (bytes.length === 4 ? new Float32Array(Uint8Array.from(bytes).buffer)[0]! : new Float64Array(Uint8Array.from(bytes).buffer)[0]!);

const numbers: Functions = Object.fromEntries(NUMBERS.flatMap(([name, type, kind, bytes]) => {
  const real = kind === 'BLOB';
  return [
    [`size_t put${name}(text name, ${type} value)`, (m: Machine, p: Preferences, key: string, v: number) => (p.put(m, key, kind, real ? split(v, bytes) : v, real ? String(Number(v.toPrecision(bytes === 4 ? 7 : 15))) : String(v)) ? bytes : 0)],
    [`${type} get${name}(text name, ${type} missing${real ? '' : ' = 0'})`, (m: Machine, p: Preferences, key: string, missing: number) => {
      const v = p.get(m, key, kind);
      if (real) return Array.isArray(v) && v.length === bytes ? join(v) : missing;
      return v ?? missing;
    }],
    // A number with a point has "not a number" as its usual answer.
    ...(real ? [[`${type} get${name}(text name)`, (m: Machine, p: Preferences, key: string) => {
      const v = p.get(m, key, kind);
      return Array.isArray(v) && v.length === bytes ? join(v) : Number.NaN;
    }] as const] : []),
  ] as const;
}));

export const PREFERENCES: Library = {
  classes: {
    Preferences: {
      make: { '()': () => new Preferences() },
      methods: {
        'bool begin(text name, bool readOnly = false, text label = "")': (m: Machine, p: Preferences, name: string, readOnly: number) => p.begin(m, name, readOnly !== 0),
        'void end()': (m: Machine, p: Preferences) => p.end(m),
        'bool clear()': (m: Machine, p: Preferences) => Number(p.remove(m)),
        'bool remove(text name)': (m: Machine, p: Preferences, name: string) => Number(p.remove(m, name)),
        'bool isKey(text name)': (m: Machine, p: Preferences, name: string) => Number(p.has(m, name)),
        'int getType(text name)': (m: Machine, p: Preferences, name: string) => p.typeOf(m, name),
        'size_t freeEntries()': (m: Machine, p: Preferences) => p.free(m),
        ...numbers,
        'size_t putString(text name, text value)': (m: Machine, p: Preferences, name: string, v: string) => (p.put(m, name, 'STR', v, v) ? v.length : 0),
        'String getString(text name, text missing = "")': (m: Machine, p: Preferences, name: string, missing: string) => p.get(m, name, 'STR') ?? missing,
        'size_t getString(text name, char* to, size_t room)': (m: Machine, p: Preferences, name: string, to: unknown, room: number) => {
          const v = p.get(m, name, 'STR') as string | undefined;
          if (v === undefined) return 0;
          if (v.length + 1 > room) {
            m.world.note(`preferences room ${name}`, `"${name}" için ${v.length + 1} yer gerekir (sondaki sıfırla), listede ${room} yer var.`, `"${name}" needs ${v.length + 1} places with the zero at its end, but the list has ${room}.`);
            return 0;
          }
          putChars(m, to, v, room);
          return v.length + 1;
        },
        'size_t putBytes(text name, any values, size_t count)': (m: Machine, p: Preferences, name: string, v: unknown, t: Type, count: number) => {
          const bytes = bytesAt(m, v, t, count);
          return p.put(m, name, 'BLOB', bytes, `${bytes.length} B: ${hex(bytes)}`) ? count : 0;
        },
        'size_t getBytes(text name, any to, size_t room)': (m: Machine, p: Preferences, name: string, to: unknown, t: Type, room: number) => {
          const bytes = p.get(m, name, 'BLOB') as number[] | undefined;
          if (!bytes || bytes.length > room) return 0;
          putAt(m, to, t, bytes);
          return bytes.length;
        },
        'size_t getBytesLength(text name)': (m: Machine, p: Preferences, name: string) => (p.get(m, name, 'BLOB') as number[] | undefined)?.length ?? 0,
      },
    },
  },
  constants: { ...Object.fromEntries(KINDS.map((kind, i) => [`PT_${kind}`, i])), PT_INVALID: KINDS.length },
  instead: { avr: 'EEPROM.h', esp8266: 'EEPROM.h', rp2040: 'EEPROM.h', other: 'EEPROM.h' },
};
