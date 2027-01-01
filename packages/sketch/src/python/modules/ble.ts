import type { Item } from '@coff/catalog';
import { AD_ROOM, Advert, ASKING, CAN, char, desc, letters, same, service, uuidBytes, type Answer, type Attribute, type Char, type Link, type Radio, type Report, type Service } from '../../ble.ts';
import { call, got, type Steps } from '../later.ts';
import { data, func, int, kind, MISSING, register, text } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Bytes, Class, EXCEPTION, hinted, IMPORT_ERROR, Instance, isInt, MemoryView, raise, Raised, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { at } from './air.ts';
import { callable, failed, familyOf, given } from './board.ts';

/** bluetooth: Bluetooth LE as MicroPython has it on the ESP32 and the Pico W. Nearly all answers come later, as an event. */

const NAME = 'bluetooth ubluetooth';
/** The firmware of a board without this radio does not have the module. */
export function needsBle(m: Runner | undefined, name: string): void {
  const item = (m?.world as { item?: Item } | undefined)?.item;
  if (!item || item.features?.some((f) => f.what === 'bluetooth-le')) return;
  hinted(IMPORT_ERROR, `Bu kartta Bluetooth yok, bu yüzden ${name} modülü de yok. Pico W, Pico 2 W ya da ESP32 taşıyan bir kart seç. ESP32-S2 ve ESP8266 çiplerinde Bluetooth bulunmaz.`, `This board has no Bluetooth and so no module ${name}. Choose the Pico W, the Pico 2 W or a board with an ESP32. The chips ESP32-S2 and ESP8266 have no Bluetooth.`, `no module named '${name}'`);
}

// ---- names

export class Uuid extends Instance {
  /** `180f`, or all 36 characters. */
  readonly name: string;
  constructor(name: string) {
    super(UUID);
    this.name = name;
  }
}
const long = (hex: string): string => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
function uuidOf(v: Value): Uuid {
  if (isInt(v)) return Number(v) < 0 || Number(v) > 0xffff ? raise(VALUE_ERROR, 'invalid UUID') : new Uuid(Number(v).toString(16).padStart(4, '0'));
  if (typeof v !== 'string') {
    const b = data(v);
    if (![2, 4, 16].includes(b.length)) raise(VALUE_ERROR, 'invalid UUID');
    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).reverse().join('');
    return new Uuid(b.length === 16 ? long(hex) : hex);
  }
  const hint = (words: string): never => hinted(VALUE_ERROR, `"${v}" bir UUID değil. Kısa ad sayı olarak yazılır: bluetooth.UUID(0x180F). Uzun ad 36 karakterdir: '6E400001-B5A3-F393-E0A9-E50E24DCCA9E'`, `"${v}" is no UUID. A short one is written as a number: bluetooth.UUID(0x180F). A long one has 36 characters: '6E400001-B5A3-F393-E0A9-E50E24DCCA9E'`, words);
  const hex = v.replaceAll('-', '').toLowerCase();
  if (/[^\da-f]/.test(hex)) hint('invalid char in UUID');
  if (hex.length !== 32) hint(hex.length > 32 ? 'UUID too long' : 'UUID too short');
  return new Uuid(long(hex));
}
const twins = (a: Uuid, b: Value): boolean => b instanceof Uuid && a.name === b.name;
const UUID: Class = kind('UUID(value, /)', (_: Runner, _cls: Class, v: Value) => (v instanceof Uuid ? new Uuid(v.name) : uuidOf(v)), {
  '__eq__(other)': (_: Runner, u: Uuid, v: Value) => twins(u, v),
  '__ne__(other)': (_: Runner, u: Uuid, v: Value) => !twins(u, v),
  '__hash__()': (_: Runner, u: Uuid) => [...u.name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) & 0x3fffffff, 7),
  // For `bytes(uuid)`: the last byte comes first, as it goes through the air.
  '__iter__()': (_: Runner, u: Uuid) => uuidBytes(u.name),
  '__str__()': (_: Runner, u: Uuid) => (u.name.length > 8 ? `UUID('${u.name}')` : `UUID(0x${u.name})`),
  '__repr__()': (_: Runner, u: Uuid) => (u.name.length > 8 ? `UUID('${u.name}')` : `UUID(0x${u.name})`),
});

// ---- the radio

