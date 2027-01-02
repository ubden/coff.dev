import { able, one } from './classes.ts';
import { any, more, never, number, pick, pickOr, table, words } from './kind.ts';
import type { Blank, Choice, Kind } from './types.ts';

/** The WiFi, pages that the board shows itself, pages that it reads, and messages through a broker. */

const ESP = ['esp32', 'esp8266'];
const WIFI = { chips: ['esp32', 'esp8266', 'rp2040', 'other'] } as const;
const net = words('Coff-WiFi', 'Coff-WiFi');
const secret = words('12345678', '12345678');
const server = one(able('handleClient'));
const page = one(['HTTPClient']);
const client = one(able('connect', 'stop', 'connected'));
const broker = one(['PubSubClient']);
const path = words('/', '/');
/** What the Bluetooth library hands out, all of it reached through `->`. */
const near = (...what: string[]): Blank => one(what.flatMap((w) => [`BLE${w}`, `NimBLE${w}`]));
const handler: Blank = { is: 'name', of: ['function'], takes: 0, first: { tr: 'sayfa', en: 'showPage' }, make: { arduino: 'void $name() {\n}' } };
const listener: Blank = { is: 'name', of: ['function'], takes: 3, first: { tr: 'haberGeldi', en: 'newsCame' }, make: { arduino: 'void $name(char* topic, byte* data, unsigned int length) {\n}' } };
const SERVERS: readonly Choice[] = ['WebServer', 'ESP8266WebServer', 'AsyncWebServer'].map((t) => ({ code: t, say: { tr: t, en: t } }));

