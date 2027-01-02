import { charsText } from '../compile.ts';
import { takes } from '../core.ts';
import { speed } from '../esp.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { AccessPoint, type Host, type Standing } from '../net.ts';
import { patience, type Refusal } from '../net-way.ts';
import { chars, clock, hasWifi, hostOf, inNetwork, Ip, noInternet, poll, tell, until } from './net-base.ts';
import { explainJoin, wayOut } from './net-why.ts';
import { background, forget } from './tools-help.ts';

type Family = Machine['world']['chip']['family'];

/** The boards of Arduino with a radio of their own have a library each. */
const OWN = { ARDUINO_UNOR4_WIFI: 'WiFiS3.h', ARDUINO_NANO_RP2040_CONNECT: 'WiFiNINA.h', ARDUINO_SAMD_NANO_33_IOT: 'WiFiNINA.h', ARDUINO_SAMD_MKRWIFI1010: 'WiFiNINA.h' };

/** What status() says, as the header files of each core number it. */
const STATUS: Record<Standing, number> = { idle: 0, trying: 6, joined: 3, missing: 1, refused: 4, lost: 5 };
const STATUS_ESP8266: Record<Standing, number> = { idle: 0, trying: 7, joined: 3, missing: 1, refused: 6, lost: 7 };
const NO_SHIELD = 255;
/** The ESP32 says this before WiFi.begin or WiFi.mode has switched the radio on. */
const STOPPED = 254;

/** What happens to the radio, with the numbers of the ESP32. */
const EVENT = { scanned: 102, start: 110, stop: 111, connected: 112, disconnected: 113, ip: 115, apStart: 130, apStop: 131, apJoined: 132, apLeft: 133, apGave: 134 };
/** Why there is no connection, with the numbers of the ESP32 and ESP8266. */
const reasonOf = (how: Standing, why: Refusal = 'password'): number => (how === 'missing' ? 201 : how === 'lost' ? 200 : how === 'refused' ? { password: 15, full: 5, list: 202 }[why] : 8);

/** What a program has told its radio. */
class Radio {
  mode = 0;
  name = '';
  password = '';
  hostname: string | undefined;
  /** In quarters of a dBm. */
  power = 78;
  readonly listeners: { run: unknown; event: number }[] = [];
  /** The ones of the ESP8266: each asks for one thing. */
  readonly old: { run: unknown; what: 'ip' | 'lost' }[] = [];
  /** What the last search has found. Undefined: there was none. */
  found: { point: AccessPoint; rssi: number }[] | undefined;
  looking: number | undefined;
  /** Looks for the end of a search that the program does not wait for. */
  searching: number | undefined;
  /** Who was in the network of this board at the last look. */
  guests: readonly Host[] = [];
}
const radios = new WeakMap<Machine, Radio>();
const radio = (m: Machine): Radio => {
  let r = radios.get(m);
  if (!r) radios.set(m, (r = new Radio()));
  return r;
};
const family = (m: Machine): Family => m.world.chip.family;
const isEsp = (m: Machine): boolean => family(m) === 'esp32' || family(m) === 'esp8266';

/** How strong a network comes in. It is never the same twice. */
const strength = (m: Machine, point: AccessPoint): number => Math.round(m.world.net.told(hostOf(m), point) + (m.world.chance() - 0.5) * 6);

/** Tells the functions that want to know. */
function happened(m: Machine, event: number, reason = 0, guest?: Host): void {
  const r = radio(m);
  const { link, own } = hostOf(m);
  const number = (ip = '') => Ip.of(ip).number;
  // In the order of WiFiEventInfo_t below. A fresh one for each, because a program may write into it.
  const info = () => {
    const name = [...Array.from(link?.to.name ?? '', (c) => c.charCodeAt(0)), ...new Array<number>(33).fill(0)].slice(0, 33);
    const mac = () => bytesOf(guest?.mac ?? '');
    return [[reason], [[[number(link?.ip)]]], [name, link?.to.name.length ?? 0, bytesOf(link?.to.bssid ?? ''), link?.to.channel ?? 0], [mac(), 1], [mac(), 1], [[number(guest && own?.guests.get(guest))]], [0, r.found?.length ?? 0]];
  };
  for (const { run, event: only } of r.listeners) if (only < 0 || only === event) tell(m, run, event, info());
  for (const { run, what } of r.old) {
    if (what === 'ip' && event === EVENT.ip) tell(m, run, [Ip.of(link!.ip), new Ip(255, 255, 255, 0), Ip.of(link!.to.gateway)]);
    if (what === 'lost' && event === EVENT.disconnected) tell(m, run, [r.name, reason]);
  }
}

