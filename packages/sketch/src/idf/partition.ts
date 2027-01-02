import { charsText } from '../compile.ts';
import { after, takes } from '../core.ts';
import { flashOf, type Flash } from '../devices/store-files.ts';
import { sha256 } from '../hash.ts';
import { bytesAt, putAt } from '../libraries/store-bytes.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { SCHEMES, type Partition } from '../partitions.ts';
import type { Type } from '../types.ts';
import { handleOf, thingOf } from './kit.ts';
import { appOf, ERRORS } from './mode.ts';

/** esp_partition.h: the parts of the flash by their names, and the bytes in them. A flash only turns ones into zeros; erasing makes ones again. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_SIZE: SIZE } = ERRORS;
const [SECTOR, BLOCK] = [4096, 65_536];
const ANY = 0xff;

const SUBS: Record<string, number> = { ota: 0, phy: 1, nvs: 2, coredump: 3, nvs_keys: 4, efuse: 5, undefined: 6, fat: 0x81, spiffs: 0x82, littlefs: 0x83, factory: 0, test: 0x20, ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`ota_${i}`, 0x10 + i])) };
const kindOf = (p: Partition): number => p.number ?? (p.type === 'app' ? 0 : 1);
const subOf = (p: Partition): number => SUBS[p.sub] ?? (Number(p.sub) || 0);

/** One address for each part, so that a program may compare them. */
const places = new WeakMap<Machine, { table: readonly Partition[]; refs: Ref[] }>();
function all(m: Machine) {
  let here = places.get(m);
  if (!here) {
    const table = appOf(m)?.table ?? m.world.chip.set?.table ?? SCHEMES['default']!;
    here = { table, refs: table.map((p) => new Ref([[0, kindOf(p), subOf(p), p.at, p.size, SECTOR, Array.from({ length: 17 }, (_, i) => p.name.charCodeAt(i) || 0), 0, 0]], 0)) };
    places.set(m, here);
  }
  return here;
}
function partOf(m: Machine, ref: unknown): Partition {
  const at = ref instanceof Ref ? (ref.at[ref.i] as number[])[3] : undefined;
  return all(m).table.find((p) => p.at === at) ?? m.stop('Bu bölüm adresi boş (NULL): esp_partition_find_first(…) böyle bir bölüm bulamadı. Gerçek kart burada hata verip yeniden başlar.', 'This partition is empty (NULL): esp_partition_find_first(…) found no such one. A real board stops here with an error and starts again.');
}
/** Goes through the parts that fit. */
class Walk {
  readonly found: readonly Ref[];
  at = 0;
  constructor(found: readonly Ref[]) {
    this.found = found;
  }
}
function find(m: Machine, kind: number, sub: number, label: unknown): Ref[] {
  if (kind === ANY && sub !== ANY) return [];
  const { table, refs } = all(m);
  const name = label ? charsText(m, label as Ref) : undefined;
  return refs.filter((_, i) => {
    const p = table[i]!;
    return (kind === ANY || kind === kindOf(p)) && (sub === ANY || sub === subOf(p)) && (name === undefined || p.name === name);
  });
}

/** What programs wrote into the parts, in pieces of 4 KB. A piece that is not there is empty: every byte is 0xFF. */
const written = new WeakMap<Flash, Map<number, Uint8Array>>();
const sectorsOf = (m: Machine): Map<number, Uint8Array> => {
  const flash = flashOf(m.world);
  let list = written.get(flash);
  if (!list) written.set(flash, (list = new Map()));
  return list;
};
const FILES = ['nvs', 'fat', 'spiffs', 'littlefs', 'ota', 'phy'];
function look(m: Machine, p: Partition): void {
  if (p.type === 'app' || FILES.includes(p.sub)) m.world.note(`raw ${p.name}`, `"${p.name}" bölümünde programın, ayarların ya da dosyaların ham baytları burada görünmez: yalnız bu programın oraya yazdıkları okunur.`, `The raw bytes of the program, the settings or the files in the partition "${p.name}" are not shown here: only what this program wrote there itself can be read.`);
}
/** The program that runs lies there. The real driver stops the board rather than let it harm itself. */
function spare(m: Machine, p: Partition): void {
  if (all(m).table.find((x) => x.type === 'app') === p) m.stop(`"${p.name}" bölümünde çalışan programın kendisi var, üzerine yazılamaz. Gerçek kart burada durur ve yeniden başlar.`, `The running program itself lies in the partition "${p.name}", so nothing can be written there. A real board stops here and starts again.`);
}
function read(m: Machine, p: Partition, from: number, count: number): Uint8Array {
  const out = new Uint8Array(count).fill(255);
  const list = sectorsOf(m);
  for (let at = p.at + from, end = at + count; at < end; ) {
    const start = at - (at % SECTOR);
    const next = Math.min(end, start + SECTOR);
    const piece = list.get(start);
    if (piece) out.set(piece.subarray(at - start, next - start), at - p.at - from);
    at = next;
  }
  return out;
}
function write(m: Machine, p: Partition, to: number, bytes: ArrayLike<number>): void {
  const list = sectorsOf(m);
  let lost = false;
  for (let i = 0; i < bytes.length; i++) {
    const at = p.at + to + i;
    const start = at - (at % SECTOR);
    let piece = list.get(start);
    if (!piece) list.set(start, (piece = new Uint8Array(SECTOR).fill(255)));
    const was = piece[at - start]!;
    if ((was & bytes[i]!) !== bytes[i]!) lost = true;
    piece[at - start] = was & bytes[i]!;
  }
  if (lost) m.world.note(`flash full ${p.name}`, `"${p.name}" bölümünde dolu bir yere yazıldı, orada karışık değerler kaldı. Bellek yeniden yazılmadan önce silinmeli: esp_partition_erase_range(…);`, `Something was written over old bytes in the partition "${p.name}", and a mix of both is there now. The flash has to be erased before it is written again: esp_partition_erase_range(…);`);
}
const outside = (p: Partition, at: number, count: number): number => (at > p.size ? WRONG : count > p.size - at ? SIZE : OK);

