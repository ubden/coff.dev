import { describe, expect, test } from 'vitest';
import { FIVE, HOME_NAME, megahertz, signalAt } from '../src/index.ts';
import { ESP32, ESP8266, Lab, PICO_W, R4, ROUTER, type Thing } from './net-lab.ts';

const sta = (header: string, name: string, password: string, more = '') => `#include <${header}>
void setup() {
  Serial.begin(115200);
  WiFi.begin("${name}", "${password}");
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) delay(250);
  Serial.println(WiFi.status());
  ${more}
}
void loop() { delay(50); }`;
const box = (props: Thing['props'] = {}, at: [number, number] = [200, 0]): Thing => ({ item: ROUTER, props: { name: 'Ev', ...props }, at });

test('the signal falls with the distance as the recommendation says', () => {
  // 20 log 2437 + 28 log d - 28: 39.7 dB at one metre, 28 dB more at ten.
  expect(signalAt(6, 1)).toBeCloseTo(-39.74, 1);
  expect(signalAt(6, 10)).toBeCloseTo(-67.74, 1);
  expect(signalAt(6, 10, 20)).toBeCloseTo(-87.74, 1);
  expect([1, 6, 13, 14, FIVE].map(megahertz)).toEqual([2412, 2437, 2472, 2484, 5180]);
});

