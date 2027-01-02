import { connect } from 'node:net';
import { Bench } from '@coff/project';
import { build, Rig } from '@coff/sketch';
import { afterEach, describe, expect, it } from 'vitest';
import { build as desk } from '../../../packages/project/test/desk.ts';
import { Served } from '../src/net-served.ts';
import { NodeWires } from './wires-node.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((f) => f()));

/** A board in the lab whose time goes on with the clock, a door of this computer in front of it, and real programs as browsers. */
async function serve(source: string, { uid = 'u', wait = 3.2, lan = false } = {}) {
  const { project, items } = desk({ u: ESP32 }, []);
  const built = build(source, items.get(ESP32)!);
  expect(built.problem?.text.en).toBeUndefined();
  const rig = new Rig(new Bench(project, items), new Map([['u', built.program!]]));
  rig.run(wait);
  let now = wait;
  const run = { net: rig.net, paused: false, get time() { return now; }, act: (what: () => void) => what() };
  const timer = setInterval(() => run.paused || (rig.run(0.02), (now += 0.02)), 10);
  const wires = new NodeWires();
  const served = new Served(run, uid, lan, (why) => `words: ${why} ğ`, 'bilgisayar');
  served.opened((await wires.serve(lan, true, served.hear))!);
  closing.push(() => (clearInterval(timer), served.close(), void wires.rest()));
  return { rig, run, served, wires, at: served.address! };
}
const web = (setup: string, more = '', loop = 'server.handleClient();') =>
  `#include <WiFi.h>\n#include <WebServer.h>\n${more}\nWebServer server(80);\nvoid setup() { WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); ${setup} server.begin(); }\nvoid loop() { ${loop} delay(1); }`;

