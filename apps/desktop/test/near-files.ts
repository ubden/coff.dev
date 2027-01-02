/** Folders in the memory, as a browser and as the installed program give them out. */

/** Files in the memory with a stamp each. */
export class Files {
  readonly all = new Map<string, { data: Uint8Array<ArrayBuffer>; at: number }>();
  private clock = 0;
  constructor(start: Record<string, string>) {
    for (const [name, text] of Object.entries(start)) this.put(name, text);
  }
  put(name: string, text: string | Uint8Array): void {
    this.all.set(name, { data: new Uint8Array(typeof text === 'string' ? new TextEncoder().encode(text) : text), at: ++this.clock });
  }
  text = (name: string): string | undefined => (this.all.has(name) ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(this.all.get(name)!.data) : undefined);
  names = (): string[] => [...this.all.keys()].sort();
}

/** A folder as a browser gives it out. An empty one is gone at once, which makes no difference here. */
export function handle(files: Files, root = ''): FileSystemDirectoryHandle {
  const inside = (name: string) => `${root}${name}`;
  const isFolder = (name: string) => [...files.all.keys()].some((f) => f.startsWith(`${inside(name)}/`));
  const no = () => Promise.reject(new DOMException('no', 'NotFoundError'));
  const fileHandle = (name: string) => ({
    kind: 'file',
    name,
    getFile: async () => {
      const file = files.all.get(inside(name));
      if (!file) return no();
      return { lastModified: file.at, size: file.data.length, arrayBuffer: async () => file.data.slice().buffer };
    },
    createWritable: async () => {
      let data: string | Uint8Array = '';
      return { write: async (d: string | Uint8Array) => void (data = d), close: async () => files.put(inside(name), data) };
    },
  });
  const own = () => [...new Set([...files.all.keys()].filter((f) => f.startsWith(root)).map((f) => f.slice(root.length).split('/')[0]!))];
  return {
    kind: 'directory',
    name: root.split('/').at(-2) ?? 'work',
    getFileHandle: async (name: string, { create = false } = {}) => (create || files.all.has(inside(name)) ? fileHandle(name) : no()),
    getDirectoryHandle: async (name: string, { create = false } = {}) => (create || isFolder(name) ? handle(files, `${inside(name)}/`) : no()),
    removeEntry: async (name: string) => (files.all.delete(inside(name)) || isFolder(name) ? undefined : no()),
    async *entries() {
      for (const name of own()) yield [name, files.all.has(inside(name)) ? fileHandle(name) : handle(files, `${inside(name)}/`)];
    },
    async *keys() {
      yield* own();
    },
  } as unknown as FileSystemDirectoryHandle;
}

export const ROOT = '\\\\?\\C:\\work\\lamp\\circuit.coff';
interface Asked {
  path: string;
  folders: string[];
  name: string;
  known: string;
  bytes: number[];
  was: string | null;
  keep: boolean;
  text: string | null;
}
/** What src-tauri/src/near.rs does, on files in the memory. */
export function shell(files: Files, kept: string[] = []): { core: { invoke(command: string, args: Asked): Promise<unknown> } } {
  return {
    core: {
      async invoke(command, { path, folders, name, known, bytes, was, keep, text }) {
        if (command === 'near_open') {
          if (!files.all.has('circuit.coff')) {
            if (text === null) throw 'none';
            files.put('circuit.coff', text);
          }
          return ROOT;
        }
        if (path !== ROOT) throw `no file that was chosen: ${path}`;
        const stamp = (file: string) => (files.all.has(file) ? String(files.all.get(file)!.at) : null);
        if (command === 'near_look')
          return { beside: [...new Set(files.names().map((f) => f.split('/')[0]!))], files: files.names().filter((f) => !f.includes('/') || folders.includes(f.split('/')[0]!)).map((f) => [f, stamp(f)]) };
        if (command === 'near_read') {
          if (!stamp(name)) throw 'no file';
          const head = new TextEncoder().encode(`${stamp(name)}\n`);
          const data = known === stamp(name) ? [] : files.all.get(name)!.data;
          return new Uint8Array([...head, ...data]).buffer;
        }
        if (command === 'near_write') {
          if (stamp(name) !== was) throw 'newer';
          return files.put(name, new Uint8Array(bytes));
        }
        if (keep) kept.push(name);
        return files.all.delete(name);
      },
    },
  };
}
