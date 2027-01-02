import { putChars, takes } from '../core.ts';
import { flashOf, type Kept } from '../devices/store-files.ts';
import { bytesAt, putAt } from '../libraries/store-bytes.ts';
import { PLACES, placesOf } from '../libraries/store-preferences.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { areaOf } from './areas.ts';
import { handleOf, padded, put as putIn, textIn, thingOf } from './kit.ts';
import { appOf, ERRORS } from './mode.ts';

/** nvs.h and nvs_flash.h: values with a name that stay when the power is gone. Preferences of the Arduino core keeps them in the same place. */

const { ESP_OK: OK, ESP_ERR_NVS_NOT_FOUND: MISSING, ESP_ERR_NVS_NOT_INITIALIZED: EARLY, ESP_ERR_NVS_READ_ONLY: LOCKED, ESP_ERR_NVS_INVALID_NAME: NAME, ESP_ERR_NVS_KEY_TOO_LONG: LONG, ESP_ERR_NVS_INVALID_HANDLE: GONE, ESP_ERR_NVS_INVALID_LENGTH: LENGTH, ESP_ERR_NVS_NOT_ENOUGH_SPACE: FULL, ESP_ERR_INVALID_ARG: WRONG } = ERRORS;
type Kind = Kept['type'];

const states = new WeakMap<Machine, { ready: boolean; last: number; open: Map<number, { name: string; readOnly: boolean }> }>();
const stateOf = (m: Machine) => {
  let s = states.get(m);
  // The Arduino core has it ready before setup().
  if (!s) states.set(m, (s = { ready: !appOf(m), last: 0, open: new Map() }));
  return s;
};
/** Whether nvs_flash_init() has run. */
export const nvsReady = (m: Machine): boolean => stateOf(m).ready;
const groups = (m: Machine): Map<string, Map<string, Kept>> => flashOf(m.world).groups;
const used = (m: Machine): number => {
  let sum = 0;
  for (const group of groups(m).values()) for (const kept of [undefined, ...group.values()]) sum += kept ? placesOf(kept) : 1;
  return sum;
};

const open = (m: Machine, short: string, mode: number, to: Ref, part = ''): number => {
  const name = full(part, short);
  const s = stateOf(m);
  takes(m, 0, 200);
  if (!s.ready) return m.world.note('nvs init', 'nvs_open çalışmadı, çünkü önce nvs_flash_init(); yazılmalı.', 'nvs_open did not work, because nvs_flash_init(); has to come first.'), EARLY;
  if (!short || short.length > 15) return NAME;
  if (!groups(m).has(name)) {
    if (!mode) return MISSING;
    groups(m).set(name, new Map());
  }
  s.open.set(++s.last, { name, readOnly: !mode });
  to.at[to.i] = s.last;
  return OK;
};
const put = (m: Machine, h: number, key: string, kept: Kept): number => {
  const s = stateOf(m).open.get(h);
  if (!s) return GONE;
  if (s.readOnly) return m.world.note('nvs read only', 'Değer saklanmadı: bu grup NVS_READONLY ile açıldı. NVS_READWRITE yaz.', 'The value was not stored: this group was opened with NVS_READONLY. Write NVS_READWRITE.'), LOCKED;
  if (!key || key.length > 15) return m.world.note(`nvs key ${key}`, `"${key}" adı saklanamaz: bir ad en çok 15 harf olur.`, `The name "${key}" cannot be stored: a name has 15 letters at most.`), LONG;
  const group = groups(m).get(s.name)!;
  const old = group.get(key);
  if (used(m) + placesOf(kept) - (old ? placesOf(old) : 0) > PLACES) return FULL;
  takes(m, 0, 100);
  group.set(key, kept);
  return OK;
};
const find = (m: Machine, h: number, key: string, kind?: Kind): Kept | number => {
  const s = stateOf(m).open.get(h);
  takes(m, 0, 30);
  if (!s) return GONE;
  const kept = groups(m).get(s.name)!.get(key);
  if (kept && kind && kept.type !== kind) m.world.note(`nvs type ${key}`, `"${key}" başka bir türle saklandı (${kept.type}), bu yüzden bulunmuyor. Yazarken ve okurken aynı türü kullan.`, `"${key}" was stored with another type (${kept.type}), so it is not found. Use the same type for writing and for reading.`);
  return kept && (!kind || kept.type === kind) ? kept : MISSING;
};
const tell = (to: unknown, v: number): number => {
  if (to instanceof Ref) to.at[to.i] = v;
  return OK;
};
const hex = (bytes: readonly number[]): string => bytes.slice(0, 16).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ') + (bytes.length > 16 ? ' …' : '');

