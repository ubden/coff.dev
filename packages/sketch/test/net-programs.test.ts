import { describe, expect, test } from 'vitest';
import { Far, HOME_NAME, Watch, type Carrier, type FarAnswer, type FarQuestion, type FarWait } from '../src/index.ts';
import { ESP32, ESP8266, Lab, PICO_W, R4, ROUTER, type Thing } from './net-lab.ts';

/** Programs as people write them at home and in class. Each of them uses something of the real libraries that is easy to forget. */
const box = (props: Thing['props'] = {}, at: [number, number] = [200, 0]): Thing => ({ item: ROUTER, props: { name: 'Ev', ...props }, at });
const join = (name = 'Ev') => `WiFi.begin("${name}", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100);`;

describe('events of the ESP32', () => {
  test('the end of a search in the background', () => {
    const source = `#include <WiFi.h>
void onScan(WiFiEvent_t event, WiFiEventInfo_t info) { Serial.printf("%d %d\\n", WiFi.scanComplete(), info.wifi_scan_done.number); }
void setup() { Serial.begin(115200); WiFi.onEvent(onScan, ARDUINO_EVENT_WIFI_SCAN_DONE); WiFi.mode(WIFI_STA); WiFi.scanNetworks(true); }
void loop() { delay(100); }`;
    expect(new Lab({ u: { item: ESP32, source }, a: box(), b: box({ name: 'Okul' }) }).run(6).lines()).toEqual(['2 2']);
  });

  test('their names, the reason in words, and a number to take one away again', () => {
    const source = `#include <WiFi.h>
void any(WiFiEvent_t event, WiFiEventInfo_t info) { Serial.println(WiFi.eventName(event)); }
void setup() {
  Serial.begin(115200);
  WiFiEventId_t id = WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) { Serial.println("never"); });
  WiFi.removeEvent(id);
  WiFi.onEvent(any);
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) { Serial.println(WiFi.disconnectReasonName((wifi_err_reason_t)info.wifi_sta_disconnected.reason)); }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.begin("Yok", "coffcoff");
}
void loop() { delay(100); }`;
    expect(new Lab({ u: { item: ESP32, source }, a: box() }).run(4).lines().slice(0, 3)).toEqual(['STA_START', 'STA_DISCONNECTED', 'NO_AP_FOUND']);
  });

  test('who comes into the network of the board, and with which address', () => {
    const source = `#include <WiFi.h>
void any(WiFiEvent_t event, WiFiEventInfo_t info) {
  Serial.print(event);
  if (event == ARDUINO_EVENT_WIFI_AP_STACONNECTED) Serial.print(info.wifi_ap_staconnected.mac[0] != 0 ? " mac" : " none");
  if (event == ARDUINO_EVENT_WIFI_AP_STAIPASSIGNED) { Serial.print(" "); Serial.print(IPAddress(info.wifi_ap_staipassigned.ip.addr)); }
  Serial.println();
}
void setup() { Serial.begin(115200); WiFi.onEvent(any); WiFi.softAP("Lamba", "12345678"); }
void loop() { delay(100); }`;
    const lab = new Lab({ u: { item: ESP32, source } }).run(1);
    lab.net.joins(lab.net.phone, 'Lamba', '12345678', lab.now, 0.2);
    lab.run(1);
    lab.net.parts(lab.net.phone, lab.now);
    expect(lab.run(1).lines()).toEqual(['130', '132 mac', '134 192.168.4.2', '133']);
  });

  test('a search has a word for every kind of lock', () => {
    const source = `#include <WiFi.h>
void setup() {
  Serial.begin(115200);
  int n = WiFi.scanNetworks();
  for (int i = 0; i < n; i++) switch (WiFi.encryptionType(i)) {
    case WIFI_AUTH_OPEN: Serial.println("open"); break;
    case WIFI_AUTH_WPA2_PSK: Serial.println("WPA2"); break;
    case WIFI_AUTH_WPA2_WPA3_PSK: Serial.println("WPA2+WPA3"); break;
    case WIFI_AUTH_WAPI_PSK: Serial.println("WAPI"); break;
    default: Serial.println("unknown");
  }
}
void loop() {}`;
    expect(new Lab({ u: { item: ESP32, source }, a: box(), b: box({ name: 'Kafe', password: '' }, [0, 900]) }).run(4).lines()).toEqual(['WPA2', 'open']);
  });
});

