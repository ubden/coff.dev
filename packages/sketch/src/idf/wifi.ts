import { takes } from '../core.ts';
import { flashOf } from '../devices/store-files.ts';
import { chars, clock, hasWifi, hostOf, Ip } from '../libraries/net-base.ts';
import { again, leave as leaveArduino } from '../libraries/net-wifi.ts';
import { explainJoin } from '../libraries/net-why.ts';
import { ESP_WIFI, macBytes, ownPoint } from '../libraries/radio-espnow.ts';
import type { Functions, Library } from '../library.ts';
import { copy, into, Ref, type Machine } from '../machine.ts';
import { AccessPoint, type Host, type Standing } from '../net.ts';
import { drop, listen, plan, post, unlisten, type Plan } from './event.ts';
import { fields, log, padded, put, textIn } from './kit.ts';
import { addNetif, goesDown, goesUp, IP_EVENT, IP_EVENTS, Netif, opens as netifOpens, stackOf } from './netif.ts';
import { appOf, ERRORS } from './mode.ts';
import { nvsReady } from './nvs.ts';
import { PACKET_NAMES, PACKET_TYPES, PACKETS } from './packets.ts';

/** esp_wifi.h: the radio of the chip as a station, as an access point, or as both. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_NOT_SUPPORTED: NEVER, ESP_ERR_NVS_NOT_INITIALIZED: NO_NVS, ESP_ERR_WIFI_NOT_INIT: NOT_INIT, ESP_ERR_WIFI_NOT_STARTED: NOT_STARTED, ESP_ERR_WIFI_NOT_STOPPED: NOT_STOPPED, ESP_ERR_WIFI_IF: BAD_IF, ESP_ERR_WIFI_MODE: BAD_MODE, ESP_ERR_WIFI_STATE: BUSY, ESP_ERR_WIFI_CONN: CONN, ESP_ERR_WIFI_SSID: NO_NAME, ESP_ERR_WIFI_PASSWORD: BAD_PASSWORD, ESP_ERR_WIFI_NOT_CONNECT: NOT_CONNECTED } = ERRORS;
export const WIFI_EVENT = chars('WIFI_EVENT');
const TAG = 'wifi';
const [STA, AP] = [1, 2];
const names = (prefix: string, text: string, from = 0): Record<string, number> => Object.fromEntries(text.split(' ').map((name, i) => [prefix + name, from + i]));
const EVENTS = names('WIFI_EVENT_', 'WIFI_READY SCAN_DONE STA_START STA_STOP STA_CONNECTED STA_DISCONNECTED STA_AUTHMODE_CHANGE STA_WPS_ER_SUCCESS STA_WPS_ER_FAILED STA_WPS_ER_TIMEOUT STA_WPS_ER_PIN STA_WPS_ER_PBC_OVERLAP AP_START AP_STOP AP_STACONNECTED AP_STADISCONNECTED AP_PROBEREQRECVED FTM_REPORT STA_BSS_RSSI_LOW ACTION_TX_STATUS ROC_DONE STA_BEACON_TIMEOUT CONNECTIONLESS_MODULE_WAKE_INTERVAL_START AP_WPS_RG_SUCCESS AP_WPS_RG_FAILED AP_WPS_RG_TIMEOUT AP_WPS_RG_PIN AP_WPS_RG_PBC_OVERLAP ITWT_SETUP ITWT_TEARDOWN ITWT_PROBE ITWT_SUSPEND TWT_WAKEUP BTWT_SETUP BTWT_TEARDOWN NAN_STARTED NAN_STOPPED NAN_SVC_MATCH NAN_REPLIED NAN_RECEIVE NDP_INDICATION NDP_CONFIRM NDP_TERMINATED HOME_CHANNEL_CHANGE STA_NEIGHBOR_REP AP_WRONG_PASSWORD STA_BEACON_OFFSET_UNSTABLE DPP_URI_READY DPP_CFG_RECVD DPP_FAILED MAX');
const EV = (name: string): number => EVENTS[`WIFI_EVENT_${name}`]!;
const AUTH = { ...names('WIFI_AUTH_', 'OPEN WEP WPA_PSK WPA2_PSK WPA_WPA2_PSK ENTERPRISE WPA3_PSK WPA2_WPA3_PSK WAPI_PSK OWE WPA3_ENT_192 WPA3_EXT_PSK WPA3_EXT_PSK_MIXED_MODE DPP WPA3_ENTERPRISE WPA2_WPA3_ENTERPRISE WPA_ENTERPRISE MAX'), WIFI_AUTH_WPA2_ENTERPRISE: 5 };
const WPA2 = 3;
const REASONS = {
  ...names('WIFI_REASON_', 'UNSPECIFIED AUTH_EXPIRE AUTH_LEAVE ASSOC_EXPIRE ASSOC_TOOMANY NOT_AUTHED NOT_ASSOCED ASSOC_LEAVE ASSOC_NOT_AUTHED DISASSOC_PWRCAP_BAD DISASSOC_SUPCHAN_BAD BSS_TRANSITION_DISASSOC IE_INVALID MIC_FAILURE 4WAY_HANDSHAKE_TIMEOUT GROUP_KEY_UPDATE_TIMEOUT IE_IN_4WAY_DIFFERS GROUP_CIPHER_INVALID PAIRWISE_CIPHER_INVALID AKMP_INVALID UNSUPP_RSN_IE_VERSION INVALID_RSN_IE_CAP 802_1X_AUTH_FAILED CIPHER_SUITE_REJECTED', 1),
  WIFI_REASON_DISASSOC_DUE_TO_INACTIVITY: 4,
  ...names('WIFI_REASON_', 'BEACON_TIMEOUT NO_AP_FOUND AUTH_FAIL ASSOC_FAIL HANDSHAKE_TIMEOUT CONNECTION_FAIL AP_TSF_RESET ROAMING ASSOC_COMEBACK_TIME_TOO_LONG SA_QUERY_TIMEOUT NO_AP_FOUND_W_COMPATIBLE_SECURITY NO_AP_FOUND_IN_AUTHMODE_THRESHOLD NO_AP_FOUND_IN_RSSI_THRESHOLD', 200),
};
const WHY = { expired: 2, full: 5, left: 8, password: 15, gone: 200, missing: 201, list: 202, other: 210, weak: 211 };
/** Nobody was heard. */
const SILENT = -128;
/** Milliseconds on a channel: a question and the answers, or only listening. */
const [ASKS, LISTENS] = [120, 360];
const CHANNELS = 13;
/** From this one on the chip only listens until it knows the country: the channels of "01". */
const FREE = 11;
const MOST_GUESTS = 15;
/** Quarters of a dBm that the radio really has: esp_wifi_set_max_tx_power. */
const POWERS = [8, 20, 28, 34, 44, 52, 56, 60, 66, 72, 80];

/** wifi_sta_config_t and wifi_ap_config_t, in the order of their fields. */
type Station = [name: number[], password: number[], method: number, one: number, bssid: number[], channel: number, listen: number, sort: number, threshold: [rssi: number, auth: number, five: number]];
type Point = [name: number[], password: number[], length: number, channel: number, auth: number, hidden: number, most: number, beacon: number];

