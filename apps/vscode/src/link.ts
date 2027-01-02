import { aroundCircuit, belongsToProject, CIRCUIT_FILE, FILE_ROOM, goneFiles, kindOf, lostPrograms, ZIP_ROOM } from '@coff/project';
import type { Around, FromPage, Texts, ToPage } from './talk.ts';

/** A file is not what the window knows any more. */
export class Newer extends Error {}

/** The folder of a circuit, however the editor reaches it. */
export interface Disk {
  /** As it stands in an open editor, or on the disk. Undefined: there is no such file, or it is no text. */
  text(name: string): Promise<string | undefined>;
  /** Names of all files below a folder, with the folder. */
  list(folder: string): Promise<string[]>;
  /** Names of the files and folders next to the circuit. */
  beside(): Promise<string[]>;
  /** `was`: what the window knows of it, and undefined when the file is new. Throws `Newer` when it is something else by now. */
  write(name: string, text: string, was: string | undefined): Promise<void>;
  /** Puts it where it can be taken back from. */
  remove(name: string): Promise<void>;
  /** Takes away a file that was new a moment ago. */
  unmake(name: string): Promise<void>;
}

/** As the window has all texts: without a mark at the start, lines with \n at their ends. */
export const plain = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

interface There {
  files: Map<string, string>;
  others: string[];
  lost: string[];
}

/** An Arduino sketchbook has hundreds of libraries in its folder. When there are too many for a project, it has those that were written with it. */
function fewLibraries(names: string[], saved: readonly string[]): string[] {
  const all = (list: readonly string[]) => new Set(list.flatMap((name) => (name.startsWith('libraries/') ? [name.split('/')[1]!] : [])));
  if (all(names).size <= FILE_ROOM.libraries) return names;
  const ours = all(saved);
  return names.filter((name) => !name.startsWith('libraries/') || ours.has(name.split('/')[1]!));
}

/** The circuit and everything that belongs to it. `main`: its file. Only one called circuit.coff has its programs around it. */
export async function gather(main: string, disk: Disk): Promise<There> {
  const circuit = plain((await disk.text(main)) ?? '');
  const out = new Map([[main, circuit]]);
  const { programs, folders, beside, saved } = aroundCircuit(circuit);
  if (main !== CIRCUIT_FILE) return { files: out, others: [], lost: programs.length ? [CIRCUIT_FILE] : [] };
  const listed = (await Promise.all(folders.map((f) => disk.list(f)))).flat().filter(belongsToProject);
  const names = [...beside, ...fewLibraries(listed, saved)].slice(0, ZIP_ROOM.entries);
  const texts = await Promise.all(names.map((name) => disk.text(name)));
  let all = circuit.length;
  names.forEach((name, i) => {
    const text = texts[i];
    if (text !== undefined && (all += text.length) <= ZIP_ROOM.all) out.set(name, plain(text));
  });
  // A program that is there and cannot be read is not an empty one, and no other may take its place.
  const unread = listed.filter((name) => !out.has(name) && name.split('/').length === 2 && programs.includes(name.split('/')[0]!) && ['sketch', 'python'].includes(kindOf(name)));
  // Most disks of Windows and of the Mac take Blink and blink for the same folder.
  const known = new Set([main, ...folders].map((name) => name.toLowerCase()));
  return { files: out, others: (await disk.beside()).filter((name) => !known.has(name.toLowerCase())).sort(), lost: [...new Set([...unread, ...lostPrograms([...out])])].sort() };
}

const sameFiles = (a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean => a.size === b.size && [...a].every(([name, text]) => b.get(name) === text);
const sameNames = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name, i) => b[i] === name);
const same = (a: There, b: There): boolean => sameFiles(a.files, b.files) && sameNames(a.others, b.others) && sameNames(a.lost, b.lost);

