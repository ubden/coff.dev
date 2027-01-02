import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { build } from '../../project/test/desk.ts';
import { Far, HOME_NAME, PACKETS, Trial, Watch } from '../src/index.ts';
import { MqttReader } from '../src/net-mqtt-bytes.ts';
import { follow, readDns, readFile, type Frame } from './frames.ts';
import { ESP32, Lab, ROUTER, type Thing } from './net-lab.ts';

const NOON = Date.UTC(2027, 0, 1, 12) / 1000;
/** A lab in which everything is written down from the first moment on. */
function seen(things: Record<string, Thing>, seconds: number, before?: (lab: Lab) => void) {
  const lab = new Lab(things);
  lab.net.clock = () => NOON + lab.now;
  const watch = (lab.net.watch = new Watch(() => NOON + lab.now));
  before?.(lab);
  lab.run(seconds);
  const done = () => ({ list: watch.list, frames: readFile(watch.file()) });
  return { lab, watch, done, ...done() };
}
const begin = (name = HOME_NAME) => `WiFi.begin("${name}", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100);`;
const SERVER = `#include <WiFi.h>
#include <WebServer.h>
#include <ESPmDNS.h>
WebServer server(80);
void setup() { ${begin()} MDNS.begin("oda"); server.on("/", []() { server.send(200, "text/plain", "21.5"); }); server.on("/uzun", []() { String s; for (int i = 0; i < 500; i++) s += "0123456789"; server.send(200, "text/plain", s); }); server.begin(); }
void loop() { server.handleClient(); delay(2); }`;
const kinds = (list: { kind: string }[]) => [...new Set(list.map((s) => s.kind))];
const hello = (f: Frame) => f.udp && f.udp.data.length;

test('joining a network: the radio, and who gets which address', () => {
  const { lab, list, frames } = seen({ u: { item: ESP32, source: `#include <WiFi.h>\nvoid setup() { ${begin()} }\nvoid loop() { delay(50); }` } }, 4);
  const board = lab.net.boards[0]!.mac;
  expect(list.map((s) => s.kind)).toEqual(['WiFi', 'WiFi', 'WiFi', 'WiFi', 'DHCP', 'DHCP', 'DHCP', 'DHCP']);
  // Two times who are you, the wish to be taken in, and the yes.
  expect(frames.slice(0, 4).map((f) => [f.rule, f.from === board])).toEqual([[11, true], [11, false], [0, true], [1, false]]);
  // The name of the network stands in the wish as it is.
  expect(frames[2]!.body!.subarray(4, 6 + HOME_NAME.length).toString('latin1')).toBe(`\0${String.fromCharCode(HOME_NAME.length)}${HOME_NAME}`);
  const dhcp = frames.slice(4).map((f) => ({ op: f.udp!.data[0], kind: f.udp!.data[242], yours: [...f.udp!.data.subarray(16, 20)].join('.'), from: f.udp!.from, ip: f.ip!.from }));
  expect(dhcp).toEqual([
    { op: 1, kind: 1, yours: '0.0.0.0', from: 68, ip: '0.0.0.0' },
    { op: 2, kind: 2, yours: '192.168.1.100', from: 67, ip: '192.168.1.1' },
    { op: 1, kind: 3, yours: '0.0.0.0', from: 68, ip: '0.0.0.0' },
    { op: 2, kind: 5, yours: '192.168.1.100', from: 67, ip: '192.168.1.1' },
  ]);
  expect(frames.every((f, i) => !i || f.at >= frames[i - 1]!.at)).toBe(true);
  expect(frames[0]!.at).toBeGreaterThan(NOON);
  expect(list.at(-1)!.say()).toEqual(['192.168.1.100 artık senin. Dışarı çıkış ve ad sorma adresi: 192.168.1.1', '192.168.1.100 is yours. The way out and the one to ask for names is 192.168.1.1']);
});