/** The network says how the wish of the program ended. */
function heard(m: Machine, how: Standing): void {
  const r = radio(m);
  const { world } = m;
  explainJoin(world, hostOf(m), how, r.name);
  if (how === 'joined') {
    happened(m, EVENT.connected);
    happened(m, EVENT.ip);
    if (r.looking !== undefined) forget(m, r.looking);
    r.looking = undefined;
    return;
  }
  happened(m, EVENT.disconnected, reasonOf(how, hostOf(m).wish?.why));
  if (how === 'lost') keepLooking(m);
}

/** Lets the network catch up. */
const stir = (m: Machine): void => m.world.net.tend(clock(m));
/** Tells who came into the network of this board, and who left it. */
function welcome(m: Machine): void {
  const r = radio(m);
  const guests = [...(hostOf(m).own?.guests.keys() ?? [])];
  const was = r.guests;
  r.guests = guests;
  for (const h of was) if (!guests.includes(h)) happened(m, EVENT.apLeft, 0, h);
  for (const h of guests) if (!was.includes(h)) (happened(m, EVENT.apJoined, 0, h), happened(m, EVENT.apGave, 0, h));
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
  // The ESP32 makes its number out of the reason: only AUTH_FAIL gives WL_CONNECT_FAILED, a wrong password stays WL_DISCONNECTED.
  if (how === 'refused' && family(m) === 'esp32') return hostOf(m).wish?.why === 'list' ? STATUS.refused : STATUS.trying;
  // On the ESP8266 only a wrong password has a number of its own.
  if (how === 'refused' && (hostOf(m).wish?.why ?? 'password') !== 'password') return STATUS.refused;
  return (family(m) === 'esp8266' ? STATUS_ESP8266 : STATUS)[how];
};

/** Starts to join a network. That takes between one and three seconds, as at home. */
/** The radio of an ESP32 needs a processor that runs with at least 80 MHz. */
function tooSlow(m: Machine): boolean {
  if (family(m) !== 'esp32' || speed(m) >= 80) return false;
  m.world.note('slow radio', `İşlemci ${speed(m)} MHz ile çalışıyor. Kablosuz ağ en az 80 MHz ister, bu yüzden açılmadı. Kartın ayarlarından ya da setCpuFrequencyMhz(80); ile hızı yükselt.`, `The processor runs at ${speed(m)} MHz. WiFi needs at least 80 MHz, so it did not start. Raise the speed in the options of the board or with setCpuFrequencyMhz(80);.`);
  return true;
}

export function begin(m: Machine, name: string, password: string, bssid?: string): number {
  takes(m, 2000, 1000);
  if (!hasWifi(m)) return NO_SHIELD;
  if (tooSlow(m)) return STATUS.idle;
  const { net } = m.world;
  const [r, host, now] = [radio(m), hostOf(m), clock(m)];
  net.tend(now);
  const fresh = !(r.mode & 1);
  r.mode |= 1;
  [r.name, r.password] = [name, password];
  if (host.link && host.link.to.name === name && host.link.to.password === password && family(m) === 'esp8266') return STATUS.joined;
  host.told = (how) => heard(m, how);
  net.joins(host, name, password, now, 1 + 2 * patience(host), bssid === undefined ? undefined : net.points().find((p) => p.bssid === bssid));
  if (fresh) happened(m, EVENT.start);
  keepLooking(m);
  // The cores of the other boards wait right here until it is decided.
  if (!isEsp(m)) return poll(m, () => (net.standing(host, clock(m)) === 'trying' ? undefined : statusOf(m)));
  return family(m) === 'esp32' ? STATUS.trying : STATUS_ESP8266.trying;
}

