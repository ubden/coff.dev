import { takes } from '../core.ts';
import { appOf, ERRORS } from '../idf/mode.ts';
import { ERROR_CHECKS, errorName } from '../idf/system.ts';
import type { Library } from '../library.ts';
import { Ref, type FnRef, type Machine } from '../machine.ts';
import { clockOf, type Host } from '../net.ts';
import type { Type } from '../types.ts';
import { chars } from './net-base.ts';
import { bytesOf } from './radio-bytes.ts';
import { background } from './tools-help.ts';

const { ESP_OK, ESP_ERR_ESPNOW_NOT_INIT, ESP_ERR_ESPNOW_ARG, ESP_ERR_ESPNOW_NO_MEM, ESP_ERR_ESPNOW_FULL, ESP_ERR_ESPNOW_NOT_FOUND, ESP_ERR_ESPNOW_INTERNAL, ESP_ERR_ESPNOW_EXIST, ESP_ERR_ESPNOW_CHAN, ESP_ERR_INVALID_ARG } = ERRORS;

/** Bytes in one message at most, and boards that one board can know. */
export const [MOST, PEERS] = [250, 20];
export const EVERYBODY = 'FF:FF:FF:FF:FF:FF';
/** Channel of a board that is in no network. */
const FIRST_CHANNEL = 1;
/**
 * Seconds in the air at 1 Mbit/s, the speed that ESP-NOW uses unless a program changes it: the long preamble
 * of 192 microseconds, then 43 bytes around the message. The answer has 14 bytes and comes 10 microseconds later.
 */
const airTime = (count: number): number => (192 + (43 + count) * 8) * 1e-6;
const ANSWER = (10 + 192 + 14 * 8) * 1e-6;
/** Attempts until a message without an answer counts as lost: the usual limit of WiFi radios. */
const TRIES = 7;
/** Messages that may wait to be sent. */
const QUEUE = 32;
/** Strength in dBm at a hand's distance: sent with 20 dBm, and about 50 dB get lost between the antennas. */
const RSSI = -30;

export interface Peer {
  channel: number;
  /** The key, when the messages are locked. */
  key?: string | undefined;
}
interface Callback {
  run: FnRef;
  /** Its first value is a struct, as from version 3 of the core on. */
  modern: boolean;
}

/** One board that uses ESP-NOW. */
export interface Station {
  m: Machine;
  mac: string;
  peers: Map<string, Peer>;
  heard?: Callback | undefined;
  sent?: Callback | undefined;
  /** Takes what comes in, in a program in Python. */
  take?: (from: string, bytes: readonly number[], rssi: number) => void;
  /** Lets a program in Python know that something happens at this second. */
  wake?: (at: number) => void;
  /** What happens at a later moment, in order. */
  later: { at: number; run: () => void }[];
  /** Moment at which its last message has left. */
  free: number;
}
/** The network forgets a board when its program starts again, and with it what is kept here. */
const stations = new WeakMap<Host, Station>();
/** Channels that programs chose themselves. */
export const channels = new WeakMap<Host, number>();
/** Boards with a program in Python that has not switched its radio on. */
export const asleep = new WeakSet<Host>();

/** The radio of a board, if its program has switched WiFi on. */
const radioOf = (m: Machine): Host | undefined => m.world.net.boards.find((h) => h.uid === m.world.uid);
const stationOf = (m: Machine): Station | undefined => {
  const host = radioOf(m);
  const station = host && stations.get(host);
  return station?.m === m ? station : undefined;
};
export const channelOf = (host: Host): number => host.link?.to.channel ?? host.own?.channel ?? channels.get(host) ?? FIRST_CHANNEL;

export const macBytes = (mac: string): number[] => mac.split(':').map((b) => parseInt(b, 16));
export const macText = (bytes: readonly number[]): string => bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(':');
/** The ESP32 has a second address for the network that it opens itself: one higher. */
export const ownPoint = (mac: string): string => macText(macBytes(mac).map((b, i) => (i === 5 ? (b + 1) & 255 : b)));

