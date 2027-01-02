import { ERRORS } from '../../idf/mode.ts';
import { asleep, channelOf, enter, EVERYBODY, leave, macBytes, macText, MOST, pass, type Peer, PEERS, sendTo, type Station } from '../../libraries/radio-espnow.ts';
import { clockOf } from '../../net.ts';
import { wait, type Steps } from '../later.ts';
import { data, field, int, kind, MISSING, register, script, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Bytes, type Class, Dict, hinted, Instance, OS_ERROR, raise, Tuple, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { host, needsRadio } from './air.ts';
import { core, familyOf, given } from './board.ts';
import type { Ready } from './system.ts';

/** espnow: messages from board to board without a network. The air is the same one as for Arduino programs. */

const [ADDRESS, KEY] = [6, 16];
/** Bytes that a message takes in the buffer besides its own. */
const AROUND = 13;
type Code = 'NOT_INIT' | 'FULL' | 'NOT_FOUND' | 'EXIST' | 'IF' | 'CHAN' | 'NO_MEM' | 'ARG';

/** The error of the chip with its number and its name, as on the board. */
function no(code: Code, tr: string, en: string): never {
  const name = `ESP_ERR_ESPNOW_${code}` as const;
  return hinted(OS_ERROR, tr, en, -ERRORS[name]!, name);
}

interface Message {
  from: string;
  bytes: readonly number[];
  rssi: number;
  time: number;
}
class Now extends Instance implements Ready {
  station: Station | undefined;
  readonly inbox: Message[] = [];
  room = 526;
  limit = 300_000;
  /** What `irecv` gives every time, with other bytes in it. */
  readonly same: Value[] = [null, new Bytes(new Uint8Array(MOST), false)];
  readonly peers = new Dict();
  heard: Value = null;
  /** Sent, confirmed, not confirmed, come in, lost because there was no room. */
  readonly counts = [0, 0, 0, 0, 0];

  get used(): number {
    return this.inbox.reduce((n, x) => n + x.bytes.length + AROUND, 0);
  }
  active(m: Runner, on: boolean): void {
    if (on === !!this.station) return;
    if (!on) {
      leave(host(m));
      this.station = undefined;
      this.inbox.length = 0;
      return;
    }
    m.took(3000);
    const s = enter(core(m), host(m));
    // Another board may hand a message over. Then it is the time of this one that counts.
    s.wake = (at) => void m.at(m.time + Math.max(0, at - clockOf(m.world)) * 1e6, () => pass(s));
    s.take = (from, bytes, rssi) => {
      const time = Math.floor(m.time / 1000);
      if (this.used + bytes.length + AROUND > this.room) {
        this.counts[4]!++;
        m.world.note('espnow full', 'Gelen ESP-NOW mesajlarının bir kısmı atıldı, çünkü program onları yeterince sık okumuyor. recv() daha sık çağrılmalı ya da e.active(True) satırından önce e.config(rxbuf=2000) yazılmalı.', 'Some ESP-NOW messages were thrown away because the program does not read them often enough. Call recv() more often, or write e.config(rxbuf=2000) before e.active(True).');
        return;
      }
      this.counts[3]!++;
      this.inbox.push({ from, bytes, rssi, time });
      this.peers.set(new Bytes(Uint8Array.from(macBytes(from))), [rssi, time]);
      if (this.heard !== null) m.interrupt(this.heard, this);
    };
    this.station = s;
  }
  ready(): { read: boolean; write: boolean } {
    return { read: this.inbox.length > 0, write: !!this.station };
  }
  open(): Station {
    return this.station ?? no('NOT_INIT', 'Önce ESP-NOW açılır: e = espnow.ESPNow() ve e.active(True)', 'Switch ESP-NOW on first: e = espnow.ESPNow() and e.active(True)');
  }
  *next(m: Runner, ms: Value): Steps {
    this.open();
    if (asleep.has(host(m))) m.world.note('espnow radio', 'Telsiz kapalı olduğu için mesaj gelmez. Şunu ekle: sta = network.WLAN(network.STA_IF) ve sta.active(True)', 'No message arrives because the radio is off. Add sta = network.WLAN(network.STA_IF) and sta.active(True)');
    const limit = given(ms) ? int(ms) : this.limit;
    if (!this.inbox.length && limit) yield* wait(limit < 0 ? Infinity : m.time + limit * 1000, () => (this.inbox.length ? true : undefined), 100);
    return this.inbox.length > 0;
  }
}

const address = (v: Value): string => {
  const b = data(v);
  if (b.length !== ADDRESS) hinted(VALUE_ERROR, `Kartın adresi 6 bayttır, burada ${b.length} bayt var. Örnek: b'\\x24\\x6f\\x28\\x01\\x02\\x03'. O kartın adresini orada print(sta.config('mac')) yazdırır.`, `The address of a board has 6 bytes, but there are ${b.length}. Example: b'\\x24\\x6f\\x28\\x01\\x02\\x03'. On that board print(sta.config('mac')) shows it.`, 'invalid buffer length');
  return macText([...b]);
};
const bytesOf = (mac: string): Bytes => new Bytes(Uint8Array.from(macBytes(mac)));

interface Way {
  key: string | undefined;
  channel: number;
  point: number;
}
const ways = new WeakMap<Peer, Way>();
/** The settings of a peer, from the places or the names they were given with. */
function peerOf(old: Way | undefined, [key, channel, point, locked]: Value[], m: Runner): Peer {
  const given16 = key !== undefined && given(key) ? data(key) : undefined;
  if (given16 && given16.length !== KEY && given16.length) hinted(VALUE_ERROR, `Anahtar (lmk) 16 bayttır, bu ${given16.length} bayt.`, `The key (lmk) has 16 bytes, this one has ${given16.length}.`, 'invalid buffer length');
  const own = given16 ? (given16.length ? [...given16].join() : undefined) : old?.key;
  const on = locked !== undefined && given(locked) ? m.truth(locked) : own !== undefined;
  const way: Way = { key: own, channel: channel !== undefined && given(channel) ? int(channel) : (old?.channel ?? 0), point: point !== undefined && given(point) ? int(point) : (old?.point ?? 0) };
  const peer: Peer = { channel: way.channel, key: on ? own : undefined };
  ways.set(peer, way);
  return peer;
}

function *send(m: Runner, e: Now, to: Value, msg: Value, sync: Value): Steps {
  const s = e.open();
  const small = familyOf(m) === 'esp8266';
  // `e.send("hello")` goes to everybody it knows.
  if (msg === MISSING) [to, msg, sync] = [null, to, true];
  const bytes = [...data(msg)];
  if (!bytes.length || bytes.length > MOST) no('ARG', `Bir ESP-NOW mesajında 1 ile ${MOST} arasında bayt olur, burada ${bytes.length} var.`, `An ESP-NOW message has between 1 and ${MOST} bytes, but this one has ${bytes.length}.`);
  const me = host(m);
  if (asleep.has(me)) no('IF', 'Telsiz kapalı. Önce sta = network.WLAN(network.STA_IF) ve sta.active(True) yazılır.', 'The radio is off. Write sta = network.WLAN(network.STA_IF) and sta.active(True) first.');
  const all = to === null ? [...s.peers.keys()].filter((mac) => mac !== EVERYBODY) : [address(to)];
  if (to !== null && !small && !s.peers.has(all[0]!)) no('NOT_FOUND', `Bu adrese göndermek için önce tanıtılır: e.add_peer(${all[0] === EVERYBODY ? "b'\\xff' * 6" : 'adres'})`, `Add this address before sending to it: e.add_peer(${all[0] === EVERYBODY ? "b'\\xff' * 6" : 'address'})`);
  if (!all.length) no('NOT_FOUND', 'Henüz hiç kart tanıtılmadı: e.add_peer(adres)', 'No board was added yet: e.add_peer(address)');
  m.world.net.tend(clockOf(m.world));
  const channel = channelOf(me);
  for (const mac of all) {
    const wish = s.peers.get(mac)?.channel;
    if (wish && wish !== channel) no('CHAN', `add_peer ile verilen kanal ${wish}, ama kartın telsizi ${channel}. kanalda. channel=0 yaz: o zaman hep doğru kanal kullanılır.`, `The channel given to add_peer is ${wish}, but the radio of the board is on channel ${channel}. Write channel=0 to use the right one always.`);
  }
  let [left, good] = [all.length, true];
  for (const mac of all) {
    // When too many wait to be sent, the program waits until there is room.
    while (sendTo(core(m), s, mac, bytes, (done) => {
      left--;
      good &&= done;
      e.counts[done ? 1 : 2]!++;
    }) !== 0) yield* wait(m.time + 1000);
    e.counts[0]!++;
  }
  if (sync !== MISSING && sync !== null && !m.truth(sync)) return true;
  yield* wait(Infinity, () => (left ? undefined : true), 100);
  return good;
}

const NOW = (family: string): Class => {
  const large: Table = {
    'get_peer(mac, /)': (_: Runner, e: Now, mac: Value) => one(e, mac),
    'mod_peer(mac, lmk=None, channel=None, ifidx=None, encrypt=None)': (m: Runner, e: Now, mac: Value, ...rest: Value[]) => {
      const s = e.open();
      const to = address(mac);
      const old = s.peers.get(to) ?? unknown();
      s.peers.set(to, peerOf(ways.get(old), rest, m));
    },
    'peer_count()': (_: Runner, e: Now) => {
      const all = [...e.open().peers.values()];
      return new Tuple([all.length, all.filter((p) => p.key).length]);
    },
    'stats()': (_: Runner, e: Now) => new Tuple([...e.counts]),
    'irq(callback, /)': (_: Runner, e: Now, run: Value) => {
      e.open();
      e.heard = run;
    },
    peers_table: field((_, e: Now) => e.peers),
  };
  return kind(
    'ESPNow()',
    (m: Runner, cls: Class) => m.keep('espnow', () => new Now(cls)),
    {
      'active(flag=..., /)': (m: Runner, e: Now, on: Value) => {
        if (on !== MISSING) e.active(m, m.truth(on));
        return !!e.station;
      },
      'config(param=None, /, *, rxbuf=None, timeout_ms=None, rate=None)': (_: Runner, e: Now, what: Value, room: Value, limit: Value, rate: Value) => {
        if (what !== null) {
          const all: Record<string, number> = { rxbuf: e.room, timeout_ms: e.limit };
          return all[text(what)] ?? raise(VALUE_ERROR, 'unknown config param');
        }
        if (room !== null) {
          e.room = int(room);
          if (e.station) return hinted(VALUE_ERROR, 'rxbuf, e.active(True) satırından önce ayarlanır.', 'rxbuf is set before e.active(True).', 'rxbuf');
        }
        if (limit !== null) e.limit = int(limit);
        if (rate !== null) int(rate);
        return null;
      },
      'send(peer, msg=..., sync=..., /)': send,
      *'recv(timeout_ms=None, /)'(m: Runner, e: Now, ms: Value): Steps {
        if (!(yield* e.next(m, ms))) return new Tuple([null, null]);
        const { from, bytes } = e.inbox.shift()!;
        return [bytesOf(from), new Bytes(Uint8Array.from(bytes))];
      },
      *'irecv(timeout_ms=None, /)'(m: Runner, e: Now, ms: Value): Steps {
        return yield* into(m, e, ms);
      },
      *'recvinto(data, timeout_ms=None, /)'(m: Runner, e: Now, to: Value, ms: Value): Steps {
        const list = Array.isArray(to) ? (to as Value[]) : [];
        const room = list[1];
        if (list.length < 2) raise(VALUE_ERROR, 'ESPNow.recvinto(): Invalid argument');
        if (!(room instanceof Bytes) || room.fixed) return raise(TYPE_ERROR, 'object with buffer protocol required');
        if (!(yield* e.next(m, ms))) return 0;
        const { from, bytes, rssi, time } = e.inbox.shift()!;
        list[0] = bytesOf(from);
        room.data = Uint8Array.from(bytes);
        if (list.length >= 4) [list[2], list[3]] = [rssi, time];
        return bytes.length;
      },
      'any()': (_: Runner, e: Now) => (e.open(), e.inbox.length > 0),
      'set_pmk(pmk, /)': (_: Runner, e: Now, key: Value) => {
        e.open();
        if (data(key).length !== KEY) raise(VALUE_ERROR, 'invalid buffer length');
      },
      'add_peer(mac, lmk=None, channel=None, ifidx=None, encrypt=None)': (m: Runner, e: Now, mac: Value, ...rest: Value[]) => {
        const s = e.open();
        const to = address(mac);
        if (s.peers.has(to)) no('EXIST', 'Bu adres zaten tanıtıldı. add_peer her kart için bir kez çağrılır.', 'This address was added already. Call add_peer once for each board.');
        if (s.peers.size >= PEERS) no('FULL', `Bir kart en çok ${PEERS} kart tanır.`, `A board can know ${PEERS} boards at most.`);
        if (to === host(m).mac) m.world.note('espnow self', 'add_peer ile bu kartın kendi adresi verildi. Öteki kartın adresi gerekir: o kartta print(sta.config("mac")) yaz.', 'add_peer got the address of this board itself. It needs the one of the other board: write print(sta.config("mac")) there.');
        s.peers.set(to, peerOf(undefined, rest, m));
      },
      'del_peer(mac, /)': (_: Runner, e: Now, mac: Value) => void (e.open().peers.delete(address(mac)) || unknown()),
      'get_peers()': (_: Runner, e: Now) => new Tuple([...e.open().peers.keys()].map((mac) => one(e, bytesOf(mac)))),
      '__iter__()': (_: Runner, e: Now) => e,
      *'__next__()'(m: Runner, e: Now): Steps {
        return yield* into(m, e, null);
      },
      ...(family !== 'esp8266' && large),
    },
  );
  function *into(m: Runner, e: Now, ms: Value): Steps {
    if (!(yield* e.next(m, ms))) return new Tuple([null, null]);
    const { from, bytes } = e.inbox.shift()!;
    e.same[0] = bytesOf(from);
    (e.same[1] as Bytes).data = Uint8Array.from(bytes);
    return e.same as Value;
  }
};
const unknown = (): never => no('NOT_FOUND', 'Bu adres add_peer ile tanıtılmadı.', 'This address was not added with add_peer.');
function one(e: Now, mac: Value): Tuple {
  const peer = e.open().peers.get(address(mac)) ?? unknown();
  const way = ways.get(peer);
  return new Tuple([mac, new Bytes(Uint8Array.from(way?.key?.split(',').map(Number) ?? new Uint8Array(KEY))), way?.channel ?? 0, way?.point ?? 0, peer.key !== undefined]);
}

const KINDS = { esp32: NOW('esp32'), esp8266: NOW('esp8266') };
register(
  'espnow',
  (m) => {
    needsRadio(m, 'espnow');
    const rates = { RATE_1M: 0, RATE_2M: 1, RATE_5M: 2, RATE_11M: 3, RATE_54M: 12, RATE_24M: 9, RATE_12M: 10, RATE_6M: 11, RATE_LORA_250K: 41, RATE_LORA_500K: 42 };
    const small = m?.world.chip.family === 'esp8266';
    return { ESPNow: KINDS[small ? 'esp8266' : 'esp32'], MAX_DATA_LEN: MOST, KEY_LEN: KEY, ADDR_LEN: ADDRESS, MAX_TOTAL_PEER_NUM: PEERS, MAX_ENCRYPT_PEER_NUM: 6, ...(!small && rates) };
  },
  ['esp32', 'esp8266'],
);

/** The same for programs with asyncio. */
script(
  'aioespnow',
  `
import asyncio
import espnow


class AIOESPNow(espnow.ESPNow):
    async def arecv(self):
        while not self.any():
            await asyncio.sleep_ms(1)
        return self.recv(0)

    async def airecv(self):
        while not self.any():
            await asyncio.sleep_ms(1)
        return self.irecv(0)

    async def asend(self, mac, msg=None, sync=None):
        if msg is None:
            mac, msg = None, mac
        await asyncio.sleep_ms(0)
        return self.send(mac, msg, sync)

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.airecv()
`,
  ['esp32', 'esp8266'],
);