export function openOwn(m: Machine, name: string, password: string, channel = 1, hidden = 0, most = 4): number {
  takes(m, 2000, 1000);
  if (!hasWifi(m) || tooSlow(m)) return 0;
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
  host.visited = () => welcome(m);
  const gateway = gateways.get(m) ?? (family(m) === 'rp2040' ? '192.168.42.1' : '192.168.4.1');
  m.world.net.opens(host, new AccessPoint(name, password, { channel, gateway, host, hidden: hidden !== 0, most }), now);
  r.guests = [];
  happened(m, EVENT.apStart);
  return 1;
}
const gateways = new WeakMap<Machine, string>();

export function leave(m: Machine, off = 0): number {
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
  const was = radio(m).mode;
  radio(m).mode = mode;
  hostOf(m);
  if (!(mode & 1)) net.parts(hostOf(m));
  if (!(mode & 2)) net.shuts(hostOf(m), clock(m));
  if ((was ^ mode) & 1) happened(m, mode & 1 ? EVENT.start : EVENT.stop);
  return 1;
}
export const again = (m: Machine): number => {
  const r = radio(m);
  if (!r.name) return 0;
  begin(m, r.name, r.password);
  return 1;
};

/** Looks for networks on all channels. That takes about two seconds. */
function scan(m: Machine, asynchronous: number, hidden: number): number {
  if (!hasWifi(m)) return 0;
  const r = radio(m);
  r.found = undefined;
  if (!(r.mode & 1)) r.mode |= 1;
  const look = () => {
    m.world.net.tend(clock(m));
    const all = m.world.net.found(hostOf(m)).filter((f) => hidden || !f.point.hidden);
    m.world.net.watch?.scanned(hostOf(m), all.map((f) => f.point), clock(m) - SCAN);
    r.found = all.map(({ point }) => ({ point, rssi: strength(m, point) })).sort((a, b) => b.rssi - a.rssi);
    happened(m, EVENT.scanned);
    return r.found.length;
  };
  if (asynchronous) {
    scans.set(m, { at: clock(m) + SCAN, look });
    // Somebody waits to be told, so nobody will ask whether it is over.
    if (r.listeners.length) r.searching ??= background(m, () => void scanned(m));
    return -1;
  }
  return until(m, clock(m) + SCAN, look);
}
const SCAN = 2.2;
const scans = new WeakMap<Machine, { at: number; look: () => number }>();
const scanned = (m: Machine): number => {
  const s = scans.get(m);
  const r = radio(m);
  if (s && clock(m) >= s.at) {
    scans.delete(m);
    s.look();
  }
  if (!scans.has(m) && r.searching !== undefined) {
    forget(m, r.searching);
    r.searching = undefined;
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
/** A number of a radio as six bytes. */
const bytesOf = (mac: string): number[] => (mac || '0:0:0:0:0:0').split(':').map((x) => parseInt(x, 16));
const bssidOf = (p: AccessPoint | undefined): Ref => new Ref(bytesOf(p?.bssid ?? ''), 0);
const macText = (r: unknown): string | undefined => (r instanceof Ref ? (r.at.slice(r.i, r.i + 6) as number[]).map((b) => (b & 255).toString(16).padStart(2, '0').toUpperCase()).join(':') : undefined);

const lock = (m: Machine, p: AccessPoint | undefined): number => (family(m) === 'esp32' ? (p?.password ? 3 : 0) : p?.password ? 4 : 7);
/**
 * `WiFi.config`. Arduino's own order is address, names, gateway, mask. The ESP boards begin with address, gateway, mask,
 * and tell the two orders apart by a third one that starts with 255, as a mask does. So does the Pico W, unless there are four.
 */
const fixed = (m: Machine, ip: Ip, a = new Ip(), b?: Ip, c = new Ip()): number => {
  const host = hostOf(m);
  // Zeros, and INADDR_NONE as older programs write it before setHostname, mean: take the address that the router gives.
  if (ip.number === 0 || ip.number === 0xffffffff) return (host.fixed = host.ways = undefined), 1;
  if (!b && family(m) === 'esp8266') m.stop('ESP8266 kartında WiFi.config en az üç adres ister: kendi adresi, ağ geçidi, alt ağ maskesi.', 'On an ESP8266 WiFi.config needs three addresses at least: its own, the gateway and the subnet mask.');
  const first = new Ip(...(ip.parts.slice(0, 3) as [number, number, number]), 1);
  const mask = b?.parts[0] === 255;
  const arduinos = !isEsp(m) && !(family(m) === 'rp2040' && !c.number);
  const [gateway, names] = !b ? [first, a.number ? a : first] : mask && !arduinos ? [a, c] : [b, a];
  const word = (x: Ip) => (x.number ? x.toText() : '');
  host.fixed = ip.toText();
  host.ways = { gateway: word(gateway), names: word(names) || (host.link ? (host.ways?.names ?? host.link.to.gateway) : '') };
  if (mask && arduinos) m.world.note('config order', 'Bu kartta WiFi.config sırası şöyledir: kendi adresi, DNS adresi, ağ geçidi, alt ağ maskesi. Programda üçüncü sırada maske var.', 'On this board the order for WiFi.config is: its own address, the DNS address, the gateway, the subnet mask. In the program the mask is the third one.');
  else if (gateway.number && gateway.parts.slice(0, 3).join() !== ip.parts.slice(0, 3).join()) m.world.note('config order', 'WiFi.config içindeki ağ geçidi, kartın adresiyle aynı ağdan olmalı: ilk üç sayıları aynıdır.', 'The gateway in WiFi.config has to be in the same network as the address of the board: their first three numbers are the same.');
  return 1;
};
/** The servers for names that the program chose itself. */
const named = (m: Machine, names: Ip): number => {
  const host = hostOf(m);
  // What the router says later takes the place of this.
  if (host.link || host.fixed !== undefined) host.ways = { gateway: host.ways?.gateway ?? host.link!.to.gateway, names: names.number ? names.toText() : '' };
  return 1;
};
/** The gateway or the server for names: what the program wrote, or else what the router said. */
const told = (m: Machine, what: 'gateway' | 'names'): Ip => {
  const { link, ways } = hostOf(m);
  return Ip.of(link ? (ways?.[what] ?? link.to.gateway) : '');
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
  'int begin(text name, text password, int channel, const uint8_t* bssid, bool connect = true)': (m: Machine, _w: unknown, name: string, password: string, _channel: number, bssid: unknown) => begin(m, name, password, macText(bssid)),
  'int begin()': (m: Machine) => {
    const r = radio(m);
    if (r.name) return begin(m, r.name, r.password);
    const { words } = m.world.net;
    m.world.note('begin empty', `WiFi.begin(); boş yazılınca kart eskiden hatırladığı ağı arar, bu kart ise daha hiçbirini bilmiyor. WiFi.begin("${words.name}", "${words.password}"); yaz.`, `With an empty WiFi.begin(); the board looks for a network that it remembers, but this one knows none yet. Write WiFi.begin("${words.name}", "${words.password}");`);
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
  'bool disconnectAsync(bool off = false, bool erase = false)': (m: Machine, _w: unknown, off: number) => leave(m, off),
  'bool reconnect()': again,
  'void end()': (m: Machine) => void setMode(m, 0),
  'IPAddress localIP()': address,
  'IPAddress gatewayIP()': (m: Machine) => told(m, 'gateway'),
  'IPAddress dnsIP(uint8_t number = 0)': (m: Machine, _w: unknown, n: number) => (n ? new Ip() : told(m, 'names')),
  'IPAddress subnetMask()': (m: Machine) => (hostOf(m).link ? new Ip(255, 255, 255, 0) : new Ip()),
  'IPAddress broadcastIP()': (m: Machine) => Ip.of((hostOf(m).link?.ip ?? '').replace(/\d+$/, '255')),
  'String macAddress()': (m: Machine) => hostOf(m).mac,
  'uint8_t* macAddress(uint8_t* to)': (m: Machine, _w: unknown, to: Ref) => (macBytes(m).forEach((b, i) => (to.at[to.i + i] = b)), to),
  'String SSID()': (m: Machine) => (stir(m), hostOf(m).link?.to.name ?? ''),
  'String SSID(uint8_t number)': (m: Machine, _w: unknown, i: number) => {
    const point = seen(m, i)?.point;
    return point && !point.hidden ? point.name : '';
  },
  'String psk()': (m: Machine) => radio(m).password,
  'String BSSIDstr()': (m: Machine) => hostOf(m).link?.to.bssid ?? '',
  'String BSSIDstr(uint8_t number)': (m: Machine, _w: unknown, i: number) => seen(m, i)?.point.bssid ?? '',
  'uint8_t* BSSID()': (m: Machine) => bssidOf(hostOf(m).link?.to),
  'uint8_t* BSSID(uint8_t* to)': (m: Machine, _w: unknown, to: Ref) => (bytesOf(hostOf(m).link?.to.bssid ?? '').forEach((b, i) => (to.at[to.i + i] = b)), to),
  'uint8_t* BSSID(uint8_t number)': (m: Machine, _w: unknown, i: number) => bssidOf(seen(m, i)?.point),
  'int RSSI()': (m: Machine) => {
    stir(m);
    const { link } = hostOf(m);
    return link ? strength(m, link.to) : family(m) === 'esp8266' ? 31 : 0;
  },
  'int RSSI(uint8_t number)': (m: Machine, _w: unknown, i: number) => seen(m, i)?.rssi ?? 0,
  'int channel()': (m: Machine) => hostOf(m).link?.to.channel ?? hostOf(m).own?.channel ?? 1,
  'int channel(uint8_t number)': (m: Machine, _w: unknown, i: number) => seen(m, i)?.point.channel ?? 0,
  'int encryptionType(uint8_t number)': (m: Machine, _w: unknown, i: number) => lock(m, seen(m, i)?.point),
  'bool isHidden(uint8_t number)': (m: Machine, _w: unknown, i: number) => Number(seen(m, i)?.point.hidden ?? false),
  'int scanNetworks(bool async = false, bool hidden = false)': (m: Machine, _w: unknown, asynchronous: number, hidden: number) => scan(m, asynchronous, hidden),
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
  'bool config(IPAddress ip)': (m: Machine, _w: unknown, ip: Ip) => fixed(m, ip),
  'bool config(IPAddress ip, IPAddress dns)': (m: Machine, _w: unknown, ip: Ip, dns: Ip) => fixed(m, ip, dns),
  'bool config(IPAddress ip, IPAddress gateway, IPAddress mask)': (m: Machine, _w: unknown, ip: Ip, a: Ip, b: Ip) => fixed(m, ip, a, b),
  'bool config(IPAddress ip, IPAddress gateway, IPAddress mask, IPAddress dns)': (m: Machine, _w: unknown, ip: Ip, a: Ip, b: Ip, c: Ip) => fixed(m, ip, a, b, c),
  'bool config(IPAddress ip, IPAddress gateway, IPAddress mask, IPAddress dns, IPAddress dns2)': (m: Machine, _w: unknown, ip: Ip, a: Ip, b: Ip, c: Ip) => fixed(m, ip, a, b, c),
  'bool setHostname(text name)': (m: Machine, _w: unknown, name: string) => rename(m, name),
  'bool hostname(text name)': (m: Machine, _w: unknown, name: string) => rename(m, name),
  'String hostname()': (m: Machine) => hostOf(m).name,
  'const char* getHostname()': (m: Machine) => chars(hostOf(m).name),
  'int hostByName(text name, IPAddress& to)': (m: Machine, _w: unknown, name: string, to: Ref) => {
    const ip = m.world.net.resolve(hostOf(m), name, clock(m));
    if (ip === undefined) noInternet(m, name);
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
  // Power for sending and the sleep of the radio change nothing that a program sees here.
  'bool setTxPower(int power)': (m: Machine, _w: unknown, power: number) => ((radio(m).power = power), 1),
  'int getTxPower()': (m: Machine) => radio(m).power,
  'bool setDNS(IPAddress first)': (m: Machine, _w: unknown, first: Ip) => named(m, first),
  'bool setDNS(IPAddress first, IPAddress second)': (m: Machine, _w: unknown, first: Ip) => named(m, first),
  'bool setMinSecurity(int kind)': () => 1,
  'void setOutputPower(float power)': () => 0,
  'bool setPhyMode(int mode)': () => 1,
  // Without this the ESP32 takes the first one with the right name, even when another one is stronger.
  'void setScanMethod(int how)': (m: Machine, _w: unknown, how: number) => void (hostOf(m).hasty = how === 0),
  'void setSortMethod(int how)': () => 0,
  'int onEvent(function run, int event = -1)': (m: Machine, _w: unknown, run: unknown, event: number) => {
    radio(m).listeners.push({ run, event });
    keepLooking(m);
    return radio(m).listeners.length;
  },
  'const char* eventName(int event)': (_m: Machine, _w: unknown, event: number) => chars(EVENT_NAMES.find(([, n]) => n === event)?.[0].replace(/^(?=OFF|READY)/, 'WIFI_') ?? ''),
  'const char* disconnectReasonName(int reason)': (_m: Machine, _w: unknown, reason: number) => chars(REASONS[reason] ?? ''),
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
          const best = net.found(hostOf(m)).find((f) => w.list.some((x) => x.name === f.point.name))?.point;
          const known = w.list.find((x) => x.name === best?.name) ?? w.list[0];
          if (!known) return statusOf(m);
          begin(m, known.name, known.password, best && net.routers.length ? best.bssid : undefined);
        }
        return net.standing(hostOf(m), clock(m)) === 'trying' && clock(m) < start + SCAN + ms / 1000 ? undefined : statusOf(m);
      });
    },
  },
};

