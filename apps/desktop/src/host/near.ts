import { aroundCircuit, bytesLike, CIRCUIT_FILE, textsOf, type Items } from '@coff/project';
import { Link, Newer, plain, type Disk } from '../../../vscode/src/link.ts';
import { readable } from '../assistant/follow.ts';
import { ask } from '../shell.ts';
import { HostFile } from './host-file.ts';

// A circuit and its programs in a folder on this computer, which other programs change too. An editor does the same for us
// in apps/vscode. Here the page does it alone, through the window of the installed program or through the browser.

/** The folder of a circuit.coff, however this page reaches it. A stamp is another one after each change of a file. */
export interface Place {
  /** Where the circuit is, when that is known. */
  path?: string;
  /** All names next to the circuit, and the files there and in these folders with their stamps. */
  look(folders: readonly string[]): Promise<{ beside: string[]; files: [name: string, stamp: string][] }>;
  /** Without `data` it is still the one with the stamp `known`. Throws when it cannot be read. */
  read(name: string, known: string): Promise<{ stamp: string; data?: Uint8Array }>;
  /** `was`: the stamp of the file that gets another text. Throws `Newer` when it is a later one, or when there is one and there was none. */
  write(name: string, data: Uint8Array, was: string | undefined): Promise<void>;
  /** `keep`: it goes where the person can take it back from. */
  remove(name: string, keep: boolean): Promise<void>;
}

class NearDisk implements Disk {
  private readonly place: Place;
  private readonly known = new Map<string, { stamp: string; data: Uint8Array; text: string | undefined }>();
  private seen = '';

  constructor(place: Place) {
    this.place = place;
  }

  private async file(name: string): Promise<{ stamp: string; data: Uint8Array; text: string | undefined } | undefined> {
    const was = this.known.get(name);
    try {
      const { stamp, data } = await this.place.read(name, was?.stamp ?? '');
      if (!data) return was;
      const now = { stamp, data, text: textsOf([{ name, data }])[0]?.text };
      this.known.set(name, now);
      return now;
    } catch {
      this.known.delete(name);
      return undefined;
    }
  }

  text = async (name: string): Promise<string | undefined> => (await this.file(name))?.text;

  async list(folder: string): Promise<string[]> {
    const { files } = await this.place.look([folder]).catch(() => ({ files: [] }));
    return files.flatMap(([name]) => (name.startsWith(`${folder}/`) ? [name] : []));
  }

  beside = async (): Promise<string[]> => (await this.place.look([]).catch(() => ({ beside: [] }))).beside;

  async write(name: string, text: string, was: string | undefined): Promise<void> {
    const now = await this.file(name);
    if (now && now.text === undefined) throw new Error('no text');
    if ((now && plain(now.text!)) !== was) throw new Newer();
    await this.place.write(name, bytesLike(now?.data, text), now?.stamp);
  }

  remove = (name: string): Promise<void> => this.place.remove(name, true);
  unmake = (name: string): Promise<void> => this.place.remove(name, false);

  /** Is anything in the folder another one than at the last look? Throws when the circuit is gone, with a stick for example. */
  async moved(): Promise<boolean> {
    const circuit = await this.text(CIRCUIT_FILE);
    if (circuit === undefined) throw new Error('gone');
    const now = JSON.stringify(await this.place.look(aroundCircuit(plain(circuit)).folders));
    if (now === this.seen) return false;
    this.seen = now;
    return true;
  }
}

/** A circuit.coff with its programs, which the desk can follow. */
export class NearFile extends HostFile {
  override readonly pace = 500;
  readonly path?: string;
  /** Every circuit in a folder has the same name. That of the folder says which one it is. */
  readonly shown: string;
  private readonly disk: NearDisk;
  private readonly link: Link;
  private begun = false;

  constructor(place: Place, items: () => Items) {
    super(CIRCUIT_FILE, (message) => void this.link.hear(message), items);
    if (place.path !== undefined) this.path = place.path;
    this.shown = place.path?.split(/[\\/]/).slice(-2).join('/') ?? CIRCUIT_FILE;
    this.disk = new NearDisk(place);
    this.link = new Link(CIRCUIT_FILE, this.disk, (message) => this.hear(message));
  }

  override async read(): Promise<string | undefined> {
    const moved = await this.disk.moved();
    if (!this.begun) await this.link.hear({ type: 'ready' });
    else if (moved) await this.link.changed();
    this.begun = true;
    return super.read();
  }
}

