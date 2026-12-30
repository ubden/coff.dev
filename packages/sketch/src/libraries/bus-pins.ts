import { mode as setMode, takes, write as setPin } from '../core.ts';
import { Mcp23s17 } from '../devices/bus-pins.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { BusLink } from './bus-link.ts';
import { outputs, shift, type Spi, SPI_OBJECT } from './spi.ts';
import { TwoWire } from './wire.ts';

/** Registers of the MCP23008. */
const [DIRECTION, WATCHED, USUAL, COMPARE, SETTING, PULL_UP, FLAG, CAUGHT, PORT, LATCH] = [0, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const [OPEN_DRAIN, ACTIVE_HIGH] = [0x04, 0x02];
const NO_PIN = 255;
const [OUTPUT, INPUT_PULLUP] = [1, 2];
const [LOW, CHANGE, FALLING, RISING] = [0, 1, 2, 3];

/** The eight pins of an MCP23008. */
class Eight extends BusLink {
  constructor(first: string) {
    super('MCP23008', 0x20, first);
  }
  start(m: Machine, address: number, wire?: TwoWire): number {
    if (!this.begin(m, address, wire)) return 0;
    // Everything listens and calls nobody.
    this.send(m, DIRECTION, 255, 0, 0, 0, 0, 0, 0);
    return 1;
  }
  private known(m: Machine, pin: number): boolean {
    takes(m, 10, 1);
    if (pin >= 0 && pin < 8) return true;
    m.world.note(`mcp8 pin ${pin}`, `MCP23008 pinleri 0 ile 7 arasındadır (GP0 ile GP7), ${pin} yok.`, `The pins of the MCP23008 go from 0 to 7 (GP0 to GP7), there is no ${pin}.`);
    return false;
  }
  private one(m: Machine, place: number, pin: number, on: boolean): void {
    this.change(m, place, 1 << pin, on ? 255 : 0);
  }
  mode(m: Machine, pin: number, mode: number, old: boolean): void {
    if (!this.known(m, pin)) return;
    if (old && mode === INPUT_PULLUP) m.world.note('mcp8 pullup', 'Bu eski kütüphane INPUT_PULLUP bilmez. mcp.pinMode(pin, INPUT); ve mcp.pullUp(pin, HIGH); yaz.', 'This old library does not know INPUT_PULLUP. Write mcp.pinMode(pin, INPUT); and mcp.pullUp(pin, HIGH);');
    if (!old) this.one(m, PULL_UP, pin, mode === INPUT_PULLUP);
    this.one(m, DIRECTION, pin, mode !== OUTPUT);
  }
  pull(m: Machine, pin: number, on: number): void {
    if (this.known(m, pin)) this.one(m, PULL_UP, pin, on !== 0);
  }
  set(m: Machine, pin: number, on: number): void {
    if (!this.known(m, pin)) return;
    if ((this.byte(m, DIRECTION) >> pin) & 1 && this.begun && !this.lost) m.world.note(`mcp8 mode ${pin}`, `MCP23008'in ${pin} numaralı pini giriş olarak duruyor, bu yüzden digitalWrite bir şey yapmaz. setup içine mcp.pinMode(${pin}, OUTPUT); yaz.`, `Pin ${pin} of the MCP23008 is still an input, so digitalWrite does nothing. Write mcp.pinMode(${pin}, OUTPUT); in setup.`);
    this.one(m, LATCH, pin, on !== 0);
  }
  get = (m: Machine, pin: number): number => (this.known(m, pin) ? (this.byte(m, PORT, 255) >> pin) & 1 : 0);
  watch(m: Machine, pin: number, mode: number): void {
    if (!this.known(m, pin)) return;
    if (mode === FALLING || mode === RISING) m.world.note('mcp8 edge', 'MCP23008 FALLING ve RISING bilmez. CHANGE her değişimde, LOW pin 0 olduğu sürece haber verir.', 'The MCP23008 does not know FALLING and RISING. CHANGE calls at each change, LOW as long as the pin is 0.');
    // CHANGE compares with the last look, everything else with a fixed level.
    this.one(m, COMPARE, pin, mode !== CHANGE);
    this.one(m, USUAL, pin, mode === LOW);
    this.one(m, WATCHED, pin, true);
  }
  ignore(m: Machine, pin: number): void {
    if (this.known(m, pin)) this.one(m, WATCHED, pin, false);
  }
  caller(m: Machine): number {
    const flags = this.byte(m, FLAG);
    for (let pin = 0; pin < 8; pin++) if ((flags >> pin) & 1) return pin;
    return NO_PIN;
  }
}
const eight: Functions = {
  'uint8_t digitalRead(uint8_t pin)': (m: Machine, c: Eight, pin: number) => c.get(m, pin),
  'void digitalWrite(uint8_t pin, uint8_t level)': (m: Machine, c: Eight, pin: number, on: number) => c.set(m, pin, on),
};
/** Belongs to the header Adafruit_MCP23X08.h. Its brother with SPI, the MCP23S08, is left out. */
export const MCP23X08: Library = {
  classes: {
    Adafruit_MCP23X08: {
      make: { '()': () => new Eight('begin_I2C();') },
      methods: {
        ...eight,
        'bool begin_I2C(uint8_t address = 32)': (m: Machine, c: Eight, address: number) => c.start(m, address),
        'bool begin_I2C(uint8_t address, TwoWire wire)': (m: Machine, c: Eight, address: number, wire: TwoWire) => c.start(m, address, wire),
        'void pinMode(uint8_t pin, uint8_t mode)': (m: Machine, c: Eight, pin: number, mode: number) => c.mode(m, pin, mode, false),
        'uint8_t readGPIO(uint8_t port = 0)': (m: Machine, c: Eight) => c.byte(m, PORT, 255),
        'void writeGPIO(uint8_t levels, uint8_t port = 0)': (m: Machine, c: Eight, v: number) => void c.send(m, PORT, v),
        'void enableAddrPins()': () => 0,
        'void setupInterrupts(bool mirror, bool openDrain, uint8_t level)': (m: Machine, c: Eight, _mirror: number, open: number, high: number) => void c.change(m, SETTING, OPEN_DRAIN | ACTIVE_HIGH, (open ? OPEN_DRAIN : 0) | (high ? ACTIVE_HIGH : 0)),
        'void setupInterruptPin(uint8_t pin, uint8_t mode = 1)': (m: Machine, c: Eight, pin: number, mode: number) => c.watch(m, pin, mode),
        'void disableInterruptPin(uint8_t pin)': (m: Machine, c: Eight, pin: number) => c.ignore(m, pin),
        'void clearInterrupts()': (m: Machine, c: Eight) => void c.byte(m, CAUGHT),
        'uint8_t getLastInterruptPin()': (m: Machine, c: Eight) => c.caller(m),
        'uint16_t getCapturedInterrupt()': (m: Machine, c: Eight) => c.byte(m, CAUGHT),
      },
    },
  },
  constants: { MCP23XXX_ADDR: 0x20, MCP23XXX_INT_ERR: NO_PIN },
  needs: ['Wire.h'],
};
/** Belongs to the header Adafruit_MCP23008.h, the older library. */
export const MCP23008: Library = {
  classes: {
    Adafruit_MCP23008: {
      make: { '()': () => new Eight('begin();') },
      methods: {
        ...eight,
        // Older versions want the number that the legs make, from 0 to 7. Newer ones also take the whole address.
        'bool begin(uint8_t address = 32)': (m: Machine, c: Eight, address: number) => c.start(m, address < 8 ? 0x20 + address : address),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, c: Eight, address: number, wire: TwoWire) => c.start(m, address < 8 ? 0x20 + address : address, wire),
        'bool pinMode(uint8_t pin, uint8_t mode)': (m: Machine, c: Eight, pin: number, mode: number) => (c.mode(m, pin, mode, true), Number(!c.lost)),
        'bool pullUp(uint8_t pin, uint8_t on)': (m: Machine, c: Eight, pin: number, on: number) => (c.pull(m, pin, on), Number(!c.lost)),
        'uint8_t readGPIO()': (m: Machine, c: Eight) => c.byte(m, PORT, 255),
        'bool writeGPIO(uint8_t levels)': (m: Machine, c: Eight, v: number) => Number(!c.send(m, PORT, v)),
      },
    },
  },
  constants: { MCP23008_ADDRESS: 0x20 },
  needs: ['Wire.h'],
};