test('MicroPython on the ESP32: a missing network has a number, a wrong password goes on trying', () => {
  const source = `import network, time
w = network.WLAN(network.STA_IF); w.active(True)
for name, key in (('Yok', 'coffcoff'), ('Ev', 'yanlisparola')):
    w.connect(name, key); time.sleep(6); print(w.status(), w.isconnected()); w.disconnect()`;
  expect(new Lab({ u: { item: ESP32, source, language: 'python' }, a: box() }).run(14).lines()).toEqual(['201 False', '1001 False']);
});

describe('the address and the band', () => {
  test('INADDR_NONE asks the router for an address, as programs write it before setHostname', () => {
    const source = `#include <WiFi.h>
void setup() { Serial.begin(115200); WiFi.config(INADDR_NONE, INADDR_NONE, INADDR_NONE, INADDR_NONE); WiFi.setHostname("mutfak"); ${join()} Serial.println(WiFi.localIP()); }
void loop() {}`;
    const lab = new Lab({ u: { item: ESP32, source }, a: box() }).run(4);
    expect([lab.lines(), lab.notes()]).toEqual([['192.168.1.100'], '']);
  });

  test.each([
    ['espressif/esp32-c5-devkitc-1', '3'],
    [ESP32, '1'],
  ])('a router at 5 GHz alone: %s', (item, status) => {
    const source = '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("Ev", "coffcoff"); delay(8000); Serial.println(WiFi.status()); }\nvoid loop() {}';
    expect(new Lab({ u: { item, source }, a: box({ band: '5' }) }).run(9).lines()).toEqual([status]);
  });

  test('the ESP8266 tells its handler the address and the reason', () => {
    const source = `#include <ESP8266WiFi.h>
WiFiEventHandler got, lost;
void setup() {
  Serial.begin(115200);
  got = WiFi.onStationModeGotIP([](const WiFiEventStationModeGotIP& e) { Serial.println(e.ip); });
  lost = WiFi.onStationModeDisconnected([](const WiFiEventStationModeDisconnected& e) { Serial.println(e.reason); });
  WiFi.begin("Ev", "coffcoff");
}
void loop() { delay(100); }`;
    const lab = new Lab({ u: { item: ESP8266, source }, a: box() }).run(4);
    lab.sense('a', { unplugged: 1 }).run(8);
    expect(lab.lines().slice(0, 2)).toEqual(['192.168.1.100', '200']);
  });

  test('the UNO R4 WiFi: the number of the router, its lock, and a ping', () => {
    const source = `#include <WiFiS3.h>
void setup() {
  Serial.begin(9600);
  while (WiFi.begin("Ev", "coffcoff") != WL_CONNECTED) delay(1000);
  byte bssid[6]; WiFi.BSSID(bssid); Serial.println(bssid[0], HEX);
  Serial.println(WiFi.encryptionType() == ENC_TYPE_CCMP);
  Serial.println(WiFi.ping(WiFi.gatewayIP()) >= 0);
  Serial.println(WiFi.ping("www.example.com") == WL_PING_UNKNOWN_HOST);
}
void loop() {}`;
    const lab = new Lab({ u: { item: R4, source }, a: box() }).run(20);
    expect(lab.lines()).toEqual(['5A', '1', '1', '1']);
    expect(lab.notes()).toContain('"www.example.com" is on the internet');
  });
});

