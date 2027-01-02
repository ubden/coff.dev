import type { Disk } from '../devices/store-files.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import type { FileHandle } from './files.ts';
import { ERRORS, appOf } from './mode.ts';

/** esp_vfs.h: each place for files has a path of its own, such as "/sdcard", and a path of a program leads to one of them. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NO_MEM: FULL } = ERRORS;
/** The longest path of a place, and how many places there can be. Three of the eight belong to the console and to the sockets. */
const [LONGEST, MOST] = [15, 5];

export interface Mount {
  base: string;
  kind: 'fat' | 'spiffs' | 'littlefs';
  /** The files. Undefined: the card is out of its slot. */
  disk(): Disk | undefined;
  /** So many files can be open at once. */
  most: number;
  open: Set<FileHandle>;
  /** FAT knows long names only when the settings say so. */
  short: boolean;
  /** Bytes that belong together in FAT. */
  unit?: number;
  /** Bits in a second on the way to a card. */
  hertz?: number;
  /** The card behind it, or the number of the area in the flash. */
  card?: unknown;
  area?: string;
  readOnly?: boolean;
}
const tables = new WeakMap<Machine, Mount[]>();
export const mountsOf = (m: Machine): Mount[] => {
  let all = tables.get(m);
  if (!all) tables.set(m, (all = []));
  return all;
};

/** Gives a place for files its path. */
export function mountAt(m: Machine, mount: Mount): number {
  const { base } = mount;
  const all = mountsOf(m);
  // A path of its own begins with "/", has no "/" at the end and at most 15 letters. An empty one takes everything that is left.
  if (base && (base.length < 2 || base.length > LONGEST || !base.startsWith('/') || base.endsWith('/'))) {
    m.world.note(`base ${base}`, `"${base}" bir bağlama yolu olamaz. "/" ile başlar, sonunda "/" olmaz ve en çok ${LONGEST} harftir: "/sdcard" gibi.`, `"${base}" cannot be the path of a place for files. It begins with "/", has no "/" at its end and at most ${LONGEST} letters, like "/sdcard".`);
    return WRONG;
  }
  if (all.some((x) => x.base === base)) return STATE;
  if (all.length >= MOST) return FULL;
  all.push(mount);
  // A file that nobody closed before the board started again has lost what was written last.
  const disk = mount.disk();
  for (const { path } of disk?.list() ?? []) {
    const entry = disk!.find(path);
    if (!entry?.loose) continue;
    entry.loose = false;
    m.world.note(`lost ${path}`, `Kart yeniden başlamadan önce ${base}${path} kapatılmadı, bu yüzden son yazılanlar kayboldu. Yazdıktan sonra fclose(f); yaz.`, `${base}${path} was not closed before the board started again, so what was written last is lost. Write fclose(f); after writing.`);
  }
  return OK;
}
export function unmount(m: Machine, mount: Mount): void {
  for (const file of mount.open) file.lose();
  tables.set(m, mountsOf(m).filter((x) => x !== mount));
}

/** The place that a path leads to, and the rest of the path there. */
export function placeOf(m: Machine, path: string): { mount: Mount; path: string } | undefined {
  const [mount] = mountsOf(m)
    .filter(({ base }) => path.startsWith(base) && (path.length === base.length || path[base.length] === '/' || !base))
    .sort((a, b) => b.base.length - a.base.length);
  if (mount) return { mount, path: path.slice(mount.base.length) || '/' };
  const known = mountsOf(m).map((x) => `"${x.base}"`).join(', ');
  const [tr, en] = known ? [`Şu yollar var: ${known}.`, `These are the paths that there are: ${known}.`] : appOf(m) ? ['Önce bir yer bağla: esp_vfs_spiffs_register, esp_vfs_littlefs_register ya da esp_vfs_fat_sdspi_mount.', 'First give a place for files a path: esp_vfs_spiffs_register, esp_vfs_littlefs_register or esp_vfs_fat_sdspi_mount.'] : ['Bir Arduino programında dosyayı LittleFS.open("/dosya.txt", "r") ya da SD.open(...) ile aç. Yolu olan bir yer için ESP-IDF işlevi esp_vfs_littlefs_register kullanılır.', 'In an Arduino sketch open a file with LittleFS.open("/file.txt", "r") or SD.open(...). A place with a path of its own comes from the function esp_vfs_littlefs_register of ESP-IDF.'];
  m.world.note(`path ${path.slice(0, 40)}`, `"${path}" yolunda dosyalar için bir yer yok. ${tr}`, `There is no place for files at "${path}". ${en}`);
  return undefined;
}

export const VFS: Library = {
  functions: {
    'esp_err_t esp_vfs_register(const char* base, any vfs, void* context)': (m: Machine) => own(m),
    'esp_err_t esp_vfs_register_fs(const char* base, any vfs, int flags, void* context)': (m: Machine) => own(m),
    'esp_err_t esp_vfs_unregister(text base)': (m: Machine, base: string) => {
      const mount = mountsOf(m).find((x) => x.base === base);
      if (!mount) return STATE;
      unmount(m, mount);
      return OK;
    },
  },
  constants: { ESP_VFS_FLAG_DEFAULT: 1, ESP_VFS_FLAG_CONTEXT_PTR: 2, ESP_VFS_FLAG_READONLY_FS: 4, ESP_VFS_FLAG_STATIC: 8 },
  code: 'struct esp_vfs_t { int flags; }; struct esp_vfs_fs_ops_t { int flags; };',
  needs: ['esp_err.h', 'unistd.h', 'sys/stat.h', 'dirent.h', 'fcntl.h'],
};
function own(m: Machine): number {
  m.world.note('own vfs', 'Kendi yazdığın bir dosya sistemini esp_vfs_register ile eklemek burada yok. esp_spiffs.h, esp_littlefs.h ya da esp_vfs_fat.h kullan.', 'A file system that you wrote yourself cannot be added with esp_vfs_register here. Use esp_spiffs.h, esp_littlefs.h or esp_vfs_fat.h.');
  return ERRORS.ESP_ERR_NOT_SUPPORTED;
}