/** Looks like I2C to a library, but goes over SPI: the first byte carries the number of the chip and whether to read. */
class SpiLines extends TwoWire {
  private readonly select: number;
  private readonly spi: Spi | undefined;
  private readonly pins: { clock: number; in: number; out: number } | undefined;
  constructor(select: number, spi: Spi | undefined, pins?: { clock: number; in: number; out: number }) {
    super(9);
    this.select = select;
    this.spi = spi;
    this.pins = pins;
  }
  override begin(m: Machine): void {
    this.of(m).begun = true;
    outputs(m, this.select, this.pins?.clock, this.pins?.out);
    if (this.spi && !this.spi.of(m).begun) this.spi.begin(m);
  }
  private swap(m: Machine, bytes: number[]): number[] {
    const { spi, pins, select } = this;
    if (pins) return shift(m, { ...pins, select }, bytes, 1e5);
    spi!.speed(m, 1e6);
    return spi!.swap(m, bytes, select);
  }
  override send(m: Machine, number: number, bytes: readonly number[]): 0 {
    if (bytes.length) this.swap(m, [0x40 | (number << 1), ...bytes]);
    // Nobody can say over SPI whether somebody listened.
    return 0;
  }
  override read(m: Machine, number: number, register: number, count: number): number[] {
    return this.swap(m, [0x41 | (number << 1), register, ...new Array<number>(count).fill(0)]).slice(2);
  }
}
/** What the class Adafruit_MCP23X17 needs to have for that: a start with a number and the wires. */
interface Startable {
  begin(m: Machine, address: number, wire?: TwoWire): number;
}
const spiOf = new WeakMap<object, SpiLines>();
const over = (m: Machine, c: Startable, number: number, lines: SpiLines): number => {
  spiOf.set(c, lines);
  c.begin(m, number, lines);
  const { sck } = SPI_OBJECT.of(m).pins;
  if (sck !== undefined && m.world.bus.at(sck).length && !m.world.bus.at(sck).some((x) => x.device instanceof Mcp23s17)) m.world.note('mcp spi', 'mcp.begin_SPI(…) yalnız MCP23S17 ile çalışır. MCP23017 için mcp.begin_I2C(); yaz.', 'mcp.begin_SPI(…) only works with an MCP23S17. Write mcp.begin_I2C(); for an MCP23017.');
  return 1;
};
const BOTH_SETTINGS = 0x0a;
/** Functions for the class Adafruit_MCP23X17 of the header Adafruit_MCP23X17.h, for the MCP23S17 with SPI. */
export const SPI_BEGIN: Functions = {
  'bool begin_SPI(uint8_t select)': (m: Machine, c: Startable, select: number) => over(m, c, 0, new SpiLines(select, SPI_OBJECT)),
  'bool begin_SPI(uint8_t select, SPIClass* spi, uint8_t number = 0)': (m: Machine, c: Startable, select: number, spi: Ref, number: number) => over(m, c, number, new SpiLines(select, spi.at[spi.i] as Spi)),
  'bool begin_SPI(int8_t select, int8_t sck, int8_t miso, int8_t mosi, uint8_t number = 0)': (m: Machine, c: Startable, select: number, clock: number, miso: number, mosi: number, number: number) => over(m, c, number, new SpiLines(select, undefined, { clock, in: miso, out: mosi })),
  // Before this each MCP23S17 answers to the number 0. With I2C the legs always count.
  'void enableAddrPins()': (m: Machine, c: Startable) => {
    const lines = spiOf.get(c);
    if (lines) lines.send(m, 0, [BOTH_SETTINGS, (lines.read(m, 0, BOTH_SETTINGS, 1)[0] ?? 0) | 8]);
  },
};

