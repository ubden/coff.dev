import { filmInPage, projectInPage } from '@coff/canvas';
import type { Text } from '@coff/catalog';
import { BrokenChip, fromFolder, isProjectFolder, isWokwiFile, isZip, limited, readProject, readWokwiFolder, textOf, unzip, withoutFolder, type Loose, type Project, type WokwiFolder } from '@coff/project';
import { SHARE } from './texts-share.ts';

/** What may come in: no circuit is bigger, and a damaged or hostile file does not fill the memory. */
export const ARRIVAL_ROOM = { text: 8_000_000, archive: 24_000_000, seconds: 20 } as const;

/** A project from outside that was looked through, but does not lie on the desk yet. */
export interface Arrival {
  name: string;
  /** One of ours. */
  project?: Project;
  /** One of Wokwi. Its parts have to be loaded before it becomes a project. */
  folder?: WokwiFolder;
  /** The programs of this circuit are files of their own, and those did not come along. */
  apart?: boolean;
  /** What could not be read around the circuit. */
  broken?: Text[];
  /** The recording of a saved page, not looked at yet. */
  film?: string;
}

/** Reads a circuit, a page saved by Coff.dev, a diagram.json, or an archive with any of them. Throws an Error when there is none in it. */
export async function readArrival(file: Blob, fileName: string): Promise<Arrival> {
  const name = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
  if (file.size > ARRIVAL_ROOM.archive) throw new Error('too big');
  const data = new Uint8Array(await file.arrayBuffer());
  if (!isZip(data)) return data.length > ARRIVAL_ROOM.text ? Promise.reject(new Error('too big')) : readLoose([{ name: 'diagram.json', data }], name);
  // The image of a memory card alone would be bigger than all the rest together.
  return readLoose(await unzip(data, (path) => isWokwiFile(path) && !/\.img$/i.test(path)), name);
}

/** The same for files that are loose already. */
export function readLoose(files: readonly Loose[], name: string): Arrival {
  const names = files.map((f) => f.name);
  const broken: Text[] = [];
  const whole = (project: Project): Arrival => ({ name, project, ...(broken.length && { broken }) });
  if (isProjectFolder(names) && files.length > 1) return whole(fromFolder(files, broken));
  const own = withoutFolder(files, /^diagram\.json$/);
  const folder = readWokwiFolder(own);
  if (folder) return { name, folder };
  const only = files.length === 1 ? files[0] : [...files].sort((a, b) => a.name.split('/').length - b.name.split('/').length).find((f) => /\.(coff|json|html?)$/i.test(f.name));
  const text = only && textOf(only.data);
  if (text === undefined) throw new Error('structure');
  const film = filmInPage(text);
  const project = projectInPage(text) ?? text.replace(/^\uFEFF/, '');
  return { ...whole(readProject(project, broken)), ...(/"folder"\s*:/.test(project) && !/"code"\s*:/.test(project) && { apart: true }), ...(film && { film }) };
}

// ---- From an address ----

/** A link such as `?open=https://...` as it stood in the address of the page when it was opened. */
export const askedAddress: string | null = new URLSearchParams(globalThis.location?.search ?? '').get('open');

export interface Address {
  /** Where the file is taken from. */
  url: string;
  /** The address as people see it in their browser. */
  shown: string;
  /** Name of the server. */
  host: string;
  /** Last word of the address, for the name of the project. */
  name: string;
  /** A list of files in JSON, as the service gives it out. */
  gist?: true;
}

const LONGEST = 2000;

/** Checks an address that somebody typed or that came with a link. */
export function readAddress(typed: string, here: string = globalThis.location?.origin ?? ''): Address | { wrong: Text } {
  const words = typed.trim();
  let url: URL;
  try {
    if (!words || words.length > LONGEST) throw new Error();
    url = new URL(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(words) ? words : `https://${words}`);
  } catch {
    return { wrong: SHARE.noAddress };
  }
  const ours = url.origin === here;
  if (url.protocol !== 'https:' && !(ours && url.protocol === 'http:')) return { wrong: SHARE.onlyHttps };
  // A link from a stranger may not reach into the network at home, and nobody puts a password into a link.
  if (!ours && (!/\.[a-z][a-z\d-]*$/i.test(url.hostname) || /\.(local|localhost|internal|lan|home|test)$/i.test(url.hostname))) return { wrong: SHARE.notPublic };
  if (url.username || url.password) return { wrong: SHARE.noPassword };
  const shown = url.href;
  const path = url.pathname.split('/').filter(Boolean);
  const made = (to: string, more: Partial<Address> = {}): Address => ({ url: to, shown, host: url.hostname, name: decoded(path.at(-1) ?? ''), ...more });
  if (url.hostname === 'github.com' || url.hostname === 'www.github.com') {
    const [owner, repository, kind, ...rest] = path;
    if ((kind === 'blob' || kind === 'raw') && rest.length > 1) return made(`https://raw.githubusercontent.com/${owner}/${repository}/${rest.join('/')}`);
    return { wrong: SHARE.noFile };
  }
  if (url.hostname === 'gist.github.com') {
    const id = path.find((p) => /^[0-9a-f]{20,40}$/i.test(p)) ?? '';
    return id ? made(`https://api.github.com/gists/${id}`, { name: 'Gist', gist: true }) : { wrong: SHARE.noFile };
  }
  if (/(^|\.)wokwi\.com$/i.test(url.hostname)) return { wrong: SHARE.wokwiPage };
  url.hash = '';
  return made(url.href);
}

