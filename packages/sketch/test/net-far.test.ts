import { describe, expect, test } from 'vitest';
import { FAR, Far, HOME_NAME, plainHost, rangeOf, rangeOfHost, type Carrier, type FarAnswer, type FarLine, type FarQuestion, type FarTrouble, type FarWait } from '../src/index.ts';
import { mqtt, MqttReader } from '../src/net-mqtt-bytes.ts';
import { ESP32, ESP8266, Lab, PICO_W, R4, ROUTER, type Thing } from './net-lab.ts';

/** The internet of a test: it answers after a moment and remembers what came. */
class Played implements Carrier {
  readonly asked: FarQuestion[] = [];
  readonly open: { done: () => void }[] = [];
  /** Answers nothing before the test says so. */
  slow = false;
  stopped = 0;
  readonly pages: Record<string, Partial<FarAnswer> | FarTrouble>;
  brokers: PlayedBroker[] = [];
  constructor(pages: Record<string, Partial<FarAnswer> | FarTrouble> = {}) {
    this.pages = pages;
  }
  ask(q: FarQuestion): FarWait {
    this.asked.push(q);
    const wait: FarWait = { stop: () => void this.stopped++ };
    const address = `${q.secure ? 'https' : 'http'}://${q.host}${q.port === (q.secure ? 443 : 80) ? '' : `:${q.port}`}${q.path}`;
    const done = () => {
      const page = this.pages[address];
      if (typeof page === 'string') wait.trouble = page;
      else wait.answer = { status: 200, reason: 'OK', headers: [['Content-Type', 'text/plain']], body: '', ...(page ?? { status: 404, reason: 'Not Found' }) };
    };
    if (this.slow) this.open.push({ done });
    else done();
    return wait;
  }
  dial(address: string): FarLine {
    const broker = new PlayedBroker(address);
    this.brokers.push(broker);
    return broker;
  }
}
/** A broker that reads the bytes of MQTT as the standard says. */
class PlayedBroker implements FarLine {
  state: FarLine['state'] = 'open';
  readonly inbox: string[] = [];
  readonly heard: { kind: number; topic?: string; words?: string }[] = [];
  code = 0;
  private readonly reader = new MqttReader();
  readonly address: string;
  constructor(address: string) {
    this.address = address;
  }
  send(bytes: string): void {
    for (const s of this.reader.add(bytes)) {
      this.heard.push({ kind: s.kind, ...(s.post ? { topic: s.post.topic, words: s.post.words } : {}) });
      if (s.kind === 1) this.inbox.push(mqtt.welcome(this.code));
      if (s.kind === 8) this.inbox.push(mqtt.granted(s.n), mqtt.publish({ topic: 'coff/led', words: 'on', kept: true }));
      if (s.kind === 12) this.inbox.push('\xd0\0');
    }
  }
  close(): void {
    this.state = 'shut';
  }
}

const begin = `WiFi.begin("${HOME_NAME}", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100);`;
const head: Record<string, string> = { [ESP32]: '#include <WiFi.h>\n#include <HTTPClient.h>\n#include <WiFiClientSecure.h>', [ESP8266]: '#include <ESP8266WiFi.h>\n#include <ESP8266HTTPClient.h>\n#include <WiFiClientSecure.h>', [PICO_W]: '#include <WiFi.h>\n#include <HTTPClient.h>\n#include <WiFiClientSecure.h>' };
const sketch = (body: string, item = ESP32, before = '') => `${head[item]}
${before}
void setup() { Serial.begin(115200); ${begin}
${body}
}
void loop() { delay(50); }`;
const get = (address: string, more = '') => `{ HTTPClient http; http.begin("${address}"); ${more} int code = http.GET(); Serial.println(code); if (code > 0) Serial.println(http.getString()); http.end(); }`;

function online(carrier: Played, source: string, more: Partial<Thing> & { on?: boolean } = {}): Lab & { far: Far } {
  const lab = new Lab({ u: { item: ESP32, source, ...more } });
  const far = new Far(carrier, () => lab.now * 1000);
  far.on = more.on ?? true;
  lab.net.far = far;
  return Object.assign(lab, { far });
}

