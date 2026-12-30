import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import type { Type } from '../types.ts';
import { bytesAt, forNumbers, fromBytes, lengthOf, putAt, toBytes } from './store-bytes.ts';
import { repeat, usualWire } from './tools-help.ts';
import { TwoWire } from './wire.ts';

/** Bytes for the place in front of the bytes to store. */
const PLACE = 2;
/** So long the library waits for a chip that is still storing something, in microseconds. */
const PATIENCE = 100_000;
/** Between two questions whether the chip is ready. */
const PAUSE = 100;

/** Memory chips by the number in their name, 256 for a 24LC256: bytes, and how many go into one page. */
const TYPES = new Map<number, [size: number, page: number]>([[32, [4096, 32]], [64, [8192, 32]], [128, [16384, 64]], [256, [32768, 64]], [512, [65536, 128]]]);

/** A memory chip of the 24 family behind the library of SparkFun. */
class ExternalEeprom {
  private address = 0x50;
  private wire: TwoWire | undefined;
  /** Until the program names its chip, the library takes a small one for granted. */
  size = 4096;
  page = 32;
  private readonly begun = new WeakSet<Machine>();

  private lines = (m: Machine): TwoWire => (this.wire ??= usualWire(m));
  begin(m: Machine, address: number, wire?: TwoWire): number {
    this.address = address;
    if (wire) this.wire = wire;
    this.begun.add(m);
    if (this.there(m)) return 1;
    // Asking for a byte lets the wires say what is wrong with them.
    this.lines(m).ask(m, address, 1);
    return 0;
  }
  there = (m: Machine, address = 255): boolean => this.lines(m).send(m, address === 255 ? this.address : address, []) === 0;
  type(m: Machine, number: number): void {
    const known = TYPES.get(number);
    if (known) [this.size, this.page] = known;
    else m.world.note('memory type', `Bellek türü ${number} burada yok. 24LC256 için setMemoryType(256); yaz.`, `There is no memory type ${number} here. Write setMemoryType(256); for a 24LC256.`);
  }

  private inside(m: Machine, at: number, count: number): boolean {
    if (!this.begun.has(m)) {
      m.world.note('memory begin', 'Bellek çipi için begin(); yazılmadı, bu yüzden onunla konuşulamıyor.', 'The program cannot talk to the memory chip because begin(); is missing.');
      return false;
    }
    if (at + count <= this.size) return true;
    m.world.note('memory end', `Kütüphane belleği ${this.size} bayt sanıyor, burada ${at + count - 1} numaralı adres kullanılıyor. Çipin büyükse önce türünü yaz: 24LC256 için setMemoryType(256);`, `The library believes that the memory has ${this.size} bytes, but address ${at + count - 1} is used here. If your chip is larger, name it first: setMemoryType(256); for a 24LC256.`);
    return false;
  }
  private send = (m: Machine, at: number, bytes: readonly number[]): boolean => this.lines(m).send(m, this.address, [at >> 8, at & 255, ...bytes]) === 0;

  /** Reads as many bytes at once as one message holds. `then` makes a value for the program out of them. */
  read(m: Machine, at: number, count: number, then: (bytes: number[]) => unknown): unknown {
    const all = (): unknown => {
      const bytes: number[] = [];
      while (bytes.length < count) {
        const some = this.send(m, at + bytes.length, []) ? this.lines(m).ask(m, this.address, Math.min(count - bytes.length, TwoWire.room(m))) : [];
        if (!some.length) break;
        bytes.push(...some);
      }
      return then([...bytes, ...new Array<number>(count - bytes.length).fill(255)]);
    };
    if (!this.inside(m, at, count)) return then(new Array<number>(count).fill(255));
    if (this.there(m)) return all();
    // The chip may still be storing what came before.
    const until = m.time + PATIENCE;
    m.wait = { until: Infinity, each: PAUSE, test: () => (this.there(m) || m.time > until ? all() : undefined) };
    return 0;
  }

  /** Stores bytes page by page. In front of each page it waits until the chip has stored the last one. */
  write(m: Machine, at: number, bytes: readonly number[], value: unknown = 0): unknown {
    if (!this.inside(m, at, bytes.length)) return value;
    const room = Math.min(this.page, TwoWire.room(m) - PLACE);
    let done = 0;
    let until = m.time + PATIENCE;
    return repeat(m, () => {
      if (!this.there(m)) return m.time < until ? m.time + PAUSE : undefined;
      const count = Math.min(room, this.page - ((at + done) % this.page), bytes.length - done);
      this.send(m, at + done, bytes.slice(done, done + count));
      done += count;
      until = m.time + PATIENCE;
      return done < bytes.length ? m.time : undefined;
    }, value);
  }
}

/** A list comes as an address, and its own type is gone. */
const whole = (v: unknown, t: Type): [unknown, Type] => (t.k === 'ptr' ? [(v as Ref).at, { k: 'array', of: t.to, n: (v as Ref).at.length }] : [v, t]);
const text = (bytes: readonly number[]): string => String.fromCharCode(...bytes);

