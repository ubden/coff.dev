// node tools/check-links.ts [part of an address or of a file name]
// Asks every address that the catalogue names as a source whether it is still there. A dead one gets a
// line with the files that name it, and the exit code 1. A server that does not let a program in is no mistake.
import { globSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export type State = 'there' | 'dead' | 'unknown';
type Fetch = typeof fetch;

const ASK = { headers: { 'user-agent': 'Mozilla/5.0 (compatible; link-check)', accept: '*/*' }, redirect: 'follow' } as const;
const TIME = 20_000;

/** Some servers do not know HEAD or answer it wrongly, so nothing is called dead before the page itself was asked for. */
export async function look(url: string, ask: Fetch = fetch): Promise<State> {
  let state: State = 'unknown';
  for (const method of ['HEAD', 'GET', 'GET']) {
    try {
      const answer = await ask(url, { ...ASK, method, signal: AbortSignal.timeout(TIME) });
      void answer.body?.cancel().catch(() => undefined);
      if (answer.ok) return 'there';
      state = answer.status === 404 || answer.status === 410 ? 'dead' : 'unknown';
    } catch (e) {
      state = (e as { cause?: { code?: string } }).cause?.code === 'ENOTFOUND' ? 'dead' : 'unknown';
    }
  }
  return state;
}

/** The address of every source, with the files that name it. */
export function sources(): Map<string, string[]> {
  const all = new Map<string, string[]>();
  const add = (url: string, file: string) => (all.get(url) ?? all.set(url, []).get(url)!).push(file);
  for (const file of [...globSync('boards/*/*/board.json'), ...globSync('parts/*/*/part.json')])
    for (const { url } of (JSON.parse(readFileSync(file, 'utf8')) as { sources?: { url: string }[] }).sources ?? []) add(url, file.replaceAll('\\', '/'));
  for (const fault of JSON.parse(readFileSync('content/faults.json', 'utf8')) as { id: string; sources: { url: string }[] }[])
    for (const { url } of fault.sources) add(url, `content/faults.json, ${fault.id}`);
  return all;
}

const byHost = <T,>(list: Iterable<T>, urlOf: (t: T) => string): Map<string, T[]> => {
  const hosts = new Map<string, T[]>();
  for (const one of list) {
    const { host } = new URL(urlOf(one));
    (hosts.get(host) ?? hosts.set(host, []).get(host)!).push(one);
  }
  return hosts;
};

/** One question after the other for each server, many servers at once. */
export async function lookAll(urls: Iterable<string>, ask?: Fetch, pause = 250): Promise<Map<string, State>> {
  const waiting = [...byHost(urls, (u) => u).values()].sort((a, b) => b.length - a.length);
  const found = new Map<string, State>();
  await Promise.all(Array.from({ length: 24 }, async () => {
    for (let list = waiting.shift(); list; list = waiting.shift())
      for (const url of list) {
        found.set(url, await look(url, ask));
        if (pause) await new Promise((r) => setTimeout(r, pause));
      }
  }));
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const filter = process.argv[2] ?? '';
  const all = new Map([...sources()].filter(([url, files]) => url.includes(filter) || files.some((f) => f.includes(filter))));
  const states = await lookAll(all.keys());
  const of = (state: State) => [...all].filter(([url]) => states.get(url) === state);
  const [dead, unknown] = [of('dead'), of('unknown')];
  console.log(`${all.size} addresses: ${of('there').length} there, ${dead.length} gone, ${unknown.length} that do not answer a program.\n`);
  if (dead.length) console.log(`Gone:\n${dead.map(([url, files]) => `- ${url}\n  ${files.join(', ')}`).join('\n')}\n`);
  if (unknown.length) {
    console.log(`No answer: ${[...byHost(unknown, ([url]) => url)].map(([host, list]) => `${host} (${list.length})`).join(', ')}`);
  }
  process.exitCode = dead.length ? 1 : 0;
}