describe('which addresses lead where', () => {
  test.each([
    ['93.184.215.14', 'public'],
    ['127.0.0.1', 'own'],
    ['127.9.9.9', 'own'],
    ['0.0.0.0', 'own'],
    ['10.0.0.1', 'local'],
    ['172.16.0.1', 'local'],
    ['172.32.0.1', 'public'],
    ['192.168.1.1', 'local'],
    ['169.254.169.254', 'local'],
    ['100.64.1.1', 'local'],
    ['198.18.0.1', 'special'],
    ['224.0.0.251', 'special'],
    ['255.255.255.255', 'special'],
    ['::1', 'own'],
    ['[fe80::1]', 'local'],
    ['fd00::1', 'local'],
    ['::ffff:192.168.1.1', 'special'],
    ['::ffff:c0a8:101', 'special'],
    ['2002:c0a8:101::', 'special'],
    ['64:ff9b::c0a8:101', 'special'],
    ['2606:4700::1111', 'public'],
    ['example.com', undefined],
  ])('%s is %s', (ip, range) => expect(rangeOf(ip)).toBe(range));

  test.each([
    ['example.com', 'public'],
    ['EXAMPLE.com.', 'public'],
    ['localhost', 'own'],
    ['a.localhost', 'own'],
    ['router', 'local'],
    ['printer.local', 'local'],
    ['nas.lan', 'local'],
    ['192.168.1.5.nip.io', 'local'],
    ['app-10-0-0-5.example.com', 'local'],
    ['10.0.0.5.example.com', 'local'],
    // Other spellings of an address, as a browser reads them.
    ['2130706433', 'own'],
    ['0x7f.1', 'own'],
    ['0300.0250.1.1', 'local'],
    ['192.168.257', 'local'],
  ])('%s leads to %s', (host, range) => expect(rangeOfHost(host)).toBe(range));

  test('what is no host', () => {
    expect(['a b', 'a/b', 'user@host', 'a\\b', 'x'.repeat(300), ''].map(plainHost)).toEqual(new Array(6).fill(undefined));
  });
});

