import { createServer, type Server } from 'node:http';
import { FAR, type FarQuestion, type FarWait } from '@coff/sketch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageCarrier, ShellCarrier } from '../src/net-carrier.ts';
import { ShellWires, WireError } from '../src/wires.ts';
import { NodeWires } from './wires-node.ts';

const question = (more: Partial<FarQuestion> = {}): FarQuestion => ({ secure: false, host: 'example.com', port: 80, method: 'GET', path: '/', headers: [], body: '', byHand: false, ...more });
const until = async (w: FarWait) => {
  for (let i = 0; i < 300 && !w.answer && !w.trouble; i++) await new Promise((go) => setTimeout(go, 10));
  return w;
};

describe('a browser carries the questions', () => {
  const asked: { url: string; how: RequestInit }[] = [];
  const answer = (r: () => Response | Promise<Response>): typeof fetch => async (url, how) => (asked.push({ url: String(url), how: how! }), r());
  beforeEach(() => void (asked.length = 0));

  it('without cookies, without the name of this page, and never further than asked', async () => {
    const c = new PageCarrier(answer(() => new Response('a\xff', { status: 201, statusText: 'Created', headers: { 'X-A': '1' } })), () => false);
    const w = await until(c.ask(question({ secure: true, port: 8443, path: '/x?y=1', method: 'POST', body: 'k=\xe7', headers: [['User-Agent', 'ESP32HTTPClient'], ['Content-Type', 'application/json']] })));
    expect(asked[0]!.url).toBe('https://example.com:8443/x?y=1');
    expect(asked[0]!.how).toMatchObject({ method: 'POST', headers: [['Content-Type', 'application/json']], credentials: 'omit', redirect: 'manual', referrerPolicy: 'no-referrer' });
    expect([...(asked[0]!.how.body as Uint8Array)]).toEqual([107, 61, 0xe7]);
    expect(w.answer).toMatchObject({ status: 201, reason: 'Created', body: 'a\xc3\xbf' });
    expect(w.answer!.headers).toContainEqual(['x-a', '1']);
  });

  it('says which wall of the browser it was', async () => {
    const no = new PageCarrier(answer(() => Promise.reject(new TypeError('Failed to fetch'))), () => false);
    expect((await until(no.ask(question()))).trouble).toBe('page');
    const moved = new PageCarrier(answer(() => ({ type: 'opaqueredirect' }) as Response), () => false);
    expect((await until(moved.ask(question()))).trouble).toBe('moved');
    const safe = new PageCarrier(answer(() => new Response('')), () => true);
    expect(safe.ask(question()).trouble).toBe('plain');
    expect(asked).toHaveLength(2);
  });

  it('stops at an answer that is too big for a board', async () => {
    let given = 0;
    const endless = () => new Response(new ReadableStream({ pull: (c) => (given++, c.enqueue(new Uint8Array(100_000)) as undefined) }));
    expect((await until(new PageCarrier(answer(endless), () => false).ask(question()))).trouble).toBe('large');
    expect(given * 100_000).toBeLessThan(FAR.answer + 400_000);
  });
});

