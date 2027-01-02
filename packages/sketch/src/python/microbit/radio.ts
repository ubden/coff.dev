import { clockOf, type Net } from '../../net.ts';
import { data, int, room, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, hinted, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Named, type Value } from '../value.ts';

/** The module `radio`: messages between the micro:bits on a desk. */

interface Message {
  bytes: Uint8Array;
  /** Strength of the signal in dBm. */
  strength: number;
  /** Second of the circuit at which it arrives. */
  at: number;
}
/** What can be set, with the smallest and the largest number for it. */
const SETTINGS = {
  length: [32, 1, 251],
  queue: [3, 1, 254],
  channel: [7, 0, 83],
  power: [6, 0, 7],
  data_rate: [0, 0, 2],
  address: [0x75626974, 0, 0xffffffff],
  group: [0, 0, 255],
} as const;
type Setting = keyof typeof SETTINGS;
type Settings = Record<Setting, number>;
const usual = (): Settings => Object.fromEntries(Object.entries(SETTINGS).map(([k, [v]]) => [k, v])) as Settings;

interface Station {
  set: Settings;
  on: boolean;
  box: Message[];
  /** Messages in a row that nobody has heard. */
  lonely: number;
}
/** The stations of each desk, by the boards they are on. */
const airs = new WeakMap<Net, Map<string, Station>>();
const airOf = (m: Runner): Map<string, Station> => {
  let air = airs.get(m.world.net);
  if (!air) airs.set(m.world.net, (air = new Map()));
  return air;
};
/** The radio goes on when the module is imported. */
const station = (m: Runner): Station =>
  m.keep('microbit radio', () => {
    const s = { set: usual(), on: true, box: [], lonely: 0 };
    airOf(m).set(m.world.uid, s);
    return s;
  });

/** dBm of the eight steps of `power`, and what gets lost on the way over a desk. */
const POWER = [-30, -20, -16, -12, -8, -4, 0, 4];
const LOST = 45;
/** Microseconds of a byte at one million bits a second, and bytes around each message. */
const BYTE = 8;
const AROUND = 12;
/** What the board puts in front of a text, so that the other one knows it is one. */
const TEXT = [1, 0, 1];
/** Bytes that a message takes in the box besides its own. */
const LABEL = 6;
/** The box has room for `queue` messages of the full length. Shorter ones take less, so more of them fit. */
const fits = ({ set, box }: Station, size: number): boolean => box.reduce((sum, o) => sum + LABEL + o.bytes.length, LABEL + size) <= (LABEL + set.length) * set.queue;
const PERIOD = 2 ** 30;
/** So many messages without anybody who hears them need a word. */
const LONELY = 3;

const active = (m: Runner): Station => {
  const s = station(m);
  return s.on ? s : hinted(VALUE_ERROR, 'Telsiz kapalı. Önce radio.on() yaz.', 'The radio is off. Write radio.on() first.', 'radio is not enabled');
};
const matches = (a: Settings, b: Settings): boolean => a.channel === b.channel && a.group === b.group && a.address === b.address && a.data_rate === b.data_rate;

function send(m: Runner, bytes: readonly number[]): void {
  const s = active(m);
  const { length, power, data_rate } = s.set;
  if (bytes.length > length) {
    const spare = length - (bytes[0] === TEXT[0] && bytes[1] === TEXT[1] && bytes[2] === TEXT[2] ? TEXT.length : 0);
    m.world.note('microbit radio long', `Telsiz mesajı çok uzun, sonu kesildi: şu anki ayarla en çok ${spare} harf gider. İki karta da radio.config(length=251) yaz.`, `The message for the radio is too long, and its end was cut off: at most ${spare} letters go with this setting. Write radio.config(length=251) on both boards.`);
  }
  const cut = Uint8Array.from(bytes.slice(0, length));
  const us = (BYTE * (cut.length + AROUND)) / (data_rate === 1 ? 2 : data_rate === 2 ? 0.25 : 1);
  m.time += us + 140;
  const at = clockOf(m.world);
  const others = [...airOf(m)].filter(([uid]) => uid !== m.world.uid).map(([, o]) => o);
  const near = others.filter((o) => o.on && matches(o.set, s.set));
  for (const o of near) {
    // A full box takes nothing more: the new message is lost.
    const bytes = cut.subarray(0, o.set.length);
    if (fits(o, bytes.length)) o.box.push({ bytes, strength: POWER[power]! - LOST, at });
  }
  if (near.length) {
    s.lonely = 0;
    m.world.unsay?.('microbit radio alone');
  } else if (++s.lonely === LONELY) {
    const other = others.find((o) => o.on);
    const [tr, en] = other
      ? [`Öteki kart başka bir ayarda: burada grup ${s.set.group} ve kanal ${s.set.channel}, orada grup ${other.set.group} ve kanal ${other.set.channel}. İki programa da aynı radio.config(...) satırını yaz.`, `The other board has other settings: group ${s.set.group} and channel ${s.set.channel} here, group ${other.set.group} and channel ${other.set.channel} there. Write the same radio.config(...) in both programs.`]
      : ['Masada telsizi açık başka bir micro:bit yok. İkinci bir micro:bit koy ve programına import radio yaz.', 'There is no other micro:bit on the desk with its radio on. Put a second one there and write import radio in its program.'];
    m.world.note('microbit radio alone', `Telsizin yolladığını kimse duymuyor. ${tr}`, `Nobody hears what the radio sends. ${en}`);
  }
}