/** The names of the events, each a number that the program compares with. The second ones in the sketch are from older cores. */
const EVENT_NAMES = [
  ['OFF', 100],
  ['READY', 101],
  ['SCAN_DONE', EVENT.scanned],
  ['STA_START', EVENT.start],
  ['STA_STOP', EVENT.stop],
  ['STA_CONNECTED', EVENT.connected],
  ['STA_DISCONNECTED', EVENT.disconnected],
  ['STA_AUTHMODE_CHANGE', 114],
  ['STA_GOT_IP', EVENT.ip],
  ['STA_GOT_IP6', 116],
  ['STA_LOST_IP', 117],
  ['AP_START', EVENT.apStart],
  ['AP_STOP', EVENT.apStop],
  ['AP_STACONNECTED', EVENT.apJoined],
  ['AP_STADISCONNECTED', EVENT.apLeft],
  ['AP_STAIPASSIGNED', EVENT.apGave],
  ['AP_PROBEREQRECVED', 135],
] as const;
/** What disconnectReasonName says, by the numbers of ESP-IDF. */
const REASONS: Record<number, string> = { 1: 'UNSPECIFIED', 2: 'AUTH_EXPIRE', 3: 'AUTH_LEAVE', 5: 'ASSOC_TOOMANY', 8: 'ASSOC_LEAVE', 9: 'ASSOC_NOT_AUTHED', 14: 'MIC_FAILURE', 15: '4WAY_HANDSHAKE_TIMEOUT', 200: 'BEACON_TIMEOUT', 201: 'NO_AP_FOUND', 202: 'AUTH_FAIL', 203: 'ASSOC_FAIL', 204: 'HANDSHAKE_TIMEOUT', 205: 'CONNECTION_FAIL' };
const EVENTS = `enum WiFiEvent_t { ${EVENT_NAMES.flatMap(([name, n]) => [`ARDUINO_EVENT_WIFI_${name} = ${n}`, `SYSTEM_EVENT_${name} = ${n}`]).join(', ')} };
struct net_reason_ { uint8_t reason; };
struct net_number_ { uint32_t addr; };
struct net_info_ { net_number_ ip; };
struct net_address_ { net_info_ ip_info; };
struct net_joined_ { uint8_t ssid[33]; uint8_t ssid_len; uint8_t bssid[6]; uint8_t channel; };
struct net_guest_ { uint8_t mac[6]; uint8_t aid; };
struct net_given_ { net_number_ ip; };
struct net_scan_ { uint32_t status; uint8_t number; };
struct WiFiEventInfo_t { net_reason_ wifi_sta_disconnected; net_address_ got_ip; net_joined_ wifi_sta_connected; net_guest_ wifi_ap_staconnected; net_guest_ wifi_ap_stadisconnected; net_given_ wifi_ap_staipassigned; net_scan_ wifi_scan_done; };
typedef WiFiEvent_t arduino_event_id_t;
typedef WiFiEventInfo_t arduino_event_info_t;
typedef size_t WiFiEventId_t;
typedef size_t wifi_event_id_t;
typedef size_t network_event_handle_t;
typedef int wifi_err_reason_t;
typedef int WiFiMode_t;
typedef int wifi_mode_t;
typedef int wl_status_t;
typedef int wifi_auth_mode_t;`;

