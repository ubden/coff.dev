import type { Item } from '@coff/catalog';
import { paramsOf } from '../compile.ts';
import { appOf } from '../idf/mode.ts';
import { takes } from '../core.ts';
import type { Library } from '../library.ts';
import { FnRef, Ref, type Machine, type World } from '../machine.ts';
import { rangeOf, rangeOfHost } from '../net-range.ts';
import type { Host } from '../net-way.ts';
import type { Type } from '../types.ts';
import { wayOut } from './net-why.ts';

/** Second of the circuit in which the program is. */
export const clock = (m: Machine): number => (m.world as World & { at?: number }).at ?? m.time / 1e6;

/** What the network knows about the board of this program. */
export const hostOf = (m: Machine): Host => m.world.net.host(m.world);

/** Programs have 1 for yes. */
const number = (v: unknown): unknown => (typeof v === 'boolean' ? Number(v) : v);
/** Lets the time go on until this second of the circuit. The program goes on with what `then` gives. */
export function until(m: Machine, second: number, then: () => unknown = () => 0): number {
  const end = m.time + Math.max(0, second - clock(m)) * 1e6;
  m.wait = { until: end, test: () => (m.time >= end ? number(then()) : undefined) };
  return 0;
}
/** Asks every millisecond until there is an answer. */
export function poll(m: Machine, ask: () => unknown): number {
  m.wait = { until: Infinity, each: 1000, test: () => number(ask()) };
  return 0;
}

/** The board on the desk. Programs that run without one, in tests, have none. */
const itemOf = (m: Machine): Item | undefined => (m.world as World & { item?: Item }).item;
/** Whether the board has a radio for WiFi at all. */
export function hasWifi(m: Machine): boolean {
  const item = itemOf(m);
  if (!item || item.features?.some((f) => f.what === 'wifi')) return true;
  m.world.note('no wifi', `Bu kartta WiFi yok. WiFi için adında W olan Pico'yu ya da ESP32 ve ESP8266 taşıyan bir kart seç.`, 'This board has no WiFi. For WiFi choose the Pico with a W in its name, or a board with an ESP32 or ESP8266.');
  return false;
}
/** Says why nothing goes out, when the board is in no network. True when it is in one. */
export function inNetwork(m: Machine): boolean {
  const { net } = m.world;
  const host = hostOf(m);
  net.tend(clock(m));
  if (host.networks.length) return true;
  const { wish } = host;
  const { words } = net;
  if (appOf(m)) {
    if (!wish) m.world.note('no network', 'Kart henüz bir ağda değil. Önce esp_wifi_start() ve esp_wifi_connect() çalışmalı, sonra IP_EVENT_STA_GOT_IP olayı beklenmeli.', 'The board is in no network yet. esp_wifi_start() and esp_wifi_connect() come first, then the program waits for the event IP_EVENT_STA_GOT_IP.');
    else m.world.note('too early', 'Program WiFi bağlanmadan önce ağa bir şey gönderdi. IP_EVENT_STA_GOT_IP olayını bekle, örneğin xEventGroupWaitBits ile.', 'The program sent something before the WiFi was connected. Wait for the event IP_EVENT_STA_GOT_IP, for example with xEventGroupWaitBits.');
  } else if (!wish) m.world.note('no network', `Kart henüz bir ağda değil. Önce WiFi.begin("${words.name}", "${words.password}"); yaz ve bağlanmasını bekle.`, `The board is in no network yet. Write WiFi.begin("${words.name}", "${words.password}"); first and wait until it has joined.`);
  else if (wish.standing === 'trying') m.world.note('too early', 'Program WiFi bağlanmadan önce ağa bir şey gönderdi. Bağlanmasını bekle: while (WiFi.status() != WL_CONNECTED) delay(500);', 'The program sent something before the WiFi was connected. Wait for it: while (WiFi.status() != WL_CONNECTED) delay(500);');
  return false;
}

