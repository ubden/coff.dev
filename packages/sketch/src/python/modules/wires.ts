import { dallas } from '../../devices/climate-onewire.ts';
import { Dht } from '../../devices/climate-dht.ts';
import { unheard } from '../../devices/own.ts';
import { OneWire } from '../../libraries/climate-onewire.ts';
import { data, field, int, kind, register, room, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, EXCEPTION, Instance, raise, TYPE_ERROR, type Value } from '../value.ts';
import { core, failed, nameOf } from './board.ts';
import { type Pin, pinObject, pinOf } from './pins.ts';

/** Sensors on one wire: onewire, ds18x20 and dht. */

const ONE_WIRE_ERROR = new Class('OneWireError', [EXCEPTION]);

class Wire extends Instance {
  readonly pin: Pin;
  /** The Arduino side has the same wire: its timing, its search and its notes. */
  readonly wire: OneWire;
  constructor(cls: Class, pin: Pin) {
    super(cls);
    this.pin = pin;
    this.wire = new OneWire(pin.n);
  }
  /** Lets go of the wire, as an open drain does between two signals. */
  begin(m: Runner): void {
    Object.assign(this.pin, { way: 'OPEN_DRAIN', alt: '', up: true, down: false, out: 1 });
    this.pin.show(m);
  }
  reset(m: Runner, required = false): boolean {
    const there = this.wire.reset(core(m)) === 1;
    this.begin(m);
    if (required && !there) raise(ONE_WIRE_ERROR);
    return there;
  }
  scan(m: Runner): number[][] {
    const c = core(m);
    this.wire.restart(c);
    const all: number[][] = [];
    for (let id = this.wire.search(c); id; id = this.wire.search(c)) all.push(id);
    this.begin(m);
    return all;
  }
}
const loose = (bytes: ArrayLike<number>): Bytes => new Bytes(Uint8Array.from(bytes), false);

const ONE_WIRE = kind(
  'OneWire(pin)',
  (m: Runner, cls: Class, pin: Value) => {
    const w = new Wire(cls, pinObject(m, pin, (p) => `OneWire(Pin(${p}))`));
    w.begin(m);
    return w;
  },
  {
    SEARCH_ROM: 0xf0,
    MATCH_ROM: 0x55,
    SKIP_ROM: 0xcc,
    pin: field((_, w: Wire) => w.pin),
    'reset(required=False)': (m: Runner, w: Wire, required: Value) => w.reset(m, m.truth(required)),
    'readbit()': (m: Runner, w: Wire) => w.wire.readBit(core(m)),
    'readbyte()': (m: Runner, w: Wire) => w.wire.read(core(m))[0]!,
    'readinto(buf)': (m: Runner, w: Wire, buf: Value) => {
      const to = room(buf);
      to.set(w.wire.read(core(m), to.length));
    },
    'writebit(value)': (m: Runner, w: Wire, v: Value) => w.wire.writeBit(core(m), int(v) & 1),
    'writebyte(value)': (m: Runner, w: Wire, v: Value) => w.wire.write(core(m), int(v) & 255),
    'write(buf)': (m: Runner, w: Wire, buf: Value) => w.wire.write(core(m), ...data(buf)),
    'select_rom(rom)': (m: Runner, w: Wire, rom: Value) => {
      w.reset(m);
      w.wire.select(core(m), Array.from(data(rom)));
    },
    'scan()': (m: Runner, w: Wire) => (w.scan(m).map(loose)),
    'crc8(data)': (_: Runner, _w: Wire, v: Value) => dallas(Array.from(data(v))),
  },
);
register('onewire', { OneWireError: ONE_WIRE_ERROR, OneWire: ONE_WIRE });

// ---- thermometers

const [CONVERT, READ, WRITE] = [0x44, 0xbe, 0x4e];

