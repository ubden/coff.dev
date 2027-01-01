import { AD, AD_ROOM, Advert, ASKING, CAN, char, desc, letters, piece, read, readUuid, same, service, short, uuidBytes, bytesUuid, wide, type Attribute, type Char, type Link, type Radio, type Report, type Seen, type Service } from '../ble.ts';
import { takes } from '../core.ts';
import type { Functions } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { clock, helperOf } from './net-base.ts';
import { bytesInto, bytesOf } from './radio-bytes.ts';
import { background, forget } from './tools-help.ts';

/**
 * What the libraries for the ESP32 have in common: the one that comes with its core, and NimBLE-Arduino. The classes
 * that a program uses are written in C++, in ble-esp32.ts and ble-nimble.ts. They work with the functions below.
 */

/** Something of the program that the radio knows too. `owner`: the object of the program. */
class Own<T> {
  readonly it: T;
  owner: unknown;
  constructor(it: T, owner: unknown = 0) {
    this.it = it;
    this.owner = owner;
  }
}
type OwnChar = Own<Char>;
type OwnService = Own<Service> & { on?: boolean };
/** A device that this board has called or wants to call. */
class Client {
  readonly owner: unknown;
  link: Link | undefined;
  mac = '';
  lastError = 0;
  /** What it found at the other one. */
  found: Remote<Service>[] | undefined;
  constructor(owner: unknown) {
    this.owner = owner;
  }
}
/** Something that the other one offers. */
class Remote<T> extends Own<T> {
  readonly client: Client;
  readonly parts: Remote<Attribute>[];
  constructor(client: Client, it: T, parts: Remote<Attribute>[] = []) {
    super(it);
    this.client = client;
    this.parts = parts;
  }
}
/** What was heard from a device. */
interface Found {
  mac: string;
  kind: number;
  rssi: number;
  how: number;
  data: readonly number[];
  more: readonly number[];
  seen: Seen;
  told: boolean;
}

export const at = <T>(ref: unknown): T => (ref as Ref).at[(ref as Ref).i] as T;
const as = (thing: unknown): Ref => new Ref([thing], 0);
export const codes = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0) & 255);
/** Bytes with a zero behind them, so that a program can also print them as a text. */
export const memoryOf = (bytes: readonly number[]): Ref => new Ref([...bytes, 0], 0);

/** Answers of `notify` and `indicate`, in the order of BLECharacteristicCallbacks::Status. */
const SAYS = { indicated: 0, notified: 1, noIndicate: 2, noNotify: 3, gatt: 4, nobody: 5, notAsked: 6, late: 7, failed: 8 } as const;

/** Whoever calls functions of the program because something has happened in the air. */
export abstract class Voice {
  readonly m: Machine;
  /** Bluetooth calls a function of the program from its own task, and this task cannot wait for itself. */
  protected readonly hangs: boolean = true;
  /** A function of the program that the radio has called is at work. */
  busy = false;
  private readonly events: { helper: string; values: () => unknown[]; then?: (() => void) | undefined }[] = [];
  private then: (() => void) | undefined;

  constructor(m: Machine) {
    this.m = m;
    voices.set(m, this);
  }
  /** The radio looks what is new. */
  abstract tend(): void;
  get now(): number {
    return clock(this.m);
  }

  /** Lets the program know what has happened: one thing after the other. */
  tell(helper: string, values: () => unknown[], then?: () => void): void {
    this.events.push({ helper, values, then });
    this.pump();
  }
  private pump(): void {
    const next = this.busy ? undefined : this.events.shift();
    if (!next) return;
    this.busy = true;
    this.then = next.then;
    this.m.call(helperOf(this.m, next.helper), ...next.values());
  }
  /** The function of the program is over. */
  over(): void {
    this.busy = false;
    const { then } = this;
    this.then = undefined;
    then?.();
    this.pump();
  }

  /** Waits for the radio. From a function that the radio itself has called, a real ESP32 would wait for ever. */
  hold(start: (done: (value: unknown) => void) => void): number {
    const { m } = this;
    if (this.busy && this.hangs) {
      m.world.note('ble hang', 'Program burada sonsuza kadar bekler: Bluetooth bir fonksiyonunu çağırdı ve o fonksiyon yine Bluetooth\'tan cevap bekliyor. Gerçek kart da takılır. Fonksiyonun içinde yalnız bir değişkeni true yap, bağlanma ve okuma işini loop() içinde yap.', 'The program waits here for ever: Bluetooth has called one of its functions, and this function waits for an answer of Bluetooth itself. A real board hangs as well. Only set a variable to true in the function, and connect or read in loop().');
      m.wait = { until: Infinity };
      return 0;
    }
    let got: { value: unknown } | undefined;
    start((value) => (got = { value }));
    m.wait = {
      until: Infinity,
      each: 250,
      test: () => {
        this.tend();
        return got?.value;
      },
    };
    return 0;
  }
}
const voices = new WeakMap<Machine, Voice>();
/** For the functions around those of the program. It is in the middle of its own work there, so buttons and timers may interrupt as always. */
export const TURNS: Functions = {
  'void ble_in_()': (m: Machine) => void m.masked--,
  'void ble_out_()': (m: Machine) => {
    m.masked++;
    voices.get(m)?.over();
  },
};

export class Stack extends Voice {
  readonly radio: Radio;
  /** The newer chips of Espressif and the library NimBLE-Arduino. It differs from the first one in small things. */
  readonly nimble: boolean;
  private look: number | undefined;

  /** Those that are connected to the server, as the program is told. */
  count = 0;
  again = false;
  readonly services: OwnService[] = [];

  /** What it says about itself. */
  readonly ad = { services: [] as string[], own: undefined as string | undefined, ownMore: undefined as string | undefined, name: undefined as string | undefined, answer: true, open: 1, least: 0x20, most: 0x40, extra: [] as number[][] };
  /** How it listens: milliseconds between two times, and how long each one lasts. */
  readonly ear = { every: 100, window: 100, active: false, twice: false, keep: true, calls: false, most: Infinity };
  found: Found[] = [];
  /** Counts the scans that have ended. */
  scans = 0;