describe('an access point on the desk', () => {
  test('without one everything stays as it was', () => {
    const lab = new Lab({ u: { item: ESP32, source: sta('WiFi.h', HOME_NAME, 'coffcoff', 'Serial.println(WiFi.localIP());') } }).run(4);
    expect(lab.lines()).toEqual(['3', '192.168.1.100']);
  });

  test.each([
    ['ESP32', ESP32, 'WiFi.h'],
    ['ESP8266', ESP8266, 'ESP8266WiFi.h'],
    ['Pico W', PICO_W, 'WiFi.h'],
    ['UNO R4 WiFi', R4, 'WiFiS3.h'],
  ])('%s joins it, and no longer the one that was always there', (_, item, header) => {
    const good = new Lab({ u: { item, source: sta(header, 'Ev', 'kapalikutu', 'Serial.println(WiFi.SSID()); Serial.println(WiFi.RSSI() < -52 && WiFi.RSSI() > -64);') }, m: box({ name: 'Ev', password: 'kapalikutu' }) }).run(5);
    expect(good.lines()).toEqual(['3', 'Ev', '1']);
    expect(good.board().notes.size).toBe(0);
    const bad = new Lab({ u: { item, source: sta(header, HOME_NAME, 'coffcoff') }, m: box({ name: 'Ev' }) }).run(12);
    expect(bad.lines()[0]).toBe('1');
    expect(bad.notes()).toContain('no network called "Coff-WiFi" here. The routers on the desk: "Ev"');
    expect(bad.turkish()).toContain('Masadaki modemler: "Ev"');
  });

  test.each([
    // The numbers that the real libraries give for a wrong password. The ESP32 keeps WL_CONNECT_FAILED for another reason.
    ['ESP32', ESP32, 'WiFi.h', '6'],
    ['ESP8266', ESP8266, 'ESP8266WiFi.h', '6'],
    ['UNO R4 WiFi', R4, 'WiFiS3.h', '4'],
  ])('a wrong password on %s', (_, item, header, status) => {
    const lab = new Lab({ u: { item, source: sta(header, 'Ev', 'yanlisparola') }, m: box({ name: 'Ev', password: 'dogruparola' }) }).run(12);
    expect(lab.lines()[0]).toBe(status);
    expect(lab.notes()).toContain('password for the network "Ev" is wrong. Here it is "dogruparola"');
  });

  test('the ESP32 tells its program the reason', () => {
    const events = `#include <WiFi.h>
void heard(WiFiEvent_t e, WiFiEventInfo_t info) {
  if (e == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) Serial.println(info.wifi_sta_disconnected.reason);
  if (e == ARDUINO_EVENT_WIFI_STA_GOT_IP) Serial.println("ip");
}
void setup() { Serial.begin(115200); WiFi.onEvent(heard); WiFi.begin("Ev", "coffcoff"); }
void loop() { delay(50); }`;
    const first = (lab: Lab) => lab.run(4).lines()[0];
    expect(first(new Lab({ u: { item: ESP32, source: events }, m: box({ password: 'baskaparola' }) }))).toBe('15');
    expect(first(new Lab({ u: { item: ESP32, source: events }, m: box({ name: 'Okul' }) }))).toBe('201');
    const listed = new Lab({ u: { item: ESP32, source: events }, m: box({ only: 'AA:BB:CC:DD:EE:FF' }) });
    expect(first(listed)).toBe('202');
    expect(listed.notes()).toContain(`The address of the board is ${listed.net.boards[0]!.mac}`);
    // With its own address on the list it gets in.
    expect(first(new Lab({ u: { item: ESP32, source: events }, m: box({ only: `AA-BB-CC-DD-EE-FF ${listed.net.boards[0]!.mac.toLowerCase()}` }) }))).toBe('ip');
    // Something that is no address does not open the door for everybody.
    expect(first(new Lab({ u: { item: ESP32, source: events }, m: box({ only: '24:6F:28' }) }))).toBe('202');
  });

  test('a hidden network is in no list but can be joined', () => {
    const scan = `#include <WiFi.h>
void setup() {
  Serial.begin(115200);
  int n = WiFi.scanNetworks();
  for (int i = 0; i < n; i++) Serial.printf("%s %d %d %s\\n", WiFi.SSID(i).c_str(), WiFi.channel(i), WiFi.encryptionType(i) == WIFI_AUTH_OPEN, WiFi.BSSIDstr(i).c_str());
  n = WiFi.scanNetworks(false, true);
  for (int i = 0; i < n; i++) Serial.printf("[%s]", WiFi.SSID(i).c_str());
  Serial.println();
  WiFi.begin("Sakli", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.println(WiFi.SSID());
}
void loop() { delay(50); }`;
    const lab = new Lab({ u: { item: ESP32, source: scan }, a: box({ name: 'Sakli', hidden: 'yes', channel: '11' }), b: box({ name: 'Açık', password: '', channel: '3' }, [0, 300]) }).run(8);
    expect(lab.lines()).toEqual([`Açık 3 1 ${lab.net.routers[1]!.bssid}`, expect.stringMatching(/^(\[\]\[Açık\]|\[Açık\]\[\])$/), 'Sakli']);
  });

  test('5 GHz is out of reach for an ESP32, and a far one as well', () => {
    const five = new Lab({ u: { item: ESP32, source: sta('WiFi.h', 'Ev', 'coffcoff') }, m: box({ band: '5' }) }).run(12);
    expect(five.lines()[0]).toBe('1');
    expect(five.notes()).toContain('only sends at 5 GHz');
    const both = new Lab({ u: { item: ESP32, source: sta('WiFi.h', 'Ev', 'coffcoff') }, m: box({ band: 'both' }) }).run(4);
    expect(both.lines()[0]).toBe('3');
    const far = new Lab({ u: { item: ESP32, source: sta('WiFi.h', 'Ev', 'coffcoff') }, m: box({ metres: 50 }, [800, 0]) }).run(12);
    expect(far.lines()[0]).toBe('1');
    expect(far.notes()).toMatch(/too far away: the signal is -\d+ dBm/);
  });

  test('walls weaken the signal until the board loses it, and it comes back', () => {
    const watch = `#include <WiFi.h>
int was = -1;
void setup() { Serial.begin(115200); WiFi.begin("Ev", "coffcoff"); }
void loop() { int s = WiFi.status() == WL_CONNECTED; if (s != was) { was = s; Serial.println(s); } delay(50); }`;
    const lab = new Lab({ u: { item: ESP32, source: watch }, m: box() }).run(4);
    expect(lab.lines()).toEqual(['0', '1']);
    lab.sense('m', { walls: 30 }).run(8);
    expect(lab.lines()).toEqual(['0', '1']);
    lab.sense('m', { walls: 60 }).run(3);
    expect(lab.lines()).toEqual(['0', '1']);
    // Six seconds without a sign of it.
    lab.run(5);
    expect(lab.lines()).toEqual(['0', '1', '0']);
    expect(lab.notes()).toContain('the signal is too weak');
    lab.sense('m', { walls: 0 }).run(6);
    expect(lab.lines()).toEqual(['0', '1', '0', '1']);
    lab.sense('m', { unplugged: 1 }).run(8);
    expect(lab.lines().at(-1)).toBe('0');
    expect(lab.notes()).toContain('"Ev" was unplugged');
    lab.sense('m', { unplugged: 0 }).run(6);
    expect(lab.lines().at(-1)).toBe('1');
  });
  test('tells the last strength until it notices that the router is off', () => {
    const source = `import network, time
w = network.WLAN(network.STA_IF)
w.active(True)
w.connect('Ev', 'coffcoff')
while True:
    print(w.status('rssi') if w.isconnected() else 'off')
    time.sleep(1)`;
    const lab = new Lab({ u: { item: ESP32, source, language: 'python' }, m: box({ name: 'Ev' }) }).run(10);
    const before = Number(lab.lines().at(-1));
    expect(before).toBeLessThan(-20);
    lab.sense('m', { unplugged: 1 }).run(3);
    expect(Math.abs(Number(lab.lines().at(-1)) - before)).toBeLessThan(8);
    lab.run(6);
    expect(lab.lines().at(-1)).toBe('off');
  });

  test('two with one name are one network: the address stays when the board walks over', () => {
    const where = `#include <WiFi.h>
String was;
void setup() { Serial.begin(115200); WiFi.begin("Ev", "coffcoff"); }
void loop() { String s = WiFi.status() == WL_CONNECTED ? WiFi.BSSIDstr() + " " + WiFi.localIP().toString() : String("-"); if (s != was) { was = s; Serial.println(s); } delay(50); }`;
    const lab = new Lab({ u: { item: ESP32, source: where, at: [0, 0] }, a: box({ metres: 10, channel: '1' }, [100, 0]), b: box({ metres: 10, channel: '11' }, [1500, 0]) }).run(4);
    const [a, b] = lab.net.routers.map((r) => r.bssid);
    expect(a).not.toBe(b);
    expect(lab.lines()).toEqual(['-', `${a} 192.168.1.100`]);
    lab.move('u', [1480, 0]).run(12);
    expect(lab.lines()).toEqual(['-', `${a} 192.168.1.100`, '-', `${b} 192.168.1.100`]);
    expect([...lab.net.routers[1]!.guests.values()]).toEqual(['192.168.1.100']);
    // The reason is that of the one it was in, whatever the other one with this name does.
    expect(lab.notes()).not.toContain('unplugged');
    lab.sense('b', { unplugged: 1 }).run(8);
    expect(lab.notes()).toContain('"Ev" was unplugged');
  });

  test('WiFiMulti takes the strongest one that it knows', () => {
    const multi = `#include <WiFi.h>
#include <WiFiMulti.h>
WiFiMulti wm;
void setup() { Serial.begin(115200); wm.addAP("Salon", "salonsalon"); wm.addAP("Oda", "odaodaoda"); while (wm.run() != WL_CONNECTED) delay(100); Serial.println(WiFi.SSID()); }
void loop() { delay(50); }`;
    const at = (x: number) => new Lab({ u: { item: ESP32, source: multi, at: [x, 0] }, a: box({ name: 'Salon', password: 'salonsalon', metres: 5 }, [0, 200]), b: box({ name: 'Oda', password: 'odaodaoda', metres: 5 }, [1500, 200]) }).run(8).lines();
    expect(at(0)).toEqual(['Salon']);
    expect(at(1500)).toEqual(['Oda']);
  });

  test('two networks do not reach each other', () => {
    const server = `#include <WiFi.h>
#include <WebServer.h>
WebServer server(80);
void setup() { Serial.begin(115200); WiFi.begin("Salon", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); server.on("/", []() { server.send(200, "text/plain", "21.5"); }); server.begin(); Serial.println(WiFi.localIP()); }
void loop() { server.handleClient(); delay(2); }`;
    const client = (name: string) => `#include <WiFi.h>
#include <HTTPClient.h>
void setup() { Serial.begin(115200); WiFi.begin("${name}", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); delay(3000); HTTPClient http; http.begin("http://192.168.1.100/"); Serial.println(http.GET()); Serial.println(http.getString()); Serial.println(WiFi.localIP()); }
void loop() { delay(50); }`;
    const put = (name: string) => new Lab({ s: { item: ESP32, source: server }, u: { item: ESP32, source: client(name) }, a: box({ name: 'Salon' }), b: box({ name: 'Komsu' }, [0, 300]) }).run(14);
    expect(put('Salon').lines()).toEqual(['200', '21.5', '192.168.1.101']);
    expect(put('Komsu').lines()).toEqual(['-1', '', '192.168.2.100']);
  });

  test('the phone goes into the first one', () => {
    const lab = new Lab({ u: { item: ESP32, source: `#include <WiFi.h>
#include <WebServer.h>
WebServer server(80);
void setup() { WiFi.begin("Ev", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); server.on("/", []() { server.send(200, "text/plain", "merhaba"); }); server.begin(); }
void loop() { server.handleClient(); delay(2); }` }, m: box() }).run(4);
    expect(lab.net.usual.name).toBe('Ev');
    lab.net.joins(lab.net.phone, 'Ev', 'coffcoff', lab.now, 0);
    lab.run(0.5);
    expect(lab.ask('http://192.168.1.100/')).toMatchObject({ status: 200, body: 'merhaba' });
  });
});