interface Seen {
  point: AccessPoint;
  rssi: number;
}
class Driver {
  ready = false;
  started = false;
  mode = STA;
  /** wifi_config_t as the program gave it: a union of both. */
  sta: unknown[] | undefined;
  ap: unknown[] | undefined;
  /** Settings go into the flash as well. */
  keeps = true;
  now: 'idle' | 'joining' | 'joined' = 'idle';
  next: Plan | undefined;
  rssi = SILENT;
  found: Seen[] = [];
  search: Plan | undefined;
  scans = 127;
  channel = 1;
  guests: { host: Host; aid: number }[] = [];
  sleep = 1;
  power = 80;
  country: unknown[] = [[48, 49, 0], 1, FREE, 20, 0];
  protocol = [7, 7];
  wide = [1, 1];
  inactive = [6, 300];
  mask = 0;
  heard: ((base: Ref, id: number, data: unknown) => void) | undefined;
  /** Seconds that one look on each channel takes. */
  times: [min: number, max: number, passive: number] = [0, ASKS, LISTENS];
}
const drivers = new WeakMap<Machine, Driver>();
const driverOf = (m: Machine): Driver => {
  let d = drivers.get(m);
  if (!d) drivers.set(m, (d = new Driver()));
  return d;
};
/** In an Arduino sketch WiFi.h has the radio in its hand. */
const byArduino = (m: Machine): boolean => !appOf(m) && !driverOf(m).ready && m.world.net.boards.some((h) => h.uid === m.world.uid);

/** Undefined: the radio can do it. */
const notReady = (m: Machine, started = true): number | undefined => {
  takes(m, 60, 20);
  const d = driverOf(m);
  if (byArduino(m)) return undefined;
  if (!d.ready) {
    m.world.note('wifi init', 'WiFi daha hazır değil. Önce şu ikisi gerekir: wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT(); ve ESP_ERROR_CHECK(esp_wifi_init(&cfg));', 'The WiFi is not ready yet. These two come first: wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT(); and ESP_ERROR_CHECK(esp_wifi_init(&cfg));');
    return NOT_INIT;
  }
  if (!started || d.started) return undefined;
  m.world.note('wifi start', 'WiFi daha çalışmıyor: önce ESP_ERROR_CHECK(esp_wifi_start()); yaz.', 'The WiFi does not run yet: write ESP_ERROR_CHECK(esp_wifi_start()); first.');
  return NOT_STARTED;
};
const modeOf = (m: Machine): number => {
  const host = hostOf(m);
  return byArduino(m) ? (host.own ? AP : 0) | (host.link || host.wish || !host.own ? STA : 0) : driverOf(m).mode;
};
const low = (mac: string): string => mac.toLowerCase();
const authOf = (p: AccessPoint): number => (p.password ? WPA2 : 0);
const strength = (m: Machine, p: AccessPoint): number => Math.round(m.world.net.signal(hostOf(m), p) + (m.world.chance() - 0.5) * 6);
const stationOf = (d: Driver): Station | undefined => d.sta?.[1] as Station | undefined;
const pointOf = (d: Driver): Point | undefined => d.ap?.[0] as Point | undefined;

// ---- What the chip remembers: the group nvs.net80211

const GROUP = 'nvs.net80211';
function keep(m: Machine, d: Driver, which: 'sta' | 'ap', [name, password]: Station | Point): void {
  if (!appOf(m) || !d.keeps) return;
  const { groups } = flashOf(m.world);
  const group = groups.get(GROUP) ?? new Map();
  groups.set(GROUP, group);
  const text = textIn(name);
  group.set(`${which}.ssid`, { type: 'BLOB', value: [text.length, 0, 0, 0, ...name], text });
  group.set(`${which}.pswd`, { type: 'BLOB', value: [...password], text: textIn(password) });
}
function remembered(m: Machine): Station | undefined {
  const group = flashOf(m.world).groups.get(GROUP);
  const [name, password] = ['sta.ssid', 'sta.pswd'].map((key) => group?.get(key)?.value as number[] | undefined);
  return name && password ? [name.slice(4), [...password], 0, 0, [0, 0, 0, 0, 0, 0], 0, 0, 0, [0, 0, 0]] : undefined;
}

// ---- The station

/** On the way into a network the driver tells each step. */
const steps = (m: Machine): void => ['init -> auth (b0)', 'auth -> assoc (0)', 'assoc -> run (10)'].forEach((step) => log(m, 3, TAG, `state: ${step}`));
/** wifi_event_sta_disconnected_t */
function lost(m: Machine, d: Driver, reason: number, point?: AccessPoint): void {
  const name = stationOf(d)?.[0] ?? [];
  const was = d.now;
  d.now = 'idle';
  if (point && was === 'joining') steps(m);
  if (point) log(m, 3, TAG, `state: run -> init (${reason === WHY.left ? 0 : (reason * 256).toString(16)})`);
  post(m, WIFI_EVENT, EV('STA_DISCONNECTED'), [padded(textIn(name), 32), textIn(name).length, macBytes(point?.bssid ?? '00:00:00:00:00:00'), reason, point ? (was === 'joined' ? d.rssi : strength(m, point)) : SILENT]);
}
/** The network says how it went. */
function heard(m: Machine, how: Standing): void {
  const d = driverOf(m);
  const host = hostOf(m);
  const name = textIn(stationOf(d)?.[0] ?? []);
  explainJoin(m.world, host, how, name);
  if (how === 'joined') {
    const { to } = host.link!;
    d.now = 'joined';
    d.rssi = strength(m, to);
    log(m, 3, TAG, `new:<${to.channel},0>, old:<${d.channel},0>, ap:<255,255>, sta:<${to.channel},0>, prof:1`);
    steps(m);
    log(m, 3, TAG, `connected with ${to.name}, aid = 1, channel ${to.channel}, BW20, bssid = ${low(to.bssid)}`);
    log(m, 3, TAG, `security: ${to.password ? 'WPA2-PSK' : 'Open'}, phy: bgn, rssi: ${d.rssi}`);
    if (d.sleep) log(m, 3, TAG, `pm start, type: ${d.sleep}`);
    if (to.channel !== d.channel) post(m, WIFI_EVENT, EV('HOME_CHANNEL_CHANGE'), [d.channel, 0, to.channel, 0]);
    d.channel = to.channel;
    post(m, WIFI_EVENT, EV('STA_CONNECTED'), [padded(to.name, 32), to.name.length, macBytes(to.bssid), to.channel, authOf(to), 1]);
    if (appOf(m) && !stackOf(m).sta) m.world.note('no sta netif', 'Kart ağa girdi ama adres alamaz, çünkü ağ arayüzü yok. esp_wifi_init satırından önce esp_netif_create_default_wifi_sta(); yaz.', 'The board has joined the network but gets no address, because there is no network interface. Write esp_netif_create_default_wifi_sta(); before esp_wifi_init.');
    return;
  }
  const { why } = host.wish ?? {};
  // ESP-IDF does not try again by itself: the program has to.
  host.wish = undefined;
  if (how === 'lost') return lost(m, d, WHY.gone, host.left);
  const point = m.world.net.points().find((p) => p.name === name);
  lost(m, d, how === 'missing' ? WHY.missing : WHY[why ?? 'password'], how === 'missing' ? undefined : point);
}

