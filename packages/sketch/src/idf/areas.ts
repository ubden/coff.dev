import { Disk, flashOf, type Flash, type Format, type Shape } from '../devices/store-files.ts';
import type { Machine } from '../machine.ts';
import { readPartitions, SCHEMES, type Partition } from '../partitions.ts';
import { SketchError } from '../problem.ts';
import { appOf } from './mode.ts';

/** How the flash of a board is shared out for a program of ESP-IDF, and the areas for files in it. */

const K = 1024;
/** What menuconfig gives a project that chose nothing: one program, settings, and no room for files. */
const SINGLE: Partition[] = [
  { name: 'nvs', type: 'data', sub: 'nvs', at: 0x9000, size: 24 * K },
  { name: 'phy_init', type: 'data', sub: 'phy', at: 0xf000, size: 4 * K },
  { name: 'factory', type: 'app', sub: 'factory', at: 0x10000, size: 1024 * K },
];
const bare = (text: string): string => text.replace(/^"(.*)"$/, '$1');

/** The table that the settings of a project name. `unused`: a list for a table lies in the project, but the settings do not name it. */
export function tableOf(set: Record<string, string>, files: readonly { name: string; text: string }[]): { table: Partition[]; unused?: string } {
  const named = (name: string) => files.find((f) => f.name === name || f.name.endsWith(`/${name}`));
  if (!set['CONFIG_PARTITION_TABLE_CUSTOM']) {
    const unused = files.find((f) => /partitions.*\.csv$/i.test(f.name))?.name;
    return { table: SINGLE, ...(unused && { unused }) };
  }
  const name = bare(set['CONFIG_PARTITION_TABLE_CUSTOM_FILENAME'] ?? 'partitions.csv');
  const file = named(name);
  const fail = (tr: string, en: string): never => {
    throw new SketchError({ line: 1, col: 1, length: 1, ...(file && { file: file.name }) }, tr, en);
  };
  if (!file) return fail(`Ayarlar belleğin paylaşımını "${name}" dosyasından istiyor, ama projede bu dosya yok. Dosyayı ekle ya da CONFIG_PARTITION_TABLE_CUSTOM satırını sil.`, `The settings want the partition table from the file "${name}", but the project has no such file. Add it, or delete the line with CONFIG_PARTITION_TABLE_CUSTOM.`);
  const chosen = Object.keys(set).map((key) => /^CONFIG_ESPTOOLPY_FLASHSIZE_(\d+)MB$/.exec(key)?.[1]).find(Boolean) ?? /\d+/.exec(set['CONFIG_ESPTOOLPY_FLASHSIZE'] ?? '')?.[0];
  const size = Number(chosen ?? 2);
  const table = readPartitions(file.text, Infinity);
  const end = Math.max(...table.map((p) => p.at + p.size));
  if (end > size * K * K) {
    const needs = [2, 4, 8, 16, 32].find((mb) => end <= mb * K * K);
    const line = needs && `CONFIG_ESPTOOLPY_FLASHSIZE_${needs}MB=y`;
    fail(
      `Bu paylaşım ${(end / K / K).toFixed(2)} MB ister, ama projenin belleği ${size} MB ile ayarlı.${chosen ? '' : ' Başka bir şey yazılmazsa 2 MB olur.'} ${line ? `sdkconfig.defaults dosyasına ${line} yaz.` : 'Bölümleri küçült.'}`,
      `This table takes ${(end / K / K).toFixed(2)} MB, but the project is set to a flash of ${size} MB.${chosen ? '' : ' It is 2 MB when nobody chooses.'} ${line ? `Write ${line} into sdkconfig.defaults.` : 'Make the partitions smaller.'}`,
    );
  }
  return { table };
}

