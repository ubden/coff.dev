import { takes } from '../core.ts';
import { isShort, type Disk, type Entry } from '../devices/store-files.ts';
import { clockNow } from '../libraries/net-time.ts';
import type { Functions } from '../library.ts';
import type { Machine } from '../machine.ts';
import { openOf, take, type Open } from './descriptors.ts';
import { refusing, type Why } from './errno.ts';
import { log } from './kit.ts';
import { appOf } from './mode.ts';
import { placeOf, type Mount } from './vfs.ts';

/** Open files, and what can be done with a path. FAT, SPIFFS and LittleFS each say no in their own way. */

/** fcntl.h */
export const FLAGS = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_APPEND: 8, O_CREAT: 0x200, O_TRUNC: 0x400, O_EXCL: 0x800 };
/** The first number for a file, and how many numbers there are. The sockets have the last ones. */
const [FIRST, MOST] = [3, 51];
const TAGS = { fat: 'vfs_fat', spiffs: 'SPIFFS', littlefs: 'esp_littlefs' };

/** When a file was written last, in seconds since 1970. */
const written = new WeakMap<Entry, number>();
/** FAT begins in 1980 and has no other date for a board that does not know the time. */
export const writtenAt = (mount: Mount, entry: Entry): number => written.get(entry) ?? (mount.kind === 'fat' ? 315_532_800 : 0);

/** The blocks that go over the wires to a card, with a start sign, two bytes to check them and an answer. */
const blocks = (m: Machine, { hertz }: Mount, count: number): void => {
  if (hertz && count > 0) m.time += (count * 516 * 8e6) / hertz;
};

export class FileHandle implements Open {
  readonly mount: Mount;
  readonly path: string;
  readonly flags: number;
  /** Undefined: its place is gone. */
  entry: Entry | undefined;
  at = 0;
  /** How long the file is, with everything that this handle has written. */
  end: number;
  private loose = false;
  constructor(mount: Mount, path: string, entry: Entry, flags: number) {
    [this.mount, this.path, this.entry, this.flags] = [mount, path, entry, flags];
    this.end = entry.size;
  }
  get reads(): boolean {
    return (this.flags & 3) !== FLAGS.O_WRONLY;
  }
  get writes(): boolean {
    return (this.flags & 3) !== FLAGS.O_RDONLY;
  }
  /** The files, as long as they can be reached. */
  private disk(): Disk | undefined {
    return this.entry && this.mount.disk();
  }
  lose(): void {
    this.entry = undefined;
  }

  /** The next bytes, fewer at the end. A reason when there are none to get at all. `upTo`: stops behind this byte. */
  bytes(m: Machine, count: number, upTo?: number): Uint8Array | Why {
    if (!this.reads) return 'EBADF';
    if (!this.disk()) return 'EIO';
    const { entry, at, end } = this;
    let stop = Math.max(at, Math.min(end, at + count));
    if (upTo !== undefined) {
      const found = entry!.bytes.subarray(at, stop).indexOf(upTo);
      if (found >= 0) stop = at + found + 1;
    }
    blocks(m, this.mount, Math.ceil(stop / 512) - Math.ceil(at / 512));
    takes(m, 3 + stop - at, 0.5 + (stop - at) * 0.02);
    this.at = stop;
    return entry!.bytes.slice(at, stop);
  }
  /** Gives how many bytes found room. */
  add(m: Machine, bytes: ArrayLike<number>): number | Why {
    if (!this.writes) return 'EBADF';
    const disk = this.disk();
    if (!disk) return 'EIO';
    const entry = this.entry!;
    if (this.flags & FLAGS.O_APPEND) this.at = this.end;
    // Behind the end of a file there are zeros up to the place that was chosen.
    if (this.at > this.end) this.end += disk.put(entry, this.end, new Uint8Array(this.at - this.end), this.end);
    const count = this.at > this.end ? 0 : disk.put(entry, this.at, bytes, this.end);
    blocks(m, this.mount, Math.floor((this.at + count) / 512) - Math.floor(this.at / 512));
    takes(m, 6 + 2 * count, 1 + 0.05 * count);
    this.at += count;
    this.end = Math.max(this.end, this.at);
    if (count) this.loose = true;
    if (count < bytes.length) m.world.note(`full ${this.mount.base}`, `${this.mount.base} dolu, yazılanların bir bölümü sığmadı.`, `${this.mount.base} is full, and a part of what was written did not fit.`);
    return count || !bytes.length ? count : 'ENOSPC';
  }

