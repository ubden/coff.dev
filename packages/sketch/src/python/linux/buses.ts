import { pinWith } from '../../devices/device.ts';
import { without } from '../../devices/own.ts';
import { shift } from '../../libraries/spi.ts';
import { addressOf } from '../../wiring.ts';
import { core } from '../modules/board.ts';
import { wait, type Steps } from '../later.ts';
import { computer, data, field, int, kind, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { repr } from '../show.ts';
import { bare, Bytes, Class, hinted, Instance, OS_ERROR, OVERFLOW_ERROR, raise, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { strerror } from './errors.ts';
import { headerOf, lineAt, type Line } from './pins.ts';

/** The files /dev/i2c-1 and /dev/spidev0.0 with the libraries that use them: smbus, smbus2 and spidev. */

/** An error of the system, with a sentence for the person. */
export function system(n: number, tr: string, en: string, about?: string): never {
  return hinted(OS_ERROR, tr, en, n, strerror(n), ...(about === undefined ? [] : [about]));
}
const [ENOENT, EBADF, EINVAL, ETIMEDOUT, EREMOTEIO] = [2, 9, 22, 110, 121];
const spot = (l: Line): string => `${l.name} (Pin ${headerOf(l.n)})`;

// ---- I2C

/** 100 kHz, as long as /boot/firmware/config.txt says nothing else. */
const I2C_HERTZ = 100_000;
/** The kernel gives a part a second to let go of the clock line. */
const I2C_PATIENCE = 1e6;

/** One pair of wires for I2C. */
export class I2cPort {
  readonly sda: Line;
  readonly scl: Line;
  constructor(sda: Line, scl: Line) {
    this.sda = sda;
    this.scl = scl;
  }
  begin(m: Runner): void {
    for (const l of [this.sda, this.scl]) {
      l.input(m, 'up');
      l.way = 'I2C';
    }
  }
  private takes(m: Runner, bytes: number): void {
    m.took(150);
    m.time += ((bytes * 9 + 2) * 1e6) / I2C_HERTZ + (m.world.bus.held ?? 0);
  }
  private *late(m: Runner): Steps<number[] | undefined> {
    const { bus } = m.world;
    if (!bus.late) return undefined;
    let back: number[] | undefined;
    yield* wait(m.time + I2C_PATIENCE, () => ((back = bus.late?.()) ? true : undefined), 100);
    if (back) return back;
    bus.late = undefined;
    return system(ETIMEDOUT, 'Karşı kart saat hattını (SCL) bir saniye tuttu ve cevap vermedi. Karşı kartın programı hemen cevap vermeli.', 'The other board held the clock line (SCL) for a second and did not answer. The program of the other board has to answer at once.');
  }
  /** Somebody answers at this address. */
  there(m: Runner, address: number): boolean {
    const yes = m.world.bus.send(this.sda.n, this.scl.n, address, [], I2C_HERTZ) === 0;
    this.takes(m, 1);
    return yes;
  }
  *send(m: Runner, address: number, bytes: readonly number[]): Steps<void> {
    this.check(address);
    const answer = m.world.bus.send(this.sda.n, this.scl.n, address, bytes, I2C_HERTZ);
    this.takes(m, answer === 2 ? 1 : bytes.length + 1);
    if (answer) this.nobody(m, address, answer === 3);
    const late = yield* this.late(m);
    if (late?.[0]) this.nobody(m, address, late[0] === 3);
  }
  *ask(m: Runner, address: number, count: number): Steps<number[]> {
    this.check(address);
    const back = m.world.bus.ask(this.sda.n, this.scl.n, address, count, I2C_HERTZ);
    this.takes(m, back || m.world.bus.late ? count + 1 : 1);
    if (!back && !m.world.bus.late) this.nobody(m, address, false);
    return (yield* this.late(m)) ?? back!;
  }
  private check(address: number): void {
    if (address < 0 || address > 0x7f) system(EINVAL, `I2C adresi 0 ile 127 (0x7F) arasında olur, burada ${address} yazıyor.`, `An I2C address is a number from 0 to 127 (0x7F), here it is ${address}.`);
  }
  /** Says why nobody answers: the wires, or the address. */
  private nobody(m: Runner, address: number, refused: boolean): never {
    const { bus } = m.world;
    const [sda, scl] = [this.sda, this.scl];
    const hex = (n: number) => `0x${n.toString(16).padStart(2, '0')}`;
    const say = (tr: string, en: string) => system(EREMOTEIO, `${hex(address)} adresinden cevap gelmedi. ${tr}`, `Nobody answered at the address ${hex(address)}. ${en}`);
    if (refused) return system(EREMOTEIO, `${hex(address)} adresindeki parça bu baytları kabul etmedi. Parçanın bu komutu bilip bilmediğine bak.`, `The part at the address ${hex(address)} refused these bytes. See whether it knows this command.`);
    const has = (n: number, what: string) => bus.at(n).filter((c) => c.device.site.item.i2c && pinWith(c.device.site.item, what)?.id === c.pin).map((c) => c.device);
    const [right, swapped] = [has(sda.n, 'I2C SDA').filter((d) => has(scl.n, 'I2C SCL').includes(d)), has(sda.n, 'I2C SCL').some((d) => has(scl.n, 'I2C SDA').includes(d))];
    if (swapped) return say('SDA ve SCL kablolarının yerini değiştir.', 'Swap the wires of SDA and SCL.');
    const quiet = right.find((d) => d.advice)?.advice;
    if (quiet) return say(quiet.tr, quiet.en);
    const others = [...new Set(right.flatMap((d) => (addressOf(d) < 0 ? [] : hex(addressOf(d)))))];
    if (others.length) return say(`Bu kablolardaki parçanın adresi ${others.join(', ')}. Programa onu yaz.`, `The part on these wires has the address ${others.join(', ')}. Write that one.`);
    const loose = [sda, scl].filter((l) => !bus.wired(l.n)).map(spot);
    if (loose.length) return say(`${loose.join(' ve ')} pinine bağlı bir şey yok. Parçanın SDA ucu ${spot(sda)}, SCL ucu ${spot(scl)} pinine bağlanır.`, `Nothing is connected to ${loose.join(' and ')}. SDA of the part belongs to ${spot(sda)} and SCL to ${spot(scl)}.`);
    const own = without(bus.at(sda.n), bus.at(scl.n));
    if (own) return say(own.tr, own.en);
    return say('Parçanın + ve GND kablolarını da denetle.', 'Look at the wires for plus and GND of the part as well.');
  }
}

/** The bus with this number, as /dev names it. The system of a Raspberry Pi switches on only number 1. */
export function i2cPort(m: Runner, n: number): I2cPort {
  const path = `/dev/i2c-${n}`;
  if (n !== 1) system(ENOENT, n === 0 ? 'I2C-0 karttaki küçük belleklere ayrılmıştır ve kapalıdır. Parçalar I2C-1 ile konuşur: SMBus(1)' : `${path} yok. Raspberry Pi'nin pinlerindeki I2C'nin numarası 1'dir: SMBus(1)`, n === 0 ? 'I2C-0 is reserved for the memory chips of add-on boards and is switched off. Parts use I2C-1: SMBus(1)' : `There is no ${path}. The I2C on the pins of a Raspberry Pi has the number 1: SMBus(1)`, path);
  return m.keep(`i2c ${n}`, () => {
    const port = new I2cPort(lineAt(m, 2), lineAt(m, 3));
    port.begin(m);
    return port;
  });
}

class Smbus extends Instance {
  port: I2cPort | undefined;
  pec = 0;
  readonly two: boolean;
  constructor(cls: Class, two: boolean) {
    super(cls);
    this.two = two;
  }
  open(m: Runner, bus: Value): void {
    const v = bare(bus);
    const n = typeof v === 'string' ? Number(/^\/dev\/i2c-(\d+)$/.exec(v)?.[1] ?? raise(OS_ERROR, ENOENT, strerror(ENOENT), v)) : typeof v === 'number' || typeof v === 'boolean' ? Number(v) : raise(TYPE_ERROR, this.two ? `Unexpected type(bus)=<class '${typeOf(v).name}'>` : `an integer is required (got type ${typeOf(v).name})`);
    this.port = i2cPort(m, n);
  }
  get wires(): I2cPort {
    return this.port ?? system(EBADF, 'I2C açık değil. SMBus(1) yaz ya da open(1) çağır.', 'I2C is not open. Write SMBus(1), or call open(1).');
  }
}
const byte = (v: Value): number => int(v) & 255;
const bytesOf = (m: Runner, v: Value): number[] => (m.items(v) as Value[] | undefined)?.map(byte) ?? Array.from(data(v));
const BLOCK = 32;
const limited = (list: number[]): number[] => (list.length > BLOCK ? raise(VALUE_ERROR, `Data length cannot exceed ${BLOCK} bytes`) : list);
/** Methods of both modules: `force` exists only in smbus2. */
const smbus = (two: boolean): Table => {
  const f = two ? ', force=None' : '';
  const word = ([a, b]: number[]) => a! | (b! << 8);
  return {
    'open(bus)': (m: Runner, self: Smbus, bus: Value) => self.open(m, bus),
    'close()': (_: Runner, self: Smbus) => void (self.port = undefined),
    [`write_quick(i2c_addr${f})`]: function* (m: Runner, self: Smbus, address: Value): Steps {
      yield* self.wires.send(m, int(address), []);
      return null;
    },
    *[`read_byte(i2c_addr${f})`](m: Runner, self: Smbus, address: Value): Steps {
      return (yield* self.wires.ask(m, int(address), 1))[0]!;
    },
    *[`write_byte(i2c_addr, value${f})`](m: Runner, self: Smbus, address: Value, v: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(v)]);
      return null;
    },
    *[`read_byte_data(i2c_addr, register${f})`](m: Runner, self: Smbus, address: Value, register: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(register)]);
      return (yield* self.wires.ask(m, int(address), 1))[0]!;
    },
    *[`write_byte_data(i2c_addr, register, value${f})`](m: Runner, self: Smbus, address: Value, register: Value, v: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(register), byte(v)]);
      return null;
    },
    // Words travel with the low byte first.
    *[`read_word_data(i2c_addr, register${f})`](m: Runner, self: Smbus, address: Value, register: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(register)]);
      return word(yield* self.wires.ask(m, int(address), 2));
    },
    *[`write_word_data(i2c_addr, register, value${f})`](m: Runner, self: Smbus, address: Value, register: Value, v: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(register), byte(v), byte(int(v) >> 8)]);
      return null;
    },
    *[`process_call(i2c_addr, register, value${f})`](m: Runner, self: Smbus, address: Value, register: Value, v: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(register), byte(v), byte(int(v) >> 8)]);
      return word(yield* self.wires.ask(m, int(address), 2));
    },
    // The first byte says how many follow.
    *[`read_block_data(i2c_addr, register${f})`](m: Runner, self: Smbus, address: Value, register: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(register)]);
      const [n, ...rest] = yield* self.wires.ask(m, int(address), BLOCK + 1);
      return rest.slice(0, Math.min(n!, BLOCK));
    },
    *[`write_block_data(i2c_addr, register, data${f})`](m: Runner, self: Smbus, address: Value, register: Value, v: Value): Steps {
      const list = limited(bytesOf(m, v));
      yield* self.wires.send(m, int(address), [byte(register), list.length, ...list]);
      return null;
    },
    *[`block_process_call(i2c_addr, register, data${f})`](m: Runner, self: Smbus, address: Value, register: Value, v: Value): Steps {
      const list = limited(bytesOf(m, v));
      yield* self.wires.send(m, int(address), [byte(register), list.length, ...list]);
      const [n, ...rest] = yield* self.wires.ask(m, int(address), BLOCK + 1);
      return rest.slice(0, Math.min(n!, BLOCK));
    },
    *[`read_i2c_block_data(i2c_addr, register, length${two ? '' : '=32'}${f})`](m: Runner, self: Smbus, address: Value, register: Value, length: Value): Steps {
      if (int(length) > BLOCK) hinted(VALUE_ERROR, `Bir okumada en çok ${BLOCK} bayt gelir. Daha fazlası için birkaç kez oku ya da i2c_rdwr kullan.`, `One reading gives ${BLOCK} bytes at most. Read several times, or use i2c_rdwr.`, `Desired block length over ${BLOCK} bytes`);
      yield* self.wires.send(m, int(address), [byte(register)]);
      return yield* self.wires.ask(m, int(address), int(length));
    },
    *[`write_i2c_block_data(i2c_addr, register, data${f})`](m: Runner, self: Smbus, address: Value, register: Value, v: Value): Steps {
      yield* self.wires.send(m, int(address), [byte(register), ...limited(bytesOf(m, v))]);
      return null;
    },
  };
};
computer('smbus', { SMBus: kind('SMBus(bus=-1)', (m: Runner, cls: Class, bus: Value) => {
  const s = new Smbus(cls, false);
  if (bus !== -1) s.open(m, bus);
  return s;
}, smbus(false)) });