function init(m: Machine): number {
  takes(m, 500, 500);
  const host = radioOf(m);
  if (!host && appOf(m)) {
    m.world.note('espnow wifi', 'ESP-NOW için önce telsiz açılmalı: esp_now_init satırından önce esp_wifi_init, esp_wifi_set_mode(WIFI_MODE_STA) ve esp_wifi_start yaz.', 'ESP-NOW needs the radio to be on: write esp_wifi_init, esp_wifi_set_mode(WIFI_MODE_STA) and esp_wifi_start before esp_now_init.');
    return ESP_ERR_ESPNOW_INTERNAL;
  }
  if (!host) {
    const name = m.world.chip.family === 'esp8266' ? 'ESP8266WiFi.h' : 'WiFi.h';
    m.world.note('espnow wifi', `ESP-NOW için önce telsiz açılmalı: #include <${name}> ve esp_now_init'ten önce WiFi.mode(WIFI_STA);`, `ESP-NOW needs the radio to be on: #include <${name}> and WiFi.mode(WIFI_STA); before esp_now_init.`);
    return ESP_ERR_ESPNOW_INTERNAL;
  }
  if (stationOf(m)) return ESP_OK;
  const station = enter(m, host);
  background(m, () => pass(station));
  return ESP_OK;
}
/** From now on a board can send and hear messages. */
export function enter(m: Machine, host: Host): Station {
  const station: Station = { m, mac: host.mac, peers: new Map(), later: [], free: 0 };
  stations.set(host, station);
  return station;
}
/** And from now on it cannot any more. */
export const leave = (host: Host): boolean => stations.delete(host);
/** Does what is due. */
export function pass({ m, later }: Station): void {
  if (later.length) for (const now = clockOf(m.world) + 1e-9; later.length && later[0]!.at <= now; ) later.shift()!.run();
}
const plan = (s: Station, at: number, run: () => void): void => {
  s.later.push({ at, run });
  s.later.sort((a, b) => a.at - b.at);
  s.wake?.(at);
};

/** A program without esp_now_init gets this error from everything. */
function ready(m: Machine): Station | undefined {
  const s = stationOf(m);
  if (!s) m.world.note('espnow init', 'esp_now_init(); yazılmadığı ya da başarısız olduğu için ESP-NOW çalışmıyor.', 'ESP-NOW does not work because esp_now_init(); is missing or has failed.');
  return s;
}

const address = (m: Machine, v: unknown, t: Type): string | undefined => (v instanceof Ref ? macText(bytesOf(m, v, t, 6)) : undefined);

function send(m: Machine, to: string | undefined, bytes: number[]): number {
  takes(m, 60, 60);
  const s = ready(m);
  if (!s) return ESP_ERR_ESPNOW_NOT_INIT;
  if (bytes.length > MOST || !bytes.length) {
    m.world.note('espnow long', `Bir ESP-NOW mesajına en çok ${MOST} bayt sığar, burada ${bytes.length} bayt var.`, `An ESP-NOW message holds ${MOST} bytes at most, but this one has ${bytes.length}.`);
    return ESP_ERR_ESPNOW_ARG;
  }
  // Without an address it goes to everybody it knows, one after the other.
  if (to === undefined) return s.peers.size ? [...s.peers.keys()].map((mac) => sendTo(m, s, mac, bytes)).find((e) => e) ?? ESP_OK : ESP_ERR_ESPNOW_NOT_FOUND;
  return sendTo(m, s, to, bytes);
}

/** `told` hears whether somebody has confirmed it. */
export function sendTo(m: Machine, s: Station, to: string, bytes: number[], told?: (done: boolean) => void): number {
  const peer = s.peers.get(to);
  // The ESP8266 also sends to boards that were not added.
  if (!peer && m.world.chip.family !== 'esp8266') {
    m.world.note('espnow peer', `${to} adresi esp_now_add_peer ile eklenmediği için mesaj gönderilmedi.`, `The message was not sent because the address ${to} was not added with esp_now_add_peer.`);
    return ESP_ERR_ESPNOW_NOT_FOUND;
  }
  const mine = radioOf(m)!;
  m.world.net.tend(clockOf(m.world));
  const channel = channelOf(mine);
  if (peer?.channel && peer.channel !== channel) {
    m.world.note('espnow channel', `peerInfo.channel ${peer.channel}, ama kartın telsizi ${channel}. kanalda. peerInfo.channel = 0; yaz: o zaman hep doğru kanal kullanılır.`, `peerInfo.channel is ${peer.channel}, but the radio of the board is on channel ${channel}. Write peerInfo.channel = 0; which always takes the right one.`);
    return ESP_ERR_ESPNOW_CHAN;
  }
  if (s.later.length >= QUEUE) return ESP_ERR_ESPNOW_NO_MEM;
  const from = Math.max(clockOf(m.world), s.free);
  const all = to === EVERYBODY;
  const attempt = (n: number, start: number): void => {
    const end = start + airTime(bytes.length);
    s.free = Math.max(s.free, end + (all ? 0 : ANSWER));
    plan(s, end, () => {
      const others = m.world.net.boards.filter((h) => h !== mine && !asleep.has(h) && channelOf(h) === channel && (all || h.mac === to || (h.own && ownPoint(h.mac) === to)));
      const done = all || others.length > 0;
      m.world.net.watch?.espNow({ mac: s.mac, uid: mine.uid, name: mine.name }, all ? undefined : { mac: to, uid: others[0]?.uid ?? '', name: others[0]?.name ?? to }, String.fromCharCode(...bytes), start);
      if (!done && n < TRIES) return attempt(n + 1, end + ANSWER);
      for (const h of others) arrive(h, s, to, bytes, end, peer?.key);
      if (!done) explain(m, mine, to, channel, !!s.take);
      plan(s, end + (all ? 0 : ANSWER), () => {
        told?.(done);
        if (s.sent) m.call(s.sent.run, s.sent.modern ? new Ref([[new Ref(macBytes(to), 0), new Ref(macBytes(s.mac), 0)]], 0) : new Ref(macBytes(to), 0), done ? 0 : 1);
      });
    });
  };
  attempt(1, from);
  return ESP_OK;
}