describe('an address that the program chose itself', () => {
  const [OWN, BOX, MASK, NAMES] = ['IPAddress(192,168,1,50)', 'IPAddress(192,168,1,1)', 'IPAddress(255,255,255,0)', 'IPAddress(8,8,8,8)'];
  const heads: Record<string, string> = { [ESP32]: 'WiFi.h', [ESP8266]: 'ESP8266WiFi.h', [PICO_W]: 'WiFi.h', [R4]: 'WiFiS3.h' };
  const run = (item: string, config: string) => {
    const source = `#include <${heads[item]}>\nvoid setup() { Serial.begin(115200); ${config} ${join()} Serial.println(WiFi.localIP()); Serial.println(WiFi.gatewayIP()); Serial.println(WiFi.dnsIP()); IPAddress to; Serial.println(WiFi.hostByName("pool.ntp.org", to)); }\nvoid loop() { delay(50); }`;
    const lab = new Lab({ u: { item, source }, a: box() });
    lab.net.watch = new Watch(() => lab.now);
    return lab.run(8);
  };
  test.each([
    ['one address', ESP32, [OWN], '192.168.1.1', '192.168.1.1', '1'],
    ['the order of Espressif', ESP32, [OWN, BOX, MASK, NAMES], '192.168.1.1', '8.8.8.8', '1'],
    ['the order of Arduino', ESP32, [OWN, NAMES, BOX, MASK], '192.168.1.1', '8.8.8.8', '1'],
    ['one address', R4, [OWN], '192.168.1.1', '192.168.1.1', '1'],
    ['address and names', R4, [OWN, NAMES], '192.168.1.1', '8.8.8.8', '1'],
    ['its own order', R4, [OWN, NAMES, BOX, MASK], '192.168.1.1', '8.8.8.8', '1'],
    ['three on a Pico W', PICO_W, [OWN, BOX, MASK], '192.168.1.1', '0.0.0.0', '0'],
  ])('%s: %s', (_, item, config, gateway, names, found) => {
    const lab = run(item, `WiFi.config(${config.join(', ')});`);
    expect(lab.lines()).toEqual(['192.168.1.50', gateway, names, found]);
    expect(lab.net.watch!.list.some((p) => p.kind === 'DNS')).toBe(found === '1');
    if (found === '1') expect(lab.notes()).toBe('');
  });

  test('without a server for names there are no names, and the board says why', () => {
    for (const item of [ESP32, ESP8266]) {
      const lab = run(item, `WiFi.config(${OWN}, ${BOX}, ${MASK});`);
      expect(lab.lines()).toEqual(['192.168.1.50', '192.168.1.1', '0.0.0.0', '0']);
      expect(lab.notes()).toContain('it did not say who knows names (DNS)');
      expect(lab.turkish()).toContain('Ayara bir DNS adresi ekle');
    }
    expect(run(ESP32, `WiFi.config(${OWN}, ${BOX}, ${MASK}); WiFi.setDNS(${NAMES});`).lines()).toEqual(['192.168.1.50', '192.168.1.1', '8.8.8.8', '1']);
  });

  test('a wrong gateway, an address of another network, and the order of another board', () => {
    const far = run(ESP32, `WiFi.config(${OWN}, IPAddress(192,168,1,254), ${MASK}, ${NAMES});`);
    expect([far.lines().at(-1), far.notes()]).toEqual(['0', 'The gateway in the program is 192.168.1.254, but in this network it is 192.168.1.1. That is why the board does not get to the internet.']);
    const other = run(ESP32, `WiFi.config(IPAddress(192,168,0,50), IPAddress(192,168,0,1), ${MASK}, ${NAMES});`);
    expect([other.lines().at(-1), other.notes()]).toEqual(['0', 'The address 192.168.0.50 does not belong to this network, so nobody can reach the board. The addresses here go from 192.168.1.2 to 192.168.1.254.']);
    expect(run(R4, `WiFi.config(${OWN}, ${BOX}, ${MASK});`).notes()).toContain('its own address, the DNS address, the gateway, the subnet mask');
  });

  test('MicroPython keeps the four addresses', () => {
    const source = (names: string) => `import network, socket, time\nw = network.WLAN(network.STA_IF)\nw.active(True)\nw.ifconfig(('192.168.1.50', '255.255.255.0', '192.168.1.1', '${names}'))\nw.connect('Ev', 'coffcoff')\nwhile not w.isconnected():\n    time.sleep(0.1)\nprint(w.ifconfig())\ntry:\n    print(len(socket.getaddrinfo('pool.ntp.org', 123)))\nexcept OSError as e:\n    print(e)`;
    const lines = (names: string) => new Lab({ u: { item: ESP32, language: 'python', source: source(names) }, a: box() }).run(8).lines();
    expect(lines('8.8.8.8')).toEqual(["('192.168.1.50', '255.255.255.0', '192.168.1.1', '8.8.8.8')", '1']);
    expect(lines('0.0.0.0')).toEqual(["('192.168.1.50', '255.255.255.0', '192.168.1.1', '0.0.0.0')", '-202']);
  });
});