const MODES = { WIFI_OFF: 0, WIFI_STA: 1, WIFI_AP: 2, WIFI_AP_STA: 3 };
const COMMON = { WL_NO_SHIELD: NO_SHIELD, WL_IDLE_STATUS: 0, WL_NO_SSID_AVAIL: 1, WL_SCAN_COMPLETED: 2, WL_CONNECTED: 3, WL_CONNECT_FAILED: 4, WL_CONNECTION_LOST: 5 };
/** For setTxPower, in quarters of a dBm. */
const POWERS = { WIFI_POWER_19_5dBm: 78, WIFI_POWER_19dBm: 76, WIFI_POWER_18_5dBm: 74, WIFI_POWER_17dBm: 68, WIFI_POWER_15dBm: 60, WIFI_POWER_13dBm: 52, WIFI_POWER_11dBm: 44, WIFI_POWER_8_5dBm: 34, WIFI_POWER_7dBm: 28, WIFI_POWER_5dBm: 20, WIFI_POWER_2dBm: 8, WIFI_POWER_MINUS_1dBm: -4 };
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
    ...POWERS,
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
    WIFI_AUTH_ENTERPRISE: 5,
    WIFI_AUTH_WPA3_PSK: 6,
    WIFI_AUTH_WPA2_WPA3_PSK: 7,
    WIFI_AUTH_WAPI_PSK: 8,
    WIFI_AUTH_OWE: 9,
    WIFI_FAST_SCAN: 0,
    WIFI_ALL_CHANNEL_SCAN: 1,
    WIFI_CONNECT_AP_BY_SIGNAL: 0,
    WIFI_CONNECT_AP_BY_SECURITY: 1,
    WIFI_REASON_AUTH_EXPIRE: 2,
    WIFI_REASON_ASSOC_TOOMANY: 5,
    WIFI_REASON_ASSOC_LEAVE: 8,
    WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT: 15,
    WIFI_REASON_BEACON_TIMEOUT: 200,
    WIFI_REASON_NO_AP_FOUND: 201,
    WIFI_REASON_AUTH_FAIL: 202,
    WIFI_REASON_ASSOC_FAIL: 203,
    WIFI_REASON_HANDSHAKE_TIMEOUT: 204,
    ENC_TYPE_NONE: 7,
  },
  // From version 3 of the core on they are called this way, because a cable can carry them too.
  code: `${EVENTS}
typedef WiFiClient NetworkClient;
typedef WiFiServer NetworkServer;
typedef WiFiUDP NetworkUDP;`,
  instead: { avr: '', esp8266: 'ESP8266WiFi.h', other: 'WiFiS3.h' },
  insteadOn: OWN,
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

