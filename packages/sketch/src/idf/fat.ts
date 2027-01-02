import { charsText } from '../compile.ts';
import { takes } from '../core.ts';
import type { Disk, Shape } from '../devices/store-files.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { areaOf, filesIn, noArea, prepareFiles } from './areas.ts';
import { cardOf, leaveCard } from './card.ts';
import { shortNames } from './files.ts';
import { fields, log, put } from './kit.ts';
import { ERRORS } from './mode.ts';
import { mountAt, mountsOf, unmount, type Mount } from './vfs.ts';

/** esp_vfs_fat.h: files as computers keep them, on a memory card or in an area of the flash. */

const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: NONE, ESP_ERR_NO_MEM: FULL } = ERRORS;
const [FLASH, CARD] = ['vfs_fat_spiflash', 'vfs_fat_sdmmc'];
/** So many places can hold FAT at once. */
const MOST = 2;
const SECTOR = 4096;

/**
 * What is left of an area in the flash for files. Wear levelling keeps one sector for its settings, one to move things around and two
 * copies of a list with 16 bytes for each sector. FAT takes one sector in front, two lists of blocks and the first folder.
 */
function shapeIn(size: number): Shape {
  const list = Math.ceil((64 + (size / SECTOR) * 16) / SECTOR);
  const sectors = size / SECTOR - 2 * list - 2;
  const root = sectors <= 128 ? 1 : 4;
  const table = Math.max(1, Math.ceil(((sectors + 2) * (sectors > 4085 ? 2 : 1.5)) / SECTOR));
  return { room: Math.max(0, sectors - 1 - 2 * table - root) * SECTOR, block: SECTOR, taken: 0, caseless: true, longest: 255 };
}
const settings = (config: Ref, sector = SECTOR): { format: boolean; most: number; unit: number } => {
  const [format, most, unit] = fields(config) as [number, number, number];
  return { format: format !== 0, most: Math.max(1, most), unit: Math.min(Math.max(unit, sector), 128 * sector) };
};
const places = (m: Machine): Mount[] => mountsOf(m).filter((x) => x.kind === 'fat');
const at = (m: Machine, base: unknown): Mount | undefined => places(m).find((x) => x.base === charsText(m, base as Ref));
const space = (disk: Disk): [total: number, free: number] => [disk.room, disk.room - disk.used];
/** Programs count their areas of the flash from 0 on. */
const numbers = new WeakMap<Mount, number>();

function inFlash(m: Machine, base: Ref, label: unknown, config: Ref, readOnly: boolean): number {
  const name = label ? charsText(m, label as Ref) : undefined;
  const part = areaOf(m, 'fat', name);
  if (!part) {
    log(m, 1, FLASH, `esp_vfs_fat_spiflash_mount_${readOnly ? 'ro' : 'rw_wl'}(${readOnly ? 352 : 160}): Failed to find FATFS partition (type='data', subtype='fat', partition_label='${name ?? '(null)'}'). Check the partition table.`);
    noArea(m, 'fat', name);
    return NONE;
  }
  if (places(m).length >= MOST) return FULL;
  const { format, most, unit } = settings(config);
  const shape = shapeIn(part.size);
  takes(m, 2000, 20_000);
  let disk = filesIn(m, part, 'fat', shape);
  if (!disk && (!format || readOnly)) {
    if (readOnly) log(m, 2, FLASH, 'f_mount failed (13)');
    else log(m, 1, FLASH, 'f_mount failed with error: "No filesystem detected" [13]. (This may indicate corrupt FS, or attempt to mount read-only fatfsgen image for write)');
    m.world.note('fat format', 'Bu alan FAT için henüz hazırlanmamış. İlk seferde hazırlansın diye .format_if_mount_failed = true yaz.', 'This area has not been prepared for FAT yet. Write .format_if_mount_failed = true and it is prepared the first time.');
    return FAIL;
  }
  if (!disk) {
    log(m, 2, FLASH, 'FatFS mount (f_mount) failed with error: "No filesystem detected" [13]. Retrying after format...');
    log(m, 3, FLASH, `Formatting FATFS partition, allocation unit size=${unit}`);
    takes(m, 2000, 300_000);
    disk = prepareFiles(m, part, 'fat', shape);
    log(m, 3, FLASH, 'Mounting again');
  }
  const own = disk;
  const mount: Mount = { base: charsText(m, base), kind: 'fat', disk: () => own, most, unit, open: new Set(), short: shortNames(m), area: part.name, ...(readOnly && { readOnly }) };
  const result = mountAt(m, mount);
  if (result === OK) numbers.set(mount, places(m).filter((x) => x.area !== undefined).length - 1);
  return result;
}
function clear(mount: Mount): number {
  const disk = mount.disk();
  if (!disk) return FAIL;
  for (const f of mount.open) f.lose();
  disk.clear();
  return OK;
}

