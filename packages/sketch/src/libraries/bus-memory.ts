import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import type { Num, Type } from '../types.ts';
import { BusLink } from './bus-link.ts';
import { until } from './measure-link.ts';
import { outputs, type Spi, SPI_OBJECT } from './spi.ts';
import { bytesAt, forNumbers, fromBytes, lengthOf, putAt, toBytes } from './store-bytes.ts';
import type { TwoWire } from './wire.ts';

/** What a program gives as `any` value: a list with all its places, or the thing itself. */
const whole = (v: unknown, t: Type): [unknown, Type] => (t.k === 'ptr' ? [(v as Ref).at, { k: 'array', of: t.to, n: (v as Ref).at.length }] : [v, t]);

const numbers = (from: number, count: number): number[] => Array.from({ length: count }, (_, i) => from + i);
const letters = (bytes: readonly number[]): string => String.fromCharCode(...bytes);

/** The memory FRAM. It needs no pause, so nothing here has to wait. */
class Fram extends BusLink {
  /** The buffer of the wires holds 32 bytes on small boards, two of them are the address. */
  write(m: Machine, at: number, bytes: readonly number[]): number {
    let good = 1;
    for (let i = 0; i < bytes.length; i += 30) if (this.send(m, ((at + i) >> 8) & 255, (at + i) & 255, ...bytes.slice(i, i + 30))) good = 0;
    return good;
  }
  load(m: Machine, at: number, count: number): number[] {
    return numbers(0, Math.ceil(count / 32)).flatMap((i) => {
      const from = at + 32 * i;
      const many = Math.min(32, count - 32 * i);
      return this.send(m, (from >> 8) & 255, from & 255) ? new Array<number>(many).fill(0) : this.ask(m, many);
    });
  }
}
/** Belongs to the header Adafruit_FRAM_I2C.h. */
export const FRAM: Library = {
  classes: {
    Adafruit_FRAM_I2C: {
      make: { '()': () => new Fram('FRAM', 0x50) },
      methods: {
        'bool begin(uint8_t address = 0x50)': (m: Machine, d: Fram, address: number) => Number(d.begin(m, address)),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Fram, address: number, wire: TwoWire) => Number(d.begin(m, address, wire)),
        'void getDeviceID(uint16_t* maker, uint16_t* product)': (m: Machine, d: Fram, maker: Ref, product: Ref) => {
          // The identity sits at an address of its own and wants to know whose it is.
          const wires = d.wires(m);
          wires.send(m, 0x7c, [d.address << 1]);
          const [a = 0, b = 0, c = 0] = wires.ask(m, 0x7c, 3);
          maker.at[maker.i] = a * 16 + (b >> 4);
          product.at[product.i] = (b & 15) * 256 + c;
        },
        'bool write(uint16_t address, uint8_t value)': (m: Machine, d: Fram, at: number, value: number) => d.write(m, at, [value]),
        'bool write(uint16_t address, any values, uint16_t count)': (m: Machine, d: Fram, at: number, v: unknown, t: Type, count: number) => d.write(m, at, bytesAt(m, v, t, count)),
        'uint8_t read(uint16_t address)': (m: Machine, d: Fram, at: number) => d.load(m, at, 1)[0]!,
        'bool read(uint16_t address, any to, uint16_t count)': (m: Machine, d: Fram, at: number, to: unknown, t: Type, count: number) => {
          const bytes = d.load(m, at, count);
          if (!d.lost) putAt(m, to, t, bytes);
          return Number(!d.lost);
        },
        'uint16_t writeObject(uint16_t address, any value)': (m: Machine, d: Fram, at: number, v: unknown, t: Type) => {
          const bytes = toBytes(m, ...whole(v, t));
          return d.write(m, at, bytes) ? bytes.length : 0;
        },
        ...forNumbers((type) => `uint16_t readObject(uint16_t address, ${type}& value)`, (typeOf) => (m: Machine, d: Fram, at: number, to: Ref) => {
          const t = typeOf(m);
          to.at[to.i] = fromBytes(m, d.load(m, at, lengthOf(m, t)), t);
          return lengthOf(m, t);
        }),
        'uint16_t readObject(uint16_t address, any value)': (m: Machine, d: Fram, at: number, v: unknown, t: Type) => {
          const [value, type] = whole(v, t);
          fromBytes(m, d.load(m, at, lengthOf(m, type)), type, value);
          return lengthOf(m, type);
        },
      },
    },
  },
  constants: { MB85RC_DEFAULT_ADDRESS: 0x50, MB85RC_SECONDARY_ADDRESS: 0x7c },
  needs: ['Wire.h'],
};