/** Two texts of a circuit that only differ in their blanks. */
function sameCircuit(a: string | undefined, b: string): boolean {
  try {
    return a !== undefined && JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}

/** Keeps a window and the folder of its circuit the same. One thing happens after the other, so nobody writes over what the other has not seen. */
export class Link {
  private readonly main: string;
  private readonly disk: Disk;
  private readonly post: (message: ToPage) => void;
  private at = 0;
  /** What the window was told last. */
  private told: There | undefined;
  private line: Promise<void> = Promise.resolve();
  private looks = false;

  constructor(main: string, disk: Disk, post: (message: ToPage) => void) {
    this.main = main;
    this.disk = disk;
    this.post = post;
  }

  /** Something in the folder may be different now. */
  changed(): Promise<void> {
    // Somebody types faster than all files are read. One look is enough for what came until it begins.
    if (this.looks) return this.line;
    this.looks = true;
    return this.next(async () => {
      this.looks = false;
      // A window that is not there yet asks when it is.
      if (this.told) this.tell(await gather(this.main, this.disk));
    });
  }

  hear(message: FromPage): Promise<void> {
    return this.next(async () => {
      if (message.type === 'ready') {
        this.told = undefined;
        this.tell(await gather(this.main, this.disk));
      } else if (message.type === 'write') await this.write(message.on, message.files);
    });
  }

  /** Belongs this file to the circuit, or could it after this change? */
  mine(name: string): boolean {
    return name === this.main || (this.main === CIRCUIT_FILE && belongsToProject(name));
  }

  private next(what: () => Promise<void>): Promise<void> {
    return (this.line = this.line.then(what).catch(() => undefined));
  }

  private tell(now: There): void {
    if (this.told && same(this.told, now)) return;
    this.told = now;
    const around: Around = { files: [...now.files], others: now.others, lost: now.lost };
    this.post({ type: 'files', at: ++this.at, ...around });
  }

  private async write(on: number, files: Texts): Promise<void> {
    const there = await gather(this.main, this.disk);
    const now = there.files;
    if (on !== this.at || !this.told || !same(there, this.told) || there.lost.length) {
      this.tell(there);
      return this.post({ type: 'refused', why: 'newer' });
    }
    const next = new Map(files);
    const done: [name: string, was: string | undefined, text: string][] = [];
    const put = async (name: string, text: string): Promise<void> => {
      const was = now.get(name);
      await this.disk.write(name, text, was);
      done.push([name, was, text]);
    };
    let circuit = now.get(this.main)!;
    try {
      // The window only writes what belongs to its circuit, and that always has one.
      if (!next.has(this.main) || [...next.keys()].some((name) => name !== this.main && (!this.mine(name) || !name.includes('/')))) throw new Error('name');
      // A file that it was not told about, one that is no text for example, is not written over.
      for (const name of next.keys()) if (!now.has(name) && (there.others.includes(name.split('/')[0]!) || (await this.disk.list(name.slice(0, name.lastIndexOf('/')))).includes(name))) throw new Error('taken');
      const gone = this.main === CIRCUIT_FILE ? goneFiles(circuit, next).filter((name) => now.has(name)) : [];
      // The circuit last: whoever looks in between finds the files that it names.
      for (const [name, text] of next) if (name !== this.main && now.get(name) !== text) await put(name, text);
      const wanted = next.get(this.main)!;
      if (!sameCircuit(circuit, wanted)) await put(this.main, (circuit = wanted));
      for (const name of gone) await this.disk.remove(name).catch(() => undefined);
    } catch (e) {
      // Half of a change is none. What was written already becomes again what it was.
      for (const [name, was, text] of done.reverse()) await (was === undefined ? this.disk.unmake(name) : this.disk.write(name, was, text)).catch(() => undefined);
      this.told = undefined;
      this.tell(await gather(this.main, this.disk));
      return this.post({ type: 'refused', why: e instanceof Newer ? 'newer' : 'disk' });
    }
    // The window believes that the folder is now as it wanted it. What somebody wrote there meanwhile is news for it.
    const after = await gather(this.main, this.disk);
    this.told = { ...after, files: new Map(next).set(this.main, circuit), lost: [] };
    this.post({ type: 'written', at: ++this.at });
    this.tell(after);
  }
}
