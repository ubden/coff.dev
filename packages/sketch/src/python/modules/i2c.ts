import { titleOf, type Text } from '@coff/catalog';
import { mode } from '../../core.ts';
import { pinWith, type Contact, type Device } from '../../devices/device.ts';
import { without } from '../../devices/own.ts';
import { addressOf } from '../../wiring.ts';
import { int, kind, room, data, type Table } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, hinted, Instance, raise, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { choices, CLOCK, core, each, either, fail, familyOf, given, nameOf } from './board.ts';
import { pinOf, type Pin } from './pins.ts';

/** machine.I2C and machine.SoftI2C. */
export class I2c extends Instance {
  /** Number of the bus on the chip. -1: the program moves the pins itself. */
  id: number;
  scl: Pin;
  sda: Pin;
  hertz: number;
  timeout: number;
  /** Addresses that it has already looked at for `twins`. */
  private known = new Set<number>();
  constructor(cls: Class, id: number, scl: Pin, sda: Pin, hertz: number, timeout: number) {
    super(cls);
    this.id = id;
    this.scl = scl;
    this.sda = sda;
    this.hertz = hertz;
    this.timeout = timeout;
  }

  begin(m: Runner): void {
    for (const p of [this.scl, this.sda]) {
      p.lend('I2C');
      // Both wires rest at 1. Most boards of parts have resistors for that, and the chip helps with weak ones.
      mode(core(m), p.n, 'up');
    }
  }
  private takes(m: Runner, bytes: number): void {
    m.took(20);
    m.time += ((bytes * 9 + 2) * 1e6) / this.hertz + (m.world.bus.held ?? 0);
  }
  /** Another board may hold the clock line because its program is busy. The bus waits for it, but not longer than `timeout`. */
  private *late(m: Runner): Steps<number[] | undefined> {
    const { bus } = m.world;
    if (!bus.late) return undefined;
    let back: number[] | undefined;
    yield* wait(m.time - (bus.held ?? 0) + this.timeout, () => ((back = bus.late?.()) ? true : undefined), 100);
    if (back) return back;
    bus.late = undefined;
    m.world.note(`i2c late ${this.id}`, `Karşı kart saat hattını (SCL) ${this.timeout / 1000} ms tuttu ve cevap vermedi, bu yüzden I2C vazgeçti. Karşı kartın programı hemen cevap vermeli.`, `The other board held the clock line (SCL) for ${this.timeout / 1000} ms and did not answer, so I2C gave up. The program of the other board has to answer at once.`);
    return fail(m, 'ETIMEDOUT');
  }
  private missing(m: Runner): never {
    return fail(m, this.id >= 0 && familyOf(m) === 'rp2040' ? 'EIO' : 'ENODEV');
  }

  /** Two parts with one address answer at the same time, and the bytes of both get mixed up. */
  private twins(m: Runner, address: number): void {
    if (this.known.has(address)) return;
    this.known.add(address);
    const same = m.world.bus.at(this.sda.n).filter((c) => c.device.site.item.i2c && pinWith(c.device.site.item, 'I2C SDA')?.id === c.pin && addressOf(c.device) === address);
    if (same.length < 2) return;
    const [a, b] = same.map((c) => titleOf(c.device.site.item)) as [Text, Text];
    const at = `0x${address.toString(16)}`;
    m.world.note(`i2c twins ${address}`, `İki parçanın adresi de ${at}: ${a.tr} ve ${b.tr}. İkisi aynı anda cevap verir ve gelen sayılar karışır. Birinin adresini değiştir ya da onu başka iki pine tak ve o pinler için ikinci bir I2C aç.`, `Two parts have the address ${at}: ${a.en} and ${b.en}. Both answer at the same time, and the numbers get mixed up. Change the address of one, or connect it to two other pins and open a second I2C for them.`);
  }

