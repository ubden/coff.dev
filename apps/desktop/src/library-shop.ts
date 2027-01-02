import { ARCHIVES, belongsToLibrary, FILE_ROOM, findLibraries, gather, IndexReader, isArchive, limited, readLibraries, readModuleFiles, readModules, textOf, textsOf, unzip, type ListedLibrary, type ListedVersion, type OwnLibrary, type ProgramFile } from '@coff/project';
import { builtIn, type BuiltIn } from '@coff/sketch';

/** The public lists: that of Arduino, and that of MicroPython. */
export type ListKind = 'arduino' | 'python';
export interface KeptList {
  /** When it was fetched, in milliseconds. */
  at: number;
  all: ListedLibrary[];
}

/** `offline`: nobody answers. `gone`: the file is not there any more. `changed`: it is not the file that the list names. `broken`: it cannot be read. */
export type ShopTrouble = 'offline' | 'gone' | 'changed' | 'broken';
export class ShopError extends Error {
  readonly why: ShopTrouble;
  constructor(why: ShopTrouble) {
    super(why);
    this.why = why;
  }
}

const MODULES = 'https://micropython.org/pi/v2/';
/** Packed it has 6 MB today. */
const MOST = { packed: 60_000_000, modules: 20_000_000, archive: 60_000_000 } as const;
/** The size of the packed list, as long as nobody says it. */
const ABOUT = 5_800_000;

/** Nothing about the person goes along, and nobody can send us to another place. */
async function ask(url: string, stop: AbortSignal): Promise<Response> {
  let answer: Response;
  try {
    answer = await fetch(url, { signal: stop, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  } catch {
    throw new ShopError('offline');
  }
  if (!answer.ok || !answer.body) throw new ShopError(answer.status === 404 || answer.status === 403 ? 'gone' : 'offline');
  return answer;
}

async function bytes(url: string, most: number, stop: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const answer = await ask(url, stop);
  try {
    return await limited(answer.body!, most);
  } catch (e) {
    throw new ShopError(e instanceof Error && e.message === 'too big' ? 'broken' : 'offline');
  }
}

/** Fetches a list as it is today. `tell` hears how much of it is there, from 0 to 1. */
export async function fetchList(kind: ListKind, tell: (share: number) => void, stop: AbortSignal): Promise<KeptList> {
  let all: ListedLibrary[];
  if (kind === 'python') {
    const data = await bytes(`${MODULES}index.json`, MOST.modules, stop);
    all = understood(() => readModules(written(data)));
  } else {
    const answer = await ask(`${ARCHIVES}library_index.json.gz`, stop);
    const size = Number(answer.headers.get('content-length')) || ABOUT;
    let [came, last, reading] = [0, performance.now(), false];
    const counted = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
      transform(piece, to) {
        if ((came += piece.length) > MOST.packed) throw new ShopError('broken');
        to.enqueue(piece);
      },
    });
    const reader = new IndexReader();
    const text = (answer.body as ReadableStream<Uint8Array<ArrayBuffer>>).pipeThrough(counted).pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader();
    try {
      for (;;) {
        reading = true;
        const { done, value } = await text.read();
        reading = false;
        if (done) break;
        reader.push(value);
        if (performance.now() - last < 30) continue;
        // The page stays alive while 60 MB go by.
        tell(Math.min(1, came / size));
        await new Promise((go) => setTimeout(go));
        last = performance.now();
      }
      all = reader.end();
    } catch {
      await text.cancel().catch(() => undefined);
      // Did the line break in the middle, or does the list make no sense?
      throw new ShopError(reading && came < size ? 'offline' : 'broken');
    }
  }
  const list = { at: Date.now(), all };
  kept.set(kind, list);
  void keep(kind, list);
  return list;
}

const understood = <T>(read: () => T): T => {
  try {
    return read();
  } catch {
    throw new ShopError('broken');
  }
};

const written = (data: Uint8Array): string => {
  const text = textOf(data);
  if (text === undefined) throw new Error('structure');
  return text;
};

const hex = async (data: Uint8Array<ArrayBuffer>): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Whether Coff.dev brings a library of the list along: by its headers, or by the name that its header mostly has. */
export function comesWith(library: Pick<ListedLibrary, 'name' | 'heads'>, kind: BuiltIn['language']): boolean {
  if (kind !== 'arduino') return builtIn(library.name, kind) !== undefined;
  const heads = library.heads?.length ? library.heads : [`${library.name.replaceAll(' ', '_')}.h`, `${library.name.replaceAll(' ', '')}.h`];
  return library.heads?.length ? heads.every((h) => builtIn(h)) : heads.some((h) => builtIn(h));
}

