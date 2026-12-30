import { takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { SPI_BEGIN } from './bus-pins.ts';
import { usualWire } from './tools-help.ts';
import type { TwoWire } from './wire.ts';

/** Registers of the MCP23017 for the pins A. Those for the pins B come one place later. */
const [DIRECTION, WATCHED, USUAL, COMPARE, SETTING, PULL_UP, FLAG, CAUGHT, PORT, LATCH] = [0x00, 0x04, 0x06, 0x08, 0x0a, 0x0c, 0x0e, 0x10, 0x12, 0x14] as const;
const [MIRROR, OPEN_DRAIN, ACTIVE_HIGH] = [0x40, 0x04, 0x02];
/** What a program gets when it asks for the pin that called and there is none. */
const NO_PIN = 255;
const [INPUT, OUTPUT, INPUT_PULLUP] = [0, 1, 2];
const [LOW, CHANGE, FALLING, RISING] = [0, 1, 2, 3];

/** A chip on I2C that a library talks to. */
class Chip {
  protected address: number;
  protected wire: TwoWire | undefined;
  constructor(address: number, wire?: TwoWire) {
    this.address = address;
    this.wire = wire;
  }
  /** Most libraries start the wires themselves. A program that has done so keeps its pins. */
  protected start(m: Machine, address: number, wire?: TwoWire): boolean {
    this.address = address;
    this.wire = wire ?? this.wire ?? usualWire(m);
    if (!this.wire.of(m).begun) this.wire.begin(m);
    return this.wire.send(m, address, []) === 0;
  }
  protected lines = (m: Machine): TwoWire => (this.wire ??= usualWire(m));
}

/** Both libraries for the MCP23017 with their sixteen pins from 0 to 15. */
class MorePins extends Chip {
  private ready = new WeakSet<Machine>();
  constructor() {
    super(0x20);
  }

  begin(m: Machine, address: number, wire?: TwoWire): number {
    const there = this.start(m, address, wire);
    this.ready.add(m);
    if (!there) {
      // Asking for a register lets the wires say what is wrong with them.
      this.read(m, DIRECTION);
      return 0;
    }
    this.write(m, DIRECTION, 255, 255);
    this.write(m, PULL_UP, 0, 0);
    return 1;
  }

  read(m: Machine, place: number): number {
    if (!this.ready.has(m)) {
      m.world.note('mcp begin', 'mcp.begin_I2C(); (eski kütüphanede mcp.begin();) yazılmadığı için MCP23017 ile konuşulamıyor.', 'The program cannot talk to the MCP23017 because mcp.begin_I2C(); is missing (mcp.begin(); in the old library).');
      return 255;
    }
    return this.lines(m).read(m, this.address, place, 1)[0] ?? 255;
  }
  write(m: Machine, place: number, ...bytes: number[]): void {
    if (this.ready.has(m)) this.lines(m).send(m, this.address, [place, ...bytes]);
    else this.read(m, place);
  }
  /** Changes the bit of one pin and leaves the others. */
  private bit(m: Machine, place: number, pin: number, on: boolean, from = place): void {
    const side = pin >> 3;
    const mask = 1 << (pin & 7);
    const before = this.read(m, from + side);
    this.write(m, place + side, on ? before | mask : before & ~mask);
  }
  private known(m: Machine, pin: number): boolean {
    takes(m, 10, 1);
    if (pin >= 0 && pin < 16) return true;
    m.world.note(`mcp pin ${pin}`, `MCP23017 pinleri 0 ile 15 arasındadır (GPA0 = 0, GPB0 = 8), ${pin} yok.`, `The pins of the MCP23017 go from 0 to 15 (GPA0 = 0, GPB0 = 8), there is no ${pin}.`);
    return false;
  }

  mode(m: Machine, pin: number, mode: number, old = false): void {
    if (!this.known(m, pin)) return;
    if (old && mode === INPUT_PULLUP) m.world.note('mcp pullup', 'Bu eski kütüphane INPUT_PULLUP bilmez. mcp.pinMode(pin, INPUT); ve mcp.pullUp(pin, HIGH); yaz.', 'This old library does not know INPUT_PULLUP. Write mcp.pinMode(pin, INPUT); and mcp.pullUp(pin, HIGH);');
    if (mode !== OUTPUT && (pin & 7) === 7) m.world.note('mcp seven', `Üretici GPA7 ve GPB7 pinlerini yalnız çıkış olarak kullanmayı söylüyor, burada ${pin} numaralı pin giriş oldu.`, `The maker says to use GPA7 and GPB7 only as outputs, but pin ${pin} is an input here.`);
    this.bit(m, DIRECTION, pin, mode === INPUT || (!old && mode === INPUT_PULLUP));
    if (!old) this.bit(m, PULL_UP, pin, mode === INPUT_PULLUP);
  }
  pullUp(m: Machine, pin: number, on: number): void {
    if (this.known(m, pin)) this.bit(m, PULL_UP, pin, on !== 0);
  }
  set(m: Machine, pin: number, on: number): void {
    if (this.known(m, pin)) this.bit(m, PORT, pin, on !== 0, LATCH);
  }
  get = (m: Machine, pin: number): number => (this.known(m, pin) ? (this.read(m, PORT + (pin >> 3)) >> (pin & 7)) & 1 : 0);

  /** Sixteen pins as one number, those of A in the lower half. */
  both(m: Machine, place: number): number {
    const [a = 255, b = 255] = this.ready.has(m) ? this.lines(m).read(m, this.address, place, 2) : [this.read(m, place)];
    return a | (b << 8);
  }
  setup(m: Machine, mirror: number, open: number, high: number): void {
    const before = this.read(m, SETTING) & ~(MIRROR | OPEN_DRAIN | ACTIVE_HIGH);
    this.write(m, SETTING, before | (mirror ? MIRROR : 0) | (open ? OPEN_DRAIN : 0) | (high ? ACTIVE_HIGH : 0));
  }
  watch(m: Machine, pin: number, mode: number): void {
    if (!this.known(m, pin)) return;
    if (mode === FALLING || mode === RISING) m.world.note('mcp edge', 'MCP23017 FALLING ve RISING bilmez. CHANGE her değişimde, LOW pin 0 olduğu sürece haber verir.', 'The MCP23017 does not know FALLING and RISING. CHANGE calls at each change, LOW as long as the pin is 0.');
    // CHANGE compares with the last look, everything else with a fixed level.
    this.bit(m, COMPARE, pin, mode !== CHANGE);
    this.bit(m, USUAL, pin, mode === LOW);
    this.bit(m, WATCHED, pin, true);
  }
  ignore(m: Machine, pin: number): void {
    if (this.known(m, pin)) this.bit(m, WATCHED, pin, false);
  }
  caller(m: Machine): number {
    const flags = this.both(m, FLAG);
    for (let pin = 0; pin < 16; pin++) if ((flags >> pin) & 1) return pin;
    return NO_PIN;
  }
  /** The level of the pin that called, as it was at that moment. */
  callerLevel(m: Machine): number {
    const pin = this.caller(m);
    return pin === NO_PIN ? NO_PIN : (this.read(m, CAUGHT + (pin >> 3)) >> (pin & 7)) & 1;
  }
}

const shared: Functions = {
  'uint8_t digitalRead(uint8_t pin)': (m: Machine, c: MorePins, pin: number) => c.get(m, pin),
  'void digitalWrite(uint8_t pin, uint8_t level)': (m: Machine, c: MorePins, pin: number, on: number) => c.set(m, pin, on),
  'uint16_t readGPIOAB()': (m: Machine, c: MorePins) => c.both(m, PORT),
  'void writeGPIOAB(uint16_t levels)': (m: Machine, c: MorePins, v: number) => c.write(m, PORT, v & 255, v >> 8),
  'void setupInterrupts(uint8_t mirror, uint8_t openDrain, uint8_t level)': (m: Machine, c: MorePins, mirror: number, open: number, high: number) => c.setup(m, mirror, open, high),
  'uint8_t getLastInterruptPin()': (m: Machine, c: MorePins) => c.caller(m),
};
const makeOne = { '()': () => new MorePins() };

const NEW: LibClass = {
  make: makeOne,
  methods: {
    ...shared,
    'bool begin_I2C(uint8_t address = 32)': (m: Machine, c: MorePins, address: number) => c.begin(m, address),
    'bool begin_I2C(uint8_t address, TwoWire wire)': (m: Machine, c: MorePins, address: number, wire: TwoWire) => c.begin(m, address, wire),
    'void pinMode(uint8_t pin, uint8_t mode)': (m: Machine, c: MorePins, pin: number, mode: number) => c.mode(m, pin, mode),
    'uint8_t readGPIO(uint8_t port = 0)': (m: Machine, c: MorePins, port: number) => c.read(m, PORT + (port & 1)),
    'void writeGPIO(uint8_t levels, uint8_t port = 0)': (m: Machine, c: MorePins, v: number, port: number) => c.write(m, PORT + (port & 1), v),
    'uint8_t readGPIOA()': (m: Machine, c: MorePins) => c.read(m, PORT),
    'uint8_t readGPIOB()': (m: Machine, c: MorePins) => c.read(m, PORT + 1),
    'void writeGPIOA(uint8_t levels)': (m: Machine, c: MorePins, v: number) => c.write(m, PORT, v),
    'void writeGPIOB(uint8_t levels)': (m: Machine, c: MorePins, v: number) => c.write(m, PORT + 1, v),
    // The legs for the address always count in the MCP23017, only its brother with SPI has to be told.
    'void enableAddrPins()': () => 0,
    ...SPI_BEGIN,
    'void setupInterruptPin(uint8_t pin, uint8_t mode = 1)': (m: Machine, c: MorePins, pin: number, mode: number) => c.watch(m, pin, mode),
    'void disableInterruptPin(uint8_t pin)': (m: Machine, c: MorePins, pin: number) => c.ignore(m, pin),
    'void clearInterrupts()': (m: Machine, c: MorePins) => void c.both(m, CAUGHT),
    'uint16_t getCapturedInterrupt()': (m: Machine, c: MorePins) => c.both(m, CAUGHT),
  },
};
const OLD: LibClass = {
  make: makeOne,
  methods: {
    ...shared,
    'void begin(TwoWire wire)': (m: Machine, c: MorePins, wire: TwoWire) => void c.begin(m, 0x20, wire),
    // It wants the number that the legs make, from 0 to 7. Later versions also take the whole address.
    'void begin(uint8_t address = 0)': (m: Machine, c: MorePins, address: number) => void c.begin(m, 0x20 | (address & 7)),
    'void begin(uint8_t address, TwoWire wire)': (m: Machine, c: MorePins, address: number, wire: TwoWire) => void c.begin(m, 0x20 | (address & 7), wire),
    'void pinMode(uint8_t pin, uint8_t mode)': (m: Machine, c: MorePins, pin: number, mode: number) => c.mode(m, pin, mode, true),
    'void pullUp(uint8_t pin, uint8_t on)': (m: Machine, c: MorePins, pin: number, on: number) => c.pullUp(m, pin, on),
    'uint8_t readGPIO(uint8_t port)': (m: Machine, c: MorePins, port: number) => c.read(m, PORT + (port & 1)),
    'void setupInterruptPin(uint8_t pin, uint8_t mode)': (m: Machine, c: MorePins, pin: number, mode: number) => c.watch(m, pin, mode),
    'uint8_t getLastInterruptPinValue()': (m: Machine, c: MorePins) => c.callerLevel(m),
  },
};

export const MCP23X17: Library = { classes: { Adafruit_MCP23X17: NEW }, constants: { MCP23XXX_ADDR: 0x20, MCP23XXX_INT_ERR: NO_PIN }, needs: ['Wire.h', 'SPI.h'] };
export const MCP23017: Library = { classes: { Adafruit_MCP23017: OLD }, constants: { MCP23017_ADDRESS: 0x20, MCP23017_INT_ERR: NO_PIN }, needs: ['Wire.h'] };

/** The eight pins of a PCF8574. Two libraries share the name PCF8574.h, and their functions live together here. */
class EightPins extends Chip {
  /** The byte that was sent last. A 1 lets the pin go, so that it can listen. */
  private out = 255;
  private in = 255;
  private error = 0;
  private mask = 255;
  /** Pins that the program has set up by `pinMode`, which only one of the two libraries has. */
  private inputs = 0;
  private outputs = 0;
  readonly pins: [sda: number, scl: number] | undefined;

  constructor(address: number, wire?: TwoWire, pins?: [sda: number, scl: number]) {
    super(address, wire);
    this.pins = pins;
  }

  /** `value`: what it sends first. */
  begin(m: Machine, value: number): number {
    if (this.inputs | this.outputs) {
      const wire = this.lines(m);
      if (!wire.of(m).begun) wire.begin(m, ...(this.pins ?? []));
      this.write(m, this.out | this.inputs);
      return Number(this.error === 0);
    }
    if (!this.lines(m).of(m).begun && this.pins) this.lines(m).begin(m, ...this.pins);
    this.write(m, value);
    return Number(this.error === 0);
  }
  /** One of the libraries starts by itself and gives an answer. */
  beginAt(m: Machine, address: number, wire?: TwoWire): number {
    const there = this.start(m, address, wire);
    if (there) this.write(m, 255);
    else this.read(m);
    return Number(there);
  }
  there = (m: Machine): number => Number(this.lines(m).send(m, this.address, []) === 0);

  write(m: Machine, value: number): void {
    this.out = value & 255;
    this.error = this.lines(m).send(m, this.address, [this.out]);
  }
  read(m: Machine): number {
    const [byte] = this.lines(m).ask(m, this.address, 1);
    this.error = byte === undefined ? 2 : 0;
    return (this.in = byte ?? this.in);
  }
  private known(m: Machine, pin: number): boolean {
    takes(m, 10, 1);
    if (pin >= 0 && pin < 8) return true;
    m.world.note(`pcf pin ${pin}`, `PCF8574 pinleri 0 ile 7 arasındadır, ${pin} yok.`, `The pins of the PCF8574 go from 0 to 7, there is no ${pin}.`);
    return false;
  }
  get = (m: Machine, pin: number): number => (this.known(m, pin) ? (this.read(m) >> pin) & 1 : 0);
  set(m: Machine, pin: number, on: number): void {
    if (this.known(m, pin)) this.write(m, on ? this.out | (1 << pin) : this.out & ~(1 << pin));
  }
  mode(m: Machine, pin: number, mode: number, first: number): void {
    if (!this.known(m, pin)) return;
    const bit = 1 << pin;
    if (mode === OUTPUT) [this.outputs, this.inputs] = [this.outputs | bit, this.inputs & ~bit];
    else [this.outputs, this.inputs] = [this.outputs & ~bit, this.inputs | bit];
    this.out = mode !== OUTPUT || first ? this.out | bit : this.out & ~bit;
  }

  get last(): number {
    return this.in;
  }
  get sent(): number {
    return this.out;
  }
  /** Gives the answer of the last message once. */
  fault(): number {
    const { error } = this;
    this.error = 0;
    return error;
  }
  get place(): number {
    return this.address;
  }
  move(m: Machine, address: number): number {
    if (address < 0x20 || (address > 0x27 && address < 0x38) || address > 0x3f) return 0;
    this.address = address;
    return this.there(m);
  }
  get buttons(): number {
    return this.mask;
  }
  set buttons(mask: number) {
    this.mask = mask & 255;
  }
  /** Lets the pins with buttons go for a moment, so that they can be read, and sets them again. */
  press(m: Machine, mask: number): number {
    const before = this.out;
    this.write(m, mask | before);
    const value = this.read(m);
    this.write(m, before);
    return value;
  }
}

const turned = (v: number, by: number): number => ((v << (by & 7)) | (v >> (8 - (by & 7)))) & 255;
const reversed = (v: number): number => [0, 1, 2, 3, 4, 5, 6, 7].reduce((sum, i) => sum | (((v >> i) & 1) << (7 - i)), 0);
const send = (change: (now: number, by: number) => number) => (m: Machine, c: EightPins, by = 1) => c.write(m, change(c.sent, by));

const EIGHT: LibClass = {
  make: {
    '(uint8_t address = 32)': (_m: Machine, address: number) => new EightPins(address),
    '(uint8_t address, TwoWire wire)': (_m: Machine, address: number, wire: TwoWire) => new EightPins(address, wire),
    '(TwoWire wire, uint8_t address)': (_m: Machine, wire: TwoWire, address: number) => new EightPins(address, wire),
    '(uint8_t address, int sda, int scl)': (_m: Machine, address: number, sda: number, scl: number) => new EightPins(address, undefined, [sda, scl]),
  },
  methods: {
    'bool begin(uint8_t value = 255)': (m: Machine, c: EightPins, value: number) => c.begin(m, value),
    'bool isConnected()': (m: Machine, c: EightPins) => c.there(m),
    'bool setAddress(uint8_t address)': (m: Machine, c: EightPins, address: number) => c.move(m, address),
    'uint8_t getAddress()': (_m: Machine, c: EightPins) => c.place,
    'uint8_t read8()': (m: Machine, c: EightPins) => c.read(m),
    'uint8_t read(uint8_t pin)': (m: Machine, c: EightPins, pin: number) => c.get(m, pin),
    'uint8_t value()': (_m: Machine, c: EightPins) => c.last,
    'void write8(uint8_t value)': (m: Machine, c: EightPins, value: number) => c.write(m, value),
    'void write(uint8_t pin, uint8_t level)': (m: Machine, c: EightPins, pin: number, on: number) => c.set(m, pin, on),
    'uint8_t valueOut()': (_m: Machine, c: EightPins) => c.sent,
    'void toggle(uint8_t pin)': (m: Machine, c: EightPins, pin: number) => c.set(m, pin, Number(!((c.sent >> pin) & 1))),
    'void toggleMask(uint8_t mask = 255)': (m: Machine, c: EightPins, mask: number) => c.write(m, c.sent ^ mask),
    'void shiftRight(uint8_t by = 1)': send((v, by) => v >> by),
    'void shiftLeft(uint8_t by = 1)': send((v, by) => v << by),
    'void rotateRight(uint8_t by = 1)': send((v, by) => turned(v, 8 - (by & 7))),
    'void rotateLeft(uint8_t by = 1)': send(turned),
    'void reverse()': send(reversed),
    'void select(uint8_t pin)': (m: Machine, c: EightPins, pin: number) => c.write(m, pin < 8 ? 1 << pin : 0),
    'void selectN(uint8_t pin)': (m: Machine, c: EightPins, pin: number) => c.write(m, pin < 8 ? (2 << pin) - 1 : 255),
    'void selectNone()': (m: Machine, c: EightPins) => c.write(m, 0),
    'void selectAll()': (m: Machine, c: EightPins) => c.write(m, 255),
    'uint8_t readButton8()': (m: Machine, c: EightPins) => c.press(m, c.buttons),
    'uint8_t readButton8(uint8_t mask)': (m: Machine, c: EightPins, mask: number) => c.press(m, mask),
    'uint8_t readButton(uint8_t pin)': (m: Machine, c: EightPins, pin: number) => (pin > 7 ? 0 : (c.press(m, 1 << pin) >> pin) & 1),
    'void setButtonMask(uint8_t mask)': (_m: Machine, c: EightPins, mask: number) => void (c.buttons = mask),
    'uint8_t getButtonMask()': (_m: Machine, c: EightPins) => c.buttons,
    'int lastError()': (_m: Machine, c: EightPins) => c.fault(),
    // From here on the functions of the other library.
    'void pinMode(uint8_t pin, uint8_t mode, uint8_t first = 1)': (m: Machine, c: EightPins, pin: number, mode: number, first: number) => c.mode(m, pin, mode, first),
    'uint8_t digitalRead(uint8_t pin)': (m: Machine, c: EightPins, pin: number) => c.get(m, pin),
    'bool digitalWrite(uint8_t pin, uint8_t level)': (m: Machine, c: EightPins, pin: number, on: number) => (c.set(m, pin, on), 1),
    'DigitalInput digitalReadAll()': (m: Machine, c: EightPins) => {
      const all = c.read(m);
      return [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (all >> i) & 1);
    },
    'bool digitalWriteAll(DigitalInput levels)': (m: Machine, c: EightPins, levels: number[]) => (c.write(m, levels.reduce((sum, on, i) => sum | (on ? 1 << i : 0), 0)), 1),
  },
};

export const PCF8574: Library = {
  classes: { PCF8574: EIGHT },
  code: 'const char PCF8574_LIB_VERSION[] = "0.4.6"; struct DigitalInput { uint8_t p0; uint8_t p1; uint8_t p2; uint8_t p3; uint8_t p4; uint8_t p5; uint8_t p6; uint8_t p7; };',
  constants: { ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((i) => [`P${i}`, i])), PCF8574_OK: 0, PCF8574_PIN_ERROR: 0x81, PCF8574_I2C_ERROR: 0x82 },
  needs: ['Wire.h'],
};