  constructor(m: Machine, name: string, nimble: boolean) {
    super(m);
    this.nimble = nimble;
    // The usual strength is +3 dBm (ESP_PWR_LVL_P3). Bluedroid takes messages of 517 bytes, NimBLE of 256.
    this.radio = m.world.net.air.start(m.world, { name, power: 3, mtu: nimble ? 256 : 517, patience: nimble ? 2.56 : 6 });
    if (nimble) this.ad.answer = true;
    this.radio.ears = {
      joined: (link) => this.joined(link),
      parted: (link, reason) => this.parted(link, reason),
      widened: (link) => {
        if (link.outer === this.radio) this.tell('ble_on_mtu_', () => [link.id, link.mtu]);
      },
      heard: (link, c, bytes, sure) => {
        const mine = [...clients.get(m) ?? []].find((x) => x.link === link)?.found?.flatMap((s) => s.parts).find((r) => r.it === c);
        if (mine?.owner) this.tell('ble_on_notify_', () => [mine.owner, memoryOf(bytes), bytes.length, Number(!sure)]);
      },
    };
    let next = 0;
    this.look = background(m, () => {
      if (m.time < next) return;
      next = m.time + 250;
      this.tend();
    });
  }

  tend(): void {
    this.radio.tend(this.now);
  }
  quit(): void {
    forget(this.m, this.look);
    this.m.world.net.air.stop(this.m.world, this.now);
  }

  private joined(link: Link): void {
    if (link.outer !== this.radio) return;
    // The library of Espressif tells the program first and counts after that, NimBLE-Arduino the other way round.
    if (this.shy) this.tell('ble_on_connect_', () => (this.count++, [link.id]));
    else this.tell('ble_on_connect_', () => [link.id], () => void this.count++);
  }
  private parted(link: Link, reason: number): void {
    if (link.outer === this.radio) {
      const after = () => {
        if (this.again) this.advertise();
      };
      if (this.nimble) this.tell('ble_on_disconnect_', () => (this.count--, [link.id, reason]), after);
      else this.tell('ble_on_disconnect_', () => [link.id, reason], () => (this.count--, after()));
      return;
    }
    const client = [...clients.get(this.m) ?? []].find((c) => c.link === link);
    if (!client) return;
    client.link = undefined;
    client.found = undefined;
    this.tell('ble_on_client_', () => [client.owner, 0, reason]);
  }

  // ---- calling out

  /** All that this board says about itself in one go, and what it adds when somebody asks. */
  private words(): [data: number[], more: number[]] {
    const { ad, radio, nimble } = this;
    const name = codes(ad.name ?? radio.name);
    const more: number[] = codes(ad.ownMore ?? '');
    const auto = ad.answer && ad.ownMore === undefined;
    const call = (room: number): number[] => {
      if (!name.length || room < 3) return [];
      if (name.length + 2 <= room) return piece(AD.name, name);
      this.m.world.note('ble name', `Bluetooth adı duyuruya sığmadı ve kısaltıldı. Kısa bir ad ver: en çok ${room - 2} karakter.`, `The Bluetooth name did not fit into the advertisement and was cut. Give it a short name: ${room - 2} characters at most.`);
      return piece(AD.cut, name.slice(0, room - 2));
    };
    // The answer of Bluedroid always begins with the strength of the radio (buildRawScanRespData).
    if (auto && !nimble) more.push(...piece(AD.power, [radio.power & 255]));
    if (ad.own !== undefined) {
      // Nobody knows what the program wrote there, so the answer of Bluedroid repeats the name.
      if (auto && !nimble) more.push(...call(AD_ROOM - more.length));
      return [codes(ad.own), more];
    }
    // A device that nobody can ask or call is not to be found by a phone that looks for something new.
    const data = piece(AD.flags, [nimble && ad.open !== 1 && !ad.answer ? 0x04 : 0x06]);
    const room = () => AD_ROOM - data.length - ad.extra.reduce((n, p) => n + p.length, 0);
    for (const [size, kind, part] of [[2, AD.all16, AD.some16], [4, AD.all32, AD.some32], [16, AD.all128, AD.some128]] as const) {
      const all = ad.services.map(uuidBytes).filter((b) => b.length === size);
      // Bluedroid only takes the first of the long ones.
      const fit = all.slice(0, Math.min(size === 16 && !nimble ? 1 : all.length, Math.max(0, Math.floor((room() - 2) / size))));
      if (fit.length) data.push(...piece(fit.length < all.length ? part : kind, fit.flat()));
      if (fit.length < all.length) this.m.world.note('ble long', `Bir Bluetooth duyurusuna yalnız ${AD_ROOM} bayt sığar. Servis adlarının hepsi sığmadı: uzun bir ad 18 bayt tutar.`, `A Bluetooth advertisement only holds ${AD_ROOM} bytes. Not all names of services fit: a long one takes 18 bytes.`);
    }
    // Bluedroid writes the name last, NimBLE in the order of the kinds.
    const extra = [...ad.extra].sort((a, b) => a[1]! - b[1]!).flat();
    const last = nimble ? extra : [];
    if (!nimble) data.push(...extra);
    const left = AD_ROOM - data.length - last.length;
    if (name.length + 2 <= left || !(nimble ? auto : ad.answer)) data.push(...call(left));
    else if (auto) more.push(...call(AD_ROOM - more.length));
    data.push(...last);
    return [data.slice(0, AD_ROOM), more];
  }
  /** The library NimBLE-Arduino: it writes its advertisement itself and says its name only when it was told to. */
  shy = false;

