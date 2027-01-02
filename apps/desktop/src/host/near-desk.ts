import type { Text } from '@coff/catalog';
import { CIRCUIT_FILE, emptyProject, writeProject } from '@coff/project';
import { follow } from '../assistant/follow-desk.ts';
import { closed, lastOf, plain, shellFile, type Followed } from '../assistant/follow.ts';
import { lock } from '../assistant/lock.ts';
import { ask, channel, installed } from '../shell.ts';
import { app, go, say } from '../store.ts';
import { FILES } from '../texts-files.ts';
import { fill } from '../texts-follow.ts';
import { T } from '../texts.ts';
import { NearFile, pagePlace, shellPlace } from './near.ts';

// Circuits that lie on this computer and stay there: one that was opened with a double click, or a folder to work in.

const items = () => app().items;

/** A file that the installed program may use. Around a circuit.coff lie its programs. */
export const fileAt = (path: string): Followed => (lastOf(path) === CIRCUIT_FILE ? new NearFile(shellPlace(path), items) : shellFile(path));

/** Why a file did not come onto the desk. */
export function whyNot(file: Followed): Text {
  const lost = file.lost?.().join(', ');
  return lost ? fill(file instanceof NearFile ? FILES.programsGone : FILES.programsApart, lost) : T.badFile;
}

let line: Promise<void> = Promise.resolve();

/** Brings a circuit onto the desk that the person opened outside of the program, and ties the desk to it. */
export const openPath = (path: string): Promise<void> => (line = line.then(() => come(path)).catch(() => say(T.badFile)));

async function come(path: string): Promise<void> {
  const file = fileAt(path);
  // The one that is there already stays as it is, with everything that could be undone.
  if (follow.now && follow.now.path === file.path) return go({ screen: 'desk' });
  await follow.flush();
  if (!(await follow.open(file))) return say(whyNot(file));
  // Where the assistant is locked no file goes on by itself either. While nobody knows yet, `follow-desk.ts` waits for it.
  if (lock.now && lock.now !== 'asking') follow.stop();
}

/** Circuits that somebody opens with the installed program come onto the desk. */
export const hearOpened = (): Promise<void> => ask('opened', { heard: channel<string>((path) => void openPath(path)) });

// ---- A folder to work in ----

type FolderPicker = (options: Record<string, unknown>) => Promise<FileSystemDirectoryHandle>;
const picker = (): FolderPicker | undefined => (globalThis as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker;

/** Some browsers do not let a page write into a folder. */
export const canWork = (): boolean => installed() || !!picker();

const isEmpty = async (folder: FileSystemDirectoryHandle): Promise<boolean> => (await (folder as unknown as { keys(): AsyncIterator<string> }).keys().next()).done === true;
const hasCircuit = (folder: FileSystemDirectoryHandle): Promise<boolean> => folder.getFileHandle(CIRCUIT_FILE).then(() => true, () => false);

/** The same as `near_open` of src-tauri/src/near.rs, for a browser. */
async function pageFolder(name?: string, text?: string): Promise<FileSystemDirectoryHandle | null> {
  let folder = await picker()!({ id: 'coff', mode: 'readwrite' }).catch(closed);
  if (!folder) return null;
  if (name !== undefined && text !== undefined && !(await hasCircuit(folder))) {
    if (!(await isEmpty(folder))) folder = await folder.getDirectoryHandle(name, { create: true });
    if (!(await hasCircuit(folder))) {
      if (!(await isEmpty(folder))) throw new Error('busy');
      const to = await (await folder.getFileHandle(CIRCUIT_FILE, { create: true })).createWritable();
      await to.write(text);
      await to.close();
    }
  }
  if (!(await hasCircuit(folder))) throw new Error('none');
  return folder;
}

/** Asks for the folder. `null`: the person does not want one. */
async function chooseFolder(name?: string, text?: string): Promise<NearFile | null> {
  if (installed()) {
    const path = await ask<string | null>('near_open', { name: name ?? null, text: text ?? null });
    return path === null ? null : new NearFile(shellPlace(path), items);
  }
  const folder = await pageFolder(name, text);
  return folder && new NearFile(pagePlace(folder), items);
}

function wrong(e: unknown): void {
  const why = e instanceof Error ? e.message : e;
  say(why === 'busy' ? FILES.folderBusy : why === 'none' ? FILES.noCircuit : T.notWritten);
}

/** Opens the circuit of a folder and ties the desk to it. */
export async function openFolder(): Promise<void> {
  try {
    const file = await chooseFolder();
    if (!file) return;
    await follow.flush();
    if (!(await follow.open(file))) say(whyNot(file));
  } catch (e) {
    wrong(e);
  }
}

/** What is on the desk goes into a folder and lives there from now on. `name`: of a new folder. When another circuit is in it, the person decides which one stays. Tells whether the desk is tied to it. */
export async function workInFolder(name: string): Promise<boolean> {
  try {
    const nothing = writeProject(emptyProject(app().history.now.name));
    const file = await chooseFolder(name, nothing);
    if (!file) return false;
    await follow.flush();
    const text = await file.read();
    const there = text === undefined ? undefined : plain(text);
    if (there === undefined) return say(whyNot(file)), false;
    const calm = there === plain(nothing) || there === plain(writeProject(app().history.now));
    follow.begin(file, text!, calm ? undefined : '');
    go({ screen: 'desk' });
    await follow.flush();
    return true;
  } catch (e) {
    wrong(e);
    return false;
  }
}
