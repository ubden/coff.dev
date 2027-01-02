import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Bench, type Items, type Project } from '@coff/project';
import { build, Rig, type Built } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { build as desk, load } from '../../../packages/project/test/desk.ts';
import { BRIDGE } from '../src/net-bridge.ts';
import { Browser } from '../src/net-browser.ts';
import { addressOn, dressPage, framed, lettersOf, movePlace, readEvents, readRefresh, typedAddress } from '../src/net-page.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';

/** A circuit with programs, and a phone beside it. */
function put(project: Project, items: Items, sources: Record<string, string>) {
  const programs = new Map<string, NonNullable<Built['program']>>();
  for (const [uid, source] of Object.entries(sources)) {
    const built = build(source, items.get(project.items.find((p) => p.uid === uid)!.item)!);
    expect(built.problem?.text.en).toBeUndefined();
    programs.set(uid, built.program!);
  }
  const rig = new Rig(new Bench(project, items), programs);
  let now = 0;
  const phone = new Browser(rig.net, () => now);
  /** The phone looks as often as the app has it look. */
  const run = (seconds: number) => {
    for (let left = seconds; left > 1e-9; left -= 0.03) {
      rig.run(Math.min(left, 0.03));
      now += Math.min(left, 0.03);
      phone.look();
    }
    for (const c of rig.controllers) expect(c.problem?.text.en, c.uid).toBeUndefined();
  };
  /** Until the page is there, or the reason why there is none. */
  const wait = () => {
    for (let i = 0; i < 400 && phone.busy; i++) run(0.03);
    expect(phone.busy).toBe(false);
    return phone.page?.text ?? '';
  };
  return { rig, net: rig.net, phone, run, wait, board: (uid: string) => rig.controllers.find((c) => c.uid === uid)! };
}
function lesson(name: string) {
  const { project, code } = JSON.parse(readFileSync(new URL(`../../../content/lessons/${name}.json`, import.meta.url), 'utf8')) as { project: Project; code: { tr: string; en: string } };
  return { code, ...put(project, new Map(project.items.map((p) => [p.item, load(p.item)])), { esp: code.tr }) };
}
/** One ESP32 in the network at home. `setup`: what its server does. */
function serve(setup: string, more = '', loop = 'server.handleClient();') {
  const { project, items } = desk({ u: ESP32 }, []);
  const d = put(project, items, {
    u: `#include <WiFi.h>\n#include <WebServer.h>\n${more}\nWebServer server(80);\nvoid setup() { WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); ${setup} server.begin(); }\nvoid loop() { ${loop} }`,
  });
  d.run(3.2);
  expect(d.net.pages(d.net.phone, 3.2).map((p) => p.address)).toContain('http://192.168.1.100/');
  return d;
}