function connect(m: Machine): number {
  takes(m, 400, 300);
  if (byArduino(m)) return again(m) ? OK : NO_NAME;
  const no = notReady(m);
  if (no !== undefined) return no;
  const [d, host] = [driverOf(m), hostOf(m)];
  const { net } = m.world;
  if (!(d.mode & STA)) return BAD_MODE;
  const config = stationOf(d);
  const name = textIn(config?.[0] ?? []);
  if (!config || !name) {
    m.world.note('no ssid', 'esp_wifi_connect hangi ağa gireceğini bilmiyor: ağın adı boş. Önce esp_wifi_set_config(WIFI_IF_STA, &wifi_config); ile adı ve parolayı ver.', 'esp_wifi_connect does not know which network to join: its name is empty. Give the name and the password with esp_wifi_set_config(WIFI_IF_STA, &wifi_config); first.');
    return NO_NAME;
  }
  if (d.now !== 'idle') {
    log(m, d.now === 'joining' ? 1 : 2, TAG, d.now === 'joining' ? 'sta is connecting, return error' : 'sta is connected, disconnect before connecting to new ap');
    return CONN;
  }
  const password = textIn(config[1]);
  const now = clock(m);
  d.now = 'joining';
  host.hasty = config[2] === 0;
  host.told = (how) => heard(m, how);
  const only = config[3] ? net.points().find((p) => p.bssid === macText(config[4])) : undefined;
  net.joins(host, name, password, now, 1, only);
  const near = net.found(host).find((x) => x.point.name === name && (!only || x.point === only))?.point;
  const least = password ? Math.max(WPA2, config[8][1]) : config[8][1];
  // Another security than the one it asks for counts as not found, and so does a number of a radio that nobody has.
  const other = (config[3] && !only) || !near ? undefined : near.password && !password ? WHY.other : authOf(near) < least && !(near.password && least > WPA2) ? WHY.weak : undefined;
  const all = (CHANNELS * ASKS + (CHANNELS - FREE) * (LISTENS - ASKS)) / 1000;
  const fails = other !== undefined || (!!config[3] && !only);
  const took = fails || !near ? all : near.password && near.password !== password ? 2.8 + 0.6 * m.world.chance() : 0.15 + 0.4 * m.world.chance();
  host.wish!.ready = now + took;
  if (fails) {
    host.wish = undefined;
    if (other === WHY.weak) m.world.note('weak ap', `"${name}" ağının parolası yok, ama programda parola var. Kart bu yüzden daha zayıf korunan bu ağa girmez (neden ${other}). Parolayı boş bırak.`, `The network "${name}" has no password, but the program gives one. So the board does not join this network with its weaker protection (reason ${other}). Leave the password empty.`);
    else if (other === WHY.other) m.world.note('needs password', `"${name}" ağı parola istiyor, programda ise parola boş (neden ${other}).`, `The network "${name}" wants a password, but in the program it is empty (reason ${other}).`);
  }
  d.next = plan(m, took + 1e-6, () => {
    if (fails) return lost(m, d, other ?? WHY.missing);
    net.tend(Math.max(clock(m), now + took));
  });
  return OK;
}
function leave(m: Machine, d: Driver): void {
  if (d.now === 'idle') return;
  const host = hostOf(m);
  const point = host.link?.to;
  drop(m, d.next);
  m.world.net.parts(host, clock(m));
  lost(m, d, WHY.left, point);
}
function disconnect(m: Machine): number {
  if (byArduino(m)) return leaveArduino(m), OK;
  const no = notReady(m);
  if (no !== undefined) return no;
  leave(m, driverOf(m));
  return OK;
}

// ---- The access point

const nameOf = (m: Machine, c: Point | undefined): string => {
  const name = c && (c[2] ? String.fromCharCode(...c[0].slice(0, c[2])) : textIn(c[0]));
  // Without a name of its own it takes the last numbers of its address.
  return name || `ESP_${ownPoint(hostOf(m).mac).replaceAll(':', '').slice(6)}`;
};
function open(m: Machine, d: Driver): void {
  const c = pointOf(d);
  const host = hostOf(m);
  const { ap } = stackOf(m);
  const password = c?.[4] ? textIn(c[1]) : '';
  const channel = (host.link?.to.channel ?? c?.[3]) || 1;
  d.channel = channel;
  d.guests = [];
  const gateway = ap?.addresses[0] ? Ip.from(ap.addresses[0]).toText() : '192.168.4.1';
  m.world.net.opens(host, new AccessPoint(nameOf(m, c), password, { channel, gateway, host, hidden: !!c?.[5], most: Math.min(MOST_GUESTS, c?.[6] || 4) }), clock(m));
  host.visited = () => visits(m, d);
  if (ap) ap.moved = () => d.started && d.mode & AP && open(m, d);
  if (c && !c[4] && textIn(c[1])) m.world.note('ap open', 'Programda parola var ama .ap.authmode yazılmamış: 0, WIFI_AUTH_OPEN demektir. Ağ bu yüzden parolasız açıldı. .authmode = WIFI_AUTH_WPA2_PSK yaz.', 'The program gives a password, but .ap.authmode is missing: 0 means WIFI_AUTH_OPEN. So the network opened without a password. Write .authmode = WIFI_AUTH_WPA2_PSK.');
  if (appOf(m) && !ap) m.world.note('no ap netif', 'Kartın ağı açıldı ama ağ arayüzü yok: ağa girenler adres alamaz. esp_wifi_init satırından önce esp_netif_create_default_wifi_ap(); yaz.', 'The network of the board is open, but there is no network interface: whoever joins gets no address. Write esp_netif_create_default_wifi_ap(); before esp_wifi_init.');
}
/** Somebody came into the network of this board, or left it. */
function visits(m: Machine, d: Driver): void {
  const inside = [...(hostOf(m).own?.guests.keys() ?? [])];
  for (const g of d.guests.filter((x) => !inside.includes(x.host))) {
    log(m, 3, TAG, `station: ${low(g.host.mac)} leave, AID = ${g.aid}, reason = ${WHY.left}`);
    post(m, WIFI_EVENT, EV('AP_STADISCONNECTED'), [macBytes(g.host.mac), g.aid, 0, WHY.left]);
  }
  d.guests = d.guests.filter((x) => inside.includes(x.host));
  for (const host of inside.filter((h) => !d.guests.some((x) => x.host === h))) {
    let aid = 1;
    while (d.guests.some((x) => x.aid === aid)) aid++;
    d.guests.push({ host, aid });
    log(m, 3, TAG, `station: ${low(host.mac)} join, AID=${aid}, bgn, 20`);
    post(m, WIFI_EVENT, EV('AP_STACONNECTED'), [macBytes(host.mac), aid, 0]);
    plan(m, 0.3 + 0.5 * m.world.chance(), () => {
      const ip = hostOf(m).own?.guests.get(host);
      const { ap } = stackOf(m);
      if (!ip || !ap || ap.dhcp !== 1) return;
      log(m, 3, 'esp_netif_lwip', `DHCP server assigned IP to a client, IP is: ${ip}`);
      post(m, IP_EVENT, IP_EVENTS.IP_EVENT_AP_STAIPASSIGNED, [ap.handle, [Ip.of(ip).number], macBytes(host.mac)]);
    });
  }
}

// ---- On and off