describe('requests to the internet', () => {
  test('nothing leaves while it is shut, and the list says what was wanted', () => {
    const played = new Played({ 'http://example.com/a': { body: 'x' } });
    const lab = online(played, sketch(get('http://example.com/a') + get('https://example.org/')), { on: false }).run(6);
    expect(lab.lines()).toEqual(['-1', '-1']);
    expect(played.asked).toEqual([]);
    expect(lab.far.asked.map((a) => [a.host, a.how, a.why, a.by])).toEqual([
      ['example.com', 'refused', 'shut', 'u'],
      ['example.org', 'refused', 'shut', 'u'],
    ]);
    expect(lab.notes()).toContain('press "Internet" in the Network window');
    expect(lab.turkish()).toContain('Ağ penceresindeki "İnternet" düğmesine bas');
  });

  test('a page comes back when it is open', () => {
    const played = new Played({ 'http://example.com/a?b=1': { body: 'merhaba', headers: [['Content-Type', 'text/plain'], ['Content-Encoding', 'gzip'], ['Transfer-Encoding', 'chunked'], ['X-Own', '7']] } });
    const lab = online(played, sketch(`HTTPClient http; http.begin("http://example.com/a?b=1"); http.addHeader("X-Key", "abc"); http.addHeader("Cookie", "no"); const char* keys[] = {"X-Own"}; http.collectHeaders(keys, 1); Serial.println(http.GET()); Serial.println(http.getString()); Serial.println(http.header("X-Own"));`)).run(6);
    expect(lab.lines()).toEqual(['200', 'merhaba', '7']);
    expect(played.asked).toHaveLength(1);
    expect(played.asked[0]).toMatchObject({ secure: false, host: 'example.com', port: 80, method: 'GET', path: '/a?b=1', body: '', byHand: false });
    const names = played.asked[0]!.headers.map(([k]) => k.toLowerCase());
    expect(names).toContain('x-key');
    for (const own of ['host', 'connection', 'cookie', 'accept-encoding']) expect(names).not.toContain(own);
    expect(lab.far.asked).toMatchObject([{ kind: 'HTTP', host: 'example.com', port: 80, how: 'done', status: 200, count: 1 }]);
  });

  test('POST carries its body', () => {
    const played = new Played({ 'https://api.example.com/v1': { status: 201, reason: 'Created', body: '{"id":5}' } });
    const lab = online(played, sketch(`WiFiClientSecure c; c.setInsecure(); HTTPClient http; http.begin(c, "https://api.example.com/v1"); http.addHeader("Content-Type", "application/json"); Serial.println(http.POST("{\\"t\\":21}")); Serial.println(http.getString());`)).run(6);
    expect(lab.lines()).toEqual(['201', '{"id":5}']);
    expect(played.asked[0]).toMatchObject({ secure: true, port: 443, method: 'POST', body: '{"t":21}' });
  });

  const CA = `const char* ca = "-----BEGIN CERTIFICATE-----\\n${'QUJD'.repeat(40)}\\n-----END CERTIFICATE-----\\n";`;
  const secure = (line: string) => sketch(`WiFiClientSecure c; ${line} if (!c.connect("example.com", 443)) { Serial.println("no"); } else { c.print("GET / HTTP/1.1\\r\\nHost: example.com\\r\\nConnection: close\\r\\n\\r\\n"); while (c.connected() && !c.available()) delay(10); Serial.println(c.readStringUntil('\\n')); }`, ESP32, CA);
  test.each([
    ['without a word about certificates', '', 'no', 'does not know whether it can trust'],
    ['setInsecure', 'c.setInsecure();', 'HTTP/1.1 200 OK', 'looks at no certificate'],
    ['setCACert', 'c.setCACert(ca);', 'HTTP/1.1 200 OK', 'only the root certificate of that server works'],
    ['setCACert with something else', 'c.setCACert("abc");', 'no', 'is no certificate'],
  ])('a locked client %s', (_, line, first, words) => {
    const lab = online(new Played({ 'https://example.com/': { body: 'x' } }), secure(line)).run(6);
    expect(lab.lines()[0]!.trim()).toBe(first);
    expect(lab.notes()).toContain(words);
  });
  test('the ESP8266 and the Pico W do not trust anybody without being told', () => {
    for (const item of [ESP8266, PICO_W]) {
      const body = (line: string) => sketch(`WiFiClientSecure c; ${line} HTTPClient http; http.begin(c, "https://example.com/"); Serial.println(http.GET());`, item);
      expect(online(new Played({ 'https://example.com/': {} }), body(''), { item }).run(7).lines()).toEqual(['-1']);
      expect(online(new Played({ 'https://example.com/': {} }), body('c.setInsecure();'), { item }).run(7).lines()).toEqual(['200']);
    }
    const pico = (line: string) => online(new Played({ 'https://example.com/': {} }), sketch(`HTTPClient http; ${line} http.begin("https://example.com/"); Serial.println(http.GET());`, PICO_W), { item: PICO_W }).run(7).lines();
    expect(pico('')).toEqual(['-1']);
    expect(pico('http.setInsecure();')).toEqual(['200']);
  });
  test('WiFiSSLClient of the UNO R4 brings its roots along', () => {
    const lab = online(new Played({ 'https://example.com/': { body: 'x' } }), `#include <WiFiS3.h>
#include <WiFiSSLClient.h>
WiFiSSLClient c;
void setup() { Serial.begin(115200); ${begin} if (c.connect("example.com", 443)) { c.println("GET / HTTP/1.1"); c.println("Host: example.com"); c.println("Connection: close"); c.println(); } }
void loop() { while (c.available()) Serial.write(c.read()); }`, { item: R4 }).run(6);
    expect(lab.lines()[0]).toBe('HTTP/1.1 200 OK');
  });
  test('a plain client at the port for https gets what a server says then', () => {
    const played = new Played();
    const lab = online(played, sketch(`WiFiClient c; c.connect("example.com", 443); c.print("GET / HTTP/1.1\\r\\nHost: example.com\\r\\n\\r\\n"); while (c.connected() && !c.available()) delay(10); Serial.println(c.readStringUntil('\\r'));`)).run(6);
    expect(lab.lines()).toEqual(['HTTP/1.1 400 Bad Request']);
    expect(played.asked).toEqual([]);
    expect(lab.notes()).toContain('Use WiFiClientSecure');
  });

  test('addresses at home are refused, and one that is allowed by hand is not', () => {
    const played = new Played({ 'http://192.168.1.60/json': { body: 'lamp' } });
    const many = ['http://192.168.1.60/json', 'http://10.0.0.8/', 'http://127.0.0.1:8080/', 'http://localhost/', 'http://192.168.1.60.nip.io/', 'http://2130706433/'].map((a) => get(a)).join('\n');
    const lab = online(played, sketch(many)).run(60);
    expect(lab.lines()).toEqual(new Array(6).fill('-1'));
    expect(played.asked).toEqual([]);
    expect(lab.notes()).toContain('allow this address in the list of the Network window');
    const open = online(played, sketch(get('http://192.168.1.60/json') + get('http://192.168.1.60:81/json')));
    open.far.byHand.add('192.168.1.60:80');
    expect(open.run(30).lines()).toEqual(['200', 'lamp', '-1']);
    expect(played.asked).toMatchObject([{ host: '192.168.1.60', port: 80, byHand: true }]);
  });

  test('a page that sends on is looked at again', () => {
    const played = new Played({ 'http://example.com/': { status: 302, reason: 'Found', headers: [['Location', 'http://192.168.1.60/off']] }, 'http://example.com/b': { status: 301, reason: 'Moved', headers: [['Location', 'https://example.org/c']] }, 'https://example.org/c': { body: 'there' } });
    const follow = 'http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);';
    const lab = online(played, sketch(get('http://example.com/', follow) + get('http://example.com/b', follow))).run(30);
    expect(lab.lines()).toEqual(['-1', '200', 'there']);
    expect(played.asked.map((q) => q.host)).toEqual(['example.com', 'example.com', 'example.org']);
  });

  test('too many at once and too many in a minute', () => {
    const played = new Played({ 'http://example.com/': {} });
    const lab = online(played, sketch(`for (int i = 0; i < ${FAR.minute + 3}; i++) { HTTPClient http; http.begin("http://example.com/"); int c = http.GET(); if (c != 200) Serial.println(c); http.end(); }`)).run(20);
    expect(played.asked).toHaveLength(FAR.minute);
    expect(lab.lines()).toEqual(['-1', '-1', '-1']);
    expect(lab.notes()).toContain(`At most ${FAR.minute} requests go out in a minute`);
  });

  test('large answers, other speech and odd doors do not pass', () => {
    const played = new Played({ 'http://example.com/': { body: 'x'.repeat(FAR.answer + 1) } });
    const lab = online(played, sketch(`${get('http://example.com/')}
WiFiClient c; c.connect("example.com", 25); Serial.println(c.connected()); c.connect("example.com", 8000); c.print("HELO mail\\r\\n"); delay(500); Serial.println(c.connected());`)).run(12);
    expect(lab.lines()).toEqual(['-1', '0', '0']);
    expect(lab.notes()).toContain('memory of a real board is smaller still');
    expect(lab.notes()).toContain('No request goes to port 25');
    expect(lab.notes()).toContain('is no web request');
    expect(played.asked).toHaveLength(1);
  });

  test('the time limit of the program counts, and nobody waits for an answer that is no longer wanted', () => {
    const played = new Played({ 'http://example.com/': { body: 'late' } });
    played.slow = true;
    const lab = online(played, sketch(`HTTPClient http; http.setTimeout(2000); http.begin("http://example.com/"); Serial.println(http.GET()); Serial.println(http.errorToString(-11));`)).run(8);
    expect(lab.lines()).toEqual(['-11', 'read Timeout']);
    expect(played.stopped).toBe(1);
  });

  test('a browser that may not read the answer says why', () => {
    const lab = online(new Played({ 'https://example.com/': 'page' }), sketch(get('https://example.com/'))).run(6);
    expect(lab.lines()).toEqual(['-1']);
    expect(lab.turkish()).toContain('CORS');
  });

  test('a board in a network without internet gets nowhere, and the phone never does', () => {
    const played = new Played({ 'http://example.com/': { body: 'x' } });
    const lab = new Lab({ u: { item: ESP32, source: `#include <WiFi.h>\n#include <HTTPClient.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("Ev", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); ${get('http://example.com/')} }\nvoid loop() { delay(50); }` }, m: { item: ROUTER, props: { name: 'Ev', internet: 'no' }, at: [150, 0] } });
    lab.net.far = new Far(played);
    lab.net.far.on = true;
    lab.run(6);
    expect(lab.lines()).toEqual(['-1']);
    expect(lab.notes()).toContain('has no internet');
    lab.net.joins(lab.net.phone, 'Ev', 'coffcoff', lab.now, 0);
    lab.run(0.5);
    expect(lab.ask('http://example.com/').trouble).toBeDefined();
    expect(played.asked).toEqual([]);
  });

  test('MicroPython and Python on a Raspberry Pi', () => {
    const pages = { 'https://api.example.com/t': { body: '{"t": 21.5}', headers: [['Content-Type', 'application/json']] as [string, string][] } };
    const played = new Played(pages);
    const micro = online(played, `import network, time, requests
w = network.WLAN(network.STA_IF); w.active(True); w.connect('${HOME_NAME}', 'coffcoff')
while not w.isconnected(): time.sleep(0.1)
r = requests.get('https://api.example.com/t')
print(r.status_code, r.json()['t'])
r.close()
try:
    requests.get('http://10.1.2.3/')
except OSError as e:
    print('OSError')`, { language: 'python' }).run(20);
    expect(micro.lines()).toEqual(['200 21.5', 'OSError']);
    const pi = online(new Played(pages), `import requests, urllib.request
r = requests.get('https://api.example.com/t', timeout=5)
print(r.status_code, r.json()['t'])
print(urllib.request.urlopen('https://api.example.com/t').read())
try:
    requests.get('http://10.1.2.3/', timeout=2)
except requests.exceptions.ConnectionError:
    print('ConnectionError')`, { item: 'raspberry-pi/4-model-b', language: 'python' }).run(20);
    expect(pi.lines()).toEqual(['200 21.5', `b'{"t": 21.5}'`, 'ConnectionError']);
  });

  test('the clock is that of this computer, and it is in the list', () => {
    const lab = online(new Played(), sketch('configTime(0, 0, "time.example.com"); struct tm t; Serial.println(getLocalTime(&t, 5000)); Serial.println(t.tm_year + 1900 > 2020);'));
    lab.run(8);
    expect(lab.lines()).toEqual(['1', '1']);
    expect(lab.far.asked).toMatchObject([{ kind: 'NTP', host: 'time.example.com', port: 123, how: 'done' }]);
  });
});