describe('the text for the frame', () => {
  const start = { token: 'T0', address: 'http://192.168.4.1/a', kept: { x: '</script><script>alert(1)</script>' }, scroll: 0 };

  it('has the rules in front of everything that the program wrote', () => {
    const text = framed('<!doctype html><img src=x>', start);
    expect(text).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; /);
    const rules = /content="([^"]*)"/.exec(text)![1]!;
    // Nothing in them opens a way to another address. What the page may name as its base loads nothing.
    expect(rules.replace(/base-uri [^;]*/, '')).not.toMatch(/https?:|\*|'self'|connect-src|frame-src/);
    expect(rules).toContain("form-action 'none'");
    // What was kept cannot end the script and start another one.
    expect(text.match(/<\/script>/g)).toHaveLength(1);
    expect(text.indexOf('<img')).toBeGreaterThan(text.indexOf('</script>'));
  });

  it('carries the scripts and styles of the board in itself', () => {
    const page = `<head><base href="http://example.com/"><link rel="preconnect" href="http://example.com"><link rel="stylesheet" href="/s.css"><script defer src='app.js'></script><script src=gone.js></script></head><p>a < b</p>`;
    expect(dressPage(page).wants).toEqual(['/s.css', 'app.js', 'gone.js']);
    const { html } = dressPage(page, new Map([['/s.css', 'p{color:red}'], ['app.js', 'a("</script>")'], ['gone.js', undefined]]));
    expect(html).toBe('<head><style>p{color:red}</style></head><p>a < b</p><script>a("<\\/script>")</script>');
  });

  it('gives scripts an address of their own', () => {
    expect(movePlace('ws://${window.location.hostname}/ws')).toBe('ws://${phoneLocation.hostname}/ws');
    expect(movePlace('location.href="/on"; document.location = x; setTimeout("location.reload(true)", 9)')).toContain('phoneLocation.href="/on"; phoneLocation = x;');
    expect(movePlace(`setTimeout("location.reload(true);", 5000)`)).toBe(`setTimeout("phoneLocation.reload(true);", 5000)`);
    // The same letters in other places stay.
    for (const same of ['var location = 3;', 'the location of the sensor', 'my.location.href', 'location == 3', '{ location: 1 }', 'send("location=" + city)']) expect(movePlace(same)).toBe(same);
    expect(dressPage(`<button onclick="location.href='/on'">location.</button>`).html).toBe(`<button onclick="phoneLocation.href='/on'">location.</button>`);
    expect(dressPage(`<a href="javascript:location.reload()" onclick=location='/x' title="location.href">`).html).toBe(`<a href="javascript:phoneLocation.reload()" onclick=phoneLocation='/x' title="location.href">`);
  });

  it('is loaded again when the page wishes so', () => {
    expect(readRefresh('5')).toEqual({ after: 5, to: undefined });
    expect(readRefresh(`3; URL='/x'`)).toEqual({ after: 3, to: '/x' });
    expect(readRefresh('soon')).toBeUndefined();
    const { html, refresh } = dressPage('<meta http-equiv="refresh" content="10;url=/b"><p>');
    expect([html, refresh]).toEqual(['<p>', { after: 10, to: '/b' }]);
  });

  it('reads letters as a real browser does', () => {
    const bytes = 'Sıcaklık'.replace(/ı/g, '\xc4\xb1');
    expect(lettersOf(`<meta charset="utf-8">${bytes}`, 'text/html', true)).toEqual({ text: '<meta charset="utf-8">Sıcaklık', odd: false });
    expect(lettersOf(bytes, 'text/html; charset=UTF-8', true).text).toBe('Sıcaklık');
    // Nobody said which letters these are.
    expect(lettersOf(bytes, 'text/html', true)).toEqual({ text: 'SÄ±caklÄ±k', odd: true });
    expect(lettersOf('S\xfdcak', 'text/html', true)).toEqual({ text: 'Sıcak', odd: false });
  });

  it('finds whole addresses', () => {
    expect(typedAddress(' 192.168.4.1/on ')).toBe('http://192.168.4.1/on');
    expect(typedAddress('lamba.local')).toBe('http://lamba.local/');
    for (const none of ['', 'iki kelime', 'javascript:alert(1)', 'file:///c:/x']) expect(typedAddress(none)).toBeUndefined();
    const page = 'http://192.168.4.1/a/b?c=1';
    expect(addressOn(page, 'd')).toBe('http://192.168.4.1/a/d');
    expect(addressOn(page, '/d')).toBe('http://192.168.4.1/d');
    expect(addressOn(page, 'ws:///ws')).toBe('ws://192.168.4.1/ws');
    expect(addressOn(page, 'null/on')).toBe('http://192.168.4.1/on');
  });

  it('takes a stream of events apart, also when half of one is missing', () => {
    expect(readEvents('retry: 10000\r\nid: 5\r\nevent: beat\r\ndata: 21\r\ndata: 22\r\n\r\ndata: he')).toEqual({ events: [{ type: 'beat', data: '21\n22', id: '5' }], rest: 'data: he' });
  });
});