/** The numbers of the events, as the documents list them. */
const EVENT = { centralConnect: 1, centralDisconnect: 2, write: 3, scanResult: 5, scanDone: 6, peripheralConnect: 7, peripheralDisconnect: 8, service: 9, serviceDone: 10, char: 11, charDone: 12, desc: 13, descDone: 14, readResult: 15, readDone: 16, writeDone: 17, notify: 18, indicate: 19, indicateDone: 20, mtu: 21 };
/** Bytes that a value of the board holds until the program asks for more. */
const ROOM = 20;
/** Reports of a search that may wait while the program is busy. Everything else waits as long as it has to: these boards call the function at once. */
const LINE = 16;

class Ble extends Instance {
  on = false;
  radio: Radio | undefined;
  irq: Value = null;
  gapName: string;
  mtu: number;
  services: Service[] = [];
  adv: { data: number[]; more: number[] } = { data: [], more: [] };
  more = new Set<Attribute>();
  readonly queue: { event: number; make: () => Value[] }[] = [];
  /** Messages that found no room. The Pico W sends them later by itself. */
  readonly unsent: (() => boolean)[] = [];
  busy = false;
  /** The places in which the board hands over what came. The next event overwrites them. */
  readonly mac = new Uint8Array(6);
  readonly bytes = new Uint8Array(512);
  constructor(m: Runner) {
    super(BLE);
    this.gapName = familyOf(m) === 'esp32' ? 'MPY ESP32' : 'MPY BTSTACK';
    // What the firmware asks for: CONFIG_BT_NIMBLE_ATT_PREFERRED_MTU, and all that fits into a packet of the Pico W.
    this.mtu = familyOf(m) === 'esp32' ? 256 : 1017;
  }
}
const isPico = (m: Runner): boolean => familyOf(m) !== 'esp32';
/** The chip of the Pico W counts its connections from 64, the ESP32 from 0. */
const first = (m: Runner): number => (isPico(m) ? 64 : 0);
const one = (m: Runner): Ble => m.keep('ble', () => new Ble(m));

const view = (room: Uint8Array, bytes: readonly number[]): Value => {
  room.set(bytes.slice(0, room.length));
  return new MemoryView('B', room.subarray(0, Math.min(bytes.length, room.length)), true);
};
const macOf = (b: Ble, mac: string): Value => view(b.mac, mac.split(':').map((x) => parseInt(x, 16)));

/** Calls the function of the program once for every event that waits. */
const DELIVER = func('ble_irq()', function* (m: Runner): Steps {
  const b = one(m);
  try {
    for (let e; b.irq !== null && (e = b.queue.shift()); ) {
      m.took(15);
      try {
        yield* call(b.irq, e.event, new Tuple(e.make()));
      } catch (error) {
        if (!(error instanceof Raised) || !error.exc.cls.is(EXCEPTION)) throw error;
        m.print(`Unhandled exception in IRQ callback handler\n${m.traceback(error.exc)}`);
        // The firmware does not call a function again that has failed once.
        b.irq = null;
        b.queue.length = 0;
        m.world.note('ble irq', 'Bluetooth olaylarını dinleyen fonksiyonda bir hata oldu. Kart bu fonksiyonu bir daha çağırmaz, yani program artık hiçbir Bluetooth olayını duymaz. Hatanın kendisi seri ekranda yazıyor.', 'Something went wrong in the function that listens to Bluetooth. The board does not call it again, so from now on the program hears of nothing. The error itself is on the serial screen.');
      }
    }
  } finally {
    b.busy = false;
  }
  return null;
});
function tell(m: Runner, b: Ble, event: number, make: () => Value[]): void {
  if (b.irq === null) return;
  if (event === EVENT.scanResult && b.queue.length >= LINE) return m.world.note('ble queue', 'Arama sonuçları programın yetişebileceğinden hızlı geldi ve bazıları kayboldu. irq fonksiyonunu kısa tut ya da aramada window_us değerini küçült.', 'The search found things faster than the program can take them, and some were lost. Keep the irq function short, or scan with a smaller window_us.');
  b.queue.push({ event, make });
  if (!b.busy) b.busy = m.interrupt(DELIVER);
}

/** The Pico names an error by the number that travels through the air, the ESP32 adds 0x100. */
const status = (m: Runner, a: Answer): number => (!a ? (familyOf(m) === 'esp32' ? 7 : 0x1f) : a.error === undefined ? 0 : familyOf(m) === 'esp32' ? 0x100 + a.error : a.error);

