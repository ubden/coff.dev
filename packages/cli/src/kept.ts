import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const { LOCALAPPDATA, XDG_CACHE_HOME } = process.env;
/** One file for all copies of the repository, so that it never grows beyond one catalogue. */
export const KEPT = {
  win32: join(LOCALAPPDATA || join(homedir(), 'AppData/Local'), 'Coff.dev/cache/catalogue.json'),
  darwin: join(homedir(), 'Library/Caches/Coff.dev/catalogue.json'),
}[process.platform as string] ?? join(XDG_CACHE_HOME || join(homedir(), '.cache'), 'coff.dev/catalogue.json');

/** What stands in each file, with the time and the size it had then. */
interface Kept {
  root: string;
  files: Record<string, [stamp: string, inside: unknown]>;
}

const read = (kept: string, root: string): Kept['files'] => {
  try {
    const { root: of, files } = JSON.parse(readFileSync(kept, 'utf8')) as Kept;
    return of === root && typeof files === 'object' && files ? files : {};
  } catch {
    return {};
  }
};

/**
 * Reads many small JSON files. Where a virus scanner looks into each file that is opened, 1,500 of them take seconds.
 * So all of them are kept in one, and only those that changed since then are opened again.
 */
export function readAll(paths: readonly string[], root: string, kept: string): unknown[] {
  const before = read(kept, root);
  const files: Kept['files'] = {};
  let fresh = false;
  for (const path of paths) {
    const { mtimeMs, size } = statSync(path);
    const stamp = `${mtimeMs} ${size}`;
    const old = Object.hasOwn(before, path) ? before[path] : undefined;
    fresh ||= old?.[0] !== stamp;
    files[path] = old?.[0] === stamp ? old : [stamp, JSON.parse(readFileSync(path, 'utf8'))];
  }
  if (fresh || Object.keys(before).length !== paths.length) keep(kept, { root, files });
  return paths.map((path) => files[path]![1]);
}

/** Another program that starts at the same time never sees half a file. Without a place to write it is only slower. */
function keep(kept: string, all: Kept) {
  const half = `${kept}.${process.pid}`;
  try {
    mkdirSync(dirname(kept), { recursive: true });
    writeFileSync(half, JSON.stringify(all));
    renameSync(half, kept);
  } catch {
    rmSync(half, { force: true });
  }
}