  read(m: Machine, count: number, into: (bytes: readonly number[]) => void): number {
    const bytes = this.bytes(m, count);
    if (typeof bytes === 'string') return refusing(m)(bytes);
    into([...bytes]);
    return bytes.length;
  }
  write(m: Machine, bytes: readonly number[]): number {
    const count = this.add(m, bytes);
    return typeof count === 'string' ? refusing(m)(count) : count;
  }
  seek(m: Machine, offset: number, from: number): number {
    const to = offset + (from === 1 ? this.at : from === 2 ? this.end : 0);
    if (from < 0 || from > 2 || to < 0) return refusing(m)('EINVAL');
    takes(m, 10, 2);
    return (this.at = to);
  }
  /** The list of files learns how long the file is now. */
  sync(m: Machine): number {
    const disk = this.disk();
    if (!disk) return refusing(m)('EIO');
    if (!this.loose) return 0;
    this.loose = false;
    blocks(m, this.mount, 3);
    takes(m, 50, 30);
    written.set(this.entry!, Math.floor(clockNow(m)));
    disk.save(this.entry!, this.end);
    return 0;
  }
  close(m: Machine): number {
    this.mount.open.delete(this);
    const result = this.entry ? this.sync(m) : 0;
    this.entry = undefined;
    return result;
  }
  /** Makes the file longer or shorter. */
  cut(m: Machine, size: number): number {
    const disk = this.disk();
    if (!this.writes || size < 0) return refusing(m)('EINVAL');
    if (!disk) return refusing(m)('EIO');
    if (size > this.end) this.end += disk.put(this.entry!, this.end, new Uint8Array(size - this.end), this.end);
    this.end = size;
    this.loose = true;
    return this.sync(m);
  }
}

const cropped = (text: string): string => (text.length > 40 ? `${text.slice(0, 40)}…` : text);
/** Is this a name that the place can hold? FAT has names of 8 letters, a point and 3, unless the settings ask for long ones. */
function fits(m: Machine, { mount, path }: Place, disk: Disk): Why | undefined {
  const words = path.split('/').filter(Boolean);
  if (mount.short) {
    const bad = words.find((w) => !isShort(w));
    if (!bad) return undefined;
    m.world.note('long names', `"${cropped(bad)}" adı FAT için uzun ya da içinde kullanılamayan bir işaret var. ESP-IDF'de hazır ayarla bir ad en çok 8 harf, nokta ve 3 harftir: LOG.TXT gibi. Uzun adlar için sdkconfig.defaults dosyasına CONFIG_FATFS_LFN_HEAP=y yaz.`, `The name "${cropped(bad)}" is too long for FAT, or it has a sign that does not work. With the usual settings of ESP-IDF a name has at most 8 letters, a point and 3 letters, like LOG.TXT. Write CONFIG_FATFS_LFN_HEAP=y into sdkconfig.defaults for long names.`);
    return 'EINVAL';
  }
  const { longest, flat } = disk.shape;
  const long = flat ? path.length - 1 > longest : words.some((w) => w.length > longest);
  if (!long) return undefined;
  m.world.note('long name', `"${cropped(path)}" adı çok uzun. Burada en çok ${longest} harf olur.`, `The name "${cropped(path)}" is too long. There is room for ${longest} letters here.`);
  return mount.kind === 'fat' ? 'EINVAL' : 'ENAMETOOLONG';
}
interface Place {
  mount: Mount;
  path: string;
}
/** FAT without long names knows only capital letters. */
const spelled = ({ mount, path }: Place): string => (mount.short ? path.toUpperCase() : path);