  advertise(ms = 0): number {
    const { m, ad, radio, now } = this;
    const late = this.services.filter((s) => !s.on);
    if (late.length) m.world.note('ble service', `Servis ${late.map((s) => wide(s.it.uuid)).join(', ')} başlatılmamış, bu yüzden bağlanan onu göremez. Duyurudan önce pService->start(); yaz.`, `The service ${late.map((s) => wide(s.it.uuid)).join(', ')} was never started, so nobody who connects can see it. Write pService->start(); before the advertising starts.`);
    this.offer();
    const [data, more] = this.words();
    // The chip picks a time between the two that the program gave. Each step is 0.625 ms.
    const every = ((ad.least + Math.max(ad.least, ad.most)) / 2) * 0.625e-3;
    const until = ms ? now + ms / 1000 : Infinity;
    const advert = new Advert(data, more, ad.open === 1, every, now, until);
    radio.say(advert);
    if (ms) radio.plan(until, () => {
      if (radio.advert === advert) {
        radio.say(undefined);
        this.tell('ble_on_ad_end_', () => []);
      }
    });
    return 1;
  }
  /** New words while it already calls out: they go on the air at once. */
  renew(): void {
    const { advert } = this.radio;
    if (advert) [advert.data, advert.more] = this.words();
  }
  /** What the server has goes into the radio. */
  offer(): void {
    this.radio.offer(this.services.filter((s) => s.on).map((s) => s.it));
  }

  // ---- listening

  listen(seconds: number, keep: boolean): boolean {
    const { radio, ear, now } = this;
    if (radio.scan) return false;
    if (!keep) this.found = [];
    const until = seconds ? now + seconds : Infinity;
    radio.listen({
      active: ear.active, every: ear.every / 1000, window: Math.min(ear.window, ear.every) / 1000, since: now, until,
      heard: (r) => this.heard(r),
      over: () => this.ended(0),
    });
    return true;
  }
  ended(reason: number): void {
    this.scans++;
    this.tell('ble_on_scan_end_', () => [reason]);
  }
  private heard(r: Report): void {
    const { ear, found } = this;
    const mac = r.from.mac;
    let one = found.find((f) => f.mac === mac);
    if (r.kind === 4) {
      // The answer belongs to what came just before it.
      if (!one || one.told) return;
      one.more = r.data;
      one.seen = read(one.data, one.more);
      one.rssi = r.rssi;
    } else {
      if (one && !ear.twice) return;
      const next: Found = { mac, kind: r.from.kind, rssi: r.rssi, how: r.kind, data: r.data, more: [], seen: read(r.data), told: false };
      if (one) found[found.indexOf(one)] = next;
      else if (found.length < ear.most) found.push(next);
      one = next;
      // NimBLE waits for the answer before it tells the program, when it has asked for one.
      if (ear.active && r.kind !== 3) return;
    }
    if (one.told) return;
    one.told = true;
    const told = one;
    if (ear.calls) this.tell('ble_on_result_', () => [as(told)]);
    if (!ear.keep) found.splice(found.indexOf(one), 1);
  }
}

const stacks = new WeakMap<Machine, Stack>();
const clients = new WeakMap<Machine, Set<Client>>();
export const stackOf = (m: Machine): Stack | undefined => stacks.get(m);

/** Without `init` nothing works. A real board would crash. */
export function ready(m: Machine): Stack {
  return stacks.get(m) ?? m.stop('Bluetooth daha açılmadı. Önce BLEDevice::init("ad"); yaz. Gerçek kart burada çöker ve yeniden başlar.', 'Bluetooth is not on yet. Write BLEDevice::init("name"); first. A real board crashes here and starts again.');
}

function init(m: Machine, name: string, nimble: number, shy: number): number {
  // Once it is on, the library looks no more at the name.
  if (stacks.has(m)) return 1;
  // The controller and the stack start.
  takes(m, 0, 2e5);
  const s = new Stack(m, name, !!nimble);
  if (shy) [s.shy, s.ad.answer, s.radio.mtu] = [true, false, 255];
  stacks.set(m, s);
  if (m.wait) m.wait.late = 1;
  return 1;
}

/** Something for NimBLE, which has no `start` for services. */
export const startAll = (m: Machine): void => ready(m).services.forEach((s) => (s.on = true));

const bytesFrom = (m: Machine, v: unknown, t: Type, n: number): string => (n > 0 && v instanceof Ref ? letters(bytesOf(m, v, t, n)) : typeof v === 'string' ? v.slice(0, n) : '');
const linkOf = (s: Stack, id: number): Link | undefined => s.radio.links.find((l) => l.id === id);

function connect(m: Machine, ref: Ref, mac: string, ms: number): number {
  const s = ready(m);
  const client = at<Client>(ref);
  if (client.link) {
    m.world.note('ble again', 'Program zaten bağlıyken yeniden bağlanmak istedi, connect() bu yüzden false verdi. Önce isConnected() ile bak ya da disconnect(); yaz.', 'The program wants to connect while it is connected, so connect() gave false. Look at isConnected() first, or write disconnect();');
    return 0;
  }
  client.mac = mac;
  client.found = undefined;
  // A radio that listens cannot call at the same time.
  if (s.radio.scan) {
    s.radio.listen(undefined);
    s.ended(0);
  }
  return s.hold((done) =>
    s.radio.dial(mac, s.now, s.now + ms / 1000, (link, now) => {
      if (!link) {
        client.lastError = 13;
        s.tell('ble_on_client_', () => [client.owner, 2, 13]);
        return done(0);
      }
      client.link = link;
      s.tell('ble_on_client_', () => [client.owner, 1, 0]);
      link.widen(s.radio, now, () => done(Number(!!client.link)));
    }),
  );
}

/** Looks at everything that the other one offers. 0 when nobody is connected. */
function explore(m: Machine, ref: Ref): number {
  const s = ready(m);
  const client = at<Client>(ref);
  if (client.found) return 1;
  if (!client.link) return 0;
  return s.hold((done) =>
    client.link!.explore(s.radio, s.now, (services) => {
      client.found = services?.map((x) => new Remote(client, x, x.chars.map((c) => new Remote<Attribute>(client, c, c.descs.map((d) => new Remote(client, d))))));
      done(Number(!!services));
    }),
  );
}