test('a request for a page, from the question for the name to the last goodbye', () => {
  const client = `#include <WiFi.h>
#include <HTTPClient.h>
void setup() { ${begin()} delay(2000); HTTPClient http; http.begin("http://oda.local/"); http.GET(); http.getString(); http.end(); }
void loop() { delay(50); }`;
  const { lab, list, frames } = seen({ s: { item: ESP32, source: SERVER }, u: { item: ESP32, source: client } }, 9);
  expect(lab.net.boards).toHaveLength(2);
  const start = list.findIndex((s) => s.kind === 'mDNS');
  const talk = list.slice(start);
  expect(kinds(talk)).toEqual(['mDNS', 'ARP', 'TCP', 'HTTP']);
  const [ask, answer] = frames.slice(start, start + 2).map((f) => readDns(f.udp!.data));
  expect(ask).toEqual({ n: 0, flags: 0, name: 'oda.local' });
  expect(answer).toEqual({ n: 0, flags: 0x8400, name: 'oda.local', ip: '192.168.1.100' });
  const arps = frames.filter((f) => f.arp);
  expect(arps.map((f) => f.arp)).toEqual([{ answer: false, who: '192.168.1.100', has: '192.168.1.101' }, { answer: true, who: '192.168.1.101', has: '192.168.1.100' }]);
  expect(arps[0]!.to).toBe('FF:FF:FF:FF:FF:FF');
  const { up, down, flags } = follow(frames, 80);
  expect(up).toMatch(/^GET \/ HTTP\/1\.1\r\nHost: oda\.local\r\n[\s\S]*\r\n\r\n$/);
  expect(down).toMatch(/^HTTP\/1\.1 200 OK\r\n[\s\S]*\r\n\r\n21\.5$/);
  expect(flags.slice(0, 4)).toEqual(['>S', '<SA', '>A', '>PA']);
  expect(flags.filter((f) => f.includes('F')).sort()).toEqual(['<FA', '>FA']);
  const http = talk.filter((s) => s.kind === 'HTTP').map((s) => s.say()[0]);
  expect(http).toEqual(['/ sayfasını istiyor (GET).', 'Cevap: 200 OK', '"21.5" (4 bayt)']);
  // The size in the list is the size in the file.
  expect(list.map((s) => s.size)).toEqual(list.map((s) => s.pack().length));
});

test('a long page travels in several packets', () => {
  const { lab, watch } = seen({ s: { item: ESP32, source: SERVER } }, 4);
  lab.net.joins(lab.net.phone, HOME_NAME, 'coffcoff', lab.now, 0);
  lab.run(0.5);
  watch.clear();
  expect(lab.ask('http://192.168.1.100/uzun').body).toHaveLength(5000);
  const frames = readFile(watch.file());
  const { down } = follow(frames, 80);
  expect(down.endsWith('0123456789')).toBe(true);
  expect(down.length).toBeGreaterThan(5000);
  expect(frames.filter((f) => f.tcp?.from === 80 && f.tcp.data.length).length).toBeGreaterThanOrEqual(4);
  expect(Math.max(...watch.list.map((s) => s.size))).toBeLessThanOrEqual(1536);
  expect(watch.list.some((s) => s.say()[1].startsWith('the rest'))).toBe(true);
});

test('MQTT, the time, and a broken wish', () => {
  const source = `#include <WiFi.h>
#include <PubSubClient.h>
#include "time.h"
WiFiClient net;
PubSubClient c(net);
void setup() { ${begin()} configTime(0, 0, "pool.ntp.org"); struct tm t; getLocalTime(&t); c.setServer("broker.hivemq.com", 1883); c.connect("coff-7"); c.publish("coff/t", "21.5"); c.subscribe("coff/led"); }
void loop() { c.loop(); delay(10); }`;
  const { list, frames } = seen({ u: { item: ESP32, source } }, 8);
  expect(kinds(list)).toEqual(['WiFi', 'DHCP', 'ARP', 'DNS', 'NTP', 'TCP', 'MQTT']);
  const names = frames.filter((f) => f.udp?.to === 53 || f.udp?.from === 53).map((f) => readDns(f.udp!.data));
  expect(names.map((d) => [d.name, d.flags])).toEqual([['pool.ntp.org', 0x100], ['pool.ntp.org', 0x8180], ['broker.hivemq.com', 0x100], ['broker.hivemq.com', 0x8180]]);
  const times = frames.filter((f) => f.udp?.to === 123);
  expect(times.map((f) => f.udp!.data.length)).toEqual([48, 48]);
  // Seconds from 1900 on.
  expect(times[1]!.udp!.data.readUInt32BE(40) - 2208988800).toBeCloseTo(NOON + 3, -1);
  const { up, down } = follow(frames, 1883);
  const said = new MqttReader().add(up);
  expect(said.map((s) => s.kind)).toEqual([1, 3, 8]);
  expect(said[1]!.post).toEqual({ topic: 'coff/t', words: '21.5', kept: false });
  expect(new MqttReader().add(down).map((s) => s.kind)).toEqual([2, 9]);
  expect(list.filter((s) => s.kind === 'MQTT').map((s) => s.say()[1])).toEqual(['Joins the broker as "coff-7".', 'The broker said yes.', 'coff/t: 21.5', 'Wants to hear the topic coff/led.', 'Fine, I will pass the messages on.']);
});

