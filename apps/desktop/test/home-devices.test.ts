import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createLine, type Server as LineServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addressOf, answerTo, HomeError, homeDevice, Reach, type HomeDevice, type HomeKind, type Login, type Thing } from '../src/home-devices.ts';
import { NodeWires } from './wires-node.ts';

// Each device is played by a server of this test, in the words of the description of its makers.

const NOBODY: Login = { user: '', password: '' };
const open: (Server | LineServer)[] = [];
const devices: HomeDevice[] = [];
afterEach(() => {
  for (const d of devices.splice(0)) d.stop();
  for (const s of open.splice(0)) (s as Server).closeAllConnections?.(), s.close();
  vi.useRealTimers();
});

const listening = async (s: Server | LineServer): Promise<number> => {
  open.push(s);
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return (s.address() as { port: number }).port;
};
async function reach(port: number): Promise<{ reach: Reach; wires: NodeWires }> {
  const wires = new NodeWires();
  wires.world.set('192.168.1.60:80', port);
  wires.local.add('192.168.1.60');
  await wires.allow('192.168.1.60', 80);
  return { reach: new Reach(wires, '192.168.1.60', 80), wires };
}
const server = (answer: (q: IncomingMessage & { body: string }, a: ServerResponse) => unknown): Promise<number> =>
  listening(
    createServer((q, a) => {
      let body = '';
      q.on('data', (d) => (body += String(d)));
      q.on('end', () => void answer(Object.assign(q, { body }), a));
    }),
  );
const json = (a: ServerResponse, what: unknown, status = 200) => a.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(what));

/** Starts looking at a device, and waits until it says what is asked for. */
function look(kind: HomeKind, to: Reach, login = NOBODY): { device: HomeDevice; until: (fits: (d: HomeDevice) => boolean) => Promise<HomeDevice> } {
  const device = homeDevice(kind, to, login);
  devices.push(device);
  let more = () => undefined as void;
  device.start(() => more());
  const until = (fits: (d: HomeDevice) => boolean) =>
    new Promise<HomeDevice>((ok, no) => {
      const end = setTimeout(() => no(new Error(`${device.trouble} ${JSON.stringify(device.seen)}`)), 4000);
      more = () => fits(device) && (clearTimeout(end), ok(device));
      more();
    });
  return { device, until };
}
const thing = (d: HomeDevice, name: string): Thing => d.seen!.things.find((t) => t.name === name)!;

describe('a lamp with WLED', () => {
  const lamp = () => ({ state: { on: true, bri: 128, seg: [{ id: 0, n: 'Desk', on: true, bri: 255, col: [[255, 160, 0], [0, 0, 0], [0, 0, 0]] }, { id: 3, on: false, bri: 51, col: ['00FF0080'] }] }, info: { name: 'Strip', ver: '0.15.0', leds: { count: 60, pwr: 350 } } });
  const asked: string[] = [];
  async function real() {
    asked.length = 0;
    const now = lamp();
    const port = await server((q, a) => {
      asked.push(`${q.method} ${q.url} ${q.body}`.trim());
      if (q.method === 'GET' && q.url === '/json/si') return json(a, now);
      if (q.method !== 'POST' || q.url !== '/json/state' || q.headers['content-type'] !== 'application/json') return a.writeHead(404).end();
      const set = JSON.parse(q.body) as { seg?: { id: number }[] };
      if (set.seg) for (const s of set.seg) Object.assign(now.state.seg.find((x) => x.id === s.id)!, s);
      else Object.assign(now.state, set);
      return json(a, { success: true });
    });
    return look('wled', (await reach(port)).reach);
  }

  it('shows the strip and its parts with brightness and colour', async () => {
    const d = await (await real()).until((x) => !!x.seen);
    expect(d.seen).toEqual({
      name: 'Strip',
      version: '0.15.0',
      things: [
        { id: 'all', name: 'Strip', kind: 'light', on: true, level: 128 / 255, colour: [255, 160, 0] },
        { id: '0', name: 'Desk', kind: 'light', on: true, level: 1, colour: [255, 160, 0] },
        { id: '3', name: 'Strip 2', kind: 'light', on: false, level: 0.2, colour: [0, 255, 0] },
        { id: 'leds', name: 'LED', kind: 'value', said: '60 · 350 mA' },
      ],
    });
  });

  it('switches only when somebody asks for it, all of it or one part by its number', async () => {
    const { until } = await real();
    const d = await until((x) => !!x.seen);
    expect(asked).toEqual(['GET /json/si']);
    await d.turn(thing(d, 'Strip'), false);
    expect(asked[1]).toBe('POST /json/state {"on":false}');
    expect(thing(d, 'Strip').on).toBe(false);
    await d.dim(thing(d, 'Strip 2'), 0.5);
    expect(asked[3]).toBe('POST /json/state {"seg":[{"id":3,"on":true,"bri":128}]}');
    expect(thing(d, 'Strip 2')).toMatchObject({ on: true, level: 128 / 255 });
  });

  it('asks again and again as long as somebody looks, and no longer', async () => {
    const { device, until } = await real();
    await until((x) => !!x.seen);
    await new Promise((ok) => setTimeout(ok, 2800));
    expect(asked).toHaveLength(2);
    device.stop();
    await new Promise((ok) => setTimeout(ok, 2800));
    expect(asked).toHaveLength(2);
  }, 10_000);
});

