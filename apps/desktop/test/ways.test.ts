import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ESP32, Lab } from '../../../packages/sketch/test/net-lab.ts';
import type { Run } from '../src/run.ts';
import type { Wires } from '../src/wires.ts';
import { NodeWires } from './wires-node.ts';

// What the person allowed, and how long it lasts. The lines of the installed program are played by the test.

const shell = vi.hoisted(() => ({ wires: undefined as Wires | undefined }));
vi.mock('../src/wires.ts', async (real) => ({ ...(await real<typeof import('../src/wires.ts')>()), wires: () => shell.wires }));
const store = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) });

let node: NodeWires;
let servers: Server[];
let heard: string[];
type Ways = typeof import('../src/ways.ts');
type HomeState = typeof import('../src/home.ts');
let ways: Ways;
let home: HomeState;

const answering = async (host: string, body: string): Promise<void> => {
  const s = createServer((q, a) => (heard.push(`${host} ${q.method} ${q.url}`), a.end(body)));
  servers.push(s);
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  node.world.set(`${host}:80`, (s.address() as { port: number }).port);
};
beforeEach(async () => {
  [node, servers, heard] = [new NodeWires(), [], []];
  store.clear();
  shell.wires = node;
  vi.resetModules();
  ways = await import('../src/ways.ts');
  home = await import('../src/home.ts');
  node.local.add('192.168.1.60');
  await answering('192.168.1.60', '{"state":{"on":true},"info":{"ver":"1"}}');
  await answering('weather.example.org', 'sunny');
});
afterEach(async () => {
  ways.shutWays();
  await node.rest();
  for (const s of servers) s.closeAllConnections(), s.close();
});

/** A circuit whose program asks for both addresses, again and again. */
function circuit(): { lab: Lab; until: (fits: () => boolean) => Promise<void> } {
  const lab = new Lab({
    u: {
      item: ESP32,
      source: `#include <WiFi.h>\n#include <HTTPClient.h>
void ask(const char* a) { HTTPClient h; h.begin(a); Serial.println(h.GET()); h.end(); }
void setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(20); }
void loop() { ask("http://weather.example.org/"); ask("http://192.168.1.60/json"); delay(500); }`,
    },
  });
  ways.hitch(lab.rig as unknown as Run);
  const until = async (fits: () => boolean) => {
    for (let i = 0; i < 400 && !fits(); i++) {
      lab.run(0.05);
      await new Promise((ok) => setTimeout(ok, 4));
    }
    expect(fits()).toBe(true);
  };
  return { lab, until };
}
const why = (host: string) => ways.far.asked.find((a) => a.host === host && a.kind === 'HTTP')?.why;

describe('the way to the internet', () => {
  it('is shut until the person opens it, and the list says what was asked for', async () => {
    const { until, lab } = circuit();
    await until(() => ways.far.asked.length > 0 && lab.lines().length > 2);
    expect(ways.far.on).toBe(false);
    expect(ways.far.asked.find((a) => a.host === 'weather.example.org')).toMatchObject({ by: 'u', how: 'refused', why: 'shut' });
    expect(lab.lines()).not.toContain('200');
    expect(heard).toEqual([]);
    expect(lab.notes()).toContain('which is shut for this project');
    ways.setInternet(true);
    // Nobody reads any longer that it is shut.
    expect(lab.notes()).not.toContain('which is shut for this project');
    await until(() => lab.lines().includes('200'));
    expect(heard[0]).toBe('weather.example.org GET /');
    // The device at home is not the internet.
    await until(() => why('192.168.1.60') === 'local');
    expect(heard.some((h) => h.startsWith('192.168.1.60'))).toBe(false);
    expect(lab.notes()).toContain('allow this address in the list');
    await ways.allowHome('192.168.1.60', 80, true);
    expect(lab.notes()).not.toContain('allow this address in the list');
  });

  it('leads into the home only to the address that the person allowed', async () => {
    const { until } = circuit();
    ways.setInternet(true);
    node.yes = false;
    expect(await ways.allowHome('192.168.1.60', 80, true)).toBe(false);
    expect(ways.far.byHand.size).toBe(0);
    node.yes = true;
    expect(await ways.allowHome('192.168.1.60', 80, true)).toBe(true);
    await until(() => heard.includes('192.168.1.60 GET /json'));
    ways.forbidHome('192.168.1.60:80');
    heard.length = 0;
    await until(() => heard.length > 2);
    expect(new Set(heard)).toEqual(new Set(['weather.example.org GET /']));
  });

  it('is shut again when another project comes to the desk', async () => {
    ways.setInternet(true);
    await ways.allowHome('192.168.1.60', 80, true);
    ways.openNetwork(true, 'internet');
    ways.shutWays();
    expect([ways.far.on, ways.far.byHand.size, ways.far.asked.length]).toEqual([false, 0, 0]);
    // A yes that comes after the change belongs to the project before.
    const late = ways.allowHome('192.168.1.60', 80, true);
    ways.shutWays();
    expect(await late).toBe(false);
    expect(ways.far.byHand.size).toBe(0);
  });
});

describe('an assistant', () => {
  const project = (code: string, at: [number, number] = [0, 0]) => ({ format: 1 as const, name: '', items: [{ uid: 'u', item: ESP32, at, rot: 0 as const, code }], wires: [] });
  it('that changes a program finds the ways shut, and moving a part changes nothing', async () => {
    ways.setInternet(true);
    await ways.allowHome('192.168.1.60', 80, true);
    expect(ways.shutForNew(project('a'), project('a', [50, 0]))).toBe(false);
    expect([ways.far.on, ways.far.byHand.size]).toEqual([true, 1]);
    expect(ways.shutForNew(project('a'), project('b'))).toBe(true);
    expect([ways.far.on, ways.far.byHand.size]).toEqual([false, 0]);
    expect(ways.shutForNew(project('b'), project('c'))).toBe(false);
  });
});

describe('a device of the person', () => {
  it('is allowed for the window alone, and not for the programs', async () => {
    const { until } = circuit();
    ways.setInternet(true);
    await home.connectDevice('wled', '192.168.1.60', { user: '', password: '' }, true);
    expect(node.allowed.has('192.168.1.60:80')).toBe(true);
    await until(() => why('192.168.1.60') === 'local');
    expect(heard.filter((h) => h.startsWith('192.168.1.60'))).toEqual([]);
  });

  it('is not asked when the system window was answered with no', async () => {
    node.yes = false;
    await home.connectDevice('tasmota', '192.168.1.60', { user: '', password: '' }, true);
    expect(node.allowed.size).toBe(0);
    expect(heard).toEqual([]);
  });

  it('is remembered by its address, never with its password', async () => {
    await home.connectDevice('tasmota', '192.168.1.60', { user: 'admin', password: 'sunflower' }, true);
    expect(store.get('coff.device')).toBe('{"kind":"tasmota","address":"192.168.1.60"}');
    expect([...store.values()].join()).not.toContain('sunflower');
  });
});

describe('without the installed program', () => {
  it('there are no devices and no doors', async () => {
    shell.wires = undefined;
    const allow = vi.spyOn(node, 'allow');
    const serve = vi.spyOn(node, 'serve');
    await home.connectDevice('wled', '192.168.1.60', { user: '', password: '' }, true);
    await ways.openDoor(circuit().lab.rig as unknown as Run, 'u', false, true, () => '', '');
    expect([allow.mock.calls.length, serve.mock.calls.length, heard.length]).toEqual([0, 0, 0]);
  });
});