test('UDP to one and to everybody, and a message that is too long for one packet', () => {
  const source = `#include <WiFi.h>
#include <WiFiUdp.h>
WiFiUDP udp;
void setup() { ${begin()} udp.begin(5000); delay(500); udp.beginPacket("255.255.255.255", 5000); udp.print("selam"); udp.endPacket(); }
void loop() { delay(50); }`;
  const { lab, done } = seen({ u: { item: ESP32, source } }, 4);
  // The libraries for boards stop at 1460 bytes, others do not.
  lab.net.send(lab.net.boards[0]!, 5000, '192.168.1.1', 7, 'ab'.repeat(1000), lab.now);
  const { list, frames } = done();
  const mine = frames.filter((f) => f.udp && f.ip!.from === '192.168.1.100');
  expect(mine.map((f) => [f.ip!.to, f.to, hello(f)])).toEqual([['255.255.255.255', 'FF:FF:FF:FF:FF:FF', 5], ['192.168.1.1', expect.stringMatching(/^5A:/), 2000]]);
  expect(list.filter((s) => s.kind === 'UDP').map((s) => s.say()[0])).toEqual(['"selam" (5 bayt)', expect.stringContaining('abab'), 'uzun mesajın devamı']);
});

test('a question for the time that a program writes byte by byte', () => {
  const source = `#include <WiFi.h>
#include <WiFiUdp.h>
WiFiUDP udp;
byte box[48];
void setup() {
  Serial.begin(115200); ${begin()} udp.begin(2390);
  IPAddress ip; Serial.println(WiFi.hostByName("pool.ntp.org", ip));
  memset(box, 0, 48); box[0] = 0b11100011; box[44] = 7;
  udp.beginPacket(ip, 123); udp.write(box, 48); udp.endPacket();
  while (!udp.parsePacket()) delay(10);
  udp.read(box, 48);
  unsigned long s = (unsigned long)box[40] << 24 | (unsigned long)box[41] << 16 | box[42] << 8 | box[43];
  Serial.println(s - 2208988800UL); Serial.println(box[28]); Serial.println(box[0] & 7);
}
void loop() { delay(50); }`;
  const { lab, list } = seen({ u: { item: ESP32, source } }, 4);
  expect(lab.lines()).toEqual(['1', expect.stringMatching(/^\d+$/), '7', '4']);
  expect(Math.abs(Number(lab.lines()[1]) - NOON)).toBeLessThan(5);
  expect(list.filter((s) => s.kind === 'NTP').map((s) => s.say()[1])).toEqual(['What time is it?', expect.stringMatching(/^It is 12:00:0\d on 2027-01-01/)]);
});

test('ESP-NOW from board to board, without a network', () => {
  const sender = (to: string) => `#include <esp_now.h>
#include <WiFi.h>
uint8_t to[] = {${to}};
void setup() { WiFi.mode(WIFI_STA); esp_now_init(); esp_now_peer_info_t p = {}; memcpy(p.peer_addr, to, 6); esp_now_add_peer(&p); delay(200); esp_now_send(to, (const uint8_t*)"merhaba", 7); }
void loop() { delay(50); }`;
  const everybody = '0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF';
  const { lab, list, frames } = seen({ u: { item: ESP32, source: sender(everybody) } }, 1);
  expect(kinds(list)).toEqual(['ESP-NOW']);
  expect(frames).toHaveLength(1);
  expect(frames[0]).toMatchObject({ rule: 13, from: lab.net.boards[0]!.mac, to: 'FF:FF:FF:FF:FF:FF', bssid: 'FF:FF:FF:FF:FF:FF' });
  const body = frames[0]!.body!;
  // Category 127 of Espressif, four bytes of chance, and an element with the message behind its length.
  expect(body.subarray(0, 4).toString('hex')).toBe('7f18fe34');
  expect([body[8], body[9]]).toEqual([221, 5 + 7]);
  expect(body.subarray(10, 15).toString('hex')).toBe('18fe340401');
  expect(body.subarray(15).toString()).toBe('merhaba');
});