function switchOn(m: Runner, b: Ble): void {
  if (b.on) {
    if (isPico(m)) return;
    // The ESP32 starts again from nothing (mp_bluetooth_init).
    if (b.services.length) m.world.note('ble again', 'ble.active(True) ikinci kez yazılınca ESP32 Bluetooth\'u baştan başlatır: servisler ve bağlantılar silinir. Bu satırı bir kez, gatts_register_services çağrısından önce yaz.', 'A second ble.active(True) starts the Bluetooth of the ESP32 all over again: services and connections are gone. Write it once, before gatts_register_services.');
    switchOff(m, b);
  }
  // The radio and its program start. The Pico W has to load its radio first.
  m.took(familyOf(m) === 'esp32' ? 60_000 : 100_000);
  const radio = m.world.net.air.start(m.world, { name: b.gapName, power: familyOf(m) === 'esp32' ? 3 : 0, mtu: b.mtu, rhythm: 0.0375, patience: 5 });
  b.on = true;
  b.radio = radio;
  if (b.services.length) radio.offer(b.services);
  radio.ears = {
    joined: (link) => {
      if (link.outer === radio) tell(m, b, EVENT.centralConnect, () => [first(m) + link.id, link.central.kind, macOf(b, link.central.mac)]);
    },
    parted: (link) => {
      const outer = link.outer === radio;
      const other = link.other(radio);
      tell(m, b, outer ? EVENT.centralDisconnect : EVENT.peripheralDisconnect, () => [first(m) + link.id, other.kind, macOf(b, other.mac)]);
    },
    widened: (link) => tell(m, b, EVENT.mtu, () => [first(m) + link.id, link.mtu]),
    heard: (link, c, bytes, sure) => tell(m, b, sure ? EVENT.indicate : EVENT.notify, () => [first(m) + link.id, c.handle, view(b.bytes, bytes)]),
  };
  const tick = (): void => {
    if (b.radio !== radio) return;
    radio.tend(at(m));
    while (b.unsent.length && b.unsent[0]!()) b.unsent.shift();
    m.at(m.time + 250, tick);
  };
  tick();
}
function switchOff(m: Runner, b: Ble): void {
  if (!b.on) return;
  b.on = false;
  b.radio = undefined;
  b.services = [];
  b.queue.length = b.unsent.length = 0;
  m.world.net.air.stop(m.world, at(m));
}

/** The radio, which has to be on. */
const ready = (m: Runner, b: Ble): Radio => b.radio ?? failed(m, 'ENODEV', 'Bluetooth kapalı. Önce ble.active(True) yaz.', 'Bluetooth is off. Write ble.active(True) first.');
const linkOf = (m: Runner, b: Ble, conn: Value, name = 'ENOTCONN'): Link => {
  if (conn === null) hinted(TYPE_ERROR, 'Bağlantı yok: karşıdaki cihaz gitmiş. Göndermeden ve okumadan önce connection.is_connected() ile bak.', 'There is no connection: the other device is gone. Look with connection.is_connected() before you send or read.', "can't convert NoneType to int");
  const id = int(conn);
  return ready(m, b).links.find((l) => first(m) + l.id === id) ?? failed(m, name, `${id} numaralı bağlantı yok ya da kopmuş.`, `There is no connection with the number ${id}, or it has ended.`);
};
/** Something of this board, by its number. */
const own = (m: Runner, b: Ble, handle: Value): Attribute => {
  const h = int(handle);
  for (const s of b.services) for (const c of s.chars) for (const a of [c, ...c.descs]) if (a.handle === h) return a;
  return failed(m, 'EINVAL', `Bu kartta ${h} numaralı bir değer yok. Numaraları gatts_register_services verir.`, `This board has no value with the number ${h}. The numbers come from gatts_register_services.`);
};
/** Something of the other side. */
const theirs = (m: Runner, link: Link, b: Ble, handle: Value): Attribute | undefined => {
  const h = int(handle);
  return link.other(ready(m, b)).services.flatMap((s) => s.chars.flatMap((c) => [c, ...c.descs])).find((a) => a.handle === h);
};

