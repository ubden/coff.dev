import { Wrong } from '@coff/assistant';
import type { Item, Lang } from '@coff/catalog';
import { belongsToLibrary, belongsToProject, byFileName, CIRCUIT_FILE, FILE_ROOM, findLibraries, goneFiles, isZip, kindOf, readIdf, readLibraries, textOf, textsOf, toFolder, unzip, writeProject, ZIP_ROOM, type Loose, type OtherLanguage, type OwnLibrary, type ProgramFile, type Project } from '@coff/project';
import { FileFault, ownAssembly, savedFrom } from '@coff/sketch';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';

export const isFolder = (path: string): boolean => !!statSync(path, { throwIfNoEntry: false })?.isDirectory();

const mb = (bytes: number, lang: Lang): string => `${bytes / 1e6} MB`.replace('.', lang === 'tr' ? ',' : '.');
const tooBig = (path: string, lang: Lang, [files, all, file]: readonly number[] = [ZIP_ROOM.entries, ZIP_ROOM.all, ZIP_ROOM.file]): Wrong =>
  new Wrong(lang === 'tr' ? `${path} çok büyük. İçinde en çok ${files} dosya olabilir, toplam ${mb(all!, lang)} ve dosya başına ${mb(file!, lang)}` : `${path} is too big. It can have up to ${files} files, ${mb(all!, lang)} in all and ${mb(file!, lang)} for each file`);
/** What a library may have. */
const SHELF = [FILE_ROOM.parts, FILE_ROOM.all, FILE_ROOM.file];

