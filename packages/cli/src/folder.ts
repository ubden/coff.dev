import { Wrong } from '@coff/assistant';
import type { Lang } from '@coff/catalog';
import { belongsToProject, byFileName, CIRCUIT_FILE, FILE_ROOM, findLibraries, goneFiles, isZip, kindOf, textsOf, toFolder, unzip, writeProject, ZIP_ROOM, type Loose, type OwnLibrary, type ProgramFile, type Project } from '@coff/project';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';

export const isFolder = (path: string): boolean => !!statSync(path, { throwIfNoEntry: false })?.isDirectory();

/** The files of a folder and all below it. Links are left out: they may lead anywhere. So are folders of tools, whose names begin with a point. */
export function filesIn(folder: string, wanted: (name: string) => boolean = belongsToProject): Loose[] {
  const out: Loose[] = [];
  let all = 0;
  const go = (inside: string): void => {
    for (const e of readdirSync(join(folder, inside), { withFileTypes: true }).sort(byFileName)) {
      const name = inside ? `${inside}/${e.name}` : e.name;
      if (out.length >= ZIP_ROOM.entries || all > ZIP_ROOM.all) return;
      if (e.isDirectory()) {
        if (belongsToProject(`${name}/x`)) go(name);
      } else if (e.isFile() && wanted(name) && statSync(join(folder, name)).size <= ZIP_ROOM.file) {
        const data = readFileSync(join(folder, name));
        all += data.length;
        out.push({ name, data });
      }
    }
  };
  go('');
  return out;
}

export interface Source {
  code: string;
  files: ProgramFile[];
  python: boolean;
}

/** A program: one file, or a folder with all that belongs to it. The Arduino IDE opens `Lamp/Lamp.ino` with everything else in `Lamp`, and so does this. */
export function readSource(path: string, lang: Lang): Source {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const full = resolve(path);
  const folder = isFolder(full);
  if (!folder && !statSync(full, { throwIfNoEntry: false })?.isFile()) throw new Wrong(t(`${path} okunamıyor`, `cannot read ${path}`));
  const [name, called] = [basename(full), extname(full)];
  const python = called.toLowerCase() === '.py';
  // Any other file stands for itself.
  if (!folder && name !== 'main.py' && basename(dirname(full)) !== basename(full, called)) return { code: readFileSync(full, 'utf8').replace(/^\uFEFF/, ''), files: [], python };
  const root = folder ? full : dirname(full);
  const all = textsOf(filesIn(root));
  const top = all.filter((f) => !f.name.includes('/'));
  const main = folder ? (top.find((f) => f.name === `${basename(root)}.ino`) ?? top.find((f) => kindOf(f.name) === 'sketch') ?? top.find((f) => f.name === 'main.py')) : top.find((f) => f.name === name);
  if (!main) throw new Wrong(t(`${path} klasöründe .ino ya da main.py dosyası yok`, `the folder ${path} has no .ino file and no main.py`));
  const inPython = kindOf(main.name) === 'python';
  // The documents and pictures around a sketch are no part of it. MicroPython can open any file, so there they are.
  const files = all.filter((f) => f !== main && (inPython ? !['sketch', 'source', 'header'].includes(kindOf(f.name)) : !['python', 'other'].includes(kindOf(f.name)))).slice(0, FILE_ROOM.files);
  return { code: main.text, files, python: inPython };
}

/** The libraries in a .zip file, in a folder or in a single .py file. */
export async function readLibrary(path: string, lang: Lang): Promise<OwnLibrary[]> {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const called = basename(path).replace(/\.(zip|py)$/i, '');
  let files: Loose[];
  try {
    if (isFolder(path)) files = filesIn(path);
    else {
      const data = readFileSync(path);
      files = isZip(data) ? await unzip(data, belongsToProject) : [{ name: basename(path), data }];
    }
  } catch {
    throw new Wrong(t(`${path} okunamıyor`, `cannot read ${path}`));
  }
  const found = findLibraries(textsOf(files), called);
  if (!Array.isArray(found)) throw new Wrong(`${path}: ${found[lang]}`);
  return found;
}

/** Writes a circuit. In the folder of a project each program goes back into its own files. */
export function keep(path: string, project: Project): void {
  mkdirSync(dirname(path), { recursive: true });
  const before = basename(path) === CIRCUIT_FILE && existsSync(path) ? readFileSync(path, 'utf8') : '';
  const inFolder = /"folder"\s*:/.test(before);
  if (!inFolder) return writeFileSync(path, writeProject(project));
  const files = toFolder(project);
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