describe('a welcome page', () => {
  const source = (accept: boolean) => `#include <WiFi.h>
#include <HTTPClient.h>
#include "time.h"
int ask(String address, String body) {
  HTTPClient http;
  http.begin(address);
  const char* keys[] = {"Location"};
  http.collectHeaders(keys, 1);
  int code = body.length() ? http.POST(body) : http.GET();
  if (http.header("Location").length()) Serial.println(http.header("Location"));
  http.end();
  return code;
}
void setup() {
  Serial.begin(115200);
  WiFi.begin("Kafe", "");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.println(ask("http://example.com/", ""));
  ${accept ? 'Serial.println(ask("http://192.168.1.1/accept", "accept=yes"));' : ''}
  configTime(0, 0, "pool.ntp.org");
  struct tm now;
  Serial.println(getLocalTime(&now, 3000));
}
void loop() { delay(50); }`;
  test('everything leads to it until the board says yes', () => {
    const lab = new Lab({ u: { item: ESP32, source: source(false) }, m: box({ name: 'Kafe', password: '', portal: 'yes' }) }).run(10);
    expect(lab.lines()).toEqual(['http://192.168.1.1/', '302', '0']);
    expect(lab.notes()).toContain('has a welcome page');
    const good = new Lab({ u: { item: ESP32, source: source(true) }, m: box({ name: 'Kafe', password: '', portal: 'yes' }) }).run(10);
    expect(good.lines()).toEqual(['http://192.168.1.1/', '302', '200', '1']);
  });
  test('the phone sees it as well, and the button works', () => {
    const lab = new Lab({ m: box({ name: 'Kafe', password: '', portal: 'yes' }) });
    lab.net.joins(lab.net.phone, 'Kafe', '', lab.now, 0);
    lab.run(0.5);
    const page = lab.ask('http://192.168.1.1/');
    expect(page.status).toBe(200);
    expect(page.body).toContain('action="/accept"');
    expect(lab.ask('http://192.168.1.1/accept', { method: 'POST', body: 'accept=yes' }).body).toContain('online now');
    expect(lab.net.wayOut(lab.net.phone)).toBe('yes');
  });
  test('a router without internet says so', () => {
    const lab = new Lab({ u: { item: ESP32, source: source(false) }, m: box({ name: 'Kafe', password: '', internet: 'no' }) }).run(14);
    expect(lab.lines().at(-1)).toBe('0');
    expect(lab.notes()).toContain('has no internet');
  });
});