describe('the page of a board in the real browser', () => {
  it('shows a page, and a button in it reaches the program', async () => {
    const { at, rig } = await serve(web(`pinMode(2, OUTPUT); server.on("/", []() { server.send(200, "text/html", "<!doctype html><html><head><title>Lamba</title></head><body>Işık</body></html>"); });
      server.on("/on", HTTP_POST, []() { digitalWrite(2, HIGH); server.sendHeader("Location", "http://" + WiFi.localIP().toString() + "/"); server.send(303, "text/plain", "ok"); });`));
    const r = await fetch(at);
    expect([r.status, r.headers.get('content-type')]).toEqual([200, 'text/html']);
    const text = await r.text();
    expect(text).toMatch(/^<!doctype html><html><head><script>/);
    expect(text).toContain('<title>Lamba</title></head><body>Işık</body></html>');
    const on = await fetch(`${at}on`, { method: 'POST', body: 'x=1', redirect: 'manual' });
    // The board names its own address. In this browser that is the door.
    expect([on.status, on.headers.get('location')]).toEqual([303, '/']);
    expect(rig.controllers[0]!.hands.get('GPIO2')).toBe('high');
  });

  it('hands over pictures and other bytes as they are', async () => {
    const { at } = await serve(web(`server.on("/b", []() { static const uint8_t b[] = { 0, 255, 128, 10, 13 }; server.send_P(200, "image/png", (const char*)b, 5); });`));
    const r = await fetch(`${at}b`);
    expect([r.headers.get('content-type'), ...new Uint8Array(await r.arrayBuffer())]).toEqual(['image/png', 0, 255, 128, 10, 13]);
  });

  it('only listens to the one who wrote its own address', async () => {
    const { at } = await serve(web(`server.on("/", []() { server.send(200, "text/plain", "secret"); });`));
    const port = Number(new URL(at).port);
    const raw = (head: string) =>
      new Promise<string>((done) => {
        let out = '';
        const s = connect(port, '127.0.0.1', () => s.write(`GET / HTTP/1.1\r\n${head}\r\n\r\n`));
        s.on('data', (d) => (out += d.toString()));
        s.on('close', () => done(out));
      });
    // A name of somebody else that leads to this computer.
    expect(await raw(`Host: evil.example:${port}`)).toMatch(/^HTTP\/1\.1 421 (?![\s\S]*secret)/);
    expect(await raw(`Host: 127.0.0.1:${port}\r\nOrigin: http://evil.example`)).toMatch(/^HTTP\/1\.1 403 (?![\s\S]*secret)/);
    expect(await raw(`Host: 127.0.0.1:${port}\r\nSec-Fetch-Site: cross-site\r\nSec-Fetch-Mode: no-cors`)).toMatch(/^HTTP\/1\.1 403 /);
    expect(await raw(`Host: localhost:${port}`)).toMatch(/^HTTP\/1\.1 200 [\s\S]*secret$/);
    expect(await raw(`Host: 127.0.0.1:${port}\r\nX: ${'x'.repeat(20_000)}`)).toMatch(/^HTTP\/1\.1 413 /);
  });

  it('says why there is no page', async () => {
    const { at, run } = await serve(web('', '', ''));
    const none = await fetch(at);
    expect([none.status, await none.text()]).toEqual([504, expect.stringContaining('words: late ğ')]);
    run.paused = true;
    const still = await fetch(at);
    expect([still.status, await still.text()]).toEqual([503, expect.stringContaining('words: paused')]);
    const gone = await serve(web(''), { uid: 'nobody' });
    expect(await (await fetch(gone.at)).text()).toContain('words: gone');
  }, 40_000);

  it('carries a WebSocket at another port', async () => {
    const { at } = await serve(
      web(
        `ws.begin(); ws.onEvent([](uint8_t n, WStype_t t, uint8_t* p, size_t l) { if (t == WStype_TEXT) { String s = (char*)p; ws.sendTXT(n, s + "!"); } });
         server.on("/", []() { server.send(200, "text/html", "<html><body>x</body></html>"); });`,
        '#include <WebSocketsServer.h>\nWebSocketsServer ws(81);',
        'server.handleClient(); ws.loop();',
      ),
    );
    // What the script in front of the page makes of ws://127.0.0.1:81/
    const page = await (await fetch(at)).text();
    const script = /<script>([\s\S]*?)<\/script>/.exec(page)![1]!;
    const asked: string[] = [];
    const window = { WebSocket: class { constructor(u: string) { asked.push(u); } }, fetch: (u: string) => asked.push(u), EventSource: class { constructor(u: string) { asked.push(u); } } };
    const X = { prototype: { open: (_: string, u: string) => asked.push(u) } };
    new Function('window', 'location', 'XMLHttpRequest', script)(window, new URL(at), X);
    new window.WebSocket('ws://127.0.0.1:81/');
    new window.WebSocket('ws://192.168.1.100:81/');
    new window.WebSocket('wss://example.com/x');
    window.fetch('http://192.168.1.100/a?b=1');
    window.fetch('/led');
    X.prototype.open('GET', 'http://192.168.1.100:8080/x');
    const host = new URL(at).host;
    expect(asked).toEqual([`ws://${host}/~81/`, `ws://${host}/~81/`, 'wss://example.com/x', `http://${host}/a?b=1`, '/led', `http://${host}/~8080/x`]);

    const ws = new WebSocket(asked[0]!);
    const heard = new Promise<string>((done) => (ws.onmessage = (e) => done(String(e.data))));
    await new Promise((ok) => (ws.onopen = ok));
    ws.send('ışık');
    expect(await heard).toBe('ışık!');
    ws.close();
  }, 20_000);

  it('hands on events as they come', async () => {
    const { at } = await serve(
      web(
        `server.on("/events", []() { WiFiClient c = server.client(); c.print("HTTP/1.1 200 OK\\r\\nContent-Type: text/event-stream\\r\\n\\r\\n"); for (int i = 0; i < 3; i++) { c.print("data: " + String(i) + "\\n\\n"); delay(300); } c.stop(); });`,
      ),
    );
    const r = await fetch(`${at}events`);
    expect(r.headers.get('content-type')).toBe('text/event-stream');
    const pieces: string[] = [];
    for await (const b of r.body!) pieces.push(new TextDecoder().decode(b));
    expect(pieces.join('')).toBe('data: 0\n\ndata: 1\n\ndata: 2\n\n');
    expect(pieces.length).toBeGreaterThan(1);
  });

  it('ends with the circuit', async () => {
    const { at, served, rig, wires } = await serve(web(`server.on("/", []() { server.send(200, "text/plain", "x"); });`));
    expect((await fetch(at)).status).toBe(200);
    expect(rig.net.visitors.size).toBe(1);
    served.close();
    await wires.rest();
    expect(rig.net.visitors.size).toBe(0);
    await expect(fetch(at)).rejects.toThrow();
  });
});