/** The files of a folder and all below it. Links are left out: they may lead anywhere. So are folders of tools, whose names begin with a point. */
export function filesIn(folder: string, lang: Lang, wanted: (name: string) => boolean = belongsToProject): Loose[] {
  const out: Loose[] = [];
  let all = 0;
  const go = (inside: string): void => {
    for (const e of readdirSync(join(folder, inside), { withFileTypes: true }).sort(byFileName)) {
      const name = inside ? `${inside}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (belongsToProject(`${name}/x`)) go(name);
      } else if (e.isFile() && wanted(name)) {
        if (statSync(join(folder, name)).size > ZIP_ROOM.file) {
          // A film beside a sketch is no part of it. A program without one of its files is another program.
          if (kindOf(name) === 'other') continue;
          throw new Wrong(lang === 'tr' ? `${join(folder, name)} çok büyük. Bir dosya en çok ${mb(ZIP_ROOM.file, lang)} olabilir` : `${join(folder, name)} is too big. A file can have up to ${mb(ZIP_ROOM.file, lang)}`);
        }
        const data = readFileSync(join(folder, name));
        // Half of a folder would run with mistakes that nobody understands.
        if (out.length === ZIP_ROOM.entries || (all += data.length) > ZIP_ROOM.all) throw tooBig(folder, lang);
        out.push({ name, data });
      }
    }
  };
  go('');
  return out;
}

const TROUBLE: Record<string, readonly [tr: string, en: string]> = {
  ENOENT: ['böyle bir dosya ya da klasör yok', 'there is no such file or folder'],
  EACCES: ['buna izin yok', 'that is not allowed'],
  EPERM: ['buna izin yok', 'that is not allowed'],
  EROFS: ['buraya yazılamıyor', 'nothing can be written here'],
  ENOSPC: ['diskte yer kalmadı', 'the disk is full'],
  ENAMETOOLONG: ['bu ad çok uzun', 'this name is too long'],
  EISDIR: ['bu bir klasör, dosya değil', 'this is a folder, not a file'],
  ENOTDIR: ['yolun içinde klasör olmayan bir ad var', 'a name in this path is no folder'],
  EEXIST: ['bu adda bir şey zaten var', 'there is something with this name already'],
  EBUSY: ['başka bir program bunu kullanıyor', 'another program is using it'],
  EMFILE: ['aynı anda çok fazla dosya açık', 'too many files are open at once'],
};

/** What the system has against a file, in words of the person. */
export function inWords(e: NodeJS.ErrnoException, lang: Lang): string {
  const path = e.path && e.path.length > 120 ? `${e.path.slice(0, 120)}…` : e.path;
  // Windows calls a name that is too long a wrong one.
  const code = e.code === 'ENOENT' && (e.path ?? '').split(/[\\/]/).some((part) => part.length > 255) ? 'ENAMETOOLONG' : e.code;
  const why = TROUBLE[code ?? ''];
  return why ? `${path ? `${path}: ` : ''}${why[lang === 'tr' ? 0 : 1]}` : e.message;
}

export interface Source {
  code: string;
  files: ProgramFile[];
  /** Without it: an Arduino sketch. */
  language: OtherLanguage | undefined;
}

const COMPILED = /^\.(hex|ihx|elf|bin)$/i;
const ASSEMBLY = /^\.(s|asm)$/i;

/** A program: one file, or a folder with all that belongs to it. The Arduino IDE opens `Lamp/Lamp.ino` with everything else in `Lamp`, and so does this. */
export function readSource(path: string, lang: Lang): Source {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const full = resolve(path);
  const folder = isFolder(full);
  if (!folder && !statSync(full, { throwIfNoEntry: false })?.isFile()) throw new Wrong(t(`${path} okunamıyor`, `cannot read ${path}`));
  const [name, called] = [basename(full), extname(full)];
  if (!folder && COMPILED.test(called)) {
    try {
      return { code: savedFrom(name, readFileSync(full)), files: [], language: 'compiled' };
    } catch (e) {
      throw e instanceof FileFault ? new Wrong(`${path}: ${e[lang]}`) : e;
    }
  }
  const language = called.toLowerCase() === '.py' ? 'python' : ASSEMBLY.test(called) ? 'assembly' : undefined;
  // Any other file stands for itself.
  if (!folder && name !== 'main.py' && basename(dirname(full)) !== basename(full, called)) {
    const code = textOf(readFileSync(full), true)?.replace(/^\uFEFF/, '');
    if (code === undefined) throw new Wrong(t(`${path} bir metin dosyası değil`, `${path} is no text file`));
    return { code: language === 'assembly' ? ownAssembly(name, code) : code, files: [], language };
  }
  const root = folder ? full : dirname(full);
  const all = textsOf(filesIn(root, lang));
  const top = all.filter((f) => !f.name.includes('/'));
  const main = folder ? (top.find((f) => f.name === `${basename(root)}.ino`) ?? top.find((f) => kindOf(f.name) === 'sketch') ?? top.find((f) => f.name === 'main.py') ?? top.find((f) => /\.(s|asm)$/i.test(f.name))) : top.find((f) => f.name === name);
  const idf = folder && !main ? readIdf(basename(root), all.filter((f) => !['python', 'assembly'].includes(kindOf(f.name)))) : undefined;
  if (!main && !idf) throw new Wrong(t(`${path} klasöründe .ino, main.py, .S ya da app_main() olan bir dosya yok`, `the folder ${path} has no .ino file, no main.py, no .S file and none with app_main()`));
  const inPython = !!main && kindOf(main.name) === 'python';
  // The documents and pictures around a sketch are no part of it. MicroPython can open any file, so there they are.
  const files = idf?.files ?? all.filter((f) => f !== main && (inPython ? !['sketch', 'source', 'header'].includes(kindOf(f.name)) : !['python', 'other'].includes(kindOf(f.name))));
  if (files.length > FILE_ROOM.files) throw new Wrong(t(`${path} klasöründe ${files.length + 1} dosya var. Bir programda en çok ${FILE_ROOM.files} dosya olabilir`, `the folder ${path} has ${files.length + 1} files. A program can have up to ${FILE_ROOM.files}`));
  if (!main) return { code: idf!.code, files, language: undefined };
  const own = ASSEMBLY.test(extname(main.name));
  return { code: own ? ownAssembly(main.name, main.text) : main.text, files, language: inPython ? 'python' : own ? 'assembly' : undefined };
}

/** The libraries in a .zip file, in a folder or in a single .py file. */
export async function readLibrary(path: string, lang: Lang): Promise<OwnLibrary[]> {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const called = basename(path).replace(/\.(zip|py)$/i, '');
  let files: Loose[];
  try {
    if (isFolder(path)) files = filesIn(path, lang, belongsToLibrary);
    else {
      const data = readFileSync(path);
      files = isZip(data) ? await unzip(data, belongsToLibrary) : [{ name: basename(path), data }];
    }
  } catch (e) {
    const why = (e as Error).message;
    if (e instanceof Wrong || why === 'too big') throw tooBig(path, lang, SHELF);
    if (why === 'method') throw new Wrong(t(`${path} parolalı ya da alışılmadık bir yolla sıkıştırılmış. Klasörünü ver ya da yeniden ziple`, `${path} has a password or is packed in a rare way. Give its folder, or zip it again`));
    throw new Wrong(t(`${path} okunamıyor`, `cannot read ${path}`));
  }
  const found = findLibraries(textsOf(files), called);
  if (!Array.isArray(found)) throw new Wrong(`${path}: ${found[lang]}`);
  try {
    return readLibraries(found);
  } catch {
    throw tooBig(path, lang, SHELF);
  }
}

/** Writes a circuit. In the folder of a project each program goes back into its own files. `itemOf` finds the items. */
export function keep(path: string, project: Project, itemOf: (id: string) => Item | undefined): void {
  mkdirSync(dirname(path), { recursive: true });
  const before = basename(path) === CIRCUIT_FILE && existsSync(path) ? readFileSync(path, 'utf8') : '';
  const inFolder = /"folder"\s*:/.test(before);
  if (!inFolder) return writeFileSync(path, writeProject(project));
  const files = toFolder(project, itemOf);
  const root = realpathSync(dirname(path));
  const place = (name: string): string => {
    const to = join(root, name);
    // Somebody may have put a link there that leads out of the project.
    for (let at = to; at !== root; at = dirname(at)) if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Wrong(`${name}: symbolic link`);
    return to;
  };
  const all = [...files].map(([name, text]) => [place(name), text] as const);
  const gone = goneFiles(before, files).map(place);
  for (const [to, text] of all) {
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, text);
  }
  for (const to of gone) rmSync(to, { force: true });
}

/** The project with these libraries. One with the same name is replaced. */
export function withLibraries(project: Project, added: readonly OwnLibrary[]): Project {
  if (!added.length) return project;
  const names = new Set(added.map((l) => l.name.toLowerCase()));
  return { ...project, libraries: [...(project.libraries ?? []).filter((l) => !names.has(l.name.toLowerCase())), ...added] };
}