class Thermometers extends Instance {
  readonly wire: Wire;
  /** When the last measurement began. */
  asked = -Infinity;
  constructor(cls: Class, wire: Wire) {
    super(cls);
    this.wire = wire;
  }
  ask(m: Runner, rom: Value, order: number): void {
    const id = data(rom);
    this.wire.reset(m, true);
    this.wire.wire.select(core(m), Array.from(id));
    this.wire.wire.write(core(m), order);
  }
  scratch(m: Runner, rom: Value): number[] {
    this.ask(m, rom, READ);
    const bytes = this.wire.wire.read(core(m), 9);
    if (dallas(bytes)) raise(EXCEPTION, 'CRC error');
    return bytes;
  }
  read(m: Runner, rom: Value): Value {
    const b = this.scratch(m, rom);
    const whole = (b[1]! << 8) | b[0]!;
    // The old DS18S20 counts in halves and says how far it is from the next one.
    if (data(rom)[0] === 0x10) {
      if (!b[7]) return null;
      const half = (b[0]! >> 1) | (b[1]! ? 0x80 : 0);
      return m.float((b[1]! ? half - 256 : half) - 0.25 + (b[7]! - b[6]!) / b[7]!);
    }
    const need = 750 >> (3 - ((b[4]! >> 5) & 3));
    if (m.time - this.asked < need * 900) m.world.note('ds18x20 wait', `Ölçüm ${need} milisaniye sürer, program ise sonucu daha önce okuyor. Bu yüzden eski değer geliyor. convert_temp() satırından sonra time.sleep_ms(${need}) yaz.`, `Measuring takes ${need} milliseconds, but the program reads the result earlier. That is why it gets the old value. Write time.sleep_ms(${need}) after the line with convert_temp().`);
    return m.float(((whole << 16) >> 16) / 16);
  }
}

register('ds18x20', {
  DS18X20: kind(
    'DS18X20(onewire)',
    (_: Runner, cls: Class, wire: Value) => {
      const w = bare(wire);
      return new Thermometers(cls, w instanceof Wire ? w : raise(TYPE_ERROR, 'DS18X20(OneWire(Pin(15)))'));
    },
    {
      ow: field((_, t: Thermometers) => t.wire),
      'scan()': (m: Runner, t: Thermometers) => (t.wire.scan(m).filter(([family]) => family === 0x10 || family === 0x22 || family === 0x28).map(loose)),
      'convert_temp()': (m: Runner, t: Thermometers) => {
        t.wire.reset(m, true);
        t.wire.wire.write(core(m), 0xcc, CONVERT);
        t.asked = m.time;
      },
      'read_temp(rom)': (m: Runner, t: Thermometers, rom: Value) => t.read(m, rom),
      'read_scratch(rom)': (m: Runner, t: Thermometers, rom: Value) => loose(t.scratch(m, rom)),
      'write_scratch(rom, buf)': (m: Runner, t: Thermometers, rom: Value, buf: Value) => {
        t.ask(m, rom, WRITE);
        t.wire.wire.write(core(m), ...data(buf));
      },
    },
  ),
});

// ---- DHT11 and DHT22

class Climate extends Instance {
  readonly pin: Pin;
  readonly model: 'dht11' | 'dht22';
  bytes = [0, 0, 0, 0, 0];
  constructor(cls: Class, pin: Pin, model: 'dht11' | 'dht22') {
    super(cls);
    this.pin = pin;
    this.model = model;
  }

