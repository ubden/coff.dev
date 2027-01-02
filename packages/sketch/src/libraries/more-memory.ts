import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import type { Type } from '../types.ts';
import { put } from './measure-link.ts';
import type { SpiLines } from '../wiring.ts';
import { outputs, shift, type Spi, SPI_OBJECT } from './spi.ts';
import { bytesAt, putAt } from './store-bytes.ts';

const [WREN, WRDI, RDSR, WRSR, READ, WRITE, RDID, SLEEP] = [0x06, 0x04, 0x05, 0x01, 0x03, 0x02, 0x9f, 0xb9];

/** The way of the library to an FRAM with SPI: the three wires of the board or any four pins. */
class FramWay {
  private readonly select: number;
  private readonly spi: Spi;
  private readonly lines: SpiLines | undefined;
  private readonly hertz: number;
  private begun = false;
  /** Bytes of an address. Large chips need three or four. */
  wide = 2;
  constructor(select: number, spi: Spi = SPI_OBJECT, hertz = 1e6, lines?: SpiLines) {
    this.select = select;
    this.spi = spi;
    this.hertz = hertz;
    this.lines = lines;
  }

  order(m: Machine, ...bytes: number[]): number[] {
    if (!this.begun) {
      m.world.note('fram begin', 'FRAM çalışmıyor, çünkü setup içinde fram.begin(); yok.', 'The FRAM does not work because fram.begin(); is missing in setup.');
      return bytes.map(() => 0);
    }
    if (this.lines) return shift(m, this.lines, bytes, this.hertz);
    this.spi.speed(m, this.hertz);
    return this.spi.swap(m, bytes, this.select);
  }
  begin(m: Machine, wide: number): number {
    this.wide = wide;
    this.begun = true;
    outputs(m, this.select, this.lines?.clock, this.lines?.out);
    if (!this.lines && !this.spi.of(m).begun) this.spi.begin(m);
    const [maker, product] = this.who(m);
    const there = maker !== 0 && maker !== 255 && product !== 0xffff;
    if (!there) m.world.note('fram silent', 'FRAM cevap vermiyor. SCK, MISO, MOSI ve CS kablolarını, CS pininin numarasını ve beslemeyi kontrol et.', 'The FRAM does not answer. Check the wires SCK, MISO, MOSI and CS, the number of the CS pin and the supply.');
    return Number(there);
  }
  /** The maker, and the two bytes with the size. */
  who(m: Machine): [maker: number, product: number] {
    const [, maker = 0, mark = 0, high = 0, low = 0] = this.order(m, RDID, 0, 0, 0, 0);
    // Fujitsu sends a byte in between. Others begin with the two bytes at once.
    return mark === 0x7f ? [maker, high * 256 + low] : [maker, mark * 256 + high];
  }
  place = (at: number): number[] => Array.from({ length: this.wide }, (_, i) => Math.floor(at / 256 ** (this.wide - 1 - i)) & 255);
  load = (m: Machine, at: number, count: number): number[] => this.order(m, READ, ...this.place(at), ...new Array<number>(count).fill(0)).slice(1 + this.wide);
  save = (m: Machine, at: number, bytes: readonly number[]): void => void this.order(m, WRITE, ...this.place(at), ...bytes);
}