describe('a plug with Tasmota', () => {
  const PLUG = {
    Status: { DeviceName: 'Plug', FriendlyName: ['Coffee machine', 'Lamp'] },
    StatusFWR: { Version: '14.3.0(tasmota)' },
    StatusSTS: { POWER1: 'ON', POWER2: 'OFF', Dimmer: 40, Color: 'FF8000' },
    StatusSNS: { Time: '2027-03-14T09:30:00', AM2301: { Temperature: 23.4, Humidity: 41 }, ENERGY: { Power: 42, Voltage: 231 }, TempUnit: 'C' },
  };
  const asked: string[] = [];
  async function real(password = '', login = NOBODY) {
    asked.length = 0;
    const now = structuredClone(PLUG);
    const port = await server((q, a) => {
      const url = new URL(q.url!, 'http://x');
      if (url.pathname !== '/cm') return a.writeHead(404).end();
      if (password && (url.searchParams.get('user') !== 'admin' || url.searchParams.get('password') !== password)) return json(a, { WARNING: 'Need user=<username>&password=<password>' }, 401);
      const line = url.searchParams.get('cmnd')!;
      asked.push(line);
      if (line === 'Status 0') return json(a, now);
      const [, key, to] = /^(\w+) (\w+)$/.exec(line)!;
      if (key === 'Dimmer') now.StatusSTS.Dimmer = Number(to);
      else Object.assign(now.StatusSTS, { [key!.toUpperCase()]: to });
      return json(a, { [key!.toUpperCase()]: to });
    });
    return look('tasmota', (await reach(port)).reach, login);
  }

  it('shows its relays, its light and what it measures', async () => {
    const d = await (await real()).until((x) => !!x.seen);
    expect(d.seen!.name).toBe('Plug');
    expect(d.seen!.things).toEqual([
      { id: 'POWER1', name: 'Coffee machine', kind: 'switch', on: true },
      { id: 'POWER2', name: 'Lamp', kind: 'light', on: false, level: 0.4, colour: [255, 128, 0] },
      { id: 'AM2301 Temperature', name: 'AM2301 Temperature', kind: 'value', said: '23.4 °C' },
      { id: 'AM2301 Humidity', name: 'AM2301 Humidity', kind: 'value', said: '41 %' },
      { id: 'ENERGY Power', name: 'ENERGY Power', kind: 'value', said: '42 W' },
      { id: 'ENERGY Voltage', name: 'ENERGY Voltage', kind: 'value', said: '231 V' },
    ]);
  });

  it('is switched with the commands of its makers', async () => {
    const d = await (await real()).until((x) => !!x.seen);
    await d.turn(thing(d, 'Coffee machine'), false);
    await d.dim(thing(d, 'Lamp'), 0.75);
    expect(asked.filter((a) => a !== 'Status 0')).toEqual(['Power1 OFF', 'Dimmer 75']);
    expect(thing(d, 'Coffee machine').on).toBe(false);
    expect(thing(d, 'Lamp').level).toBe(0.75);
  });

  it('wants its password, and is not asked a second time without it', async () => {
    const d = await (await real('s&cret=1')).until((x) => !!x.trouble);
    expect(d.trouble).toBe('password');
    expect(d.seen).toBeUndefined();
    const mine = await (await real('s&cret=1', { user: '', password: 's&cret=1' })).until((x) => !!x.seen);
    expect(mine.trouble).toBeUndefined();
  });
});