export const EXTERNAL_EEPROM: Library = {
  classes: {
    ExternalEEPROM: {
      make: { '()': () => new ExternalEeprom() },
      methods: {
        'bool begin(uint8_t address = 80)': (m: Machine, e: ExternalEeprom, address: number) => e.begin(m, address),
        'bool begin(uint8_t address, TwoWire wire, uint8_t protect = 255)': (m: Machine, e: ExternalEeprom, address: number, wire: TwoWire) => e.begin(m, address, wire),
        'bool isConnected(uint8_t address = 255)': (m: Machine, e: ExternalEeprom, address: number) => Number(e.there(m, address)),
        'bool isBusy(uint8_t address = 255)': (m: Machine, e: ExternalEeprom, address: number) => Number(!e.there(m, address)),
        'void setMemoryType(uint16_t number)': (m: Machine, e: ExternalEeprom, number: number) => e.type(m, number),
        'void setMemorySize(uint32_t bytes)': (_m: Machine, e: ExternalEeprom, bytes: number) => void (e.size = bytes),
        'void setMemorySizeBytes(uint32_t bytes)': (_m: Machine, e: ExternalEeprom, bytes: number) => void (e.size = bytes),
        'uint32_t getMemorySize()': (_m: Machine, e: ExternalEeprom) => e.size,
        'uint32_t getMemorySizeBytes()': (_m: Machine, e: ExternalEeprom) => e.size,
        'uint32_t length()': (_m: Machine, e: ExternalEeprom) => e.size,
        'void setPageSize(uint16_t bytes)': (_m: Machine, e: ExternalEeprom, bytes: number) => void (e.page = Math.max(1, bytes)),
        'void setPageSizeBytes(uint16_t bytes)': (_m: Machine, e: ExternalEeprom, bytes: number) => void (e.page = Math.max(1, bytes)),
        'uint16_t getPageSize()': (_m: Machine, e: ExternalEeprom) => e.page,
        'uint16_t getPageSizeBytes()': (_m: Machine, e: ExternalEeprom) => e.page,
        'void erase(uint8_t value = 0)': (m: Machine, e: ExternalEeprom, value: number) => e.write(m, 0, new Array<number>(e.size).fill(value)),
        'uint8_t read(uint32_t address)': (m: Machine, e: ExternalEeprom, at: number) => e.read(m, at, 1, ([byte]) => byte),
        'int read(uint32_t address, any to, uint16_t count)': (m: Machine, e: ExternalEeprom, at: number, to: unknown, t: Type, count: number) => e.read(m, at, count, (bytes) => (putAt(m, to, t, bytes), 0)),
        'int write(uint32_t address, uint8_t value)': (m: Machine, e: ExternalEeprom, at: number, v: number) => e.write(m, at, [v]),
        'int write(uint32_t address, any values, uint16_t count)': (m: Machine, e: ExternalEeprom, at: number, v: unknown, t: Type, count: number) => e.write(m, at, bytesAt(m, v, t, count)),
        ...forNumbers((type) => `${type} get(uint32_t address, ${type}& value)`, (typeOf) => (m: Machine, e: ExternalEeprom, at: number, to: Ref) => {
          const t = typeOf(m);
          return e.read(m, at, lengthOf(m, t), (bytes) => (to.at[to.i] = fromBytes(m, bytes, t)));
        }),
        'void get(uint32_t address, any value)': (m: Machine, e: ExternalEeprom, at: number, v: unknown, t: Type) => {
          const [value, type] = whole(v, t);
          return e.read(m, at, lengthOf(m, type), (bytes) => (fromBytes(m, bytes, type, value), 0));
        },
        'void put(uint32_t address, any value)': (m: Machine, e: ExternalEeprom, at: number, v: unknown, t: Type) => e.write(m, at, toBytes(m, ...whole(v, t))),
        'uint32_t putString(uint32_t address, String& value)': (m: Machine, e: ExternalEeprom, at: number, { at: list, i }: Ref) => {
          const letters = list[i] as string;
          return e.write(m, at, [...Array.from(letters, (c) => c.charCodeAt(0) & 255), 0], at + letters.length + 1);
        },
        // It reads letter by letter until the zero at the end.
        'void getString(uint32_t address, String& to)': (m: Machine, e: ExternalEeprom, at: number, to: Ref) => {
          const next = (so: string): unknown => (at + so.length >= e.size ? ((to.at[to.i] = so), 0) : e.read(m, at + so.length, Math.min(16, e.size - at - so.length), (bytes) => {
            const end = bytes.indexOf(0);
            if (end < 0 && so.length < 1000) return next(so + text(bytes));
            to.at[to.i] = so + text(end < 0 ? [] : bytes.slice(0, end));
            return 0;
          }));
          return next('');
        },
      },
    },
  },
  needs: ['Wire.h'],
};
