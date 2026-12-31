import { charsText } from '../compile.ts';
import { takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { AccessPoint, HOME_NAME, HOME_PASSWORD, type Standing } from '../net.ts';
import { chars, clock, hasWifi, hostOf, Ip, poll, rightHeader, tell, until } from './net-base.ts';
import { background, forget } from './tools-help.ts';

type Family = Machine['world']['chip']['family'];

/** What status() says, as the header files of each core number it. */
const STATUS: Record<Standing, number> = { idle: 0, trying: 6, joined: 3, missing: 1, refused: 4, lost: 5 };
const STATUS_ESP8266: Record<Standing, number> = { idle: 0, trying: 7, joined: 3, missing: 1, refused: 6, lost: 7 };
const NO_SHIELD = 255;
/** The ESP32 says this before WiFi.begin or WiFi.mode has switched the radio on. */
const STOPPED = 254;

/** What happens to the radio, with the numbers of the ESP32. */
const EVENT = { start: 110, connected: 112, disconnected: 113, ip: 115, apStart: 130, apStop: 131, apJoined: 132, apLeft: 133 };
/** Why there is no connection, with the numbers of the ESP32 and ESP8266. */
const REASON: Partial<Record<Standing, number>> = { missing: 201, refused: 15, lost: 200 };

/** What a program has told its radio. */
class Radio {
  mode = 0;
  name = '';
  password = '';
  hostname: string | undefined;
  readonly listeners: { run: unknown; event: number }[] = [];
  /** The ones of the ESP8266: each asks for one thing. */
  readonly old: { run: unknown; what: 'ip' | 'lost' }[] = [];
  /** What the last search has found. Undefined: there was none. */
  found: { point: AccessPoint; rssi: number }[] | undefined;
  looking: number | undefined;
  guests = 0;
}
const radios = new WeakMap<Machine, Radio>();
const radio = (m: Machine): Radio => {
  let r = radios.get(m);
  if (!r) radios.set(m, (r = new Radio()));
  return r;
};
const family = (m: Machine): Family => m.world.chip.family;
const isEsp = (m: Machine): boolean => family(m) === 'esp32' || family(m) === 'esp8266';

/** How strong a network comes in: the one at home from the next room, the boards from the same desk. */
const strength = (m: Machine, point: AccessPoint): number => Math.round((point.host ? -34 : -52) + (m.world.chance() - 0.5) * 6);

/** Tells the functions that want to know. */
function happened(m: Machine, event: number, reason = 0): void {
  const r = radio(m);
  const ip = hostOf(m).link?.ip ?? '';
  for (const { run, event: only } of r.listeners) if (only < 0 || only === event) tell(m, run, event, [[reason], [[[Ip.of(ip).number]]]]);
  for (const { run, what } of r.old) {
    if (what === 'ip' && event === EVENT.ip) tell(m, run, [Ip.of(ip), new Ip(255, 255, 255, 0), Ip.of(hostOf(m).link!.to.gateway)]);
    if (what === 'lost' && event === EVENT.disconnected) tell(m, run, [r.name, reason]);
  }
}

/** The network says how the wish of the program ended. */
function heard(m: Machine, how: Standing): void {
  const r = radio(m);
  const { world } = m;
  if (how === 'joined') {
    const link = hostOf(m).link!;
    if (link.to.like) world.note('adopted', `Bu laboratuvarın ev ağı, programın çalışsın diye "${r.name}" adını da kabul etti. Gerçek kartta yakında gerçekten bu adda bir ağ olmalı ve parolası da doğru yazılmalı.`, `The home network of this lab also took the name "${r.name}", so that your program runs. With a real board there has to be a network with this name nearby, and the password has to be right.`);
    const base = link.to.gateway.replace(/\d+$/, '');
    if (!link.ip.startsWith(base)) world.note('config', `${link.ip} adresi bu ağa uymuyor, karta kimse ulaşamaz. Buradaki adresler ${base}2 ile ${base}254 arasındadır.`, `The address ${link.ip} does not belong to this network, so nobody can reach the board. The addresses here go from ${base}2 to ${base}254.`);
    happened(m, EVENT.connected);
    happened(m, EVENT.ip);
    if (r.looking !== undefined) forget(m, r.looking);
    r.looking = undefined;
    return;
  }
  const near = world.net.points().find((p) => p.name.toLowerCase() === r.name.toLowerCase());
  if (how === 'missing' && near) world.note(`missing ${r.name}`, `"${r.name}" bulunamadı, ama "${near.name}" var. Büyük ve küçük harfler ağ adında farklıdır.`, `"${r.name}" was not found, but there is "${near.name}". Capital and small letters are different in the name of a network.`);
  else if (how === 'missing') world.note(`missing ${r.name}`, `"${r.name}" adında bir ağ burada yok. Bu laboratuvar evindeki gerçek ağı bilmez. Burada ev ağının adı "${HOME_NAME}", parolası "${HOME_PASSWORD}". Gerçek karta yüklerken kendi ağının adını yaz.`, `There is no network called "${r.name}" here. This lab does not know the real one in your home. Here the home network is called "${HOME_NAME}" and its password is "${HOME_PASSWORD}". Write the name of your own network when you load the program onto a real board.`);
  else if (how === 'refused' && near && near.guests.size >= near.most) world.note('full', `"${r.name}" ağında yer kalmadı: en çok ${near.most} cihaz girebilir.`, `There is no room left in the network "${r.name}": it takes ${near.most} devices.`);
  else if (how === 'refused') world.note('password', near?.host ? `"${r.name}" ağının parolası yanlış. Ağı açan kartın programındaki parolayı yaz.` : `"${r.name}" ağının parolası yanlış. Burada parola "${near?.password ?? HOME_PASSWORD}".`, near?.host ? `The password for the network "${r.name}" is wrong. Write the one from the program of the board that opens it.` : `The password for the network "${r.name}" is wrong. Here it is "${near?.password ?? HOME_PASSWORD}".`);
  happened(m, EVENT.disconnected, REASON[how] ?? 8);
  if (how === 'lost') keepLooking(m);
}

/** Lets the network catch up, and tells who joined the network of this board. */
function stir(m: Machine): void {
  const r = radio(m);
  m.world.net.tend(clock(m));
  const guests = hostOf(m).own?.guests.size ?? 0;
  if (guests !== r.guests) happened(m, guests > r.guests ? EVENT.apJoined : EVENT.apLeft);
  r.guests = guests;
}
/** Somebody wants to hear about it at once, so the program looks while it does something else. */
function keepLooking(m: Machine): void {
  const r = radio(m);
  const host = hostOf(m);
  if (r.looking === undefined && host.wish && !host.link && (r.listeners.length || r.old.length)) r.looking = background(m, () => m.world.net.tend(clock(m)));
}

const statusOf = (m: Machine): number => {
  if (!hasWifi(m)) return NO_SHIELD;
  stir(m);
  const how = m.world.net.standing(hostOf(m), clock(m));
  if (how === 'idle' && family(m) === 'esp32') return radio(m).mode & 1 ? STATUS.trying : STOPPED;
  return (family(m) === 'esp8266' ? STATUS_ESP8266 : STATUS)[how];
};

/** Starts to join a network. That takes between one and three seconds, as at home. */
export function begin(m: Machine, name: string, password: string): number {
  takes(m, 2000, 1000);
  if (!hasWifi(m)) return NO_SHIELD;
  const { net } = m.world;
  const [r, host, now] = [radio(m), hostOf(m), clock(m)];
  net.tend(now);
  if (!(r.mode & 1)) r.mode |= 1;
  [r.name, r.password] = [name, password];
  if (host.link && host.link.to.name === name && host.link.to.password === password && family(m) === 'esp8266') return STATUS.joined;
  host.told = (how) => heard(m, how);
  net.joins(host, name, password, now, 1 + 2 * m.world.chance());
  happened(m, EVENT.start);
  keepLooking(m);
  // The cores of the other boards wait right here until it is decided.
  if (!isEsp(m)) return poll(m, () => (net.standing(host, clock(m)) === 'trying' ? undefined : statusOf(m)));
  return family(m) === 'esp32' ? STATUS.trying : STATUS_ESP8266.trying;
}

export function openOwn(m: Machine, name: string, password: string, channel = 1, hidden = 0, most = 4): number {
  takes(m, 2000, 1000);
  if (!hasWifi(m)) return 0;
  if (!name || name.length > 32) {
    m.world.note('ap name', 'Ağ adı 1 ile 32 harf arasında olmalı.', 'The name of a network has 1 to 32 letters.');
    return 0;
  }
  if (password && password.length < 8) {
    m.world.note('ap password', `"${password}" parolası çok kısa, bu yüzden ağ açılmadı. Parola en az 8 harf olmalı. Parolasız ağ için yalnız adı yaz.`, `The password "${password}" is too short, so the network did not open. It needs at least 8 letters. For a network without one write only the name.`);
    return 0;
  }
  const [r, host, now] = [radio(m), hostOf(m), clock(m)];
  if (!(r.mode & 2)) r.mode |= 2;
  const gateway = gateways.get(m) ?? (family(m) === 'rp2040' ? '192.168.42.1' : '192.168.4.1');
  m.world.net.opens(host, new AccessPoint(name, password, { channel, gateway, host, hidden: hidden !== 0, most }), now);
  r.guests = 0;
  happened(m, EVENT.apStart);
  return 1;
}
const gateways = new WeakMap<Machine, string>();

function leave(m: Machine, off = 0): number {
  const r = radio(m);
  const was = hostOf(m).link;
  m.world.net.parts(hostOf(m));
  if (off) setMode(m, r.mode & 2);
  if (was) happened(m, EVENT.disconnected, 8);
  return 1;
}
export function setMode(m: Machine, mode: number): number {
  if (!hasWifi(m)) return 0;
  const { net } = m.world;
  radio(m).mode = mode;
  hostOf(m);
  if (!(mode & 1)) net.parts(hostOf(m));
  if (!(mode & 2)) net.shuts(hostOf(m), clock(m));
  return 1;
}
const again = (m: Machine): number => {
  const r = radio(m);
  if (!r.name) return 0;
  begin(m, r.name, r.password);
  return 1;
};

/** Looks for networks on all channels. That takes about two seconds. */
function scan(m: Machine, asynchronous: number): number {
  if (!hasWifi(m)) return 0;
  const r = radio(m);
  r.found = undefined;
  if (!(r.mode & 1)) r.mode |= 1;
  const look = () => {
    m.world.net.tend(clock(m));
    r.found = m.world.net.points().filter((p) => p.host !== hostOf(m) && !p.hidden).map((point) => ({ point, rssi: strength(m, point) })).sort((a, b) => b.rssi - a.rssi);
    return r.found.length;
  };
  if (asynchronous) {
    scans.set(m, { at: clock(m) + SCAN, look });
    return -1;
  }
  return until(m, clock(m) + SCAN, look);
}
const SCAN = 2.2;
const scans = new WeakMap<Machine, { at: number; look: () => number }>();
const scanned = (m: Machine): number => {
  const s = scans.get(m);
  if (s && clock(m) >= s.at) {
    scans.delete(m);
    s.look();
  }
  return s && scans.has(m) ? -1 : (radio(m).found?.length ?? -2);
};
const seen = (m: Machine, i: number) => {
  scanned(m);
  return radio(m).found?.[i];
};

const macBytes = (m: Machine): number[] => hostOf(m).mac.split(':').map((x) => parseInt(x, 16));
/** The network of its own has a number that is one higher. */
const ownMac = (m: Machine): string => macBytes(m).map((b, i) => (i === 5 ? (b + 1) & 255 : b).toString(16).padStart(2, '0').toUpperCase()).join(':');
const HOME_MAC = '5A:1C:0F:00:01:00';
const macOf = (m: Machine, p: AccessPoint | undefined): string => (!p ? '' : p.host ? (p.host === hostOf(m) ? ownMac(m) : p.host.mac) : HOME_MAC);

const lock = (m: Machine, p: AccessPoint | undefined): number => (family(m) === 'esp32' ? (p?.password ? 3 : 0) : p?.password ? 4 : 7);
const fixed = (m: Machine, ip: Ip, gateway: Ip): number => {
  const host = hostOf(m);
  host.fixed = ip.number ? ip.toText() : undefined;
  if (gateway.number && ip.number && gateway.parts.slice(0, 3).join() !== ip.parts.slice(0, 3).join()) m.world.note('config order', 'WiFi.config sırası: kendi adresi, ağ geçidi, alt ağ maskesi. İlk iki adres aynı ağdan olmalı.', 'The order for WiFi.config is: its own address, the gateway, the subnet mask. The first two belong to the same network.');
  return 1;
};
const address = (m: Machine): Ip => {
  stir(m);
  const { link, wish } = hostOf(m);
  if (!link && wish?.standing === 'trying') m.world.note('early ip', 'Adres soruldu ama kart daha ağa girmedi, bu yüzden 0.0.0.0 çıkar. Önce WL_CONNECTED olmasını bekle.', 'The program asked for the address before the board had joined, so it is 0.0.0.0. Wait for WL_CONNECTED first.');
  return Ip.of(link?.ip ?? '');
};
const rename = (m: Machine, name: string): number => {
  hostOf(m).name = radio(m).hostname = name;
  return 1;
};

const METHODS: Functions = {
  'int begin(text name, text password = "")': (m: Machine, _w: unknown, name: string, password: string) => begin(m, name, password),
  'int begin(text name, text password, int channel)': (m: Machine, _w: unknown, name: string, password: string) => begin(m, name, password),
  'int begin()': (m: Machine) => {
    const r = radio(m);
    if (r.name) return begin(m, r.name, r.password);
    m.world.note('begin empty', `WiFi.begin(); boş yazılınca kart eskiden hatırladığı ağı arar, bu kart ise daha hiçbirini bilmiyor. WiFi.begin("${HOME_NAME}", "${HOME_PASSWORD}"); yaz.`, `With an empty WiFi.begin(); the board looks for a network that it remembers, but this one knows none yet. Write WiFi.begin("${HOME_NAME}", "${HOME_PASSWORD}");`);
    return STATUS.trying;
  },
  'uint8_t status()': (m: Machine) => (takes(m, 50, 5), statusOf(m)),
  'bool isConnected()': (m: Machine) => (takes(m, 50, 5), statusOf(m) === STATUS.joined),
  'uint8_t waitForConnectResult(unsigned long ms = 60000)': (m: Machine, _w: unknown, ms: number) => {
    const end = m.time + ms * 1000;
    return poll(m, () => (m.world.net.standing(hostOf(m), clock(m)) === 'trying' && m.time < end ? undefined : statusOf(m)));
  },
  'bool mode(int mode)': (m: Machine, _w: unknown, mode: number) => setMode(m, mode),
  'int getMode()': (m: Machine) => radio(m).mode,
  'bool disconnect(bool off = false, bool erase = false)': (m: Machine, _w: unknown, off: number) => leave(m, off),
  'bool reconnect()': again,
  'void end()': (m: Machine) => void setMode(m, 0),
  'IPAddress localIP()': address,
  'IPAddress gatewayIP()': (m: Machine) => Ip.of(hostOf(m).link?.to.gateway ?? ''),
  'IPAddress dnsIP(uint8_t number = 0)': (m: Machine) => Ip.of(hostOf(m).link?.to.gateway ?? ''),
  'IPAddress subnetMask()': (m: Machine) => (hostOf(m).link ? new Ip(255, 255, 255, 0) : new Ip()),
  'IPAddress broadcastIP()': (m: Machine) => Ip.of((hostOf(m).link?.ip ?? '').replace(/\d+$/, '255')),
  'String macAddress()': (m: Machine) => hostOf(m).mac,
  'uint8_t* macAddress(uint8_t* to)': (m: Machine, _w: unknown, to: Ref) => (macBytes(m).forEach((b, i) => (to.at[to.i + i] = b)), to),
  'String SSID()': (m: Machine) => (stir(m), hostOf(m).link?.to.name ?? ''),
  'String SSID(uint8_t number)': (m: Machine, _w: unknown, i: number) => seen(m, i)?.point.name ?? '',
  'String psk()': (m: Machine) => radio(m).password,
  'String BSSIDstr()': (m: Machine) => macOf(m, hostOf(m).link?.to),
  'String BSSIDstr(uint8_t number)': (m: Machine, _w: unknown, i: number) => macOf(m, seen(m, i)?.point),
  'int RSSI()': (m: Machine) => {
    stir(m);
    const { link } = hostOf(m);
    return link ? strength(m, link.to) : family(m) === 'esp8266' ? 31 : 0;
  },
  'int RSSI(uint8_t number)': (m: Machine, _w: unknown, i: number) => seen(m, i)?.rssi ?? 0,
  'int channel()': (m: Machine) => hostOf(m).link?.to.channel ?? hostOf(m).own?.channel ?? 1,
  'int channel(uint8_t number)': (m: Machine, _w: unknown, i: number) => seen(m, i)?.point.channel ?? 0,
  'int encryptionType(uint8_t number)': (m: Machine, _w: unknown, i: number) => lock(m, seen(m, i)?.point),
  'bool isHidden(uint8_t number)': () => 0,
  'int scanNetworks(bool async = false, bool hidden = false)': (m: Machine, _w: unknown, asynchronous: number) => scan(m, asynchronous),
  'int scanComplete()': scanned,
  'void scanDelete()': (m: Machine) => {
    radio(m).found = undefined;
    scans.delete(m);
  },
  'bool softAP(text name)': (m: Machine, _w: unknown, name: string) => openOwn(m, name, ''),
  'bool softAP(text name, const char* password, int channel = 1, int hidden = 0, int most = 4)': (m: Machine, _w: unknown, name: string, password: unknown, channel: number, hidden: number, most: number) => openOwn(m, name, password ? charsText(m, password) : '', channel, hidden, most),
  'bool softAP(text name, String password, int channel = 1, int hidden = 0, int most = 4)': (m: Machine, _w: unknown, name: string, password: string, channel: number, hidden: number, most: number) => openOwn(m, name, password, channel, hidden, most),
  'bool softAPConfig(IPAddress ip, IPAddress gateway, IPAddress mask)': (m: Machine, _w: unknown, ip: Ip) => {
    gateways.set(m, ip.toText());
    const own = hostOf(m).own;
    if (own) m.world.net.opens(hostOf(m), new AccessPoint(own.name, own.password, { ...own, gateway: ip.toText(), host: hostOf(m) }), clock(m));
    return 1;
  },
  'IPAddress softAPIP()': (m: Machine) => Ip.of(hostOf(m).own?.gateway ?? ''),
  'uint8_t softAPgetStationNum()': (m: Machine) => (stir(m), hostOf(m).own?.guests.size ?? 0),
  'bool softAPdisconnect(bool off = false)': (m: Machine) => {
    m.world.net.shuts(hostOf(m), clock(m));
    radio(m).mode &= 1;
    happened(m, EVENT.apStop);
    return 1;
  },
  'String softAPmacAddress()': ownMac,
  'String softAPSSID()': (m: Machine) => hostOf(m).own?.name ?? '',
  'bool config(IPAddress ip, IPAddress gateway, IPAddress mask)': (m: Machine, _w: unknown, ip: Ip, gateway: Ip) => fixed(m, ip, gateway),
  'bool config(IPAddress ip, IPAddress gateway, IPAddress mask, IPAddress dns)': (m: Machine, _w: unknown, ip: Ip, gateway: Ip) => fixed(m, ip, gateway),
  'bool config(IPAddress ip, IPAddress gateway, IPAddress mask, IPAddress dns, IPAddress dns2)': (m: Machine, _w: unknown, ip: Ip, gateway: Ip) => fixed(m, ip, gateway),
  'bool setHostname(text name)': (m: Machine, _w: unknown, name: string) => rename(m, name),
  'bool hostname(text name)': (m: Machine, _w: unknown, name: string) => rename(m, name),
  'String hostname()': (m: Machine) => hostOf(m).name,
  'const char* getHostname()': (m: Machine) => chars(hostOf(m).name),
  'int hostByName(text name, IPAddress& to)': (m: Machine, _w: unknown, name: string, to: Ref) => {
    const ip = m.world.net.resolve(hostOf(m), name, clock(m));
    if (ip === undefined) m.world.note(`internet ${name}`, `"${name}" internette. Bu laboratuvar internete çıkmaz, bu yüzden adresi bulunmaz. Gerçek kartta bulunur.`, `"${name}" is on the internet. This lab does not go there, so its address is not found. A real board finds it.`);
    to.at[to.i] = Ip.of(ip ?? '');
    return until(m, clock(m) + 0.006, () => Number(ip !== undefined));
  },
  'void printDiag(Print& to)': (m: Machine, _w: unknown, to: Ref) => {
    const [r, { link, wish }] = [radio(m), hostOf(m)];
    const lines = [`Mode: ${['NULL', 'STA', 'AP', 'STA+AP'][r.mode & 3]}`, `Channel: ${link?.to.channel ?? 1}`, `SSID (${wish?.name.length ?? 0}): ${wish?.name ?? ''}`, `Passphrase (${wish?.password.length ?? 0}): ${wish?.password ?? ''}`, `BSSID set: 0`];
    (to.at[to.i] as { write(m: Machine, bytes: string): number }).write(m, lines.map((line) => `${line}\r\n`).join(''));
  },
  'bool setAutoReconnect(bool on)': () => 1,
  'bool getAutoReconnect()': () => 1,
  'bool setAutoConnect(bool on)': () => 1,
  'void persistent(bool on)': () => 0,
  'bool setSleep(bool on)': () => 1,
  'bool setSleepMode(int mode)': () => 1,
  'bool setTxPower(int power)': () => 1,
  'void setOutputPower(float power)': () => 0,
  'bool setPhyMode(int mode)': () => 1,
  'int onEvent(function run, int event = -1)': (m: Machine, _w: unknown, run: unknown, event: number) => {
    radio(m).listeners.push({ run, event });
    keepLooking(m);
    return radio(m).listeners.length;
  },
  'void removeEvent(int number)': (m: Machine, _w: unknown, n: number) => {
    const one = radio(m).listeners[n - 1];
    if (one) one.run = undefined;
  },
};

/** Joins the strongest network of several. */
class Multi {
  readonly list: { name: string; password: string }[] = [];
}
const MULTI: LibClass = {
  make: { '()': () => new Multi() },
  methods: {
    'bool addAP(text name, text password = "")': (_m: Machine, w: Multi, name: string, password: string) => w.list.push({ name, password }),
    'uint8_t run(unsigned long ms = 5000)': (m: Machine, w: Multi, ms: number) => {
      const now = statusOf(m);
      if (now === STATUS.joined || !hasWifi(m)) return now;
      const { net } = m.world;
      const start = clock(m);
      let chosen = false;
      return poll(m, () => {
        // First it looks which ones are there, then it joins one and waits.
        if (!chosen && clock(m) < start + SCAN) return undefined;
        if (!chosen) {
          chosen = true;
          const known = net.points().filter((p) => p.host !== hostOf(m)).map((p) => w.list.find((x) => x.name === p.name)).find(Boolean) ?? w.list[0];
          if (!known) return statusOf(m);
          begin(m, known.name, known.password);
        }
        return net.standing(hostOf(m), clock(m)) === 'trying' && clock(m) < start + SCAN + ms / 1000 ? undefined : statusOf(m);
      });
    },
  },
};

/** The names of the events, each a number that the program compares with. The second ones are from older cores. */
const EVENT_NAMES = (
  [
    ['STA_START', EVENT.start],
    ['STA_STOP', 111],
    ['STA_CONNECTED', EVENT.connected],
    ['STA_DISCONNECTED', EVENT.disconnected],
    ['STA_AUTHMODE_CHANGE', 114],
    ['STA_GOT_IP', EVENT.ip],
    ['STA_LOST_IP', 117],
    ['AP_START', EVENT.apStart],
    ['AP_STOP', EVENT.apStop],
    ['AP_STACONNECTED', EVENT.apJoined],
    ['AP_STADISCONNECTED', EVENT.apLeft],
    ['AP_STAIPASSIGNED', 134],
    ['AP_PROBEREQRECVED', 135],
  ] as const
).flatMap(([name, n]) => [`ARDUINO_EVENT_WIFI_${name} = ${n}`, `SYSTEM_EVENT_${name} = ${n}`]);
const EVENTS = `enum WiFiEvent_t { ${EVENT_NAMES.join(', ')} };
struct net_reason_ { uint8_t reason; };
struct net_number_ { uint32_t addr; };
struct net_info_ { net_number_ ip; };
struct net_address_ { net_info_ ip_info; };
struct WiFiEventInfo_t { net_reason_ wifi_sta_disconnected; net_address_ got_ip; };
typedef WiFiEvent_t arduino_event_id_t;
typedef int WiFiMode_t;
typedef int wl_status_t;
typedef int wifi_auth_mode_t;`;

const MODES = { WIFI_OFF: 0, WIFI_STA: 1, WIFI_AP: 2, WIFI_AP_STA: 3 };
const COMMON = { WL_NO_SHIELD: NO_SHIELD, WL_IDLE_STATUS: 0, WL_NO_SSID_AVAIL: 1, WL_SCAN_COMPLETED: 2, WL_CONNECTED: 3, WL_CONNECT_FAILED: 4, WL_CONNECTION_LOST: 5 };
const SCANS = { WIFI_SCAN_RUNNING: -1, WIFI_SCAN_FAILED: -2 };
const wifi = (more: Functions = {}): Pick<Library, 'classes' | 'objects'> => ({ classes: { WiFiClass: { make: {}, methods: { ...METHODS, ...more } } }, objects: { WiFi: ['WiFiClass', () => ({})] } });

/** For the ESP32 and the Pico W. */
export const WIFI: Library = {
  ...wifi(),
  needs: ['WiFiClient.h', 'WiFiUdp.h', 'time.h'],
  constants: {
    ...MODES,
    ...COMMON,
    ...SCANS,
    WL_STOPPED: STOPPED,
    WL_DISCONNECTED: STATUS.trying,
    WIFI_MODE_NULL: 0,
    WIFI_MODE_STA: 1,
    WIFI_MODE_AP: 2,
    WIFI_MODE_APSTA: 3,
    WIFI_AUTH_OPEN: 0,
    WIFI_AUTH_WEP: 1,
    WIFI_AUTH_WPA_PSK: 2,
    WIFI_AUTH_WPA2_PSK: 3,
    WIFI_AUTH_WPA_WPA2_PSK: 4,
    WIFI_AUTH_WPA2_ENTERPRISE: 5,
    WIFI_AUTH_WPA3_PSK: 6,
    WIFI_REASON_NO_AP_FOUND: 201,
    WIFI_REASON_AUTH_FAIL: 202,
    ENC_TYPE_NONE: 7,
  },
  // From version 3 of the core on they are called this way, because a cable can carry them too.
  code: `${EVENTS}
typedef WiFiClient NetworkClient;
typedef WiFiServer NetworkServer;
typedef WiFiUDP NetworkUDP;`,
  instead: { avr: '', esp8266: 'ESP8266WiFi.h', other: 'WiFiS3.h' },
};
/** The parts of WiFi.h under their new names. */
export const NETWORK: Library = { needs: ['WiFi.h'], instead: { avr: '', esp8266: 'ESP8266WiFi.h', rp2040: 'WiFi.h', other: 'WiFiS3.h' } };
export const WIFI_MULTI: Library = { needs: ['WiFi.h'], classes: { WiFiMulti: MULTI }, instead: { avr: '', esp8266: 'ESP8266WiFiMulti.h', other: 'WiFiS3.h' } };

/** What the ESP8266 calls it. */
export const ESP8266_WIFI: Library = {
  ...wifi({
    'WiFiEventHandler onStationModeGotIP(function run)': (m: Machine, _w: unknown, run: FnRef) => (radio(m).old.push({ run, what: 'ip' }), keepLooking(m), {}),
    'WiFiEventHandler onStationModeDisconnected(function run)': (m: Machine, _w: unknown, run: FnRef) => (radio(m).old.push({ run, what: 'lost' }), keepLooking(m), {}),
  }),
  needs: ['WiFiClient.h', 'time.h', 'WiFiEventHandler.h'],
  constants: { ...MODES, ...COMMON, ...SCANS, WL_WRONG_PASSWORD: STATUS_ESP8266.refused, WL_DISCONNECTED: STATUS_ESP8266.trying, ENC_TYPE_WEP: 5, ENC_TYPE_TKIP: 2, ENC_TYPE_CCMP: 4, ENC_TYPE_NONE: 7, ENC_TYPE_AUTO: 8, WIFI_NONE_SLEEP: 0, WIFI_LIGHT_SLEEP: 1, WIFI_MODEM_SLEEP: 2 },
  code: `typedef int WiFiMode_t;
typedef int wl_status_t;
struct WiFiEventStationModeGotIP { IPAddress ip; IPAddress mask; IPAddress gw; };
struct WiFiEventStationModeDisconnected { String ssid; int reason; };`,
  instead: { avr: '', esp32: 'WiFi.h', rp2040: 'WiFi.h', other: 'WiFiS3.h' },
};
export const WIFI_HANDLER: Library = { classes: { WiFiEventHandler: { make: { '()': () => ({}) }, methods: {} } } };
export const ESP8266_MULTI: Library = { needs: ['ESP8266WiFi.h'], classes: { ESP8266WiFiMulti: MULTI }, instead: { avr: '', esp32: 'WiFiMulti.h', rp2040: 'WiFiMulti.h', other: 'WiFiS3.h' } };

/** The boards of Arduino with a radio of their own. Both libraries have the same functions. */
const arduino = (header: string): Library => {
  const checked = (functions: Functions): Functions => Object.fromEntries(Object.entries(functions).map(([text, run]) => [text, (m: Machine, ...values: never[]) => (rightHeader(m, header), run(m, ...values))]));
  const { classes, objects } = wifi({
    'const char* firmwareVersion()': (m: Machine) => (rightHeader(m, header), chars('coff')),
    'uint8_t beginAP(text name)': (m: Machine, _w: unknown, name: string) => (openOwn(m, name, '') ? 7 : 9),
    'uint8_t beginAP(text name, text password, int channel = 1)': (m: Machine, _w: unknown, name: string, password: string, channel: number) => (openOwn(m, name, password, channel) ? 7 : 9),
    // The address of its own network counts as its address here.
    'IPAddress localIP()': (m: Machine) => Ip.of(hostOf(m).link?.ip ?? hostOf(m).own?.gateway ?? ''),
    'unsigned long getTime()': (m: Machine) => (hostOf(m).link ? Math.floor(m.world.net.clock()) : 0),
  });
  const cls = classes!['WiFiClass']!;
  return {
    classes: { WiFiClass: { ...cls, methods: { ...cls.methods, ...checked({ 'uint8_t status()': METHODS['uint8_t status()']!, 'int begin(text name, text password = "")': METHODS['int begin(text name, text password = "")']! }) } } },
    objects: objects!,
    needs: ['WiFiClient.h', 'WiFiUdp.h'],
    constants: { ...COMMON, WL_NO_MODULE: NO_SHIELD, WL_DISCONNECTED: 6, WL_AP_LISTENING: 7, WL_AP_CONNECTED: 8, WL_AP_FAILED: 9, ENC_TYPE_WEP: 5, ENC_TYPE_TKIP: 2, ENC_TYPE_CCMP: 4, ENC_TYPE_NONE: 7 },
    // Programs compare the two and only complain when they differ.
    code: 'const char* WIFI_FIRMWARE_LATEST_VERSION = "coff";',
    instead: { avr: '', esp32: 'WiFi.h', rp2040: 'WiFi.h', esp8266: 'ESP8266WiFi.h' },
  };
};
export const WIFI_S3: Library = arduino('WiFiS3.h');
export const WIFI_NINA: Library = arduino('WiFiNINA.h');