export const ADAFRUIT_PCF8574: Library = {
  classes: {
    Adafruit_PCF8574: {
      make: { '()': () => new EightPins(0x20) },
      methods: {
        'bool begin(uint8_t address = 32)': (m: Machine, c: EightPins, address: number) => c.beginAt(m, address),
        'bool begin(uint8_t address, TwoWire wire)': (m: Machine, c: EightPins, address: number, wire: TwoWire) => c.beginAt(m, address, wire),
        // INPUT_PULLUP and INPUT both let the pin go: the weak plus is always there.
        'bool pinMode(uint8_t pin, uint8_t mode)': (m: Machine, c: EightPins, pin: number, mode: number) => (c.set(m, pin, Number(mode !== OUTPUT)), 1),
        'bool digitalWrite(uint8_t pin, bool level)': (m: Machine, c: EightPins, pin: number, on: number) => (c.set(m, pin, on), 1),
        'bool digitalRead(uint8_t pin)': (m: Machine, c: EightPins, pin: number) => c.get(m, pin),
        'bool digitalWriteByte(uint8_t levels)': (m: Machine, c: EightPins, v: number) => (c.write(m, v), 1),
        'uint8_t digitalReadByte()': (m: Machine, c: EightPins) => c.read(m),
      },
    },
  },
  constants: { PCF8574_I2CADDR_DEFAULT: 0x20 },
  needs: ['Wire.h'],
};