const PAGE = 256;
const SECTOR = 4096;
/** Microseconds between two looks whether the chip is ready, for a page, a small piece and the whole chip. */
const SHORT = 50;
const MIDDLE = 1000;
const LONG = 20_000;

/** The way of both libraries for flash memories to their chip. */
class Flash {
  select: number;
  spi: Spi;
  hertz = 4e6;
  begun = false;
  /** Three bytes that say who made the chip and how large it is. */
  id = 0;
  /** Bytes of the chip. */
  size = 0;
  /** What went wrong last. Zero: nothing. */
  trouble = 0;
  asleep = false;

  constructor(select = -1, spi: Spi = SPI_OBJECT) {
    this.select = select;
    this.spi = spi;
  }

  /** Tells the person when the program never called begin. */
  forgot(m: Machine): boolean {
    if (!this.begun) m.world.note('flash begin', 'Bellek çipi çalışmıyor, çünkü setup içinde ….begin(); yok.', 'The memory chip does not work because ….begin(); is missing in setup.');
    return !this.begun;
  }
  order(m: Machine, ...bytes: number[]): number[] {
    if (this.forgot(m)) return bytes.map(() => 0);
    this.spi.speed(m, this.hertz);
    return this.spi.swap(m, bytes, this.select);
  }
  start(m: Machine): boolean {
    if (this.select < 0) this.select = this.spi.of(m).pins.ss ?? -1;
    this.begun = true;
    outputs(m, this.select);
    if (!this.spi.of(m).begun) this.spi.begin(m);
    return this.who(m);
  }
  /** Asks for the identity. Only zeros or only ones mean that nobody answers. */
  who(m: Machine): boolean {
    const [, maker = 0, kind = 0, power = 0] = this.order(m, 0x9f, 0, 0, 0);
    this.id = maker * 65536 + kind * 256 + power;
    const there = this.id !== 0 && this.id !== 0xffffff;
    this.size = there ? 2 ** power : 0;
    if (!there) m.world.note('flash silent', 'Bellek çipi cevap vermiyor. Dört SPI telini, CS pininin numarasını ve 3,3 V beslemeyi kontrol et.', 'The memory chip does not answer. Check the four SPI wires, the number of the CS pin and the 3.3 V supply.');
    return there;
  }
  busy = (m: Machine): boolean => (this.order(m, 5, 0)[1]! & 1) === 1;

  place = (at: number): number[] => [(at >> 16) & 255, (at >> 8) & 255, at & 255];
  read = (m: Machine, at: number, count: number): number[] => this.order(m, 3, ...this.place(at), ...new Array<number>(count).fill(0)).slice(4);

  /** Does one step after the other and waits before each until the chip is ready. The program goes on with what `end` gives. */
  steps(m: Machine, all: (() => void)[], end: () => unknown, each = SHORT): unknown {
    const list = [...all];
    return until(
      m,
      200e6,
      each,
      () => {
        if (this.busy(m)) return undefined;
        const next = list.shift();
        if (!next) return end();
        next();
        return undefined;
      },
      0,
    );
  }
  /** Orders that write the bytes, page by page. */
  pages(m: Machine, at: number, bytes: readonly number[]): (() => void)[] {
    const all: (() => void)[] = [];
    for (let i = 0; i < bytes.length; ) {
      const from = at + i;
      const some = bytes.slice(i, i + PAGE - (from % PAGE));
      all.push(() => {
        this.order(m, 6);
        this.order(m, 2, ...this.place(from), ...some);
      });
      i += some.length;
    }
    return all;
  }
  erase(m: Machine, ...bytes: number[]): () => void {
    return () => {
      this.order(m, 6);
      this.order(m, ...bytes);
    };
  }
}