function getRemote(m: Machine, ref: Ref): unknown {
  const s = ready(m);
  const r = at<Remote<Attribute>>(ref);
  const { link } = r.client;
  if (!link) return '';
  return s.hold((done) => link.read(s.radio, s.now, r.it, (a) => done(a && 'value' in a ? letters(a.value) : ((r.client.lastError = a?.error ?? 0x13), ''))));
}
function putRemote(m: Machine, ref: Ref, text: string, sure: number): number {
  const s = ready(m);
  const r = at<Remote<Attribute>>(ref);
  const { link } = r.client;
  if (!link) return 0;
  const bytes = codes(text);
  if (!sure) {
    takes(m, 0, 100);
    const ok = link.write(s.radio, s.now, r.it, bytes, false);
    if (!ok) tooFast(m);
    return Number(ok);
  }
  return s.hold((done) => void link.write(s.radio, s.now, r.it, bytes, true, (a) => done(Number(!!a && a.error === undefined))));
}
const tooFast = (m: Machine): void => m.world.note('ble fast', 'Program Bluetooth\'un gönderebildiğinden hızlı veri yolluyor, bu yüzden bazıları kayboluyor. Her gönderimden sonra delay(20); yaz.', 'The program sends faster than Bluetooth can, so some of it is lost. Write delay(20); after each one.');

/** Tells everybody who asked for it that a value is new. `how`: 0 without an answer, 1 with one. */
function notify(m: Machine, ref: Ref, how: number, timeout: number, only: number, given: string | undefined): unknown {
  const s = ready(m);
  const { it: c } = at<OwnChar>(ref);
  takes(m, 0, 60);
  const all = s.radio.links.filter((l) => l.outer === s.radio && (only < 0 || l.id === only));
  if (!all.length) return SAYS.nobody;
  if (!(c.flags & (CAN.indicate | CAN.notify))) m.world.note('ble quiet', `${c.uuid} özelliği haber veremez: PROPERTY_NOTIFY ile oluşturulmadı.`, `The characteristic ${c.uuid} cannot notify: it was not made with PROPERTY_NOTIFY.`);
  const cccd = c.descs.find((d) => same(d.uuid, ASKING));
  if (!cccd && !s.nimble) m.world.note('ble 2902', `${c.uuid} özelliğinde 0x2902 tanımlayıcısı yok. Telefon onsuz haber almayı açamaz. createCharacteristic'ten sonra pCharacteristic->addDescriptor(new BLE2902()); yaz.`, `The characteristic ${c.uuid} has no descriptor 0x2902. Without it a phone cannot switch notifications on. Write pCharacteristic->addDescriptor(new BLE2902()); after createCharacteristic.`);
  // The library of the core sends in the way that was asked for, whatever the program called.
  if (s.nimble && !s.shy) how = all.some((l) => l.asked.get(c)) ? Number(!all.some((l) => (l.asked.get(c) ?? 0) & 1)) : how;
  const asked = all.filter((l) => (l.asked.get(c) ?? 0) & (how ? 2 : 1));
  // Without the descriptor nobody can ask, and Bluedroid sends all the same.
  const to = cccd || s.nimble ? asked : all;
  if (!to.length) return s.nimble ? SAYS.notAsked : how ? SAYS.noIndicate : SAYS.noNotify;
  if (!(c.flags & (how ? CAN.indicate : CAN.notify)) && s.nimble) return how ? SAYS.noIndicate : SAYS.noNotify;
  const bytes = given === undefined ? c.value : codes(given);
  if (!how) {
    const ok = to.map((l) => l.tell(s.radio, s.now, c, bytes, false)).every(Boolean);
    if (!ok) tooFast(m);
    return ok ? SAYS.notified : SAYS.gatt;
  }
  let left = to.length;
  const end = m.time + timeout * 1000;
  let said: number = SAYS.indicated;
  for (const l of to) l.tell(s.radio, s.now, c, bytes, true, (a) => {
    left--;
    if (!a) said = SAYS.failed;
  });
  m.wait = { until: Infinity, each: 250, test: () => (s.tend(), !left ? said : m.time >= end ? SAYS.late : undefined) };
  return 0;
}

const NOBODY = '00:00:00:00:00:00';
const macText = (text: string): string => (/^([\da-f]{2}:){5}[\da-f]{2}$/i.test(text) ? text.toLowerCase() : NOBODY);

const addTo = (m: Machine, all: string, bytes: string): string => {
  if (all.length + bytes.length <= AD_ROOM) return all + bytes;
  m.world.note('ble long', `Bir Bluetooth duyurusuna yalnız ${AD_ROOM} bayt sığar. Bu parça sığmadığı için atlandı.`, `A Bluetooth advertisement only holds ${AD_ROOM} bytes. This piece does not fit and was left out.`);
  return all;
};

/** The pieces of an advertisement: each one begins with its length and its kind. */
function pieces(all: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < all.length; ) {
    const end = i + 1 + all.charCodeAt(i);
    out.push(all.slice(i, end));
    i = end;
  }
  return out;
}
const kindIs = (kind: number) => (p: string) => p.charCodeAt(1) === kind;
/** Another list of short names in the first piece of its kind. */
const relist = (all: string, kind: number, change: (list: string) => string): string => {
  const list = pieces(all);
  const i = list.findIndex(kindIs(kind));
  if (i >= 0) {
    const next = change(list[i]!.slice(2));
    list[i] = next ? letters(piece(kind, codes(next))) : '';
  }
  return list.join('');
};