export const FAT: Library = {
  functions: {
    'esp_err_t __fat_card(const char* base, const esp_vfs_fat_mount_config_t* config, sdmmc_card_t* card)': (m: Machine, base: Ref, config: Ref, card: Ref) => {
      const found = cardOf(m, card);
      if (places(m).length >= MOST) return log(m, 1, CARD, 'mount_prepare failed'), FULL;
      const disk = found?.files();
      if (!found || !disk) return FAIL;
      takes(m, 2000, 10_000);
      const result = mountAt(m, { base: charsText(m, base), kind: 'fat', disk: found.files, ...settings(config, 512), open: new Set(), short: shortNames(m), hertz: found.hertz, card: found });
      if (result !== OK) log(m, 1, CARD, `mount_to_vfs failed (0x${result.toString(16)}).`);
      return result;
    },
    'esp_err_t __fat_leave(const char* base, sdmmc_card_t* card)': (m: Machine, base: unknown, card: Ref) => {
      const found = card ? cardOf(m, card) : undefined;
      const mount = found && places(m).find((x) => x.card === found);
      if (!mount) return WRONG;
      unmount(m, mount);
      leaveCard(m, card);
      return at(m, base) ? STATE : OK;
    },
    'esp_err_t esp_vfs_fat_sdcard_format_cfg(const char* base, sdmmc_card_t* card, esp_vfs_fat_mount_config_t* config)': (m: Machine, _base: unknown, card: unknown, config: unknown) => {
      if (!card) return log(m, 1, CARD, 'card not initialized'), STATE;
      const found = cardOf(m, card as Ref);
      const mount = found && places(m).find((x) => x.card === found);
      if (!mount) return log(m, 1, CARD, 'card driver not registered'), STATE;
      if (config) mount.unit = settings(config as Ref, 512).unit;
      log(m, 3, CARD, `Formatting card, allocation unit size=${mount.unit}`);
      takes(m, 2000, 1_500_000);
      return clear(mount);
    },
    'esp_err_t esp_vfs_fat_spiflash_mount_rw_wl(const char* base, const char* label, const esp_vfs_fat_mount_config_t* config, wl_handle_t* handle)': (m: Machine, base: Ref, label: unknown, config: Ref, handle: unknown) => {
      const result = inFlash(m, base, label, config, false);
      if (result === OK) put(handle, numbers.get(at(m, base)!) ?? 0);
      return result;
    },
    'esp_err_t esp_vfs_fat_spiflash_mount_ro(const char* base, const char* label, const esp_vfs_fat_mount_config_t* config)': (m: Machine, base: Ref, label: unknown, config: Ref) => inFlash(m, base, label, config, true),
    'esp_err_t esp_vfs_fat_spiflash_unmount_rw_wl(const char* base, wl_handle_t handle)': (m: Machine, base: unknown, handle: number) => {
      const mount = at(m, base);
      if (!mount || numbers.get(mount) !== handle) return log(m, 1, FLASH, `esp_vfs_fat_spiflash_unmount_rw_wl(227): partition isn't registered, call esp_vfs_fat_spiflash_mount_rw_wl first`), STATE;
      unmount(m, mount);
      return OK;
    },
    'esp_err_t esp_vfs_fat_spiflash_unmount_ro(const char* base, const char* label)': (m: Machine, base: unknown) => {
      const mount = at(m, base);
      if (!mount?.readOnly) return log(m, 1, FLASH, `esp_vfs_fat_spiflash_unmount_ro(405): partition isn't registered, call esp_vfs_fat_spiflash_mount_ro first`), STATE;
      unmount(m, mount);
      return OK;
    },
    'esp_err_t esp_vfs_fat_spiflash_format_cfg_rw_wl(const char* base, const char* label, esp_vfs_fat_mount_config_t* config)': (m: Machine, base: unknown, label: unknown, config: unknown) => {
      const mount = at(m, base);
      if (mount) {
        if (config) mount.unit = settings(config as Ref).unit;
        log(m, 3, FLASH, `Formatting FATFS partition, allocation unit size=${mount.unit}`);
        takes(m, 2000, 300_000);
        return clear(mount);
      }
      const part = areaOf(m, 'fat', label ? charsText(m, label as Ref) : undefined);
      if (!part) return noArea(m, 'fat', label ? charsText(m, label as Ref) : undefined), NONE;
      takes(m, 2000, 300_000);
      prepareFiles(m, part, 'fat', shapeIn(part.size));
      return OK;
    },
    'esp_err_t esp_vfs_fat_info(const char* base, uint64_t* total, uint64_t* free)': (m: Machine, base: unknown, total: unknown, free: unknown) => {
      const mount = at(m, base);
      if (!mount) return STATE;
      const disk = mount.disk();
      if (!disk) return log(m, 1, 'vfs_fat', 'Failed to get number of free clusters (1)'), FAIL;
      takes(m, 2000, mount.hertz ? 20_000 : 2000);
      const [all, left] = space(disk);
      put(total, all);
      put(free, left);
      return OK;
    },
  },
  code: `typedef int wl_handle_t;
struct FATFS { int n; };
struct esp_vfs_fat_mount_config_t { bool format_if_mount_failed; int max_files; size_t allocation_unit_size; bool disk_status_check_enable; bool use_one_fat; };
typedef esp_vfs_fat_mount_config_t esp_vfs_fat_sdmmc_mount_config_t;
esp_err_t esp_vfs_fat_sdcard_format(const char *base, sdmmc_card_t *card) { return esp_vfs_fat_sdcard_format_cfg(base, card, NULL); }
esp_err_t esp_vfs_fat_spiflash_format_rw_wl(const char *base, const char *label) { return esp_vfs_fat_spiflash_format_cfg_rw_wl(base, label, NULL); }
esp_err_t __fat_mount(const char *base, const sdmmc_host_t *host, const esp_vfs_fat_mount_config_t *config, sdmmc_card_t **out) {
  sdmmc_card_t *card = new sdmmc_card_t();
  esp_err_t e = sdmmc_card_init(host, card);
  __card_says(2, e);
  if (e == ESP_OK) e = __fat_card(base, config, card);
  if (e != ESP_OK) { delete card; return e; }
  if (out != NULL) *out = card;
  return ESP_OK;
}
esp_err_t esp_vfs_fat_sdspi_mount(const char *base, const sdmmc_host_t *host, const sdspi_device_config_t *slot, const esp_vfs_fat_mount_config_t *config, sdmmc_card_t **out) {
  sdmmc_host_t own = *host;
  esp_err_t e = sdspi_host_init_device(slot, &own.slot);
  __card_says(1, e);
  if (e != ESP_OK) return e;
  e = __fat_mount(base, &own, config, out);
  if (e != ESP_OK) sdspi_host_remove_device(own.slot);
  return e;
}
esp_err_t esp_vfs_fat_sdcard_unmount(const char *base, sdmmc_card_t *card) {
  esp_err_t e = __fat_leave(base, card);
  if (e != ESP_ERR_INVALID_ARG) delete card;
  return e;
}
esp_err_t esp_vfs_fat_sdmmc_mount(const char *base, const sdmmc_host_t *host, const void *slot, const esp_vfs_fat_mount_config_t *config, sdmmc_card_t **out) {
  esp_err_t e = sdmmc_host_init();
  if (e == ESP_OK) e = sdmmc_host_init_slot(host->slot, (const sdmmc_slot_config_t *)slot);
  __card_says(1, e);
  if (e != ESP_OK) return e;
  e = __fat_mount(base, host, config, out);
  if (e != ESP_OK) sdmmc_host_deinit_slot(host->slot);
  return e;
}`,
  constants: { WL_INVALID_HANDLE: -1 },
  needs: ['esp_err.h', 'esp_log.h', 'sdmmc_cmd.h', 'driver/sdspi_host.h', 'driver/sdmmc_types.h', 'esp_vfs.h'],
};
