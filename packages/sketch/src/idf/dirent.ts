import { charsText } from '../compile.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { refusing } from './errno.ts';
import { folderAt } from './files.ts';
import { handleOf, padded, thingOf } from './kit.ts';

/** dirent.h: the names in a folder, one after the other. */

const [UNKNOWN, FILE, FOLDER] = [0, 1, 2];
const LONGEST = 256;

class Folder {
  readonly names: readonly { name: string; folder: boolean }[];
  /** One entry lies in the folder and is filled again each time. */
  readonly entry = new Ref([[0, 0, padded('', LONGEST)]], 0);
  at = 0;
  constructor(names: Folder['names']) {
    this.names = names;
  }
}
const of = (m: Machine, h: unknown): Folder | undefined => {
  const folder = thingOf(h, Folder);
  if (!folder) m.world.note('no folder', 'opendir başarısız oldu ve 0 (NULL) verdi, ama program ona bakmadan klasörü okuyor. Önce if (dir == NULL) ile bak.', 'opendir did not work and gave 0 (NULL), but the program reads the folder without looking at that. Check if (dir == NULL) first.');
  return folder;
};
export const DIRENT: Library = {
  functions: {
    'DIR* opendir(const char* path)': (m: Machine, path: unknown) => {
      const found = folderAt(m, charsText(m, path as Ref));
      if (typeof found === 'string') return refusing(m)(found), 0;
      return handleOf(new Folder(found.names));
    },
    'struct_dirent* readdir(DIR* folder)': (m: Machine, h: unknown) => {
      const folder = of(m, h);
      const next = folder?.names[folder.at];
      if (!folder || !next) return 0;
      folder.at++;
      folder.entry.at[0] = [0, next.folder ? FOLDER : FILE, padded(next.name.slice(0, LONGEST - 1), LONGEST)];
      return folder.entry;
    },
    'int closedir(DIR* folder)': (m: Machine, h: unknown) => {
      if (!of(m, h)) return refusing(m)('EBADF');
      (h as Ref).at[(h as Ref).i] = [0];
      return 0;
    },
    'void rewinddir(DIR* folder)': (m: Machine, h: unknown) => {
      const folder = of(m, h);
      if (folder) folder.at = 0;
    },
    'long telldir(DIR* folder)': (m: Machine, h: unknown) => of(m, h)?.at ?? -1,
    'void seekdir(DIR* folder, long to)': (m: Machine, h: unknown, to: number) => {
      const folder = of(m, h);
      if (folder) folder.at = Math.max(0, Math.min(folder.names.length, to));
    },
  },
  constants: { DT_UNKNOWN: UNKNOWN, DT_REG: FILE, DT_DIR: FOLDER },
  code: 'struct DIR { int n; };\nstruct dirent { int d_ino; uint8_t d_type; char d_name[256]; };\ntypedef dirent struct_dirent;',
  needs: ['errno.h'],
};