/** A message reaches a board. Its radio confirms it even when the program does not look at it. */
function arrive(host: Host, from: Station, to: string, bytes: readonly number[], at: number, key: string | undefined): void {
  const s = stations.get(host);
  if (!s || s.peers.get(from.mac)?.key !== key) return;
  plan(s, at, () => {
    s.take?.(from.mac, bytes, RSSI);
    if (!s.heard) return;
    const info = () => new Ref([[new Ref(macBytes(from.mac), 0), new Ref(macBytes(to), 0), new Ref([[RSSI, channelOf(host)]], 0)]], 0);
    s.m.call(s.heard.run, s.heard.modern ? info() : new Ref(macBytes(from.mac), 0), new Ref([...bytes], 0), bytes.length);
  });
}

/** Why nobody has confirmed a message. */
function explain(m: Machine, mine: Host, to: string, channel: number, python: boolean): void {
  const others = m.world.net.boards.filter((h) => h !== mine && !asleep.has(h));
  const on = python ? 'sta = network.WLAN(network.STA_IF); sta.active(True)' : 'WiFi.mode(WIFI_STA);';
  const meant = others.find((h) => h.mac === to || ownPoint(h.mac) === to);
  if (meant) {
    const other = channelOf(meant);
    if (other === channel) return;
    return m.world.note('espnow lost', `Mesajı kimse almadı: bu kartın telsizi ${channel}. kanalda, ötekininki ${other}. kanalda. Biri bir WiFi ağına bağlıysa ağın kanalını kullanır.`, `Nobody got the message: the radio of this board is on channel ${channel}, that of the other one on channel ${other}. A board that has joined a WiFi network uses its channel.`);
  }
  const list = others.map((h) => h.mac).join(', ');
  m.world.note(
    'espnow lost',
    list ? `Mesajı kimse almadı: masada ${to} adresli bir kart yok. Öteki kartların adresi: ${list}. Bu adresi programa yaz.` : `Mesajı kimse almadı: masada telsizi açık başka bir kart yok. Öteki kartın programında da ${on} olmalı.`,
    list ? `Nobody got the message: no board on the desk has the address ${to}. The other boards have: ${list}. Write this address into the program.` : `Nobody got the message: no other board on the desk has its radio on. The other program needs ${on} as well.`,
  );
}

/** The first value of a function that the program gives tells the version of the core it was written for. */
const callback = (run: FnRef, t: Type): Callback => {
  const first = t.k === 'fn' ? t.params[0] : undefined;
  return { run, modern: first?.k === 'ptr' && first.to.k === 'struct' };
};
const register = (job: 'heard' | 'sent') => (m: Machine, run: unknown, t: Type): number => {
  takes(m, 5, 5);
  const s = ready(m);
  if (!s) return ESP_ERR_ESPNOW_NOT_INIT;
  s[job] = run ? callback(run as FnRef, t) : undefined;
  return ESP_OK;
};