function change(m: Machine, d: Driver, was: number, now: number): void {
  const host = hostOf(m);
  host.on = !!now;
  if (was & ~now & STA) (leave(m, d), post(m, WIFI_EVENT, EV('STA_STOP')));
  if (was & ~now & AP) {
    m.world.net.shuts(host, clock(m));
    d.guests = [];
    post(m, WIFI_EVENT, EV('AP_STOP'));
  }
  if (!now) return;
  const both = [now & STA ? `sta (${low(host.mac)})` : '', now & AP ? `softAP (${low(ownPoint(host.mac))})` : ''].filter(Boolean).join(' + ');
  log(m, 3, TAG, `mode : ${both}`);
  if (!was) log(m, 3, TAG, 'enable tsf');
  if (now & ~was & STA) post(m, WIFI_EVENT, EV('STA_START'));
  if (now & ~was & AP) (open(m, d), post(m, WIFI_EVENT, EV('AP_START')));
}
const init = (m: Machine, config: Ref): number => {
  takes(m, 5000, 45_000);
  if (!hasWifi(m)) return NEVER;
  const d = driverOf(m);
  if (!config || fields(config).at(-1) !== MAGIC) {
    m.world.note('wifi config', 'esp_wifi_init boş ayarla çalışmaz. Şöyle yaz: wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();', 'esp_wifi_init does not work with empty settings. Write: wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();');
    return WRONG;
  }
  if (d.ready) return OK;
  if (fields(config)[NVS_AT] && !nvsReady(m)) {
    m.world.note('wifi nvs', 'WiFi ayarlarını kartın belleğinde (NVS) saklar, orası ise daha hazır değil. app_main içinde ilk iş ESP_ERROR_CHECK(nvs_flash_init()); yaz.', 'The WiFi keeps its settings in the memory called NVS, and that is not ready yet. Write ESP_ERROR_CHECK(nvs_flash_init()); first in app_main.');
    return NO_NVS;
  }
  d.ready = true;
  d.keeps = true;
  const known = appOf(m) && remembered(m);
  if (known) d.sta = [undefined, known];
  return OK;
};
const start = (m: Machine): number => {
  const no = notReady(m, false);
  if (no !== undefined) return no;
  const d = driverOf(m);
  if (d.started || byArduino(m)) return OK;
  takes(m, 5000, 60_000);
  d.started = true;
  change(m, d, 0, d.mode);
  return OK;
};
const stop = (m: Machine): number => {
  const no = notReady(m, false);
  if (no !== undefined) return no;
  const d = driverOf(m);
  if (!d.started) return OK;
  change(m, d, d.mode, 0);
  drop(m, d.search);
  d.search = undefined;
  d.started = false;
  return OK;
};
const setMode = (m: Machine, mode: number): number => {
  const no = notReady(m, false);
  if (no !== undefined) return no;
  if (mode < 0 || mode > 3) return WRONG;
  const d = driverOf(m);
  const was = d.mode;
  d.mode = mode;
  if (d.started && was !== mode) change(m, d, was, mode);
  return OK;
};

const macText = (bytes: readonly number[]): string => bytes.map((b) => (b & 255).toString(16).padStart(2, '0').toUpperCase()).join(':');
const setConfig = (m: Machine, which: number, config: Ref): number => {
  const no = notReady(m, false);
  if (no !== undefined) return no;
  const d = driverOf(m);
  if (!config) return WRONG;
  if (which !== 0 && which !== 1) return BAD_IF;
  if (!byArduino(m) && !(d.mode & (which ? AP : STA))) {
    m.world.note('wifi mode', which ? 'Bu ayar kartın kendi ağı için, ama WiFi yalnız istasyon olarak çalışıyor. Önce esp_wifi_set_mode(WIFI_MODE_AP); ya da WIFI_MODE_APSTA yaz.' : 'Bu ayar istasyon için, ama WiFi istasyon olarak çalışmıyor. Önce esp_wifi_set_mode(WIFI_MODE_STA); yaz.', which ? 'This setting is for the own network of the board, but the WiFi works as a station only. Write esp_wifi_set_mode(WIFI_MODE_AP); or WIFI_MODE_APSTA first.' : 'This setting is for the station, but the WiFi does not work as one. Write esp_wifi_set_mode(WIFI_MODE_STA); first.');
    return BAD_MODE;
  }
  const taken = copy(fields(config)) as unknown[];
  if (which) {
    const c = taken[0] as Point;
    if (c[4] === 1) return log(m, 1, TAG, 'soft-AP does not support WEP'), WRONG;
    const password = textIn(c[1]);
    if (c[4] && password.length < 8) {
      m.world.note('ap password', `"${password}" parolası çok kısa, ayar bu yüzden alınmadı. WPA2 için parola en az 8 harf olmalı. Parolasız ağ için .authmode = WIFI_AUTH_OPEN yaz.`, `The password "${password}" is too short, so the setting was not taken. WPA2 needs at least 8 letters. For a network without a password write .authmode = WIFI_AUTH_OPEN.`);
      return BAD_PASSWORD;
    }
    d.ap = taken;
    keep(m, d, 'ap', c);
    if (d.started && d.mode & AP) open(m, d);
    return OK;
  }
  if (d.now === 'joining') return log(m, 1, TAG, 'sta is connecting, cannot set config'), BUSY;
  const c = taken[1] as Station;
  d.sta = taken;
  if (textIn(c[1]).length >= 8 && c[8][1] < WPA2) log(m, 2, TAG, `Password length matches WPA2 standards, authmode threshold changes from OPEN to WPA2`);
  keep(m, d, 'sta', c);
  return OK;
};
const getConfig = (m: Machine, which: number, to: Ref): number => {
  const no = notReady(m, false);
  if (no !== undefined) return no;
  if (which !== 0 && which !== 1) return BAD_IF;
  const d = driverOf(m);
  const [list, known] = [fields(to)[which ? 0 : 1] as unknown[], which ? pointOf(d) : stationOf(d)];
  if (known) into(list, known);
  else if (which) into(list, [padded(nameOf(m, undefined), 32), new Array<number>(64).fill(0), nameOf(m, undefined).length, 1, 0, 0, 4, 100]);
  else if (byArduino(m)) {
    const { link, wish } = hostOf(m);
    into(list, [padded(link?.to.name ?? wish?.name ?? '', 32), padded(wish?.password ?? '', 64)]);
  }
  return OK;
};

// ---- Who is around

function scan(m: Machine, config: unknown, block: number): number {
  const no = notReady(m);
  if (no !== undefined) return no;
  const [d, host] = [driverOf(m), hostOf(m)];
  if (!(modeOf(m) & STA)) return BAD_MODE;
  if (d.search || d.now === 'joining') {
    log(m, 2, TAG, d.search ? 'sta_scan: STA is scanning' : 'sta is connecting, cannot scan');
    return BUSY;
  }
  const c = config instanceof Ref ? (fields(config) as [name: unknown, bssid: unknown, channel: number, hidden: number, type: number, time: [[min: number, max: number], passive: number]]) : undefined;
  const [[, most] = [0, 0], listens = 0] = c?.[5] ?? [];
  const passive = c?.[4] === 1;
  const channels = c?.[2] ? [c[2]] : Array.from({ length: CHANNELS }, (_, i) => i + 1);
  const ms = channels.reduce((sum, n) => sum + (passive || n > FREE ? listens || d.times[2] : most || d.times[1]), 0);
  const only = { name: c?.[0] instanceof Ref ? textIn(c[0].at.slice(c[0].i)) : undefined, bssid: c?.[1] instanceof Ref ? macText(c[1].at.slice(c[1].i, c[1].i + 6) as number[]) : undefined };
  d.found = [];
  const look = (): void => {
    d.search = undefined;
    const now = clock(m);
    m.world.net.tend(now);
    const all = m.world.net.found(host).filter(({ point: p }) => (!p.hidden || c?.[3]) && channels.includes(p.channel) && (only.name === undefined || p.name === only.name) && (only.bssid === undefined || p.bssid === only.bssid));
    m.world.net.watch?.scanned(host, all.map((f) => f.point), now - ms / 1000);
    d.found = all.map(({ point }) => ({ point, rssi: strength(m, point) })).sort((a, b) => b.rssi - a.rssi);
    d.scans = (d.scans + 1) & 255 || 128;
    if (d.ready) post(m, WIFI_EVENT, EV('SCAN_DONE'), [0, d.found.length, d.scans]);
  };
  if (!block) {
    d.search = plan(m, ms / 1000, look);
    return OK;
  }
  const end = m.time + ms * 1000;
  d.search = { at: end, act: () => {} };
  m.wait = { until: end, test: () => (m.time >= end ? (look(), OK) : undefined) };
  return OK;
}
/** wifi_ap_record_t */
const record = (m: Machine, { point, rssi }: Seen): unknown[] => [macBytes(point.bssid), padded(point.hidden ? '' : point.name, 33), m.world.net.channelFor(hostOf(m), point as never) ?? point.channel, 0, rssi, authOf(point), point.password ? 4 : 0, point.password ? 4 : 0, 0, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, [[0, 0, 0], 0, 0, 0, 0], [0, 0, 0, 0], 1, 0, 0];
const records = (m: Machine, count: Ref, to: Ref): number => {
  const no = notReady(m);
  if (no !== undefined) return no;
  if (!count || !to) return WRONG;
  const d = driverOf(m);
  const room = Math.min(count.at[count.i] as number, d.found.length);
  for (let i = 0; i < room; i++) {
    const at = to.at[to.i + i];
    if (!Array.isArray(at)) return m.stop(`Listede ${i} ağ için yer var, ama program ${count.at[count.i]} tane istedi. Gerçek kartta arkadaki değişkenler bozulur.`, `The list has room for ${i} networks, but the program asked for ${count.at[count.i]}. On a real board this spoils the variables behind it.`);
    into(at, record(m, d.found[i]!));
  }
  put(count, room);
  // The list of the chip is empty after this.
  d.found = [];
  return OK;
};
const linked = (m: Machine): Seen | undefined => {
  const { link } = hostOf(m);
  return link && (driverOf(m).now === 'joined' || byArduino(m)) ? { point: link.to, rssi: strength(m, link.to) } : undefined;
};
const own = (m: Machine, to: unknown, run: () => unknown, started = false): number => {
  const no = notReady(m, started);
  if (no !== undefined) return no;
  if (!to) return WRONG;
  put(to, run());
  return OK;
};