/** Adafruit_FRAM_SPI.h. Writing needs writeEnable(true) each time, as the chip wants it. */
export const FRAM_SPI: Library = {
  classes: {
    Adafruit_FRAM_SPI: {
      make: {
        '(int8_t cs)': (_m: Machine, cs: number) => new FramWay(cs),
        '(int8_t cs, SPIClass* theSPI)': (_m: Machine, cs: number, spi: Ref) => new FramWay(cs, spi.at[spi.i] as Spi),
        '(int8_t cs, SPIClass* theSPI, uint32_t freq)': (_m: Machine, cs: number, spi: Ref, hertz: number) => new FramWay(cs, spi.at[spi.i] as Spi, hertz),
        '(int8_t clk, int8_t miso, int8_t mosi, int8_t cs)': (_m: Machine, clock: number, miso: number, mosi: number, cs: number) => new FramWay(cs, SPI_OBJECT, 1e6, { in: miso, out: mosi, clock, select: cs }),
      },
      methods: {
        'bool begin(uint8_t nAddressSizeBytes = 2)': (m: Machine, d: FramWay, wide: number) => d.begin(m, wide),
        'bool writeEnable(bool enable)': (m: Machine, d: FramWay, on: number) => (d.order(m, on ? WREN : WRDI), 1),
        'bool write8(uint32_t addr, uint8_t value)': (m: Machine, d: FramWay, at: number, value: number) => (d.save(m, at, [value]), 1),
        'bool write(uint32_t addr, any values, size_t count)': (m: Machine, d: FramWay, at: number, v: unknown, t: Type, count: number) => (d.save(m, at, bytesAt(m, v, t, count)), 1),
        'uint8_t read8(uint32_t addr)': (m: Machine, d: FramWay, at: number) => d.load(m, at, 1)[0]!,
        'bool read(uint32_t addr, any values, size_t count)': (m: Machine, d: FramWay, at: number, to: unknown, t: Type, count: number) => (putAt(m, to, t, d.load(m, at, count)), 1),
        'bool getDeviceID(uint8_t* manufacturerID, uint16_t* productID)': (m: Machine, d: FramWay, maker: Ref, product: Ref) => {
          const [who, what] = d.who(m);
          put(maker, who);
          put(product, what);
          return 1;
        },
        'uint8_t getStatusRegister()': (m: Machine, d: FramWay) => d.order(m, RDSR, 0)[1]!,
        'bool setStatusRegister(uint8_t value)': (m: Machine, d: FramWay, value: number) => (d.order(m, WRSR, value), 1),
        'void setAddressSize(uint8_t nAddressSize)': (_m: Machine, d: FramWay, wide: number) => void (d.wide = Math.min(4, Math.max(1, wide))),
        'bool enterSleep()': (m: Machine, d: FramWay) => (d.order(m, SLEEP), 1),
        'bool exitSleep()': (m: Machine, d: FramWay) => (d.order(m, RDSR, 0), 1),
      },
    },
  },
  constants: { OPCODE_WREN: WREN, OPCODE_WRDI: WRDI, OPCODE_RDSR: RDSR, OPCODE_WRSR: WRSR, OPCODE_READ: READ, OPCODE_FSTRD: 0x0b, OPCODE_WRITE: WRITE, OPCODE_RDID: RDID, OPCODE_SLEEP: SLEEP },
  needs: ['SPI.h'],
};

/**
 * Adafruit_EEPROM_I2C.h, which comes with the library for the FRAM: one byte after the other, and after each one it asks
 * until the chip answers again. A place is always two bytes, so the smallest chips are not for it.
 */
export const EEPROM_I2C: Library = {
  code: `
#define EEPROM_DEFAULT_ADDRESS (0x50)
class Adafruit_EEPROM_I2C {
public:
  Adafruit_EEPROM_I2C() { _wire = &Wire; _at = EEPROM_DEFAULT_ADDRESS; }
  bool begin(uint8_t addr = EEPROM_DEFAULT_ADDRESS, TwoWire *theWire = &Wire) {
    _at = addr;
    _wire = theWire;
    _wire->begin();
    return answers();
  }
  bool write(uint16_t addr, uint8_t value) {
    _wire->beginTransmission(_at);
    _wire->write((uint8_t)(addr >> 8));
    _wire->write((uint8_t)addr);
    _wire->write(value);
    if (_wire->endTransmission() != 0) return false;
    for (uint8_t tries = 0; tries < 100; tries++) {
      if (answers()) return true;
      delay(1);
    }
    return false;
  }
  bool write(uint16_t addr, uint8_t *buffer, uint16_t num) {
    for (uint16_t i = 0; i < num; i++) if (!write(addr + i, buffer[i])) return false;
    return true;
  }
  uint8_t read(uint16_t addr) {
    uint8_t value = 0;
    return fetch(addr, value) ? value : 0;
  }
  bool read(uint16_t addr, uint8_t *buffer, uint16_t num) {
    for (uint16_t i = 0; i < num; i++) if (!fetch(addr + i, buffer[i])) return false;
    return true;
  }
  template <class T> uint16_t writeObject(uint16_t addr, const T &value) {
    const uint8_t *from = (const uint8_t *)(const void *)&value;
    for (uint16_t i = 0; i < sizeof(value); i++) write(addr + i, from[i]);
    return sizeof(value);
  }
  template <class T> uint16_t readObject(uint16_t addr, T &value) {
    uint8_t *to = (uint8_t *)(void *)&value;
    for (uint16_t i = 0; i < sizeof(value); i++) to[i] = read(addr + i);
    return sizeof(value);
  }
private:
  TwoWire *_wire;
  uint8_t _at;
  bool answers() {
    _wire->beginTransmission(_at);
    return _wire->endTransmission() == 0;
  }
  bool fetch(uint16_t addr, uint8_t &value) {
    _wire->beginTransmission(_at);
    _wire->write((uint8_t)(addr >> 8));
    _wire->write((uint8_t)addr);
    if (_wire->endTransmission(false) != 0 || _wire->requestFrom(_at, (uint8_t)1) != 1) return false;
    value = _wire->read();
    return true;
  }
};
`,
  needs: ['Wire.h'],
};