/** Goes to a path, or says why that does not work. */
function at(m: Machine, path: string): (Place & { disk: Disk }) | Why {
  takes(m, 100, 30);
  const place = placeOf(m, path);
  if (!place) return 'ENOENT';
  const disk = place.mount.disk();
  if (!disk) return 'EIO';
  blocks(m, place.mount, 1);
  const bad = fits(m, place, disk);
  return bad ?? { ...place, disk };
}
/** The same for functions that give 0 or -1. */
const doing = (work: (m: Machine, place: Place & { disk: Disk }) => Why | undefined) => (m: Machine, path: string): number => {
  const place = at(m, path);
  const why = typeof place === 'string' ? place : work(m, place);
  return why ? refusing(m)(why) : 0;
};

/** The folder around a path is not there. */
function noFolder(m: Machine, { mount, path }: Place, disk: Disk): boolean {
  const folder = path.slice(0, path.lastIndexOf('/'));
  if (!folder || disk.shape.flat || disk.find(folder)?.inside) return false;
  m.world.note(`folder ${folder}`, `${mount.base}${folder} klasörü yok. Önce mkdir("${mount.base}${folder}", 0775); yaz.`, `There is no folder ${mount.base}${folder}. Write mkdir("${mount.base}${folder}", 0775); first.`);
  return true;
}

/** Opens a file and gives its number, or -1. */
export function openFile(m: Machine, path: string, flags: number): number {
  const no = refusing(m);
  const place = at(m, path);
  if (typeof place === 'string') return no(place);
  const { mount, disk } = place;
  const name = spelled(place);
  const writes = (flags & 3) !== 0;
  if (mount.readOnly && (writes || flags & (FLAGS.O_CREAT | FLAGS.O_TRUNC))) return no('EROFS');
  if (mount.open.size >= mount.most) {
    if (mount.kind === 'fat') log(m, 1, TAGS.fat, 'open: no free file descriptors');
    m.world.note(`files ${mount.base}`, `${mount.base} için en çok ${mount.most} dosya açık olabilir ve hepsi açık. İşin bitince fclose(f); yaz ya da .max_files sayısını büyüt.`, `At most ${mount.most} files can be open at ${mount.base}, and all of them are. Write fclose(f); when you are done with one, or make .max_files larger.`);
    return no('ENFILE');
  }
  let entry = disk.find(name);
  if (entry?.inside) return no(mount.kind === 'fat' ? 'EACCES' : 'EISDIR');
  if (entry && flags & FLAGS.O_CREAT && flags & FLAGS.O_EXCL) return no('EEXIST');
  if (!entry) {
    if (!(flags & FLAGS.O_CREAT)) {
      const near = disk.list().find((f) => f.path.toLowerCase() === name.toLowerCase());
      if (near) m.world.note(`case ${name}`, `"${path}" bulunamadı, ama "${mount.base}${near.path}" var. Büyük ve küçük harfler burada farklıdır.`, `"${path}" was not found, but there is "${mount.base}${near.path}". Capital and small letters are different here.`);
      return no('ENOENT');
    }
    if (noFolder(m, place, disk)) return no('ENOENT');
    entry = disk.make(name);
    if (!entry) return no('ENOSPC');
    written.set(entry, Math.floor(clockNow(m)));
  }
  if (flags & FLAGS.O_TRUNC && writes) disk.save(entry, 0);
  const file = new FileHandle(mount, name, entry, flags);
  const n = take(m, FIRST, MOST, file);
  if (n === undefined) return no('ENFILE');
  mount.open.add(file);
  return n;
}