// ---- esp_wifi_default.h

/** What the system does with the events of the radio before the program hears of them. */
function follow(m: Machine): number {
  const d = driverOf(m);
  if (d.heard) return OK;
  const stack = stackOf(m);
  const inner = (base: Ref, id: number, data: unknown): void => {
    const { sta, ap } = stack;
    if (base === IP_EVENT && id === IP_EVENTS.IP_EVENT_STA_GOT_IP && sta) {
      const [ip, mask, gw] = (fields(data)[1] as number[][]).map(([n]) => Ip.from(n!).toText());
      log(m, 3, 'esp_netif_handlers', `sta ip: ${ip}, mask: ${mask}, gw: ${gw}`);
    }
    if (base !== WIFI_EVENT) return;
    if (id === EV('STA_CONNECTED') && sta && d.now === 'joined') goesUp(m, sta);
    if (id === EV('STA_DISCONNECTED') || id === EV('STA_STOP')) sta?.up && goesDown(m, sta);
    if (id === EV('AP_START') && ap) netifOpens(m, ap);
    if (id === EV('AP_STOP') && ap) [ap.up, ap.dhcp] = [false, ap.dhcp === 1 ? 0 : ap.dhcp];
  };
  const no = listen(m, inner);
  if (no === OK) d.heard = inner;
  return no;
}
function create(m: Machine, kind: 'sta' | 'ap', from?: unknown[]): unknown {
  takes(m, 500, 200);
  const stack = stackOf(m);
  // esp_netif_inherent_config_t
  const [, , info, , , key, desc, prio] = from ?? [];
  const text = (v: unknown): string | undefined => (v instanceof Ref ? textIn(v.at.slice(v.i)) : undefined);
  const at = info instanceof Ref ? (fields(info) as number[][]).map(([n]) => n!) : undefined;
  const n = addNetif(m, new Netif(kind, from && { key: text(key)!, desc: text(desc)!, prio: prio as number, ...(at && { addresses: at as [number, number, number] }) }));
  stack[kind] = n;
  if (follow(m) !== OK) {
    log(m, 1, 'wifi_init_default', 'esp_event_handler_register failed');
    return m.stop('Varsayılan olay döngüsü yok, gerçek kart burada ESP_ERR_INVALID_STATE ile durur ve baştan başlar. Bu satırdan önce ESP_ERROR_CHECK(esp_event_loop_create_default()); yaz.', 'There is no default event loop. A real board stops here with ESP_ERR_INVALID_STATE and starts again. Write ESP_ERROR_CHECK(esp_event_loop_create_default()); before this line.');
  }
  return n.handle;
}