// ---- Through the window of the installed program, see src-tauri/src/near.rs ----

const newer = (e: unknown): never => {
  throw e === 'newer' ? new Newer() : e;
};

/** `path`: a circuit.coff that the person chose. */
export const shellPlace = (path: string): Place => ({
  path: readable(path),
  look: (folders) => ask('near_look', { path, folders }),
  async read(name, known) {
    const all = new Uint8Array(await ask<ArrayBuffer>('near_read', { path, name, known }));
    const end = all.indexOf(10);
    const stamp = new TextDecoder().decode(all.subarray(0, end));
    return stamp === known ? { stamp } : { stamp, data: all.slice(end + 1) };
  },
  write: (name, data, was) => ask<void>('near_write', { path, name, bytes: Array.from(data), was: was ?? null }).catch(newer),
  remove: (name, keep) => ask('near_remove', { path, name, keep }),
});

// ---- Through the browser ----

/** What goes out of a folder in a browser, which knows no recycle bin. No folder with a dot in front belongs to a circuit. */
const REMOVED = '.coff-removed';

/** `folder`: the person chose it, and the page may write into it. */
export function pagePlace(folder: FileSystemDirectoryHandle): Place {
  const go = async (parts: readonly string[], create = false): Promise<FileSystemDirectoryHandle> => {
    let at = folder;
    for (const part of parts) at = await at.getDirectoryHandle(part, { create });
    return at;
  };
  const split = (name: string): [folders: string[], name: string] => [name.split('/').slice(0, -1), name.split('/').at(-1)!];
  const fileAt = async (name: string): Promise<File> => {
    const [folders, own] = split(name);
    return (await (await go(folders)).getFileHandle(own)).getFile();
  };
  const stampOf = (file: File): string => `${file.lastModified} ${file.size}`;
  const put = async (name: string, data: Uint8Array): Promise<void> => {
    const [folders, own] = split(name);
    const to = await (await (await go(folders, true)).getFileHandle(own, { create: true })).createWritable();
    await to.write(data as Uint8Array<ArrayBuffer>);
    await to.close();
  };
  return {
    path: `${folder.name}/${CIRCUIT_FILE}`,
    async look(folders) {
      const out: { beside: string[]; files: [string, string][] } = { beside: [], files: [] };
      const walk = async (at: FileSystemDirectoryHandle, name: string, deep: number): Promise<void> => {
        for await (const [own, one] of entries(at)) {
          if (!name) out.beside.push(own);
          if (own.startsWith('.') || out.files.length >= MOST) continue;
          const below = name ? `${name}/${own}` : own;
          if (one.kind === 'file') out.files.push([below, stampOf(await (one as FileSystemFileHandle).getFile())]);
          else if (deep && !/^(node_modules|build|__pycache__)$/i.test(own)) await walk(one as FileSystemDirectoryHandle, below, deep - 1);
        }
      };
      await walk(folder, '', 0);
      for (const name of folders) {
        const at = await go([name]).catch(() => undefined);
        if (at) await walk(at, name, DEEPEST);
      }
      // The browser gives them in no order that one could rely on.
      out.files.sort(([a], [b]) => (a < b ? -1 : 1));
      out.beside.sort();
      return out;
    },
    async read(name, known) {
      const file = await fileAt(name);
      const stamp = stampOf(file);
      return stamp === known ? { stamp } : { stamp, data: new Uint8Array(await file.arrayBuffer()) };
    },
    async write(name, data, was) {
      const now = await fileAt(name).then(stampOf, () => undefined);
      if (now !== was) throw new Newer();
      await put(name, data);
    },
    async remove(name, keep) {
      if (keep) await put(`${REMOVED}/${Date.now()}-${name.replaceAll('/', '-')}`, new Uint8Array(await (await fileAt(name)).arrayBuffer()));
      const [folders, own] = split(name);
      await (await go(folders)).removeEntry(own);
      // A folder that still has something in it stays.
      for (let n = folders.length; n; n--) if (!(await (await go(folders.slice(0, n - 1))).removeEntry(folders[n - 1]!).then(() => true, () => false))) break;
    },
  };
}
/** Files that are looked at, and folders that lie in each other. */
const MOST = 2000;
const DEEPEST = 10;
const entries = (at: FileSystemDirectoryHandle): AsyncIterable<[string, FileSystemHandle]> => (at as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