describe('the installed program carries the questions', () => {
  let server: Server;
  let wires: NodeWires;
  const heard: { line: string; headers: NodeJS.Dict<string | string[]>; body: string }[] = [];
  const page = { ask: vi.fn((): FarWait => ({ answer: { status: 200, reason: 'OK', headers: [], body: 'from the page' }, stop: () => undefined })), dial: vi.fn() };
  beforeEach(async () => {
    heard.length = 0;
    page.ask.mockClear();
    server = createServer((q, a) => {
      let body = '';
      q.on('data', (d) => (body += String(d)));
      q.on('end', () => {
        heard.push({ line: `${q.method} ${q.url}`, headers: q.headers, body });
        if (q.url === '/moved') return a.writeHead(301, { Location: 'http://192.168.1.1/' }).end();
        if (q.url === '/quiet') return;
        if (q.url === '/big') {
          a.writeHead(200);
          const more = () => void (a.destroyed || a.write(Buffer.alloc(100_000), () => setImmediate(more)));
          return more();
        }
        // In pieces, as most servers send.
        a.writeHead(200, { 'Content-Type': 'application/json' });
        a.write('{"a":');
        a.end('1}');
      });
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    wires = new NodeWires();
    for (const at of ['example.com:80', 'example.com:443', 'old.example.com:443', 'school.example.com:443']) wires.world.set(at, (server.address() as { port: number }).port);
  });
  afterEach(() => (server.closeAllConnections(), void server.close()));

  it('asks a plain page itself', async () => {
    const w = await until(new ShellCarrier(wires, page).ask(question({ method: 'POST', path: '/x', body: 'hi', headers: [['User-Agent', 'ESP32HTTPClient']] })));
    expect(heard[0]).toMatchObject({ line: 'POST /x', body: 'hi', headers: { host: 'example.com', 'user-agent': 'ESP32HTTPClient', 'content-length': '2', connection: 'close' } });
    expect(w.answer).toMatchObject({ status: 200, reason: 'OK', body: '{"a":1}' });
    expect(page.ask).not.toHaveBeenCalled();
  });

  it('gives a redirect to the program, which has to ask again', async () => {
    const w = await until(new ShellCarrier(wires, page).ask(question({ path: '/moved' })));
    expect(w.answer).toMatchObject({ status: 301 });
    expect(w.answer!.headers).toContainEqual(['Location', 'http://192.168.1.1/']);
    expect(heard).toHaveLength(1);
  });

  it('refuses names that lead into the home', async () => {
    wires.local.add('trap.example.com');
    const c = new ShellCarrier(wires, page);
    expect((await until(c.ask(question({ host: 'trap.example.com' })))).trouble).toBe('local');
    expect((await until(c.ask(question({ host: 'trap.example.com', secure: true, port: 443 })))).trouble).toBe('local');
    expect(page.ask).not.toHaveBeenCalled();
    expect((await until(c.ask(question({ host: 'nowhere.example.com' })))).trouble).toBe('failed');
    expect((await until(c.ask(question({ host: 'nowhere.example.com', secure: true, port: 443 })))).trouble).toBe('failed');
    expect(page.ask).not.toHaveBeenCalled();
  });

  it('asks over https itself, and no wall of a browser stands in between', async () => {
    const w = await until(new ShellCarrier(wires, page).ask(question({ path: '/safe', secure: true, port: 443 })));
    expect(w.answer?.body).toBe('{"a":1}');
    expect(heard[0]).toMatchObject({ line: 'GET /safe', headers: { host: 'example.com' } });
    expect(wires.safe).toEqual(['example.com:443']);
    expect(page.ask).not.toHaveBeenCalled();
  });

  it('tells of a certificate that nobody trusts, and does not ask the browser then', async () => {
    wires.strange.add('old.example.com');
    expect((await until(new ShellCarrier(wires, page).ask(question({ host: 'old.example.com', secure: true, port: 443 })))).trouble).toBe('lock');
    expect(page.ask).not.toHaveBeenCalled();
  });

  it('lets the browser ask where only browsers get out', async () => {
    wires.walled.add('school.example.com').add('example.com');
    const c = new ShellCarrier(wires, page);
    expect((await until(c.ask(question({ host: 'school.example.com', secure: true, port: 443 })))).answer?.body).toBe('from the page');
    page.ask.mockImplementationOnce(() => ({ trouble: 'page', stop: () => undefined }) as never);
    expect((await until(c.ask(question({ host: 'school.example.com', secure: true, port: 443 })))).trouble).toBe('failed');
    // Without the lock it stays with the own line, and nobody is asked after a stop.
    expect((await until(c.ask(question()))).trouble).toBe('failed');
    const gone = c.ask(question({ host: 'school.example.com', secure: true, port: 443 }));
    gone.stop();
    await new Promise((go) => setTimeout(go, 20));
    expect([gone.trouble, page.ask.mock.calls.length]).toEqual(['failed', 2]);
  });

  it('gives up on a server that never ends or never answers', async () => {
    expect((await until(new ShellCarrier(wires, page).ask(question({ path: '/big' })))).trouble).toBe('large');
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const w = new ShellCarrier(wires, page).ask(question({ path: '/quiet' }));
    vi.advanceTimersByTime(FAR.seconds * 1000 + 1);
    vi.useRealTimers();
    expect(w.trouble).toBe('late');
  });
});

describe('the lines of the installed program', () => {
  type Piece = { onmessage: (m: unknown) => void };
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  let answers: Record<string, (args: Record<string, unknown>) => unknown>;
  beforeEach(() => {
    calls.length = 0;
    answers = {};
    vi.stubGlobal('__TAURI__', { core: { Channel: class { onmessage = (_: unknown) => undefined; }, invoke: async (command: string, args: Record<string, unknown>) => (calls.push({ command, args }), answers[command]?.(args)) } });
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('keep the order of what is sent', async () => {
    answers['net_open'] = () => 7;
    // The first one takes longer than the second.
    answers['net_send'] = ({ bytes }) => new Promise((ok) => setTimeout(ok, (bytes as number[])[0] === 97 ? 20 : 0));
    let over = 0;
    const said: string[] = [];
    const wire = await new ShellWires().open('example.com', 80, false, (b) => said.push(b), () => over++);
    wire.send('a');
    wire.send('b\xff');
    wire.close();
    await new Promise((go) => setTimeout(go, 60));
    expect(calls.map((c) => [c.command, c.args['bytes']])).toEqual([['net_open', undefined], ['net_send', [97]], ['net_send', [98, 255]], ['net_hang', undefined]]);
    (calls[0]!.args['heard'] as Piece).onmessage([104, 105]);
    expect([said, over]).toEqual([[], 0]);
  });

  it('tell why one did not open', async () => {
    answers['net_open'] = () => Promise.reject('local');
    await expect(new ShellWires().open('x', 80, false, () => undefined, () => undefined)).rejects.toEqual(new WireError('local'));
    answers['net_open'] = () => Promise.reject(new Error('something else'));
    await expect(new ShellWires().open('x', 443, false, () => undefined, () => undefined, true)).rejects.toMatchObject({ why: 'failed' });
    expect(calls.map((c) => c.args['safe'])).toEqual([false, true]);
  });

  it('sort out who came through a door', async () => {
    answers['net_serve'] = () => ({ id: 3, host: '127.0.0.1:5000' });
    const heard: [number, string][] = [];
    const door = await new ShellWires().serve(false, true, (line, bytes) => heard.push([line, bytes]));
    const { onmessage } = calls[0]!.args['heard'] as Piece;
    onmessage(new Uint8Array([2, 1, 0, 0, 104, 105]).buffer);
    onmessage([2, 1, 0, 0]);
    expect(heard).toEqual([[258, 'hi'], [258, '']]);
    door!.close();
    expect(calls.at(-1)).toEqual({ command: 'net_unserve', args: { id: 3 } });
    answers['net_serve'] = () => null;
    expect(await new ShellWires().serve(true, true, () => undefined)).toBeUndefined();
  });
});