  /** Sends bytes to an address and gives how many of them arrived. */
  send(m: Runner, address: number, bytes: ArrayLike<number>): number {
    const list = Array.from(bytes);
    const answer = m.world.bus.send(this.sda.n, this.scl.n, address, list, this.hertz);
    this.takes(m, answer === 2 ? 1 : list.length + 1);
    if (!answer) this.twins(m, address);
    if (answer) this.missing(m);
    return list.length;
  }
  ask(m: Runner, address: number, count: number): number[] {
    const back = m.world.bus.ask(this.sda.n, this.scl.n, address, count, this.hertz);
    this.takes(m, back || m.world.bus.late ? count + 1 : 1);
    if (back) this.twins(m, address);
    // Who can wait sees that the answer still comes.
    return back ?? (m.world.bus.late ? [] : this.missing(m));
  }
  /** The same for lines of the program, which can wait for a board that is busy. */
  *put(m: Runner, address: number, bytes: ArrayLike<number>): Steps<number> {
    const count = this.send(m, address, bytes);
    const late = yield* this.late(m);
    return late?.[0] ? this.missing(m) : count;
  }
  *get(m: Runner, address: number, count: number): Steps<number[]> {
    const back = this.ask(m, address, count);
    return (yield* this.late(m)) ?? back;
  }
  *register(m: Runner, address: number, register: number, count: number, bits: number): Steps<number[]> {
    yield* this.put(m, address, this.place(register, bits));
    m.world.bus.stays?.();
    return yield* this.get(m, address, count);
  }
  /** Reads registers: first the number of the register, then the bytes. */
  from(m: Runner, address: number, register: number, count: number, bits = 8): number[] {
    this.send(m, address, this.place(register, bits));
    m.world.bus.stays?.();
    return this.ask(m, address, count);
  }
  into(m: Runner, address: number, register: number, bytes: ArrayLike<number>, bits = 8): void {
    this.send(m, address, [...this.place(register, bits), ...Array.from(bytes)]);
  }
  place(register: number, bits: number): number[] {
    if (bits % 8 || bits < 8 || bits > 32) raise(VALUE_ERROR, 'invalid addrsize');
    return Array.from({ length: bits / 8 }, (_, i) => Math.floor(register / 2 ** (bits - 8 * (i + 1))) & 255);
  }

  scan(m: Runner): number[] {
    const found: number[] = [];
    for (let a = 0x08; a < 0x78; a++) {
      if (m.world.bus.send(this.sda.n, this.scl.n, a, [], this.hertz) === 0) found.push(a);
      this.takes(m, 1);
    }
    if (!found.length) this.nobody(m);
    return found;
  }
  /** `scan()` gives an empty list without a word. Says what is wrong. */
  private nobody(m: Runner): void {
    const { bus } = m.world;
    const [sda, scl] = [nameOf(m, this.sda.n), nameOf(m, this.scl.n)];
    const say = (tr: string, en: string) => m.world.note('i2c scan', `scan() hiçbir parça bulamadı. ${tr}`, `scan() found no part. ${en}`);
    const has = (list: readonly Contact[], what: string) => list.filter((c) => c.device.site.item.i2c && pinWith(c.device.site.item, what)?.id === c.pin).map((c) => c.device);
    const both = (a: Device[], b: Device[]) => a.some((d) => b.includes(d));
    if (both(has(bus.at(this.sda.n), 'I2C SCL'), has(bus.at(this.scl.n), 'I2C SDA'))) return say('SDA ve SCL kablolarının yerini değiştir.', 'Swap the wires of SDA and SCL.');
    const loose = [this.sda, this.scl].filter((p) => !bus.wired(p.n)).map((p) => nameOf(m, p.n));
    if (loose.length) return say(`${loose.join(' ve ')} pinine bağlı bir şey yok. Program SDA için ${sda}, SCL için ${scl} kullanıyor.`, `Nothing is connected to ${loose.join(' and ')}. The program uses ${sda} for SDA and ${scl} for SCL.`);
    const own = without(bus.at(this.sda.n), bus.at(this.scl.n));
    if (own) return say(own.tr, own.en);
    say(`Parçanın SDA ucu ${sda}, SCL ucu ${scl} pinine bağlı olmalı, + ve GND kabloları da takılı olmalı.`, `SDA of the part belongs to ${sda} and SCL to ${scl}, and it needs its wires to plus and GND.`);
  }

  show(m: Runner): string {
    if (this.id < 0) return `SoftI2C(scl=${this.scl.n}, sda=${this.sda.n}, freq=${Math.floor(500_000 / Math.max(1, Math.floor(500_000 / this.hertz)))})`;
    if (familyOf(m) === 'rp2040') return `I2C(${this.id}, freq=${this.hertz}, scl=${this.scl.n}, sda=${this.sda.n}, timeout=${this.timeout})`;
    return `I2C(${this.id}, scl=${this.scl.n}, sda=${this.sda.n}, freq=${this.hertz})`;
  }
}