/** The length goes both ways: how much room there is, and how much came. Without a place to put it, only the length is told. */
const fetch = (m: Machine, h: number, key: string, kind: 'STR' | 'BLOB', to: unknown, length: Ref, lay: (kept: Kept) => void): number => {
  const kept = find(m, h, key, kind);
  if (typeof kept === 'number') return kept;
  const size = (kept.value as string | number[]).length + (kind === 'STR' ? 1 : 0);
  if (!(to instanceof Ref)) return tell(length, size);
  const space = length.at[length.i] as number;
  tell(length, size);
  if (space < size) return m.world.note(`nvs room ${key}`, `"${key}" ${size} bayt, ama yer ${space} bayt: nvs_get_… ESP_ERR_NVS_INVALID_LENGTH verdi. Çağırmadan önce uzunluk değişkenine yerin büyüklüğünü yaz.`, `"${key}" has ${size} bytes, but there is room for ${space}: nvs_get_… gave ESP_ERR_NVS_INVALID_LENGTH. Put the size of the room into the length before the call.`), LENGTH;
  lay(kept);
  return OK;
};

const NUMBERS: [name: string, type: string, kind: Kind][] = [['i8', 'int8_t', 'I8'], ['u8', 'uint8_t', 'U8'], ['i16', 'int16_t', 'I16'], ['u16', 'uint16_t', 'U16'], ['i32', 'int32_t', 'I32'], ['u32', 'uint32_t', 'U32'], ['i64', 'int64_t', 'I64'], ['u64', 'uint64_t', 'U64']];
const ANY = 255;
const KINDS: Record<Kind, number> = { U8: 1, I8: 17, U16: 2, I16: 18, U32: 4, I32: 20, U64: 8, I64: 24, STR: 33, BLOB: 66 };
const ready = (m: Machine): number => ((stateOf(m).ready = true), takes(m, 0, 2000), OK);
/** The name of a group as it is kept. Those of a second partition have its name in front. */
const USUAL = 'nvs';
const full = (part: string, name: string): string => (!part || part === USUAL ? name : `${part}/${name}`);
const has = (m: Machine, part: string): boolean => !part || part === USUAL || !!areaOf(m, 'nvs', part);
const empty = (m: Machine, part: string): void => {
  for (const name of [...groups(m).keys()]) if (name === full(part, name.slice(name.indexOf('/') + 1))) groups(m).delete(name);
};

const nameIn = (v: unknown): string => (v instanceof Ref ? textIn(v.at.slice(v.i, v.i + 17)) : '');

/** Goes through all that is kept: nvs_entry_find. */
class Walk {
  readonly rows: [group: string, key: string, kind: number][];
  at = 0;
  constructor(rows: Walk['rows']) {
    this.rows = rows;
  }
}
const walk = (m: Machine, group: string | undefined, part: string, kind: number, to: unknown): number => {
  const rows = [...groups(m)].flatMap(([name, kept]) => (group === undefined ? name === full(part, name.slice(name.indexOf('/') + 1)) : name === group) ? [...kept].map(([key, one]): Walk['rows'][number] => [name.slice(name.indexOf('/') + 1), key, KINDS[one.type]]) : []).filter(([, , k]) => kind === ANY || k === kind);
  putIn(to, rows.length ? handleOf(new Walk(rows)) : 0);
  return rows.length ? OK : MISSING;
};