const EMPTY = 1;
const FAR = 2;
const DIFFERENT = 3;
const SILENT = 4;
const ASLEEP = 5;

/** Flash of the library SPIMemory. It looks before it writes and once more behind. */
class Spimemory extends Flash {
  private next = 0;
  /** Microseconds that the last function took. */
  took = 0;

  /** Whether the program may do something at this place. */
  private may(m: Machine, at: number, count: number): boolean {
    if (!this.begun) return !this.forgot(m);
    this.trouble = !this.size && this.begun ? SILENT : this.asleep ? ASLEEP : at + count > this.size ? FAR : 0;
    if (this.asleep) m.world.note('flash asleep', 'Bellek çipi uyuyor ve hiçbir şey yapmıyor. Önce powerUp(); yaz.', 'The memory chip sleeps and does nothing. Write powerUp(); first.');
    else if (this.trouble === FAR) m.world.note('flash end', `Bu çipte ${this.size} bayt var, son adres ${this.size - 1}. Daha küçük bir adres yaz.`, `This chip has ${this.size} bytes, the last address is ${this.size - 1}. Write a smaller address.`);
    return !this.trouble;
  }
  put(m: Machine, at: number, bytes: readonly number[], check: boolean): unknown {
    const from = m.time;
    if (!this.may(m, at, bytes.length)) return 0;
    const end = (): number => ((this.took = m.time - from), Number(!this.trouble));
    const look = (): void => {
      if (this.read(m, at, bytes.length).every((b) => b === 255)) return;
      this.trouble = EMPTY;
      steps.length = 0;
      m.world.note('flash full', `Bellekte ${at} adresi boş değil. Flash bellek yalnız silinmiş yere yazılır: önce eraseSector(${at}); yaz, bu 4096 baytı birden siler.`, `The address ${at} in the memory is not empty. Flash can only be written where it was erased: write eraseSector(${at}); first, it erases 4096 bytes at once.`);
    };
    const steps: (() => void)[] = [look, ...this.pages(m, at, bytes)];
    if (check) steps.push(() => void (this.read(m, at, bytes.length).every((b, i) => b === bytes[i]) || (this.trouble = DIFFERENT)));
    return this.go(m, steps, end);
  }
  /** Like `steps`, but the list may be cut short on the way. */
  private go(m: Machine, list: (() => void)[], end: () => unknown, each = SHORT): unknown {
    const look = (): unknown => {
      if (this.busy(m)) return undefined;
      const next = list.shift();
      if (!next) return end();
      next();
      return list.length ? undefined : this.busy(m) ? undefined : end();
    };
    return until(m, 200e6, each, look, 0);
  }
  get(m: Machine, at: number, count: number, then: (bytes: number[]) => unknown): unknown {
    const from = m.time;
    if (!this.may(m, at, count)) return then([]);
    return until(m, 200e6, SHORT, () => {
      if (this.busy(m)) return undefined;
      const bytes = this.read(m, at, count);
      this.took = m.time - from;
      return then(bytes);
    }, 0);
  }
  clear(m: Machine, at: number, count: number, ...orders: number[][]): unknown {
    const from = m.time;
    if (!this.may(m, at, count)) return 0;
    return this.go(m, orders.map((bytes) => this.erase(m, ...bytes)), () => ((this.took = m.time - from), 1), count > 65536 ? LONG : MIDDLE);
  }
  /** Hands out places one after the other, each piece in one page if it fits there. */
  free(count: number): number {
    if (count <= PAGE && (this.next % PAGE) + count > PAGE) this.next += PAGE - (this.next % PAGE);
    const at = this.next;
    this.next += count;
    return at;
  }
}