function add(m: Machine, mac: string, peer: Peer): number {
  takes(m, 10, 10);
  const s = ready(m);
  if (!s) return ESP_ERR_ESPNOW_NOT_INIT;
  if (s.peers.has(mac)) return ESP_ERR_ESPNOW_EXIST;
  if (s.peers.size >= PEERS) return ESP_ERR_ESPNOW_FULL;
  s.peers.set(mac, peer);
  return ESP_OK;
}
/** The fields of esp_now_peer_info_t in their order: address, key, channel, interface, encrypt. */
const peerOf = (info: Ref): [mac: string, peer: Peer] => {
  const [mac, key, channel, , locked] = info.at[info.i] as [number[], number[], number, number, number];
  return [macText(mac), { channel, key: locked ? String(key) : undefined }];
};
const remove = (m: Machine, mac: Ref, t: Type): number => {
  const s = ready(m);
  return !s ? ESP_ERR_ESPNOW_NOT_INIT : s.peers.delete(address(m, mac, t)!) ? ESP_OK : ESP_ERR_ESPNOW_NOT_FOUND;
};
const quit = (m: Machine): number => {
  const host = radioOf(m);
  if (host && stationOf(m)) stations.delete(host);
  return ESP_OK;
};

export const ESP_ERR: Library = {
  code: 'typedef int esp_err_t;',
  constants: ERRORS,
  functions: { 'const char* esp_err_to_name(int code)': (_m: Machine, code: number) => chars(errorName(code)), ...ERROR_CHECKS },
};

const BYTES: Type = { k: 'ptr', to: { k: 'num', name: 'uint8_t', size: 1, signed: false } };

/** ESP-NOW on the ESP32. */
export const ESP_NOW: Library = {
  code: `struct esp_now_peer_info_t { uint8_t peer_addr[6]; uint8_t lmk[16]; uint8_t channel; int ifidx; bool encrypt; void *priv; };
typedef esp_now_peer_info_t esp_now_peer_info;
struct wifi_pkt_rx_ctrl_t { int rssi; int channel; };
struct esp_now_recv_info_t { uint8_t *src_addr; uint8_t *des_addr; wifi_pkt_rx_ctrl_t *rx_ctrl; };
typedef esp_now_recv_info_t esp_now_recv_info;
struct wifi_tx_info_t { uint8_t *des_addr; uint8_t *src_addr; };
typedef wifi_tx_info_t esp_now_send_info_t;
struct esp_now_peer_num_t { int total_num; int encrypt_num; };
enum esp_now_send_status_t { ESP_NOW_SEND_SUCCESS = 0, ESP_NOW_SEND_FAIL = 1 };`,
  constants: { ESP_NOW_ETH_ALEN: 6, ESP_NOW_KEY_LEN: 16, ESP_NOW_MAX_DATA_LEN: MOST, ESP_NOW_MAX_TOTAL_PEER_NUM: PEERS },
  functions: {
    'esp_err_t esp_now_init()': init,
    'esp_err_t esp_now_deinit()': quit,
    // The type of the program's own function has to come through this, because it tells the version.
    'any esp_now_recv_cb_t(any run)': (_m: Machine, run: unknown) => run,
    'any esp_now_send_cb_t(any run)': (_m: Machine, run: unknown) => run,
    'esp_err_t esp_now_register_recv_cb(any run)': register('heard'),
    'esp_err_t esp_now_register_send_cb(any run)': register('sent'),
    'esp_err_t esp_now_unregister_recv_cb()': (m: Machine) => register('heard')(m, 0, BYTES),
    'esp_err_t esp_now_unregister_send_cb()': (m: Machine) => register('sent')(m, 0, BYTES),
    'esp_err_t esp_now_add_peer(const esp_now_peer_info_t* peer)': (m: Machine, info: Ref) => add(m, ...peerOf(info)),
    'esp_err_t esp_now_mod_peer(const esp_now_peer_info_t* peer)': (m: Machine, info: Ref) => {
      const s = ready(m);
      const [mac, peer] = peerOf(info);
      if (!s) return ESP_ERR_ESPNOW_NOT_INIT;
      return s.peers.has(mac) ? (s.peers.set(mac, peer), ESP_OK) : ESP_ERR_ESPNOW_NOT_FOUND;
    },
    'esp_err_t esp_now_del_peer(any address)': remove,
    'bool esp_now_is_peer_exist(any address)': (m: Machine, mac: Ref, t: Type) => Number(ready(m)?.peers.has(address(m, mac, t)!) ?? false),
    'esp_err_t esp_now_get_peer_num(esp_now_peer_num_t* number)': (m: Machine, to: Ref) => {
      const s = ready(m);
      if (!s) return ESP_ERR_ESPNOW_NOT_INIT;
      Object.assign(to.at[to.i] as number[], [s.peers.size, [...s.peers.values()].filter((p) => p.key).length]);
      return ESP_OK;
    },
    'esp_err_t esp_now_send(any address, any data, size_t length)': (m: Machine, mac: unknown, macType: Type, data: unknown, t: Type, count: number) => send(m, address(m, mac, macType), bytesOf(m, data, t, count)),
    'esp_err_t esp_now_set_pmk(any key)': (m: Machine) => (ready(m) ? ESP_OK : ESP_ERR_ESPNOW_NOT_INIT),
  },
  needs: ['esp_wifi_types.h'],
  instead: { avr: '', rp2040: '', other: '', esp8266: 'espnow.h' },
};

