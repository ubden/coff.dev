import { belongsToProject, isWokwiFile, ZIP_ROOM, type Loose } from '@coff/project';

/** Folders in which nobody looks for a project: those of tools, and copies of other people's programs. */
const TOOLS = /(^|\/)(\.[^/]*|node_modules|__pycache__|build)\//;

/** The files of a folder that a person picked, without the name of that folder. Nothing is read that cannot belong to a project. */
export async function looseIn(files: Iterable<File>, wanted: (name: string) => boolean = (n) => belongsToProject(n) || isWokwiFile(n)): Promise<Loose[]> {
  const out: Loose[] = [];
  let all = 0;
  for (const f of files) {
    const name = f.webkitRelativePath.split('/').slice(1).join('/').normalize('NFC') || f.name;
    if (TOOLS.test(name) || !wanted(name) || f.size > ZIP_ROOM.file) continue;
    if (out.length >= ZIP_ROOM.entries || (all += f.size) > ZIP_ROOM.all) throw new Error('too big');
    out.push({ name, data: new Uint8Array(await f.arrayBuffer()) });
  }
  return out;
}

/** The name of the folder itself. */
export const folderName = (files: ArrayLike<File>): string => files[0]?.webkitRelativePath.split('/')[0] ?? '';