export const NET: readonly Kind[] = table('net', [
  ['wifi-begin', 'WiFi.begin($net, $secret);', '{net} adlı WiFi ağına bağlan, parola {secret}', 'connect to the WiFi {net} with the password {secret}', { net, secret }, WIFI],
  ['wifi-begin-open', 'WiFi.begin($net);', '{net} adlı parolasız WiFi ağına bağlan', 'connect to the open WiFi {net}', { net }, { ...WIFI, ...more }],
  ['wifi-there', 'WiFi.status() == WL_CONNECTED', 'WiFi bağlı', 'the WiFi is connected', undefined, { ...WIFI, gives: 'truth' }],
  ['wifi-gone', 'WiFi.status() != WL_CONNECTED', 'WiFi bağlı değil', 'the WiFi is not connected', undefined, { ...WIFI, gives: 'truth' }],
  ['wifi-status', 'WiFi.status()', 'WiFi durumu', 'state of the WiFi', undefined, { ...WIFI, ...more }],
  ['wifi-mode', 'WiFi.mode($mode);', 'WiFi işi: {mode}', 'job of the WiFi: {mode}', { mode: pickOr('WIFI_STA: bir ağa bağlan | join a network', 'WIFI_AP: kendi ağını kur | make its own network', 'WIFI_AP_STA: ikisi birden | both', 'WIFI_OFF: kapalı | off') }, { chips: ESP, ...more }],
  ['wifi-own', 'WiFi.softAP($net, $secret);', '{net} adında kendi WiFi ağını kur, parola {secret}', 'make a WiFi of its own called {net} with the password {secret}', { net, secret }, { chips: ESP }],
  ['wifi-own-open', 'WiFi.softAP($net);', '{net} adında kendi parolasız WiFi ağını kur', 'make an open WiFi of its own called {net}', { net }, { chips: ESP, ...more }],
  ['wifi-address', 'WiFi.$whose()', '{whose} ağ adresi (IP)', 'network address (IP) of {whose}', { whose: pick('localIP: kartın | the board', 'softAPIP: kartın kendi ağındaki | the board in its own network') }, { ...WIFI }],
  ['wifi-guests', 'WiFi.softAPgetStationNum()', 'kartın ağına bağlanan cihaz sayısı', 'number of devices in the WiFi of the board', undefined, { chips: ESP, gives: 'number', ...more }],
  ['wifi-scan', 'WiFi.scanNetworks()', 'çevrede bulunan WiFi ağı sayısı', 'number of WiFi networks around', undefined, { ...WIFI, gives: 'number', ...more }],
  ['wifi-name', ['WiFi.SSID()'], 'bağlı olunan ağın adı', 'name of the WiFi', undefined, { ...WIFI, gives: 'text', ...more }],
  ['wifi-name-of', 'WiFi.SSID($i)', 'bulunan {i}. ağın adı (ilki 0)', 'name of found network {i} (the first is 0)', { i: number('0') }, { ...WIFI, gives: 'text', ...more }],
  ['wifi-strength', 'WiFi.RSSI()', 'WiFi sinyali (dBm, 0 en güçlü)', 'strength of the WiFi (dBm, 0 is the best)', undefined, { ...WIFI, gives: 'number', ...more }],
  ['wifi-strength-of', 'WiFi.RSSI($i)', 'bulunan {i}. ağın sinyali (ilki 0)', 'strength of found network {i} (the first is 0)', { i: number('0') }, { ...WIFI, gives: 'number', ...more }],
  ['wifi-mac', 'WiFi.macAddress()', 'kartın MAC adresi', 'MAC address of the board', undefined, { ...WIFI, gives: 'text', ...more }],
  ['wifi-leave', 'WiFi.disconnect();', 'WiFi ağından ayrıl', 'leave the WiFi', undefined, { ...WIFI, ...more }],
  ['wifi-sleep', 'WiFi.setSleep($on);', 'WiFi arada uyusun: {on}', 'let the WiFi sleep in between: {on}', { on: pickOr('false: hayır | no', 'true: evet | yes') }, { chips: ESP, ...more }],

  ['server-new', '$type $name($port);', '{name} adında web sunucusu ({type}), kapı numarası {port}', 'web server {name} ({type}) on port {port}', { type: { is: 'choice', of: SERVERS }, name: { is: 'new', first: { tr: 'sunucu', en: 'server' } }, port: number('80') }, never],
  ['server-on', ['$server.on($path, []() { ... });', '$server.on($path, HTTP_GET, []() { ... });'], '{server}: {path} sayfası açılınca', '{server}: when the page {path} is opened', { server, path }],
  ['server-on-post', '$server.on($path, HTTP_POST, []() { ... });', '{server}: {path} adresine bilgi gelince', '{server}: when something is sent to {path}', { server, path }, more],
  ['server-run', ['$server.on($path, $name);', '$server.on($path, HTTP_GET, $name);'], '{server}: {path} sayfası açılınca {name} çalışsın', '{server}: run {name} when the page {path} is opened', { server, path, name: handler }, more],
  ['server-lost', '$server.onNotFound([]() { ... });', '{server}: başka bir sayfa istenince', '{server}: when any other page is asked for', { server }, more],
  ['server-send', '$server.send($code, $type, $text);', '{server}: yanıt yolla: {text} (tür {type}, kod {code})', '{server}: answer {text} (type {type}, code {code})', { server, text: words('Merhaba', 'Hello'), type: pickOr('"text/html": sayfa | page', '"text/plain": düz yazı | plain text', '"application/json": JSON | JSON'), code: number('200') }],
  ['server-send-code', '$server.send($code);', '{server}: yalnız {code} koduyla yanıt ver', '{server}: answer with the code {code} only', { server, code: number('204') }, more],
  ['server-header', '$server.sendHeader($name, $value);', '{server}: yanıta başlık ekle, {name}: {value}', '{server}: add the header {name}: {value}', { server, name: words('Location', 'Location'), value: path }, more],
  ['server-word', '$server.arg($name)', '{server}: adresteki {name} değeri', '{server}: value of {name} in the address', { server, name: words('deger', 'value') }, { gives: 'text' }],
  ['server-has', '$server.hasArg($name)', '{server}: adreste {name} var', '{server}: the address has {name}', { server, name: words('deger', 'value') }, { gives: 'truth', ...more }],
  ['server-work', '$server.handleClient();', '{server}: gelen istekleri yanıtla', '{server}: answer what is asked', { server }],

  ['page-begin', '$page.begin($url);', '{page}: {url} adresini aç', '{page}: open the address {url}', { page, url: words('http://example.com/', 'http://example.com/') }],
  ['page-begin-by', '$page.begin($client, $url);', '{page}: {client} ile {url} adresini aç', '{page}: open the address {url} through {client}', { page, client: any('client'), url: words('http://example.com/', 'http://example.com/') }, never],
  ['page-get', '$page.GET()', '{page}: sayfayı isteyince gelen kod (200: tamam)', '{page}: code that comes for the page (200: fine)', { page }, { gives: 'number' }],
  ['page-post', '$page.POST($text)', '{page}: {text} yollayınca gelen kod (200: tamam)', '{page}: code that comes after sending {text} (200: fine)', { page, text: words('a=1', 'a=1') }, { gives: 'number', ...more }],
  ['page-text', '$page.getString()', '{page}: gelen yazı', '{page}: text that came', { page }, { gives: 'text' }],
  ['page-header', '$page.addHeader($name, $value);', '{page}: isteğe başlık ekle, {name}: {value}', '{page}: add the header {name}: {value}', { page, name: words('Content-Type', 'Content-Type'), value: words('text/plain', 'text/plain') }, more],
  ['page-end', '$page.end();', '{page}: kapat', '{page}: close it', { page }],

  ['client-connect', '$client.connect($host, $port)', '{client}: {host} ile bağlantı kuruldu (kapı {port})', '{client}: connected to {host} (port {port})', { client, host: words('example.com', 'example.com'), port: number('80') }, { gives: 'truth', ...more }],
  ['client-connected', '$client.connected()', '{client}: bağlı', '{client}: connected', { client }, { gives: 'truth', ...more }],
  ['client-stop', '$client.stop();', '{client}: bağlantıyı kapat', '{client}: close the connection', { client }, more],

  ['broker-set', '$broker.setServer($host, $port);', '{broker}: haber sunucusu {host} olsun (kapı {port})', '{broker}: use the message server {host} (port {port})', { broker, host: words('test.mosquitto.org', 'test.mosquitto.org'), port: number('1883') }],
  ['broker-connect', '$broker.connect($name);', '{broker}: {name} adıyla bağlan', '{broker}: connect as {name}', { broker, name: words('coff', 'coff') }],
  ['broker-connecting', '$broker.connect($name)', '{broker}: {name} adıyla bağlanabildi', '{broker}: could connect as {name}', { broker, name: words('coff', 'coff') }, { gives: 'truth', ...more }],
  ['broker-connected', '$broker.connected()', '{broker}: bağlı', '{broker}: connected', { broker }, { gives: 'truth' }],
  ['broker-send', ['$broker.publish($topic, $text);'], '{broker}: {topic} konusuna {text} yolla', '{broker}: send {text} to the topic {topic}', { broker, topic: words('ev/isik', 'home/light'), text: words('1', '1') }],
  ['broker-hear', '$broker.subscribe($topic);', '{broker}: {topic} konusunu dinle', '{broker}: listen to the topic {topic}', { broker, topic: words('ev/isik', 'home/light') }],
  ['broker-when', '$broker.setCallback($name);', '{broker}: haber gelince {name} çalışsın', '{broker}: run {name} when a message comes', { broker, name: listener }, more],
  ['broker-work', '$broker.loop();', '{broker}: gelen haberlere bak', '{broker}: look for messages', { broker }],

  ['near-begin', 'BLEDevice::init($name);', 'Bluetooth aç, kartın adı {name} olsun', 'switch Bluetooth on and call the board {name}', { name: words('Coff', 'Coff') }, { chips: ['esp32'], ...more }],
  ['near-server', 'BLEDevice::createServer()', 'yeni Bluetooth sunucusu', 'new Bluetooth server', undefined, { chips: ['esp32'], ...never }],
  ['near-show', 'BLEDevice::startAdvertising();', 'kart Bluetooth listelerinde görünsün', 'let the board show up in Bluetooth lists', undefined, { chips: ['esp32'], ...more }],
  ['near-service', '$what->createService($id)', '{what} için {id} numaralı yeni hizmet', 'new service {id} of {what}', { what: near('Server'), id: words('180F', '180F') }, never],
  ['near-value', '$what->createCharacteristic($id, $how)', '{what} için {id} numaralı yeni değer ({how})', 'new value {id} of {what} ({how})', { what: near('Service'), id: words('2A19', '2A19'), how: any('BLECharacteristic::PROPERTY_READ') }, never],
  ['near-set', '$what->setValue($value);', '{what} değerini {value} yap', 'set {what} to {value}', { what: near('Characteristic'), value: any('""') }, never],
  ['near-set-bytes', '$what->setValue($value, $count);', '{what} değerini {value} baytları yap ({count} bayt)', 'set {what} to the {count} bytes of {value}', { what: near('Characteristic'), value: any('0'), count: number('1') }, never],
  ['near-tell', '$what->notify();', '{what} değişti diye haber ver', 'tell that {what} has changed', { what: near('Characteristic') }, never],
  ['near-start', '$what->start();', '{what} başlasın', 'start {what}', { what: near('Service', 'Advertising', 'Server') }, never],

  ['clock-net', 'configTime($zone, $summer, $server);', 'saati internetten al: {server}, saat farkı {zone} s, yaz saati {summer} s', 'take the time from the internet: {server}, time zone {zone} s, summer time {summer} s', { zone: number('10800'), summer: number('0'), server: words('pool.ntp.org', 'pool.ntp.org') }, { chips: ESP, needs: { arduino: { include: ['time.h'] } }, ...more }],
  ['name-net', 'MDNS.begin($name);', 'karta ağda {name}.local adını ver', 'call the board {name}.local in the network', { name: words('coff', 'coff') }, { chips: ESP, ...more }],
]);