describe('the browser of the phone', () => {
  it('switches the lamp of the lesson with a tap', () => {
    const { phone, net, run, wait, board, code } = lesson('phone-lamp');
    run(1.5);
    // It is at home. The lamp has a network of its own.
    expect(net.phone.link?.ip).toBe('192.168.1.50');
    phone.type('192.168.4.1');
    wait();
    expect(phone.trouble).toMatchObject({ why: 'lost' });
    expect(phone.knows('Coff-Lamba')).toBe(false);
    phone.join('Coff-Lamba', 'wrong-one');
    run(1.5);
    expect(phone.refused).toEqual({ name: 'Coff-Lamba', full: false });
    phone.join('Coff-Lamba', /WIFI_PASSWORD = "([^"]+)"/.exec(code.tr)![1]);
    run(1.5);
    expect(net.phone.link?.ip).toBe('192.168.4.2');
    expect(net.pages(net.phone, 6).map((p) => p.address)).toEqual(['http://192.168.4.1/']);

    phone.type('192.168.4.1');
    expect(wait()).toContain('<h1>Işık kapalı</h1>');
    expect([...phone.hints]).toEqual([]);
    expect(board('esp').hands.get('D18')).toBe('low');
    const first = phone.page!;
    phone.hear({ kind: 'go', address: '/on' });
    // The old page stays until the new one is there. The answer to /on sends the phone back to the page.
    expect(phone.page).toBe(first);
    expect(wait()).toContain('<h1>Işık açık</h1>');
    expect(phone.address).toBe('192.168.4.1');
    expect(phone.page!.token).not.toBe(first.token);
    expect(board('esp').hands.get('D18')).toBe('high');
    expect(phone.canGoBack).toBe(false);

    // A program that starts again closes its network. The phone looks for it and goes back in.
    const c = board('esp');
    c.reset();
    phone.look();
    expect(net.phone.link).toBeUndefined();
    run(3);
    expect(net.phone.link?.to.name).toBe('Coff-Lamba');
    phone.reload();
    expect(wait()).toContain('Işık kapalı');
  });

  it('shows the weather of the lesson, which comes again every five seconds', () => {
    const { phone, run, wait } = lesson('phone-weather');
    run(1.5);
    phone.join('Coff-Hava', 'kendi-parolan');
    run(1.5);
    phone.type('192.168.4.1');
    expect(wait()).toMatch(/<h1>22\.0/);
    const { key } = phone.page!;
    run(4.5);
    expect(phone.page!.key).toBe(key);
    run(1);
    expect(phone.page!.key).toBe(key + 1);
  });

  it('says why there is no page', () => {
    const d = serve(`server.on("/", []() { server.send(200, "text/html", "ş"); }); server.on("/round", []() { server.sendHeader("Location", "/round"); server.send(302); }); server.on("/ist", []() { server.send(200, "text/plain", "ş <b>"); });`);
    const why = (address: string) => {
      d.phone.type(address);
      d.wait();
      return d.phone.trouble?.why;
    };
    expect(why('iki kelime')).toBe('address');
    expect(why('google.com')).toBe('internet');
    expect(why('lamba.local')).toBe('name');
    expect(why('192.168.1.77')).toBe('lost');
    expect(why('192.168.1.100:81')).toBe('refused');
    expect(why('192.168.1.100/round')).toBe('loop');
    // The page is there, and something about it is worth a word.
    expect(why('192.168.1.100')).toBeUndefined();
    expect([...d.phone.hints.keys()]).toEqual(['letters']);
    why('192.168.1.100/nix');
    expect([...d.phone.hints]).toEqual([['status', '404']]);
    d.phone.back();
    d.wait();
    expect(d.phone.address).toBe('192.168.1.100');
    why('192.168.1.100/ist');
    expect(d.phone.page!.text).toContain('&lt;b></pre>');
    d.phone.strayed();
    expect(d.phone.trouble?.why).toBe('away');
    d.phone.home();
    expect([d.phone.address, d.phone.page, d.phone.trouble, d.phone.canGoBack]).toEqual(['', undefined, undefined, false]);
  });

  it('logs in, keeps cookies and sends forms', () => {
    const d = serve(`const char* keep[] = {"Cookie"}; server.collectHeaders(keep, 1);
  server.on("/", []() { if (!server.authenticate("admin", "ş1")) return server.requestAuthentication(); server.sendHeader("Set-Cookie", "id=7; Path=/"); server.send(200, "text/html", "in"); });
  server.on("/form", HTTP_POST, []() { server.send(200, "text/plain", server.arg("a") + "|" + server.header("Cookie")); });`);
    d.phone.type('192.168.1.100');
    d.wait();
    expect(d.phone.login).toMatchObject({ wrong: false });
    d.phone.enter('admin', 'no');
    d.wait();
    expect(d.phone.login).toMatchObject({ wrong: true });
    d.phone.enter('admin', 'ş1');
    expect(d.wait()).toMatch(/in$/);
    d.phone.hear({ kind: 'go', address: '/form', method: 'POST', headers: [['Content-Type', 'application/x-www-form-urlencoded']], body: 'a=x+y' });
    expect(d.wait()).toContain('x y|id=7');
  });

  it('shows a page whose board never says that it is complete', () => {
    const { project, items } = desk({ u: ESP32 }, []);
    const d = put(project, items, {
      u: `#include <WiFi.h>
WiFiServer server(80);
void setup() { WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); server.begin(); }
void loop() { WiFiClient client = server.available(); if (client) { while (!client.available()) delay(1); client.println("HTTP/1.1 200 OK"); client.println("Content-Type: text/html"); client.println(); client.println("<h1>open</h1>"); while (client.connected()) delay(10); } }`,
    });
    d.run(3.2);
    d.phone.type('192.168.1.100');
    expect(d.wait()).toContain('<h1>open</h1>');
    expect([...d.phone.hints.keys()]).toEqual(['open']);
  });
});