/** The oldest message that has arrived. */
function next(m: Runner): Message | undefined {
  const { box } = active(m);
  m.took(4);
  return box[0] && box[0].at <= clockOf(m.world) ? box.shift() : undefined;
}

export const RADIO = (m: Runner | undefined): Table => {
  if (m) station(m);
  return {
    RATE_1MBIT: 0,
    RATE_2MBIT: 1,
    'on()': (r: Runner) => void (station(r).on = true),
    'off()': (r: Runner) => void Object.assign(station(r), { on: false, box: [] }),
    'config(*args, **settings)': (r: Runner, args: Value[], named: Named) => {
      if (args.length) hinted(TYPE_ERROR, 'radio.config içinde her ayar adıyla yazılır: radio.config(group=23)', 'Each setting of radio.config needs its name: radio.config(group=23)', 'arguments must be keywords');
      const s = station(r);
      const set = { ...s.set };
      for (const [name, v] of named as Map<string, Value>) {
        if (!Object.hasOwn(SETTINGS, name)) hinted(VALUE_ERROR, `radio.config "${name}" diye bir ayar bilmez. Bildikleri: ${Object.keys(SETTINGS).join(', ')}.`, `radio.config has no setting "${name}". It knows ${Object.keys(SETTINGS).join(', ')}.`, `unknown argument '${name}'`);
        const n = int(v);
        const [, low, high] = SETTINGS[name as Setting];
        if (n < low || n > high) hinted(VALUE_ERROR, `radio.config(${name}=...) ${low} ile ${high} arasında bir sayı alır, ${n} verildi.`, `radio.config(${name}=...) takes a number from ${low} to ${high}, but ${n} was given.`, `value out of range for argument '${name}'`);
        set[name as Setting] = n;
      }
      // What waited in a box of another size is gone.
      if (set.length !== s.set.length || set.queue !== s.set.queue) s.box = [];
      s.set = set;
    },
    'reset()': (r: Runner) => void Object.assign(station(r), { set: usual(), box: [] }),
    'send_bytes(message, /)': (r: Runner, v: Value) => send(r, [...data(v)]),
    'send(message, /)': (r: Runner, v: Value) => {
      const o = bare(v);
      if (typeof o !== 'string' && !(o instanceof Bytes)) hinted(TYPE_ERROR, 'radio.send bir yazı gönderir. Sayıyı önce yazıya çevir: radio.send(str(sayi))', 'radio.send sends a text. Turn a number into a text first: radio.send(str(number))', `can't convert '${typeOf(o).name}' object to str implicitly`);
      send(r, [...TEXT, ...data(o)]);
    },
    'receive()': (r: Runner) => {
      const one = next(r);
      if (!one) return null;
      if (!TEXT.every((b, i) => one.bytes[i] === b)) hinted(VALUE_ERROR, 'Gelen mesaj bir yazı değil, bayt olarak gönderilmiş. Onu radio.receive_bytes() ile al.', 'The message that came is no text, it was sent as bytes. Take it with radio.receive_bytes().', 'received packet is not a string');
      return new TextDecoder().decode(one.bytes.subarray(TEXT.length));
    },
    'receive_bytes()': (r: Runner) => {
      const one = next(r);
      return one ? new Bytes(one.bytes.slice()) : null;
    },
    'receive_bytes_into(buffer, /)': (r: Runner, v: Value) => {
      const to = room(v);
      const one = next(r);
      if (!one) return null;
      to.set(one.bytes.subarray(0, to.length));
      return one.bytes.length;
    },
    'receive_full()': (r: Runner) => {
      const one = next(r);
      return one ? new Tuple([new Bytes(one.bytes.slice()), one.strength, Math.floor(r.time - (clockOf(r.world) - one.at) * 1e6) % PERIOD]) : null;
    },
  };
};