  measure(m: Runner): void {
    const { pin, model } = this;
    const { world } = m;
    Object.assign(pin, { way: 'OPEN_DRAIN', alt: '', up: true, down: false, out: 1 });
    pin.show(m);
    // The module holds the wire up for a quarter of a second first, then down for 18 ms.
    m.pause(250_000);
    pin.set(m, false);
    m.pause(18_000);
    pin.set(m, true);
    m.took(40);
    const sensors = (n: number) => world.bus.at(n).flatMap((c) => (c.device instanceof Dht && c.device.data === c.pin ? [c.device] : []));
    const [sensor] = sensors(pin.n);
    const bytes = sensor?.request() ?? [];
    world.bus.humid?.(pin.n, bytes, 40);
    const here = nameOf(m, pin.n);
    if (!sensor) {
      m.pause(1000);
      const own = unheard(world.bus.at(pin.n), 'DHT');
      if (own) failed(m, 'ETIMEDOUT', own.tr, own.en);
      const other = [...world.chip.pins].find(([n]) => n !== pin.n && sensors(n).length);
      if (other) failed(m, 'ETIMEDOUT', `DHT sensörü ${other[1].id} pinine bağlı, program ise ${here} pinini kullanıyor.`, `The DHT sensor is connected to pin ${other[1].id}, but the program uses pin ${here}.`);
      failed(m, 'ETIMEDOUT', `${here} pininde cevap veren DHT sensörü yok. DATA ucunu bu pine, VDD ucunu + hattına, GND ucunu GND pinine bağla.`, `No DHT sensor answers on pin ${here}. Connect DATA to this pin, VDD to plus and GND to GND.`);
    }
    if (sensor!.model !== model) {
      const [is, says] = [sensor!.model.toUpperCase(), model.toUpperCase()];
      world.note('dht type', `Bağlı olan sensör ${is}, program ise dht.${says} yazıyor. Bu yüzden sayılar yanlış. dht.${is}(...) yaz.`, `The sensor is a ${is}, but the program says dht.${says}. That is why the numbers are wrong. Write dht.${is}(...).`);
    }
    if (bytes.length !== 5) {
      m.pause(1000);
      failed(m, 'ETIMEDOUT', `DHT sensörü bu sefer cevap vermedi. Kabloları ve elektriğini denetle.`, 'The DHT sensor did not answer this time. Look at its wires and its power.');
    }
    // 80 us low, 80 us high, then for each bit 50 us low and 27 or 70 us high.
    const ones = bytes.reduce((sum, b) => sum + b.toString(2).replaceAll('0', '').length, 0);
    m.took(160 + 40 * 50 + ones * 70 + (40 - ones) * 27);
    this.bytes = bytes;
    if (((bytes[0]! + bytes[1]! + bytes[2]! + bytes[3]!) & 255) !== bytes[4]) raise(EXCEPTION, 'checksum error');
  }
  private fresh(m: Runner): number[] {
    if (!this.bytes.some((b) => b)) m.world.note('dht measure', 'Sıcaklık ve nem 0 geliyor, çünkü önce ölçmek gerekir. Okumadan önce measure() yaz.', 'Temperature and humidity are 0, because the sensor has to measure first. Write measure() before reading.');
    return this.bytes;
  }
  humidity(m: Runner): Value {
    const [a, b] = this.fresh(m) as [number, number];
    return this.model === 'dht11' ? a : m.float((a * 256 + b) * 0.1);
  }
  celsius(m: Runner): Value {
    const [, , c, d] = this.fresh(m) as [number, number, number, number];
    return this.model === 'dht11' ? c : m.float(((c & 0x7f) * 256 + d) * 0.1 * (c & 0x80 ? -1 : 1));
  }
}
const climate: Table = {
  pin: field((_, s: Climate) => s.pin),
  buf: field((_, s: Climate) => loose(s.bytes)),
  'measure()': (m: Runner, s: Climate) => s.measure(m),
  'humidity()': (m: Runner, s: Climate) => s.humidity(m),
  'temperature()': (m: Runner, s: Climate) => s.celsius(m),
};
const sensor = (name: string, model: 'dht11' | 'dht22') => kind(`${name}(pin)`, (m: Runner, cls: Class, pin: Value) => new Climate(cls, pinOf(m, pin), model), climate);
register('dht', { DHT11: sensor('DHT11', 'dht11'), DHT22: sensor('DHT22', 'dht22') });