/** An ESP32-CAM with two servers, like the example of its makers: one for the page and one for the stream. */
function camera() {
  const page = gzipSync('<!doctype html><title>Camera</title><img id="stream" src="">');
  const { project, items } = desk({ u: 'ai-thinker/esp32-cam' }, []);
  const d = put(project, items, {
    u: `#include "esp_camera.h"
#include <WiFi.h>
#include "esp_http_server.h"
const unsigned char page[] = { ${[...page].join(', ')} };
httpd_handle_t web = NULL, live = NULL;
static esp_err_t index_handler(httpd_req_t *req) { httpd_resp_set_type(req, "text/html"); httpd_resp_set_hdr(req, "Content-Encoding", "gzip"); return httpd_resp_send(req, (const char *)page, sizeof(page)); }
static esp_err_t capture(httpd_req_t *req) {
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) { httpd_resp_send_500(req); return ESP_FAIL; }
  httpd_resp_set_type(req, "image/jpeg");
  esp_err_t res = httpd_resp_send(req, (const char *)fb->buf, fb->len);
  esp_camera_fb_return(fb);
  return res;
}
static esp_err_t stream(httpd_req_t *req) {
  char part[64];
  Serial.println("stream");
  esp_err_t res = httpd_resp_set_type(req, "multipart/x-mixed-replace;boundary=frame");
  while (res == ESP_OK) {
    camera_fb_t *fb = esp_camera_fb_get();
    if (!fb) { res = ESP_FAIL; break; }
    size_t n = snprintf(part, 64, "Content-Type: image/jpeg\\r\\nContent-Length: %u\\r\\n\\r\\n", fb->len);
    res = httpd_resp_send_chunk(req, "\\r\\n--frame\\r\\n", strlen("\\r\\n--frame\\r\\n"));
    if (res == ESP_OK) res = httpd_resp_send_chunk(req, part, n);
    if (res == ESP_OK) res = httpd_resp_send_chunk(req, (const char *)fb->buf, fb->len);
    esp_camera_fb_return(fb);
  }
  Serial.println("over");
  return res;
}
void setup() {
  Serial.begin(115200);
  camera_config_t c;
  c.ledc_channel = LEDC_CHANNEL_0; c.ledc_timer = LEDC_TIMER_0;
  c.pin_d0 = 5; c.pin_d1 = 18; c.pin_d2 = 19; c.pin_d3 = 21; c.pin_d4 = 36; c.pin_d5 = 39; c.pin_d6 = 34; c.pin_d7 = 35;
  c.pin_xclk = 0; c.pin_pclk = 22; c.pin_vsync = 25; c.pin_href = 23; c.pin_sccb_sda = 26; c.pin_sccb_scl = 27; c.pin_pwdn = 32; c.pin_reset = -1;
  c.xclk_freq_hz = 20000000; c.pixel_format = PIXFORMAT_JPEG; c.frame_size = FRAMESIZE_QQVGA; c.jpeg_quality = 12; c.fb_count = 2;
  c.fb_location = CAMERA_FB_IN_PSRAM; c.grab_mode = CAMERA_GRAB_LATEST;
  if (esp_camera_init(&c) != ESP_OK) return;
  WiFi.begin("Coff-WiFi", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(50);
  httpd_config_t config = HTTPD_DEFAULT_CONFIG();
  httpd_uri_t a = { .uri = "/", .method = HTTP_GET, .handler = index_handler, .user_ctx = NULL };
  httpd_uri_t b = { .uri = "/capture", .method = HTTP_GET, .handler = capture, .user_ctx = NULL };
  httpd_uri_t s = { .uri = "/stream", .method = HTTP_GET, .handler = stream, .user_ctx = NULL };
  if (httpd_start(&web, &config) == ESP_OK) { httpd_register_uri_handler(web, &a); httpd_register_uri_handler(web, &b); }
  config.server_port += 1; config.ctrl_port += 1;
  if (httpd_start(&live, &config) == ESP_OK) httpd_register_uri_handler(live, &s);
}
void loop() { delay(1000); }`,
  });
  d.run(3.5);
  return d;
}