const found = (ref: unknown): Found => at<Found>(ref);
const hexOf = (bytes: readonly number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

export const BLE_FUNCTIONS: Functions = {
  ...TURNS,
  'bool ble_init_(text name, bool nimble, bool shy)': init,
  'void ble_deinit_()': (m: Machine) => {
    stacks.get(m)?.quit();
    stacks.delete(m);
  },
  'bool ble_on_()': (m: Machine) => Number(stacks.has(m)),
  'void ble_check_()': (m: Machine) => void ready(m),
  'text ble_address_()': (m: Machine) => stacks.get(m)?.radio.mac ?? NOBODY,
  'text ble_name_()': (m: Machine) => stacks.get(m)?.radio.name ?? '',
  'void ble_rename_(text name)': (m: Machine, name: string) => void (ready(m).radio.name = name),
  'int ble_power_()': (m: Machine) => ready(m).radio.power,
  /** NimBLE-Arduino goes in steps of 3 dBm. false: the chip cannot do that. */
  'bool ble_step_power_(int dbm, int least, int most)': (m: Machine, dbm: number, least: number, most: number) => {
    const step = Math.trunc((dbm % 3 === 2 ? dbm + 1 : dbm) / 3) * 3;
    if (step < least || step > most) return 0;
    ready(m).radio.power = Math.min(20, step);
    return 1;
  },
  'void ble_set_power_(int dbm)': (m: Machine, dbm: number) => void (ready(m).radio.power = dbm),
  'int ble_mtu_()': (m: Machine) => ready(m).radio.mtu,
  'void ble_set_mtu_(int mtu)': (m: Machine, mtu: number) => void (ready(m).radio.mtu = mtu),

  'void ble_no_pairing_()': (m: Machine) => m.world.note('ble pairing', 'Eşleşme ve şifreli bağlantı (PIN) burada yok: telefon PIN sormadan bağlanır. Gerçek kartta program bu haliyle PIN sorar.', 'Pairing and encrypted connections (PIN) are not here: the phone connects without asking for a PIN. On a real board this program asks for it.'),

  // Names, addresses and bytes
  /** The library looks at the length alone: 4, 8, 16 or 36 characters. With 16 they are the bytes themselves. */
  'text ble_uuid_(text name)': (m: Machine, name: string) => {
    const uuid = name.length === 16 ? bytesUuid(codes(name)) : [4, 8, 36].includes(name.length) ? readUuid(name) : undefined;
    if (uuid || !name) return uuid ?? '';
    const digits = /^0x([\da-f]{4}|[\da-f]{8})$/i.exec(name)?.[1];
    if (digits) m.world.note('ble uuid', `"${name}" geçerli bir UUID değil: tırnak içinde 0x yazılmaz. BLEUUID("${digits}") ya da BLEUUID((uint16_t)0x${digits}) yaz.`, `"${name}" is not a valid UUID: there is no 0x inside of the quotes. Write BLEUUID("${digits}") or BLEUUID((uint16_t)0x${digits}).`);
    else m.world.note('ble uuid', `"${name}" geçerli bir UUID değil. 4 hane (180F) ya da 36 karakter olmalı: 4fafc201-1fb5-459e-8fcc-c5c9c331914b`, `"${name}" is not a valid UUID. It has 4 digits (180F) or 36 characters: 4fafc201-1fb5-459e-8fcc-c5c9c331914b`);
    return '';
  },
  /** Digits with 0x in front, for NimBLEUUID::fromString. */
  'text ble_uuid_hex_(text name)': (_m: Machine, name: string) => readUuid(name) ?? '',
  'text ble_uuid_of_(uint32_t number, int digits)': (_m: Machine, n: number, digits: number) => n.toString(16).padStart(digits, '0'),
  'text ble_uuid_from_(any data, size_t size, bool first)': (m: Machine, v: unknown, t: Type, n: number, first: number) => {
    const bytes = codes(bytesFrom(m, v, t, n));
    return bytesUuid(first ? bytes.reverse() : bytes);
  },
  'text ble_uuid_bytes_(text name)': (_m: Machine, name: string) => letters(uuidBytes(name)),
  'text ble_short_(text name)': (_m: Machine, name: string) => (name ? short(name) : ''),
  'text ble_wide_(text name)': (_m: Machine, name: string) => (name ? wide(name) : '<NULL>'),
  'bool ble_same_(text a, text b)': (_m: Machine, a: string, b: string) => Number(a && b ? same(a, b) : a === b),
  'text ble_mac_(text address)': (m: Machine, text: string) => {
    const mac = macText(text);
    if (mac === NOBODY && text && text !== NOBODY) m.world.note('ble address', `"${text}" bir Bluetooth adresi değil. 17 karakter olmalı: 24:6f:28:00:00:63`, `"${text}" is not a Bluetooth address. It has 17 characters: 24:6f:28:00:00:63`);
    return mac;
  },
  'text ble_mac_from_(const uint8_t* bytes, bool turned)': (_m: Machine, v: Ref, turned: number) => {
    const b = v.at.slice(v.i, v.i + 6) as number[];
    return macText((turned ? b.reverse() : b).map((x) => x.toString(16).padStart(2, '0')).join(':'));
  },
  'void ble_mac_into_(text address, uint8_t* to, bool turned)': (_m: Machine, mac: string, to: Ref, turned: number) => {
    const b = mac.split(':').map((x) => parseInt(x, 16));
    (turned ? b.reverse() : b).forEach((x, i) => (to.at[to.i + i] = x));
  },
  'text ble_bytes_(any data, size_t size)': bytesFrom,
  /** Copies bytes into a variable, as far as it has room. */
  'void ble_into_(any to, size_t size, text bytes)': (m: Machine, to: unknown, t: Type, n: number, text: string) => bytesInto(m, to, t, codes(text).slice(0, n)),
  'uint8_t* ble_memory_(text bytes)': (_m: Machine, text: string) => memoryOf(codes(text)),
  'text ble_hex_(text bytes)': (_m: Machine, text: string) => hexOf(codes(text)),
  'text ble_number_(int n, int digits)': (_m: Machine, n: number, digits: number) => (n >>> 0).toString(16).padStart(digits, '0'),
  /** One more thing for an advertisement. What does not fit is left out. */
  'text ble_piece_(text all, int kind, text bytes)': (m: Machine, all: string, kind: number, bytes: string) => addTo(m, all, letters(piece(kind, codes(bytes)))),

  'text ble_without_(text all, int kind)': (_m: Machine, all: string, kind: number) => {
    const list = pieces(all);
    const i = list.findIndex(kindIs(kind));
    return i < 0 ? all : (list.splice(i, 1), list.join(''));
  },
  'text ble_only_(text all, int kind, int i)': (_m: Machine, all: string, kind: number, i: number) => pieces(all).filter(kindIs(kind))[i]?.slice(2) ?? '',
  'text ble_flags_in_(text all, int flags)': (_m: Machine, all: string, flags: number) => relist(all, AD.flags, () => String.fromCharCode(flags)),
  'text ble_uuid_in_(text all, int kind, text bytes)': (_m: Machine, all: string, kind: number, bytes: string) => relist(all, kind, (list) => list + bytes),
  'text ble_uuid_out_(text all, int kind, text bytes)': (_m: Machine, all: string, kind: number, bytes: string) =>
    relist(all, kind, (list) => {
      for (let i = 0; i < list.length; i += bytes.length) if (list.startsWith(bytes, i)) return list.slice(0, i) + list.slice(i + bytes.length);
      return list;
    }),
  'text ble_spaced_(text bytes)': (_m: Machine, text: string) => codes(text).map((b) => `${b.toString(16).padStart(2, '0')} `).join(''),

  /** Bytes that the program puts together itself. */
  'text ble_more_(text all, text bytes)': addTo,

  // What this board offers
  'void* ble_char_(void* owner, text uuid, int flags, int most)': (m: Machine, owner: unknown, uuid: string, flags: number, most: number) => {
    const own: OwnChar = new Own(char(uuid, flags, [], most), owner);
    const c = own.it;
    c.asked = (link, go) => void (stacks.get(m) ? stacks.get(m)!.tell('ble_on_read_', () => [own.owner, link.id], go) : go());
    c.wrote = (link, what, bytes) => {
      const s = stacks.get(m);
      if (!s) return;
      if (what !== c) {
        const d = descs.get(what);
        if (d) s.tell('ble_on_desc_', () => [d.owner, link.id, 1]);
        return;
      }
      // Several may come at once. Each time the program sees the one it is called for.
      s.tell('ble_on_write_', () => ((c.value = bytes.slice(0, c.most)), [own.owner, link.id]));
    };
    c.wanted = (link, how) => stacks.get(m)?.tell('ble_on_subscribe_', () => [own.owner, link.id, how]);
    return as(own);
  },
  'void* ble_desc_(void* owner, text uuid, int flags, int most)': (_m: Machine, owner: unknown, uuid: string, flags: number, most: number) => {
    const own = new Own<Attribute>(desc(uuid, [], flags, most), owner);
    descs.set(own.it, own);
    return as(own);
  },
  'void* ble_service_(void* owner, text uuid)': (m: Machine, owner: unknown, uuid: string) => {
    const own: OwnService = new Own(service(uuid), owner);
    ready(m).services.push(own);
    return as(own);
  },
  'void* ble_owner_(void* thing)': (_m: Machine, ref: unknown) => (ref instanceof Ref ? at<Own<unknown>>(ref).owner : 0),
  'void ble_own_(void* thing, void* owner)': (_m: Machine, ref: Ref, owner: unknown) => void (at<Own<unknown>>(ref).owner = owner),
  'text ble_get_(void* thing)': (_m: Machine, ref: Ref) => letters(at<Own<Attribute>>(ref).it.value),
  'void ble_set_(void* thing, text bytes)': (m: Machine, ref: Ref, bytes: string) => {
    const { it } = at<Own<Attribute>>(ref);
    if (bytes.length > it.most) return m.world.note('ble value', `Bir özelliğe en çok ${it.most} bayt sığar, burada ${bytes.length} bayt var. Değer değişmedi.`, `A characteristic holds ${it.most} bytes at most, but this value has ${bytes.length}. It was not changed.`);
    it.value = codes(bytes);
  },
  'int ble_handle_(void* thing)': (_m: Machine, ref: Ref) => at<Own<Attribute>>(ref).it.handle,
  'int ble_flags_(void* thing)': (_m: Machine, ref: Ref) => at<Own<Attribute>>(ref).it.flags,
  'void ble_flag_(void* thing, int flag, bool on)': (_m: Machine, ref: Ref, flag: number, on: number) => {
    const { it } = at<Own<Attribute>>(ref);
    it.flags = on ? it.flags | flag : it.flags & ~flag;
  },
  'text ble_uuid_at_(void* thing)': (_m: Machine, ref: Ref) => at<Own<{ uuid: string }>>(ref).it.uuid,
  'int ble_start_of_(void* thing, bool end)': (_m: Machine, ref: Ref, end: number) => at<Own<Service>>(ref).it[end ? 'end' : 'start'],
  'void ble_add_desc_(void* to, void* what)': (_m: Machine, to: Ref, what: Ref) => {
    const { descs: list } = at<OwnChar>(to).it;
    const d = at<Own<Attribute>>(what).it;
    if (!list.some((x) => same(x.uuid, d.uuid))) list.push(d);
  },
  'void* ble_desc_of_(void* thing, text uuid)': (_m: Machine, ref: Ref, uuid: string) => descs.get(at<OwnChar>(ref).it.descs.find((d) => same(d.uuid, uuid))!)?.owner ?? 0,
  'void ble_add_char_(void* to, void* what)': (_m: Machine, to: Ref, what: Ref) => {
    const c = at<OwnChar>(what);
    chars.set(c.it, c);
    at<OwnService>(to).it.chars.push(c.it);
  },
  'void ble_drop_char_(void* from, void* what)': (_m: Machine, from: Ref, what: Ref) => {
    const { chars: list } = at<OwnService>(from).it;
    const i = list.indexOf(at<OwnChar>(what).it);
    if (i >= 0) list.splice(i, 1);
  },
  'void* ble_char_of_(void* thing, text uuid)': (_m: Machine, ref: Ref, uuid: string) => chars.get(at<OwnService>(ref).it.chars.find((c) => same(c.uuid, uuid))!)?.owner ?? 0,
  'bool ble_start_(void* thing, bool on)': (m: Machine, ref: Ref, on: number) => {
    const s = ready(m);
    at<OwnService>(ref).on = !!on;
    s.offer();
    return 1;
  },
  'void ble_remove_(void* thing)': (m: Machine, ref: Ref) => {
    const s = ready(m);
    s.services.splice(s.services.indexOf(at<OwnService>(ref)), 1);
    s.offer();
  },
  'void* ble_service_of_(text uuid)': (m: Machine, uuid: string) => ready(m).services.find((s) => same(s.it.uuid, uuid))?.owner ?? 0,
  'void ble_start_all_()': startAll,

  // Those who are connected
  'int ble_count_()': (m: Machine) => stacks.get(m)?.count ?? 0,
  'void ble_again_(bool yes)': (m: Machine, yes: number) => void (ready(m).again = !!yes),
  'void ble_drop_(int id, int reason)': (m: Machine, id: number) => {
    const s = ready(m);
    linkOf(s, id)?.end(s.radio, s.now);
  },
  'int ble_last_()': (m: Machine) => ready(m).radio.links.filter((l) => l.outer === ready(m).radio).at(-1)?.id ?? 0,
  'int ble_link_(int id, int what)': (m: Machine, id: number, what: number) => {
    const s = ready(m);
    const l = linkOf(s, id);
    if (!l) return what === 0 ? 0 : 23;
    // The time between two meetings in steps of 1.25 ms, and the one after which somebody counts as gone, in steps of 10 ms.
    return what === 0 ? 1 : what === 1 ? l.mtu : what === 2 ? Math.round(l.every / 1.25e-3) : what === 3 ? Math.round(l.central.patience * 100) : what === 4 ? Number(l.central === s.radio) : what === 5 ? l.other(s.radio).kind : s.radio.air.rssi(l.other(s.radio), s.radio, s.now);
  },
  'text ble_peer_(int id)': (m: Machine, id: number) => {
    const s = ready(m);
    return linkOf(s, id)?.other(s.radio).mac ?? NOBODY;
  },
  'int ble_peers_(int n)': (m: Machine, n: number) => ready(m).radio.links.filter((l) => l.outer === ready(m).radio)[n]?.id ?? -1,
  'int ble_notify_(void* thing, bool sure, uint32_t timeout)': (m: Machine, ref: Ref, how: number, timeout: number) => notify(m, ref, how, timeout, -1, undefined),
  'int ble_notify_to_(void* thing, bool sure, int id, text bytes, bool own)': (m: Machine, ref: Ref, how: number, id: number, bytes: string, own: number) => notify(m, ref, how, 30_000, id, own ? bytes : undefined),

  // Calling out
  /** Gives back whether there was something to take away. */
  'bool ble_ad_uuid_(text uuid, bool on)': (m: Machine, uuid: string, on: number) => {
    const { ad } = ready(m);
    const before = ad.services.length;
    if (on && uuid) ad.services.push(uuid);
    else ad.services = ad.services.filter((u) => !same(u, uuid));
    return Number(ad.services.length !== before);
  },
  'bool ble_ad_uuid_out_(int i)': (m: Machine, i: number) => (i < 0 ? 0 : ready(m).ad.services.splice(i, 1).length),
  'void ble_filter_(bool on)': (m: Machine, on: number) => {
    if (on) m.world.note('ble filter', 'İzinli cihazlar listesi (whitelist) burada yok: setScanFilter true olsa da herkes bağlanabilir. Bağlananın adresini programda kendin karşılaştır.', 'The list of allowed devices (whitelist) is not here: everybody can connect, even with true in setScanFilter. Compare the address of whoever connects in your program.');
  },
  /** Asks for another time between two meetings, in steps of 1.25 ms (6 to 3200). The other side agrees to the longest. */
  'bool ble_pace_(int least, int most)': (m: Machine, least: number, most: number) => {
    if (least < 6 || most > 3200 || least > most) return 0;
    for (const l of ready(m).radio.links) l.every = most * 1.25e-3;
    return 1;
  },
  'void ble_ad_set_(int what, int value)': (m: Machine, what: number, v: number) => {
    const { ad } = ready(m);
    ad[(['least', 'most', 'open'] as const)[what]!] = v;
  },
  'void ble_ad_answer_(bool yes)': (m: Machine, yes: number) => void (ready(m).ad.answer = !!yes),
  'void ble_ad_name_(text name)': (m: Machine, name: string) => void (ready(m).ad.name = name),
  /** Something else that goes into the advertisement. The same kind only stands there once. */
  'void ble_ad_piece_(int kind, text bytes)': (m: Machine, kind: number, bytes: string) => {
    const { ad } = ready(m);
    ad.extra = [...ad.extra.filter((p) => p[1] !== kind), ...(bytes ? [piece(kind, codes(bytes))] : [])];
  },
  'void ble_ad_data_(text bytes, bool answer)': (m: Machine, bytes: string, answer: number) => {
    const s = ready(m);
    s.ad[answer ? 'ownMore' : 'own'] = bytes;
    s.renew();
  },
  /** NimBLE-Arduino only says what it was told to say. Without a word a phone shows a device with no name. */
  'void ble_ad_look_(text data, text more, bool answer)': (m: Machine, data: string, more: string, answer: number) => {
    const { name } = ready(m).radio;
    const named = (s: string) => pieces(s).some((p) => kindIs(AD.name)(p) || kindIs(AD.cut)(p));
    if (more && !answer) m.world.note('ble answer', 'Duyuruya sığmayan parçalar gönderilmiyor. pAdvertising->enableScanResponse(true); yaz, o zaman ikinci mesajda giderler.', 'What did not fit into the advertisement is not sent. Write pAdvertising->enableScanResponse(true); and it goes into the second message.');
    else if (name && ready(m).ad.open && !named(data) && !named(more)) m.world.note('ble unnamed', `Bu kütüphane adı kendiliğinden duyurmaz, telefon adsız bir cihaz görür. start() satırından önce pAdvertising->setName("${name}"); yaz.`, `This library does not call out the name by itself, so a phone sees a device without a name. Write pAdvertising->setName("${name}"); before start().`);
  },
  'bool ble_ad_start_(uint32_t ms)': (m: Machine, ms: number) => {
    const s = ready(m);
    takes(m, 0, 500);
    return s.radio.advert && s.nimble ? 1 : s.advertise(ms);
  },
  'bool ble_ad_stop_()': (m: Machine) => (ready(m).radio.say(undefined), 1),
  'bool ble_ad_on_()': (m: Machine) => Number(!!stacks.get(m)?.radio.advert),
  'void ble_ad_reset_()': (m: Machine) => {
    const s = ready(m);
    s.radio.say(undefined);
    Object.assign(s.ad, { services: [], own: undefined, ownMore: undefined, name: undefined, answer: !s.shy, open: 1, least: 0x20, most: 0x40, extra: [] });
  },

  // Listening
  'void ble_ear_(int what, int value)': (m: Machine, what: number, v: number) => {
    const { ear } = ready(m);
    if (what === 0) ear.active = !!v;
    else if (what === 1) ear.every = Math.max(3, v);
    else if (what === 2) ear.window = Math.max(3, v);
    else if (what === 3) ear.twice = !!v;
    else if (what === 4) ear.keep = !!v;
    else if (what === 5) ear.calls = !!v;
    else ear.most = v;
  },
  'bool ble_scan_(uint32_t ms, bool more)': (m: Machine, ms: number, more: number) => {
    takes(m, 0, 300);
    return Number(ready(m).listen(ms / 1000, !!more));
  },
  /** Waits until it has listened long enough. */
  'bool ble_scan_wait_()': (m: Machine) => {
    const s = ready(m);
    const before = s.scans;
    if (!s.radio.scan) return 0;
    if (s.radio.scan.until === Infinity) m.world.note('ble endless', 'Arama süresi 0: program burada sonsuza kadar bekler. Süreyi saniye olarak yaz, örneğin 5.', 'The time of the scan is 0, so the program waits here for ever. Write the seconds, for example 5.');
    return s.hold((done) => {
      const look = (): void => (s.scans > before ? done(1) : s.radio.plan(s.now + 1e-3, look));
      look();
    });
  },
  'bool ble_scan_stop_()': (m: Machine) => {
    const s = ready(m);
    if (!s.radio.scan) return 1;
    s.radio.listen(undefined);
    // On the newer chips the library of the core calls the function for the end of the scan here as well, the others do not.
    if (s.nimble && !s.shy) s.ended(0);
    else s.scans++;
    return 1;
  },
  'bool ble_scanning_()': (m: Machine) => Number(!!stacks.get(m)?.radio.scan),
  'int ble_results_()': (m: Machine) => stacks.get(m)?.found.length ?? 0,
  /** The library keeps them in a map, so they are in the order of their addresses. */
  'void* ble_result_(int i, bool sorted)': (m: Machine, i: number, sorted: number) => {
    const all = ready(m).found;
    const one = (sorted ? [...all].sort((a, b) => (a.mac < b.mac ? -1 : 1)) : all)[i];
    return one ? as(one) : 0;
  },
  'void ble_forget_(text address)': (m: Machine, mac: string) => {
    const s = ready(m);
    s.found = mac ? s.found.filter((f) => f.mac !== mac) : [];
  },
  'text ble_found_(void* device, int what, int i)': (_m: Machine, ref: Ref, what: number, i: number) => {
    const { mac, seen, data, more } = found(ref);
    return what === 0 ? mac : what === 1 ? (seen.cut ? '' : (seen.name ?? '')) : what === 2 ? (seen.services[i] ?? '') : what === 3 ? letters(seen.maker[i] ?? []) : what === 4 ? (seen.data[i]?.uuid ?? '') : what === 5 ? letters(seen.data[i]?.bytes ?? []) : letters([...data, ...more]);
  },
  'int ble_found_n_(void* device, int what)': (_m: Machine, ref: Ref, what: number) => {
    const { rssi, seen, kind, how } = found(ref);
    // Neither of the two libraries looks at a name that was cut.
    return [rssi, seen.services.length, seen.data.length, seen.maker.length, seen.power ?? 0, seen.look ?? 0, kind, how, Number(seen.name !== undefined && !seen.cut), Number(seen.power !== undefined), Number(seen.look !== undefined), seen.flags ?? 0][what]!;
  },

  // Calling others
  'void* ble_client_(void* owner)': (m: Machine, owner: unknown) => {
    const client = new Client(owner);
    if (!clients.has(m)) clients.set(m, new Set());
    clients.get(m)!.add(client);
    return as(client);
  },
  'void ble_client_gone_(void* client)': (m: Machine, ref: Ref) => void clients.get(m)?.delete(at(ref)),
  'bool ble_connect_(void* client, text address, uint32_t ms)': connect,
  'bool ble_leave_(void* client)': (m: Machine, ref: Ref) => {
    const s = ready(m);
    at<Client>(ref).link?.end(s.radio, s.now);
    return 1;
  },
  'bool ble_joined_(void* client)': (_m: Machine, ref: Ref) => Number(!!at<Client>(ref).link),
  'int ble_client_id_(void* client)': (_m: Machine, ref: Ref) => at<Client>(ref).link?.id ?? 65535,
  'int ble_client_error_(void* client)': (_m: Machine, ref: Ref) => at<Client>(ref).lastError,
  'text ble_client_peer_(void* client)': (_m: Machine, ref: Ref) => at<Client>(ref).mac || NOBODY,
  'bool ble_explore_(void* client)': explore,
  /** The service or characteristic with this name, or the one at this place. */
  'void* ble_part_(void* of, text uuid, int i)': (_m: Machine, ref: Ref, uuid: string, i: number) => {
    const of = at<Client | Remote<unknown>>(ref);
    const list: Remote<{ uuid: string }>[] = of instanceof Client ? (of.found ?? []) : of.parts;
    const one = uuid ? list.find((r) => same(r.it.uuid, uuid)) : list[i];
    return one ? as(one) : 0;
  },
  'text ble_read_(void* part)': getRemote,
  'bool ble_write_(void* part, text bytes, bool sure)': putRemote,
  'void ble_drop_parts_(void* client)': (_m: Machine, ref: Ref) => void (at<Client>(ref).found = undefined),
};
const descs = new WeakMap<Attribute, Own<Attribute>>();
const chars = new WeakMap<Char, OwnChar>();