const NUMBERS: [name: string, type: string][] = [['Byte', 'uint8_t'], ['Char', 'int8_t'], ['Short', 'int16_t'], ['Word', 'uint16_t'], ['Long', 'int32_t'], ['ULong', 'uint32_t'], ['Float', 'float']];
const typeOf = (type: string): Num => ({ k: 'num', name: type, size: type === 'float' ? 4 : (Number(/\d+/.exec(type)![0]) / 8) as Num['size'], signed: !type.startsWith('u'), ...(type === 'float' && { float: true }) });
/** Functions for each kind of number: `writeFloat` and `readFloat`. */
const kinds: Functions = Object.fromEntries(
  NUMBERS.flatMap(([name, type]) => {
    const t = typeOf(type);
    return [
      [`bool write${name}(uint32_t address, ${type} value, bool check = true)`, (m: Machine, d: Spimemory, at: number, value: number, check: number) => d.put(m, at, toBytes(m, value, t), !!check)],
      [`${type} read${name}(uint32_t address, bool fast = false)`, (m: Machine, d: Spimemory, at: number) => d.get(m, at, t.size, (bytes) => (bytes.length ? fromBytes(m, bytes, t) : 0))],
    ];
  }),
);
const list = (name: string, type: string): Functions => ({
  [`bool write${name}Array(uint32_t address, ${type}* values, size_t count, bool check = true)`]: (m: Machine, d: Spimemory, at: number, from: Ref, count: number, check: number) => d.put(m, at, (from.at.slice(from.i, from.i + count) as number[]).map((v) => v & 255), !!check),
  [`bool read${name}Array(uint32_t address, ${type}* to, size_t count, bool fast = false)`]: (m: Machine, d: Spimemory, at: number, to: Ref, count: number) =>
    d.get(m, at, count, (bytes) => {
      bytes.forEach((b, i) => (to.at[to.i + i] = type === 'char' && m.world.chip.family !== 'esp32' ? (b << 24) >> 24 : b));
      return Number(bytes.length > 0);
    }),
});