/** Asks somebody for a sign of life. Gives the milliseconds that it took, or a number below zero. */
function ping(m: Machine, name: string): number {
  if (!inNetwork(m)) return -4;
  const { net } = m.world;
  const [host, now] = [hostOf(m), clock(m)];
  const ip = net.resolve(host, name, now);
  const there = ip !== undefined && answers(m, ip);
  if (there) {
    const ms = 4 + Math.round(6 * m.world.chance());
    return until(m, now + ms / 1000, () => ms);
  }
  if (ip === undefined || net.outside(host, ip)) pingOut(m, name);
  return until(m, now + (ip === undefined ? 0.1 : 5), () => (ip === undefined ? -3 : -2));
}
/** Somebody in the same network has this address. The router answers as well when it does not stand on the desk. */
export function answers(m: Machine, ip: string): boolean {
  const host = hostOf(m);
  return m.world.net.route(host, ip) !== undefined || (host.link?.faint === undefined && host.networks.some((n) => n.gateway === ip));
}
/** No ping leaves the computer, not even when the way to the internet is open. */
export function pingOut(m: Machine, name: string): void {
  if (m.world.net.open(hostOf(m))) m.world.note(`ping ${name}`, `"${name}" internette. Bu laboratuvar internete ping göndermez, yalnız HTTP, HTTPS ve MQTT geçer. Masadaki kartlara ve modeme ping gider.`, `"${name}" is on the internet. This lab sends no ping there, only HTTP, HTTPS and MQTT pass. Boards and the router on the desk can be pinged.`);
  else noInternet(m, name);
}