const stays = (started = false) => (m: Machine): number => notReady(m, started) ?? OK;
const FUNCTIONS: Functions = {
  'esp_err_t esp_wifi_init(const wifi_init_config_t* config)': init,
  'esp_err_t esp_wifi_deinit()': (m: Machine) => {
    const d = driverOf(m);
    if (!d.ready) return NOT_INIT;
    if (d.started) return NOT_STOPPED;
    d.ready = false;
    return OK;
  },
  'esp_err_t esp_wifi_set_mode(wifi_mode_t mode)': setMode,
  'esp_err_t esp_wifi_get_mode(wifi_mode_t* to)': (m: Machine, to: unknown) => own(m, to, () => modeOf(m)),
  'esp_err_t esp_wifi_start()': start,
  'esp_err_t esp_wifi_stop()': stop,
  'esp_err_t esp_wifi_restore()': (m: Machine) => {
    const no = notReady(m, false);
    if (no !== undefined) return no;
    const d = driverOf(m);
    flashOf(m.world).groups.delete(GROUP);
    d.sta = d.ap = undefined;
    d.mode = STA;
    return OK;
  },
  'esp_err_t esp_wifi_connect()': connect,
  'esp_err_t esp_wifi_disconnect()': disconnect,
  'esp_err_t esp_wifi_clear_fast_connect()': stays(),
  'esp_err_t esp_wifi_deauth_sta(uint16_t aid)': (m: Machine, aid: number) => {
    const no = notReady(m);
    if (no !== undefined) return no;
    const d = driverOf(m);
    if (!(modeOf(m) & AP)) return BAD_MODE;
    for (const g of [...d.guests]) if (!aid || g.aid === aid) m.world.net.parts(g.host, clock(m));
    return OK;
  },
  'esp_err_t esp_wifi_scan_start(const wifi_scan_config_t* config, bool block)': scan,
  'esp_err_t esp_wifi_scan_stop()': (m: Machine) => {
    const d = driverOf(m);
    const no = notReady(m);
    if (no !== undefined) return no;
    if (d.search) post(m, WIFI_EVENT, EV('SCAN_DONE'), [1, 0, d.scans]);
    drop(m, d.search);
    d.search = undefined;
    return OK;
  },
  'esp_err_t esp_wifi_set_scan_parameters(const wifi_scan_default_params_t* config)': (m: Machine, config: Ref) => {
    const no = notReady(m);
    if (no !== undefined) return no;
    const [[[min, max], passive]] = (config ? fields(config) : [[[0, ASKS], LISTENS]]) as [[[number, number], number]];
    driverOf(m).times = [min, max || ASKS, passive || LISTENS];
    return OK;
  },
  'esp_err_t esp_wifi_scan_get_ap_num(uint16_t* to)': (m: Machine, to: unknown) => own(m, to, () => driverOf(m).found.length, true),
  'esp_err_t esp_wifi_scan_get_ap_records(uint16_t* count, wifi_ap_record_t* to)': records,
  'esp_err_t esp_wifi_scan_get_ap_record(wifi_ap_record_t* to)': (m: Machine, to: Ref) => {
    const no = notReady(m);
    if (no !== undefined) return no;
    const one = driverOf(m).found.shift();
    return one ? (into(fields(to), record(m, one)), OK) : ERRORS.ESP_FAIL;
  },
  'esp_err_t esp_wifi_clear_ap_list()': (m: Machine) => notReady(m) ?? ((driverOf(m).found = []), OK),
  'esp_err_t esp_wifi_sta_get_ap_info(wifi_ap_record_t* to)': (m: Machine, to: Ref) => {
    const no = notReady(m, false);
    if (no !== undefined) return no;
    const seen = linked(m);
    if (!seen) return NOT_CONNECTED;
    into(fields(to), record(m, seen));
    return OK;
  },
  'esp_err_t esp_wifi_sta_get_rssi(int* to)': (m: Machine, to: unknown) => (linked(m) ? own(m, to, () => linked(m)!.rssi) : NOT_CONNECTED),
  'esp_err_t esp_wifi_sta_get_aid(uint16_t* to)': (m: Machine, to: unknown) => own(m, to, () => Number(!!linked(m))),
  'esp_err_t esp_wifi_sta_get_negotiated_phymode(wifi_phy_mode_t* to)': (m: Machine, to: unknown) => (linked(m) ? own(m, to, () => 4) : NOT_CONNECTED),
  'esp_err_t esp_wifi_ap_get_sta_list(wifi_sta_list_t* to)': (m: Machine, to: Ref) => {
    const no = notReady(m, false);
    if (no !== undefined) return no;
    if (!(modeOf(m) & AP)) return BAD_MODE;
    const guests = [...(hostOf(m).own?.guests.keys() ?? [])].slice(0, MOST_GUESTS);
    const [list] = fields(to) as [unknown[][]];
    guests.forEach((g, i) => into(list[i]!, [macBytes(g.mac), Math.round(-38 - 10 * m.world.chance()), 1, 1, 1, 0, 0, 0, 0, 0, 0]));
    fields(to)[1] = guests.length;
    return OK;
  },
  'esp_err_t esp_wifi_ap_get_sta_aid(any mac, uint16_t* to)': (m: Machine, mac: Ref, _t: unknown, to: unknown) => {
    const g = driverOf(m).guests.find((x) => x.host.mac === macText(mac.at.slice(mac.i, mac.i + 6) as number[]));
    return own(m, to, () => g?.aid ?? 0) || (g ? OK : ERRORS.ESP_ERR_NOT_FOUND);
  },
  'esp_err_t esp_wifi_set_config(wifi_interface_t which, wifi_config_t* config)': setConfig,
  'esp_err_t esp_wifi_get_config(wifi_interface_t which, wifi_config_t* to)': getConfig,
  'esp_err_t esp_wifi_set_storage(wifi_storage_t where)': (m: Machine, where: number) => notReady(m, false) ?? ((driverOf(m).keeps = !where), OK),
  // How much the radio sleeps does not change what arrives.
  'esp_err_t esp_wifi_set_ps(wifi_ps_type_t type)': (m: Machine, type: number) => notReady(m, false) ?? (type < 0 || type > 2 ? WRONG : ((driverOf(m).sleep = type), OK)),
  'esp_err_t esp_wifi_get_ps(wifi_ps_type_t* to)': (m: Machine, to: unknown) => own(m, to, () => driverOf(m).sleep),
  'esp_err_t esp_wifi_set_protocol(wifi_interface_t which, uint8_t bits)': (m: Machine, which: number, bits: number) => notReady(m, false) ?? ((driverOf(m).protocol[which] = bits), OK),
  'esp_err_t esp_wifi_get_protocol(wifi_interface_t which, uint8_t* to)': (m: Machine, which: number, to: unknown) => own(m, to, () => driverOf(m).protocol[which]),
  'esp_err_t esp_wifi_set_bandwidth(wifi_interface_t which, wifi_bandwidth_t width)': (m: Machine, which: number, width: number) => notReady(m, false) ?? (width < 1 || width > 2 ? WRONG : ((driverOf(m).wide[which] = width), OK)),
  'esp_err_t esp_wifi_get_bandwidth(wifi_interface_t which, wifi_bandwidth_t* to)': (m: Machine, which: number, to: unknown) => own(m, to, () => driverOf(m).wide[which]),
  'esp_err_t esp_wifi_set_country(const wifi_country_t* country)': (m: Machine, from: Ref) => notReady(m, false) ?? (from ? ((driverOf(m).country = copy(fields(from)) as unknown[]), OK) : WRONG),
  'esp_err_t esp_wifi_get_country(wifi_country_t* to)': (m: Machine, to: Ref) => notReady(m, false) ?? (into(fields(to), driverOf(m).country), OK),
  'esp_err_t esp_wifi_set_country_code(text country, bool other)': (m: Machine, country: string) => notReady(m, false) ?? (/^(?:[A-Z]{2}|01)/.test(country) ? ((driverOf(m).country = [padded(country.slice(0, 2), 3), 1, country === 'US' ? 11 : country.startsWith('01') ? FREE : 13, 20, 0]), OK) : WRONG),
  'esp_err_t esp_wifi_get_country_code(char* to)': (m: Machine, to: Ref) => notReady(m, false) ?? ((driverOf(m).country[0] as number[]).forEach((c, i) => (to.at[to.i + i] = c)), OK),
  'esp_err_t esp_wifi_set_mac(wifi_interface_t which, any mac)': (m: Machine) => {
    m.world.note('set mac', 'Kartın adresi burada değişmez: masadaki her kartın kendi adresi vardır. esp_wifi_get_mac onu verir.', 'The address of a board does not change here: each board on the desk has its own. esp_wifi_get_mac gives it.');
    return notReady(m, false) ?? NEVER;
  },
  'esp_err_t esp_wifi_set_max_tx_power(int8_t power)': (m: Machine, power: number) => notReady(m) ?? (power < 8 || power > 84 ? WRONG : ((driverOf(m).power = POWERS.findLast((p) => p <= power)!), OK)),
  'esp_err_t esp_wifi_get_max_tx_power(int8_t* to)': (m: Machine, to: unknown) => own(m, to, () => driverOf(m).power, true),
  'esp_err_t esp_wifi_beacon_offset_sample_beacon()': (m: Machine) => notReady(m) ?? OK,
  'esp_err_t esp_wifi_set_inactive_time(wifi_interface_t which, uint16_t seconds)': (m: Machine, which: number, s: number) => notReady(m) ?? (s < (which ? 10 : 3) ? WRONG : ((driverOf(m).inactive[which] = s), OK)),
  'esp_err_t esp_wifi_get_inactive_time(wifi_interface_t which, uint16_t* to)': (m: Machine, which: number, to: unknown) => own(m, to, () => driverOf(m).inactive[which], true),
  'esp_err_t esp_wifi_set_event_mask(uint32_t mask)': (m: Machine, mask: number) => notReady(m, false) ?? ((driverOf(m).mask = mask), OK),
  'esp_err_t esp_wifi_get_event_mask(uint32_t* to)': (m: Machine, to: unknown) => own(m, to, () => driverOf(m).mask),
  'esp_err_t esp_wifi_config_11b_rate(wifi_interface_t which, bool off)': stays(),
  'esp_err_t esp_wifi_set_dynamic_cs(bool on)': stays(),
  'esp_err_t esp_wifi_set_rssi_threshold(int32_t rssi)': stays(),
  ...Object.fromEntries(
    (['esp_err_t esp_wifi_set_channel(uint8_t channel, int second)', 'esp_err_t esp_wifi_get_channel(uint8_t* channel, int* second)', 'esp_err_t esp_wifi_get_mac(int interface, uint8_t* mac)'] as const).flatMap((key) => {
      const run = ESP_WIFI.functions![key];
      // These two only work while the radio is on.
      return run ? [[key, (m: Machine, ...values: never[]) => (appOf(m) ? notReady(m, key.includes('channel')) : undefined) ?? run(m, ...values)]] : [];
    }),
  ),
  'esp_netif_t* esp_netif_create_default_wifi_sta()': (m: Machine) => create(m, 'sta'),
  'esp_netif_t* esp_netif_create_default_wifi_ap()': (m: Machine) => create(m, 'ap'),
  'esp_netif_t* esp_netif_create_wifi(wifi_interface_t which, const esp_netif_inherent_config_t* config)': (m: Machine, which: number, config: Ref) => create(m, which ? 'ap' : 'sta', fields(config)),
  'void esp_netif_destroy_default_wifi(void* netif)': (m: Machine, h: unknown) => {
    const [stack, d] = [stackOf(m), driverOf(m)];
    const n = stack.all.find((x) => x.handle === h || (h instanceof Ref && x.handle.at === h.at));
    if (!n) return;
    drop(m, n.next);
    stack.all = stack.all.filter((x) => x !== n);
    stack[n.kind] = undefined;
    if (stack.sta || stack.ap || !d.heard) return;
    unlisten(m, d.heard);
    d.heard = undefined;
  },
  'esp_err_t esp_wifi_set_default_wifi_sta_handlers()': follow,
  'esp_err_t esp_wifi_clear_default_wifi_driver_and_handlers(void* netif)': (_m: Machine, h: unknown) => (h ? OK : WRONG),
  'esp_err_t esp_wifi_set_default_wifi_ap_handlers()': follow,
  'esp_err_t esp_wifi_ap_get_sta_list_with_ip(const wifi_sta_list_t* from, wifi_sta_mac_ip_list_t* to)': (m: Machine, from: Ref, to: Ref) => {
    const [list, count] = fields(from) as [[number[]][], number];
    const guests = [...(hostOf(m).own?.guests ?? [])];
    const [pairs] = fields(to) as [unknown[][]];
    for (let i = 0; i < count; i++) into(pairs[i]!, [list[i]![0], [Ip.of(guests.find(([h]) => h.mac === macText(list[i]![0]))?.[1] ?? '').number]]);
    fields(to)[1] = count;
    return OK;
  },
};