describe('MicroPython', () => {
  const py = (name: string, password: string, more = '') => `import network, time
w = network.WLAN(network.STA_IF)
w.active(True)
${more === 'twice' ? 'w.config(reconnects=1)' : ''}
w.connect('${name}', '${password}')
for i in range(40):
    if w.isconnected(): break
    time.sleep(0.25)
print(w.isconnected(), w.status())
${more === 'twice' ? '' : more}`;
  const put = (item: string, source: string, props: Thing['props'], more: Record<string, Thing> = {}) => new Lab({ u: { item, source, language: 'python' }, m: box(props), ...more }).run(13);
  test('joins with letters that are not English', () => {
    const lab = put(ESP32, py('Çatı', 'gizliparola', "print(w.config('ssid'), w.status('rssi') < -40)"), { name: 'Çatı', password: 'gizliparola' });
    expect(lab.lines()).toEqual(['True 1010', 'Çatı True']);
  });
  test.each([
    ['ESP32', ESP32, '202', '202', '201'],
    ['Pico W', PICO_W, '-3', '-1', '-2'],
  ])('the numbers of %s', (_, item, password, list, missing) => {
    const first = (name: string, word: string, props: Thing['props']) => put(item, py(name, word, item === ESP32 ? 'twice' : ''), props).lines()[0];
    expect(first('Ev', 'yanlisparola', {})).toBe(`False ${password}`);
    expect(first('Okul', 'coffcoff', {})).toBe(`False ${missing}`);
    expect(first('Ev', 'coffcoff', { only: 'AA:BB:CC:DD:EE:FF' })).toBe(`False ${list}`);
  });
  test('a scan shows the channel, the strength and a hidden one without a name', () => {
    const lab = put(ESP32, `import network
w = network.WLAN(network.STA_IF)
w.active(True)
for ssid, bssid, channel, rssi, kind, hidden in sorted(w.scan()):
    print(ssid.decode(), bssid.hex(), channel, rssi < -40, kind, hidden)`, { name: 'Ev', channel: '9' }, { s: box({ name: 'Sakli', hidden: 'yes', password: '', channel: '2' }, [0, 200]) });
    const [a, b] = lab.net.routers.map((r) => r.bssid.replaceAll(':', '').toLowerCase());
    expect(lab.lines()).toEqual([` ${b} 2 True 0 False`, `Ev ${a} 9 True 3 False`]);
  });
});