/** A multiplexer. It keeps in mind which pairs are open, so that it need not ask. */
class Switch extends BusLink {
  mask = 0;
  reset = -1;
  constructor(address: number, first: string, wire?: TwoWire) {
    super('TCA9548A', address, first, wire);
  }
  put(m: Machine, mask: number): number {
    this.mask = mask & 255;
    return Number(!this.send(m, this.mask));
  }
  /** Channels go from 0 to 7. */
  known(m: Machine, channel: number): boolean {
    if (channel >= 0 && channel < 8) return true;
    m.world.note('tca channel', `TCA9548A kanalları 0 ile 7 arasındadır, ${channel} yok.`, `The channels of the TCA9548A go from 0 to 7, there is no ${channel}.`);
    return false;
  }
  open = (m: Machine, channel: number): number => (this.known(m, channel) ? this.put(m, this.mask | (1 << channel)) : 0);
  close = (m: Machine, channel: number): number => (this.known(m, channel) ? this.put(m, this.mask & ~(1 << channel)) : 0);
  only = (m: Machine, channel: number): number => (this.known(m, channel) ? this.put(m, 1 << channel) : 0);
  answers = (m: Machine, address: number): boolean => this.wires(m).send(m, address, []) === 0;
}
/** Belongs to the header TCA9548A.h. */
export const TCA9548A: Library = {
  classes: {
    TCA9548A: {
      make: { '(uint8_t address = 0x70)': (_m: Machine, address: number) => new Switch(address, 'begin(Wire);') },
      methods: {
        'void begin()': (m: Machine, d: Switch) => void d.begin(m),
        'void begin(TwoWire wire)': (m: Machine, d: Switch, wire: TwoWire) => void d.begin(m, d.address, wire),
        'void openChannel(uint8_t channel)': (m: Machine, d: Switch, channel: number) => void d.open(m, channel),
        'void closeChannel(uint8_t channel)': (m: Machine, d: Switch, channel: number) => void d.close(m, channel),
        'void writeRegister(uint8_t value)': (m: Machine, d: Switch, value: number) => void d.put(m, value),
        'uint8_t readRegister()': (m: Machine, d: Switch) => d.ask(m, 1)[0]!,
        'void closeAll()': (m: Machine, d: Switch) => void d.put(m, 0),
        'void openAll()': (m: Machine, d: Switch) => void d.put(m, 255),
      },
    },
  },
  constants: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`TCA_CHANNEL_${i}`, 1 << i])),
  needs: ['Wire.h'],
};
/** Belongs to the header TCA9548.h. Its brothers PCA9546 and the like are left out. */
export const TCA9548: Library = {
  classes: {
    TCA9548: {
      make: {
        '(uint8_t address)': (_m: Machine, address: number) => new Switch(address, 'begin();'),
        '(uint8_t address, TwoWire* wire)': (_m: Machine, address: number, wire: Ref) => new Switch(address, 'begin();', wire.at[wire.i] as TwoWire),
      },
      methods: {
        // It leaves the wires to the program.
        'bool begin(uint8_t mask = 0)': (m: Machine, d: Switch, mask: number) => (d.meet(m) ? d.put(m, mask) : 0),
        'bool isConnected()': (m: Machine, d: Switch) => Number(d.answers(m, d.address)),
        'bool isConnected(uint8_t address)': (m: Machine, d: Switch, address: number) => Number(d.answers(m, address)),
        'bool isConnected(uint8_t address, uint8_t channel)': (m: Machine, d: Switch, address: number, channel: number) => (d.only(m, channel), Number(d.answers(m, address))),
        'uint8_t find(uint8_t address)': (m: Machine, d: Switch, address: number) => {
          let found = 0;
          const before = d.mask;
          for (let i = 0; i < 8; i++) if (d.only(m, i) && d.answers(m, address)) found |= 1 << i;
          d.put(m, before);
          return found;
        },
        'uint8_t channelCount()': () => 8,
        'bool enableChannel(uint8_t channel)': (m: Machine, d: Switch, channel: number) => d.open(m, channel),
        'bool disableChannel(uint8_t channel)': (m: Machine, d: Switch, channel: number) => d.close(m, channel),
        'bool selectChannel(uint8_t channel)': (m: Machine, d: Switch, channel: number) => d.only(m, channel),
        'bool isEnabled(uint8_t channel)': (_m: Machine, d: Switch, channel: number) => (d.mask >> channel) & 1,
        'bool disableAllChannels()': (m: Machine, d: Switch) => d.put(m, 0),
        'bool setChannelMask(uint8_t mask)': (m: Machine, d: Switch, mask: number) => d.put(m, mask),
        'uint8_t getChannelMask()': (_m: Machine, d: Switch) => d.mask,
        'void setResetPin(uint8_t pin)': (m: Machine, d: Switch, pin: number) => {
          d.reset = pin;
          outputs(m, pin);
        },
        'void reset()': (m: Machine, d: Switch) => {
          if (d.reset < 0) return;
          setMode(m, d.reset, 'out');
          setPin(m, d.reset, 0);
          m.time += 1;
          setPin(m, d.reset, 1);
          d.mask = 0;
        },
        'void setForced(bool forced = false)': () => 0,
        'bool getForced()': () => 1,
        'int getError()': (_m: Machine, d: Switch) => (d.lost ? -10 : 0),
      },
    },
  },
  code: 'const char TCA9548_LIB_VERSION[] = "0.3.2";',
  constants: { TCA9548_OK: 0, TCA9548_ERROR_I2C: -10, TCA9548_ERROR_CHANNEL: -20 },
  needs: ['Wire.h'],
};
/** Belongs to the header SparkFun_I2C_Mux_Arduino_Library.h. */
export const QWIICMUX: Library = {
  classes: {
    QWIICMUX: {
      make: { '()': () => new Switch(0x70, 'begin();') },
      methods: {
        'bool begin(uint8_t address = 0x70)': (m: Machine, d: Switch, address: number) => ((d.address = address), Number(d.meet(m))),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, d: Switch, address: number, wire: TwoWire) => Number(d.begin(m, address, wire)),
        'bool isConnected()': (m: Machine, d: Switch) => Number(d.answers(m, d.address)),
        // A number above 7 closes all of them.
        'bool setPort(uint8_t port)': (m: Machine, d: Switch, port: number) => d.put(m, port > 7 ? 0 : 1 << port),
        'bool setPortState(uint8_t bits)': (m: Machine, d: Switch, bits: number) => d.put(m, bits),
        'uint8_t getPort()': (m: Machine, d: Switch) => {
          const [bits] = d.ask(m, 1) as [number];
          return bits ? 31 - Math.clz32(bits & -bits) : 255;
        },
        'uint8_t getPortState()': (m: Machine, d: Switch) => d.ask(m, 1)[0]!,
        'bool enablePort(uint8_t port)': (m: Machine, d: Switch, port: number) => Number(!d.send(m, d.ask(m, 1)[0]! | (1 << Math.min(port, 7)))),
        'bool disablePort(uint8_t port)': (m: Machine, d: Switch, port: number) => Number(!d.send(m, d.ask(m, 1)[0]! & ~(1 << Math.min(port, 7)))),
      },
    },
  },
  constants: { QWIIC_MUX_DEFAULT_ADDRESS: 0x70 },
  needs: ['Wire.h'],
};