const FUNCTIONS: Functions = {
  'esp_err_t nvs_flash_init()': ready,
  'esp_err_t nvs_flash_init_partition(text part)': (m: Machine, part: string) => (has(m, part) ? ready(m) : ERRORS.ESP_ERR_NOT_FOUND),
  'esp_err_t nvs_flash_erase()': (m: Machine) => (empty(m, USUAL), (stateOf(m).ready = false), OK),
  'esp_err_t nvs_flash_erase_partition(text part)': (m: Machine, part: string) => (has(m, part) ? (empty(m, part), OK) : ERRORS.ESP_ERR_NOT_FOUND),
  'esp_err_t nvs_flash_deinit_partition(text part)': (m: Machine, part: string) => (part === USUAL && (stateOf(m).ready = false), OK),
  'esp_err_t nvs_flash_deinit()': (m: Machine) => ((stateOf(m).ready = false), OK),
  'esp_err_t nvs_open(text name, int mode, nvs_handle_t* to)': open,
  'esp_err_t nvs_open_from_partition(text part, text name, int mode, nvs_handle_t* to)': (m: Machine, part: string, name: string, mode: number, to: Ref) => (has(m, part) ? open(m, name, mode, to, part) : ERRORS.ESP_ERR_NVS_PART_NOT_FOUND),
  'void nvs_close(nvs_handle_t handle)': (m: Machine, h: number) => void stateOf(m).open.delete(h),
  'esp_err_t nvs_commit(nvs_handle_t handle)': (m: Machine, h: number) => (stateOf(m).open.has(h) ? OK : GONE),
  ...Object.fromEntries(NUMBERS.flatMap(([name, type, kind]) => [
    [`esp_err_t nvs_set_${name}(nvs_handle_t handle, text key, ${type} value)`, (m: Machine, h: number, key: string, v: number) => put(m, h, key, { type: kind, value: v, text: String(v) })],
    [`esp_err_t nvs_get_${name}(nvs_handle_t handle, text key, any to)`, (m: Machine, h: number, key: string, to: unknown) => {
      const kept = find(m, h, key, kind);
      return typeof kept === 'number' ? kept : tell(to, kept.value as number);
    }],
  ])),
  'esp_err_t nvs_set_str(nvs_handle_t handle, text key, text value)': (m: Machine, h: number, key: string, v: string) => put(m, h, key, { type: 'STR', value: v, text: v }),
  'esp_err_t nvs_get_str(nvs_handle_t handle, text key, char* to, size_t* length)': (m: Machine, h: number, key: string, to: unknown, length: Ref) => fetch(m, h, key, 'STR', to, length, ({ value }) => putChars(m, to as Ref, value as string)),
  'esp_err_t nvs_set_blob(nvs_handle_t handle, text key, any from, size_t count)': (m: Machine, h: number, key: string, from: unknown, t: Type, count: number) => {
    const bytes = bytesAt(m, from, t, count);
    return put(m, h, key, { type: 'BLOB', value: bytes, text: hex(bytes) });
  },
  'esp_err_t nvs_get_blob(nvs_handle_t handle, text key, any to, size_t* length)': (m: Machine, h: number, key: string, to: unknown, t: Type, length: Ref) => fetch(m, h, key, 'BLOB', to, length, ({ value }) => putAt(m, to, t, value as number[])),
  'esp_err_t nvs_erase_key(nvs_handle_t handle, text key)': (m: Machine, h: number, key: string) => {
    const s = stateOf(m).open.get(h);
    return !s ? GONE : s.readOnly ? LOCKED : groups(m).get(s.name)!.delete(key) ? OK : MISSING;
  },
  'esp_err_t nvs_erase_all(nvs_handle_t handle)': (m: Machine, h: number) => {
    const s = stateOf(m).open.get(h);
    return !s ? GONE : s.readOnly ? LOCKED : (groups(m).get(s.name)!.clear(), OK);
  },
  'esp_err_t nvs_find_key(nvs_handle_t handle, text key, int* type)': (m: Machine, h: number, key: string, to: unknown) => {
    const kept = find(m, h, key);
    return typeof kept === 'number' ? kept : tell(to, KINDS[kept.type]);
  },
  'esp_err_t nvs_get_stats(const char* part, nvs_stats_t* to)': (m: Machine, part: unknown, to: Ref) => {
    if (!has(m, nameIn(part))) return ERRORS.ESP_ERR_NVS_PART_NOT_FOUND;
    const n = used(m);
    Object.assign(to.at[to.i] as number[], [n, PLACES - n, PLACES - n, PLACES + 126, groups(m).size]);
    return OK;
  },
  'esp_err_t nvs_get_used_entry_count(nvs_handle_t handle, size_t* to)': (m: Machine, h: number, to: Ref) => {
    const s = stateOf(m).open.get(h);
    return s ? tell(to, [...groups(m).get(s.name)!.values()].reduce((sum, kept) => sum + placesOf(kept), 0)) : GONE;
  },
  // Without a group it goes through all of them.
  'esp_err_t nvs_entry_find(const char* part, const char* group, int kind, nvs_iterator_t* to)': (m: Machine, where: unknown, group: unknown, kind: number, to: unknown, part = nameIn(where)) => (has(m, part) ? walk(m, nameIn(group) ? full(part, nameIn(group)) : undefined, part, kind, to) : (putIn(to, 0), MISSING)),
  'esp_err_t nvs_entry_find_in_handle(nvs_handle_t handle, int kind, nvs_iterator_t* to)': (m: Machine, h: number, kind: number, to: unknown) => {
    const s = stateOf(m).open.get(h);
    return s ? walk(m, s.name, '', kind, to) : (putIn(to, 0), GONE);
  },
  'esp_err_t nvs_entry_next(nvs_iterator_t* to)': (_m: Machine, to: Ref) => {
    const w = thingOf(to.at[to.i], Walk);
    if (!w) return WRONG;
    if (++w.at < w.rows.length) return OK;
    to.at[to.i] = 0;
    return MISSING;
  },
  'esp_err_t nvs_entry_info(nvs_iterator_t it, nvs_entry_info_t* to)': (_m: Machine, it: unknown, to: Ref) => {
    const row = thingOf(it, Walk)?.rows;
    const [group, key, kind] = row?.[thingOf(it, Walk)!.at] ?? [];
    if (group === undefined || !(to instanceof Ref)) return WRONG;
    Object.assign(to.at[to.i] as unknown[], [padded(group, 16), padded(key!, 16), kind]);
    return OK;
  },
  'void nvs_release_iterator(nvs_iterator_t it)': () => undefined,
};

export const NVS: Library = {
  functions: FUNCTIONS,
  constants: { NVS_READONLY: 0, NVS_READWRITE: 1, NVS_KEY_NAME_MAX_SIZE: 16, NVS_NS_NAME_MAX_SIZE: 16, NVS_PART_NAME_MAX_SIZE: 16, ...Object.fromEntries(Object.entries(KINDS).map(([name, n]) => [`NVS_TYPE_${name}`, n])), NVS_TYPE_ANY: 255 },
  code: 'typedef uint32_t nvs_handle_t; typedef uint32_t nvs_handle; typedef int nvs_open_mode_t; typedef int nvs_open_mode; typedef int nvs_type_t; struct nvs_stats_t { size_t used_entries; size_t free_entries; size_t available_entries; size_t total_entries; size_t namespace_count; }; typedef void *nvs_iterator_t; struct nvs_entry_info_t { char namespace_name[16]; char key[16]; nvs_type_t type; };',
  needs: ['esp_err.h'],
};