function decoded(word: string): string {
  try {
    return decodeURIComponent(word);
  } catch {
    return word;
  }
}

/** Something that went wrong on the way, in words for the person. */
export class NoArrival extends Error {
  readonly text: Text;
  constructor(text: Text) {
    super(text.en);
    this.text = text;
  }
}

/** Files that lie next to a diagram.json. Most projects have only some of them. */
const NEIGHBOURS = ['sketch.ino', 'main.py', 'libraries.txt', 'wokwi.toml'];

/** Takes a project from the internet. Nothing of the person goes along with the question: no cookies, no page it came from. */
export async function fetchArrival(address: Address, stopped: AbortSignal, get: typeof fetch = fetch): Promise<Arrival> {
  const signal = AbortSignal.any([stopped, AbortSignal.timeout(ARRIVAL_ROOM.seconds * 1000)]);
  const load = async (url: string, most: number): Promise<Uint8Array<ArrayBuffer>> => {
    let answer: Response;
    try {
      answer = await get(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    } catch {
      if (stopped.aborted) throw new Error('stopped');
      throw new NoArrival(signal.aborted ? SHARE.tooSlow : SHARE.noAnswer);
    }
    // The address may have sent us on to another one.
    if (answer.url && new URL(answer.url).protocol !== 'https:' && new URL(answer.url).origin !== globalThis.location?.origin) throw new NoArrival(SHARE.onlyHttps);
    if (!answer.ok) throw new NoArrival(answer.status === 404 || answer.status === 410 ? SHARE.notThere : answer.status === 403 || answer.status === 429 ? SHARE.refused : SHARE.noAnswer);
    if (Number(answer.headers.get('content-length') ?? 0) > most) throw new NoArrival(SHARE.tooBig);
    try {
      return answer.body ? await limited(answer.body, most) : new Uint8Array(0);
    } catch (e) {
      if (stopped.aborted) throw new Error('stopped');
      throw new NoArrival((e as Error).message === 'too big' ? SHARE.tooBig : signal.aborted ? SHARE.tooSlow : SHARE.noAnswer);
    }
  };
  const data = await load(address.url, ARRIVAL_ROOM.archive);
  try {
    if (address.gist) return readLoose(gistFiles(data), address.name);
    if (/(^|\/)diagram\.json$/i.test(new URL(address.url).pathname)) {
      // A missing neighbour is no mistake.
      const near = await Promise.all(NEIGHBOURS.map(async (name): Promise<Loose[]> => {
        try {
          return [{ name, data: await load(new URL(name, address.url).href, 1_000_000) }];
        } catch {
          return [];
        }
      }));
      if (stopped.aborted) throw new Error('stopped');
      return readLoose([{ name: 'diagram.json', data }, ...near.flat()], new URL(address.url).pathname.split('/').at(-2) ?? 'Wokwi');
    }
    return await readArrival(new Blob([data]), address.name);
  } catch (e) {
    if (e instanceof NoArrival || stopped.aborted) throw e;
    throw new NoArrival(e instanceof BrokenChip ? e.words() : (e as Error).message === 'too big' ? SHARE.tooBig : SHARE.noProject);
  }
}

/** The files of a Gist. Long ones are cut there, and a cut file is worse than none. */
function gistFiles(data: Uint8Array): Loose[] {
  const { files } = JSON.parse(textOf(data) ?? '') as { files?: Record<string, { filename?: unknown; content?: unknown; truncated?: unknown }> };
  const out = Object.values(files ?? {}).flatMap((f): Loose[] => (typeof f?.filename === 'string' && typeof f.content === 'string' && !f.truncated ? [{ name: f.filename, data: new TextEncoder().encode(f.content) }] : []));
  // One circuit among other files, such as a text that explains it.
  const circuit = out.find((f) => /\.coff$/i.test(f.name));
  return circuit && !out.some((f) => f.name === 'diagram.json') && !isProjectFolder(out.map((f) => f.name)) ? [circuit] : out;
}