test('a WebSocket', () => {
  const source = `#include <WiFi.h>
#include <WebSocketsServer.h>
WebSocketsServer ws(81);
void heard(uint8_t n, WStype_t type, uint8_t* p, size_t size) { if (type == WStype_TEXT) ws.sendTXT(n, "tamam"); }
void setup() { ${begin()} ws.begin(); ws.onEvent(heard); }
void loop() { ws.loop(); delay(2); }`;
  const { lab, watch } = seen({ u: { item: ESP32, source } }, 4);
  lab.net.joins(lab.net.phone, HOME_NAME, 'coffcoff', lab.now, 0);
  lab.run(0.5);
  watch.clear();
  const line = lab.net.dial(lab.net.phone, 'ws://192.168.1.100:81/', lab.now);
  if (!line || typeof line === 'string') throw new Error('no line');
  lab.run(0.2);
  line.say('yak', false, lab.now);
  lab.run(0.3);
  const { up, down } = follow(readFile(watch.file()), 81);
  // The answer to the key is made the way RFC 6455 asks for.
  const key = /Sec-WebSocket-Key: (\S+)/.exec(up)![1]!;
  expect(atob(key)).toHaveLength(16);
  const accept = /Sec-WebSocket-Accept: (\S+)/.exec(down)![1]!;
  expect(accept).toBe(createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64'));
  const frame = Buffer.from(up.slice(up.indexOf('\r\n\r\n') + 4), 'latin1');
  expect([frame[0], frame[1]]).toEqual([0x81, 0x80 | 3]);
  expect(Buffer.from([...frame.subarray(6)].map((b, i) => b ^ frame[2 + (i % 4)]!)).toString()).toBe('yak');
  expect(down.slice(down.indexOf('\r\n\r\n') + 4)).toBe('\x81\x05tamam');
  expect(kinds(watch.list)).toContain('WebSocket');
});

describe('access points', () => {
  const box = (props: Thing['props']): Thing => ({ item: ROUTER, props: { name: 'Ev', ...props }, at: [150, 0] });
  const source = `#include <WiFi.h>\nvoid setup() { WiFi.scanNetworks(); WiFi.begin("Ev", "coffcoff"); }\nvoid loop() { delay(50); }`;
  test('the scan and a wrong password', () => {
    const { lab, list, frames } = seen({ u: { item: ESP32, source }, m: box({ password: 'baskaparola' }) }, 5);
    expect(frames[0]).toMatchObject({ rule: 4, to: 'FF:FF:FF:FF:FF:FF' });
    expect(frames[1]).toMatchObject({ rule: 5, from: lab.net.routers[0]!.bssid });
    expect(list[1]!.say()[1]).toBe('I am the network "Ev" on channel 6.');
    const no = frames.find((f) => f.rule === 12)!;
    expect(no.body!.readUInt16LE(0)).toBe(15);
    expect(list.some((s) => s.kind === 'DHCP')).toBe(false);
  });
  test('an address that is not on the list', () => {
    const { frames } = seen({ u: { item: ESP32, source }, m: box({ only: 'AA:BB:CC:DD:EE:FF' }) }, 5);
    expect(frames.filter((f) => f.rule === 11).slice(0, 2).map((f) => f.body!.readUInt16LE(4))).toEqual([0, 1]);
    expect(frames.some((f) => f.rule === 1)).toBe(false);
  });
});

test('what goes to the internet behind a lock: the name of the server can be read, the rest cannot', () => {
  const source = `#include <WiFi.h>
#include <HTTPClient.h>
void setup() { ${begin()} HTTPClient http; http.begin("https://example.com/gizli?anahtar=1234"); http.GET(); http.getString(); http.end(); }
void loop() { delay(50); }`;
  const { frames, list } = seen({ u: { item: ESP32, source } }, 6, (lab) => {
    lab.net.far = new Far({ ask: () => ({ answer: { status: 200, reason: 'OK', headers: [], body: 'sir' }, stop: () => undefined }), dial: () => ({ state: 'shut', inbox: [], send: () => undefined, close: () => undefined }) });
    lab.net.far.on = true;
  });
  const { up, down } = follow(frames, 443);
  expect(up).toContain('example.com');
  expect(up + down).not.toContain('gizli');
  expect(up.charCodeAt(0)).toBe(22);
  expect(list.filter((s) => s.kind === 'HTTPS').map((s) => s.say()[1])[0]).toBe('I want to talk with "example.com" behind a lock (TLS).');
  expect(frames.find((f) => f.tcp?.to === 443)!.ip!.to).toBe('198.18.0.1');
});

test('only so many are kept, and the filter knows every kind', () => {
  const watch = new Watch(() => 0);
  for (let i = 0; i < 3500; i++) watch.espNow({ mac: '02:00:00:00:00:01', uid: 'a', name: 'a' }, undefined, 'x', i);
  expect(watch.list).toHaveLength(3000);
  expect(watch.list[0]!.n).toBe(501);
  expect(PACKETS).toContain('ESP-NOW');
  watch.clear();
  expect(watch.file()).toHaveLength(24);
});

test('a lesson can ask which packets went over the air', () => {
  const { project, items } = build({ u: ESP32, m: [ROUTER, { name: 'Ev' }] }, []);
  const code = `#include <WiFi.h>\nvoid setup() { WiFi.begin("Ev", "coffcoff"); }\nvoid loop() { delay(50); }`;
  const check = [{ run: 4, packets: ['DHCP', 'WiFi Ağa katılma isteği'] }, { run: 1, packets: 'DHCP' }, { run: 0.1, visit: { address: 'http://192.168.1.100/' }, packets: 'TCP Nobody listens at port 80' }];
  const trial = new Trial({ project, code: { tr: code, en: code }, check }, items);
  check.forEach((c, i) => trial.check(c, `check ${i + 1}`));
  expect(trial.problems).toEqual(['check 2: no packet "DHCP" went over the air. There were: none', expect.stringContaining('the phone got no page')]);
});