/** The boards of Arduino with a radio of their own. Both libraries have the same functions. */
const arduino = (): Library => {
  const { classes, objects } = wifi({
    'const char* firmwareVersion()': () => chars('coff'),
    'uint8_t encryptionType()': (m: Machine) => lock(m, hostOf(m).link?.to),
    'int ping(text name, uint8_t hops = 128)': (m: Machine, _w: unknown, name: string) => ping(m, name),
    'int ping(IPAddress ip, uint8_t hops = 128)': (m: Machine, _w: unknown, ip: Ip) => ping(m, ip.toText()),
    'uint8_t beginAP(text name)': (m: Machine, _w: unknown, name: string) => (openOwn(m, name, '') ? 7 : 9),
    'uint8_t beginAP(text name, text password, int channel = 1)': (m: Machine, _w: unknown, name: string, password: string, channel: number) => (openOwn(m, name, password, channel) ? 7 : 9),
    // The address of its own network counts as its address here.
    'IPAddress localIP()': (m: Machine) => Ip.of(hostOf(m).link?.ip ?? hostOf(m).own?.gateway ?? ''),
    'unsigned long getTime()': (m: Machine) => (hostOf(m).link && wayOut(m.world, hostOf(m), 'time') ? Math.floor(m.world.net.time(hostOf(m), 'pool.ntp.org', clock(m))) : 0),
  });
  return {
    classes: classes!,
    objects: objects!,
    needs: ['WiFiClient.h', 'WiFiUdp.h'],
    constants: { ...COMMON, WL_NO_MODULE: NO_SHIELD, WL_DISCONNECTED: 6, WL_AP_LISTENING: 7, WL_AP_CONNECTED: 8, WL_AP_FAILED: 9, WL_PING_DEST_UNREACHABLE: -1, WL_PING_TIMEOUT: -2, WL_PING_UNKNOWN_HOST: -3, WL_PING_ERROR: -4, ENC_TYPE_WEP: 5, ENC_TYPE_TKIP: 2, ENC_TYPE_CCMP: 4, ENC_TYPE_NONE: 7 },
    // Programs compare the two and only complain when they differ.
    code: 'const char* WIFI_FIRMWARE_LATEST_VERSION = "coff";',
    instead: { avr: '', esp32: 'WiFi.h', rp2040: 'WiFi.h', esp8266: 'ESP8266WiFi.h' },
    insteadOn: OWN,
  };
};
export const WIFI_S3: Library = arduino();
export const WIFI_NINA: Library = arduino();