/** A message for `i2c_rdwr`: bytes to send, or room for bytes to read. */
class Message extends Instance {
  readonly address: number;
  readonly reads: boolean;
  bytes: number[];
  constructor(cls: Class, address: number, reads: boolean, bytes: number[]) {
    super(cls);
    this.address = address;
    this.reads = reads;
    this.bytes = bytes;
  }
}
const MESSAGE: Class = kind('i2c_msg', undefined, {
  'static read(address, length)': (_: Runner, address: Value, length: Value) => new Message(MESSAGE, int(address), true, new Array<number>(int(length)).fill(0)),
  'static write(address, buf)': (m: Runner, address: Value, v: Value) => new Message(MESSAGE, int(address), false, typeof v === 'string' ? Array.from(v, (c) => c.charCodeAt(0) & 255) : bytesOf(m, v)),
  addr: field((_, self: Message) => self.address),
  flags: field((_, self: Message) => (self.reads ? 1 : 0)),
  len: field((_, self: Message) => self.bytes.length),
  buf: field((_, self: Message) => new Bytes(Uint8Array.from(self.bytes))),
  '__len__()': (_: Runner, self: Message) => self.bytes.length,
  '__iter__()': (_: Runner, self: Message) => self.bytes.slice(),
  '__bytes__()': (_: Runner, self: Message) => new Bytes(Uint8Array.from(self.bytes)),
  '__str__()': (_: Runner, self: Message) => new TextDecoder().decode(Uint8Array.from(self.bytes)).replaceAll('\uFFFD', ''),
  '__repr__()': (_: Runner, self: Message) => `i2c_msg(${self.address},${self.reads ? 1 : 0},${repr(new Bytes(Uint8Array.from(self.bytes)))})`,
});
computer('smbus2', {
  __version__: '0.5.0',
  i2c_msg: MESSAGE,
  SMBus: kind('SMBus(bus=None, force=False)', (m: Runner, cls: Class, bus: Value) => {
    const s = new Smbus(cls, true);
    if (bus !== null) s.open(m, bus);
    return s;
  }, {
    ...smbus(true),
    pec: field((_, self: Smbus) => self.pec, (m, self: Smbus, v) => void (self.pec = m.truth(v) ? 1 : 0)),
    'enable_pec(enable=True)': (m: Runner, self: Smbus, on: Value) => void (self.pec = m.truth(on) ? 1 : 0),
    '__enter__()': (_: Runner, self: Smbus) => self,
    '__exit__(*args)': (_: Runner, self: Smbus) => void (self.port = undefined),
    *'i2c_rdwr(*msgs)'(m: Runner, self: Smbus, messages: Value[]): Steps {
      for (const v of messages) {
        if (!(v instanceof Message)) return raise(TYPE_ERROR, `expected i2c_msg instance, got ${typeOf(v).name}`);
        if (v.reads) v.bytes = yield* self.wires.ask(m, v.address, v.bytes.length);
        else yield* self.wires.send(m, v.address, v.bytes);
      }
      return null;
    },
  }),
});