// ---- which pins may be used

/** On the Pico every second pin can be SDA and the one behind it SCL. The next two belong to the other bus. */
const isScl = (n: number) => n % 2 === 1;
const busOf = (n: number) => (n >> 1) & 1;

export function check(m: Runner, id: number, pin: Pin, scl: boolean): void {
  const { n } = pin;
  if (!pin.outside && isScl(n) === scl && busOf(n) === id) return;
  const role = scl ? 'SCL' : 'SDA';
  const name = nameOf(m, n);
  const can = choices(m).filter((k) => isScl(k) === scl && busOf(k) === id).map((k) => nameOf(m, k));
  const words = `bad ${role} pin`;
  if (!pin.outside && isScl(n) === scl)
    hinted(VALUE_ERROR, `${name} I2C(${id}) için değil, I2C(${1 - id}) için ${role} olabilir. Satırı I2C(${1 - id}, ...) diye yaz ya da şu pinlerden birini seç: ${either(can, 'ya da')}.`, `${name} can be ${role} of I2C(${1 - id}), but not of I2C(${id}). Write I2C(${1 - id}, ...), or choose ${either(can, 'or')}.`, words);
  hinted(VALUE_ERROR, `${name} ${role} olamaz, yalnız ${scl ? 'SDA' : 'SCL'} olabilir: sda ve scl yer değiştirmiş olabilir. I2C(${id}) için ${role} şunlar olabilir: ${either(can, 'ya da')}.`, `${name} cannot be ${role}, only ${scl ? 'SDA' : 'SCL'}: sda and scl may have changed places. ${role} of I2C(${id}) can be ${either(can, 'or')}.`, words);
}

const NO_BUS = (n: number, ids: string) => [`Bu çipte I2C(${n}) yok, yalnız ${ids} var.`, `This chip has no I2C(${n}), only ${ids}.`] as const;

/** The pins of a bus when the program names none. */
export const usual = (m: Runner, id: number): readonly [scl: number, sda: number] => {
  if (familyOf(m) === 'rp2040') return id ? [7, 6] : [5, 4];
  return m.world.chip.model === 'esp32' ? (id ? [25, 26] : [18, 19]) : [9, 8];
};
const buses = (m: Runner): number => (/c3|c6/.test(m.world.chip.model) ? 1 : 2);

function hard(m: Runner, cls: Class, number: Value, scl: Value, sda: Value, freq: Value, timeout: Value): I2c {
  const id = int(number);
  const pico = familyOf(m) === 'rp2040';
  const count = pico ? 2 : buses(m);
  if (id < 0 || id >= count) hinted(VALUE_ERROR, ...NO_BUS(id, count === 1 ? 'I2C(0)' : 'I2C(0), I2C(1)'), `I2C(${id}) doesn't exist`);
  const own = m.keep(`i2c ${id}`, () => ({ pins: usual(m, id) }));
  const [c, d] = [given(scl) ? pinOf(m, scl) : pinOf(m, own.pins[0]), given(sda) ? pinOf(m, sda) : pinOf(m, own.pins[1])];
  if (pico) {
    check(m, id, c, true);
    check(m, id, d, false);
  }
  own.pins = [c.n, d.n];
  const hertz = int(freq);
  if (hertz <= 0) raise(VALUE_ERROR, 'invalid freq');
  const real = pico ? Math.floor(CLOCK(m) / Math.floor((CLOCK(m) + hertz / 2) / hertz)) : hertz;
  const i2c = new I2c(cls, id, c, d, Math.min(real, 1e6), int(timeout));
  i2c.begin(m);
  return i2c;
}

function soft(m: Runner, cls: Class, scl: Value, sda: Value, freq: Value, timeout: Value): I2c {
  if (!given(scl) || !given(sda)) hinted(VALUE_ERROR, 'SoftI2C için iki pin de yazılmalı: SoftI2C(scl=Pin(5), sda=Pin(4))', 'SoftI2C needs both pins: SoftI2C(scl=Pin(5), sda=Pin(4))', 'must specify scl/sda');
  const i2c = new I2c(cls, -1, pinOf(m, scl), pinOf(m, sda), Math.min(500_000, Math.max(1, int(freq))), int(timeout));
  i2c.begin(m);
  return i2c;
}

