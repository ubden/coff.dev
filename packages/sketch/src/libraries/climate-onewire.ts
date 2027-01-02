import { listed, mode, takes } from '../core.ts';
import { dallas, Ds18b20 } from '../devices/climate-onewire.ts';
import { unheard } from '../devices/own.ts';
import { signature, type Functions, type Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { AVR, basicTypes } from '../types.ts';
import { toFahrenheit } from './climate-dht.ts';

/** Microseconds for one bit and for the long signal in front of every exchange. */
const BIT = 70;
const RESET = 960;

const crc16 = (bytes: readonly number[], begin: number): number =>
  bytes.reduce((sum, byte) => {
    let crc = sum ^ byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    return crc;
  }, begin);

interface Search {
  number: number[];
  /** The place at which the last search went to the 0 although there was a 1 as well. */
  fork: number;
  last: boolean;
  held: boolean;
}

/** A wire with thermometers that share one pin. */
export class OneWire {
  readonly pin: number;
  private readonly runs = new WeakMap<Machine, Search>();
  /** How the pin stands while the board sends nothing. */
  private readonly rest: 'in' | 'up';
  constructor(pin: number, rest: 'in' | 'up' = 'in') {
    [this.pin, this.rest] = [pin, rest];
  }

  private of(m: Machine): Search {
    let s = this.runs.get(m);
    if (!s) this.runs.set(m, (s = { number: new Array<number>(8).fill(0), fork: 0, last: false, held: true }));
    return s;
  }

  private sensors(m: Machine, pin = this.pin): Ds18b20[] {
    return m.world.bus.at(pin).flatMap((c) => (c.device instanceof Ds18b20 && c.device.data === c.pin ? [c.device] : []));
  }

  /** The signal that starts everything. 1 when at least one sensor answers. */
  reset(m: Machine): number {
    const { world } = m;
    const s = this.of(m);
    mode(m, this.pin, this.rest);
    // Sensors can only pull the wire down. Without a resistor to plus it never goes up.
    s.held = (world.volts(this.pin) ?? 0) > world.chip.volts * 0.6;
    const there = this.sensors(m);
    if (!s.held || !there.length) this.explain(m, s.held, there.length > 0);
    if (!s.held) {
      m.time += 250;
      return 0;
    }
    m.time += RESET;
    world.bus.slot?.(this.pin, there.length ? 'reset' : 'alone', RESET);
    for (const d of there) d.reset();
    return there.length ? 1 : 0;
  }

  private explain(m: Machine, held: boolean, there: boolean): void {
    const { chip, note } = { chip: m.world.chip, note: m.world.note.bind(m.world) };
    const name = chip.pins.get(this.pin)?.id ?? this.pin;
    if (there && !held) return note('onewire pull', 'DS18B20 cevap veremiyor: DQ ucu ile + arasında direnç yok. Araya 4,7 kΩ direnç tak.', 'The DS18B20 cannot answer: there is no resistor between DQ and plus. Put 4.7 kΩ there.');
    const own = unheard(m.world.bus.at(this.pin), 'OneWire');
    if (own) return note('onewire pin', own.tr, own.en);
    const other = [...chip.pins].find(([n]) => n !== this.pin && this.sensors(m, n).length);
    if (other) return note('onewire pin', `DS18B20 ${other[1].id} pinine bağlı, program ise ${name} pinini kullanıyor.`, `The DS18B20 is connected to pin ${other[1].id}, but the program uses pin ${name}.`);
    note('onewire pin', `${name} pininde cevap veren DS18B20 yok. DQ ucunu bu pine, VDD ucunu + hattına, GND ucunu GND pinine bağla. DQ ile + arasına 4,7 kΩ direnç tak.`, `No DS18B20 answers on pin ${name}. Connect DQ to this pin, VDD to plus and GND to GND. Put 4.7 kΩ between DQ and plus.`);
  }

  writeBit(m: Machine, bit: number, there = this.sensors(m)): void {
    for (const d of there) d.write(bit ? 1 : 0);
    m.time += BIT;
    m.world.bus.slot?.(this.pin, bit ? 'write 1' : 'write 0', BIT);
  }
  /** A 0 of anybody wins. */
  readBit(m: Machine, there = this.sensors(m)): number {
    m.time += BIT;
    const bit = there.reduce((all, d) => all & d.read(), this.of(m).held ? 1 : 0);
    m.world.bus.slot?.(this.pin, bit ? 'read 1' : 'read 0', BIT);
    return bit;
  }
  write(m: Machine, ...bytes: number[]): void {
    for (const byte of bytes) {
      const there = this.sensors(m);
      for (let i = 0; i < 8; i++) this.writeBit(m, (byte >> i) & 1, there);
    }
  }
  read(m: Machine, count = 1): number[] {
    return Array.from({ length: count }, () => {
      const there = this.sensors(m);
      return Array.from({ length: 8 }, (_, i) => this.readBit(m, there) << i).reduce((a, b) => a | b, 0);
    });
  }
  /** Whether the wire stood at plus at the last reset. */
  held = (m: Machine): boolean => this.of(m).held;
  /** Whether the last search found the last sensor. */
  last = (m: Machine): boolean => this.of(m).last;
  select = (m: Machine, number: readonly number[]): void => this.write(m, 0x55, ...number.slice(0, 8));
  skip = (m: Machine): void => this.write(m, 0xcc);

  restart(m: Machine, family?: number): void {
    // With a family the search begins at the first number that can belong to it.
    Object.assign(this.of(m), { number: [family ?? 0, 0, 0, 0, 0, 0, 0, 0], fork: family === undefined ? 0 : 64, last: false });
  }

  /** Looks for the next number on the wire. All sensors say each bit at the same time, so the way splits where they differ. */
  search(m: Machine, all = true): number[] | undefined {
    const s = this.of(m);
    if (s.last || !this.reset(m)) {
      this.restart(m);
      return undefined;
    }
    this.write(m, all ? 0xf0 : 0xec);
    const there = this.sensors(m);
    let zero = 0;
    for (let i = 1; i <= 64; i++) {
      const [bit, opposite] = [this.readBit(m, there), this.readBit(m, there)];
      // Nobody is left on the wire.
      if (bit && opposite) {
        this.restart(m);
        return undefined;
      }
      const [byte, mask] = [(i - 1) >> 3, 1 << ((i - 1) & 7)];
      let way = bit;
      if (bit === opposite) {
        way = i < s.fork ? (s.number[byte]! & mask ? 1 : 0) : i === s.fork ? 1 : 0;
        if (!way) zero = i;
      }
      if (way) s.number[byte]! |= mask;
      else s.number[byte]! &= ~mask;
      this.writeBit(m, way, there);
    }
    s.fork = zero;
    s.last = !zero;
    return [...s.number];
  }
}

const give = (to: Ref, bytes: readonly number[] | undefined): number => {
  bytes?.forEach((b, i) => (to.at[to.i + i] = b));
  return Number(!!bytes);
};

/** `OneWire::crc8(…)` belongs to no object. Such names only work once `signature` can read them. */
const reads = (() => {
  try {
    return signature('int A::b()', () => 0, basicTypes(AVR)).name === 'A::b';
  } catch {
    return false;
  }
})();
const ownedBy = (cls: string, list: Functions): Functions => (reads ? Object.fromEntries(Object.entries(list).map(([text, f]) => [text.replace(/^(\S+) /, `$1 ${cls}::`), f])) : {});
/** The same functions with an object in front, which they do not need. */
const onObject = (list: Functions): Functions => Object.fromEntries(Object.entries(list).map(([text, f]) => [text, (m: Machine, _self: unknown, ...rest: never[]) => (f as (m: Machine, ...rest: never[]) => unknown)(m, ...rest)]));

const sums: Functions = {
  'uint8_t crc8(const uint8_t* bytes, uint8_t count)': (m: Machine, r: Ref, n: number) => (takes(m, n * 8), dallas(listed(r, n))),
  'uint16_t crc16(const uint8_t* bytes, uint16_t count, uint16_t begin = 0)': (m: Machine, r: Ref, n: number, begin: number) => (takes(m, n * 8), crc16(listed(r, n), begin)),
};

export const ONE_WIRE: Library = {
  classes: {
    OneWire: {
      make: { '(uint8_t pin)': (_m: Machine, pin: number) => new OneWire(pin) },
      methods: {
        'void begin(uint8_t pin)': () => 0,
        'uint8_t reset()': (m: Machine, w: OneWire) => w.reset(m),
        'void select(const uint8_t* number)': (m: Machine, w: OneWire, r: Ref) => w.select(m, listed(r, 8)),
        'void skip()': (m: Machine, w: OneWire) => w.skip(m),
        'void write(uint8_t value, uint8_t power = 0)': (m: Machine, w: OneWire, v: number) => w.write(m, v),
        'void write_bytes(const uint8_t* values, uint16_t count, bool power = false)': (m: Machine, w: OneWire, r: Ref, n: number) => w.write(m, ...listed(r, n)),
        'uint8_t read()': (m: Machine, w: OneWire) => w.read(m)[0]!,
        'void read_bytes(uint8_t* to, uint16_t count)': (m: Machine, w: OneWire, r: Ref, n: number) => void give(r, w.read(m, n)),
        'void write_bit(uint8_t bit)': (m: Machine, w: OneWire, bit: number) => w.writeBit(m, bit & 1),
        'uint8_t read_bit()': (m: Machine, w: OneWire) => w.readBit(m),
        'void depower()': () => 0,
        'void reset_search()': (m: Machine, w: OneWire) => w.restart(m),
        'void target_search(uint8_t family)': (m: Machine, w: OneWire, family: number) => w.restart(m, family),
        'bool search(uint8_t* to, bool all = true)': (m: Machine, w: OneWire, to: Ref, all: number) => give(to, w.search(m, !!all)),
        ...onObject(sums),
      },
    },
  },
  functions: ownedBy('OneWire', sums),
};

/** The value for a sensor that does not answer: -127 degrees. */
const GONE = -7040;
/** Milliseconds for one measurement with 9, 10, 11 and 12 bits, rounded up. */
const WAITS = [94, 188, 375, 750];
const bitsWait = (bits: number): number => WAITS[bits - 9] ?? 750;

const inC = (raw: number): number => (raw <= GONE ? -127 : raw / 128);
const inFahrenheit = (raw: number): number => Math.fround(raw <= GONE ? -196.6 : toFahrenheit(raw / 128));

interface Dallas {
  begun: boolean;
  count: number;
  ours: number;
  bits: number;
  waits: boolean;
  checks: boolean;
  saves: boolean;
}

/** All thermometers on one wire. */
class Thermometers {
  private wire: OneWire | undefined;
  private readonly runs = new WeakMap<Machine, Dallas>();
  constructor(wire?: OneWire) {
    this.wire = wire;
  }
  use = (wire: OneWire): void => void (this.wire = wire);

  of(m: Machine): Dallas {
    let s = this.runs.get(m);
    if (!s) this.runs.set(m, (s = { begun: false, count: 0, ours: 0, bits: 9, waits: true, checks: true, saves: true }));
    return s;
  }
  private get on(): OneWire {
    return (this.wire ??= new OneWire(-1));
  }

  begin(m: Machine): void {
    const s = this.of(m);
    const w = this.on;
    Object.assign(s, { begun: true, count: 0, ours: 0 });
    w.restart(m);
    for (let n = w.search(m); n; n = w.search(m)) {
      if (!valid(n)) continue;
      s.count++;
      if (n[0] !== 0x28) continue;
      s.ours++;
      s.bits = Math.max(s.bits, this.bits(m, n));
    }
  }

  find(m: Machine, index: number): number[] | undefined {
    const w = this.on;
    w.restart(m);
    for (let i = 0; ; i++) {
      const n = w.search(m);
      if (!n) return undefined;
      if (i === index) return valid(n) ? n : undefined;
    }
  }

  /** The nine bytes in a sensor. Undefined when it is not there. */
  pad(m: Machine, number: readonly number[]): number[] | undefined {
    const w = this.on;
    if (!w.reset(m)) return undefined;
    w.select(m, number);
    w.write(m, 0xbe);
    const all = w.read(m, 9);
    w.reset(m);
    return all.some((b) => b) && dallas(all.slice(0, 8)) === all[8] ? all : undefined;
  }
  store(m: Machine, number: readonly number[], pad: readonly number[]): void {
    const w = this.on;
    w.reset(m);
    w.select(m, number);
    w.write(m, 0x4e, pad[2]!, pad[3]!, pad[4]!);
    w.reset(m);
    if (this.of(m).saves) this.save(m, number);
  }
  save(m: Machine, number?: readonly number[]): number {
    const w = this.on;
    if (!w.reset(m)) return 0;
    if (number) w.select(m, number);
    else w.skip(m);
    w.write(m, 0x48);
    m.time += 20_000;
    return w.reset(m);
  }

  bits = (m: Machine, number: readonly number[]): number => {
    const pad = this.pad(m, number);
    return pad ? 9 + ((pad[4]! >> 5) & 3) : 0;
  };
  setBits(m: Machine, number: readonly number[], bits: number): number {
    const pad = this.pad(m, number);
    if (!pad) return 0;
    const how = ((bits - 9) << 5) | 0x1f;
    if (pad[4] !== how) this.store(m, number, [...pad.slice(0, 4), how]);
    return 1;
  }

  /** Starts a measurement in one sensor or in all of them, and waits for its end if the program wants that. */
  ask(m: Machine, number?: readonly number[]): number {
    const w = this.on;
    const s = this.of(m);
    const bits = number ? this.bits(m, number) : s.bits;
    if (!bits) return 0;
    const heard = w.reset(m);
    if (number) w.select(m, number);
    else w.skip(m);
    w.write(m, 0x44);
    if (!s.waits) return heard;
    if (s.checks) m.wait = { until: m.time + 750_000, each: 1000, test: () => (w.readBit(m) ? heard : undefined), late: heard };
    else m.wait = { until: m.time + bitsWait(bits) * 1000, late: heard };
    return 0;
  }
  done = (m: Machine): number => this.on.readBit(m);

  /** 128 steps for a degree. */
  raw(m: Machine, number: readonly number[] | undefined): number {
    const pad = number && this.pad(m, number);
    takes(m, 20);
    return pad ? (((pad[1]! << 8) | pad[0]!) << 16 >> 16) * 8 : GONE;
  }
  alarm(m: Machine, number: readonly number[], at: 2 | 3, value?: number): number {
    const pad = this.pad(m, number);
    if (!pad) return -127;
    if (value === undefined) return (pad[at]! << 24) >> 24;
    pad[at] = Math.max(-55, Math.min(125, value)) & 255;
    this.store(m, number, pad);
    return 0;
  }
  rings(m: Machine, number: readonly number[]): number {
    const raw = this.raw(m, number);
    const whole = Math.floor(raw / 128);
    return Number(raw !== GONE && (whole >= this.alarm(m, number, 2) || whole <= this.alarm(m, number, 3)));
  }

  count(m: Machine, which: 'count' | 'ours'): number {
    const s = this.of(m);
    if (!s.begun) m.world.note('dallas begin', 'Sensörler sayılmadı, çünkü setup içinde sensors.begin(); yok.', 'The sensors were not counted because sensors.begin(); is missing in setup.');
    return s[which];
  }
}

const valid = (n: readonly number[]): boolean => dallas(n.slice(0, 7)) === n[7];
const at = (r: Ref) => listed(r, 8);

const turns: Functions = {
  'float toFahrenheit(float celsius)': (_m: Machine, v: number) => Math.fround(toFahrenheit(v)),
  'float toCelsius(float fahrenheit)': (_m: Machine, v: number) => Math.fround((v - 32) / 1.8),
  'float rawToCelsius(int32_t raw)': (_m: Machine, raw: number) => inC(raw),
  'float rawToFahrenheit(int32_t raw)': (_m: Machine, raw: number) => inFahrenheit(raw),
};

export const DALLAS: Library = {
  code: 'typedef uint8_t DeviceAddress[8];',
  classes: {
    DallasTemperature: {
      make: { '()': () => new Thermometers(), '(OneWire wire)': (_m: Machine, w: OneWire) => new Thermometers(w) },
      methods: {
        'void setOneWire(OneWire wire)': (_m: Machine, t: Thermometers, w: OneWire) => t.use(w),
        'void begin()': (m: Machine, t: Thermometers) => t.begin(m),
        'uint8_t getDeviceCount()': (m: Machine, t: Thermometers) => t.count(m, 'count'),
        'uint8_t getDS18Count()': (m: Machine, t: Thermometers) => t.count(m, 'ours'),
        'bool validAddress(const uint8_t* address)': (_m: Machine, _t: Thermometers, r: Ref) => Number(valid(at(r))),
        'bool validFamily(const uint8_t* address)': (_m: Machine, _t: Thermometers, r: Ref) => Number([0x10, 0x22, 0x28, 0x3b, 0x42].includes(at(r)[0]!)),
        'bool getAddress(uint8_t* to, uint8_t index)': (m: Machine, t: Thermometers, to: Ref, i: number) => give(to, t.find(m, i)),
        'bool isConnected(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => Number(!!t.pad(m, at(r))),
        'bool isConnected(const uint8_t* address, uint8_t* scratchPad)': (m: Machine, t: Thermometers, r: Ref, to: Ref) => give(to, t.pad(m, at(r))),
        'bool readScratchPad(const uint8_t* address, uint8_t* scratchPad)': (m: Machine, t: Thermometers, r: Ref, to: Ref) => give(to, t.pad(m, at(r))),
        'bool readPowerSupply(const uint8_t* address)': () => 0,
        'bool isParasitePowerMode()': () => 0,
        'uint8_t getResolution()': (m: Machine, t: Thermometers) => t.of(m).bits,
        'uint8_t getResolution(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => t.bits(m, at(r)),
        'void setResolution(uint8_t bits)': (m: Machine, t: Thermometers, bits: number) => {
          const s = t.of(m);
          s.bits = Math.max(9, Math.min(12, bits));
          for (let i = 0; i < s.count; i++) {
            const n = t.find(m, i);
            if (n) t.setBits(m, n, s.bits);
          }
        },
        'bool setResolution(const uint8_t* address, uint8_t bits, bool only = false)': (m: Machine, t: Thermometers, r: Ref, bits: number) => {
          const fits = Math.max(9, Math.min(12, bits));
          t.of(m).bits = Math.max(t.of(m).bits, fits);
          return t.setBits(m, at(r), fits);
        },
        'void setWaitForConversion(bool on)': (m: Machine, t: Thermometers, on: number) => void (t.of(m).waits = !!on),
        'bool getWaitForConversion()': (m: Machine, t: Thermometers) => Number(t.of(m).waits),
        'void setCheckForConversion(bool on)': (m: Machine, t: Thermometers, on: number) => void (t.of(m).checks = !!on),
        'bool getCheckForConversion()': (m: Machine, t: Thermometers) => Number(t.of(m).checks),
        'void setAutoSaveScratchPad(bool on)': (m: Machine, t: Thermometers, on: number) => void (t.of(m).saves = !!on),
        'bool saveScratchPad(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => t.save(m, at(r)),
        'bool requestTemperatures()': (m: Machine, t: Thermometers) => t.ask(m),
        'bool requestTemperaturesByAddress(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => t.ask(m, at(r)),
        'bool requestTemperaturesByIndex(uint8_t index)': (m: Machine, t: Thermometers, i: number) => {
          const n = t.find(m, i);
          return n ? t.ask(m, n) : 0;
        },
        'bool isConversionComplete()': (m: Machine, t: Thermometers) => t.done(m),
        'uint16_t millisToWaitForConversion()': (m: Machine, t: Thermometers) => bitsWait(t.of(m).bits),
        'uint16_t millisToWaitForConversion(uint8_t bits)': (_m: Machine, _t: Thermometers, bits: number) => bitsWait(bits),
        'int32_t getTemp(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => t.raw(m, at(r)),
        'float getTempC(const uint8_t* address, uint8_t retries = 0)': (m: Machine, t: Thermometers, r: Ref) => inC(t.raw(m, at(r))),
        'float getTempF(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => inFahrenheit(t.raw(m, at(r))),
        'float getTempCByIndex(uint8_t index)': (m: Machine, t: Thermometers, i: number) => inC(t.raw(m, t.find(m, i))),
        'float getTempFByIndex(uint8_t index)': (m: Machine, t: Thermometers, i: number) => inFahrenheit(t.raw(m, t.find(m, i))),
        'void setHighAlarmTemp(const uint8_t* address, int8_t celsius)': (m: Machine, t: Thermometers, r: Ref, v: number) => void t.alarm(m, at(r), 2, v),
        'void setLowAlarmTemp(const uint8_t* address, int8_t celsius)': (m: Machine, t: Thermometers, r: Ref, v: number) => void t.alarm(m, at(r), 3, v),
        'int8_t getHighAlarmTemp(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => t.alarm(m, at(r), 2),
        'int8_t getLowAlarmTemp(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => t.alarm(m, at(r), 3),
        'bool hasAlarm(const uint8_t* address)': (m: Machine, t: Thermometers, r: Ref) => t.rings(m, at(r)),
        ...onObject(turns),
      },
    },
  },
  functions: ownedBy('DallasTemperature', turns),
  constants: { DEVICE_DISCONNECTED_C: -127, DEVICE_DISCONNECTED_F: ['float', Math.fround(-196.6)], DEVICE_DISCONNECTED_RAW: GONE, DS18B20MODEL: 0x28, DS18S20MODEL: 0x10, DS1822MODEL: 0x22, DS1825MODEL: 0x3b, DS28EA00MODEL: 0x42 },
  needs: ['OneWire.h'],
};