const items = (v: Value): readonly Value[] | undefined => (v instanceof Tuple ? v.items : Array.isArray(v) ? (v as Value[]) : undefined);
function* registers(m: Runner, b: Ble, list: Value): Steps {
  const radio = ready(m, b);
  const defs = (yield* all(m, list)) as Value[];
  const made: Service[] = [];
  for (const def of defs) {
    const [name, chars] = places(def, 2);
    if (!(name instanceof Uuid)) raise(VALUE_ERROR, 'invalid service UUID');
    const s = service((name as Uuid).name);
    for (const each of (yield* all(m, chars)) as Value[]) {
      const [uuid, flags, descs, ...more] = items(each) ?? [];
      if (!items(each) || flags === undefined || more.length) hinted(VALUE_ERROR, 'Her özellik (UUID, izinler) ya da (UUID, izinler, tanımlayıcılar) biçimindedir. Tek özellik varsa sonuna virgül koy: ((UUID, FLAG_READ),)', 'Each characteristic is (UUID, flags) or (UUID, flags, descriptors). With a single one put a comma behind it: ((UUID, FLAG_READ),)', 'invalid characteristic tuple');
      if (!(uuid instanceof Uuid)) raise(VALUE_ERROR, 'invalid characteristic UUID');
      if (int(flags) & ~0x3f) noPairing(m);
      const c = char((uuid as Uuid).name, int(flags) & 0x3f, [], ROOM);
      for (const d of descs === undefined || descs === null ? [] : ((yield* all(m, descs)) as Value[])) {
        const [du, df] = places(d, 2);
        if (!(du instanceof Uuid)) raise(VALUE_ERROR, 'invalid descriptor UUID');
        c.descs.push(desc((du as Uuid).name, [], int(df), ROOM));
      }
      s.chars.push(c);
    }
    made.push(s);
  }
  b.services = made;
  for (const s of made)
    for (const c of s.chars) {
      // The firmware adds the descriptor for notifications itself, as the last one.
      if (c.flags & (CAN.notify | CAN.indicate) && !c.descs.some((d) => same(d.uuid, ASKING))) c.descs.push(desc(ASKING, [0, 0], CAN.read | CAN.write, 2));
      c.wrote = (link, what, bytes) => {
        if (b.more.has(what)) what.value = [...(before.get(what) ?? []), ...bytes].slice(0, what.most);
        before.set(what, what.value);
        tell(m, b, EVENT.write, () => [first(m) + link.id, what.handle]);
      };
    }
  radio.offer(made);
  return new Tuple(made.map((s) => new Tuple(s.chars.flatMap((c) => [c.handle, ...c.descs.filter((d) => !same(d.uuid, ASKING)).map((d) => d.handle)]))));
}
/** What stood in a value that new bytes are added to. */
const before = new WeakMap<Attribute, number[]>();
function* all(m: Runner, v: Value): Steps {
  return yield* got(m.all(v, (list) => [...list]));
}
/** The values of a tuple or list with a fixed number of places. */
function places(v: Value, n: number): readonly Value[] {
  const list = items(v);
  const [tr, en] = ['Her servis bir ikilidir: (UUID, özellikler). Tek özellik varsa sonuna virgül koy: (UUID, (OZELLIK,)). Tek servis varsa ona da: ((UUID, (OZELLIK,)),)', 'Each service is a pair: (UUID, characteristics). With a single characteristic put a comma behind it: (UUID, (CHARACTERISTIC,)). With a single service there too: ((UUID, (CHARACTERISTIC,)),)'];
  if (!list) return hinted(TYPE_ERROR, tr, en, `object '${typeOf(v).name}' isn't a tuple or list`);
  return list.length === n ? list : hinted(VALUE_ERROR, tr, en, `requested length ${n} but object has length ${list.length}`);
}

const advData = (m: Runner, v: Value, old: number[]): number[] => {
  if (!given(v)) return old;
  const bytes = [...data(v)];
  if (bytes.length > AD_ROOM && isPico(m)) {
    m.world.note('ble long', `Bir Bluetooth duyurusuna yalnız ${AD_ROOM} bayt sığar, burada ${bytes.length} bayt var. Kart hata vermez, ama duyuru boş çıkar. Adı kısalt ya da servis UUID'sini resp_data içine koy.`, `A Bluetooth advertisement only holds ${AD_ROOM} bytes, but here are ${bytes.length}. The board does not complain, but the advertisement stays empty. Take a shorter name, or put the UUID of the service into resp_data.`);
    return [];
  }
  if (bytes.length > AD_ROOM) failed(m, 'EINVAL', `Bir Bluetooth duyurusuna yalnız ${AD_ROOM} bayt sığar, burada ${bytes.length} bayt var. Adı kısalt ya da servis UUID'sini resp_data içine koy.`, `A Bluetooth advertisement only holds ${AD_ROOM} bytes, but here are ${bytes.length}. Take a shorter name, or put the UUID of the service into resp_data.`);
  return bytes;
};

