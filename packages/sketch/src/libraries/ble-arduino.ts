import { AD, AD_ROOM, Advert, ASKING, CAN, char, desc, letters, piece, read, readUuid, same, service, short, uuidBytes, type Attribute, type Char, type Link, type Radio, type Report, type Seen, type Service } from '../ble.ts';
import { takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { at, codes, memoryOf, TURNS, Voice } from './ble-core.ts';
import { bytesInto, bytesOf } from './radio-bytes.ts';
import { background, forget } from './tools-help.ts';

/**
 * ArduinoBLE, the library of Arduino for its own boards with Bluetooth LE. It only looks at the radio when the program
 * calls `BLE.poll()` or one of the functions that do this too. So a program that waits with delay() hears nothing.
 */

const EVENTS = { subscribed: 0, unsubscribed: 1, read: 2, written: 3 } as const;
const DEVICE = { connected: 0, disconnected: 1, discovered: 2 } as const;
/** So many devices that were found wait for the program (GAP_MAX_DISCOVERED_QUEUE_SIZE). */
const FOUND = 32;
/** The longest message: what one packet of the chip holds without its 9 bytes of address and length (HCIClass::readLeBufferSize). */
const MTU = 242;
/** Seconds without a look at the radio after which a connection breaks. */
const DEAF = 2;

/** Another device: one that was found, or one that has called. */
interface Peer {
  mac: string;
  kind: number;
  how: number;
  rssi: number;
  seen: Seen;
  link?: Link | undefined;
  /** What it offers, as far as the program has asked. */
  parts: Part[];
}
/** A service, characteristic or descriptor, of this board or of another one. */
interface Part {
  it: Service | Attribute;
  /** Its name as the program wrote it. */
  name: string;
  parts: Part[];
  peer?: Peer | undefined;
  /** The length stays the same. */
  fixed: boolean;
  value: number[];
  wrote: boolean;
  /** It came as a notification, and the program has not read it yet. */
  unread: boolean;
  /** Its value goes into the advertisement as well. */
  loud: boolean;
  handlers: Map<number, FnRef>;
}
const part = (it: Part['it'], name: string, peer?: Peer): Part => ({ it, name, parts: [], peer, fixed: false, value: [], wrote: false, unread: false, loud: false, handlers: new Map() });
const as = (thing: unknown): Ref | 0 => (thing ? new Ref([thing], 0) : 0);

/** What stands in one message, in the order of the library. Each thing stands there once. */
class Words {
  private raw: readonly number[] = [];
  private parts: number[][] = [];
  private taken(but = -1): number {
    return this.parts.reduce((n, p, i) => n + (i === but ? 0 : p.length), 0);
  }
  get room(): number {
    return AD_ROOM - this.taken();
  }
  /** `place`: 0 flags, 1 service, 2 maker, 3 data of a service, 4 name. false: there is no room, and nothing has changed. */
  put(m: Machine, place: number, kind: number, bytes: readonly number[]): boolean {
    const free = AD_ROOM - this.taken(place) - 2;
    if (bytes.length > free) {
      if (place === 4) m.world.note('ble name', `Bluetooth adı duyuruya sığmadı ve duyurulmuyor. Kısa bir ad ver: en çok ${free} karakter.`, `The Bluetooth name does not fit into the advertisement, so nobody sees it. Give it a short name: ${free} characters at most.`);
      else m.world.note('ble long', `Bir Bluetooth duyurusuna yalnız ${AD_ROOM} bayt sığar. Bir parça sığmadığı için atlandı: uzun bir servis adı 18 bayt tutar.`, `A Bluetooth advertisement only holds ${AD_ROOM} bytes. One piece did not fit and was left out: a long name of a service takes 18 bytes.`);
      return false;
    }
    this.parts[place] = piece(kind, bytes);
    return true;
  }
  flags(): this {
    this.parts[0] ??= piece(AD.flags, [0x06]);
    return this;
  }
  /** Nothing else goes along with bytes that the program has put together itself. */
  own(bytes: readonly number[]): boolean {
    if (bytes.length > AD_ROOM) return false;
    this.raw = bytes;
    return true;
  }
  clear(): void {
    this.raw = [];
    this.parts = [];
  }
  copy(from: Words): this {
    this.raw = from.raw;
    // slice keeps the empty places empty, a spread does not.
    this.parts = from.parts.slice();
    return this;
  }
  bytes(): number[] {
    return this.raw.length ? [...this.raw] : this.parts.flat();
  }
}

class Little extends Voice {
  protected override readonly hangs = false;
  readonly radio: Radio;
  readonly services: Part[] = [];
  /** The two messages: what everybody gets, and what those get who ask for more. The name goes into the second one. */
  readonly words = [new Words().flags(), new Words()] as const;
  readonly ad = { every: 0.1, open: true, on: false };
  readonly found: Peer[] = [];
  readonly known = new Map<string, Peer>();
  /** What it looks for: a name, a service or an address. */
  filter = { by: 0, what: '' };
  readonly handlers = new Map<number, FnRef>();
  /** Milliseconds that `connect` waits. */
  patience = 5000;
  /** Those who have called this board. */
  readonly centrals: Peer[] = [];
  /** Second at which the program last looked at the radio. */
  private polled = 0;
  private readonly look: number;

  constructor(m: Machine) {
    super(m);
    const esp = m.world.chip.family === 'esp32';
    // The time between two meetings is 7.5 to 15 ms, and after 2 s without an answer the other one counts as gone.
    this.polled = this.now;
    this.radio = m.world.net.air.start(m.world, { name: 'Arduino', power: esp ? 3 : 0, kind: esp ? 0 : 1, mtu: MTU, rhythm: 0.015, patience: 2 });
    this.radio.ears = {
      joined: (link) => {
        if (link.outer !== this.radio) return;
        const peer: Peer = { mac: link.central.mac, kind: link.central.kind, how: 0, rssi: 0, seen: read(), link, parts: [] };
        this.centrals.push(peer);
        this.event(DEVICE.connected, peer);
      },
      parted: (link) => {
        const peer = this.peerOf(link);
        if (!peer) return;
        peer.link = undefined;
        if (this.centrals.includes(peer)) this.centrals.splice(this.centrals.indexOf(peer), 1);
        // The library calls out again by itself.
        if (this.ad.on) this.shout();
        this.event(DEVICE.disconnected, peer);
      },
      heard: (link, c, bytes) => {
        const p = this.peerOf(link)?.parts.flatMap((s) => s.parts).find((x) => x.it === c);
        if (p) this.fresh(p, bytes);
      },
    };
    this.look = background(m, () => {
      if (this.now - this.polled < DEAF || !(this.radio.links.length || this.radio.advert)) return;
      m.world.note('ble poll', 'Bluetooth cevap vermiyor, çünkü program ona bakmıyor. ArduinoBLE yalnız BLE.poll() çağrılınca çalışır: loop() içine BLE.poll(); yaz ve uzun delay() kullanma, millis() ile say.', 'Bluetooth does not answer because the program does not look at it. ArduinoBLE only works when BLE.poll() is called: write BLE.poll(); into loop() and use no long delay(), but count with millis().');
    });
  }
  tend(): void {
    this.polled = this.now;
    this.radio.tend(this.now);
  }
  quit(): void {
    forget(this.m, this.look);
    this.m.world.net.air.stop(this.m.world, this.now);
  }
  peerOf(link: Link): Peer | undefined {
    return this.centrals.find((p) => p.link === link) ?? [...this.known.values()].find((p) => p.link === link);
  }
  event(kind: number, peer: Peer): void {
    const run = this.handlers.get(kind);
    if (run) this.tell('abl_on_device_', () => [run, as(peer)]);
  }
  /** A value came from the other side. */
  fresh(p: Part, bytes: readonly number[], link?: Link): void {
    p.value = bytes.slice(0, (p.it as Attribute).most);
    p.wrote = true;
    p.unread = true;
    this.happens(p, EVENTS.written, link);
  }
  happens(p: Part, kind: number, link?: Link): void {
    const run = p.handlers.get(kind);
    const peer = p.peer ?? (link && this.peerOf(link));
    if (run) this.tell('abl_on_part_', () => [run, as(peer), as(p)]);
  }

  shout(): void {
    const { ad, radio, words } = this;
    radio.say(new Advert(words[0].bytes(), words[1].bytes(), ad.open, ad.every, this.now));
  }
  /** The library looks at the first service alone. */
  private wanted(p: Peer): boolean {
    const { by, what } = this.filter;
    const it = by === 1 ? (p.seen.name ?? '') : by === 2 ? short(p.seen.services[0] ?? '') : p.mac;
    return !what || it === what || (by !== 1 && it === what.toLowerCase());
  }
  listen(twice: boolean): void {
    const { radio, now } = this;
    // Those who are connected stay known.
    for (const [mac, p] of this.known) if (!p.link) this.known.delete(mac);
    const told = new Set<string>();
    radio.listen({
      // It asks everybody and listens all the time.
      active: true, every: 0.02, window: 0.02, since: now, until: Infinity,
      heard: (r: Report) => {
        const mac = r.from.mac;
        const old = this.known.get(mac);
        if (r.kind !== 4) {
          if (told.has(mac) && !twice) return;
          const peer: Peer = { mac, kind: r.from.kind, how: r.kind, rssi: r.rssi, seen: read(r.data), parts: [], link: old?.link };
          if (!old?.link) this.known.set(mac, peer);
          if (r.kind !== 3) return void raws.set(peer, r.data);
          all.set(peer, r.data);
        } else if (old) {
          old.seen = read(raws.get(old) ?? [], r.data);
          all.set(old, [...(raws.get(old) ?? []), ...r.data]);
        }
        const peer = this.known.get(mac);
        if (!peer || (told.has(mac) && !twice)) return;
        told.add(mac);
        if (!this.wanted(peer)) return;
        if (this.handlers.has(DEVICE.discovered)) return this.event(DEVICE.discovered, peer);
        if (this.found.length >= FOUND) this.found.shift();
        this.found.push(peer);
      },
    });
  }
}
/** The first part of what was heard, until the answer is there too. */
const raws = new WeakMap<Peer, readonly number[]>();
/** All that was heard. */
const all = new WeakMap<Peer, readonly number[]>();
const littles = new WeakMap<Machine, Little>();
const ready = (m: Machine): Little => littles.get(m) ?? m.stop('Bluetooth daha açılmadı. setup() içinde önce BLE.begin(); yaz.', 'Bluetooth is not on yet. Write BLE.begin(); in setup() first.');

/** Looks at the radio. */
const poll = (m: Machine): Little => {
  takes(m, 0, 20);
  const s = ready(m);
  s.tend();
  return s;
};

/** A BLECharacteristic that was not found holds nothing: every question to it gets 0 or an empty answer. */
const held = (ref: unknown): Part => (ref instanceof Ref ? at<Part>(ref) : part(char('', 0, [], 0), ''));

function putPart(m: Machine, ref: Ref, text: string, sure: number): number {
  const p = held(ref);
  const it = p.it as Char;
  let bytes = codes(text).slice(0, it.most);
  const s = littles.get(m);
  if (p.peer) {
    const { link } = p.peer;
    if (!s || !link) return 0;
    const can = it.flags & CAN.write && sure;
    if (!can && !(it.flags & CAN.quick)) return 0;
    bytes = bytes.slice(0, link.mtu - 3);
    p.value = bytes;
    if (!can) return Number(link.write(s.radio, s.now, it, bytes, false));
    return s.hold((done) => void link.write(s.radio, s.now, it, bytes, true, (a) => done(Number(!!a && a.error === undefined))));
  }
  if (p.fixed) while (bytes.length < it.most) bytes.push(0);
  p.value = it.value = bytes;
  // Whoever asked for it hears of the new value.
  let told = false;
  for (const link of s?.radio.links ?? []) {
    const how = link.asked.get(it) ?? 0;
    if (!how) continue;
    told = true;
    if (!(how & 2)) {
      if (!link.tell(s!.radio, s!.now, it, bytes, false)) m.world.note('ble fast', 'Program Bluetooth\'un gönderebildiğinden hızlı veri yolluyor, bu yüzden bazıları kayboluyor. Her gönderimden sonra delay(20); yaz.', 'The program sends faster than Bluetooth can, so some of it is lost. Write delay(20); after each one.');
    } else link.tell(s!.radio, s!.now, it, bytes, true);
  }
  const home = p.loud && !told ? s?.services.find((x) => x.parts.includes(p)) : undefined;
  if (s && home) {
    s.words[0].put(m, 3, AD.data16, [...uuidBytes(home.it.uuid).slice(0, 2), ...bytes]);
    if (s.ad.on && !s.radio.links.length) s.shout();
  }
  return bytes.length;
}

/** Puts one thing into an advertisement. `what`: 0 name, 2 service, 3 maker, 4 data of a service, 5 all of it, 6 flags. */
function word(m: Machine, to: Words, what: number, text: string): number {
  if (what === 0) return Number(to.put(m, 4, AD.name, codes(text)));
  if (what === 2) {
    const uuid = uuidBytes(named(m, text));
    return Number(to.put(m, 1, uuid.length === 2 ? AD.all16 : AD.all128, uuid));
  }
  if (what === 5) return Number(to.own(codes(text)));
  return Number(to.put(m, what === 6 ? 0 : what - 1, what === 3 ? AD.maker : what === 4 ? AD.data16 : AD.flags, codes(text)));
}

const FUNCTIONS: Functions = {
  ...TURNS,
  'int abl_begin_()': (m: Machine) => {
    if (!littles.has(m)) littles.set(m, new Little(m));
    // It gives the radio 100 ms to start.
    takes(m, 0, 1e5);
    if (m.wait) m.wait.late = 1;
    return 1;
  },
  'void abl_end_()': (m: Machine) => {
    littles.get(m)?.quit();
    littles.delete(m);
  },
  'void abl_poll_(uint32_t ms)': (m: Machine, ms: number) => {
    const s = poll(m);
    if (!ms) return;
    const end = m.time + ms * 1000;
    m.wait = { until: end, each: 500, test: () => (s.tend(), undefined) };
  },
  'text abl_address_()': (m: Machine) => littles.get(m)?.radio.mac ?? '',
  'bool abl_joined_()': (m: Machine) => Number(poll(m).radio.links.length > 0),
  'bool abl_part_all_()': (m: Machine) => {
    const s = ready(m);
    const any = s.radio.links.length > 0;
    for (const l of [...s.radio.links]) l.end(s.radio, s.now);
    return Number(any);
  },
  'int abl_rssi_()': (m: Machine) => {
    const s = ready(m);
    const l = s.radio.links[0];
    return l ? s.radio.air.rssi(l.other(s.radio), s.radio, s.now) : 127;
  },
  'bool abl_say_(int what, text words)': (m: Machine, what: number, text: string) => word(m, ready(m).words[what === 0 ? 1 : 0], what, text),
  'void abl_name_(text name)': (m: Machine, name: string) => void (ready(m).radio.name = name),
  /** The value of the characteristic 2A01, which every device has. */
  'void abl_look_like_(text bytes)': (m: Machine, bytes: string) => void (ready(m).radio.services[0]!.chars[1]!.value = codes(bytes)),
  'void* abl_words_()': () => as(new Words()),
  'bool abl_word_(void* words, int what, text bytes)': (m: Machine, ref: Ref, what: number, text: string) => word(m, at<Words>(ref), what, text),
  'int abl_room_(void* words)': (_m: Machine, ref: Ref) => at<Words>(ref).room,
  'void abl_wipe_(void* words)': (_m: Machine, ref: Ref) => at<Words>(ref).clear(),
  'void abl_copy_(void* to, void* from)': (_m: Machine, to: Ref, from: Ref) => void at<Words>(to).copy(at<Words>(from)),
  'void abl_use_(void* words, bool more)': (m: Machine, ref: Ref, more: number) => {
    const to = ready(m).words[more ? 1 : 0].copy(at<Words>(ref));
    if (!more) to.flags();
  },
  'void abl_set_(int what, int value)': (m: Machine, what: number, v: number) => {
    const s = ready(m);
    if (what === 0) s.ad.every = v * 0.625e-3;
    else if (what === 1) s.ad.open = !!v;
    else s.patience = v;
  },
  'int abl_advertise_(bool on)': (m: Machine, on: number) => {
    const s = ready(m);
    s.ad.on = !!on;
    if (on) s.shout();
    else s.radio.say(undefined);
    return 1;
  },
  'int abl_scan_(int by, text what, bool twice)': (m: Machine, by: number, what: string, twice: number) => {
    const s = ready(m);
    if (by) s.filter = { by, what };
    else if (s.filter.what) m.world.note('ble filter', `BLE.scan() yine yalnız "${s.filter.what}" arıyor, çünkü kütüphane son scanFor… çağrısını unutmaz. Her cihazı bulmak için önce BLE.scanForName(""); yaz.`, `BLE.scan() still looks for "${s.filter.what}" alone, because the library does not forget the last scanFor… call. Write BLE.scanForName(""); first to find every device.`);
    s.listen(!!twice);
    return 1;
  },
  'void abl_deaf_()': (m: Machine) => void ready(m).radio.listen(undefined),
  'void* abl_next_()': (m: Machine) => as(poll(m).found.shift()),
  'void* abl_central_()': (m: Machine) => as(poll(m).centrals[0]),
  'void abl_when_(int event, function run)': (m: Machine, event: number, run: unknown) => {
    const { handlers } = ready(m);
    if (run instanceof FnRef) handlers.set(event, run);
    else handlers.delete(event);
  },

  // Another device
  'text abl_peer_(void* peer, int what, int i)': (_m: Machine, ref: Ref, what: number, i: number) => {
    const { mac, seen } = at<Peer>(ref);
    return what === 0 ? mac : what === 1 ? (seen.name ?? '') : what === 2 ? short(seen.services[i] ?? '') : what === 4 ? letters(all.get(at<Peer>(ref)) ?? []) : letters(seen.maker[0] ?? []);
  },
  'int abl_peer_n_(void* peer, int what)': (m: Machine, ref: Ref, what: number) => {
    const p = at<Peer>(ref);
    const s = ready(m);
    if (what === 0) return p.link ? s.radio.air.rssi(p.link.other(s.radio), s.radio, s.now) : p.rssi || 127;
    return what === 1 ? Number(p.seen.name !== undefined) : what === 2 ? p.seen.services.length : what === 3 ? p.seen.maker.length : p.parts.length;
  },
  'bool abl_here_(void* peer)': (m: Machine, ref: Ref) => (poll(m), Number(!!at<Peer>(ref).link)),
  'bool abl_call_(void* peer)': (m: Machine, ref: Ref) => {
    const s = ready(m);
    const p = at<Peer>(ref);
    if (p.link) return 1;
    return s.hold((done) => s.radio.dial(p.mac, s.now, s.now + s.patience / 1000, (link) => {
      if (link) {
        p.link = link;
        s.known.set(p.mac, p);
        s.event(DEVICE.connected, p);
      }
      done(Number(!!link));
    }));
  },
  'bool abl_drop_(void* peer)': (m: Machine, ref: Ref) => {
    const s = ready(m);
    const { link } = at<Peer>(ref);
    link?.end(s.radio, s.now);
    return Number(!!link);
  },
  /** Asks for all that the other one offers, or for one service. */
  'bool abl_look_(void* peer, text uuid)': (m: Machine, ref: Ref, uuid: string) => {
    const s = ready(m);
    const p = at<Peer>(ref);
    if (!p.link) return 0;
    const only = readUuid(uuid);
    if (uuid && p.parts.some((x) => only && same(x.it.uuid, only))) return 1;
    if (!uuid) p.parts = [];
    const keep = (services: readonly Service[]): void => {
      p.parts.push(...services.filter((x) => !uuid || (only && same(x.uuid, only))).map((x) => {
        const one = part(x, short(x.uuid), p);
        one.parts = x.chars.map((c) => Object.assign(part(c, short(c.uuid), p), { parts: c.descs.map((d) => part(d, short(d.uuid), p)) }));
        return one;
      }));
    };
    // The two agree on longer messages first. That the other one does not have this service is no failure here.
    return s.hold((done) => p.link!.widen(s.radio, s.now, (_mtu, now) => {
      if (!p.link) return done(0);
      p.link.explore(s.radio, now, (services) => {
        keep(services ?? []);
        done(Number(!!services));
      });
    }));
  },
  'text abl_device_name_(void* peer)': (m: Machine, ref: Ref) => {
    const { link, parts } = at<Peer>(ref);
    return link && parts.some((x) => same(x.it.uuid, '1800')) ? link.other(ready(m).radio).name : '';
  },
  'void* abl_part_(void* of, text uuid, int i, int depth)': (_m: Machine, ref: Ref, uuid: string, i: number, depth: number) => {
    const { parts } = ref instanceof Ref ? at<Peer | Part>(ref) : held(ref);
    const list = depth ? parts.flatMap((s) => s.parts) : parts;
    const want = readUuid(uuid);
    return as(uuid ? list.filter((p) => want && same(p.it.uuid, want))[i] : list[i]);
  },
  'int abl_parts_(void* of)': (_m: Machine, ref: Ref) => at<Part>(ref).parts.length,

  // What this board offers
  'void* abl_service_(text uuid)': (m: Machine, uuid: string) => as(part(service(named(m, uuid)), uuid)),
  'void* abl_char_(text uuid, int flags, int size, bool fixed)': (m: Machine, uuid: string, flags: number, size: number, fixed: number) => {
    if (flags > 255) m.world.note('ble pairing', 'Eşleşme ve şifreli bağlantı (PIN) burada yok: telefon PIN sormadan bağlanır. Gerçek kartta program bu haliyle PIN sorar.', 'Pairing and encrypted connections (PIN) are not here: the phone connects without asking for a PIN. On a real board this program asks for it.');
    // The library adds the descriptor for notifications by itself.
    const c = char(named(m, uuid), flags & 255, [], size, flags & (CAN.notify | CAN.indicate) ? [desc(ASKING, [0, 0], CAN.read | CAN.write, 2)] : []);
    const p = Object.assign(part(c, uuid), { fixed: !!fixed });
    c.wrote = (link, what, bytes) => {
      if (what === c) littles.get(m)?.fresh(p, bytes, link);
    };
    c.asked = (link, go) => {
      const s = littles.get(m);
      const run = p.handlers.get(EVENTS.read);
      if (s && run) s.tell('abl_on_part_', () => [run, as(s.peerOf(link)), as(p)], go);
      else go();
    };
    c.wanted = (link, how) => littles.get(m)?.happens(p, how ? EVENTS.subscribed : EVENTS.unsubscribed, link);
    return as(p);
  },
  'void* abl_desc_(text uuid, text bytes)': (m: Machine, uuid: string, bytes: string) => as(Object.assign(part(desc(named(m, uuid), codes(bytes)), uuid), { value: codes(bytes) })),
  'void abl_add_(void* to, void* what)': (_m: Machine, to: Ref, what: Ref) => {
    const [a, b] = [held(to), held(what)];
    if (a.parts.includes(b)) return;
    a.parts.push(b);
    if ('chars' in a.it) a.it.chars.push(b.it as Char);
    else (a.it as Char).descs.push(b.it as Attribute);
  },
  'void abl_offer_(void* service)': (m: Machine, ref: Ref) => {
    const s = ready(m);
    s.services.push(held(ref));
    s.radio.offer(s.services.map((p) => p.it as Service));
  },
  'const char* abl_uuid_(void* part)': (_m: Machine, ref: unknown) => memoryOf(codes(held(ref).name)),
  'int abl_info_(void* part, int what)': (_m: Machine, ref: Ref, what: number) => {
    const it = held(ref).it as Char;
    const { peer, value } = held(ref);
    return what === 0 ? it.flags : what === 1 && !peer ? it.most : what === 3 ? Number(!!peer) : value.length;
  },
  'text abl_get_(void* part)': (_m: Machine, ref: Ref) => letters(held(ref).value),
  'uint8_t* abl_memory_(void* part)': (_m: Machine, ref: Ref) => memoryOf(held(ref).value),
  'int abl_put_(void* part, text bytes, bool sure)': putPart,
  /** Copies the value into a variable. */
  'int abl_take_(void* part, any to, int size, bool turned)': (m: Machine, ref: Ref, to: unknown, t: Type, size: number, turned: number) => {
    const all = held(ref).value.slice(0, size);
    while (turned && all.length < size) all.push(0);
    bytesInto(m, to, t, turned ? all.reverse() : all);
    return all.length;
  },
  'text abl_bytes_(any from, int size, bool turned)': (m: Machine, v: unknown, t: Type, size: number, turned: number) => {
    const bytes = size > 0 ? bytesOf(m, v, t, size) : [];
    return letters(turned ? bytes.reverse() : bytes);
  },
  'bool abl_read_(void* part)': ask,
  /** For readValue: what a notification has brought is there already, and so is a value that nobody may ask for. */
  'bool abl_fetch_(void* part)': (m: Machine, ref: Ref) => {
    const p = held(ref);
    const { unread } = p;
    p.unread = false;
    return unread || (p.peer && 'descs' in p.it && !((p.it as Char).flags & CAN.read)) ? 1 : ask(m, ref);
  },
  'void abl_loud_(void* part)': (_m: Machine, ref: Ref) => void (held(ref).loud = true),
  'bool abl_ask_(void* part, bool on)': (m: Machine, ref: Ref, on: number) => {
    const s = ready(m);
    const p = held(ref);
    const c = p.it as Char;
    const d = c.descs?.find((x) => same(x.uuid, ASKING));
    const link = p.peer?.link;
    if (!d || !link) return 0;
    return s.hold((done) => void link.write(s.radio, s.now, d, [!on ? 0 : c.flags & CAN.indicate ? 2 : 1, 0], true, (a) => done(Number(!!a && a.error === undefined))));
  },
  'bool abl_fresh_(void* part)': (m: Machine, ref: Ref) => {
    const p = held(ref);
    if (p.peer) poll(m);
    const was = p.wrote;
    p.wrote = false;
    return Number(was);
  },
  'bool abl_wanted_(void* part)': (m: Machine, ref: Ref) => Number(littles.get(m)?.radio.links.some((l) => (l.asked.get(held(ref).it as Char) ?? 0) > 0) ?? false),
  'void abl_when_part_(void* part, int event, function run)': (_m: Machine, ref: Ref, event: number, run: unknown) => {
    const { handlers } = held(ref);
    if (run instanceof FnRef) handlers.set(event, run);
    else handlers.delete(event);
  },
};
/** Asks the other device for a value. */
function ask(m: Machine, ref: Ref): number {
  const s = ready(m);
  const p = held(ref);
  if (!p.peer) return 1;
  const { link } = p.peer;
  if (!link) return 0;
  return s.hold((done) => link.read(s.radio, s.now, p.it as Attribute, (a) => {
    p.value = a && 'value' in a ? a.value : [];
    done(Number(!!a && 'value' in a));
  }));
}
/** The name of something that this board offers, as others see it. */
function named(m: Machine, uuid: string): string {
  const name = readUuid(uuid);
  if (!name) m.world.note('ble uuid', `"${uuid}" bir UUID değil. 4 hane (2A19) ya da 36 karakter olmalı: 19B10001-E8F2-537E-4F6C-D104768A1214`, `"${uuid}" is no UUID. It has 4 digits (2A19) or 36 characters: 19B10001-E8F2-537E-4F6C-D104768A1214`);
  return name ?? '';
}

/** The characteristics that hold one number, by their name and type. */
const NUMBERS = { Bool: 'bool', Boolean: 'boolean', Char: 'char', UnsignedChar: 'unsigned char', Byte: 'byte', Short: 'short', UnsignedShort: 'unsigned short', Word: 'word', Int: 'int', UnsignedInt: 'unsigned int', Long: 'long', UnsignedLong: 'unsigned long', Float: 'float', Double: 'double' };

const CODE = `
enum BLEDeviceEvent { BLEConnected = 0, BLEDisconnected = 1, BLEDiscovered = 2, BLEDeviceLastEvent };
enum BLECharacteristicEvent { BLESubscribed = 0, BLEUnsubscribed = 1, BLEReadEvent_ = 2, BLEWritten = 3, BLEUpdated = 3, BLECharacteristicEventLast };
enum BLEProperty { BLEBroadcast = 0x01, BLERead = 0x02, BLEWriteWithoutResponse = 0x04, BLEWrite = 0x08, BLENotify = 0x10, BLEIndicate = 0x20, BLEAuthSignedWrite = 0x40, BLEExtProp = 0x80 };
enum BLEPermission { BLEEncryption = 512, BLEAuthentication = 1024, BLEAuthorization = 2048 };
enum BLEFlags { BLEFlagsLimitedDiscoverable = 0x01, BLEFlagsGeneralDiscoverable = 0x02, BLEFlagsBREDRNotSupported = 0x04 };
enum BLEAdField { BLEFieldFlags = 0x01, BLEFieldIncompleteAdvertisedService16 = 0x02, BLEFieldCompleteAdvertisedService16 = 0x03, BLEFieldIncompleteAdvertisedService128 = 0x06, BLEFieldCompleteAdvertisedService128 = 0x07, BLEFieldShortLocalName = 0x08, BLEFieldCompleteLocalName = 0x09, BLEFieldServiceData = 0x16, BLEFieldManufacturerData = 0xFF, BLEAdFieldLast };
struct BLEAdvertisingRawData { uint8_t data[31]; int length; };
enum Pairable { NO = 0, YES = 1, ONCE = 2 };
class BLEDevice; class BLECharacteristic;
typedef void (*BLEDeviceEventHandler)(BLEDevice device);
typedef void (*BLECharacteristicEventHandler)(BLEDevice device, BLECharacteristic characteristic);

class BLEDescriptor {
 public:
  void* n_;
  BLEDescriptor(void* n = nullptr) : n_(n) {}
  BLEDescriptor(const char* uuid, const uint8_t value[], int valueSize) : n_(abl_desc_(uuid, abl_bytes_(value, valueSize, false))) {}
  BLEDescriptor(const char* uuid, const char* value) : n_(abl_desc_(uuid, value)) {}
  const char* uuid() const { return abl_uuid_(n_); }
  int valueSize() const { return abl_info_(n_, 1); }
  const uint8_t* value() const { return abl_memory_(n_); }
  int valueLength() const { return abl_info_(n_, 2); }
  uint8_t operator[](int offset) const { return offset < abl_info_(n_, 2) ? abl_memory_(n_)[offset] : 0; }
  int readValue(uint8_t value[], int length) { return abl_read_(n_) ? abl_take_(n_, value, length, false) : 0; }
  int readValue(void* value, int length) { return abl_read_(n_) ? abl_take_(n_, value, length, false) : 0; }
  int readValue(uint8_t& value) { value = 0; return abl_read_(n_) ? abl_take_(n_, &value, 1, false) : 0; }
  int readValue(int8_t& value) { value = 0; return abl_read_(n_) ? abl_take_(n_, &value, 1, false) : 0; }
  int readValue(uint16_t& value) { value = 0; return abl_read_(n_) ? abl_take_(n_, &value, 2, false) : 0; }
  int readValue(int16_t& value) { value = 0; return abl_read_(n_) ? abl_take_(n_, &value, 2, false) : 0; }
  int readValue(uint32_t& value) { value = 0; return abl_read_(n_) ? abl_take_(n_, &value, 4, false) : 0; }
  int readValue(int32_t& value) { value = 0; return abl_read_(n_) ? abl_take_(n_, &value, 4, false) : 0; }
  bool read() { return abl_read_(n_); }
  operator bool() const { return n_ != nullptr; }
};

class BLECharacteristic {
 public:
  void* n_;
  BLECharacteristic() : n_(nullptr) {}
  BLECharacteristic(void* n, int) : n_(n) {}
  BLECharacteristic(const char* uuid, uint16_t properties, int valueSize, bool fixedLength = false) : n_(abl_char_(uuid, properties, valueSize, fixedLength)) {}
  BLECharacteristic(const char* uuid, uint16_t properties, const char* value) : n_(abl_char_(uuid, properties, strlen(value), false)) { writeValue(value); }
  bool far_() const { return n_ && abl_info_(n_, 3); }
  const char* uuid() const { return abl_uuid_(n_); }
  uint8_t properties() const { return abl_info_(n_, 0); }
  int valueSize() const { return abl_info_(n_, 1); }
  const uint8_t* value() const { return abl_memory_(n_); }
  int valueLength() const { return abl_info_(n_, 2); }
  uint8_t operator[](int offset) const { return offset < valueLength() ? abl_memory_(n_)[offset] : 0; }
  int readValue(uint8_t value[], int length) { return abl_fetch_(n_) ? abl_take_(n_, value, length, false) : 0; }
  int readValue(void* value, int length) { return abl_fetch_(n_) ? abl_take_(n_, value, length, false) : 0; }
  int readValue(uint8_t& value) { value = 0; return abl_fetch_(n_) ? abl_take_(n_, &value, 1, false) : 0; }
  int readValue(int8_t& value) { value = 0; return abl_fetch_(n_) ? abl_take_(n_, &value, 1, false) : 0; }
  int readValue(uint16_t& value) { value = 0; return abl_fetch_(n_) ? abl_take_(n_, &value, 2, false) : 0; }
  int readValue(int16_t& value) { value = 0; return abl_fetch_(n_) ? abl_take_(n_, &value, 2, false) : 0; }
  int readValue(uint32_t& value) { value = 0; return abl_fetch_(n_) ? abl_take_(n_, &value, 4, false) : 0; }
  int readValue(int32_t& value) { value = 0; return abl_fetch_(n_) ? abl_take_(n_, &value, 4, false) : 0; }
  int writeValue(const uint8_t value[], int length, bool withResponse = true) { return abl_put_(n_, abl_bytes_(value, length, false), withResponse); }
  int writeValue(const void* value, int length, bool withResponse = true) { return abl_put_(n_, abl_bytes_(value, length, false), withResponse); }
  int writeValue(const char* value, bool withResponse = true) { return abl_put_(n_, value, withResponse); }
  int writeValue(uint8_t value, bool withResponse = true) { return abl_put_(n_, abl_bytes_(&value, 1, false), withResponse); }
  int writeValue(int8_t value, bool withResponse = true) { return abl_put_(n_, abl_bytes_(&value, 1, false), withResponse); }
  int writeValue(uint16_t value, bool withResponse = true) { return abl_put_(n_, abl_bytes_(&value, 2, false), withResponse); }
  int writeValue(int16_t value, bool withResponse = true) { return abl_put_(n_, abl_bytes_(&value, 2, false), withResponse); }
  int writeValue(uint32_t value, bool withResponse = true) { return abl_put_(n_, abl_bytes_(&value, 4, false), withResponse); }
  int writeValue(int32_t value, bool withResponse = true) { return abl_put_(n_, abl_bytes_(&value, 4, false), withResponse); }
  int setValue(const uint8_t value[], int length) { return writeValue(value, length); }
  int setValue(const char* value) { return writeValue(value); }
  int broadcast() { if (!n_ || far_() || !(properties() & BLEBroadcast)) return 0; abl_loud_(n_); return 1; }
  // The first two are for what this board offers, the third one is for what another device offers.
  bool written() { return n_ && !far_() && abl_fresh_(n_); }
  bool subscribed() { return n_ && !far_() && abl_wanted_(n_); }
  bool valueUpdated() { return far_() && abl_fresh_(n_); }
  void addDescriptor(BLEDescriptor& descriptor) { abl_add_(n_, descriptor.n_); }
  void setEventHandler(int event, BLECharacteristicEventHandler eventHandler) { abl_when_part_(n_, event, eventHandler); }
  int descriptorCount() const { return abl_parts_(n_); }
  bool hasDescriptor(const char* uuid) const { return abl_part_(n_, uuid, 0, 0) != nullptr; }
  bool hasDescriptor(const char* uuid, int index) const { return abl_part_(n_, uuid, index, 0) != nullptr; }
  BLEDescriptor descriptor(int index) const { return BLEDescriptor(abl_part_(n_, "", index, 0)); }
  BLEDescriptor descriptor(const char* uuid) const { return BLEDescriptor(abl_part_(n_, uuid, 0, 0)); }
  BLEDescriptor descriptor(const char* uuid, int index) const { return BLEDescriptor(abl_part_(n_, uuid, index, 0)); }
  bool canRead() { return far_() && (properties() & BLERead); }
  bool read() { return far_() && abl_read_(n_); }
  bool canWrite() { return far_() && (properties() & (BLEWrite | BLEWriteWithoutResponse)); }
  bool canSubscribe() { return far_() && (properties() & (BLENotify | BLEIndicate)); }
  bool subscribe() { return far_() && abl_ask_(n_, true); }
  bool canUnsubscribe() { return canSubscribe(); }
  bool unsubscribe() { return far_() && abl_ask_(n_, false); }
  operator bool() const { return n_ != nullptr; }
};

template <typename T> class BLETypedCharacteristic : public BLECharacteristic {
 public:
  BLETypedCharacteristic(const char* uuid, unsigned int permissions) : BLECharacteristic(uuid, permissions, sizeof(T), true) { writeValue(0); }
  int writeValue(T value) { return abl_put_(n_, abl_bytes_(&value, sizeof(T), false), true); }
  int setValue(T value) { return writeValue(value); }
  T value() { T v = 0; abl_take_(n_, &v, sizeof(T), false); return v; }
  int writeValueLE(T value) { return writeValue(value); }
  int setValueLE(T value) { return writeValue(value); }
  T valueLE() { return value(); }
  int writeValueBE(T value) { return abl_put_(n_, abl_bytes_(&value, sizeof(T), true), true); }
  int setValueBE(T value) { return writeValueBE(value); }
  T valueBE() { T v = 0; abl_take_(n_, &v, sizeof(T), true); return v; }
};
${Object.entries(NUMBERS).map(([name, type]) => `class BLE${name}Characteristic : public BLETypedCharacteristic<${type}> {\n public:\n  BLE${name}Characteristic(const char* uuid, unsigned int permissions) : BLETypedCharacteristic<${type}>(uuid, permissions) {}\n};`).join('\n')}
class BLEStringCharacteristic : public BLECharacteristic {
 public:
  BLEStringCharacteristic(const char* uuid, unsigned char properties, int valueSize) : BLECharacteristic(uuid, properties, valueSize) {}
  int writeValue(const String& value) { return abl_put_(n_, value, true); }
  int setValue(const String& value) { return writeValue(value); }
  String value() { return abl_get_(n_); }
};

class BLEService {
 public:
  void* n_;
  BLEService() : n_(nullptr) {}
  BLEService(void* n, int) : n_(n) {}
  BLEService(const char* uuid) : n_(abl_service_(uuid)) {}
  const char* uuid() const { return abl_uuid_(n_); }
  void addCharacteristic(BLECharacteristic& characteristic) { abl_add_(n_, characteristic.n_); }
  int characteristicCount() const { return abl_parts_(n_); }
  bool hasCharacteristic(const char* uuid) const { return abl_part_(n_, uuid, 0, 0) != nullptr; }
  bool hasCharacteristic(const char* uuid, int index) const { return abl_part_(n_, uuid, index, 0) != nullptr; }
  BLECharacteristic characteristic(int index) const { return BLECharacteristic(abl_part_(n_, "", index, 0), 0); }
  BLECharacteristic characteristic(const char* uuid) const { return BLECharacteristic(abl_part_(n_, uuid, 0, 0), 0); }
  BLECharacteristic characteristic(const char* uuid, int index) const { return BLECharacteristic(abl_part_(n_, uuid, index, 0), 0); }
  operator bool() const { return n_ != nullptr; }
};

class BLEAdvertisingData {
 public:
  void* n_;
  BLEAdvertisingData() : n_(abl_words_()) {}
  BLEAdvertisingData(const BLEAdvertisingData& other) : n_(abl_words_()) { copy(other); }
  void copy(const BLEAdvertisingData& adv) { abl_copy_(n_, adv.n_); }
  BLEAdvertisingData& operator=(const BLEAdvertisingData& other) { copy(other); return *this; }
  int availableForWrite() { return abl_room_(n_); }
  void clear() { abl_wipe_(n_); }
  bool setAdvertisedService(const BLEService& service) { return abl_word_(n_, 2, service.uuid()); }
  bool setAdvertisedServiceUuid(const char* advertisedServiceUuid) { return abl_word_(n_, 2, advertisedServiceUuid); }
  bool setManufacturerData(const uint8_t manufacturerData[], int manufacturerDataLength) { return abl_word_(n_, 3, abl_bytes_(manufacturerData, manufacturerDataLength, false)); }
  bool setManufacturerData(const uint16_t companyId, const uint8_t manufacturerData[], int manufacturerDataLength) { return abl_word_(n_, 3, abl_bytes_(&companyId, 2, false) + abl_bytes_(manufacturerData, manufacturerDataLength, false)); }
  bool setLocalName(const char* localName) { return abl_word_(n_, 0, localName); }
  bool setAdvertisedServiceData(uint16_t uuid, const uint8_t data[], int length) { return abl_word_(n_, 4, abl_bytes_(&uuid, 2, false) + abl_bytes_(data, length, false)); }
  bool setRawData(const uint8_t* data, int length) { return abl_word_(n_, 5, abl_bytes_(data, length, false)); }
  bool setRawData(const BLEAdvertisingRawData& data) { return abl_word_(n_, 5, abl_bytes_(data.data, data.length, false)); }
  bool setFlags(uint8_t flags) { return abl_word_(n_, 6, abl_bytes_(&flags, 1, false)); }
};

class BLEDevice {
 public:
  void* n_;
  BLEDevice() : n_(nullptr) {}
  BLEDevice(void* n, int) : n_(n) {}
  void poll() { abl_poll_(0); }
  void poll(unsigned long timeout) { abl_poll_(timeout); }
  bool connected() const { return n_ ? abl_here_(n_) : false; }
  bool disconnect() { return n_ ? abl_drop_(n_) : false; }
  String address() const { return n_ ? abl_peer_(n_, 0, 0) : String("00:00:00:00:00:00"); }
  bool hasLocalName() const { return n_ && abl_peer_n_(n_, 1); }
  String localName() const { return n_ ? abl_peer_(n_, 1, 0) : String(""); }
  bool hasAdvertisedServiceUuid() const { return n_ && abl_peer_n_(n_, 2) > 0; }
  bool hasAdvertisedServiceUuid(int index) const { return n_ && abl_peer_n_(n_, 2) > index; }
  int advertisedServiceUuidCount() const { return n_ ? abl_peer_n_(n_, 2) : 0; }
  String advertisedServiceUuid() const { return n_ ? abl_peer_(n_, 2, 0) : String(""); }
  String advertisedServiceUuid(int index) const { return n_ ? abl_peer_(n_, 2, index) : String(""); }
  bool hasAdvertisementData() const { return advertisementDataLength() > 0; }
  int advertisementDataLength() const { return n_ ? abl_peer_(n_, 4, 0).length() : 0; }
  int advertisementData(uint8_t value[], int length) const { String d = n_ ? abl_peer_(n_, 4, 0) : String(""); int n = min(length, (int)d.length()); for (int i = 0; i < n; i++) value[i] = d[i]; return n; }
  bool hasManufacturerData() const { return n_ && abl_peer_n_(n_, 3) > 0; }
  int manufacturerDataLength() const { return n_ ? abl_peer_(n_, 3, 0).length() : 0; }
  int manufacturerData(uint8_t value[], int length) const { String d = abl_peer_(n_, 3, 0); int n = min(length, (int)d.length()); for (int i = 0; i < n; i++) value[i] = d[i]; return n; }
  int rssi() { return n_ ? abl_peer_n_(n_, 0) : 127; }
  bool connect() { return n_ ? abl_call_(n_) : false; }
  bool discoverAttributes() { return n_ ? abl_look_(n_, "") : false; }
  bool discoverService(const char* serviceUuid) { return n_ ? abl_look_(n_, serviceUuid) : false; }
  String deviceName() { return n_ ? abl_device_name_(n_) : String(""); }
  // The library asks for it in the service 1801, where it never is, so the answer is always 0.
  int appearance() { return 0; }
  int serviceCount() const { return n_ ? abl_peer_n_(n_, 4) : 0; }
  bool hasService(const char* uuid) const { return n_ && abl_part_(n_, uuid, 0, 0) != nullptr; }
  bool hasService(const char* uuid, int index) const { return n_ && abl_part_(n_, uuid, index, 0) != nullptr; }
  BLEService service(const char* uuid, int index) const { return BLEService(abl_part_(n_, uuid, index, 0), 0); }
  BLEService service(int index) const { return BLEService(abl_part_(n_, "", index, 0), 0); }
  BLEService service(const char* uuid) const { return BLEService(abl_part_(n_, uuid, 0, 0), 0); }
  int characteristicCount() const { int n = 0; while (n_ && abl_part_(n_, "", n, 1)) n++; return n; }
  bool hasCharacteristic(const char* uuid) const { return n_ && abl_part_(n_, uuid, 0, 1) != nullptr; }
  bool hasCharacteristic(const char* uuid, int index) const { return n_ && abl_part_(n_, uuid, index, 1) != nullptr; }
  BLECharacteristic characteristic(int index) const { return BLECharacteristic(abl_part_(n_, "", index, 1), 0); }
  BLECharacteristic characteristic(const char* uuid) const { return BLECharacteristic(abl_part_(n_, uuid, 0, 1), 0); }
  BLECharacteristic characteristic(const char* uuid, int index) const { return BLECharacteristic(abl_part_(n_, uuid, index, 1), 0); }
  operator bool() const { return n_ != nullptr; }
  bool operator==(const BLEDevice& rhs) const { return n_ == rhs.n_ || (n_ && rhs.n_ && address() == rhs.address()); }
  bool operator!=(const BLEDevice& rhs) const { return !(*this == rhs); }
};

class BLELocalDevice {
 public:
  int begin() { return abl_begin_(); }
  void end() { abl_end_(); }
  void poll() { abl_poll_(0); }
  void poll(unsigned long timeout) { abl_poll_(timeout); }
  bool connected() const { return abl_joined_(); }
  bool disconnect() { return abl_part_all_(); }
  String address() const { return abl_address_(); }
  int rssi() { return abl_rssi_(); }
  bool setAdvertisedServiceUuid(const char* advertisedServiceUuid) { return abl_say_(2, advertisedServiceUuid); }
  bool setAdvertisedService(const BLEService& service) { return abl_say_(2, service.uuid()); }
  bool setAdvertisedServiceData(uint16_t advertisedServiceDataUuid, const uint8_t advertisedServiceData[], int advertisedServiceDataLength) { return abl_say_(4, abl_bytes_(&advertisedServiceDataUuid, 2, false) + abl_bytes_(advertisedServiceData, advertisedServiceDataLength, false)); }
  bool setManufacturerData(const uint8_t manufacturerData[], int manufacturerDataLength) { return abl_say_(3, abl_bytes_(manufacturerData, manufacturerDataLength, false)); }
  bool setManufacturerData(const uint16_t companyId, const uint8_t manufacturerData[], int manufacturerDataLength) { return abl_say_(3, abl_bytes_(&companyId, 2, false) + abl_bytes_(manufacturerData, manufacturerDataLength, false)); }
  bool setLocalName(const char* localName) { return abl_say_(0, localName); }
  void setAdvertisingData(BLEAdvertisingData& advertisingData) { abl_use_(advertisingData.n_, false); }
  void setScanResponseData(BLEAdvertisingData& scanResponseData) { abl_use_(scanResponseData.n_, true); }
  void setDeviceName(const char* deviceName) { abl_name_(deviceName); }
  void setAppearance(uint16_t appearance) { abl_look_like_(abl_bytes_(&appearance, 2, false)); }
  void addService(BLEService& service) { abl_offer_(service.n_); }
  int advertise() { return abl_advertise_(true); }
  void stopAdvertise() { abl_advertise_(false); }
  int scan(bool withDuplicates = false) { return abl_scan_(0, "", withDuplicates); }
  int scanForName(String name, bool withDuplicates = false) { return abl_scan_(1, name, withDuplicates); }
  int scanForUuid(String uuid, bool withDuplicates = false) { return abl_scan_(2, uuid, withDuplicates); }
  int scanForAddress(String address, bool withDuplicates = false) { return abl_scan_(3, address, withDuplicates); }
  void stopScan() { abl_deaf_(); }
  BLEDevice central() { return BLEDevice(abl_central_(), 0); }
  BLEDevice available() { return BLEDevice(abl_next_(), 0); }
  void setEventHandler(BLEDeviceEvent event, BLEDeviceEventHandler eventHandler) { abl_when_(event, eventHandler); }
  void setAdvertisingInterval(uint16_t advertisingInterval) { abl_set_(0, advertisingInterval); }
  void setConnectionInterval(uint16_t minimumConnectionInterval, uint16_t maximumConnectionInterval) {}
  void setSupervisionTimeout(uint16_t supervisionTimeout) {}
  void setConnectable(bool connectable) { abl_set_(1, connectable); }
  void setTimeout(unsigned long timeout) { abl_set_(2, timeout); }
  void debug(Stream& stream) {}
  void noDebug() {}
  void setPairable(uint8_t pairable) { if (pairable) BLECharacteristic("2A00", BLEEncryption, 1); }
  bool pairable() { return false; }
  bool paired() { return false; }
  void setDisplayCode(void (*displayCode)(uint32_t confirmationCode)) { setPairable(1); }
  void setBinaryConfirmPairing(bool (*binaryConfirmPairing)()) { setPairable(1); }
  void setStoreIRK(int (*storeIRK)(uint8_t* address, uint8_t* IRK)) {}
  void setGetIRKs(int (*getIRKs)(uint8_t* nIRKs, uint8_t** BDAddrType, uint8_t*** BDAddrs, uint8_t*** IRKs)) {}
  void setStoreLTK(int (*storeLTK)(uint8_t* address, uint8_t* LTK)) {}
  void setGetLTK(int (*getLTK)(uint8_t* address, uint8_t* LTK)) {}
};
BLELocalDevice BLE;

void abl_on_device_(BLEDeviceEventHandler run, void* device) { ble_in_(); run(BLEDevice(device, 0)); ble_out_(); }
void abl_on_part_(BLECharacteristicEventHandler run, void* device, void* part) { ble_in_(); run(BLEDevice(device, 0), BLECharacteristic(part, 0)); ble_out_(); }
`;

export const ARDUINO_BLE: Library = { functions: FUNCTIONS, code: CODE };