const bytes = (list: readonly number[]) => new Bytes(Uint8Array.from(list));
const methods: Table = {
  'scan()': (m: Runner, self: I2c) => self.scan(m),
  *'readfrom(addr, nbytes, stop=True, /)'(m: Runner, self: I2c, a: Value, n: Value): Steps {
    return bytes(yield* self.get(m, int(a), int(n)));
  },
  *'readfrom_into(addr, buf, stop=True, /)'(m: Runner, self: I2c, a: Value, buf: Value): Steps {
    const to = room(buf);
    to.set(yield* self.get(m, int(a), to.length));
    return null;
  },
  *'writeto(addr, buf, stop=True, /)'(m: Runner, self: I2c, a: Value, buf: Value): Steps {
    return yield* self.put(m, int(a), data(buf));
  },
  *'writevto(addr, vector, stop=True, /)'(m: Runner, self: I2c, a: Value, v: Value): Steps {
    return yield* self.put(m, int(a), (m.items(v) ?? raise(TYPE_ERROR, 'object is not a tuple or list')).flatMap((b) => [...data(b)]));
  },
  *'readfrom_mem(addr, memaddr, nbytes, *, addrsize=8)'(m: Runner, self: I2c, a: Value, r: Value, n: Value, bits: Value): Steps {
    return bytes(yield* self.register(m, int(a), int(r), int(n), int(bits)));
  },
  *'readfrom_mem_into(addr, memaddr, buf, *, addrsize=8)'(m: Runner, self: I2c, a: Value, r: Value, buf: Value, bits: Value): Steps {
    const to = room(buf);
    to.set(yield* self.register(m, int(a), int(r), to.length, int(bits)));
    return null;
  },
  *'writeto_mem(addr, memaddr, buf, *, addrsize=8)'(m: Runner, self: I2c, a: Value, r: Value, buf: Value, bits: Value): Steps {
    yield* self.put(m, int(a), [...self.place(int(r), int(bits)), ...data(buf)]);
    return null;
  },
  '__str__()': (m: Runner, self: I2c) => self.show(m),
  '__repr__()': (m: Runner, self: I2c) => self.show(m),
};

/** Moves the bus to other pins, or changes its speed. */
const again = (m: Runner, self: I2c, scl: Value, sda: Value, freq: Value) => {
  if (given(scl)) self.scl = pinOf(m, scl);
  if (given(sda)) self.sda = pinOf(m, sda);
  self.hertz = int(freq);
  self.begin(m);
};

const SOFT = kind('SoftI2C(scl, sda, *, freq=400000, timeout=50000)', soft, { ...methods, 'init(scl=None, sda=None, *, freq=400000)': again });

/** The old way to ask for it. The board still takes it, with this line. */
function legacy(m: Runner, scl: Value, sda: Value, freq: Value, timeout: Value): I2c {
  m.print('Warning: I2C(-1, ...) is deprecated, use SoftI2C(...) instead\n');
  return soft(m, SOFT, scl, sda, freq, timeout);
}
const HARD = each((family) =>
  family === 'rp2040'
    ? kind('I2C(id=0, freq=400000, *, scl=None, sda=None, timeout=50000)', (m: Runner, cls: Class, id: Value, freq: Value, scl: Value, sda: Value, timeout: Value) => hard(m, cls, id, scl, sda, freq, timeout), methods)
    : kind('I2C(id=-1, *, scl=None, sda=None, freq=400000, timeout=50000)', (m: Runner, cls: Class, id: Value, scl: Value, sda: Value, freq: Value, timeout: Value) => (int(id) === -1 ? legacy(m, scl, sda, freq, timeout) : hard(m, cls, id, scl, sda, freq, timeout)), methods),
);
export const softI2cClass = SOFT;
export const i2cClass = (m: Runner | undefined): Class => (m && familyOf(m) === 'esp8266' ? SOFT : HARD[m ? familyOf(m) : 'rp2040']);

/** The bus that a program hands to a driver. */
export function i2cOf(v: Value, example: string): I2c {
  const o = bare(v);
  if (o instanceof I2c) return o;
  return hinted(TYPE_ERROR, `Burada bir I2C nesnesi gerekiyor. Örnek: ${example}`, `An I2C object is needed here. Example: ${example}`, 'I2C object expected');
}
