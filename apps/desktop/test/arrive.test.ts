import { zip } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { fetchArrival, NoArrival, readAddress, readArrival, readLoose, type Address } from '../src/arrive.ts';
import { counted, SHARE } from '../src/texts-share.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const DIAGRAM = JSON.stringify({ version: 1, parts: [{ type: 'wokwi-arduino-uno', id: 'uno' }], connections: [] });
const OURS = JSON.stringify({ format: 1, name: 'Lamp', items: [], wires: [] });
const good = (typed: string): Address => {
  const a = readAddress(typed, 'https://coff.dev');
  if ('wrong' in a) throw new Error(a.wrong.en);
  return a;
};

describe('an address', () => {
  it('of a page on GitHub becomes that of the file itself', () => {
    expect(good('https://github.com/somebody/lamps/blob/main/night%20lamp/lamp.coff?plain=1#L3')).toMatchObject({ url: 'https://raw.githubusercontent.com/somebody/lamps/main/night%20lamp/lamp.coff', host: 'github.com', name: 'lamp.coff' });
    expect(good('github.com/somebody/lamps/raw/v1/diagram.json').url).toBe('https://raw.githubusercontent.com/somebody/lamps/v1/diagram.json');
    expect(good('https://gist.github.com/somebody/0123456789abcdef0123456789abcdef')).toMatchObject({ url: 'https://api.github.com/gists/0123456789abcdef0123456789abcdef', gist: true });
    expect(good('https://gist.githubusercontent.com/s/0123456789abcdef0123/raw/lamp.coff').url).toBe('https://gist.githubusercontent.com/s/0123456789abcdef0123/raw/lamp.coff');
    expect(good('https://example.org/a.zip?x=1#top').url).toBe('https://example.org/a.zip?x=1');
  });

  it('is refused with a reason', () => {
    const why = (typed: string) => (readAddress(typed, 'https://coff.dev') as { wrong?: unknown }).wrong;
    for (const words of ['', '   ', 'https://', `https://example.org/${'a'.repeat(3000)}`]) expect(why(words), words.slice(0, 30)).toBe(SHARE.noAddress);
    for (const words of ['http://example.org/a.coff', 'javascript:alert(1)', 'data:text/html,x', 'file:///c:/a.coff', 'blob:https://coff.dev/1']) expect(why(words), words).toBeTruthy();
    for (const words of ['https://localhost/a.coff', 'https://192.168.1.1/a.coff', 'https://[::1]/a.coff', 'https://router/a.coff', 'https://nas.local/a.coff', 'https://2130706433/a.coff']) expect(why(words), words).toBe(SHARE.notPublic);
    expect(why('https://me:secret@example.org/a.coff')).toBe(SHARE.noPassword);
    for (const words of ['https://github.com/somebody/lamps', 'https://github.com/somebody/lamps/tree/main/a', 'https://gist.github.com/somebody']) expect(why(words), words).toBe(SHARE.noFile);
    expect(why('https://wokwi.com/projects/123456789')).toBe(SHARE.wokwiPage);
  });

  it('on the own server needs no https, so that a school can put files next to the page', () => {
    expect(readAddress('http://192.168.1.5:8080/lamp.coff', 'http://192.168.1.5:8080')).toMatchObject({ url: 'http://192.168.1.5:8080/lamp.coff' });
  });
});