export interface Fetched {
  libraries: OwnLibrary[];
  /** Needed, but on no list. */
  lost: string[];
}

/** Fetches a library with everything that it needs. `here`: this one is there already. */
export async function fetchLibrary(kind: ListKind, all: readonly ListedLibrary[], library: ListedLibrary, version: ListedVersion, here: (name: string) => boolean, stop: AbortSignal): Promise<Fetched> {
  const out: Fetched = { libraries: [], lost: [] };
  const take = (found: OwnLibrary[]) => {
    for (const l of found) if (!out.libraries.some((o) => o.name.toLowerCase() === l.name.toLowerCase())) out.libraries.push(l);
  };
  if (kind === 'python') {
    const open: [string, string?][] = [[library.name, version.version]];
    const seen = new Set([library.name]);
    for (const [name, wanted] of open) {
      const data = await bytes(`${MODULES}package/py/${name}/${wanted ?? 'latest'}.json`, MOST.modules, stop);
      const { files, needs } = understood(() => readModuleFiles(written(data)));
      const loose: ProgramFile[] = [];
      for (const [file, sum] of files) {
        const text = await bytes(`${MODULES}file/${sum.slice(0, 2)}/${sum}`, FILE_ROOM.file, stop);
        if (!(await hex(text)).startsWith(sum)) throw new ShopError('changed');
        loose.push({ name: file, text: understood(() => written(text)) });
      }
      take(understood(() => readLibraries([{ name, language: 'python', files: loose }])));
      for (const [n, v] of needs) if (!seen.has(n) && !here(n) && seen.size < 30) (seen.add(n), open.push(v === undefined ? [n] : [n, v]));
    }
    return out;
  }
  const { all: wanted, lost } = gather(all, library, version, here);
  out.lost = lost;
  for (const { library: l, version: v } of wanted) {
    const url = `${ARCHIVES}${v.at}`;
    if (!v.at || !v.sum || !isArchive(url)) throw new ShopError('broken');
    const data = await bytes(url, MOST.archive, stop);
    // Whoever changes the archive on its way would have to change the list as well.
    if ((await hex(data)) !== v.sum) throw new ShopError('changed');
    let found;
    try {
      found = findLibraries(textsOf(await unzip(data, belongsToLibrary)), l.name);
      if (Array.isArray(found)) found = readLibraries(found);
    } catch {
      throw new ShopError('broken');
    }
    if (!Array.isArray(found)) throw new ShopError('broken');
    take(found);
  }
  return out;
}

// ---- the lists stay, so that a person can look without the internet

const kept = new Map<ListKind, KeptList>();
const NAME = 'lists';
const store = (): Promise<IDBDatabase | undefined> =>
  new Promise((done) => {
    try {
      const asked = indexedDB.open('coff-library-lists', 1);
      asked.onupgradeneeded = () => asked.result.createObjectStore(NAME);
      asked.onerror = asked.onblocked = () => done(undefined);
      asked.onsuccess = () => done(asked.result);
    } catch {
      done(undefined);
    }
  });

/** The list that was fetched last, or nothing. */
export async function keptList(kind: ListKind): Promise<KeptList | undefined> {
  const now = kept.get(kind);
  if (now) return now;
  const db = await store();
  if (!db) return undefined;
  const text = await new Promise<unknown>((done) => {
    const asked = db.transaction(NAME).objectStore(NAME).get(kind);
    asked.onsuccess = () => done(asked.result);
    asked.onerror = () => done(undefined);
  });
  db.close();
  try {
    const list = JSON.parse(text as string) as KeptList;
    if (!Array.isArray(list.all)) return undefined;
    kept.set(kind, list);
    return list;
  } catch {
    return undefined;
  }
}

async function keep(kind: ListKind, list: KeptList): Promise<void> {
  const db = await store();
  if (!db) return;
  const all = db.transaction(NAME, 'readwrite');
  all.objectStore(NAME).put(JSON.stringify(list), kind);
  // A full disk only means that it has to be fetched again.
  await new Promise<void>((done) => (all.oncomplete = all.onabort = () => done()));
  db.close();
}