const MAGIC = 0x1f2f3f4f;
/** The fields of wifi_init_config_t that are numbers, and what WIFI_INIT_CONFIG_DEFAULT() puts in. */
const SETTINGS: [name: string, value: number][] = [['static_rx_buf_num', 10], ['dynamic_rx_buf_num', 32], ['tx_buf_type', 1], ['static_tx_buf_num', 0], ['dynamic_tx_buf_num', 32], ['rx_mgmt_buf_type', 0], ['rx_mgmt_buf_num', 5], ['cache_tx_buf_num', 0], ['csi_enable', 0], ['ampdu_rx_enable', 1], ['ampdu_tx_enable', 1], ['amsdu_tx_enable', 0], ['nvs_enable', 1], ['nano_enable', 0], ['rx_ba_win', 6], ['wifi_task_core_id', 0], ['beacon_max_len', 752], ['mgmt_sbuf_num', 32], ['feature_caps', 0], ['sta_disconnected_pm', 1], ['espnow_max_encrypt_num', 7], ['tx_hetb_queue_num', 1], ['dump_hesigb_enable', 0], ['magic', MAGIC]];
const NVS_AT = SETTINGS.findIndex(([name]) => name === 'nvs_enable');
const bits = (...list: string[]): string => list.map((name) => `uint32_t ${name}: 1;`).join(' ');

