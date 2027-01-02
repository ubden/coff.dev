import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import dns from 'node:dns';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { change } from '@coff/assistant';
import { main } from '../src/main.ts';
import { answerer } from '../src/mcp.ts';
import { Shelf } from '../src/shelf.ts';
import { toolsOf } from '../src/tools.ts';

// The command line and the server for assistants never reach a real network, whatever a program asks for.

const folder = mkdtempSync(join(tmpdir(), 'coff-net-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const shelf = new Shelf();
const EMPTY = { format: 1, name: '', items: [], wires: [] } as const;

const ways = [vi.spyOn(globalThis, 'fetch'), vi.spyOn(Socket.prototype, 'connect'), vi.spyOn(dns, 'lookup'), vi.spyOn(dns.promises, 'lookup')];
class NoSocket {
  static opened = 0;
  constructor() {
    NoSocket.opened++;
  }
}
beforeEach(() => {
  for (const w of ways) w.mockClear();
  NoSocket.opened = 0;
  vi.stubGlobal('WebSocket', NoSocket);
});
afterEach(() => {
  for (const w of ways) expect(w).not.toHaveBeenCalled();
  expect(NoSocket.opened).toBe(0);
  vi.unstubAllGlobals();
});

const ASKS = `#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
void ask(String a) { HTTPClient h; h.begin(a); Serial.println(a + " " + h.GET()); h.end(); }
void setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); }
void loop() { ask("http://example.com/"); ask("https://example.com/"); ask("http://192.168.1.60/"); ask("http://127.0.0.1/"); delay(1000); }
`;
const board = (program: string, part = 'espressif/esp32-devkitc-v4') => change({ ...EMPTY, items: [], wires: [] }, { parts: { board: { part, program } } }, shelf, 'en');

describe('no real network without a window', { timeout: 60_000 }, () => {
  it('on the command line', async () => {
    const path = join(folder, 'asks.coff');
    writeFileSync(path, JSON.stringify(board(ASKS)));
    const out: string[] = [];
    await main(['--lang', 'en', 'run', path, '--for', '20'], (x) => out.push(x), (x) => out.push(x));
    const said = out.join('\n');
    for (const a of ['http://example.com/', 'https://example.com/', 'http://192.168.1.60/', 'http://127.0.0.1/']) expect(said).toContain(`${a} -1`);
    // It says so, and does not leave the person with a number.
    expect(said).toMatch(/example\.com[^\n]*internet/);
  });

  it('in Python on a Raspberry Pi', async () => {
    const path = join(folder, 'pi.coff');
    writeFileSync(path, JSON.stringify(board('import urllib.request\ntry:\n    urllib.request.urlopen("http://example.com/")\nexcept OSError as e:\n    print("no way:", e)\n', 'raspberry-pi/4-model-b')));
    const out: string[] = [];
    await main(['--lang', 'en', 'run', path], (x) => out.push(x), (x) => out.push(x));
    expect(out.join('\n')).toContain('no way:');
  });

  it('for an assistant, which has no tool to open one either', () => {
    writeFileSync(join(folder, 'mcp.coff'), JSON.stringify(board(ASKS)));
    const tools = toolsOf(shelf, folder, 'en');
    expect(tools.filter((t) => /internet|open_net|allow/i.test(t.name))).toEqual([]);
    const answer = answerer(tools, '1');
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
    const run = answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'run_circuit', arguments: { file: 'mcp.coff', seconds: 6 }, _meta: meta } }) as { result: { content: { text?: string }[] } };
    expect(run.result.content.map((c) => c.text).join('\n')).toContain('http://example.com/ -1');
  });
});