/** ESP-NOW on the ESP8266, where the functions take other values. */
export const ESPNOW_8266: Library = {
  constants: { ESP_NOW_ROLE_IDLE: 0, ESP_NOW_ROLE_CONTROLLER: 1, ESP_NOW_ROLE_SLAVE: 2, ESP_NOW_ROLE_COMBO: 3, ESP_NOW_MAX_DATA_LEN: MOST },
  functions: {
    'int esp_now_init()': (m: Machine) => Number(init(m) !== ESP_OK),
    'int esp_now_deinit()': quit,
    // Which role a board has changes nothing between two boards on a desk.
    'int esp_now_set_self_role(uint8_t role)': (m: Machine) => Number(!ready(m)),
    'int esp_now_get_self_role()': () => 3,
    'any esp_now_recv_cb_t(any run)': (_m: Machine, run: unknown) => run,
    'any esp_now_send_cb_t(any run)': (_m: Machine, run: unknown) => run,
    'int esp_now_register_recv_cb(any run)': register('heard'),
    'int esp_now_register_send_cb(any run)': register('sent'),
    'int esp_now_unregister_recv_cb()': (m: Machine) => register('heard')(m, 0, BYTES),
    'int esp_now_unregister_send_cb()': (m: Machine) => register('sent')(m, 0, BYTES),
    'int esp_now_add_peer(any address, uint8_t role, uint8_t channel, any key, uint8_t keyLength)': (m: Machine, mac: Ref, t: Type, _role: number, _channel: number, key: unknown, keyType: Type, count: number) =>
      Number(add(m, address(m, mac, t)!, { channel: 0, key: key instanceof Ref && count ? String(bytesOf(m, key, keyType, count)) : undefined }) !== ESP_OK),
    'int esp_now_del_peer(any address)': remove,
    'int esp_now_is_peer_exist(any address)': (m: Machine, mac: Ref, t: Type) => Number(ready(m)?.peers.has(address(m, mac, t)!) ?? false),
    'int esp_now_send(any address, any data, int length)': (m: Machine, mac: unknown, macType: Type, data: unknown, t: Type, count: number) => Number(send(m, address(m, mac, macType), bytesOf(m, data, t, count)) !== ESP_OK),
  },
  instead: { avr: '', rp2040: '', other: '', esp32: 'esp_now.h' },
};

/** The part of esp_wifi.h that programs with ESP-NOW use. The rest of that header is in idf/wifi.ts. */
export const ESP_WIFI: Library = {
  functions: {
    'esp_err_t esp_wifi_get_mac(int interface, uint8_t* mac)': (m: Machine, point: number, to: Ref) => {
      const host = radioOf(m);
      if (!host) return 0x3001;
      macBytes(point ? ownPoint(host.mac) : host.mac).forEach((b, i) => (to.at[to.i + i] = b));
      return ESP_OK;
    },
    'esp_err_t esp_wifi_set_channel(uint8_t channel, int second)': (m: Machine, channel: number) => {
      const host = radioOf(m);
      if (!host) return 0x3001;
      // A board that has joined a network has to stay on its channel.
      if (channel < 1 || channel > 14 || host.link) return ESP_ERR_INVALID_ARG;
      channels.set(host, channel);
      return ESP_OK;
    },
    'esp_err_t esp_wifi_get_channel(uint8_t* channel, int* second)': (m: Machine, to: Ref, second: Ref) => {
      const host = radioOf(m);
      if (!host) return 0x3001;
      to.at[to.i] = channelOf(host);
      second.at[second.i] = 0;
      return ESP_OK;
    },
    'esp_err_t esp_wifi_set_promiscuous(bool on)': () => ESP_OK,
  },
};