// ---- SPI

export interface SpiWay {
  hertz: number;
  mode: number;
  /** Pin that is low while the bytes go. Undefined: the program moves it itself. */
  select?: Line | undefined;
  /** The part is selected with 1. */
  high?: boolean;
}
/** 125 MHz: what the device tree of a Raspberry Pi allows for spidev, and what a program gets that says nothing. */
const SPI_TOP = 125e6;
/** Hardly any part follows a faster clock, and wires do not either. */
const SPI_USEFUL = 80e6;

/** The pins of SPI0 and SPI1. */
export class SpiPort {
  readonly n: number;
  readonly clock: Line;
  readonly out: Line;
  readonly in: Line;
  readonly selects: readonly Line[];
  constructor(m: Runner, n: number, [clock, out, back, ...selects]: readonly number[]) {
    this.n = n;
    this.clock = lineAt(m, clock!);
    this.out = lineAt(m, out!);
    this.in = lineAt(m, back!);
    this.selects = selects.map((s) => lineAt(m, s));
  }
  begin(m: Runner): void {
    this.clock.output(m, 0);
    this.out.output(m, 0);
    this.in.input(m, 'off');
    for (const l of [this.clock, this.out, this.in]) l.way = 'SPI';
  }
  /** Sends bytes and gives back what came in meanwhile. */
  swap(m: Runner, bytes: ArrayLike<number>, { hertz, mode, select, high }: SpiWay): number[] {
    m.took(200);
    if (hertz > SPI_USEFUL) {
      m.world.note('spi speed', `SPI ${Math.round(hertz / 1e6)} MHz ile çalışıyor. Bu, parçalar için çok hızlı, bu yüzden baytlar bozulur. Açtıktan sonra hızı yaz: spi.max_speed_hz = 1000000`, `SPI runs at ${Math.round(hertz / 1e6)} MHz. That is too fast for the parts, so the bytes get lost. Write the speed after opening it: spi.max_speed_hz = 1000000`);
      return Array.from(bytes, () => 0);
    }
    select?.set(m, high ? 1 : 0);
    const back = shift(core(m), { clock: this.clock.n, out: this.out.n, in: this.in.n, mode }, bytes, hertz);
    select?.set(m, high ? 0 : 1);
    return back;
  }
}
/** Clock, data out, data in and the pins that select: /boot/firmware/overlays/README. */
export const SPI_PINS: readonly (readonly number[])[] = [[11, 10, 9, 8, 7], [21, 20, 19, 18, 17, 16]];
export function spiPort(m: Runner, n: number): SpiPort {
  if (n === 1) m.world.note('spi1', "SPI1 gerçek bir Raspberry Pi'de kapalıdır. /boot/firmware/config.txt dosyasına dtoverlay=spi1-3cs satırını ekleyip yeniden başlatmak gerekir.", 'SPI1 is switched off on a real Raspberry Pi. Add the line dtoverlay=spi1-3cs to /boot/firmware/config.txt and restart it.');
  return m.keep(`spi ${n}`, () => {
    const port = new SpiPort(m, n, SPI_PINS[n]!);
    port.begin(m);
    return port;
  });
}

