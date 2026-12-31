import { AccessPoint, HOME_NAME, HOME_PASSWORD, type Standing } from '../../net.ts';
import { data, decode, int, kind, MISSING, register, text, type Table } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { Bytes, Class, hinted, Instance, OS_ERROR, raise, Tuple, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { at, host, needsRadio, netOf } from './air.ts';
import { each, failed, familyOf, given, macOf } from './board.ts';

/** network: joining a WiFi network, and opening one. */

type Family = 'rp2040' | 'esp32' | 'esp8266';

/** What status() says while a board wants to join. The names are the same on all boards, the numbers are not. */
const STAT: Record<Family, Record<string, number>> = {
  rp2040: { STAT_IDLE: 0, STAT_CONNECTING: 1, STAT_WRONG_PASSWORD: -3, STAT_NO_AP_FOUND: -2, STAT_CONNECT_FAIL: -1, STAT_GOT_IP: 3 },
  esp32: { STAT_IDLE: 1000, STAT_CONNECTING: 1001, STAT_GOT_IP: 1010, STAT_NO_AP_FOUND: 201, STAT_WRONG_PASSWORD: 202, STAT_BEACON_TIMEOUT: 200, STAT_ASSOC_FAIL: 203, STAT_HANDSHAKE_TIMEOUT: 204 },
  esp8266: { STAT_IDLE: 0, STAT_CONNECTING: 1, STAT_WRONG_PASSWORD: 2, STAT_NO_AP_FOUND: 3, STAT_CONNECT_FAIL: 4, STAT_GOT_IP: 5 },
};
const NAMES: Record<Standing, string> = { idle: 'STAT_IDLE', trying: 'STAT_CONNECTING', joined: 'STAT_GOT_IP', missing: 'STAT_NO_AP_FOUND', refused: 'STAT_WRONG_PASSWORD', lost: 'STAT_CONNECTING' };

/** The number for "WPA2 with a password" on each board. */
const LOCKED: Record<Family, number> = { rp2040: 0x00400004, esp32: 3, esp8266: 3 };

class Wlan extends Instance {
  readonly own: boolean;
  on = false;
  /** Settings of the network that the board opens. */
  name = '';
  password = '';
  security: number | undefined;
  channel = 1;
  hidden = false;
  most = 4;
  gateway = '192.168.4.1';
  /** How often an ESP32 tries again. Undefined: for ever. */
  tries: number | undefined;
  /** Other settings, which only have to be remembered. */
  readonly more = new Map<string, Value>();
  constructor(cls: Class, own: boolean) {
    super(cls);
    this.own = own;
  }
}
interface Radio {
  sta: Wlan;
  ap: Wlan;
  hostname: string;
  country: string;
}
const radio = (m: Runner, cls: Class = WLAN[familyOf(m)]): Radio =>
  m.keep('radio', () => {
    const family = familyOf(m);
    const r: Radio = { sta: new Wlan(cls, false), ap: new Wlan(cls, true), hostname: { rp2040: 'PicoW', esp32: 'mpy-esp32', esp8266: 'mpy-esp8266' }[family], country: 'XX' };
    const mac = macOf(m).slice(3).map((b) => b.toString(16).padStart(2, '0'));
    const { ap } = r;
    if (family === 'rp2040') [ap.name, ap.password, ap.channel, ap.security] = [`PICO${mac.slice(1).join('').toUpperCase()}`, 'picoW123', 3, LOCKED.rp2040];
    else if (family === 'esp32') ap.name = `ESP_${mac.join('').toUpperCase()}`;
    else [ap.name, ap.password, ap.security] = [`MicroPython-${mac.join('')}`, 'micropythoN', 4];
    // The ESP8266 has its radio on from the start.
    if (family === 'esp8266') r.sta.on = true;
    tellName(m, r.hostname);
    return r;
  });
const tellName = (m: Runner, name: string): void => {
  const h = host(m);
  h.name = h.local = name;
};

/** Opens the network of the board, or opens it again with other settings. */
function open(m: Runner, w: Wlan): void {
  const net = netOf(m);
  if (!w.on) return net.shuts(host(m), at(m));
  const locked = w.security !== undefined && w.security !== 0;
  if (w.password && !locked) m.world.note('ap open', `Parola yazılmış ama ağ parolasız açıldı: ESP32'de security de yazılır: ap.config(ssid="${w.name}", key="...", security=3)`, `There is a password, but the network is open: the ESP32 also needs security: ap.config(ssid="${w.name}", key="...", security=3)`);
  const own = new AccessPoint(w.name, locked ? w.password : '', { channel: w.channel, gateway: w.gateway, host: host(m), hidden: w.hidden, most: w.most });
  net.opens(host(m), own, at(m));
}

function active(m: Runner, w: Wlan, v: Value): Value {
  if (v === MISSING) return w.on;
  const on = m.truth(v);
  // Switching the radio on takes a moment, the first time more than later.
  if (on && !w.on) m.took(familyOf(m) === 'rp2040' ? 100_000 : 50_000);
  const was = w.on;
  w.on = on;
  if (w.own) {
    if (on !== was) open(m, w);
  } else if (!on) netOf(m).parts(host(m));
  return familyOf(m) === 'rp2040' ? null : on;
}

/** The network says how the wish of the program ended. */
function heard(m: Runner, how: Standing, name: string): void {
  const { world } = m;
  const net = netOf(m);
  if (how === 'joined') {
    if (host(m).link?.to.like) world.note('adopted', `Bu laboratuvarın ev ağı, programın çalışsın diye "${name}" adını da kabul etti. Gerçek kartta yakında gerçekten bu adda bir ağ olmalı ve parolası da doğru yazılmalı.`, `The home network of this lab also took the name "${name}", so that your program runs. With a real board there has to be a network with this name nearby, and the password has to be right.`);
    return;
  }
  const near = net.points().find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (how === 'missing' && near) world.note(`missing ${name}`, `"${name}" bulunamadı, ama "${near.name}" var. Büyük ve küçük harfler ağ adında farklıdır.`, `"${name}" was not found, but there is "${near.name}". Capital and small letters are different in the name of a network.`);
  else if (how === 'missing') world.note(`missing ${name}`, `"${name}" adında bir ağ burada yok. Bu laboratuvar evindeki gerçek ağı bilmez. Burada ev ağının adı "${HOME_NAME}", parolası "${HOME_PASSWORD}". Gerçek karta yüklerken kendi ağının adını yaz.`, `There is no network called "${name}" here. This lab does not know the real one in your home. Here the home network is called "${HOME_NAME}" and its password is "${HOME_PASSWORD}". Write the name of your own network when you load the program onto a real board.`);
  else if (how === 'refused' && near && near.guests.size >= near.most) world.note('full', `"${name}" ağında yer kalmadı: en çok ${near.most} cihaz girebilir.`, `There is no room left in the network "${name}": it takes ${near.most} devices.`);
  else if (how === 'refused') world.note('password', near?.host ? `"${name}" ağının parolası yanlış. Ağı açan kartın programındaki parolayı yaz.` : `"${name}" ağının parolası yanlış. Burada parola "${near?.password ?? HOME_PASSWORD}".`, near?.host ? `The password for the network "${name}" is wrong. Write the one from the program of the board that opens it.` : `The password for the network "${name}" is wrong. Here it is "${near?.password ?? HOME_PASSWORD}".`);
}

const word = (v: Value): string => (typeof v === 'string' ? v : decode(data(v)));
function connect(m: Runner, w: Wlan, name: Value, key: Value): Value {
  if (w.own) hinted(OS_ERROR, 'connect bir ağa girmek içindir. WLAN(network.STA_IF) ile çağrılır.', 'connect joins a network. It belongs to WLAN(network.STA_IF).', 'STA required');
  if (!w.on) {
    const [tr, en] = ['Önce radyoyu aç: wlan.active(True)', 'Switch the radio on first: wlan.active(True)'];
    if (familyOf(m) === 'esp32') hinted(OS_ERROR, tr, en, -0x3002, 'ESP_ERR_WIFI_NOT_STARTED');
    failed(m, 'EPERM', tr, en);
  }
  const net = netOf(m);
  if (!given(name)) hinted(TYPE_ERROR, `Ağın adını ve parolasını yaz: wlan.connect("${HOME_NAME}", "${HOME_PASSWORD}")`, `Write the name of the network and its password: wlan.connect("${HOME_NAME}", "${HOME_PASSWORD}")`, "'ssid' argument required");
  const [ssid, password] = [word(name), given(key) ? word(key) : ''];
  m.took(3000);
  const h = host(m);
  const now = at(m);
  net.tend(now);
  h.told = (how) => heard(m, how, ssid);
  // Finding the network and getting an address takes between one and three seconds, as at home.
  net.joins(h, ssid, password, now, 1 + 2 * m.world.chance());
  return null;
}

/** How strong a network comes in: the one at home from the next room, the boards from the same desk. */
const strength = (m: Runner, point: AccessPoint): number => Math.round((point.host ? -34 : -52) + (m.world.chance() - 0.5) * 6);

function status(m: Runner, w: Wlan, what: Value): Value {
  const family = familyOf(m);
  m.took(5);
  if (what !== MISSING) {
    const name = text(what);
    const wrong = (words: string): never => raise(family === 'esp32' ? OS_ERROR : VALUE_ERROR, words);
    if (name === 'rssi') {
      if (w.own) wrong('STA required');
      const { link } = host(m);
      return link ? strength(m, link.to) : 0;
    }
    if (name === 'stations') {
      if (!w.own) wrong('AP required');
      return [...(host(m).own?.guests.keys() ?? [])].map((g) => new Tuple([mac(g.mac)]));
    }
    raise(VALUE_ERROR, 'unknown status param');
  }
  const how = netOf(m).standing(host(m), at(m));
  const list = STAT[family];
  if (w.own) return family === 'esp32' ? null : list[w.on ? 'STAT_GOT_IP' : 'STAT_IDLE']!;
  // An ESP32 goes on trying and says so, unless the program has said how often it may.
  if (family === 'esp32' && w.tries === undefined && (how === 'missing' || how === 'refused')) return list['STAT_CONNECTING']!;
  return list[NAMES[how]]!;
}
const joined = (m: Runner, w: Wlan): boolean => {
  m.took(5);
  netOf(m).tend(at(m));
  const h = host(m);
  return w.own ? (h.own?.guests.size ?? 0) > 0 : h.link !== undefined;
};

/** The network at home answers with this number of its own. */
const HOME_MAC = '5A:1C:0F:00:01:00';
const mac = (s: string): Bytes => new Bytes(Uint8Array.from(s.split(':'), (x) => parseInt(x, 16)));
/** Seconds that the radio needs to listen on all channels. */
const SCAN = 2.2;
function* scan(m: Runner, w: Wlan): Steps {
  if (w.own || !w.on) hinted(OS_ERROR, 'Ağları aramak için önce wlan = network.WLAN(network.STA_IF) ve wlan.active(True) yazılır.', 'To look for networks write wlan = network.WLAN(network.STA_IF) and wlan.active(True) first.', 'STA must be active');
  yield* wait(m.time + SCAN * 1e6);
  const family = familyOf(m);
  netOf(m).tend(at(m));
  return netOf(m)
    .points()
    .filter((p) => p.host !== host(m))
    .map((p) => ({ p, rssi: strength(m, p) }))
    .sort((a, b) => b.rssi - a.rssi)
    .map(({ p, rssi }) => new Tuple([new Bytes(new TextEncoder().encode(p.hidden ? '' : p.name)), mac(p.host?.mac ?? HOME_MAC), p.channel, rssi, p.password ? (family === 'rp2040' ? 5 : 3) : 0, family === 'rp2040' ? 1 : family === 'esp32' ? false : 0]));
}

const NOWHERE = '0.0.0.0';
const MASK = '255.255.255.0';
/** Address, mask, gateway and the server that knows names. */
const where = (m: Runner, w: Wlan): [string, string, string, string] => {
  netOf(m).tend(at(m));
  const h = host(m);
  if (w.own) return w.on ? [w.gateway, MASK, w.gateway, familyOf(m) === 'rp2040' ? '8.8.8.8' : NOWHERE] : [NOWHERE, NOWHERE, NOWHERE, NOWHERE];
  if (!h.link && h.wish?.standing === 'trying') m.world.note('early ip', 'Adres soruldu ama kart daha ağa girmedi, bu yüzden 0.0.0.0 çıkar. Önce bağlanmasını bekle: while not wlan.isconnected(): time.sleep(1)', 'The program asked for the address before the board had joined, so it is 0.0.0.0. Wait for it first: while not wlan.isconnected(): time.sleep(1)');
  return h.link ? [h.link.ip, MASK, h.link.to.gateway, h.link.to.gateway] : [NOWHERE, NOWHERE, NOWHERE, NOWHERE];
};
function settle(m: Runner, w: Wlan, ip: string | undefined): void {
  if (ip !== undefined && !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) raise(VALUE_ERROR, 'invalid arguments');
  if (w.own) {
    if (ip !== undefined) w.gateway = ip;
    if (w.on) open(m, w);
    return;
  }
  const h = host(m);
  h.fixed = ip;
  // A board that is in the network already changes its address there.
  if (h.link && ip !== undefined) {
    h.link.to.guests.set(h, ip);
    h.link.ip = ip;
  }
}
const ifconfig = (m: Runner, w: Wlan, v: Value): Value => {
  if (v === MISSING) return m.tuple(where(m, w));
  if (v === 'dhcp') return settle(m, w, undefined), null;
  const list = m.items(v);
  if (list?.length !== 4) hinted(VALUE_ERROR, 'Dört adres yazılır: ("192.168.1.80", "255.255.255.0", "192.168.1.1", "8.8.8.8")', 'Four addresses are needed: ("192.168.1.80", "255.255.255.0", "192.168.1.1", "8.8.8.8")', `requested length 4 but object has length ${list?.length ?? 0}`);
  settle(m, w, text(list![0]));
  return null;
};
const ipconfig = (m: Runner, w: Wlan, what: Value, named: Map<string, Value>): Value => {
  if (given(what)) {
    const [ip, mask, gateway] = where(m, w);
    switch (text(what)) {
      case 'addr4': return new Tuple([ip, mask]);
      case 'gw4': return gateway;
      case 'dhcp4': return host(m).fixed === undefined;
      case 'has_dhcp4': return host(m).fixed === undefined && ip !== NOWHERE;
      default: return raise(VALUE_ERROR, 'unknown config param');
    }
  }
  for (const [k, v] of named) {
    if (k === 'addr4') settle(m, w, typeof v === 'string' ? (v === 'dhcp' ? undefined : v.replace(/\/\d+$/, '')) : text(m.items(v)?.[0] ?? null));
    else if (k === 'dhcp4') m.truth(v) && settle(m, w, undefined);
    else if (k !== 'gw4') raise(VALUE_ERROR, 'unknown config param');
  }
  return null;
};

const OLDER: Record<string, string> = { essid: 'ssid', password: 'key', authmode: 'security', dhcp_hostname: 'hostname' };
const REST = new Set('txpower pm protocol antenna monitor trace ifname'.split(' '));
function config(m: Runner, w: Wlan, what: Value, named: Map<string, Value>): Value {
  const r = radio(m);
  const strange = (k: string): never => hinted(VALUE_ERROR, `config ${k} adında bir ayar bilmiyor. Ağ açarken ssid, key, security, channel, hidden ve max_clients kullanılır.`, `config knows no setting called ${k}. To open a network it takes ssid, key, security, channel, hidden and max_clients.`, 'unknown config param');
  if (given(what)) {
    if (named.size) raise(TYPE_ERROR, "can't specify pos and kw args");
    const k = OLDER[text(what)] ?? text(what);
    if (k === 'mac') {
      const own = macOf(m);
      if (w.own) own[5] = (own[5]! + 1) & 255;
      return new Bytes(Uint8Array.from(own));
    }
    if (k === 'ssid') return w.own ? w.name : (host(m).wish?.name ?? '');
    if (k === 'channel') return w.own ? w.channel : (host(m).link?.to.channel ?? 0);
    if (k === 'hostname') return r.hostname;
    if (k === 'security') return w.security ?? 0;
    if (k === 'hidden') return w.hidden;
    if (k === 'max_clients') return w.most;
    if (k === 'reconnects') return w.tries ?? -1;
    if (k === 'key') return raise(VALUE_ERROR, 'unknown config param');
    return REST.has(k) ? (w.more.get(k) ?? (k === 'txpower' ? m.float(20) : 0)) : strange(k);
  }
  let changed = false;
  for (const [name, v] of named) {
    const k = OLDER[name] ?? name;
    const own = () => {
      changed = true;
      if (!w.own) hinted(OS_ERROR, `${name} yalnız kartın kendi açtığı ağ için ayarlanır: network.WLAN(network.AP_IF)`, `${name} is a setting of the network that the board opens itself: network.WLAN(network.AP_IF)`, 'AP required');
    };
    if (k === 'ssid') own(), (w.name = word(v));
    else if (k === 'key') own(), (w.password = word(v));
    else if (k === 'security') own(), (w.security = int(v));
    else if (k === 'channel') (changed = true), (w.channel = int(v));
    else if (k === 'hidden') own(), (w.hidden = m.truth(v));
    else if (k === 'max_clients') own(), (w.most = int(v));
    else if (k === 'hostname') rename(m, r, text(v));
    else if (k === 'reconnects') w.tries = int(v) < 0 ? undefined : int(v);
    else if (k === 'mac') data(v);
    else if (REST.has(k)) w.more.set(k, v);
    else strange(name);
  }
  if (!w.own || !changed) return null;
  if (w.password && w.password.length < 8 && w.security !== 0 && !(w.security === undefined && familyOf(m) === 'esp32')) {
    const [tr, en] = ['Ağın parolası en az 8 harf olmalı.', 'The password of a network needs at least 8 letters.'];
    if (familyOf(m) === 'esp32') hinted(OS_ERROR, tr, en, -0x300b, 'ESP_ERR_WIFI_PASSWORD');
    m.world.note('ap password', tr, en);
  }
  if (!w.on) return null;
  if (familyOf(m) === 'rp2040') m.world.note('ap late', 'Ağ açıldıktan sonra değişen ad ve parola işe yaramaz. ap.config(...) satırını ap.active(True) satırından önce yaz.', 'A name and password that change after the network is open have no effect. Write ap.config(...) before ap.active(True).');
  else open(m, w);
  return null;
}
function rename(m: Runner, r: Radio, name: string): void {
  if (name.length > 32) raise(VALUE_ERROR, '');
  r.hostname = name;
  tellName(m, name);
}

const WLAN = each((family) => {
  const table: Table = {
    IF_STA: 0,
    IF_AP: 1,
    ...(family === 'rp2040' && { SEC_OPEN: 0, SEC_WPA_WPA2: 0x00400006, PM_NONE: 0x10, PM_PERFORMANCE: 0xa11142, PM_POWERSAVE: 0xa11c82 }),
    ...(family === 'esp32' && { SEC_OPEN: 0, SEC_WEP: 1, SEC_WPA: 2, SEC_WPA2: 3, SEC_WPA_WPA2: 4, SEC_WPA3: 6, SEC_WPA2_WPA3: 7, PM_NONE: 0, PM_PERFORMANCE: 1, PM_POWERSAVE: 2 }),
    'active(is_active=..., /)': active,
    'connect(ssid=None, key=None, **more)': connect,
    'disconnect()': (m: Runner) => {
      m.took(1000);
      netOf(m).parts(host(m));
    },
    'isconnected()': joined,
    'status(param=..., /)': status,
    'scan(**named)': scan,
    'ifconfig(config=..., /)': ifconfig,
    'ipconfig(param=None, /, **named)': ipconfig,
    'config(param=None, /, **named)': config,
    '__str__()': show,
    '__repr__()': show,
    ...(family === 'rp2040' && { 'deinit()': (m: Runner, w: Wlan) => active(m, w, false) }),
  };
  function show(m: Runner, w: Wlan): string {
    if (family !== 'rp2040') return '<WLAN>';
    const how = netOf(m).standing(host(m), at(m));
    return `<CYW43 ${w.own ? 'AP' : 'STA'} ${w.own ? (w.on ? 'up' : 'down') : { idle: 'down', trying: 'join', joined: 'up', missing: 'nonet', refused: 'badauth', lost: 'down' }[how]} ${where(m, w)[0]}>`;
  }
  return kind('WLAN(interface_id=0, /)', (m: Runner, cls: Class, id: Value) => {
    const n = int(id);
    if (n !== 0 && n !== 1) raise(VALUE_ERROR, 'invalid WLAN interface identifier');
    const r = radio(m, cls);
    return n ? r.ap : r.sta;
  }, table);
});

register(
  'network',
  (m) => {
    needsRadio(m, 'network');
    const family = m ? familyOf(m) : 'esp32';
    return {
      WLAN: WLAN[family],
      STA_IF: 0,
      AP_IF: 1,
      ...STAT[family],
      ...(family !== 'rp2040' && { AUTH_OPEN: 0, AUTH_WEP: 1, AUTH_WPA_PSK: 2, AUTH_WPA2_PSK: 3, AUTH_WPA_WPA2_PSK: 4 }),
      'hostname(name=..., /)': (r: Runner, name: Value) => (name === MISSING ? radio(r).hostname : void rename(r, radio(r), text(name))),
      'country(code=..., /)': (r: Runner, code: Value) => {
        if (code === MISSING) return radio(r).country;
        if (text(code).length !== 2) raise(VALUE_ERROR, '');
        radio(r).country = text(code);
        return null;
      },
      'ipconfig(param=None, /, **named)': (r: Runner, what: Value) => (what === 'dns' ? where(r, radio(r).sta)[3] : null),
    };
  },
  ['rp2040', 'esp32', 'esp8266'],
);