describe('HTTPClient, as the real one', () => {
  class Played implements Carrier {
    readonly asked: FarQuestion[] = [];
    readonly pages: Record<string, Partial<FarAnswer>>;
    constructor(pages: Record<string, Partial<FarAnswer>>) {
      this.pages = pages;
    }
    ask(q: FarQuestion): FarWait {
      this.asked.push(q);
      return { stop: () => undefined, answer: { status: 200, reason: 'OK', headers: [], body: '', ...this.pages[`${q.host}${q.path}`] } };
    }
    dial(): never {
      throw new Error('no broker here');
    }
  }
  const online = (pages: Record<string, Partial<FarAnswer>>, body: string) => {
    const source = `#include <WiFi.h>\n#include <HTTPClient.h>\nvoid setup() { Serial.begin(115200); ${join(HOME_NAME)}\nHTTPClient http;\n${body}\n}\nvoid loop() { delay(50); }`;
    const lab = new Lab({ u: { item: ESP32, source } });
    const played = new Played(pages);
    lab.net.far = new Far(played, () => lab.now * 1000);
    lab.net.far.on = true;
    lab.run(8);
    return { lab, played };
  };
  const moved = (status: number, to: string): Partial<FarAnswer> => ({ status, reason: 'Moved', headers: [['Location', to]] });

  test('goes on to another address as the kind of the redirect says', () => {
    const pages = { 'a.com/found': moved(302, 'http://b.com/x'), 'b.com/x': { body: 'x' }, 'a.com/same': moved(307, '/y'), 'a.com/y': { body: 'y' } };
    const post = (path: string, way: string) => `http.setFollowRedirects(HTTPC_${way}_FOLLOW_REDIRECTS); http.begin("http://a.com/${path}"); Serial.println(http.POST("veri")); http.end();`;
    const { lab, played } = online(pages, [post('found', 'DISABLE'), post('found', 'STRICT'), post('same', 'STRICT'), post('same', 'FORCE')].join('\n'));
    expect(lab.lines()).toEqual(['302', '200', '307', '200']);
    expect(played.asked.map((q) => `${q.method} ${q.host}${q.path} ${q.body}`.trim())).toEqual(['POST a.com/found veri', 'POST a.com/found veri', 'GET b.com/x', 'POST a.com/same veri', 'POST a.com/same veri', 'POST a.com/y veri']);
  });

  test('keeps only the lines of the answer that the program wanted, and says so', () => {
    const { lab, played } = online(
      { 'a.com/': { headers: [['X-Sayi', '7'], ['Date', 'today']] } },
      'const char* keys[] = {"X-Sayi"}; http.collectHeaders(keys, 1); http.setUserAgent("okul/1.0"); http.begin("http://a.com/"); http.GET(); Serial.println(http.header("x-sayi")); Serial.println(http.headers()); Serial.println(http.hasHeader("Date"));',
    );
    expect(lab.lines()).toEqual(['7', '1', '0']);
    expect(lab.notes()).toContain('http.collectHeaders(lines, 1);');
    expect(played.asked[0]!.headers[0]).toEqual(['User-Agent', 'okul/1.0']);
  });

  test('a long answer is read piece by piece while it is connected', () => {
    const { lab } = online(
      { 'a.com/': { headers: [['Content-Length', '1000']], body: 'x'.repeat(1000) } },
      `http.begin("http://a.com/"); http.GET(); int len = http.getSize(); int total = 0; uint8_t buff[128];
  WiFiClient* stream = http.getStreamPtr();
  while (http.connected() && (len > 0 || len == -1)) {
    size_t size = stream->available();
    if (size) { int c = stream->readBytes(buff, size > sizeof(buff) ? sizeof(buff) : size); total += c; if (len > 0) len -= c; }
    delay(1);
  }
  Serial.println(total);`,
    );
    expect(lab.lines()).toEqual(['1000']);
  });

  test('an address of the house is refused once, in one sentence', () => {
    const { lab, played } = online({}, 'http.begin("http://10.0.0.5/"); Serial.println(http.GET());');
    expect([lab.lines(), played.asked]).toEqual([['-1'], []]);
    expect(lab.notes()).toContain('leads to an address in your home');
    expect(lab.notes()).not.toContain('Nobody in this network');
  });

  test('a device of the house: while the way is shut the sentence names it, and it goes when the way opens', () => {
    const lab = new Lab({
      u: { item: ESP32, source: `#include <WiFi.h>\n#include <HTTPClient.h>\nvoid setup() { Serial.begin(115200); ${join(HOME_NAME)}\nHTTPClient http; http.begin("http://192.168.1.60/json"); Serial.println(http.GET()); }\nvoid loop() { delay(50); }` },
      p: { item: PICO_W, language: 'python', source: `import network, requests, time\nw = network.WLAN(network.STA_IF)\nw.active(True)\nw.connect('${HOME_NAME}', 'coffcoff')\nwhile not w.isconnected():\n    time.sleep(0.1)\nrequests.get('http://192.168.1.60/json')` },
    });
    const far = (lab.net.far = new Far(new Played({}), () => lab.now * 1000));
    lab.run(40, false);
    expect(lab.lines()).toEqual(['-1']);
    expect(lab.notes()).toContain('Nobody in this network has the address 192.168.1.60');
    expect(lab.notes()).toContain('If it is a real device in your home');
    expect(lab.turkish()).toContain('sonra listeden bu adrese izin ver');
    expect(lab.board('p').problem?.text.en).toContain('If it is a real device in your home');
    far.on = true;
    far.opened();
    expect(lab.notes()).not.toContain('192.168.1.60');
  });

  test('without a way out nobody is sent to a window that is not there', () => {
    const lab = new Lab({ u: { item: ESP32, source: `#include <WiFi.h>\nvoid setup() { Serial.begin(115200); ${join(HOME_NAME)}\nWiFiClient c; Serial.println(c.connect("192.168.1.60", 80)); }\nvoid loop() { delay(50); }` } }).run(12);
    expect(lab.lines()).toEqual(['0']);
    expect(lab.notes()).toContain('Nobody in this network has the address 192.168.1.60');
    expect(lab.notes()).not.toContain('Network window');
  });
});