/** The length in front of a piece has to be that of the piece. It is wrong when the letters of a name were counted: ş needs two bytes. */
function checkAd(m: Runner, bytes: readonly number[]): void {
  let i = 0;
  while (i < bytes.length && bytes[i]) i += bytes[i]! + 1;
  if (i > bytes.length) m.world.note('ble pieces', "Duyurudaki parçaların uzunluğu tutmuyor, bu yüzden telefon onu yarım okur. Adda ç, ğ, ı, ö, ş ya da ü varsa harf sayısı bayt sayısından azdır: adı önce ad.encode() ile bayta çevir.", 'The lengths of the pieces in the advertisement are wrong, so a phone reads only half of it. When the name has letters such as ş or é, it has more bytes than letters: turn it into bytes with name.encode() first.');
}
/** Seconds between two calls. The unit is a millionth of a second, which many forget. */
function pace(m: Runner, us: number): number {
  if (us >= 20_000) return (Math.floor(us / 625) * 625) / 1e6;
  const [tr, en] = [`Duyurular arasındaki süre mikrosaniye olarak yazılır ve en az 20000 olur, burada ${us} var. Saniyede on duyuru için 100000 yaz.`, `The time between two advertisements is in microseconds and at least 20000, but here it is ${us}. Write 100000 for ten in a second.`];
  // The ESP32 takes 0 for "you choose" (100 ms) and refuses the rest. The Pico W says nothing and stays at what its chip has: 1.28 s.
  if (!isPico(m) && us >= 625) failed(m, 'EIO', tr, en);
  m.world.note('ble pace', tr, en);
  return isPico(m) ? 1.28 : 0.1;
}

const report = (m: Runner, b: Ble, r: Report): void => tell(m, b, EVENT.scanResult, () => [r.from.kind, macOf(b, r.from.mac), r.kind, r.rssi, view(b.bytes, r.data)]);

/** Sends the value of a characteristic to one that is connected. */
function send(m: Runner, b: Ble, conn: Value, handle: Value, value: Value, sure: boolean): null {
  const link = linkOf(m, b, conn, isPico(m) ? 'EINVAL' : 'ENOTCONN');
  const c = own(m, b, handle) as Char;
  const bytes = given(value) ? [...data(value)] : c.value;
  if (!sure) {
    const go = (): boolean => !link.open || link.tell(b.radio!, at(m), c, bytes, false);
    if (isPico(m) && b.unsent.length < 200) {
      if (b.unsent.length || !go()) b.unsent.push(go);
    } else if (!go()) failed(m, 'ENOMEM', 'Program Bluetooth\'un gönderebildiğinden hızlı veri yolluyor. Her gönderimden sonra time.sleep_ms(20) yaz.', 'The program sends faster than Bluetooth can. Write time.sleep_ms(20) after each one.');
  } else link.tell(b.radio!, at(m), c, bytes, true, (a) => tell(m, b, EVENT.indicateDone, () => [first(m) + link.id, c.handle, status(m, a)]));
  return null;
}

// `rxbuf` is in the documents, but these boards call the function at once and have no such buffer.
const CONFIG = ['mac', 'addr_mode', 'gap_name', 'mtu', 'bond', 'mitm', 'io', 'le_secure'];
const noPairing = (m: Runner): void => m.world.note('ble pairing', 'Eşleşme ve şifreli bağlantı burada yok: telefon PIN sormadan bağlanır.', 'Pairing and encrypted connections are not here: the phone connects without asking for a PIN.');