/** The first area of data of this kind, or with this name. */
export function areaOf(m: Machine, sub: string | undefined, label: string | undefined): Partition | undefined {
  const table = appOf(m)?.table ?? m.world.chip.set?.table ?? SCHEMES['default']!;
  return table.find((p) => p.type === 'data' && (!sub || p.sub === sub) && (!label || p.name === label));
}
/** A program looked for an area that is not there: says how the project gets one. */
export function noArea(m: Machine, sub: Format, label: string | undefined): void {
  const row = `${label ?? 'storage'}, data, ${sub}, , 0xF0000,`;
  const app = appOf(m);
  const settings = 'CONFIG_PARTITION_TABLE_CUSTOM=y';
  const name = app?.unused ?? 'partitions.csv';
  const also = name.endsWith('partitions.csv') && !name.includes('/') ? '' : ` CONFIG_PARTITION_TABLE_CUSTOM_FILENAME="${name}"`;
  if (app?.unused) m.world.note('no area', `Projede ${name} var, ama ayarlar onu kullanmıyor. sdkconfig.defaults dosyasına ${settings}${also && ` ve${also}`} yaz.`, `The project has the file ${name}, but its settings do not use it. Write ${settings}${also && ` and${also}`} into sdkconfig.defaults.`);
  else if (app && !app.set['CONFIG_PARTITION_TABLE_CUSTOM']) m.world.note('no area', `Hazır paylaşımda dosyalar için yer yok. Projeye partitions.csv ekle: "nvs, data, nvs, 0x9000, 0x6000,", "phy_init, data, phy, 0xf000, 0x1000,", "factory, app, factory, 0x10000, 1M," ve "${row}" satırları. sdkconfig.defaults dosyasına da ${settings} yaz.`, `The usual partition table has no room for files. Add a file partitions.csv to the project with the lines "nvs, data, nvs, 0x9000, 0x6000,", "phy_init, data, phy, 0xf000, 0x1000,", "factory, app, factory, 0x10000, 1M," and "${row}". Write ${settings} into sdkconfig.defaults as well.`);
  else m.world.note('no area', `Belleğin paylaşımında böyle bir dosya alanı yok${label ? `: "${label}"` : ''}. partitions.csv dosyasına ${row} satırını ekle ya da programdaki adı düzelt.`, `The partition table has no such area for files${label ? `: "${label}"` : ''}. Add the line ${row} to partitions.csv, or correct the name in the program.`);
}

/** Areas besides the first one. The screen and the project know only the first. */
const others = new WeakMap<Flash, Map<string, { format: Format; disk: Disk }>>();
const isFirst = (m: Machine, part: Partition): boolean => {
  const table = appOf(m)?.table ?? m.world.chip.set?.table ?? SCHEMES['default']!;
  return table.find((p) => p.type === 'data' && ['fat', 'spiffs', 'littlefs'].includes(p.sub)) === part;
};

/** The files in an area, when it is ready for files of this kind. An area of another size does not find its old files again. */
export function filesIn(m: Machine, part: Partition, format: Format, shape: Shape): Disk | undefined {
  const flash = flashOf(m.world);
  if (!isFirst(m, part)) {
    const other = others.get(flash)?.get(part.name);
    return other?.format === format && other.disk.shape.room === shape.room ? other.disk : undefined;
  }
  // What the project kept lies there again.
  if (!flash.disk && flash.parked?.format === format) flash.prepare(format, shape);
  // The files of another language went away when this program was put on the board.
  flash.other = undefined;
  return flash.disk && flash.format === format && flash.disk.shape.room === shape.room ? flash.disk : undefined;
}
/** Makes an area ready for files of this kind, and empty. */
export function prepareFiles(m: Machine, part: Partition, format: Format, shape: Shape): Disk {
  const flash = flashOf(m.world);
  if (isFirst(m, part)) {
    if (flash.format && flash.format !== format && flash.disk?.list().length) m.world.note('format', 'Dosya alanı yeniden hazırlandı, içindeki eski dosyalar silindi.', 'The area for files was prepared again, and the old files in it are gone.');
    flash.parked = undefined;
    return flash.prepare(format, shape);
  }
  const disk = new Disk(shape);
  let all = others.get(flash);
  if (!all) others.set(flash, (all = new Map()));
  all.set(part.name, { format, disk });
  return disk;
}