describe('what goes through the air', () => {
  const server = `#include <WiFi.h>\nWiFiServer server(80);\nvoid setup() { Serial.begin(115200); ${join(HOME_NAME)} server.begin(); }
void loop() { WiFiClient c = server.accept(); if (c) { while (c.connected()) { if (!c.available()) { delay(1); continue; } String line = c.readStringUntil('\\n'); line.trim(); if (!line.length()) break; Serial.println(line); } c.print("HTTP/1.1 200 OK\\r\\nContent-Length: 2\\r\\n\\r\\nok"); c.stop(); } delay(2); }`;

  test('HTTPClient writes the lines that the real library writes', () => {
    const ask = `#include <WiFi.h>\n#include <HTTPClient.h>\nvoid setup() { Serial.begin(115200); ${join(HOME_NAME)} delay(1000);
HTTPClient http; http.begin("http://192.168.1.100/a"); http.addHeader("X-Renk", "mavi"); http.addHeader("X-Renk", "kirmizi"); http.addHeader("Accept-Encoding", "gzip"); http.GET(); Serial.println(http.getString()); http.end();
http.setReuse(false); http.begin("http://192.168.1.100/b"); http.GET(); http.end(); }\nvoid loop() { delay(50); }`;
    const lab = new Lab({ s: { item: ESP32, source: server }, u: { item: ESP32, source: ask } });
    lab.run(8);
    expect(lab.lines('u')).toEqual(['ok']);
    const pack = 'Accept-Encoding: identity;q=1,chunked;q=0.1,*;q=0';
    expect(lab.lines('s')).toEqual([
      ...['GET /a HTTP/1.1', 'Host: 192.168.1.100', 'User-Agent: ESP32HTTPClient', 'Connection: keep-alive', pack, 'X-Renk: kirmizi'],
      ...['GET /b HTTP/1.1', 'Host: 192.168.1.100', 'User-Agent: ESP32HTTPClient', 'Connection: close', pack],
    ]);
  });

  test('the packets tell no story that did not happen', () => {
    const hears = `#include <WiFi.h>\n#include <WiFiUdp.h>\nWiFiUDP udp;\nvoid setup() { ${join(HOME_NAME)} udp.begin(4210); }\nvoid loop() { if (udp.parsePacket()) { udp.beginPacket(udp.remoteIP(), udp.remotePort()); udp.print("tamam"); udp.endPacket(); } delay(2); }`;
    const says = `#include <WiFi.h>\n#include <WiFiUdp.h>\n#include <PubSubClient.h>\nWiFiUDP udp; WiFiClient net; PubSubClient mqtt(net);\nvoid setup() { ${join(HOME_NAME)} delay(1000); udp.begin(5000);
udp.beginPacket("192.168.1.100", 4210); udp.print("merhaba"); udp.endPacket(); delay(50); udp.beginPacket("192.168.1.77", 4210); udp.print("kimse"); udp.endPacket(); mqtt.setServer("test.mosquitto.org", 1883); mqtt.connect("x1"); }\nvoid loop() { mqtt.loop(); delay(20); }`;
    const lab = new Lab({ s: { item: ESP32, source: hears }, u: { item: ESP32, source: says } });
    const watch = (lab.net.watch = new Watch(() => lab.now));
    lab.run(6);
    const told = watch.list.map((s) => `${s.kind} ${s.say()[1]}`);
    // Who was asked knows who asked, so there is one question for the two of them. Nobody has .77: no answer, and no message that goes there.
    expect(told.filter((s) => s.startsWith('ARP')).map((s) => s.slice(0, 24))).toEqual(['ARP Who has 192.168.1.10', 'ARP 192.168.1.100 is me,', 'ARP Who has 192.168.1.77', 'ARP Who has 192.168.1.1?', 'ARP 192.168.1.1 is me, m']);
    expect(watch.list.filter((s) => s.kind === 'UDP').map((s) => s.to.ip)).toEqual(['192.168.1.100', '192.168.1.101']);
    expect(told.findIndex((s) => s.includes('is me'))).toBeLessThan(told.findIndex((s) => s.startsWith('UDP')));
    // The lab stands in for this server, so its name leads somewhere.
    expect(told.find((s) => s.includes('test.mosquitto.org is at'))).toBeDefined();
    expect(told.some((s) => s.includes('was not found'))).toBe(false);
  });
});
