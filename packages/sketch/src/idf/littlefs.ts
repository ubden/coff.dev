import { charsText } from '../compile.ts';
import { takes } from '../core.ts';
import { shapeOf } from '../libraries/store-fs.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { areaOf, filesIn, noArea, prepareFiles } from './areas.ts';
import { fields, log, put } from './kit.ts';
import { appOf, ERRORS } from './mode.ts';
import { mountAt, mountsOf, unmount, type Mount } from './vfs.ts';

/** esp_littlefs.h, the component joltwallet/littlefs: files and real folders in an area of the flash. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: NONE } = ERRORS;
const TAG = 'esp_littlefs';
const MOST = 3;
/** It has no limit of its own for open files. */
const FILES = 50;

/** An area has one name here, whether the program wrote it or not. */
const partOf = (m: Machine, label: unknown) => areaOf(m, label ? undefined : 'littlefs', label ? charsText(m, label as Ref) : undefined);
const mounted = (m: Machine, label: unknown): Mount | undefined => {
  const name = partOf(m, label)?.name;
  return mountsOf(m).find((x) => x.kind === 'littlefs' && x.area === name);
};
function open(m: Machine, label: unknown, format: boolean) {
  const part = partOf(m, label);
  if (!part) {
    log(m, 1, TAG, label ? `partition "${charsText(m, label as Ref)}" could not be found` : 'No data partition with subtype "littlefs" found');
    noArea(m, 'littlefs', label ? charsText(m, label as Ref) : undefined);
    return NONE;
  }
  const shape = shapeOf(m, 'littlefs', part.size);
  takes(m, 2000, 8000);
  const disk = filesIn(m, part, 'littlefs', shape);
  if (disk) return disk;
  // The component leaves the word for the number out, unless the settings ask for it.
  log(m, format ? 2 : 1, TAG, `mount failed, ${appOf(m)?.set['CONFIG_LITTLEFS_HUMAN_READABLE'] ? 'LFS_ERR_CORRUPT' : ''} (-84)${format ? '. formatting...' : ''}`);
  if (!format) {
    m.world.note('littlefs format', 'Bu alan LittleFS için henüz hazırlanmamış. İlk seferde hazırlansın diye .format_if_mount_failed = true yaz.', 'This area has not been prepared for LittleFS yet. Write .format_if_mount_failed = true and it is prepared the first time.');
    return FAIL;
  }
  takes(m, 2000, 200_000);
  return prepareFiles(m, part, 'littlefs', shape);
}

export const LITTLEFS_IDF: Library = {
  functions: {
    'esp_err_t esp_vfs_littlefs_register(const esp_vfs_littlefs_conf_t* conf)': (m: Machine, conf: Ref) => {
      const [base, label, , format, readOnly, , ] = fields(conf) as [unknown, unknown, unknown, number, number, number, number];
      if (!base) return m.stop('esp_vfs_littlefs_conf_t içine .base_path yaz: dosyaların yolu bununla başlar, "/littlefs" gibi.', 'Write .base_path into esp_vfs_littlefs_conf_t: the paths of the files begin with it, like "/littlefs".');
      const over = (why: number): number => (log(m, 1, TAG, 'Failed to initialize LittleFS'), why);
      if (mountsOf(m).filter((x) => x.kind === 'littlefs').length >= MOST) return log(m, 1, TAG, 'max mounted partitions reached'), over(STATE);
      if (mounted(m, label)) return log(m, 1, TAG, 'Partition already used'), over(STATE);
      const disk = open(m, label, format !== 0);
      if (typeof disk === 'number') return over(disk);
      const path = charsText(m, base as Ref);
      const result = mountAt(m, { base: path, kind: 'littlefs', disk: () => disk, most: FILES, open: new Set(), short: false, area: partOf(m, label)!.name, ...(readOnly && { readOnly: true }) });
      if (result !== OK) log(m, 1, TAG, `Failed to register Littlefs to "${path}"`);
      return result;
    },
    'esp_err_t esp_vfs_littlefs_unregister(const char* label)': (m: Machine, label: unknown) => {
      const mount = mounted(m, label);
      if (!mount) return log(m, 1, TAG, 'Partition was never registered.'), STATE;
      unmount(m, mount);
      return OK;
    },
    'bool esp_littlefs_mounted(const char* label)': (m: Machine, label: unknown) => Number(mounted(m, label) !== undefined),
    'esp_err_t esp_littlefs_info(const char* label, size_t* total, size_t* used)': (m: Machine, label: unknown, total: unknown, used: unknown) => {
      const disk = mounted(m, label)?.disk();
      if (!disk) return NONE;
      takes(m, 2000, 5000);
      put(total, disk.room);
      put(used, disk.used);
      return OK;
    },
    'esp_err_t esp_littlefs_format(const char* label)': (m: Machine, label: unknown) => {
      const mount = mounted(m, label);
      const disk = mount?.disk() ?? open(m, label, true);
      if (typeof disk === 'number') return disk;
      for (const f of mount?.open ?? []) f.lose();
      takes(m, 2000, 200_000);
      disk.clear();
      return OK;
    },
  },
  constants: { ESP_LITTLEFS_VERSION_MAJOR: 1, ESP_LITTLEFS_VERSION_MINOR: 23, ESP_LITTLEFS_VERSION_PATCH: 4 },
  code: `struct esp_vfs_littlefs_conf_t { const char *base_path; const char *partition_label; const esp_partition_t *partition; uint8_t format_if_mount_failed; uint8_t read_only; uint8_t dont_mount; uint8_t grow_on_mount; };`,
  needs: ['esp_err.h', 'esp_partition.h'],
};
