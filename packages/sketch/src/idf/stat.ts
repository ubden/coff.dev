import type { Library } from '../library.ts';
import type { Ref, Machine } from '../machine.ts';
import { refusing } from './errno.ts';
import { fileOf, look, mkdir, writtenAt } from './files.ts';
import { fields } from './kit.ts';

/** sys/stat.h: what lies at a path, how large it is and when it was written. */

/** Everybody may do everything: these places for files know no owners. */
const [FOLDER, FILE, ALL] = [0o40000, 0o100000, 0o777];
/** The fields of struct stat: what it is and its size, and when it was written. */
const fill = (to: Ref, folder: boolean, size: number, time: number, block: number): number => {
  fields(to).splice(0, 13, 0, 0, (folder ? FOLDER : FILE) | ALL, 0, 0, 0, 0, folder ? 0 : size, 0, time, 0, block, Math.ceil(size / 512));
  return 0;
};
export const STAT: Library = {
  functions: {
    'int stat(text path, struct_stat* to)': (m: Machine, path: string, to: Ref) => {
      const found = look(m, path);
      if (typeof found === 'string') return refusing(m)(found);
      const { entry, mount } = found;
      return fill(to, entry.inside !== undefined, entry.size, writtenAt(mount, entry), mount.kind === 'fat' ? 0 : 512);
    },
    'int fstat(int which, struct_stat* to)': (m: Machine, n: number, to: Ref) => {
      const file = fileOf(m, n);
      if (!file?.entry) return refusing(m)('EBADF');
      return fill(to, false, file.end, writtenAt(file.mount, file.entry), file.mount.kind === 'fat' ? 0 : 512);
    },
    'int mkdir(text path, unsigned int mode)': mkdir,
  },
  constants: { S_IFMT: 0o170000, S_IFDIR: FOLDER, S_IFREG: FILE, S_IRWXU: 0o700, S_IRUSR: 0o400, S_IWUSR: 0o200, S_IXUSR: 0o100, S_IRWXG: 0o70, S_IRGRP: 0o40, S_IWGRP: 0o20, S_IXGRP: 0o10, S_IRWXO: 7, S_IROTH: 4, S_IWOTH: 2, S_IXOTH: 1 },
  code: `typedef unsigned int mode_t;
struct stat { int st_dev; unsigned int st_ino; mode_t st_mode; int st_nlink; int st_uid; int st_gid; int st_rdev; long st_size; time_t st_atime; time_t st_mtime; time_t st_ctime; long st_blksize; long st_blocks; };
typedef stat struct_stat;`,
  needs: ['errno.h', 'time.h'],
};