/** Runs the script in front of a page with just enough of a window around it. */
function inFrame(d: ReturnType<typeof put>) {
  const { phone } = d;
  const page = phone.page!;
  const said: Record<string, unknown>[] = [];
  const app = {
    postMessage(what: Record<string, unknown>) {
      said.push(what);
      if (what.token === page.token) phone.hear(what);
    },
  };
  class Thing extends EventTarget {
    readonly fields: Record<string, string>;
    constructor(fields: Record<string, string> = {}) {
      super();
      this.fields = fields;
    }
    getAttribute(name: string): string | null {
      return this.fields[name] ?? null;
    }
    closest(): this {
      return this;
    }
  }
  class Picture extends Thing {}
  class FormThing extends Thing {}
  class Progress extends Event {}
  class Fault extends Event {}
  const window = Object.assign(new EventTarget(), { parent: app, scrollTo() {}, scrollY: 0, RTCPeerConnection: 1 }) as unknown as Record<string, never> & EventTarget;
  const document = Object.assign(new EventTarget(), { currentScript: null, getElementById: () => null, getElementsByName: () => [] });
  const Past = class {};
  const names = { window, document, History: Past, Element: Thing, HTMLImageElement: Picture, HTMLFormElement: FormThing, ProgressEvent: Progress, ErrorEvent: Fault };
  new Function(...Object.keys(names), 'start', `(${BRIDGE})(start)`)(...Object.values(names), { token: page.token, address: page.address, kept: {}, scroll: 0 });
  const give = (data: unknown, source: unknown = app) => void window.dispatchEvent(Object.assign(new Event('message'), { data, source }));
  phone.tell = (what) => give({ ...what, token: page.token });
  return {
    window: window as unknown as Window & typeof globalThis & { phoneLocation: Location },
    document,
    said,
    give,
    Thing,
    Picture,
    /** Lets promises settle and time go on. */
    async pass(seconds: number) {
      for (let left = seconds; left > 1e-9; left -= 0.09) {
        await new Promise((ok) => setTimeout(ok, 0));
        d.run(0.09);
      }
      await new Promise((ok) => setTimeout(ok, 0));
    },
  };
}

