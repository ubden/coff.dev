import { Bench } from '@coff/project';
import { describe, expect, test } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, fromBytes, HOME_NAME, HOME_PASSWORD, Rig, type Built, type Library, type Question } from '../src/index.ts';
import { plain } from './plain.ts';

const ESP32 = 'espressif/esp32-devkitc-v4';
const ESP8266 = 'nodemcu/devkit-v1';

/** Boards with programs on a desk, and a phone that asks them for pages. */
function put(boards: Record<string, [item: string, source: string]>) {
  const { project, items } = desk(Object.fromEntries(Object.entries(boards).map(([uid, [item]]) => [uid, item])), []);
  const programs = new Map<string, NonNullable<Built['program']>>();
  for (const [uid, [item, source]] of Object.entries(boards)) {
    const built = build(source, items.get(item)!);
    expect(built.problem?.text.en, uid).toBeUndefined();
    programs.set(uid, built.program!);
  }
  const rig = new Rig(new Bench(project, items), programs);
  const { net } = rig;
  let now = 0;
  const run = (seconds: number) => {
    rig.run(seconds);
    now += seconds;
    for (const c of rig.controllers) expect(c.problem?.text.en, c.uid).toBeUndefined();
  };
  const board = (uid = 'u') => rig.controllers.find((c) => c.uid === uid)!;
  return {
    net,
    run,
    board,
    now: () => now,
    lines: (uid = 'u') => board(uid).text.trimEnd().split('\n'),
    notes: (uid = 'u') => [...board(uid).notes.values()].map((n) => n.text.en).join('\n'),
    /** The phone goes into a network. */
    join(name = HOME_NAME, password = HOME_PASSWORD) {
      net.joins(net.phone, name, password, now, 1);
      run(1.1);
      expect(net.standing(net.phone, now)).toBe('joined');
    },
    /** The phone asks and waits for the answer. */
    ask(address: string, more: Partial<Question> = {}) {
      const x = net.ask(net.phone, { address, ...more }, now);
      for (let i = 0; i < 700 && !x.look(now).done; i++) run(0.01);
      return { trouble: x.trouble, status: x.reader.status, body: fromBytes(x.reader.body), header: (name: string) => x.reader.header(name) };
    },
  };
}
const errorOf = (item: string, source: string) => build(source, desk({ u: item }, []).items.get(item)!).problem?.text.en;

/** What the program prints on a board without wires. */
const say = (code: string) => plain(code, { wide: true }).out.trimEnd().split('\n');

const FORM: [string, string][] = [['Content-Type', 'application/x-www-form-urlencoded']];