describe('messages over a public broker', () => {
  const source = (server: string) => `#include <WiFi.h>
#include <PubSubClient.h>
WiFiClient net;
PubSubClient c(net);
void heard(char* topic, byte* p, unsigned int n) { Serial.print(topic); Serial.print(' '); for (unsigned int i = 0; i < n; i++) Serial.print((char)p[i]); Serial.println(); }
void setup() { Serial.begin(115200); ${begin} c.setServer("${server}", 1883); c.setCallback(heard); Serial.println(c.connect("coff-7")); Serial.println(c.state()); c.publish("coff/t", "21.5"); c.subscribe("coff/led"); }
void loop() { c.loop(); delay(10); }`;
  test('the bytes go to the WebSocket of that broker', () => {
    const played = new Played();
    const lab = online(played, source('broker.hivemq.com')).run(6);
    expect(lab.lines()).toEqual(['1', '0', 'coff/led on']);
    expect(played.brokers.map((b) => b.address)).toEqual(['wss://broker.hivemq.com:8884/mqtt']);
    expect(played.brokers[0]!.heard).toEqual([{ kind: 1 }, { kind: 3, topic: 'coff/t', words: '21.5' }, { kind: 8 }]);
    expect(lab.notes()).toContain('Everybody can read every message there');
    // The person shuts the way: the line is given up.
    lab.far.on = false;
    lab.run(1);
    expect(played.brokers[0]!.state).toBe('shut');
  });
  test('others stay with the one that the lab plays', () => {
    const played = new Played();
    const lab = online(played, source('mqtt.example.com')).run(6);
    expect(lab.lines().slice(0, 2)).toEqual(['1', '0']);
    expect(played.brokers).toEqual([]);
  });
});
