import { charsText } from '../compile.ts';
import { takes } from '../core.ts';
import { shapeOf } from '../libraries/store-fs.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { crew } from '../tasks.ts';
import { areaOf, filesIn, noArea, prepareFiles } from './areas.ts';
import { refusing } from './errno.ts';
import { fields, log, put } from './kit.ts';
import { ERRORS } from './mode.ts';
import { mountAt, mountsOf, unmount, type Mount } from './vfs.ts';

/** esp_spiffs.h: files in an area of the flash, without folders. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: NONE } = ERRORS;
const TAG = 'SPIFFS';
/** What the file system says about a flash that holds nothing of it. */
const NO_FILES = -10025;
/** So many areas can be open at once. */
const MOST = 3;

/** Without a label a program means the first area for SPIFFS, and only the same way of writing finds it again. */
const mounted = (m: Machine, label: unknown): Mount | undefined => {
  const name = label ? charsText(m, label as Ref) : '';
  return mountsOf(m).find((x) => x.kind === 'spiffs' && x.area === name);
};
const partOf = (m: Machine, label: unknown) => areaOf(m, label ? undefined : 'spiffs', label ? charsText(m, label as Ref) : undefined);

/** SPIFFS empties the whole area at once, and a flash forgets slowly: about 50 ms for each 4 KB. */
function erase(m: Machine, size: number): void {
  const seconds = (size / 4096) * 0.05;
  m.time += seconds * 1e6;
  // Between two pieces the chip lets the others have a turn, so the watchdog has nothing to say.
  crew(m).breathe();
  if (seconds > 2) m.world.note('spiffs erase', `SPIFFS alanı hazırlanıyor. Bu, gerçek kartta da ${Math.round(seconds)} saniye kadar sürer ve yalnız ilk seferde olur. esp_littlefs.h bunu hemen yapar.`, `The area for SPIFFS is being prepared. That takes about ${Math.round(seconds)} seconds on a real board too, and only the first time. esp_littlefs.h does it at once.`);
}
/** Gives the files, or the reason why there are none. */
function open(m: Machine, label: unknown, format: boolean) {
  const part = partOf(m, label);
  if (!part) {
    log(m, 1, TAG, 'spiffs partition could not be found');
    noArea(m, 'spiffs', label ? charsText(m, label as Ref) : undefined);
    return NONE;
  }
  const shape = shapeOf(m, 'spiffs', part.size);
  takes(m, 2000, 30_000);
  const disk = filesIn(m, part, 'spiffs', shape);
  if (disk) return disk;
  log(m, format ? 2 : 1, TAG, `mount failed, ${NO_FILES}${format ? '. formatting...' : ''}`);
  if (!format) {
    m.world.note('spiffs format', 'Bu alan SPIFFS için henüz hazırlanmamış. İlk seferde hazırlansın diye .format_if_mount_failed = true yaz.', 'This area has not been prepared for SPIFFS yet. Write .format_if_mount_failed = true and it is prepared the first time.');
    return FAIL;
  }
  erase(m, part.size);
  return prepareFiles(m, part, 'spiffs', shape);
}

export const SPIFFS_IDF: Library = {
  functions: {
    'esp_err_t esp_vfs_spiffs_register(const esp_vfs_spiffs_conf_t* conf)': (m: Machine, conf: Ref) => {
      const [base, label, most, format] = fields(conf) as [unknown, unknown, number, number];
      if (!base) return m.stop('esp_vfs_spiffs_conf_t içine .base_path yaz: dosyaların yolu bununla başlar, "/spiffs" gibi.', 'Write .base_path into esp_vfs_spiffs_conf_t: the paths of the files begin with it, like "/spiffs".');
      if (mounted(m, label)) return STATE;
      if (mountsOf(m).filter((x) => x.kind === 'spiffs').length >= MOST) return log(m, 1, TAG, 'max mounted partitions reached'), STATE;
      const disk = open(m, label, format !== 0);
      if (typeof disk === 'number') return disk;
      return mountAt(m, { base: charsText(m, base as Ref), kind: 'spiffs', disk: () => disk, most, open: new Set(), short: false, area: label ? charsText(m, label as Ref) : '' });
    },
    'esp_err_t esp_vfs_spiffs_unregister(const char* label)': (m: Machine, label: unknown) => {
      const mount = mounted(m, label);
      if (!mount) return STATE;
      unmount(m, mount);
      return OK;
    },
    'bool esp_spiffs_mounted(const char* label)': (m: Machine, label: unknown) => Number(mounted(m, label) !== undefined),
    'esp_err_t esp_spiffs_info(const char* label, size_t* total, size_t* used)': (m: Machine, label: unknown, total: unknown, used: unknown) => {
      const disk = mounted(m, label)?.disk();
      if (!disk) return STATE;
      takes(m, 2000, 5000);
      put(total, disk.room);
      put(used, disk.used);
      return OK;
    },
    'esp_err_t esp_spiffs_format(const char* label)': (m: Machine, label: unknown) => {
      const mount = mounted(m, label);
      const disk = mount?.disk() ?? open(m, label, true);
      if (typeof disk === 'number') return disk;
      for (const f of mount?.open ?? []) f.lose();
      // An area that was not open yet is prepared by now.
      if (mount) erase(m, partOf(m, label)!.size);
      disk.clear();
      return OK;
    },
    'esp_err_t esp_spiffs_check(const char* label)': (m: Machine, label: unknown) => (mounted(m, label) ? (takes(m, 2000, 200_000), OK) : STATE),
    'esp_err_t esp_spiffs_gc(const char* label, size_t size)': (m: Machine, label: unknown, size: number) => {
      const disk = mounted(m, label)?.disk();
      if (!disk) return STATE;
      if (disk.room - disk.used >= size) return OK;
      refusing(m)('ENOSPC');
      return ERRORS.ESP_ERR_NOT_FINISHED;
    },
  },
  code: 'struct esp_vfs_spiffs_conf_t { const char *base_path; const char *partition_label; size_t max_files; bool format_if_mount_failed; };',
  needs: ['esp_err.h'],
};