/** Tells once that an address leads out of this lab. */
export function noInternet(m: Machine, name: string): void {
  const host = hostOf(m);
  const { far } = m.world.net;
  if (host.link && !wayOut(m.world, host, 'internet', name)) return;
  // It has said itself why nothing went out.
  if (far?.on) return;
  if (far) return far.hint(host, `internet ${name}`, `"${name}" internette. Bu proje için internet kapalı, bu yüzden istek burada başarısız olur. Gerçek kartta çalışır. Açmak istersen Ağ penceresindeki "İnternet" düğmesine bas. Masadaki kartlara her zaman ulaşabilirsin.`, `"${name}" is on the internet, which is shut for this project, so the request fails here. It works on a real board. To open it press "Internet" in the Network window. Boards on the desk can always be reached.`);
  m.world.note(`internet ${name}`, `"${name}" internette. Bu laboratuvar internete çıkmaz ve cevap da uydurmaz, bu yüzden istek burada başarısız olur. Gerçek kartta çalışır. Masadaki kartlara ise ulaşabilirsin.`, `"${name}" is on the internet. This lab does not go there and makes up no answers, so the request fails here. It works on a real board. Boards on the desk can be reached.`);
}

/** What nobody here has may be the address of a device that the person really has, and that needs a yes. */
export const orAtHome = (world: World, name: string): [tr: string, en: string] =>
  world.net.far && rangeOf(name) === 'local' ? [' Evindeki gerçek bir cihazsa Ağ penceresinin "İnternet" bölümünde önce interneti aç, sonra listeden bu adrese izin ver.', ' If it is a real device in your home, first open the internet under "Internet" in the Network window, then allow this address in the list.'] : ['', ''];
/** Says that nobody is at an address. */
export function lostOne(world: World, host: Host, name: string, tr: string, en: string): void {
  const [moreTr, moreEn] = orAtHome(world, name);
  if (moreTr) world.net.far!.hint(host, `lost ${name}`, tr + moreTr, en + moreEn);
  else world.note(`lost ${name}`, tr, en);
}

/** Why nobody answered at an address. */
export function explain(m: Machine, why: 'lost' | 'refused', name: string, port: number): void {
  const { net } = m.world;
  const host = hostOf(m);
  // About the internet, and about an address that no board here can have, the way out has spoken already.
  if (net.open(host) && (net.far!.allows(name, port) || rangeOfHost(name) === 'public' || net.far!.isPretended(name) || (rangeOf(name) === 'local' && !net.near(host, name)))) return;
  if (net.wayOut(host) === 'page' && !net.near(host, name)) return void wayOut(m.world, host, 'internet');
  if (why === 'refused') m.world.note(`refused ${name} ${port}`, `${name} adresinde bir kart var, ama ${port} numaralı kapıda dinlemiyor. O kartın programında ${appOf(m) ? 'listen(…)' : 'server.begin();'} var mı, kapı numarası aynı mı?`, `There is a board at ${name}, but it does not listen at port ${port}. Does its program have ${appOf(m) ? 'listen(…)' : 'server.begin();'} and the same port?`);
  else if (appOf(m)) lostOne(m.world, host, name, `Bu ağda ${name} adresinde kimse yok. Öteki kartın adresi, kendi programının "sta ip" ya da "got ip" satırında yazar.`, `Nobody in this network has the address ${name}. The address of the other board stands in the line "sta ip" or "got ip" of its own program.`);
  else lostOne(m.world, host, name, `Bu ağda ${name} adresinde kimse yok. Öteki kartın adresini Serial.println(WiFi.localIP()); ile öğren.`, `Nobody in this network has the address ${name}. Find the address of the other board with Serial.println(WiFi.localIP());`);
}

/** A text as the old kind: a list of letters with a zero at the end. */
export const chars = (text: string, room = 0): Ref => new Ref([...Array.from(text, (c) => c.charCodeAt(0)), 0, ...new Array<number>(room).fill(0)], 0);