describe('the script in front of a page', () => {
  it('hands fetch and XMLHttpRequest to the board', async () => {
    const d = serve(`server.on("/", []() { server.send(200, "text/html", ""); }); server.on("/t", []() { server.send(200, "application/json", "{\\"t\\":\\"21 °C\\"}"); }); server.on("/say", HTTP_POST, []() { server.send(201, "text/plain", server.arg("plain") + server.arg("v")); });`);
    d.phone.type('192.168.1.100');
    d.wait();
    const f = inFrame(d);
    const got: unknown[] = [];
    const { window: w } = f;
    void w.fetch('/t').then(async (r) => got.push(r.status, r.url, r.headers.get('content-type'), await r.json()));
    void w.fetch('say', { method: 'POST', body: 'ışık' }).then(async (r) => got.push(r.status, await r.text()));
    void w.fetch('/say', { method: 'post', body: new URLSearchParams({ v: 'a&b' }) }).then(async (r) => got.push(await r.text()));
    void w.fetch('https://api.example.com/').catch((e: Error) => got.push(e.name));
    const x = new w.XMLHttpRequest();
    x.onreadystatechange = function () {
      if (this.readyState === 4 && this.status === 200) got.push(JSON.parse(this.responseText));
    };
    x.open('GET', '/t', true);
    x.send();
    await f.pass(1.2);
    expect(got).toEqual(expect.arrayContaining([200, 'http://192.168.1.100/t', 'application/json', { t: '21 °C' }, 201, 'ışık', 'a&b', 'TypeError']));
    expect(got.filter((g) => typeof g === 'object')).toHaveLength(2);
    expect(d.phone.hints.get('internet')).toBe('https://api.example.com');
    // A frame cannot wait in the middle of a script.
    expect(() => new w.XMLHttpRequest().open('GET', '/t', false)).toThrow();
    expect([...d.phone.hints.keys()]).toContain('sync');
    expect('RTCPeerConnection' in w).toBe(false);
  });

  it('believes only messages that come from the app and carry its word', async () => {
    const d = serve(`server.on("/", []() { server.send(200, "text/html", ""); });`);
    d.phone.type('192.168.1.100');
    d.wait();
    const f = inFrame(d);
    let answer: string | undefined;
    void f.window.fetch('/').then(async (r) => (answer = await r.text()));
    await new Promise((ok) => setTimeout(ok, 0));
    const { id, token } = f.said.find((s) => s.kind === 'ask')!;
    const false_ = { id, status: 200, reason: '', headers: [], body: 'false', address: '' };
    let seen = 0;
    f.window.addEventListener('message', () => seen++);
    f.give({ ...false_, token: 'guess' });
    f.give({ ...false_, token }, {});
    await new Promise((ok) => setTimeout(ok, 0));
    expect(answer).toBeUndefined();
    // Others may write to the page as they like. What the app says stays between the two.
    expect(seen).toBe(2);
    f.give({ ...false_, token });
    await new Promise((ok) => setTimeout(ok, 0));
    expect([answer, seen]).toEqual(['false', 2]);
  });

  it('takes taps, addresses and what a page keeps', async () => {
    const d = serve(`server.on("/", []() { server.send(200, "text/html", "<a href=/on>"); }); server.on("/on", []() { server.send(200, "text/html", "on"); });`);
    d.phone.type('192.168.1.100');
    d.wait();
    const f = inFrame(d);
    expect([f.window.phoneLocation.hostname, String(f.window.phoneLocation)]).toEqual(['192.168.1.100', 'http://192.168.1.100/']);
    f.window.localStorage.setItem('name', 'x');
    expect([f.window.localStorage.getItem('name'), f.window.localStorage.getItem('other'), f.window.localStorage.length]).toEqual(['x', null, 1]);
    const tap = new Event('click', { cancelable: true });
    Object.defineProperty(tap, 'target', { value: new f.Thing({ href: '/on' }) });
    f.window.dispatchEvent(tap);
    expect(tap.defaultPrevented).toBe(true);
    expect(d.wait()).toMatch(/on$/);
    expect(d.phone.address).toBe('192.168.1.100/on');
    // The next page from this board finds it again.
    expect(d.phone.page!.text).toContain('"kept":{"name":"x"}');
  });

  it('keeps the line open for events and a WebSocket', async () => {
    const { project, items } = desk({ u: ESP32 }, []);
    const d = put(project, items, {
      u: `#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
AsyncWebServer server(80); AsyncWebSocket ws("/ws"); AsyncEventSource events("/events");
void setup() {
  WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50);
  ws.onEvent([](AsyncWebSocket *s, AsyncWebSocketClient *c, AwsEventType type, void *arg, uint8_t *data, size_t len) { if (type == WS_EVT_DATA) { data[len] = 0; ws.textAll(String("echo ") + (char*)data); } });
  server.addHandler(&ws); server.addHandler(&events);
  server.on("/", HTTP_GET, [](AsyncWebServerRequest *r) { r->send(200, "text/html", ""); });
  server.begin();
}
void loop() { delay(400); events.send("21.5 °C", "beat", millis()); }`,
    });
    d.run(3.2);
    d.phone.type('192.168.1.100');
    d.wait();
    const f = inFrame(d);
    const got: string[] = [];
    const socket = new f.window.WebSocket(`ws://${f.window.phoneLocation.hostname}/ws`);
    expect(() => socket.send('early')).toThrow();
    socket.onopen = () => socket.send('ş');
    socket.onmessage = (e) => got.push(e.data as string);
    socket.onclose = (e) => got.push(`closed ${e.wasClean}`);
    const events = new f.window.EventSource('/events');
    events.addEventListener('beat', (e) => got.push((e as MessageEvent<string>).data));
    await f.pass(1);
    expect(got).toEqual(expect.arrayContaining(['echo ş', '21.5 °C']));
    events.close();
    socket.close();
    await f.pass(0.3);
    const { length } = got;
    expect(got).toContain('closed true');
    await f.pass(1);
    expect(got).toHaveLength(length);
  });

  it('shows the pictures of a camera as they come, until the page wants something else', async () => {
    const d = camera();
    d.phone.type('192.168.1.100');
    const text = d.wait();
    // The page came packed.
    expect(text).toContain('<title>Camera</title>');
    const f = inFrame(d);
    const shown: string[] = [];
    class Moving extends f.Picture {
      isConnected = true;
      set src(v: string) {
        (this.fields as Record<string, string>).src = v;
        shown.push(v);
        if (!/^(data|blob):/.test(v)) fault(this);
      }
    }
    const fault = (picture: unknown) => f.window.dispatchEvent(Object.defineProperty(new Event('error'), 'target', { value: picture }));
    const picture = new Moving();
    picture.src = 'http://192.168.1.100:81/stream';
    await f.pass(2);
    const jpeg = Buffer.from(shown.at(-1)!.replace(/^data:image\/jpeg;base64,/, ''), 'base64');
    expect([shown.length > 8, new Set(shown).size > 8, jpeg[0], jpeg[1], jpeg.at(-2), jpeg.at(-1)]).toEqual([true, true, 0xff, 0xd8, 0xff, 0xd9]);
    expect(d.board('u').text).not.toContain('over');
    // One picture alone, by the other server. The stream ends.
    picture.src = '/capture';
    await f.pass(1);
    expect(shown.at(-1)).toMatch(/^data:image\/jpeg;base64,\/9j/);
    const { length } = shown;
    expect(d.board('u').text).toContain('over');
    await f.pass(1);
    expect(shown).toHaveLength(length);
    // And with window.stop(), as the page of the makers does it.
    picture.src = 'http://192.168.1.100:81/stream';
    await f.pass(1);
    expect(shown.length).toBeGreaterThan(length + 4);
    f.window.stop();
    await f.pass(1);
    expect(d.board('u').text.match(/over/g)).toHaveLength(2);
  });

  it('opens the address of a stream as a page, without asking a second time', async () => {
    const d = camera();
    d.phone.type('192.168.1.100:81/stream');
    expect(d.wait()).toContain('<img alt="" style="max-width:100%" src="http://192.168.1.100:81/stream">');
    expect([...d.phone.hints]).toEqual([]);
    const f = inFrame(d);
    const seen: string[] = [];
    f.window.addEventListener('message', () => seen.push('leaked'));
    const give = d.phone.tell!;
    d.phone.tell = (what) => (seen.push(`${what.what as string} ${what.type as string}`), give(what));
    d.phone.hear({ kind: 'ask', id: 1, address: 'http://192.168.1.100:81/stream', method: 'GET', headers: [], body: '', picture: true });
    await f.pass(1);
    expect(seen.length).toBeGreaterThan(5);
    expect(new Set(seen)).toEqual(new Set(['picture image/jpeg']));
    expect(d.board('u').text.match(/stream/g)).toHaveLength(1);
    d.phone.home();
    await f.pass(0.5);
    expect(d.board('u').text).toContain('over');
  });

  it('goes where an answer sends it, also for what a page asks for', async () => {
    const d = serve(`server.on("/", []() { server.send(200, "text/html", ""); }); server.on("/on", []() { server.sendHeader("Location", "/state"); server.send(303); }); server.on("/state", []() { server.send(200, "text/plain", "on"); }); server.on("/round", []() { server.sendHeader("Location", "/round"); server.send(302); });`);
    d.phone.type('192.168.1.100');
    d.wait();
    const f = inFrame(d);
    const got: unknown[] = [];
    void f.window.fetch('/on', { method: 'POST', body: 'x' }).then(async (r) => got.push(r.status, r.url, await r.text()));
    await f.pass(1);
    expect(got).toEqual([200, 'http://192.168.1.100/state', 'on']);
    void f.window.fetch('/round').then((r) => got.push(r.status));
    await f.pass(3);
    expect(got).toHaveLength(4);
  });
});