describe('functions without a name', () => {
  const hub: Library = {
    classes: {
      Hub: {
        make: { '()': () => ({ list: [] as unknown[] }) },
        methods: {
          'void on(const char* name, function f)': (_m, self, _name, f) => void (self as { list: unknown[] }).list.push(f),
          'void fire()': (m, self) => {
            for (const f of (self as { list: Parameters<typeof m.call>[0][] }).list) m.call(f);
          },
        },
      },
    },
  };
  const fired = (code: string) => plain(`#include <T.h>\n${code}`, { wide: true, libraries: { 'T.h': hub }, ms: 1500 });

  test('they keep copies, or reach the variable itself', () => {
    const { out } = fired(`
Hub hub; int total = 0;
void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 3; i++) hub.on("a", [i]() { Serial.println(i); total += i; });
  int base = 10; String text = "hey";
  auto add = [base, &text](int x) -> int { text += "!"; return x + base; };
  base = 99;
  Serial.println(add(5)); Serial.println(add(6)); Serial.println(text);
  int x = 3;
  auto count = [x]() mutable { x++; Serial.println(x); };
  count(); count(); Serial.println(x);
  auto outer = [&]() { auto inner = [&]() { x += 5; }; inner(); };
  outer(); Serial.println(x);
  hub.fire();
}
void loop() { delay(1000); }`);
    expect(out.trim().split('\n')).toEqual(['15', '16', 'hey!!', '4', '5', '3', '8', '0', '1', '2']);
  });
  test('they know the object they were made in', () => {
    const { out } = fired(`
class Lamp {
  public:
    Hub hub; int count = 7;
    void begin() { hub.on("x", [this]() { count++; show(); }); hub.on("y", [&]() { this->count += 10; show(); }); hub.fire(); }
    void show() { Serial.println(count); }
};
Lamp lamp;
void setup() { Serial.begin(115200); lamp.begin(); }
void loop() { delay(1000); }`);
    expect(out.trim().split('\n')).toEqual(['8', '18']);
  });
  test('a variable that is long gone is not made up', () => {
    const late = fired('Hub hub;\nvoid setup() { Serial.begin(115200); int x = 3; hub.on("a", [&]() { x++; Serial.println(x); }); }\nvoid loop() { hub.fire(); delay(1000); }');
    expect(late.out).toBe('');
    expect(late.problem?.text.en).toBeTruthy();
  });
  test('a forgotten [ ] entry is explained', () => {
    expect(() => say('void setup() { int x = 3; auto f = []() { Serial.println(x); }; f(); }\nvoid loop() {}')).toThrow();
    expect(errorOf(ESP32, 'void setup() { int x = 3; auto f = []() { Serial.println(x); }; f(); }\nvoid loop() {}')).toMatch(/\[/);
    expect(errorOf(ESP32, 'void setup() { int x = 3; auto f = [x]() { x++; }; f(); }\nvoid loop() {}')).toMatch(/copy|mutable/);
  });
  test('std::function, new, structs and lists inside', () => {
    expect(
      say(`
std::function<void(int)> cb = nullptr;
typedef std::function<int(int, int)> Op;
int apply(Op f, int a, int b) { return f(a, b); }
struct P { int x; int y; };
void setup() {
  Serial.begin(115200);
  int k = 100;
  if (!cb) Serial.println("none");
  cb = [](int v) { Serial.println(v); };
  if (cb) cb(5);
  Serial.println(apply([=](int a, int b) { return a * b + k; }, 6, 7));
  Serial.println(std::max(3, 4));
  int* p = new int(5); Serial.println(*p); delete p;
  P q = {1, 2}; auto sum = [q]() { return q.x + q.y; }; q.x = 50; Serial.println(sum());
  int list[3] = {1, 2, 3}; auto second = [list]() { return list[1]; }; list[1] = 9; Serial.println(second());
}
void loop() { delay(1000); }`),
    ).toEqual(['none', '5', '142', '4', '5', '3', '2']);
  });
  test('long texts between R"( and )"', () => {
    expect(say('const char page[] PROGMEM = R"rawliteral(<a href="/x">\\n</a>\n)rawliteral";\nvoid setup() { Serial.begin(9600); Serial.print(page); }\nvoid loop() {}')).toEqual(['<a href="/x">\\n</a>']);
  });
});

describe('WiFi', () => {
  test('joining takes a moment, as on the real board', () => {
    const d = put({
      u: [
        ESP32,
        `
#include <WiFi.h>
void setup() {
  Serial.begin(115200);
  WiFi.setHostname("lamba");
  WiFi.begin("Coff-WiFi", "coffcoff");
  Serial.println(WiFi.status() == WL_CONNECTED);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED) { delay(10); }
  Serial.println(millis() - start);
  Serial.println(WiFi.localIP());
  Serial.println(WiFi.SSID());
  Serial.println(WiFi.RSSI() < -20 && WiFi.RSSI() > -90);
  Serial.println(WiFi.macAddress().length());
  Serial.println(WiFi.gatewayIP());
  Serial.println(WiFi.getHostname());
  WiFi.disconnect(); delay(50);
  Serial.println(WiFi.status());
}
void loop() {}`,
      ],
    });
    d.run(4);
    const [early, took, ...rest] = d.lines();
    expect(early).toBe('0');
    expect(Number(took)).toBeGreaterThan(900);
    expect(Number(took)).toBeLessThan(3100);
    expect(rest).toEqual(['192.168.1.100', 'Coff-WiFi', '1', '17', '192.168.1.1', 'lamba', '6']);
  });
  test('another name or password: the real number, and the note says what works here', () => {
    const d = put({ u: [ESP32, '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("Cof-WiFi", "coffcoff"); delay(4000); Serial.println(WiFi.status()); WiFi.begin("Coff-WiFi", "gizli123"); delay(4000); Serial.println(WiFi.status()); }\nvoid loop() {}'] });
    d.run(9);
    expect(d.lines()).toEqual([String(1), String(6)]);
    expect(d.notes()).toContain('Coff-WiFi');
    expect(d.notes()).toContain('coffcoff');
    const old = put({ u: [ESP8266, '#include <ESP8266WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "gizli123"); delay(4000); Serial.println(WiFi.status()); }\nvoid loop() {}'] });
    old.run(5);
    expect(old.lines()).toEqual(['6']);
  });
  test('each board has its own header', () => {
    const with_ = (name: string) => `#include <${name}>\nvoid setup() {}\nvoid loop() {}`;
    expect(errorOf(ESP8266, with_('WiFi.h'))).toContain('ESP8266WiFi.h');
    expect(errorOf(ESP32, with_('ESP8266WiFi.h'))).toContain('WiFi.h');
    expect(errorOf(ESP32, with_('ESP8266WebServer.h'))).toContain('WebServer.h');
    expect(errorOf('arduino/uno-r4-wifi', with_('WiFi.h'))).toContain('WiFiS3.h');
    for (const board of ['arduino/nano-33-iot', 'arduino/mkr-wifi-1010', 'arduino/nano-rp2040-connect']) {
      expect(errorOf(board, with_('WiFi.h')), board).toContain('WiFiNINA.h');
      expect(errorOf(board, with_('WiFiS3.h')), board).toContain('WiFiNINA.h');
      expect(errorOf(board, with_('WiFiNINA.h')), board).toBeUndefined();
    }
    expect(errorOf('arduino/uno-r4-wifi', with_('WiFiNINA.h'))).toContain('WiFiS3.h');
    expect(errorOf('raspberry-pi/pico-w', with_('WiFiNINA.h'))).toContain('"WiFi.h"');
    expect(errorOf('arduino/uno-r3', with_('WiFi.h'))).toBeTruthy();
  });
  test('scanning, and what happens when the network goes away', () => {
    const d = put({
      a: [ESP32, '#include <WiFi.h>\nvoid setup() { WiFi.softAP("Kart", "12345678"); delay(6000); WiFi.softAPdisconnect(true); }\nvoid loop() {}'],
      b: [
        ESP32,
        `
#include <WiFi.h>
void joined(WiFiEvent_t event, WiFiEventInfo_t info) { Serial.println("joined"); }
void lost(WiFiEvent_t event, WiFiEventInfo_t info) { Serial.println("lost"); }
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  int n = WiFi.scanNetworks();
  Serial.println(n);
  for (int i = 0; i < n; i++) if (WiFi.SSID(i) == "Kart") Serial.println(WiFi.encryptionType(i) == WIFI_AUTH_OPEN ? "open" : "closed");
  WiFi.onEvent(joined, WiFiEvent_t::ARDUINO_EVENT_WIFI_STA_CONNECTED);
  WiFi.onEvent(lost, WiFiEvent_t::ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.begin("Kart", "12345678");
}
void loop() { delay(100); }`,
      ],
    });
    d.run(8);
    expect(d.lines('b').slice(0, 4)).toEqual(['2', 'closed', 'joined', 'lost']);
  });
  test('the short password that opens no network has a note', () => {
    const d = put({ u: [ESP32, '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); Serial.println(WiFi.softAP("Kart", "1234")); Serial.println(WiFi.softAP("Kart", "12345678")); Serial.println(WiFi.softAPIP()); }\nvoid loop() {}'] });
    d.run(0.5);
    expect(d.lines()).toEqual(['0', '1', '192.168.4.1']);
    expect(d.notes()).toMatch(/8/);
  });
  test('addresses are numbers, texts and lists at once', () => {
    const d = put({
      u: [
        ESP32,
        `
#include <WiFi.h>
void show(Print& out, int n) { out.print("n="); out.println(n); }
void setup() {
  Serial.begin(115200);
  show(Serial, 5);
  IPAddress ip(192, 168, 1, 5); IPAddress other = ip;
  other[3] = 9;
  Serial.println(ip); Serial.println(other); Serial.println(ip[3]);
  Serial.println(ip == IPAddress(192, 168, 1, 5));
  IPAddress x; if (x.fromString("10.0.0.7")) Serial.println("read " + x.toString());
  WiFiClient client; if (!client) Serial.println("closed");
}
void loop() {}`,
      ],
    });
    d.run(0.5);
    expect(d.lines()).toEqual(['n=5', '192.168.1.5', '192.168.1.9', '5', '1', 'read 10.0.0.7', 'closed']);
  });
  test('the network of a real home is there under the name in the program, for every board that names it', () => {
    const web = '#include <WiFi.h>\n#include <WebServer.h>\nWebServer server(80);\nvoid setup() { Serial.begin(115200); WiFi.begin("EvAgi", "gizli1234"); while (WiFi.status() != WL_CONNECTED) delay(100); Serial.println(WiFi.SSID()); Serial.println(WiFi.localIP()); server.on("/", []() { server.send(200, "text/plain", "hi"); }); server.begin(); }\nvoid loop() { server.handleClient(); }';
    const d = put({
      u: [ESP32, web],
      b: [ESP32, '#include <WiFi.h>\n#include <HTTPClient.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("EvAgi", "gizli1234"); while (WiFi.status() != WL_CONNECTED) delay(100); delay(4000); HTTPClient http; http.begin("http://192.168.1.100/"); Serial.println(http.GET()); Serial.println(http.getString()); }\nvoid loop() {}'],
    });
    d.run(10);
    const [name, ip] = d.lines();
    expect(name).toBe('EvAgi');
    expect(ip).toMatch(/^192\.168\.1\.10[01]$/);
    expect(d.lines('b')).toEqual(ip === '192.168.1.100' ? ['200', 'hi'] : expect.anything());
    expect(d.notes()).toMatch(/EvAgi/);
    // The phone is in the same network, whatever it calls it.
    d.join();
    expect(d.ask(ip!).body).toBe('hi');
  });
  test('a slip in the name of the network here stays one', () => {
    const d = put({ u: [ESP32, '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.begin("coff-wifi", "coffcoff"); }\nvoid loop() { WiFi.status(); delay(100); }'] });
    d.run(5);
    expect(d.notes()).toMatch(/Büyük ve küçük harfler|Capital and small/);
    expect(d.net.points().map((p) => p.name)).toEqual([HOME_NAME]);
  });
  test('a board that starts again takes everything back that it opened', () => {
    const d = put({ u: [ESP32, '#include <WiFi.h>\n#include <WebServer.h>\nWebServer server(80);\nvoid setup() { delay(1000); WiFi.softAP("Kart"); server.on("/", []() { server.send(200, "text/plain", "hi"); }); server.begin(); }\nvoid loop() { server.handleClient(); }'] });
    d.run(1.5);
    d.join('Kart', '');
    expect(d.ask('192.168.4.1').body).toBe('hi');
    d.board().reset();
    d.run(0.2);
    expect(d.net.points().map((p) => p.name)).toEqual([HOME_NAME]);
    expect(d.net.standing(d.net.phone, d.now())).not.toBe('joined');
    // The phone goes back as soon as the network is there again.
    d.run(3);
    expect(d.ask('192.168.4.1').body).toBe('hi');
  });
});

describe('pages for the phone', () => {
  test('the classic web server that reads letter by letter', () => {
    const d = put(
      {
        u: [
          ESP32,
          `
#include <WiFi.h>
const char* ssid = "Coff-WiFi";
const char* password = "coffcoff";
WiFiServer server(80);
String header;
String output26State = "off";
unsigned long currentTime = millis();
unsigned long previousTime = 0;
const long timeoutTime = 2000;
void setup() {
  Serial.begin(115200);
  pinMode(26, OUTPUT);
  WiFi.begin(ssid, password);
  while (WiFi.status() != WL_CONNECTED) { delay(500); Serial.print("."); }
  Serial.println(""); Serial.println(WiFi.localIP());
  server.begin();
}
void loop() {
  WiFiClient client = server.available();
  if (client) {
    currentTime = millis(); previousTime = currentTime;
    Serial.println("New Client.");
    String currentLine = "";
    while (client.connected() && currentTime - previousTime <= timeoutTime) {
      currentTime = millis();
      if (client.available()) {
        char c = client.read();
        header += c;
        if (c == '\\n') {
          if (currentLine.length() == 0) {
            client.println("HTTP/1.1 200 OK");
            client.println("Content-type:text/html");
            client.println("Connection: close");
            client.println();
            if (header.indexOf("GET /26/on") >= 0) { output26State = "on"; digitalWrite(26, HIGH); }
            client.println("<!DOCTYPE html><html><p>GPIO 26 - State " + output26State + "</p></html>");
            client.println();
            break;
          } else { currentLine = ""; }
        } else if (c != '\\r') { currentLine += c; }
      }
    }
    header = "";
    client.stop();
    Serial.println("Client disconnected.");
  }
}`,
        ],
      },
    );
    d.run(4);
    d.join();
    expect(d.net.pages(d.net.phone, d.now())).toEqual([{ uid: 'u', address: 'http://192.168.1.100/' }]);
    const before = d.now();
    const page = d.ask('192.168.1.100');
    expect([page.status, page.header('content-type')]).toEqual([200, 'text/html']);
    expect(page.body).toContain('State off');
    expect(d.now() - before).toBeLessThan(0.5);
    expect(d.ask('http://192.168.1.100/26/on').body).toContain('State on');
    expect([...d.board().hands]).toEqual([['GPIO26', 'high']]);
    expect(d.lines().slice(1)).toEqual(['192.168.1.100', 'New Client.', 'Client disconnected.', 'New Client.', 'Client disconnected.']);
  });

  test('WebServer of the ESP8266: names, arguments, forms, passwords, long answers', () => {
    const d = put({
      u: [
        ESP8266,
        `
#include <ESP8266WiFi.h>
#include <WiFiClient.h>
#include <ESP8266WebServer.h>
#include <ESP8266mDNS.h>
ESP8266WebServer server(80);
const char INDEX_HTML[] PROGMEM = R"rawliteral(<form action="/get"><input name="n"></form>)rawliteral";
void handleRoot() { server.send_P(200, "text/html", INDEX_HTML); }
void handleNotFound() {
  String message = "File Not Found: "; message += server.uri();
  message += (server.method() == HTTP_GET) ? " GET" : " POST";
  for (uint8_t i = 0; i < server.args(); i++) message += " " + server.argName(i) + "=" + server.arg(i);
  server.send(404, "text/plain", message);
}
void setup() {
  Serial.begin(115200); WiFi.mode(WIFI_STA); WiFi.begin("Coff-WiFi", "coffcoff");
  while (WiFi.status() != WL_CONNECTED) delay(500);
  MDNS.begin("esp8266");
  server.on("/", handleRoot);
  server.on("/get", HTTP_GET, []() { if (server.hasArg("n")) server.send(200, "text/plain", "n=" + server.arg("n")); else server.send(400, "text/plain", "no n"); });
  server.on("/post", HTTP_POST, []() { server.send(200, "text/plain", server.arg("plain") + "|" + server.arg("a")); });
  server.on("/on", []() { server.sendHeader("Location", "/"); server.send(303); });
  server.on("/secret", []() { if (!server.authenticate("admin", "1234")) return server.requestAuthentication(); server.send(200, "text/plain", "in"); });
  server.on("/long", []() { server.setContentLength(CONTENT_LENGTH_UNKNOWN); server.send(200, "text/html", ""); for (int i = 0; i < 3; i++) server.sendContent("part " + String(i) + ";"); server.sendContent(""); });
  server.onNotFound(handleNotFound);
  server.begin();
}
void loop() { server.handleClient(); MDNS.update(); }`,
      ],
    });
    d.run(4);
    d.join();
    const at = 'esp8266.local';
    expect(d.net.pages(d.net.phone, d.now()).map((p) => p.address)).toContain('http://esp8266.local/');
    expect(d.ask(at)).toMatchObject({ status: 200, body: '<form action="/get"><input name="n"></form>' });
    expect(d.ask(`${at}/get?n=a%20b%C5%9F`).body).toBe('n=a bş');
    expect(d.ask(`${at}/get`).status).toBe(400);
    expect(d.ask(`${at}/x?a=1&b=2`)).toMatchObject({ status: 404, body: 'File Not Found: /x GET a=1 b=2' });
    expect(d.ask(`${at}/post`, { method: 'POST', body: 'a=7', headers: FORM }).body).toBe('|7');
    expect(d.ask(`${at}/post`, { method: 'POST', body: '{"x":1}', headers: [['Content-Type', 'application/json']] }).body).toBe('{"x":1}|');
    const moved = d.ask(`${at}/on`);
    expect([moved.status, moved.header('Location')]).toEqual([303, '/']);
    const closed = d.ask(`${at}/secret`);
    expect([closed.status, closed.header('WWW-Authenticate')]).toEqual([401, expect.stringMatching(/^Basic/)]);
    expect(d.ask(`${at}/secret`, { headers: [['Authorization', `Basic ${btoa('admin:1234')}`]] }).body).toBe('in');
    expect(d.ask(`${at}/long`).body).toBe('part 0;part 1;part 2;');
    expect(d.ask('other.local').trouble).toBe('name');
    expect(d.ask('google.com').trouble).toBe('internet');
    // Such an address is never on the internet: it belongs to a network that is not here.
    expect(d.ask('192.168.77.1').trouble).toBe('lost');
    expect(d.ask('8.8.8.8').trouble).toBe('internet');
    expect(d.ask('192.168.1.77').trouble).toBe('lost');
    expect(d.ask('192.168.1.100:81').trouble).toBe('refused');
  });

  test('typical mistakes: no handleClient, no begin, no answer', () => {
    const of = (more: string, loop: string) => {
      const d = put({ u: [ESP32, `#include <WiFi.h>\n#include <WebServer.h>\nWebServer server(80);\nvoid setup() { WiFi.softAP("Kart"); server.on("/", []() { }); ${more} }\nvoid loop() { ${loop} }`] });
      d.run(0.5);
      d.join('Kart', '');
      return { ...d.ask('192.168.4.1'), notes: d.notes() };
    };
    expect(of('server.begin();', 'delay(1);').trouble).toBe('late');
    const deaf = of('', 'server.handleClient();');
    expect(deaf.trouble).toBe('refused');
    expect(deaf.notes).toContain('begin');
    const silent = of('server.begin();', 'server.handleClient();');
    expect(silent.notes).toContain('send');
  });

  test('ESPAsyncWebServer with values in the page, events and a WebSocket', () => {
    const d = put({
      u: [
        ESP32,
        `
#include <WiFi.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
AsyncWebServer server(80);
AsyncWebSocket ws("/ws");
AsyncEventSource events("/events");
bool ledState = 0;
const char index_html[] PROGMEM = R"rawliteral(<style>.a { width: 50%%; }</style><p>%TEMP%</p><i>%NOTHING%</i>)rawliteral";
String processor(const String& var) {
  if (var == "TEMP") return String(21.5, 1);
  return String();
}
void handleWebSocketMessage(void *arg, uint8_t *data, size_t len) {
  AwsFrameInfo *info = (AwsFrameInfo*)arg;
  if (info->final && info->index == 0 && info->len == len && info->opcode == WS_TEXT) {
    data[len] = 0;
    if (strcmp((char*)data, "toggle") == 0) { ledState = !ledState; ws.textAll(String(ledState)); }
  }
}
void onEvent(AsyncWebSocket *server, AsyncWebSocketClient *client, AwsEventType type, void *arg, uint8_t *data, size_t len) {
  switch (type) {
    case WS_EVT_CONNECT: Serial.printf("client #%u from %s\\n", client->id(), client->remoteIP().toString().c_str()); break;
    case WS_EVT_DISCONNECT: Serial.printf("client #%u gone\\n", client->id()); break;
    case WS_EVT_DATA: handleWebSocketMessage(arg, data, len); break;
    case WS_EVT_PONG: case WS_EVT_ERROR: break;
  }
}
void setup() {
  Serial.begin(115200);
  WiFi.softAP("Kart", "12345678");
  ws.onEvent(onEvent); server.addHandler(&ws);
  events.onConnect([](AsyncEventSourceClient *client) { client->send("hello!", NULL, millis(), 10000); });
  server.addHandler(&events);
  server.on("/", HTTP_GET, [](AsyncWebServerRequest *request) { request->send_P(200, "text/html", index_html, processor); });
  server.on("/update", HTTP_GET, [](AsyncWebServerRequest *request) {
    if (request->hasParam("output") && request->hasParam("state")) Serial.println(request->getParam("output")->value() + "=" + request->getParam("state")->value());
    request->send(200, "text/plain", "OK");
  });
  server.on("/post", HTTP_POST, [](AsyncWebServerRequest *request) { String all; for (int i = 0; i < request->params(); i++) all += request->getParam(i)->name() + ":" + request->getParam(i)->value() + ";"; request->send(200, "text/plain", all); });
  server.on("/json", HTTP_POST, [](AsyncWebServerRequest *request) {}, NULL, [](AsyncWebServerRequest *request, uint8_t *data, size_t len, size_t index, size_t total) { String all; for (size_t i = 0; i < len; i++) all += (char)data[i]; request->send(200, "application/json", all + String(index) + String(total)); });
  server.onNotFound([](AsyncWebServerRequest *request) { request->send(404, "text/plain", "none"); });
  server.begin();
}
unsigned long last = 0;
void loop() { ws.cleanupClients(); if (millis() - last > 1000) { last = millis(); events.send("tick", "beat", millis()); } }`,
      ],
    });
    d.run(0.5);
    d.join('Kart', '12345678');
    expect(d.ask('192.168.4.1').body).toBe('<style>.a { width: 50%; }</style><p>21.5</p><i></i>');
    expect(d.ask('192.168.4.1/update?output=2&state=1').body).toBe('OK');
    expect(d.ask('192.168.4.1/post', { method: 'POST', body: 'a=7&b=x+y', headers: FORM }).body).toBe('a:7;b:x y;');
    expect(d.ask('192.168.4.1/json', { method: 'POST', body: '{"v":3}', headers: [['Content-Type', 'application/json']] }).body).toBe('{"v":3}07');
    expect(d.ask('192.168.4.1/nix').status).toBe(404);

    const stream = d.net.ask(d.net.phone, { address: '192.168.4.1/events' }, d.now());
    d.run(1.2);
    stream.look(d.now());
    expect(stream.reader.header('content-type')).toContain('text/event-stream');
    expect(stream.reader.body).toContain('data: hello!');
    expect(stream.reader.body).toMatch(/event: beat\r?\ndata: tick/);
    expect(stream.done).toBe(false);
    stream.stop(d.now());

    const line = d.net.dial(d.net.phone, 'ws://192.168.4.1/ws', d.now())!;
    if (typeof line === 'string') throw new Error(line);
    d.run(0.05);
    line.say('toggle', false, d.now());
    d.run(0.05);
    expect(line.inbox.take(d.now())).toEqual({ data: '1', binary: false });
    line.leave(d.now());
    d.run(0.05);
    expect(d.lines()).toEqual(['2=1', 'client #1 from 192.168.4.2', 'client #1 gone']);
  });

  test('WebSocketsServer', () => {
    const d = put({
      u: [
        ESP8266,
        `
#include <ESP8266WiFi.h>
#include <WebSocketsServer.h>
WebSocketsServer webSocket = WebSocketsServer(81);
void webSocketEvent(uint8_t num, WStype_t type, uint8_t * payload, size_t length) {
  switch (type) {
    case WStype_DISCONNECTED: Serial.printf("[%u] Disconnected!\\n", num); break;
    case WStype_CONNECTED: { IPAddress ip = webSocket.remoteIP(num); Serial.printf("[%u] %d.%d.%d.%d %s\\n", num, ip[0], ip[1], ip[2], ip[3], payload); webSocket.sendTXT(num, "Connected"); } break;
    case WStype_TEXT: Serial.printf("[%u] %s\\n", num, payload); if (payload[0] == '#') Serial.println((uint32_t) strtol((const char *) &payload[1], NULL, 16)); webSocket.broadcastTXT("all " + String((char*)payload)); break;
  }
}
void setup() { Serial.begin(115200); WiFi.softAP("Kart"); webSocket.begin(); webSocket.onEvent(webSocketEvent); }
void loop() { webSocket.loop(); }`,
      ],
    });
    d.run(0.5);
    d.join('Kart', '');
    const line = d.net.dial(d.net.phone, 'ws://192.168.4.1:81/', d.now())!;
    if (typeof line === 'string') throw new Error(line);
    d.run(0.05);
    line.say('#ff', false, d.now());
    d.run(0.05);
    expect([line.inbox.take(d.now())?.data, line.inbox.take(d.now())?.data]).toEqual(['Connected', 'all #ff']);
    line.leave(d.now());
    d.run(0.05);
    expect(d.lines()).toEqual(['[0] 192.168.4.2 /', '[0] #ff', '255', '[0] Disconnected!']);
  });
});

describe('boards among themselves', () => {
  test('HTTPClient asks a board, and the internet is not there', () => {
    const d = put({
      a: [
        ESP32,
        `
#include <WiFi.h>
#include <WebServer.h>
#include <ArduinoJson.h>
WebServer server(80);
void setup() {
  WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100);
  server.on("/temp", []() { server.send(200, "application/json", "{\\"t\\":21.5}"); });
  server.on("/set", HTTP_POST, []() { JsonDocument doc; deserializeJson(doc, server.arg("plain")); int v = doc["v"]; server.send(201, "text/plain", String(v * 2)); });
  server.begin();
}
void loop() { server.handleClient(); }`,
      ],
      b: [
        ESP32,
        `
#include <WiFi.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
void setup() {
  Serial.begin(115200); delay(2500);
  WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100);
  HTTPClient http;
  http.begin("http://192.168.1.100/temp");
  int code = http.GET(); Serial.println(code);
  String payload = http.getString();
  JsonDocument doc; deserializeJson(doc, payload); float t = doc["t"]; Serial.println(t);
  http.end();
  http.begin("http://192.168.1.100/set"); http.addHeader("Content-Type", "application/json");
  code = http.POST("{\\"v\\":21}"); Serial.printf("%d %s\\n", code, http.getString().c_str()); http.end();
  http.begin("http://192.168.1.100/nope"); Serial.println(http.GET() == HTTP_CODE_NOT_FOUND); http.end();
  http.begin("http://api.openweathermap.org/data/2.5/weather?q=London"); code = http.GET();
  Serial.printf("%d %s\\n", code, http.errorToString(code).c_str()); http.end();
}
void loop() {}`,
      ],
    });
    d.run(9);
    expect(d.lines('b')).toEqual(['200', '21.50', '201 42', '1', '-1 connection refused']);
    expect(d.notes('b')).toMatch(/internet/);
    expect(d.notes('b')).toContain('api.openweathermap.org');
  });

  test('WiFiClient and UDP between an ESP32 and an ESP8266', () => {
    const d = put({
      a: [
        ESP32,
        `
#include <WiFi.h>
#include <WiFiUdp.h>
WiFiServer server(5000); WiFiUDP Udp; char packetBuffer[255];
void setup() { Serial.begin(115200); WiFi.softAP("Kart", "12345678"); server.begin(); Udp.begin(4210); }
void loop() {
  WiFiClient c = server.available();
  if (c) { String s = c.readStringUntil('\\n'); s.trim(); Serial.println("got " + s); c.println("echo " + s); c.stop(); }
  int n = Udp.parsePacket();
  if (n) {
    int len = Udp.read(packetBuffer, 255); if (len > 0) packetBuffer[len] = 0;
    Serial.printf("udp %d %s %s\\n", n, packetBuffer, Udp.remoteIP().toString().c_str());
    Udp.beginPacket(Udp.remoteIP(), Udp.remotePort()); Udp.print("ok"); Udp.endPacket();
  }
}`,
      ],
      b: [
        ESP8266,
        `
#include <ESP8266WiFi.h>
#include <WiFiUdp.h>
WiFiUDP Udp;
void setup() {
  Serial.begin(115200); WiFi.mode(WIFI_STA); WiFi.begin("Kart", "12345678"); while (WiFi.status() != WL_CONNECTED) delay(100);
  Serial.println(WiFi.localIP());
  WiFiClient client;
  if (!client.connect("192.168.4.1", 5000)) { Serial.println("connection failed"); return; }
  client.println("hello");
  while (client.connected() || client.available()) { if (client.available()) { String line = client.readStringUntil('\\n'); line.trim(); Serial.println(line); } }
  client.stop();
  Udp.begin(2390); Udp.beginPacket("192.168.4.1", 4210); Udp.write("ping"); Udp.endPacket(); delay(100);
  if (Udp.parsePacket()) Serial.println(Udp.readString());
  WiFiClient other; Serial.println(other.connect("192.168.4.1", 5001));
}
void loop() {}`,
      ],
    });
    d.run(5);
    expect(d.lines('a')).toEqual(['got hello', 'udp 4 ping 192.168.4.2']);
    expect(d.lines('b')).toEqual(['192.168.4.2', 'echo hello', 'ok', '0']);
  });

  test('MQTT over the broker that this lab plays', () => {
    const source = (header: string, id: string) => `
#include <${header}>
#include <PubSubClient.h>
WiFiClient espClient;
PubSubClient client(espClient);
void callback(char* topic, byte* payload, unsigned int length) {
  Serial.print(topic); Serial.print("=");
  for (unsigned int i = 0; i < length; i++) Serial.print((char)payload[i]);
  Serial.println();
}
void reconnect() {
  while (!client.connected()) {
    if (client.connect("${id}")) { client.publish("room/${id}", "here", true); client.subscribe("room/#"); }
    else { Serial.print(client.state()); delay(5000); }
  }
}
void setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); client.setServer("broker.example.com", 1883); client.setCallback(callback); }
void loop() { if (!client.connected()) reconnect(); client.loop(); }`;
    const d = put({ a: [ESP32, source('WiFi.h', 'a')], b: [ESP8266, source('ESP8266WiFi.h', 'b')] });
    d.run(4);
    d.net.broker.post('', { topic: 'room/lamp', words: '1', kept: false }, d.now());
    d.run(0.2);
    for (const uid of ['a', 'b']) {
      expect(d.lines(uid)).toEqual(expect.arrayContaining(['room/a=here', 'room/b=here', 'room/lamp=1']));
      expect(d.notes(uid)).toContain('broker.example.com');
    }
    expect(d.net.broker.topics.get('room/lamp')).toMatchObject({ words: '1', from: '' });
  });
});

describe('time and JSON', () => {
  test('the clock of the computer over NTP', () => {
    const d = put({
      u: [
        ESP32,
        `
#include <WiFi.h>
#include "time.h"
void setup() {
  Serial.begin(115200);
  struct tm timeinfo;
  WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100);
  configTime(3 * 3600, 0, "pool.ntp.org");
  if (!getLocalTime(&timeinfo)) { Serial.println("Failed to obtain time"); return; }
  Serial.println(&timeinfo, "%A, %B %d %Y %H:%M");
  char hour[3]; strftime(hour, 3, "%H", &timeinfo); Serial.println(hour);
  Serial.println(timeinfo.tm_year + 1900);
}
void loop() {}`,
      ],
    });
    // 24 March 2026, 21:15 in Greenwich: the next day in Istanbul.
    d.net.clock = () => Date.UTC(2026, 2, 24, 21, 15) / 1000;
    d.run(5);
    expect(d.lines()).toEqual(['Wednesday, March 25 2026 00:15', '00', '2026']);
  });
  test('without a network there is no time', () => {
    const d = put({ u: [ESP32, '#include <WiFi.h>\n#include "time.h"\nvoid setup() { Serial.begin(115200); configTime(0, 0, "pool.ntp.org"); struct tm t; Serial.println(getLocalTime(&t, 1000)); }\nvoid loop() {}'] });
    d.run(2);
    expect(d.lines()).toEqual(['0']);
  });
  test('ArduinoJson writes and reads', () => {
    const d = put({
      u: [
        ESP32,
        `
#include <ArduinoJson.h>
void setup() {
  Serial.begin(115200);
  JsonDocument doc;
  doc["sensor"] = "gps"; doc["ok"] = true; doc["t"] = 23.4f;
  JsonArray data = doc["data"].to<JsonArray>(); data.add(48.75608); data.add("x");
  doc["a"]["b"] = 5;
  serializeJson(doc, Serial); Serial.println();
  StaticJsonDocument<200> in;
  const char* text = "{\\"sensor\\":\\"gps\\",\\"list\\":[{\\"n\\":1},{\\"n\\":2}],\\"tr\\":\\"\\\\u015fey\\"}";
  DeserializationError error = deserializeJson(in, text);
  if (error) { Serial.println(error.f_str()); return; }
  const char* sensor = in["sensor"]; Serial.println(sensor);
  for (JsonObject one : in["list"].as<JsonArray>()) { int n = one["n"]; Serial.print(n); }
  Serial.println();
  int missing = in["nope"] | 42; Serial.println(missing);
  Serial.println(in["tr"].as<String>());
  if (in.containsKey("list") && !in["x"].is<int>()) Serial.println("yes");
  DynamicJsonDocument bad(1024); Serial.println(deserializeJson(bad, "{\\"a\\":").c_str());
}
void loop() {}`,
      ],
    });
    d.run(0.5);
    expect(d.lines()).toEqual(['{"sensor":"gps","ok":true,"t":23.4,"data":[48.75608,"x"],"a":{"b":5}}', 'gps', '12', '42', 'şey', 'yes', 'IncompleteInput']);
  });
});

describe('programs that people write', () => {
  const PORTAL = (first: string, server: string) => `
#include <${first}>
#include <DNSServer.h>
#include <${server}.h>
const byte DNS_PORT = 53;
IPAddress apIP(172, 217, 28, 1);
DNSServer dnsServer;
${server} webServer(80);
void setup() {
  WiFi.mode(WIFI_AP);
  WiFi.softAPConfig(apIP, apIP, IPAddress(255, 255, 255, 0));
  WiFi.softAP("Portal");
  dnsServer.start(DNS_PORT, "*", apIP);
  webServer.onNotFound([]() { webServer.send(200, "text/html", "<h1>Hello World!</h1>"); });
  webServer.begin();
}
void loop() { dnsServer.processNextRequest(); webServer.handleClient(); }`;
  test.each([
    [ESP32, 'WiFi.h', 'WebServer'],
    [ESP8266, 'ESP8266WiFi.h', 'ESP8266WebServer'],
  ])('DNSServer answers for every name: %s', (board, first, server) => {
    const d = put({ u: [board, PORTAL(first, server)] });
    d.run(0.5);
    d.join('Portal', '');
    expect(d.ask('http://www.example.com/anything')).toMatchObject({ status: 200, body: '<h1>Hello World!</h1>' });
  });
  test('WiFiManager asks for the network and remembers it', () => {
    const d = put({
      u: [
        ESP32,
        `
#include <WiFiManager.h>
WiFiManagerParameter server("server", "mqtt server", "192.168.1.2", 40);
void configModeCallback(WiFiManager *wm) { Serial.print("portal "); Serial.println(wm->getConfigPortalSSID()); }
void setup() {
  Serial.begin(115200);
  WiFiManager wm;
  wm.setAPCallback(configModeCallback);
  wm.addParameter(&server);
  bool ok = wm.autoConnect("AutoConnectAP", "password");
  Serial.println(ok ? "connected" : "failed");
  Serial.println(server.getValue());
  delay(500);
  ESP.restart();
}
void loop() {}`,
      ],
    });
    d.run(1);
    d.join('AutoConnectAP', 'password');
    expect(d.ask('http://192.168.4.1/').body).toContain('mqtt server');
    const save = (password: string) => d.ask('http://192.168.4.1/wifisave', { method: 'POST', body: `s=Coff-WiFi&p=${password}&server=10.0.0.1`, headers: FORM });
    expect(save('wrong-one').status).toBe(200);
    d.run(5);
    expect(d.lines()).toEqual(['portal AutoConnectAP']);
    expect(save(HOME_PASSWORD).status).toBe(200);
    d.run(6);
    // After the restart the board still knows the network, but not the parameter: that is up to the program.
    expect(d.lines().slice(0, 5)).toEqual(['portal AutoConnectAP', 'connected', '10.0.0.1', 'connected', '192.168.1.2']);
  });
  test('Arduino_JSON', () => {
    const d = put({
      u: [
        'arduino/uno-r3',
        `
#include <Arduino_JSON.h>
void setup() {
  Serial.begin(9600);
  JSONVar in = JSON.parse("{\\"result\\":true,\\"count\\":42,\\"foo\\":\\"bar\\"}");
  if (JSON.typeof(in) == "undefined") { Serial.println("Parsing input failed!"); return; }
  if (in.hasOwnProperty("count")) Serial.println((int) in["count"] + 1);
  Serial.println((const char*) in["foo"]);
  JSONVar out; out["hello"] = "world"; out["t"] = 21.5; out["list"][1] = true;
  Serial.println(JSON.stringify(out));
  JSONVar keys = in.keys();
  for (int i = 0; i < keys.length(); i++) { Serial.print(JSON.typeof(in[keys[i]])); Serial.print(' '); }
  Serial.println(JSON.typeof(JSON.parse("{oops")));
}
void loop() {}`,
      ],
    });
    d.run(1);
    expect(d.lines()).toEqual(['43', 'bar', '{"hello":"world","t":21.5,"list":[null,true]}', 'boolean number string undefined']);
  });
  test('the names that version 3 of the ESP32 core gave to the network classes', () => {
    const d = put({
      u: [
        ESP32,
        `
#include <WiFi.h>
NetworkServer server(80);
void setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(100); server.begin(); }
void loop() {
  NetworkClient client = server.accept();
  if (client) {
    String line = "";
    while (client.connected()) {
      if (client.available()) {
        char c = client.read();
        if (c == '\\n') { if (line.length() == 0) { client.println("HTTP/1.1 200 OK"); client.println("Content-type:text/html"); client.println(); client.print("lamp"); break; } line = ""; }
        else if (c != '\\r') line += c;
        if (line.endsWith("GET /H")) Serial.println("on");
      }
    }
    client.stop();
  }
}`,
      ],
    });
    d.run(4);
    d.join();
    expect(d.ask('http://192.168.1.100/H')).toMatchObject({ status: 200, body: 'lamp' });
    expect(d.lines()).toEqual(['on']);
  });
  test('file names with Turkish letters stay readable in notes', () => {
    const d = put({ u: [ESP32, '#include <LittleFS.h>\nvoid setup() { LittleFS.begin(true); File f = LittleFS.open("/klasör/şey.txt", "w"); }\nvoid loop() {}'] });
    d.run(0.5);
    expect(d.notes()).toContain('/klasör/şey.txt');
  });
  test('a library for another board says which one to use', () => {
    const include = (name: string) => `#include <${name}>\nvoid setup() {}\nvoid loop() {}`;
    expect(errorOf('arduino/uno-r3', include('esp_now.h'))).toMatch(/no WiFi/);
    expect(errorOf(ESP8266, include('esp_now.h'))).toMatch(/"espnow.h"/);
    expect(errorOf('raspberry-pi/pico', include('WiFiManager.h'))).toMatch(/ESP32 or ESP8266/);
  });
});