describe('a board with ESPHome', () => {
  const sum = (words: string) => createHash('md5').update(words).digest('hex');
  const talk = (a: ServerResponse, event: string, data: unknown) => a.write(`id: 1\nevent: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  const asked: string[] = [];
  let listeners: ServerResponse[] = [];

  /** `digest`: the web server of an ESP32 asks for the name and the password this way. */
  async function real(login = NOBODY, lock?: 'basic' | 'digest') {
    [asked.length, listeners] = [0, []];
    const port = await server((q, a) => {
      const said = q.headers.authorization ?? '';
      if (lock === 'digest') {
        const of = (k: string) => new RegExp(`\\b${k}="?([^",]+)`).exec(said)?.[1] ?? '';
        const good = sum(`${sum('admin:home:flower')}:n0nce:${of('nc')}:${of('cnonce')}:auth:${sum(`${q.method}:${q.url}`)}`);
        if (of('response') !== good || of('uri') !== q.url || of('opaque') !== '5ccc') return a.writeHead(401, { 'WWW-Authenticate': 'Digest realm="home", qop="auth", nonce="n0nce", opaque="5ccc"' }).end();
      } else if (lock && said !== `Basic ${btoa('admin:flower')}`) return a.writeHead(401, { 'WWW-Authenticate': 'Basic realm="home"' }).end();
      asked.push(`${q.method} ${q.url}`);
      if (q.method === 'POST') return a.end();
      if (q.url !== '/events') return a.writeHead(404).end();
      a.writeHead(200, { 'Content-Type': 'text/event-stream' });
      listeners.push(a);
      talk(a, 'ping', { title: 'Greenhouse', comment: '', ota: true });
      talk(a, 'state', { id: 'light-grow_light', name: 'Grow light', state: 'ON', brightness: 51, color: { r: 255, g: 0, b: 128 } });
      talk(a, 'state', { id: 'switch/Water pump', name: 'Water pump', state: 'OFF', value: false });
      talk(a, 'state', { id: 'sensor-air', name: 'Air', state: '21.5 °C', value: 21.5 });
      return undefined;
    });
    const r = await reach(port);
    return { ...look('esphome', r.reach, login), wires: r.wires };
  }

  it('tells by itself when something changes', async () => {
    const { until } = await real();
    const d = await until((x) => x.seen?.things.length === 3);
    expect(d.seen).toEqual({
      name: 'Greenhouse',
      version: '',
      things: [
        { id: 'light-grow_light', name: 'Grow light', kind: 'light', on: true, level: 0.2, colour: [255, 0, 128] },
        { id: 'switch/Water pump', name: 'Water pump', kind: 'switch', on: false },
        { id: 'sensor-air', name: 'Air', kind: 'value', said: '21.5 °C' },
      ],
    });
    // A message in two pieces, cut in the middle of a letter.
    const piece = Buffer.from('event: state\ndata: {"id":"sensor-air","state":"22 °C"}\n\n');
    listeners[0]!.write(piece.subarray(0, 48));
    await new Promise((ok) => setTimeout(ok, 50));
    listeners[0]!.write(piece.subarray(48));
    await until((x) => thing(x, 'Air').said === '22 °C');
    expect(asked).toEqual(['GET /events']);
  });

  it('is switched by the address that it gave itself', async () => {
    const { until } = await real();
    const d = await until((x) => x.seen?.things.length === 3);
    await d.turn(thing(d, 'Water pump'), true);
    await d.turn(thing(d, 'Grow light'), false);
    await d.dim(thing(d, 'Grow light'), 0.5);
    expect(asked.slice(1)).toEqual(['POST /switch/Water%20pump/turn_on', 'POST /light/grow_light/turn_off', 'POST /light/grow_light/turn_on?brightness=128']);
  });

  it.each(['basic', 'digest'] as const)('says who asks when the device wants to know it (%s)', async (lock) => {
    const no = await (await real(NOBODY, lock)).until((x) => !!x.trouble);
    expect(no.trouble).toBe('password');
    const wrong = await (await real({ user: 'admin', password: 'tree' }, lock)).until((x) => !!x.trouble);
    expect(wrong.trouble).toBe('password');
    const { until } = await real({ user: 'admin', password: 'flower' }, lock);
    const d = await until((x) => x.seen?.things.length === 3);
    await d.turn(thing(d, 'Water pump'), true);
    expect(asked).toEqual(['GET /events', 'POST /switch/Water%20pump/turn_on']);
  });

  it('is heard again after it was gone', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { device } = await real();
    const settle = async () => {
      for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok));
    };
    await vi.waitFor(async () => (await settle(), expect(device.seen?.things).toHaveLength(3)));
    listeners[0]!.end();
    await vi.waitFor(async () => (await settle(), expect(device.trouble).toBe('failed')));
    // What was known stays on the screen.
    expect(device.seen!.things).toHaveLength(3);
    vi.advanceTimersByTime(5000);
    await vi.waitFor(async () => (await settle(), expect(asked).toHaveLength(2)));
    await vi.waitFor(async () => (await settle(), expect(device.trouble).toBeUndefined()));
  });

  it('answers a question for the password as the standard shows it', () => {
    // The example of RFC 2617, section 3.5.
    const asked = 'Digest realm="testrealm@host.com", qop="auth,auth-int", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093", opaque="5ccc069c403ebaf9f0171e9517f40e41"';
    expect(answerTo(asked, { user: 'Mufasa', password: 'Circle Of Life' }, 'GET', '/dir/index.html', 1, '0a4f113b')).toContain('response="6629fae49393a05397450978507c4ef1"');
    expect(answerTo('Bearer', { user: 'a', password: 'b' }, 'GET', '/', 1, '')).toBeUndefined();
  });
});

describe('what answers can be anything', () => {
  it('is named when it is something else', async () => {
    for (const body of ['<html>My router</html>', '[]', '{"state":5,"info":{}}', '{"state":{"on":true}}', '']) {
      const d = await look('wled', (await reach(await server((_, a) => a.end(body)))).reach).until((x) => !!x.trouble);
      expect(d.trouble, body).toBe('other');
    }
    const line = await listening(createLine((s) => void s.end('SSH-2.0-box\r\n')));
    expect((await look('tasmota', (await reach(line)).reach).until((x) => !!x.trouble)).trouble).toBe('other');
  });

  it('may be as long as it likes, and is not read to the end', async () => {
    let sent = 0;
    const port = await server((_, a) => {
      a.writeHead(200);
      // Not again after an error: Node would call back at once, for ever.
      const more = (): unknown => a.write('x'.repeat(65536), (error) => (sent++, error || a.destroyed || setImmediate(more)));
      more();
    });
    expect((await look('wled', (await reach(port)).reach).until((x) => !!x.trouble)).trouble).toBe('large');
    expect(sent).toBeLessThan(200);
  });

  it('may hold texts and numbers that no device gives', async () => {
    const odd = { state: { on: true, bri: 1e9, seg: [null, 5, ...Array.from({ length: 100 }, (_, i) => ({ id: 'x', n: `<b>${'n'.repeat(500)}\u0000`, col: [[-5, 1e9, 'a']], i }))] }, info: { ver: {}, name: 'a\nb' } };
    const d = await look('wled', (await reach(await server((_, a) => json(a, odd)))).reach).until((x) => !!x.seen);
    expect(d.seen!.name).toBe('a b');
    expect(d.seen!.things.length).toBeLessThan(40);
    expect(d.seen!.things[0]!.level).toBe(1);
    for (const t of d.seen!.things) expect(t.name.length).toBeLessThanOrEqual(80);
    expect(d.seen!.things[1]!.colour).toEqual([0, 255, 0]);
  });

  it('may say nothing at all', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const port = await listening(createLine(() => undefined));
    const late = (await reach(port)).reach.ask('GET', '/').catch((e: unknown) => e);
    await new Promise((ok) => setImmediate(ok));
    vi.advanceTimersByTime(8000);
    expect(await late).toMatchObject({ why: 'late' });
    expect(await late).toBeInstanceOf(HomeError);
  });

  it('is not asked when the person did not allow its address', async () => {
    let asked = 0;
    const { wires } = await reach(await server((_, a) => (asked++, a.end('{}'))));
    wires.allowed.clear();
    const d = await look('wled', new Reach(wires, '192.168.1.60', 80)).until((x) => !!x.trouble);
    expect(d.trouble).toBe('local');
    expect(asked).toBe(0);
  });
});

it('reads addresses the way people copy them', () => {
  expect(addressOf(' http://192.168.1.20:8080/index.html ', 80)).toEqual({ host: '192.168.1.20', port: 8080 });
  expect(addressOf('WLED-Desk.local', 80)).toEqual({ host: 'wled-desk.local', port: 80 });
  expect(addressOf('[fe80::1]:2633', 80)).toEqual({ host: '[fe80::1]', port: 2633 });
  for (const no of ['', 'a b', 'http://', 'me@192.168.1.20', '192.168.1.20:99999', '-a', `${'a'.repeat(300)}`, '192.168.1.20\r\nX: 1']) expect(addressOf(no, 80), no).toBeUndefined();
});