const reads = (m: Machine, ref: unknown, from: number, to: unknown, t: Type, count: number): number => {
  const p = partOf(m, ref);
  const bad = outside(p, from, count);
  if (bad) return bad;
  look(m, p);
  takes(m, 20, 20 + count / 20);
  putAt(m, to, t, [...read(m, p, from, count)]);
  return OK;
};
const writes = (m: Machine, ref: unknown, to: number, from: unknown, t: Type, count: number): number => {
  const p = partOf(m, ref);
  const bad = outside(p, to, count);
  if (bad) return bad;
  spare(m, p);
  look(m, p);
  const bytes = bytesAt(m, from, t, count);
  // A page of 256 bytes takes about 0.7 ms.
  return after(m, 20 + Math.ceil(count / 256) * 700, () => (write(m, p, to, bytes), OK));
};

export const PARTITION: Library = {
  functions: {
    '__partitions_t esp_partition_find(int type, int subtype, const char* label)': (m: Machine, kind: number, sub: number, label: unknown) => {
      const found = find(m, kind, sub, label);
      return found.length ? handleOf(new Walk(found)) : 0;
    },
    'const esp_partition_t* esp_partition_find_first(int type, int subtype, const char* label)': (m: Machine, kind: number, sub: number, label: unknown) => find(m, kind, sub, label)[0] ?? 0,
    'const esp_partition_t* esp_partition_get(__partitions_t list)': (_m: Machine, h: unknown) => {
      const walk = thingOf(h, Walk);
      return walk?.found[walk.at] ?? 0;
    },
    '__partitions_t esp_partition_next(__partitions_t list)': (_m: Machine, h: unknown) => {
      const walk = thingOf(h, Walk);
      return walk && ++walk.at < walk.found.length ? h : 0;
    },
    'void esp_partition_iterator_release(__partitions_t list)': () => 0,
    'const esp_partition_t* esp_partition_verify(const esp_partition_t* part)': (m: Machine, ref: unknown) => {
      const [, kind, sub, at, size] = ref instanceof Ref ? (ref.at[ref.i] as number[]) : [];
      return all(m).refs.find((r) => ((f: number[]) => f[1] === kind && f[2] === sub && f[3] === at && f[4] === size)(r.at[r.i] as number[])) ?? 0;
    },
    'esp_err_t esp_partition_read(const esp_partition_t* part, size_t from, any to, size_t count)': reads,
    'esp_err_t esp_partition_read_raw(const esp_partition_t* part, size_t from, any to, size_t count)': reads,
    'esp_err_t esp_partition_write(const esp_partition_t* part, size_t to, any from, size_t count)': writes,
    'esp_err_t esp_partition_write_raw(const esp_partition_t* part, size_t to, any from, size_t count)': writes,
    'esp_err_t esp_partition_erase_range(const esp_partition_t* part, size_t from, size_t count)': (m: Machine, ref: unknown, from: number, count: number) => {
      const p = partOf(m, ref);
      const bad = outside(p, from, count) || (count % SECTOR ? SIZE : from % SECTOR ? WRONG : OK);
      if (bad) return bad;
      spare(m, p);
      look(m, p);
      // A whole block of 64 KB goes at once, in about 0.15 s. A single sector takes about 45 ms.
      let us = 20;
      for (let at = p.at + from, end = at + count; at < end; ) {
        const block = at % BLOCK === 0 && end - at >= BLOCK;
        us += block ? 150_000 : 45_000;
        at += block ? BLOCK : SECTOR;
      }
      return after(m, us, () => {
        const list = sectorsOf(m);
        for (const at of list.keys()) if (at >= p.at + from && at < p.at + from + count) list.delete(at);
        return OK;
      });
    },
    'esp_err_t esp_partition_mmap(const esp_partition_t* part, size_t from, size_t count, int memory, const void** to, uint32_t* handle)': (m: Machine, ref: unknown, from: number, count: number, _memory: number, to: Ref, handle: Ref) => {
      const p = partOf(m, ref);
      const bad = outside(p, from, count);
      if (bad) return bad;
      look(m, p);
      to.at[to.i] = new Ref([...read(m, p, from, count)], 0);
      handle.at[handle.i] = 1;
      return OK;
    },
    'void esp_partition_munmap(uint32_t handle)': () => 0,
    'esp_err_t esp_partition_get_sha256(const esp_partition_t* part, uint8_t* to)': (m: Machine, ref: unknown, to: Ref) => {
      const p = partOf(m, ref);
      look(m, p);
      takes(m, 20, p.size / 10);
      sha256(read(m, p, 0, p.size)).forEach((b, i) => (to.at[to.i + i] = b));
      return OK;
    },
    'uint32_t esp_partition_get_main_flash_sector_size()': () => SECTOR,
    'esp_err_t esp_partition_copy(const esp_partition_t* to, uint32_t at, const esp_partition_t* from, uint32_t start, size_t count)': (m: Machine, to: unknown, at: number, from: unknown, start: number, count: number) => {
      const [a, b] = [partOf(m, to), partOf(m, from)];
      const bad = outside(a, at, count) || outside(b, start, count);
      if (bad) return bad;
      spare(m, a);
      look(m, b);
      return after(m, 20 + Math.ceil(count / 256) * 700, () => (write(m, a, at, read(m, b, start, count)), OK));
    },
  },
  constants: {
    ESP_PARTITION_TYPE_APP: 0, ESP_PARTITION_TYPE_DATA: 1, ESP_PARTITION_TYPE_BOOTLOADER: 2, ESP_PARTITION_TYPE_PARTITION_TABLE: 3, ESP_PARTITION_TYPE_ANY: ANY, ESP_PARTITION_SUBTYPE_ANY: ANY,
    ESP_PARTITION_SUBTYPE_APP_FACTORY: 0, ESP_PARTITION_SUBTYPE_APP_OTA_MIN: 0x10, ESP_PARTITION_SUBTYPE_APP_OTA_MAX: 0x20, ESP_PARTITION_SUBTYPE_APP_TEST: 0x20,
    ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`ESP_PARTITION_SUBTYPE_APP_OTA_${i}`, 0x10 + i])),
    ...Object.fromEntries(['ota', 'phy', 'nvs', 'coredump', 'nvs_keys', 'undefined', 'fat', 'spiffs', 'littlefs'].map((name) => [`ESP_PARTITION_SUBTYPE_DATA_${name.toUpperCase()}`, SUBS[name]!])),
    ESP_PARTITION_SUBTYPE_DATA_EFUSE_EM: 5, ESP_PARTITION_SUBTYPE_DATA_ESPHTTPD: 0x80, ESP_PARTITION_MMAP_DATA: 0, ESP_PARTITION_MMAP_INST: 1, SPI_FLASH_SEC_SIZE: SECTOR,
  },
  code: `typedef int esp_partition_type_t; typedef int esp_partition_subtype_t; typedef int esp_partition_mmap_memory_t; typedef uint32_t esp_partition_mmap_handle_t;
struct esp_partition_t { void *flash_chip; esp_partition_type_t type; esp_partition_subtype_t subtype; uint32_t address; uint32_t size; uint32_t erase_size; char label[17]; bool encrypted; bool readonly; };
struct __partitions { int n; }; typedef __partitions *__partitions_t; typedef __partitions *esp_partition_iterator_t;
bool esp_partition_check_identity(const esp_partition_t *a, const esp_partition_t *b) { uint8_t x[32], y[32]; esp_partition_get_sha256(a, x); esp_partition_get_sha256(b, y); for (int i = 0; i < 32; i++) if (x[i] != y[i]) return false; return true; }`,
  needs: ['esp_err.h'],
};