/** esp_wifi_types.h, without what esp_now.h needs of it too. */
export const WIFI_TYPES: Library = {
  constants: {
    WIFI_MODE_NULL: 0,
    WIFI_MODE_STA: STA,
    WIFI_MODE_AP: AP,
    WIFI_MODE_APSTA: 3,
    WIFI_MODE_NAN: 4,
    WIFI_MODE_MAX: 5,
    WIFI_IF_STA: 0,
    WIFI_IF_AP: 1,
    ESP_IF_WIFI_STA: 0,
    ESP_IF_WIFI_AP: 1,
    ...names('WIFI_SECOND_CHAN_', 'NONE ABOVE BELOW'),
    ...AUTH,
    ...REASONS,
    ...EVENTS,
    WIFI_FAST_SCAN: 0,
    WIFI_ALL_CHANNEL_SCAN: 1,
    WIFI_CONNECT_AP_BY_SIGNAL: 0,
    WIFI_CONNECT_AP_BY_SECURITY: 1,
    WIFI_SCAN_TYPE_ACTIVE: 0,
    WIFI_SCAN_TYPE_PASSIVE: 1,
    WIFI_PS_NONE: 0,
    WIFI_PS_MIN_MODEM: 1,
    WIFI_PS_MAX_MODEM: 2,
    WIFI_STORAGE_FLASH: 0,
    WIFI_STORAGE_RAM: 1,
    WIFI_COUNTRY_POLICY_AUTO: 0,
    WIFI_COUNTRY_POLICY_MANUAL: 1,
    WIFI_BW_HT20: 1,
    WIFI_BW20: 1,
    WIFI_BW_HT40: 2,
    WIFI_BW40: 2,
    WIFI_PROTOCOL_11B: 1,
    WIFI_PROTOCOL_11G: 2,
    WIFI_PROTOCOL_11N: 4,
    WIFI_PROTOCOL_LR: 8,
    WIFI_PROTOCOL_11AX: 64,
    ...names('WIFI_CIPHER_TYPE_', 'NONE WEP40 WEP104 TKIP CCMP TKIP_CCMP AES_CMAC128 SMS4 GCMP GCMP256 AES_GMAC128 AES_GMAC256 UNKNOWN'),
    ...names('WIFI_PHY_MODE_', 'LR 11B 11G 11A HT20 HT40 HE20 VHT20'),
    WPA3_SAE_PWE_UNSPECIFIED: 0,
    WPA3_SAE_PWE_HUNT_AND_PECK: 1,
    WPA3_SAE_PWE_HASH_TO_ELEMENT: 2,
    WPA3_SAE_PWE_BOTH: 3,
    WIFI_ACTIVE_SCAN_MIN_DEFAULT_TIME: 0,
    WIFI_ACTIVE_SCAN_MAX_DEFAULT_TIME: ASKS,
    WIFI_PASSIVE_SCAN_DEFAULT_TIME: LISTENS,
    ESP_WIFI_MAX_CONN_NUM: MOST_GUESTS,
    WIFI_AP_DEFAULT_MAX_IDLE_PERIOD: 292,
    SAE_H2E_IDENTIFIER_LEN: 32,
    WIFI_INIT_CONFIG_MAGIC: MAGIC,
  },
  objects: { WIFI_EVENT: ['esp_event_base_t', () => WIFI_EVENT] },
  code: `${['wifi_interface_t', 'wifi_second_chan_t', 'wifi_mode_t', 'wifi_auth_mode_t', 'wifi_err_reason_t', 'wifi_event_t', 'wifi_scan_type_t', 'wifi_scan_method_t', 'wifi_sort_method_t', 'wifi_ps_type_t', 'wifi_storage_t', 'wifi_cipher_type_t', 'wifi_bandwidth_t', 'wifi_ant_t', 'wifi_country_policy_t', 'wifi_sae_pwe_method_t', 'wifi_sae_pk_mode_t', 'wifi_phy_mode_t'].map((name) => `typedef int ${name};`).join('\n')}
struct wifi_country_t { char cc[3]; uint8_t schan; uint8_t nchan; int8_t max_tx_power; wifi_country_policy_t policy; };
struct wifi_active_scan_time_t { uint32_t min; uint32_t max; };
struct wifi_scan_time_t { wifi_active_scan_time_t active; uint32_t passive; };
struct wifi_scan_channel_bitmap_t { uint16_t ghz_2_channels; uint32_t ghz_5_channels; };
struct wifi_scan_config_t { uint8_t *ssid; uint8_t *bssid; uint8_t channel; bool show_hidden; wifi_scan_type_t scan_type; wifi_scan_time_t scan_time; uint8_t home_chan_dwell_time; wifi_scan_channel_bitmap_t channel_bitmap; bool coex_background_scan; };
struct wifi_scan_default_params_t { wifi_scan_time_t scan_time; uint8_t home_chan_dwell_time; };
struct wifi_he_ap_info_t { uint8_t bss_color: 6; uint8_t partial_bss_color: 1; uint8_t bss_color_disabled: 1; uint8_t bssid_index; };
struct wifi_ap_record_t { uint8_t bssid[6]; uint8_t ssid[33]; uint8_t primary; wifi_second_chan_t second; int8_t rssi; wifi_auth_mode_t authmode; wifi_cipher_type_t pairwise_cipher; wifi_cipher_type_t group_cipher; wifi_ant_t ant; ${bits('phy_11b', 'phy_11g', 'phy_11n', 'phy_lr', 'phy_11a', 'phy_11ac', 'phy_11ax', 'wps', 'ftm_responder', 'ftm_initiator')} uint32_t reserved: 22; wifi_country_t country; wifi_he_ap_info_t he_ap; wifi_bandwidth_t bandwidth; uint8_t vht_ch_freq1; uint8_t vht_ch_freq2; };
struct wifi_scan_threshold_t { int8_t rssi; wifi_auth_mode_t authmode; uint8_t rssi_5g_adjustment; };
struct wifi_pmf_config_t { bool capable; bool required; };
struct wifi_bss_max_idle_config_t { uint16_t period; bool protected_keep_alive; };
struct wifi_ap_config_t { uint8_t ssid[32]; uint8_t password[64]; uint8_t ssid_len; uint8_t channel; wifi_auth_mode_t authmode; uint8_t ssid_hidden; uint8_t max_connection; uint16_t beacon_interval; uint8_t csa_count; uint8_t dtim_period; wifi_cipher_type_t pairwise_cipher; bool ftm_responder; wifi_pmf_config_t pmf_cfg; wifi_sae_pwe_method_t sae_pwe_h2e; uint8_t transition_disable; uint8_t sae_ext; wifi_bss_max_idle_config_t bss_max_idle_cfg; uint16_t gtk_rekey_interval; };
struct wifi_sta_config_t { uint8_t ssid[32]; uint8_t password[64]; wifi_scan_method_t scan_method; bool bssid_set; uint8_t bssid[6]; uint8_t channel; uint16_t listen_interval; wifi_sort_method_t sort_method; wifi_scan_threshold_t threshold; wifi_pmf_config_t pmf_cfg; ${bits('rm_enabled', 'btm_enabled', 'mbo_enabled', 'ft_enabled', 'owe_enabled', 'transition_disable')} uint32_t reserved1: 26; wifi_sae_pwe_method_t sae_pwe_h2e; wifi_sae_pk_mode_t sae_pk_mode; uint8_t failure_retry_cnt; uint32_t reserved2; uint8_t sae_h2e_identifier[32]; };
union wifi_config_t { wifi_ap_config_t ap; wifi_sta_config_t sta; };
struct wifi_sta_info_t { uint8_t mac[6]; int8_t rssi; ${bits('phy_11b', 'phy_11g', 'phy_11n', 'phy_lr', 'phy_11a', 'phy_11ac', 'phy_11ax', 'is_mesh_child')} uint32_t reserved: 24; };
struct wifi_sta_list_t { wifi_sta_info_t sta[${MOST_GUESTS}]; int num; };
struct wifi_event_sta_scan_done_t { uint32_t status; uint8_t number; uint8_t scan_id; };
struct wifi_event_sta_connected_t { uint8_t ssid[32]; uint8_t ssid_len; uint8_t bssid[6]; uint8_t channel; wifi_auth_mode_t authmode; uint16_t aid; };
struct wifi_event_sta_disconnected_t { uint8_t ssid[32]; uint8_t ssid_len; uint8_t bssid[6]; uint8_t reason; int8_t rssi; };
struct wifi_event_sta_authmode_change_t { wifi_auth_mode_t old_mode; wifi_auth_mode_t new_mode; };
struct wifi_event_ap_staconnected_t { uint8_t mac[6]; uint8_t aid; bool is_mesh_child; };
struct wifi_event_ap_stadisconnected_t { uint8_t mac[6]; uint8_t aid; bool is_mesh_child; uint16_t reason; };
struct wifi_event_ap_probe_req_rx_t { int rssi; uint8_t mac[6]; };
struct wifi_event_ap_wrong_password_t { uint8_t mac[6]; };
struct wifi_event_bss_rssi_low_t { int32_t rssi; };
struct wifi_event_sta_beacon_offset_unstable_t { float beacon_success_rate; };
struct wifi_event_home_channel_change_t { uint8_t old_chan; wifi_second_chan_t old_snd; uint8_t new_chan; wifi_second_chan_t new_snd; };`,
  needs: ['esp_err.h', 'esp_event.h'],
};

export const WIFI: Library = {
  functions: { ...ESP_WIFI.functions, ...PACKETS, ...FUNCTIONS },
  constants: PACKET_NAMES,
  code: `${PACKET_TYPES}
struct wifi_init_config_t { ${SETTINGS.map(([name]) => `int ${name};`).join(' ')} };
wifi_init_config_t WIFI_INIT_CONFIG_DEFAULT() { wifi_init_config_t c = { ${SETTINGS.map(([, v]) => v).join(', ')} }; return c; }
typedef int esp_netif_flags_t;
struct esp_netif_inherent_config_t { esp_netif_flags_t flags; uint8_t mac[6]; const esp_netif_ip_info_t *ip_info; uint32_t get_ip_event; uint32_t lost_ip_event; const char *if_key; const char *if_desc; int route_prio; void *bridge_info; };
esp_netif_inherent_config_t ESP_NETIF_INHERENT_DEFAULT_WIFI_STA() { esp_netif_inherent_config_t c = { .flags = 0x115, .ip_info = NULL, .get_ip_event = 0, .lost_ip_event = 1, .if_key = "WIFI_STA_DEF", .if_desc = "sta", .route_prio = 100 }; return c; }
esp_netif_inherent_config_t ESP_NETIF_INHERENT_DEFAULT_WIFI_AP() { esp_netif_inherent_config_t c = { .flags = 0x6, .ip_info = NULL, .get_ip_event = 0, .lost_ip_event = 0, .if_key = "WIFI_AP_DEF", .if_desc = "ap", .route_prio = 10 }; return c; }
struct wifi_sta_mac_ip_list_t { esp_netif_pair_mac_ip_t sta[${MOST_GUESTS}]; int num; };`,
  needs: ['esp_wifi_types.h', 'esp_netif.h', 'esp_event.h'],
};