describe('a project from an address', () => {
  /** A server with these files. */
  const server = (files: Record<string, string | Uint8Array | Response>) => {
    const asked: [string, RequestInit | undefined][] = [];
    const get = (async (url: string, init?: RequestInit) => {
      asked.push([url, init]);
      const file = files[url];
      if (file instanceof Response) return file;
      return file === undefined ? new Response('', { status: 404 }) : new Response(file as BodyInit);
    }) as typeof fetch;
    return { get, asked };
  };
  const never = new AbortController().signal;

  it('is read, whatever kind it is, and nothing of the person goes along', async () => {
    const { get, asked } = server({ 'https://example.org/lamp.coff': OURS, 'https://example.org/a.zip': zip(new Map([['p/diagram.json', DIAGRAM], ['p/sketch.ino', 'void setup() {}']])) });
    expect((await fetchArrival(good('https://example.org/lamp.coff'), never, get)).project?.name).toBe('Lamp');
    expect((await fetchArrival(good('https://example.org/a.zip'), never, get)).folder?.texts.map((f) => f.name)).toEqual(['diagram.json', 'sketch.ino']);
    for (const [, init] of asked) expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it('takes the files next to a diagram along', async () => {
    const at = 'https://raw.githubusercontent.com/s/r/main/blink/';
    const { get, asked } = server({ [`${at}diagram.json`]: DIAGRAM, [`${at}sketch.ino`]: 'void setup() {}\nvoid loop() {}' });
    const arrival = await fetchArrival(good('https://github.com/s/r/blob/main/blink/diagram.json'), never, get);
    expect(arrival.name).toBe('blink');
    expect(arrival.folder?.texts.map((f) => f.name)).toEqual(['diagram.json', 'sketch.ino']);
    expect(asked.every(([url]) => url.startsWith(at))).toBe(true);
  });

  it('comes out of a Gist with all its files, but not with one that is cut', async () => {
    const id = '0123456789abcdef0123456789abcdef';
    const file = (filename: string, content: string, truncated = false) => ({ filename, content, truncated });
    const { get } = server({ [`https://api.github.com/gists/${id}`]: JSON.stringify({ files: { a: file('diagram.json', DIAGRAM), b: file('sketch.ino', '// hello'), c: file('big.ino', '// cut', true), d: file('../out.ino', '//') } }) });
    const { folder } = await fetchArrival(good(`https://gist.github.com/s/${id}`), never, get);
    expect(folder?.texts.find((f) => f.name === 'sketch.ino')?.text).toBe('// hello');
    expect(folder?.texts.some((f) => f.name === 'big.ino')).toBe(false);
  });

  it('says what went wrong', async () => {
    const at = 'https://example.org/a.coff';
    const why = async (answer: Response | undefined, signal = never) => {
      const { get } = server(answer ? { [at]: answer } : {});
      return fetchArrival(good(at), signal, get).then(() => 'fine', (e: unknown) => (e instanceof NoArrival ? e.text : (e as Error).message));
    };
    expect(await why(undefined)).toBe(SHARE.notThere);
    expect(await why(new Response('', { status: 403 }))).toBe(SHARE.refused);
    expect(await why(new Response('', { status: 500 }))).toBe(SHARE.noAnswer);
    expect(await why(new Response('<!doctype html><title>Sign in</title>'))).toBe(SHARE.noProject);
    expect(await why(new Response('x', { headers: { 'content-length': '900000000' } }))).toBe(SHARE.tooBig);
    // A server that says nothing about the length and goes on and on.
    const endless = new ReadableStream<Uint8Array>({ pull: (c) => c.enqueue(new Uint8Array(1_000_000)) });
    expect(await why(new Response(endless))).toBe(SHARE.tooBig);
    const gone = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch;
    await expect(fetchArrival(good(at), never, gone)).rejects.toMatchObject({ text: SHARE.noAnswer });
    await expect(fetchArrival(good(at), AbortSignal.abort(), gone)).rejects.toThrow('stopped');
  });
});

it('counts one thing as one', () => {
  expect([0, 1, 2].map((n) => counted(n, SHARE.wiresIn).en)).toEqual(['0 wires', '1 wire', '2 wires']);
  expect(counted(1, SHARE.lost).tr).toMatch(/^1 kablo bağlanamadı/);
});

describe('a project folder', () => {
  it('opens from an archive, and a circuit without its programs says so', async () => {
    const circuit = JSON.stringify({ format: 1, name: 'Two files', items: [{ uid: 'i1', item: 'arduino/uno-r3', at: [0, 0], rot: 0, folder: 'uno' }], wires: [] });
    const { project } = await readArrival(new Blob([zip(new Map([['lamp/circuit.coff', circuit], ['lamp/uno/uno.ino', '// main'], ['lamp/uno/a.h', '// more']]))]), 'lamp.zip');
    expect(project?.items[0]).toMatchObject({ code: '// main', files: [{ name: 'a.h', text: '// more' }] });
    expect(readLoose([{ name: 'circuit.coff', data: bytes(circuit) }], 'x').apart).toBe(true);
    expect(readLoose([{ name: 'lamp.coff', data: bytes(OURS) }], 'x').apart).toBeUndefined();
  });
});