/** Belongs to the header SPIMemory.h (once SPIFlash.h) of Prajwal Bhattaram. */
export const SPIMEMORY: Library = {
  classes: {
    SPIFlash: {
      make: { '(int select = -1)': (_m: Machine, select: number) => new Spimemory(select), '(int select, SPIClass* spi)': (_m: Machine, select: number, spi: Ref) => new Spimemory(select, spi.at[spi.i] as Spi) },
      methods: {
        'bool begin(uint32_t size = 0)': (m: Machine, d: Spimemory, size: number) => {
          if (!d.start(m)) return 0;
          if (size) d.size = size;
          return 1;
        },
        'void setClock(uint32_t hertz)': (_m: Machine, d: Spimemory, hertz: number) => void (d.hertz = hertz),
        'bool sfdpPresent()': () => 1,
        'uint8_t error(bool talk = false)': (_m: Machine, d: Spimemory) => d.trouble,
        'uint16_t getManID()': (m: Machine, d: Spimemory) => d.order(m, 0x90, 0, 0, 0, 0, 0).slice(4).reduce((sum, b) => sum * 256 + b, 0),
        'uint32_t getJEDECID()': (m: Machine, d: Spimemory) => (d.who(m), d.id),
        'uint64_t getUniqueID()': (m: Machine, d: Spimemory) => d.order(m, 0x4b, ...new Array<number>(12).fill(0)).slice(5).reduce((sum, b) => sum * 256n + BigInt(b), 0n),
        'uint32_t getAddress(uint16_t count)': (_m: Machine, d: Spimemory, count: number) => d.free(count),
        'uint16_t sizeofStr(String& text)': (_m: Machine, _d: Spimemory, { at, i }: Ref) => (at[i] as string).length + 3,
        'uint32_t getCapacity()': (_m: Machine, d: Spimemory) => d.size,
        'uint32_t getMaxPage()': (_m: Machine, d: Spimemory) => d.size / PAGE,
        'float functionRunTime()': (_m: Machine, d: Spimemory) => Math.fround(d.took),
        ...kinds,
        ...list('Byte', 'uint8_t'),
        ...list('Char', 'char'),
        // Two bytes for the length go in front of the letters.
        'bool writeStr(uint32_t address, String& value, bool check = true)': (m: Machine, d: Spimemory, at: number, { at: from, i }: Ref, check: number) => {
          const bytes = Array.from(from[i] as string, (c) => c.charCodeAt(0) & 255);
          return d.put(m, at, [(bytes.length + 1) & 255, (bytes.length + 1) >> 8, ...bytes, 0], !!check);
        },
        'bool readStr(uint32_t address, String& to, bool fast = false)': (m: Machine, d: Spimemory, at: number, to: Ref) =>
          d.get(m, at, 2, ([low = 255, high = 255]) => {
            const count = Math.min(high * 256 + low, 1000);
            to.at[to.i] = letters(d.read(m, at + 2, Math.max(0, count - 1)));
            return 1;
          }),
        'bool writeAnything(uint32_t address, any value, bool check = true)': (m: Machine, d: Spimemory, at: number, v: unknown, t: Type, check: number) => d.put(m, at, toBytes(m, ...whole(v, t)), !!check),
        ...forNumbers((type) => `bool readAnything(uint32_t address, ${type}& value, bool fast = false)`, (which) => (m: Machine, d: Spimemory, at: number, to: Ref) => {
          const t = which(m);
          return d.get(m, at, lengthOf(m, t), (bytes) => (bytes.length ? ((to.at[to.i] = fromBytes(m, bytes, t)), 1) : 0));
        }),
        'bool readAnything(uint32_t address, any value, bool fast = false)': (m: Machine, d: Spimemory, at: number, v: unknown, t: Type) => {
          const [value, type] = whole(v, t);
          return d.get(m, at, lengthOf(m, type), (bytes) => (bytes.length ? (fromBytes(m, bytes, type, value), 1) : 0));
        },
        'bool eraseSection(uint32_t address, uint32_t count)': (m: Machine, d: Spimemory, at: number, count: number) => {
          const first = Math.floor(at / SECTOR);
          const last = Math.floor((at + Math.max(1, count) - 1) / SECTOR);
          return d.clear(m, at, count, ...numbers(first, last - first + 1).map((s) => [0x20, ...d.place(s * SECTOR)]));
        },
        'bool eraseSector(uint32_t address)': (m: Machine, d: Spimemory, at: number) => d.clear(m, at, 1, [0x20, ...d.place(at)]),
        'bool eraseBlock32K(uint32_t address)': (m: Machine, d: Spimemory, at: number) => d.clear(m, at, 1, [0x52, ...d.place(at)]),
        'bool eraseBlock64K(uint32_t address)': (m: Machine, d: Spimemory, at: number) => d.clear(m, at, 1, [0xd8, ...d.place(at)]),
        'bool eraseChip()': (m: Machine, d: Spimemory) => d.clear(m, 0, d.size, [0xc7]),
        'bool powerDown()': (m: Machine, d: Spimemory) => (d.order(m, 0xb9), (d.asleep = true), 1),
        'bool powerUp()': (m: Machine, d: Spimemory) => (d.order(m, 0xab), (d.asleep = false), 1),
      },
    },
  },
  constants: { VERBOSE: 1 },
  needs: ['SPI.h'],
};