class SpiDev extends Instance {
  port: SpiPort | undefined;
  select: Line | undefined;
  hertz = SPI_TOP;
  mode = 0;
  high = false;
  alone = false;
  wires = false;
  open(m: Runner, bus: number, device: number): void {
    const path = `/dev/spidev${bus}.${device}`;
    if (!SPI_PINS[bus] || device < 0 || device > SPI_PINS[bus]!.length - 4) system(ENOENT, `${path} yok. SPI0'ın iki seçme pini vardır: open(0, 0) GPIO8 (CE0) pinini, open(0, 1) GPIO7 (CE1) pinini kullanır.`, `There is no ${path}. SPI0 has two pins for selecting: open(0, 0) uses GPIO8 (CE0), open(0, 1) uses GPIO7 (CE1).`);
    this.port = spiPort(m, bus);
    this.select = this.port.selects[device]!;
    this.select.output(m, 1);
    this.select.way = 'SPI';
  }
  go(m: Runner, bytes: number[], hertz: Value = 0): number[] {
    if (!this.port) return system(EBADF, 'SPI açık değil. Önce spi.open(0, 0) yaz.', 'SPI is not open. Write spi.open(0, 0) first.');
    return this.port.swap(m, bytes, { hertz: Math.min(SPI_TOP, int(hertz) || this.hertz), mode: this.mode, select: this.alone ? undefined : this.select, high: this.high });
  }
}
const CHUNK = 4096;
const spiBytes = (m: Runner, v: Value, most = CHUNK): number[] => {
  const items = m.items(v) as Value[] | undefined;
  const list = items ? items.map((x) => (typeof bare(x) === 'number' || typeof bare(x) === 'boolean' ? byte(x) : raise(TYPE_ERROR, 'Non-Int/Long value in arguments.'))) : v instanceof Object && 'data' in v ? Array.from(data(v)) : hinted(TYPE_ERROR, 'SPI sayılardan bir liste ister: xfer2([1, 128, 0])', 'SPI wants a list of numbers: xfer2([1, 128, 0])', 'expected a sequence');
  if (!list.length) raise(TYPE_ERROR, 'Empty argument list.');
  if (list.length > most) hinted(OVERFLOW_ERROR, `Bir seferde en çok ${CHUNK} bayt gider. Uzun listeler için writebytes2 ya da xfer3 kullan.`, `${CHUNK} bytes go at once at most. Use writebytes2 or xfer3 for long lists.`, `Argument list size exceeds ${CHUNK} bytes.`);
  return list;
};
const flag = (name: string, get: (s: SpiDev) => boolean, set: (s: SpiDev, v: boolean) => void) => field((_, s: SpiDev) => get(s), (_, s: SpiDev, v) => (typeof v === 'boolean' ? set(s, v) : raise(TYPE_ERROR, `The ${name} attribute must be boolean`)));
/** What the driver of a Raspberry Pi does not have. */
const never = (name: string, tr: string, en: string) => flag(name, () => false, (_, v) => void (v && system(EINVAL, tr, en)));
const whole = (v: Value, words: string): number => (typeof bare(v) === 'number' ? (bare(v) as number) : raise(TYPE_ERROR, words));
const xfer = (m: Runner, self: SpiDev, v: Value, hertz: Value): Value => {
  const back = self.go(m, spiBytes(m, v), hertz);
  return v instanceof Tuple ? new Tuple(back) : back;
};
computer('spidev', { __version__: '3.6', SpiDev: kind('SpiDev(bus=None, client=None)', (m: Runner, cls: Class, bus: Value, device: Value) => {
  const s = new SpiDev(cls);
  if (bus !== null) s.open(m, int(bus), int(device));
  return s;
}, {
  'open(bus, device)': (m: Runner, self: SpiDev, bus: Value, device: Value) => self.open(m, int(bus), int(device)),
  'open_path(path)': (m: Runner, self: SpiDev, path: Value) => {
    const [, bus, device] = /^\/dev\/spidev(\d+)\.(\d+)$/.exec(String(path)) ?? raise(OS_ERROR, ENOENT, strerror(ENOENT));
    self.open(m, Number(bus), Number(device));
  },
  'close()': (_: Runner, self: SpiDev) => void (self.port = undefined),
  'fileno()': (_: Runner, self: SpiDev) => (self.port ? 3 : -1),
  'readbytes(n)': (m: Runner, self: SpiDev, n: Value) => self.go(m, new Array<number>(Math.min(CHUNK, Math.max(1, int(n)))).fill(0)),
  'writebytes(values)': (m: Runner, self: SpiDev, v: Value) => void self.go(m, spiBytes(m, v)),
  'writebytes2(values)': (m: Runner, self: SpiDev, v: Value) => void self.go(m, spiBytes(m, v, Infinity)),
  'xfer(values, speed_hz=0, delay_usec=0, bits_per_word=0)': xfer,
  'xfer2(values, speed_hz=0, delay_usec=0, bits_per_word=0)': xfer,
  'xfer3(values, speed_hz=0, delay_usec=0, bits_per_word=0)': (m: Runner, self: SpiDev, v: Value, hertz: Value) => new Tuple(self.go(m, spiBytes(m, v, Infinity), hertz)),
  '__enter__()': (_: Runner, self: SpiDev) => self,
  '__exit__(*args)': (_: Runner, self: SpiDev) => void (self.port = undefined),
  max_speed_hz: field((_, s: SpiDev) => s.hertz, (_, s: SpiDev, v) => void (s.hertz = whole(v, 'The max_speed_hz attribute must be an integer'))),
  mode: field((_, s: SpiDev) => s.mode, (_, s: SpiDev, v) => {
    const n = whole(v, 'The mode attribute must be an integer');
    s.mode = n < 0 || n > 3 ? raise(TYPE_ERROR, 'The mode attribute must be an integerbetween 0 and 3.') : n;
  }),
  bits_per_word: field(() => 8, (_, _s, v) => {
    const n = whole(v, 'The bits_per_word attribute must be an integer');
    if (n < 8 || n > 32) raise(TYPE_ERROR, 'invalid bits_per_word (8 to 32)');
    if (n !== 8) system(EINVAL, "Raspberry Pi'nin SPI'ı yalnız 8 bitlik baytlar yollar. Daha uzun sayıları baytlara böl.", 'The SPI of a Raspberry Pi only sends bytes of 8 bits. Split longer numbers into bytes.');
  }),
  cshigh: flag('cshigh', (s) => s.high, (s, v) => void (s.high = v)),
  no_cs: flag('no_cs', (s) => s.alone, (s, v) => void (s.alone = v)),
  threewire: flag('3wire', (s) => s.wires, (s, v) => void (s.wires = v)),
  read0: flag('read0', () => false, () => undefined),
  lsbfirst: never('lsbfirst', "Raspberry Pi'nin SPI'ı hep en büyük bitten başlar. Baytların bitlerini programda ters çevir.", 'The SPI of a Raspberry Pi always starts with the highest bit. Turn the bits of each byte round in the program.'),
  loop: never('loop', "Raspberry Pi'nin SPI'ında bu deneme kipi yoktur. Denemek için MOSI ile MISO arasına bir kablo tak.", 'The SPI of a Raspberry Pi has no such test mode. Connect MOSI to MISO with a wire to try it.'),
}) });