const BLE: Class = kind('BLE()', (m: Runner) => one(m), {
  'active(active=..., /)': (m: Runner, b: Ble, on: Value) => {
    if (on !== MISSING) {
      if (m.truth(on)) switchOn(m, b);
      else switchOff(m, b);
    }
    return b.on;
  },
  'config(*args, **named)': (m: Runner, b: Ble, args: Value[], named: Map<string, Value>) => {
    if (named.size) {
      if (args.length) raise(TYPE_ERROR, "can't specify pos and kw args");
      for (const [key, v] of named) {
        if (!CONFIG.includes(key) || key === 'mac') raise(VALUE_ERROR, 'unknown config param');
        if (key === 'gap_name') {
          const name = [...data(v)];
          // CONFIG_BT_NIMBLE_GAP_DEVICE_NAME_MAX_LEN
          if (name.length > 31 && !isPico(m)) failed(m, 'EINVAL', `gap_name en çok 31 bayt olur, burada ${name.length} bayt var.`, `gap_name has 31 bytes at most, but here are ${name.length}.`);
          b.gapName = letters(name);
          if (b.radio) b.radio.name = b.gapName;
        } else if (key === 'mtu') {
          const radio = ready(m, b);
          const most = isPico(m) ? 1017 : 527;
          if (int(v) < 23 || int(v) > most) failed(m, 'EINVAL', `mtu 23 ile ${most} arasında olur.`, `mtu lies between 23 and ${most}.`);
          radio.mtu = b.mtu = int(v);
        } else if ((key === 'bond' || key === 'mitm' || key === 'le_secure') && m.truth(v)) noPairing(m);
      }
      return null;
    }
    if (args.length !== 1) raise(TYPE_ERROR, 'must query one param');
    const key = text(args[0]);
    if (key === 'mac') {
      const radio = ready(m, b);
      return new Tuple([radio.kind, new Bytes(Uint8Array.from(radio.mac.split(':'), (x) => parseInt(x, 16)))]);
    }
    if (key === 'gap_name') return new Bytes(Uint8Array.from(b.gapName, (c) => c.charCodeAt(0)));
    return key === 'mtu' ? (ready(m, b), b.mtu) : raise(VALUE_ERROR, 'unknown config param');
  },
  'irq(handler)': (m: Runner, b: Ble, handler: Value) => {
    if (handler !== null && !callable(m, handler)) hinted(VALUE_ERROR, 'irq bir fonksiyon ister: ble.irq(olay) yaz, ble.irq(olay()) değil.', 'irq needs a function: write ble.irq(handler), not ble.irq(handler()).', 'invalid handler');
    b.irq = handler;
    return null;
  },

  // Calling out and listening
  'gap_advertise(interval_us=500000, adv_data=None, *, resp_data=None, connectable=True)': (m: Runner, b: Ble, us: Value, adv: Value, resp: Value, open: Value) => {
    const radio = ready(m, b);
    if (us === null) return void radio.say(undefined);
    b.adv = { data: advData(m, adv, b.adv.data), more: advData(m, resp, b.adv.more) };
    for (const bytes of [b.adv.data, b.adv.more]) checkAd(m, bytes);
    const every = pace(m, int(us));
    if (!b.adv.data.length && !(given(adv) && data(adv).length)) m.world.note('ble empty', 'Duyuru boş: telefon bu kartı adsız görür. Ad, adv_data içinde yazılır: b\'\\x02\\x01\\x06\' + bytes([len(ad) + 1, 9]) + ad', 'The advertisement is empty: a phone sees this board without a name. The name goes into adv_data: b\'\\x02\\x01\\x06\' + bytes([len(name) + 1, 9]) + name');
    m.took(500);
    // Even one that nobody may connect to answers when it is asked for more.
    radio.say(new Advert(b.adv.data, b.adv.more, m.truth(open), every, at(m), Infinity, true));
    return null;
  },
  'gap_scan(duration_ms=0, interval_us=1280000, window_us=11250, active=False, /)': (m: Runner, b: Ble, ms: Value, every: Value, window: Value, active: Value) => {
    const radio = ready(m, b);
    if (ms === null) {
      if (radio.scan || isPico(m)) tell(m, b, EVENT.scanDone, () => []);
      return void radio.listen(undefined);
    }
    if (radio.scan && !isPico(m)) failed(m, 'EALREADY', 'Kart zaten dinliyor. Önce ble.gap_scan(None) ile durdur.', 'The board is listening already. Stop it first with ble.gap_scan(None).');
    m.took(300);
    const now = at(m);
    radio.listen({ active: m.truth(active), every: int(every) / 1e6, window: Math.min(int(every), int(window)) / 1e6, since: now, until: int(ms) ? now + int(ms) / 1000 : Infinity, heard: (r) => report(m, b, r), over: () => tell(m, b, EVENT.scanDone, () => []) });
    return null;
  },
  'gap_connect(addr_type, addr=None, scan_duration_ms=2000, min_conn_interval_us=None, max_conn_interval_us=None, /)': (m: Runner, b: Ble, kind: Value, addr: Value, ms: Value) => {
    const radio = ready(m, b);
    if (addr === null) return kind === null ? void radio.giveUp(at(m)) : raise(TYPE_ERROR, 'invalid addr');
    const bytes = [...data(addr)];
    if (bytes.length !== 6) raise(VALUE_ERROR, 'invalid addr');
    if (radio.dialing) failed(m, 'EALREADY', 'Kart zaten başka bir cihaza bağlanmaya çalışıyor.', 'The board is already trying to connect to a device.');
    // The ESP32 cannot listen and call at the same time, so it stops listening by itself.
    if (radio.scan && !isPico(m)) {
      radio.listen(undefined);
      tell(m, b, EVENT.scanDone, () => []);
    }
    const mac = bytes.map((x) => x.toString(16).padStart(2, '0')).join(':');
    const now = at(m);
    // The Pico W goes on until somebody stops it. The ESP32 gives up and says so with a connection that does not exist.
    radio.dial(mac, now, isPico(m) ? Infinity : now + (given(ms) ? int(ms) : 2000) / 1000, (link) => {
      if (link) tell(m, b, EVENT.peripheralConnect, () => [first(m) + link.id, link.outer.kind, macOf(b, link.outer.mac)]);
      else tell(m, b, EVENT.peripheralDisconnect, () => [0xffff, 0xff, view(b.mac, [0, 0, 0, 0, 0, 0])]);
    });
    return null;
  },
  'gap_disconnect(conn_handle, /)': (m: Runner, b: Ble, conn: Value) => {
    const radio = ready(m, b);
    const link = radio.links.find((l) => first(m) + l.id === int(conn));
    link?.end(radio, at(m));
    // The firmware of the Pico W does not look whether there was one.
    return !!link || isPico(m);
  },

  // What this board offers
  *'gatts_register_services(services, /)'(m: Runner, b: Ble, list: Value): Steps {
    return yield* registers(m, b, list);
  },
  'gatts_read(value_handle, /)': (m: Runner, b: Ble, handle: Value) => {
    ready(m, b);
    const h = int(handle);
    // The firmware does not complain about a number that it does not know.
    if (!b.services.some((s) => s.chars.some((c) => c.handle === h || c.descs.some((d) => d.handle === h)))) {
      m.world.note('ble handle', `Bu kartta ${h} numaralı bir değer yok, bu yüzden gatts_read boş döner. Numaraları gatts_register_services verir.`, `This board has no value with the number ${h}, so gatts_read gives nothing. The numbers come from gatts_register_services.`);
      return new Bytes(new Uint8Array());
    }
    const a = own(m, b, handle);
    const out = new Bytes(Uint8Array.from(a.value));
    // With `append` each piece is taken out once.
    if (b.more.has(a)) before.set(a, (a.value = []));
    return out;
  },
  'gatts_write(value_handle, data, send_update=False, /)': (m: Runner, b: Ble, handle: Value, v: Value, update: Value) => {
    const radio = ready(m, b);
    const a = own(m, b, handle) as Char;
    const bytes = [...data(v)];
    if (m.truth(update) && isPico(m) && !(a.flags & (CAN.notify | CAN.indicate))) failed(m, 'EINVAL', 'Bu özellik haber veremez, bu yüzden send_update=True olmaz. İzinlerine bluetooth.FLAG_NOTIFY ekle.', 'This characteristic cannot notify, so send_update=True is not possible. Add bluetooth.FLAG_NOTIFY to its flags.');
    a.most = Math.max(a.most, bytes.length);
    a.value = bytes;
    if (m.truth(update)) for (const link of radio.links) {
      const how = link.asked.get(a) ?? 0;
      if (how) send(m, b, first(m) + link.id, a.handle, null, !(how & 1));
    }
    return bytes.length;
  },
  'gatts_notify(conn_handle, value_handle, data=None, /)': (m: Runner, b: Ble, conn: Value, handle: Value, v: Value) => send(m, b, conn, handle, v, false),
  'gatts_indicate(conn_handle, value_handle, data=None, /)': (m: Runner, b: Ble, conn: Value, handle: Value, v: Value) => send(m, b, conn, handle, v, true),
  'gatts_set_buffer(value_handle, len, append=False, /)': (m: Runner, b: Ble, handle: Value, n: Value, append: Value) => {
    ready(m, b);
    const a = own(m, b, handle);
    a.most = int(n);
    if (m.truth(append)) b.more.add(a);
    else b.more.delete(a);
    return null;
  },

  // What another one offers
  'gattc_discover_services(conn_handle, uuid=None, /)': (m: Runner, b: Ble, conn: Value, uuid: Value) => {
    const link = linkOf(m, b, conn);
    link.explore(b.radio!, at(m), (list) => {
      for (const s of list ?? []) if (!given(uuid) || same(s.uuid, (uuid as Uuid).name)) tell(m, b, EVENT.service, () => [first(m) + link.id, s.start, s.end, new Uuid(s.uuid)]);
      tell(m, b, EVENT.serviceDone, () => [first(m) + link.id, list ? 0 : status(m, undefined)]);
    }, 'services');
    return null;
  },
  'gattc_discover_characteristics(conn_handle, start_handle, end_handle, uuid=None, /)': (m: Runner, b: Ble, conn: Value, start: Value, end: Value, uuid: Value) => {
    const link = linkOf(m, b, conn);
    const chars = link.other(b.radio!).services.filter((s) => s.start <= int(end) && s.end >= int(start)).flatMap((s) => s.chars.map((c, i) => ({ c, last: s.chars[i + 1] ? s.chars[i + 1]!.handle - 2 : s.end })));
    link.ask(b.radio!, at(m), (reply) => reply({ value: [] }), (a) => {
      if (a) for (const { c, last } of chars) if (c.handle >= int(start) && c.handle <= int(end) && (!given(uuid) || same(c.uuid, (uuid as Uuid).name))) tell(m, b, EVENT.char, () => [first(m) + link.id, last, c.handle, c.flags, new Uuid(c.uuid)]);
      tell(m, b, EVENT.charDone, () => [first(m) + link.id, a ? 0 : status(m, a)]);
    }, 1 + chars.length);
    return null;
  },
  'gattc_discover_descriptors(conn_handle, start_handle, end_handle, /)': (m: Runner, b: Ble, conn: Value, start: Value, end: Value) => {
    const link = linkOf(m, b, conn);
    const descs = link.other(b.radio!).services.flatMap((s) => s.chars.flatMap((c) => c.descs)).filter((d) => d.handle >= int(start) && d.handle <= int(end));
    link.ask(b.radio!, at(m), (reply) => reply({ value: [] }), (a) => {
      if (a) for (const d of descs) tell(m, b, EVENT.desc, () => [first(m) + link.id, d.handle, new Uuid(d.uuid)]);
      tell(m, b, EVENT.descDone, () => [first(m) + link.id, a ? 0 : status(m, a)]);
    });
    return null;
  },
  'gattc_read(conn_handle, value_handle, /)': (m: Runner, b: Ble, conn: Value, handle: Value) => {
    const link = linkOf(m, b, conn);
    const h = int(handle);
    const what = theirs(m, link, b, handle);
    const done = (a: Answer): void => {
      if (a && 'value' in a) tell(m, b, EVENT.readResult, () => [first(m) + link.id, h, view(b.bytes, a.value)]);
      tell(m, b, EVENT.readDone, () => [first(m) + link.id, h, status(m, a)]);
    };
    // 1: there is nothing with this number.
    if (what) link.read(b.radio!, at(m), what, done);
    else link.ask(b.radio!, at(m), (reply) => reply({ error: 1 }), done);
    return null;
  },
  'gattc_write(conn_handle, value_handle, data, mode=0, /)': (m: Runner, b: Ble, conn: Value, handle: Value, v: Value, mode: Value) => {
    const link = linkOf(m, b, conn);
    const h = int(handle);
    const what = theirs(m, link, b, handle);
    const bytes = [...data(v)];
    const done = (a: Answer): void => tell(m, b, EVENT.writeDone, () => [first(m) + link.id, h, status(m, a)]);
    if (!int(mode)) {
      if (what && !link.write(b.radio!, at(m), what, bytes, false)) failed(m, 'ENOMEM', 'Program Bluetooth\'un gönderebildiğinden hızlı veri yolluyor. Her gönderimden sonra time.sleep_ms(20) yaz.', 'The program sends faster than Bluetooth can. Write time.sleep_ms(20) after each one.');
    } else if (what) link.write(b.radio!, at(m), what, bytes, true, done);
    else link.ask(b.radio!, at(m), (reply) => reply({ error: 1 }), done);
    return null;
  },
  'gattc_exchange_mtu(conn_handle, /)': (m: Runner, b: Ble, conn: Value) => {
    linkOf(m, b, conn).widen(b.radio!, at(m));
    return null;
  },
  'gap_pair(conn_handle, /)': (m: Runner, b: Ble) => (ready(m, b), noPairing(m), null),
  'gap_passkey(conn_handle, action, passkey, /)': (m: Runner, b: Ble) => (ready(m, b), noPairing(m), null),
});

register(NAME, (m) => {
  needsBle(m, 'bluetooth');
  return { BLE, UUID, FLAG_READ: CAN.read, FLAG_WRITE_NO_RESPONSE: CAN.quick, FLAG_WRITE: CAN.write, FLAG_NOTIFY: CAN.notify, FLAG_INDICATE: CAN.indicate };
}, ['rp2040', 'esp32', 'esp8266']);