const RESULT = 'sfe_flash_read_write_result_e';
/** Belongs to the header SparkFun_SPI_SerialFlash.h. It writes without looking, as the chip itself does. */
export const SERIAL_FLASH: Library = {
  classes: {
    SFE_SPI_FLASH: {
      make: { '()': () => new Flash() },
      methods: {
        'bool begin(uint8_t select, uint32_t hertz = 2000000)': (m: Machine, d: Flash, select: number, hertz: number) => (Object.assign(d, { select, hertz }), Number(d.start(m))),
        'bool begin(uint8_t select, uint32_t hertz, SPIClass spi, uint8_t mode = 0)': (m: Machine, d: Flash, select: number, hertz: number, spi: Spi) => (Object.assign(d, { select, hertz, spi }), Number(d.start(m))),
        'bool isConnected()': (m: Machine, d: Flash) => Number(d.who(m)),
        'int erase()': (m: Machine, d: Flash) => d.steps(m, [], () => (d.erase(m, 0xc7)(), 1)),
        'uint8_t readByte(uint32_t address)': (m: Machine, d: Flash, at: number) => d.steps(m, [], () => d.read(m, at, 1)[0]!),
        [`uint8_t readByte(uint32_t address, ${RESULT}* result)`]: (m: Machine, d: Flash, at: number, result: Ref) => d.steps(m, [], () => ((result.at[result.i] = 1), d.read(m, at, 1)[0]!)),
        'int readBlock(uint32_t address, uint8_t* to, uint16_t count)': (m: Machine, d: Flash, at: number, to: Ref, count: number) => d.steps(m, [], () => (d.read(m, at, count).forEach((b, i) => (to.at[to.i + i] = b)), 1)),
        'int writeByte(uint32_t address, uint8_t value)': (m: Machine, d: Flash, at: number, value: number) => d.steps(m, d.pages(m, at, [value]), () => 1),
        'int writeBlock(uint32_t address, uint8_t* values, uint16_t count)': (m: Machine, d: Flash, at: number, from: Ref, count: number) => d.steps(m, d.pages(m, at, from.at.slice(from.i, from.i + count) as number[]), () => 1),
        'bool isBusy()': (m: Machine, d: Flash) => Number(d.busy(m)),
        'bool blockingBusyWait(uint16_t most = 100)': (m: Machine, d: Flash, most: number) => until(m, most * 1000, MIDDLE, () => (d.busy(m) ? undefined : 1), 0),
        'uint8_t getStatus1()': (m: Machine, d: Flash) => d.order(m, 5, 0)[1]!,
        'int setWriteStatusReg1(uint8_t value)': (m: Machine, d: Flash, value: number) => (d.erase(m, 1, value)(), 1),
        'uint32_t getJEDEC()': (m: Machine, d: Flash) => (d.who(m), d.id),
        'int getManufacturerID()': (m: Machine, d: Flash) => (d.who(m), d.id >> 16),
        'uint8_t getRawManufacturerID()': (m: Machine, d: Flash) => (d.who(m), d.id >> 16),
        'uint16_t getDeviceID()': (m: Machine, d: Flash) => (d.who(m), d.id & 0xffff),
        'text manufacturerIDString(int maker)': (_m: Machine, _d: Flash, maker: number) => MAKERS[maker] ?? 'Unknown',
        'int disableWrite()': (m: Machine, d: Flash) => (d.order(m, 4), 1),
        'void enableDebugging(any port)': () => undefined,
        'void enableDebugging()': () => undefined,
        'void disableDebugging()': () => undefined,
      },
    },
  },
  code: `enum sfe_flash_manufacturer_e { SFE_FLASH_MFG_INFINEON = 0x01, SFE_FLASH_MFG_ADESTO = 0x1F, SFE_FLASH_MFG_MICRON = 0x20, SFE_FLASH_MFG_ISSI = 0x9D, SFE_FLASH_MFG_MICROCHIP = 0xBF, SFE_FLASH_MFG_MACRONIX = 0xC2, SFE_FLASH_MFG_GIGADEVICE = 0xC8, SFE_FLASH_MFG_WINBOND = 0xEF, SFE_FLASH_MFG_UNKNOWN = 0xFF };
enum ${RESULT} { SFE_FLASH_READ_WRITE_FAIL_DEVICE_BUSY = 0, SFE_FLASH_READ_WRITE_SUCCESS = 1 };`,
  needs: ['SPI.h'],
};
const MAKERS: Record<number, string> = { 0x01: 'Infineon', 0x1f: 'Adesto', 0x20: 'Micron', 0x9d: 'ISSI', 0xbf: 'Microchip', 0xc2: 'Macronix', 0xc8: 'GigaDevice', 0xef: 'Winbond' };