const isOpen = (mount: Mount, name: string): boolean => [...mount.open].some((f) => f.path === name);
/** Takes a file away. An open one is a mistake of the program, which only LittleFS finds. */
export const unlink = doing((m, place) => {
  const { mount, disk } = place;
  const name = spelled(place);
  const entry = disk.find(name);
  if (mount.readOnly) return 'EROFS';
  if (!entry) return 'ENOENT';
  if (isOpen(mount, name)) {
    m.world.note(`unlink ${name}`, `${mount.base}${name} hâlâ açık. Silmeden önce fclose(f); yaz.`, `${mount.base}${name} is still open. Write fclose(f); before you delete it.`);
    if (mount.kind === 'littlefs') {
      log(m, 1, TAGS.littlefs, `Failed to unlink path "${name}". Has open FD.`);
      return 'EBUSY';
    }
  }
  if (entry.inside) {
    if (mount.kind !== 'fat') return 'EISDIR';
    if (entry.inside.size || entry.name === '/') return 'EACCES';
  }
  disk.drop(name);
  return undefined;
});
export const rmdir = doing((m, place) => {
  const { mount, disk } = place;
  if (mount.kind === 'spiffs') return flat(m);
  const entry = disk.find(spelled(place));
  if (mount.readOnly) return 'EROFS';
  if (!entry) return 'ENOENT';
  if (!entry.inside && mount.kind === 'littlefs') return 'ENOTDIR';
  if (entry.inside?.size) m.world.note(`rmdir ${place.path}`, `${mount.base}${place.path} klasörü silinmedi, çünkü boş değil. Önce içindekileri sil.`, `The folder ${mount.base}${place.path} was not deleted because it is not empty. Delete what is in it first.`);
  return disk.drop(spelled(place)) ? undefined : mount.kind === 'fat' ? 'EACCES' : 'ENOTEMPTY';
});
function flat(m: Machine): Why {
  m.world.note('spiffs folder', 'SPIFFS klasör bilmez, "/" yalnız dosya adının bir harfidir. mkdir yazmadan "/spiffs/kayit/a.txt" açabilirsin. Gerçek klasörler için esp_littlefs.h ya da FAT kullan.', 'SPIFFS knows no folders, "/" is only a letter in the name of a file. You can open "/spiffs/log/a.txt" without mkdir. Use esp_littlefs.h or FAT for real folders.');
  return 'ENOTSUP';
}
export const mkdir = doing((m, place) => {
  const { mount, disk } = place;
  if (mount.kind === 'spiffs') return flat(m);
  if (mount.readOnly) return 'EROFS';
  if (disk.find(spelled(place))) return 'EEXIST';
  if (noFolder(m, place, disk)) return 'ENOENT';
  return disk.make(spelled(place), true) ? undefined : 'ENOSPC';
});
export function rename(m: Machine, from: string, to: string): number {
  const no = refusing(m);
  const [a, b] = [at(m, from), at(m, to)];
  if (typeof a === 'string') return no(a);
  if (typeof b === 'string') return no(b);
  if (a.mount !== b.mount) return no('EXDEV');
  if (a.mount.readOnly) return no('EROFS');
  const [old, next] = [spelled(a), spelled(b)];
  if (!a.disk.find(old)) return no('ENOENT');
  if (a.mount.kind === 'littlefs' && (isOpen(a.mount, old) || isOpen(a.mount, next))) {
    log(m, 1, TAGS.littlefs, isOpen(a.mount, old) ? `Cannot rename; src "${old}" is open.` : `Cannot rename; dst "${next}" is open.`);
    return no('EBUSY');
  }
  if (old !== next && a.disk.find(next)) {
    // Only LittleFS puts the file in place of the other one.
    if (a.mount.kind !== 'littlefs' || a.disk.find(next)!.inside) {
      m.world.note(`rename ${next}`, `rename başarısız oldu, çünkü ${to} zaten var. Önce unlink("${to}"); ile sil.`, `rename did not work because ${to} is there already. Delete it first with unlink("${to}");`);
      return no('EEXIST');
    }
    a.disk.drop(next);
  }
  if (noFolder(m, b, b.disk)) return no('ENOENT');
  return old === next || a.disk.rename(old, next) ? 0 : no('EACCES');
}
/** What is at a path. */
export function look(m: Machine, path: string): { mount: Mount; entry: Entry; disk: Disk; path: string } | Why {
  const place = at(m, path);
  if (typeof place === 'string') return place;
  const entry = place.disk.find(spelled(place));
  // A folder in SPIFFS is only a part of the names. Nobody can ask about it, and not about the first one either.
  if (!entry || (place.mount.kind === 'spiffs' && entry.inside)) return 'ENOENT';
  return { mount: place.mount, disk: place.disk, entry, path: spelled(place) };
}
/** The same for opendir(), which SPIFFS always allows. */
export function folderAt(m: Machine, path: string): { mount: Mount; disk: Disk; names: { name: string; folder: boolean }[] } | Why {
  const place = at(m, path);
  if (typeof place === 'string') return place;
  const { mount, disk } = place;
  const name = spelled(place).replace(/(.)\/+$/, '$1');
  if (mount.kind === 'spiffs') {
    const before = name === '/' ? '/' : `${name}/`;
    return { mount, disk, names: disk.list().filter((f) => f.path.startsWith(before) && f.path.length > before.length).map((f) => ({ name: f.path.slice(before.length), folder: false })) };
  }
  const entry = disk.find(name);
  if (!entry) return 'ENOENT';
  if (!entry.inside) return mount.kind === 'fat' ? 'ENOENT' : 'ENOTDIR';
  const around = name === '/' ? '' : name;
  return { mount, disk, names: disk.inside(entry).map((e) => ({ name: mount.short ? disk.short(e, `${around}/${e.name}`) : e.name, folder: !!e.inside })) };
}