/** Has the program call one of its functions with these values, whether it takes them as they are or by `&`. */
export function tell(m: Machine, run: unknown, ...values: unknown[]): void {
  if (!(run instanceof FnRef)) return;
  const types: Type[] = paramsOf.get(m.code.functions[run.fn]!) ?? [];
  if (types.length > values.length) m.stop(`Kütüphane bu işlevi ${values.length} değerle çağırır, ama işlev ${types.length} değer istiyor.`, `The library calls this function with ${values.length} values, but it wants ${types.length}.`);
  m.call(run, ...values.map((v, i) => (types[i]?.k === 'ref' ? new Ref([v], 0) : v)));
}

/** What is to do before and after a function of the program runs. */
export interface Turn {
  start?(m: Machine): void;
  end(m: Machine): void;
}
/** Runs a function of the program as if it had been called right here: other functions may interrupt it. */
export const during = (m: Machine, turn: Turn, helper: string, ...values: unknown[]): void => m.call(helperOf(m, helper), new Ref([turn], 0), ...values);
/** A small function in C++ that a library brought along. */
export const helperOf = (m: Machine, name: string): FnRef => new FnRef(m.code.functions.findIndex((f) => f.name === name));

/** An address with four numbers. */
export class Ip {
  readonly parts: number[];
  constructor(...parts: number[]) {
    this.parts = parts.length ? parts.map((p) => p & 255) : [0, 0, 0, 0];
  }
  static of(text: string): Ip {
    return new Ip(...(/^\d+\.\d+\.\d+\.\d+$/.test(text) ? text.split('.').map(Number) : []));
  }
  static from(n: number): Ip {
    return new Ip(n, n >>> 8, n >>> 16, n >>> 24);
  }
  toText(): string {
    return this.parts.join('.');
  }
  get number(): number {
    const [a, b, c, d] = this.parts as [number, number, number, number];
    return (a | (b << 8) | (c << 16) | (d << 24)) >>> 0;
  }
}

/** What every core with a network brings by itself. */
export const ADDRESS: Library = {
  classes: {
    IPAddress: {
      make: {
        '()': () => new Ip(),
        '(uint8_t a, uint8_t b, uint8_t c, uint8_t d)': (_m: Machine, a: number, b: number, c: number, d: number) => new Ip(a, b, c, d),
        '(uint32_t address)': (_m: Machine, n: number) => Ip.from(n),
        '(const uint8_t* parts)': (_m: Machine, r: Ref) => new Ip(...(r.at.slice(r.i, r.i + 4) as number[])),
      },
      methods: {
        'String toString()': (_m: Machine, ip: Ip) => ip.toText(),
        'bool fromString(text address)': (m: Machine, ip: Ip, text: string) => {
          takes(m, 100, 2);
          const parts = text.split('.');
          if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256)) return 0;
          ip.parts.splice(0, 4, ...parts.map(Number));
          return 1;
        },
        'uint8_t& operator[](int i)': (_m: Machine, ip: Ip, i: number) => new Ref(ip.parts, i),
        'bool operator==(IPAddress other)': (_m: Machine, a: Ip, b: Ip) => a.number === b.number,
        'bool operator!=(IPAddress other)': (_m: Machine, a: Ip, b: Ip) => a.number !== b.number,
        'uint32_t as_number()': (_m: Machine, ip: Ip) => ip.number,
        'IPAddress as_IPAddress()': (_m: Machine, ip: Ip) => new Ip(...ip.parts),
      },
    },
    NetTurn_: {
      make: {},
      methods: {
        // The program is in the middle of its own work here, so buttons and timers may interrupt as always.
        'void start_()': (m: Machine, t: Turn) => {
          m.masked--;
          t.start?.(m);
        },
        'void end_()': (m: Machine, t: Turn) => {
          t.end(m);
          m.masked++;
        },
      },
    },
  },
  objects: { INADDR_NONE: ['IPAddress', () => new Ip(255, 255, 255, 255)], INADDR_ANY: ['IPAddress', () => new Ip()] },
  code: 'void net_turn_(NetTurn_* turn, void (*work)()) { turn->start_(); work(); turn->end_(); }',
};