/** fcntl.h and the part of unistd.h that is about files. */
export const OPENS: Functions = { 'int open(text path, int flags, int mode = 0)': (m: Machine, path: string, flags: number) => openFile(m, path, flags), 'int creat(text path, int mode)': (m: Machine, path: string) => openFile(m, path, FLAGS.O_WRONLY | FLAGS.O_CREAT | FLAGS.O_TRUNC) };
export const PATHS: Functions = {
  'int unlink(text path)': unlink,
  'int rmdir(text path)': rmdir,
  'int access(text path, int how)': (m: Machine, path: string, how: number) => {
    const found = look(m, path);
    return typeof found === 'string' ? refusing(m)(found) : how & 2 && found.mount.readOnly ? refusing(m)('EACCES') : 0;
  },
  'int truncate(text path, long size)': (m: Machine, path: string, size: number) => {
    const n = openFile(m, path, FLAGS.O_RDWR);
    return n < 0 ? -1 : cutting(m, n, size, true);
  },
  'int ftruncate(int which, long size)': (m: Machine, n: number, size: number) => cutting(m, n, size),
};
function cutting(m: Machine, n: number, size: number, close = false): number {
  const file = fileOf(m, n);
  if (!file) return refusing(m)('EBADF');
  const result = file.cut(m, size);
  if (close) openOf(m).delete(n), file.close(m);
  return result;
}
/** The file with this number. */
export const fileOf = (m: Machine, n: number): FileHandle | undefined => {
  const it = openOf(m).get(n);
  return it instanceof FileHandle ? it : undefined;
};
/** Long names are an option of the settings. Arduino has them. */
export const shortNames = (m: Machine): boolean => {
  const set = appOf(m)?.set;
  return !!set && !['HEAP', 'STACK', 'BSS'].some((way) => set[`CONFIG_FATFS_LFN_${way}`]);
};
