import { trimOf, type Trim } from '../../devices/climate-bosch.ts';
import { Dht } from '../../devices/climate-dht.ts';
import { unheard } from '../../devices/own.ts';
import { shine } from '../../libraries/lights-neopixel.ts';
import { core } from '../modules/board.ts';
import { andThen, Later, wait, type Steps } from '../later.ts';
import { computer, data, field, float, func, int, kind, room, type Table } from '../native.ts';
import { cut, steps } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { ATTRIBUTE_ERROR, bare, Class, Float, hinted, INDEX_ERROR, Instance, isInt, made, NOT_IMPLEMENTED_ERROR, raise, Raised, RUNTIME_ERROR, Slice, Tuple, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { i2cPort, SPI_PINS, spiPort, type I2cPort, type SpiPort } from './buses.ts';
import { LATE } from './clock.ts';
import { lineAt, type Line } from './pins.ts';

/**
 * Blinka: the modules of CircuitPython on a Raspberry Pi, and the libraries for parts that people use with them. Names and defaults
 * come from https://docs.circuitpython.org, what is special on a Raspberry Pi from the texts of Adafruit_Blinka.
 */

// ---- board and pins

class McuPin extends Instance {
  readonly n: number;
  constructor(n: number) {
    super(PIN);
    this.n = n;
  }
}
const PIN = kind('Pin', undefined, { __module__: 'adafruit_blinka.microcontroller.bcm283x.pin', id: field((_, p: McuPin) => p.n), '__repr__()': (_: Runner, p: McuPin) => String(p.n), '__hash__()': (_: Runner, p: McuPin) => p.n });
/** The lights that an index or a slice means. Undefined: a single one. */
const slice = (v: Value, n: number): number[] | undefined => (v instanceof Slice ? steps(cut(v, n)) : undefined);
const PINS = Array.from({ length: 28 }, (_, n) => new McuPin(n));
const NAMED: Record<string, number> = { SDA: 2, SCL: 3, CE1: 7, CE0: 8, MISO: 9, MOSI: 10, SCLK: 11, SCK: 11, TXD: 14, TX: 14, RXD: 15, RX: 15, MISO_1: 19, MOSI_1: 20, SCLK_1: 21, SCK_1: 21 };
const pinOf = (v: Value): Line['n'] => {
  const o = bare(v);
  if (o instanceof McuPin) return o.n;
  return hinted(TYPE_ERROR, `Pin board modülünden gelir: ${isInt(o) ? `board.D${Number(o)}` : 'board.D17'}`, `The pin comes from the module board: ${isInt(o) ? `board.D${Number(o)}` : 'board.D17'}`, `'${isInt(o) ? 'int' : typeof o === 'string' ? 'str' : 'object'}' object has no attribute 'id'`);
};
const MODELS: Record<string, string> = { '1-model-b-plus': 'RASPBERRY_PI_B_PLUS', '2-model-b': 'RASPBERRY_PI_2B', '3-model-a-plus': 'RASPBERRY_PI_3A_PLUS', '3-model-b': 'RASPBERRY_PI_3B', '4-model-b': 'RASPBERRY_PI_4B', '5': 'RASPBERRY_PI_5', zero: 'RASPBERRY_PI_ZERO', 'zero-w': 'RASPBERRY_PI_ZERO_W', 'zero-2-w': 'RASPBERRY_PI_ZERO_2_W' };

// ---- digitalio

/** Names that are values of their own, such as `Direction.INPUT`. */
class Choice extends Instance {
  readonly label: string;
  constructor(cls: Class, label: string) {
    super(cls);
    this.label = label;
  }
}
const choices = (module: string, name: string, ...labels: string[]): { cls: Class; of: Record<string, Choice> } => {
  const cls = kind(name, undefined, { __module__: module, '__repr__()': (_: Runner, c: Choice) => `${module}.${name}.${c.label}` });
  const of = Object.fromEntries(labels.map((l) => [l, new Choice(cls, l)]));
  for (const [l, c] of Object.entries(of)) cls.attrs.set(l, c);
  return { cls, of };
};
const DIRECTION = choices('digitalio', 'Direction', 'INPUT', 'OUTPUT');
const PULL = choices('digitalio', 'Pull', 'UP', 'DOWN');
const DRIVE = choices('digitalio', 'DriveMode', 'PUSH_PULL', 'OPEN_DRAIN');

export class InOut extends Instance {
  line: Line | undefined;
  out = false;
  pull: Value = null;
  drain = false;
  constructor(cls: Class, line: Line) {
    super(cls);
    this.line = line;
  }
  get wire(): Line {
    return this.line ?? raise(VALUE_ERROR, 'Object has been deinitialized and can no longer be used. Create a new object.');
  }
  input(m: Runner, pull: Value): void {
    this.out = false;
    this.pull = pull;
    this.wire.input(m, pull === PULL.of['UP'] ? 'up' : pull === PULL.of['DOWN'] ? 'down' : 'off');
  }
  output(m: Runner, high: boolean, drain: boolean): void {
    this.out = true;
    this.pull = null;
    this.drain = drain;
    this.wire.output(m, high ? 1 : 0);
    if (drain) this.wire.drain(m, high ? 1 : 0);
  }
  set(m: Runner, high: boolean): void {
    if (!this.out) hinted(ATTRIBUTE_ERROR, 'Pin giriş durumunda. Önce yaz: pin.direction = digitalio.Direction.OUTPUT', 'The pin is an input. First write: pin.direction = digitalio.Direction.OUTPUT', 'Not an output');
    if (this.drain) this.wire.drain(m, high ? 1 : 0);
    else this.wire.set(m, high ? 1 : 0);
  }
}
const same = (v: Value, list: Record<string, Choice>, words: string): Value => (Object.values(list).includes(v as Choice) ? v : raise(ATTRIBUTE_ERROR, words));
const IN_OUT = kind('DigitalInOut(pin)', (m: Runner, cls: Class, pin: Value) => {
  const p = new InOut(cls, lineAt(m, pinOf(pin)));
  p.input(m, null);
  return p;
}, {
  __module__: 'digitalio',
  'switch_to_output(value=False, drive_mode=...)': (m: Runner, p: InOut, v: Value, drive: Value) => p.output(m, m.truth(v), drive === DRIVE.of['OPEN_DRAIN']),
  'switch_to_input(pull=None)': (m: Runner, p: InOut, pull: Value) => p.input(m, pull),
  direction: field((_, p: InOut) => DIRECTION.of[p.out ? 'OUTPUT' : 'INPUT'], (m, p: InOut, v) => {
    same(v, DIRECTION.of, 'Not a Direction');
    if (v === DIRECTION.of['OUTPUT']) p.output(m, false, false);
    else p.input(m, null);
  }),
  value: field((m, p: InOut) => {
    m.took(20);
    return p.wire.get(m) === 1;
  }, (m, p: InOut, v) => {
    m.took(20);
    p.set(m, m.truth(v));
  }),
  pull: field((_, p: InOut) => (p.out ? raise(ATTRIBUTE_ERROR, 'Not an input') : p.pull), (m, p: InOut, v) => {
    if (p.out) hinted(ATTRIBUTE_ERROR, 'Çıkış pininin direnci olmaz. pull yalnız girişte ayarlanır: pin.direction = digitalio.Direction.INPUT', 'An output has no pull resistor. pull is set only on an input: pin.direction = digitalio.Direction.INPUT', 'Not an input');
    p.input(m, v);
  }),
  drive_mode: field((_, p: InOut) => (p.out ? DRIVE.of[p.drain ? 'OPEN_DRAIN' : 'PUSH_PULL'] : raise(ATTRIBUTE_ERROR, 'Not an output')), (m, p: InOut, v) => {
    if (!p.out) raise(ATTRIBUTE_ERROR, 'Not an output');
    p.output(m, p.wire.out === 1, v === DRIVE.of['OPEN_DRAIN']);
  }),
  'deinit()': (m: Runner, p: InOut) => {
    p.line?.free(m);
    p.line = undefined;
  },
  '__enter__()': (_: Runner, p: InOut) => p,
  '__exit__(*args)': (m: Runner, p: InOut) => {
    p.line?.free(m);
    p.line = undefined;
  },
});
computer('digitalio', { DigitalInOut: IN_OUT, Direction: DIRECTION.cls, Pull: PULL.cls, DriveMode: DRIVE.cls });

// ---- busio

/** `start` and `end` of a buffer, as in a slice. */
const part = (bytes: Uint8Array, start: Value, end: Value): Uint8Array => bytes.subarray(int(start), end === null ? bytes.length : Math.min(bytes.length, int(end)));

class Bus extends Instance {
  locked = false;
}
const lock: Table = {
  'try_lock()': (_: Runner, b: Bus) => (b.locked ? false : (b.locked = true)),
  'unlock()': (_: Runner, b: Bus) => (b.locked ? void (b.locked = false) : raise(VALUE_ERROR, 'Not locked')),
  'deinit()': () => null,
  '__enter__()': (_: Runner, b: Bus) => {
    b.locked = true;
    return b;
  },
  '__exit__(*args)': (_: Runner, b: Bus) => void (b.locked = false),
};
export class I2c extends Bus {
  readonly port: I2cPort;
  constructor(cls: Class, port: I2cPort) {
    super(cls);
    this.port = port;
  }
}
const I2C = kind('I2C(scl, sda, frequency=100000)', (m: Runner, cls: Class, scl: Value, sda: Value, hertz: Value) => {
  const [c, d] = [pinOf(scl), pinOf(sda)];
  if (c !== 3 || d !== 2) hinted(VALUE_ERROR, "Raspberry Pi'nin I2C pinleri GPIO3 (SCL) ve GPIO2 (SDA). Şöyle yaz: busio.I2C(board.SCL, board.SDA)", 'The I2C pins of a Raspberry Pi are GPIO3 (SCL) and GPIO2 (SDA). Write busio.I2C(board.SCL, board.SDA)', `No Hardware I2C on (scl,sda)=(${c}, ${d})\nValid I2C ports: ((1, 3, 2), (0, 1, 0)).\nMake sure I2C is enabled.`);
  if (int(hertz) !== 100000) m.world.note('blinka frequency', `Raspberry Pi'de I2C hızı programdan değişmez, frequency=${int(hertz)} yok sayılır. Hız /boot/firmware/config.txt dosyasındaki dtparam=i2c_arm_baudrate=400000 satırıyla değişir.`, `On a Raspberry Pi a program cannot change the speed of I2C, so frequency=${int(hertz)} is ignored. The line dtparam=i2c_arm_baudrate=400000 in /boot/firmware/config.txt changes it.`);
  return new I2c(cls, i2cPort(m, 1));
}, {
  __module__: 'busio',
  ...lock,
  'scan()': (m: Runner, b: I2c) => Array.from({ length: 0x70 }, (_, i) => i + 8).filter((a) => b.port.there(m, a)),
  'probe(address)': (m: Runner, b: I2c, a: Value) => b.port.there(m, int(a)),
  *'writeto(address, buffer, *, start=0, end=None, stop=True)'(m: Runner, b: I2c, address: Value, v: Value, start: Value, end: Value): Steps {
    yield* b.port.send(m, int(address), Array.from(part(typeof v === 'string' ? new TextEncoder().encode(v) : data(v), start, end)));
    return null;
  },
  *'readfrom_into(address, buffer, *, start=0, end=None, stop=True)'(m: Runner, b: I2c, address: Value, v: Value, start: Value, end: Value): Steps {
    const to = part(room(v), start, end);
    to.set(yield* b.port.ask(m, int(address), to.length));
    return null;
  },
  *'writeto_then_readfrom(address, buffer_out, buffer_in, *, out_start=0, out_end=None, in_start=0, in_end=None, stop=False)'(m: Runner, b: I2c, address: Value, from: Value, into: Value, s1: Value, e1: Value, s2: Value, e2: Value): Steps {
    yield* b.port.send(m, int(address), Array.from(part(data(from), s1, e1)));
    const to = part(room(into), s2, e2);
    to.set(yield* b.port.ask(m, int(address), to.length));
    return null;
  },
});

export class Spi extends Bus {
  readonly port: SpiPort;
  hertz = 100_000;
  mode = 0;
  constructor(cls: Class, port: SpiPort) {
    super(cls);
    this.port = port;
  }
  swap(m: Runner, bytes: ArrayLike<number>): number[] {
    return bytes.length ? this.port.swap(m, bytes, { hertz: this.hertz, mode: this.mode }) : [];
  }
}
const SPI = kind('SPI(clock, MOSI=None, MISO=None)', (m: Runner, cls: Class, clock: Value, out: Value, back: Value) => {
  const at = [clock, out, back].map((v) => (v === null ? undefined : pinOf(v)));
  const n = SPI_PINS.findIndex((p) => at.every((x, i) => x === undefined || x === p[i]));
  if (n < 0) hinted(VALUE_ERROR, "Raspberry Pi'nin SPI pinleri GPIO11 (SCK), GPIO10 (MOSI) ve GPIO9 (MISO). Şöyle yaz: busio.SPI(board.SCK, board.MOSI, board.MISO)", 'The SPI pins of a Raspberry Pi are GPIO11 (SCK), GPIO10 (MOSI) and GPIO9 (MISO). Write busio.SPI(board.SCK, board.MOSI, board.MISO)', `No Hardware SPI on (SCLK, MOSI, MISO)=(${at.map((x) => x ?? 'None').join(', ')})\nValid SPI ports: ((0, 11, 10, 9), (1, 21, 20, 19)).\nMake sure SPI is enabled.`);
  return new Spi(cls, spiPort(m, n));
}, {
  __module__: 'busio',
  ...lock,
  'configure(baudrate=100000, polarity=0, phase=0, bits=8)': (_: Runner, b: Spi, hertz: Value, polarity: Value, phase: Value) => {
    if (!b.locked) hinted(RUNTIME_ERROR, 'Önce SPI kilitlenir: while not spi.try_lock(): pass', 'SPI has to be locked first: while not spi.try_lock(): pass', 'First call try_lock()');
    b.hertz = int(hertz);
    b.mode = int(polarity) * 2 + int(phase);
  },
  frequency: field((_, b: Spi) => b.hertz),
  'write(buf, start=0, end=None)': (m: Runner, b: Spi, v: Value, start: Value, end: Value) => void b.swap(m, part(data(v), start, end)),
  'readinto(buf, start=0, end=None, write_value=0)': (m: Runner, b: Spi, v: Value, start: Value, end: Value, fill: Value) => {
    const to = part(room(v), start, end);
    to.set(b.swap(m, new Array<number>(to.length).fill(int(fill) & 255)));
  },
  'write_readinto(buffer_out, buffer_in, out_start=0, out_end=None, in_start=0, in_end=None)': (m: Runner, b: Spi, from: Value, into: Value, s1: Value, e1: Value, s2: Value, e2: Value) => {
    const [out, to] = [part(data(from), s1, e1), part(room(into), s2, e2)];
    if (out.length !== to.length) raise(VALUE_ERROR, 'Buffer slices must be of equal length.');
    to.set(b.swap(m, out));
  },
});
const UART = kind('UART(tx, rx, baudrate=9600, bits=8, parity=None, stop=1, timeout=1, receiver_buffer_size=64, flow=None)', (_: Runner, _cls: Class, tx: Value, rx: Value) =>
  hinted(VALUE_ERROR, "Raspberry Pi'de seri hat için busio.UART değil pyserial kullanılır: import serial, sonra serial.Serial('/dev/serial0', 9600, timeout=1)", "On a Raspberry Pi the serial line is used with pyserial and not with busio.UART: import serial, then serial.Serial('/dev/serial0', 9600, timeout=1)", `No Hardware UART on (tx,rx)=(${pinOf(tx)}, ${pinOf(rx)})`));
computer('busio', { I2C, SPI, UART });

const shared = (key: string, cls: Class, pins: string[]) => (m: Runner) => m.keep(`board ${key}`, () => m.now(cls, ...pins.map((p) => PINS[NAMED[p]!]!)));
const i2c = shared('i2c', I2C, ['SCL', 'SDA']);
computer('board', (m) => ({
  board_id: MODELS[m?.world.chip.model ?? ''] ?? 'RASPBERRY_PI_4B',
  ...Object.fromEntries(PINS.map((p) => [`D${p.n}`, p])),
  ...Object.fromEntries(Object.entries(NAMED).map(([name, n]) => [name, PINS[n]!])),
  'I2C()': i2c,
  'STEMMA_I2C()': i2c,
  'SPI()': shared('spi', SPI, ['SCLK', 'MOSI', 'MISO']),
}));
computer('microcontroller', { Pin: PIN });
/** The boards have no pin that measures volts. */
computer('analogio', (m) => (m ? hinted(NOT_IMPLEMENTED_ERROR, "Raspberry Pi'nin gerilim ölçen pini yoktur, bu yüzden analogio burada çalışmaz. SPI pinlerine bir MCP3008 bağla: adafruit_mcp3xxx ya da gpiozero ile MCP3008(channel=0)", 'A Raspberry Pi has no pin that measures volts, so analogio does not work here. Connect an MCP3008 to the SPI pins: adafruit_mcp3xxx, or MCP3008(channel=0) of gpiozero', 'analogio not supported for this board.') : {}));

// ---- pwmio

class Pwm extends Instance {
  line: Line | undefined;
  hertz: number;
  duty: number;
  constructor(cls: Class, line: Line, hertz: number, duty: number) {
    super(cls);
    this.line = line;
    this.hertz = hertz;
    this.duty = duty;
  }
  /** RPi.GPIO makes the pulses in a thread, with whole percents and a little late every time. */
  show(m: Runner): void {
    const share = Math.round(this.duty * 100) / 100;
    if (!this.line) raise(ATTRIBUTE_ERROR, "'NoneType' object has no attribute 'ChangeDutyCycle'");
    if (share <= 0 || share >= 1) return this.line!.pulse(m, share, this.hertz);
    const period = 1e6 / this.hertz;
    this.line!.pulse(m, (period * share + LATE) / (period + 2 * LATE), 1e6 / (period + 2 * LATE));
  }
}
const numeric = (v: Value, what: string): number => (isInt(bare(v)) || bare(v) instanceof Float ? float(v) : raise(TYPE_ERROR, `Invalid ${what} type, should be int or float.`));
const dutyOf = (v: Value): number => {
  const n = numeric(v, 'duty cycle');
  return n >= 0 && n <= 65535 ? n / 65535 : hinted(VALUE_ERROR, `duty_cycle 0 ile 65535 arasında olur, burada ${n} yazıyor. Yarısı 32768 eder.`, `duty_cycle is a number from 0 to 65535, here it is ${n}. Half of it is 32768.`, 'Invalid duty cycle value, should be between 0 and 65535');
};
computer('pwmio', { PWMOut: kind('PWMOut(pin, *, frequency=500, duty_cycle=0, variable_frequency=False)', (m: Runner, cls: Class, pin: Value, hertz: Value, duty: Value) => {
  const line = lineAt(m, pinOf(pin));
  line.output(m, 0);
  const p = new Pwm(cls, line, Math.round(numeric(hertz, 'frequency')), dutyOf(duty));
  p.show(m);
  return p;
}, {
  __module__: 'pwmio',
  duty_cycle: field((_, p: Pwm) => Math.trunc(p.duty * 65535), (m, p: Pwm, v) => {
    p.duty = dutyOf(v);
    m.took(20);
    p.show(m);
  }),
  frequency: field((_, p: Pwm) => p.hertz, (m, p: Pwm, v) => {
    p.hertz = Math.round(numeric(v, 'frequency'));
    p.show(m);
  }),
  'deinit()': (m: Runner, p: Pwm) => {
    p.line?.free(m);
    p.line = undefined;
  },
  '__enter__()': (_: Runner, p: Pwm) => p,
  '__exit__(*args)': (m: Runner, p: Pwm) => {
    p.line?.free(m);
    p.line = undefined;
  },
}) });

// ---- adafruit_bus_device: a part on a bus that several parts share

/** The sentence for the person goes on to the exception that the library makes of it. */
const again = func('_again(exc, old)', (_: Runner, exc: Value, old: Value) => {
  const [to, from] = [exc, old] as unknown as { hint?: unknown }[];
  if (from!.hint) to!.hint = from!.hint;
  return exc;
});
computer('adafruit_bus_device', {});
computer('adafruit_bus_device.i2c_device', { _again: again }, `
class I2CDevice:
    def __init__(self, i2c, device_address, probe=True):
        self.i2c = i2c
        self.device_address = device_address
        if probe:
            self.__probe_for_device()
    def readinto(self, buf, *, start=0, end=None):
        self.i2c.readfrom_into(self.device_address, buf, start=start, end=end)
    def write(self, buf, *, start=0, end=None):
        self.i2c.writeto(self.device_address, buf, start=start, end=end)
    def write_then_readinto(self, out_buffer, in_buffer, *, out_start=0, out_end=None, in_start=0, in_end=None):
        self.i2c.writeto_then_readfrom(self.device_address, out_buffer, in_buffer, out_start=out_start, out_end=out_end, in_start=in_start, in_end=in_end)
    def __enter__(self):
        while not self.i2c.try_lock():
            pass
        return self
    def __exit__(self, exc_type, exc_val, exc_tb):
        self.i2c.unlock()
        return False
    def __probe_for_device(self):
        while not self.i2c.try_lock():
            pass
        try:
            self.i2c.writeto(self.device_address, b'')
        except OSError as e:
            raise _again(ValueError(f'No I2C device at address: 0x{self.device_address:x}'), e) from None
        finally:
            self.i2c.unlock()
`);
computer('adafruit_bus_device.spi_device', {}, `
class SPIDevice:
    def __init__(self, spi, chip_select=None, *, cs_active_value=False, baudrate=100000, polarity=0, phase=0, extra_clocks=0):
        self.spi = spi
        self.baudrate = baudrate
        self.polarity = polarity
        self.phase = phase
        self.extra_clocks = extra_clocks
        self.chip_select = chip_select
        self.cs_active_value = cs_active_value
        if self.chip_select:
            self.chip_select.switch_to_output(value=not self.cs_active_value)
    def __enter__(self):
        while not self.spi.try_lock():
            pass
        self.spi.configure(baudrate=self.baudrate, polarity=self.polarity, phase=self.phase)
        if self.chip_select:
            self.chip_select.value = self.cs_active_value
        return self.spi
    def __exit__(self, exc_type, exc_val, exc_tb):
        if self.chip_select:
            self.chip_select.value = not self.cs_active_value
        if self.extra_clocks > 0:
            self.spi.write(bytes([0xff] * ((self.extra_clocks + 7) // 8)))
        self.spi.unlock()
        return False
`);

// ---- adafruit_dht

const DHT_PAUSE = 2e6;
const failed = (words: string, tr: string, en: string): never => {
  const exc = made(RUNTIME_ERROR, [words]);
  exc.hint = { tr, en };
  throw new Raised(exc);
};
class Climate extends Instance {
  readonly line: Line;
  readonly model: 'dht11' | 'dht22';
  asked = -Infinity;
  celsius: Value = null;
  percent: Value = null;
  constructor(cls: Class, line: Line, model: 'dht11' | 'dht22') {
    super(cls);
    this.line = line;
    this.model = model;
  }
  *measure(m: Runner): Steps {
    if (m.time - this.asked <= DHT_PAUSE) return null;
    this.asked = m.time;
    const { line, model } = this;
    const { world } = m;
    // Up for a tenth of a second, down for the start signal, then the program watches the pin for a quarter of a second.
    line.output(m, 1);
    yield* wait(m.time + 100_000);
    line.set(m, 0);
    yield* wait(m.time + (model === 'dht11' ? 18_000 : 1000));
    line.input(m, 'up');
    m.took(200);
    const sensors = (n: number) => world.bus.at(n).flatMap((c) => (c.device instanceof Dht && c.device.data === c.pin ? [c.device] : []));
    const [sensor] = sensors(line.n);
    const bytes = sensor?.request() ?? [];
    world.bus.humid?.(line.n, bytes, 200);
    yield* wait(m.time + 250_000);
    if (!sensor) {
      const own = unheard(world.bus.at(line.n), 'DHT');
      if (own) failed('DHT sensor not found, check wiring', own.tr, own.en);
      const other = [...world.chip.pins].find(([n]) => n !== line.n && sensors(n).length)?.[1].id;
      failed('DHT sensor not found, check wiring', other ? `DHT sensörü ${other} pinine bağlı, program ise ${line.name} pinini kullanıyor. board.D${other.slice(4)} yaz.` : `${line.name} pininde DHT sensörü yok. DATA ucunu bu pine, VDD ucunu 3V3 pinine, GND ucunu GND pinine bağla.`, other ? `The DHT sensor is connected to ${other}, but the program uses ${line.name}. Write board.D${other.slice(4)}.` : `No DHT sensor on ${line.name}. Connect DATA to this pin, VDD to 3V3 and GND to GND.`);
    }
    if (sensor!.model !== model) {
      const [is, says] = [sensor!.model.toUpperCase(), model.toUpperCase()];
      world.note('dht type', `Bağlı olan sensör ${is}, program ise ${says} yazıyor. adafruit_dht.${is}(...) yaz.`, `The sensor is a ${is}, but the program says ${says}. Write adafruit_dht.${is}(...).`);
    }
    if (bytes.length !== 5) failed('A full buffer was not returned. Try again.', 'DHT sensörü bu sefer cevap vermedi. Okumayı try ve except RuntimeError ile yaz, iki saniye sonra yeniden dene.', 'The DHT sensor did not answer this time. Put the reading into try and except RuntimeError and try again two seconds later.');
    if (((bytes[0]! + bytes[1]! + bytes[2]! + bytes[3]!) & 255) !== bytes[4]) raise(RUNTIME_ERROR, 'Checksum did not validate. Try again.');
    const [a, b, c, d] = bytes as [number, number, number, number, number];
    const percent = model === 'dht11' ? a : (a * 256 + b) / 10;
    if (percent < 0 || percent > 100) raise(RUNTIME_ERROR, 'Received unplausible data. Try again.');
    this.percent = model === 'dht11' ? a : new Float(percent);
    this.celsius = new Float(model === 'dht11' ? c + (d & 0x7f) / 10 : (((c & 0x7f) * 256 + d) / 10) * (c & 0x80 ? -1 : 1));
    return null;
  }
}
const dht = (name: string, model: 'dht11' | 'dht22') => kind(`${name}(pin, use_pulseio=True)`, (m: Runner, cls: Class, pin: Value) => new Climate(cls, lineAt(m, pinOf(pin)), model), {
  __module__: 'adafruit_dht',
  'measure()': (m: Runner, self: Climate) => self.measure(m),
  temperature: field((m, self: Climate) => andThen(new Later(self.measure(m)), () => self.celsius)),
  humidity: field((m, self: Climate) => andThen(new Later(self.measure(m)), () => self.percent)),
  'exit()': () => null,
});
computer('adafruit_dht', { DHT11: dht('DHT11', 'dht11'), DHT21: dht('DHT21', 'dht22'), DHT22: dht('DHT22', 'dht22') });

// ---- adafruit_bme280 and adafruit_bmp280

/** The formulas of the data sheet with floats (BME280, section 8.1), which is what this library works with. */
function weather({ t, p, h }: Trim, press: number, warm: number, wet: number | undefined): [celsius: number, pascals: number, percent: number] {
  const [t1, t2, t3] = t as [number, number, number];
  const fine = (warm / 16384 - t1 / 1024) * t2 + (warm / 131072 - t1 / 8192) ** 2 * t3;
  const [p1, p2, p3, p4, p5, p6, p7, p8, p9] = p as [number, number, number, number, number, number, number, number, number];
  const a = fine / 2 - 64000;
  const b = ((a * a * p6) / 32768 + a * p5 * 2) / 4 + p4 * 65536;
  const c = (1 + ((p3 * a * a) / 524288 + p2 * a) / 524288 / 32768) * p1;
  const d = c ? ((1048576 - press - b / 4096) * 6250) / c : 0;
  const pascals = d + ((p9 * d * d) / 2147483648 + (d * p8) / 32768 + p7) / 16;
  if (wet === undefined) return [fine / 5120, pascals, 0];
  const [h1, h2, h3, h4, h5, h6] = h as [number, number, number, number, number, number];
  const e = fine - 76800;
  const f = (wet - (h4 * 64 + (h5 / 16384) * e)) * ((h2 / 65536) * (1 + (h6 / 67108864) * e * (1 + (h3 / 67108864) * e)));
  return [fine / 5120, pascals, Math.max(0, Math.min(100, f * (1 - (h1 * f) / 524288)))];
}
const WEATHER = {
  _again: again,
  '_weather(low, high, press, warm, wet)': (_: Runner, low: Value, high: Value, press: Value, warm: Value, wet: Value) => new Tuple(weather(trimOf(Array.from(data(low)), Array.from(data(high))), int(press), int(warm), wet === null ? undefined : int(wet)).map((v) => new Float(v))),
  '_other(chip)': (m: Runner, chip: Value) => m.world.note('barometer kind', int(chip) === 0x58 ? 'Bu adresteki çip BMP280, nemi ölçmez. adafruit_bmp280 modülünü kullan.' : 'Bu adresteki çip BME280. adafruit_bme280 modülünü kullan.', int(chip) === 0x58 ? 'The chip at this address is a BMP280, which measures no humidity. Use the module adafruit_bmp280.' : 'The chip at this address is a BME280. Use the module adafruit_bme280.'),
};
const barometer = (name: string, chip: number, humid: boolean) => `
from time import sleep
from adafruit_bus_device.i2c_device import I2CDevice
from adafruit_bus_device.spi_device import SPIDevice
OVERSCAN_DISABLE, OVERSCAN_X1, OVERSCAN_X2, OVERSCAN_X4, OVERSCAN_X8, OVERSCAN_X16 = range(6)
MODE_SLEEP, MODE_FORCE, MODE_NORMAL = 0, 1, 3
STANDBY_TC_0_5, STANDBY_TC_62_5, STANDBY_TC_125, STANDBY_TC_250, STANDBY_TC_500, STANDBY_TC_1000, STANDBY_TC_10, STANDBY_TC_20 = range(8)
IIR_FILTER_DISABLE, IIR_FILTER_X2, IIR_FILTER_X4, IIR_FILTER_X8, IIR_FILTER_X16 = range(5)
class I2C_Impl:
    def __init__(self, i2c, address):
        self._i2c = I2CDevice(i2c, address)
    def read_register(self, register, length):
        result = bytearray(length)
        with self._i2c as i2c:
            i2c.write(bytes([register & 0xff]))
            i2c.readinto(result)
        return result
    def write_register_byte(self, register, value):
        with self._i2c as i2c:
            i2c.write(bytes([register & 0xff, value & 0xff]))
class SPI_Impl:
    def __init__(self, spi, cs, baudrate=100000):
        self._spi = SPIDevice(spi, cs, baudrate=baudrate)
    def read_register(self, register, length):
        result = bytearray(length)
        with self._spi as spi:
            spi.write(bytes([(register | 0x80) & 0xff]))
            spi.readinto(result)
        return result
    def write_register_byte(self, register, value):
        with self._spi as spi:
            spi.write(bytes([register & 0x7f, value & 0xff]))
class ${name}:
    def __init__(self, bus_implementation):
        self._bus_implementation = bus_implementation
        chip_id = self._read(0xd0, 1)[0]
        if chip_id != ${chip}:
            _other(chip_id)
            raise RuntimeError(f'Failed to find ${name.slice(-6)}! Chip ID {chip_id:#x}')
        self._write(0xe0, 0xb6)
        sleep(0.004)
        self._low = self._read(0x88, 24)
        self._high = ${humid ? 'self._read(0xa1, 1) + self._read(0xe1, 7)' : "b''"}
        self.sea_level_pressure = 1013.25
        self._mode = ${humid ? 'MODE_SLEEP' : 'MODE_NORMAL'}
        self._warm, self._press, self._wet = ${humid ? 'OVERSCAN_X1, OVERSCAN_X16, OVERSCAN_X1' : 'OVERSCAN_X2, OVERSCAN_X16, None'}
        self._standby = STANDBY_TC_${humid ? '125' : '0_5'}
        self._filter = IIR_FILTER_${humid ? 'DISABLE' : 'X16'}
        self._settings()
    def _read(self, register, length):
        return self._bus_implementation.read_register(register, length)
    def _write(self, register, value):
        self._bus_implementation.write_register_byte(register, value)
    def _settings(self):
        self._write(0xf4, 0)
        self._write(0xf5, self._standby << 5 | self._filter << 2)
        if self._wet is not None:
            self._write(0xf2, self._wet)
        self._write(0xf4, self._warm << 5 | self._press << 2 | self._mode)
    def _get(self):
        if self._mode != MODE_NORMAL:
            self._mode = MODE_FORCE
            self._write(0xf4, self._warm << 5 | self._press << 2 | self._mode)
            while self._read(0xf3, 1)[0] & 0x08:
                sleep(0.002)
            self._mode = MODE_SLEEP
        data = self._read(0xf7, ${humid ? 8 : 6})
        twenty = lambda i: data[i] << 12 | data[i + 1] << 4 | data[i + 2] >> 4
        return _weather(self._low, self._high, twenty(0), twenty(3), ${humid ? 'data[6] << 8 | data[7]' : 'None'})
    @property
    def mode(self):
        return self._mode
    @mode.setter
    def mode(self, value):
        if value not in (MODE_SLEEP, MODE_FORCE, MODE_NORMAL):
            raise ValueError(f"Mode '{value}' not supported")
        self._mode = value
        self._settings()
    def _choice(name, words, most):
        def get(self):
            return getattr(self, name)
        def set(self, value):
            if value not in range(most):
                raise ValueError(f"{words} '{value}' not supported")
            setattr(self, name, value)
            self._settings()
        return property(get, set)
    standby_period = _choice('_standby', 'Standby Period', 8)
    iir_filter = _choice('_filter', 'IIR Filter', 5)
    overscan_temperature = _choice('_warm', 'Overscan value', 6)
    overscan_pressure = _choice('_press', 'Overscan value', 6)
${humid ? "    overscan_humidity = _choice('_wet', 'Overscan value', 6)\n" : ''}    @property
    def temperature(self):
        return self._get()[0]
    @property
    def pressure(self):
        return self._get()[1] / 100
${humid ? `    @property
    def relative_humidity(self):
        return self.humidity
    @property
    def humidity(self):
        return self._get()[2]
` : ''}    @property
    def altitude(self):
        return 44330 * (1.0 - (self.pressure / self.sea_level_pressure) ** 0.1903)
    @altitude.setter
    def altitude(self, value):
        self.sea_level_pressure = self.pressure / (1.0 - value / 44330.0) ** 5.255
class ${name}_I2C(${name}):
    def __init__(self, i2c, address=0x77):
        super().__init__(I2C_Impl(i2c, address))
class ${name}_SPI(${name}):
    def __init__(self, spi, cs, baudrate=100000):
        super().__init__(SPI_Impl(spi, cs, baudrate))
`;
computer('adafruit_bme280', {}, 'from adafruit_bme280.basic import *\n');
computer('adafruit_bme280.basic adafruit_bme280.advanced', WEATHER, barometer('Adafruit_BME280', 0x60, true));
computer('adafruit_bmp280', WEATHER, barometer('Adafruit_BMP280', 0x58, false));

// ---- adafruit_mcp3xxx

const MCP = (name: string, channels: number) => `
from adafruit_mcp3xxx.mcp3xxx import MCP3xxx
${Array.from({ length: channels }, (_, i) => `P${i}`).join(', ')} = range(${channels})
class ${name}(MCP3xxx):
    DIFF_PINS = {${Array.from({ length: channels }, (_, i) => `(${i}, ${i ^ 1}): ${i}`).join(', ')}}
`;
computer('adafruit_mcp3xxx', {});
computer('adafruit_mcp3xxx.mcp3xxx', {}, `
from adafruit_bus_device.spi_device import SPIDevice
class MCP3xxx:
    def __init__(self, spi_bus, cs, ref_voltage=3.3, baudrate=100000):
        self._spi_device = SPIDevice(spi_bus, cs, baudrate=baudrate)
        self._ref_voltage = ref_voltage
    @property
    def reference_voltage(self):
        return self._ref_voltage
    def read(self, pin, is_differential=False):
        out, back = bytearray(3), bytearray(3)
        out[0] = 1
        out[1] = (not is_differential) << 7 | pin << 4
        with self._spi_device as spi:
            spi.write_readinto(out, back)
        return (back[1] & 3) << 8 | back[2]
`);
computer('adafruit_mcp3xxx.mcp3008', {}, MCP('MCP3008', 8));
computer('adafruit_mcp3xxx.mcp3004', {}, MCP('MCP3004', 4));
computer('adafruit_mcp3xxx.mcp3002', {}, `${MCP('MCP3002', 2)}
    def read(self, pin, is_differential=False):
        out, back = bytearray(3), bytearray(3)
        out[0] = 0b01000000 | (not is_differential) << 5 | pin << 4 | 0b1000
        with self._spi_device as spi:
            spi.write_readinto(out, back)
        return ((back[0] << 16 | back[1] << 8 | back[2]) >> 9) & 1023
`);
computer('adafruit_mcp3xxx.analog_in', {}, `
from adafruit_mcp3xxx.mcp3xxx import MCP3xxx
class AnalogIn:
    def __init__(self, mcp, positive_pin, negative_pin=None):
        if not isinstance(mcp, MCP3xxx):
            raise ValueError('mcp object is not a sibling of MCP3xxx class.')
        self._mcp = mcp
        self._pin_setting = positive_pin
        self.is_differential = negative_pin is not None
        if self.is_differential:
            self._pin_setting = mcp.DIFF_PINS.get((positive_pin, negative_pin), None)
            if self._pin_setting is None:
                raise ValueError('Differential pin mapping not defined. Please read the documentation for valid differential channel mappings.')
    @property
    def value(self):
        result = self._mcp.read(self._pin_setting, is_differential=self.is_differential)
        return result << 6 | result >> 4
    @property
    def voltage(self):
        return self.value * self._mcp.reference_voltage / 65535
`);

// ---- neopixel

/** Pins that the library rpi_ws281x can use: PWM, the sound output and SPI. */
const LIGHTS = [10, 12, 13, 18, 19, 21];
class Strip extends Instance {
  readonly line: Line;
  readonly n: number;
  readonly bpp: number;
  /** Where red, green, blue and white go. */
  readonly order: readonly number[];
  bright: number;
  auto: boolean;
  /** Colours as the program gave them, in the order red, green, blue, white. */
  readonly given: number[];
  waiting: number | undefined;
  done = -Infinity;
  constructor(cls: Class, line: Line, n: number, order: string, bright: number, auto: boolean) {
    super(cls);
    this.line = line;
    this.n = n;
    this.bpp = order.length;
    this.order = [...'RGBW'.slice(0, order.length)].map((c) => order.indexOf(c));
    this.bright = Math.max(0, Math.min(1, bright));
    this.auto = auto;
    this.given = new Array<number>(n * this.bpp).fill(0);
  }
  place(i: number): number {
    const at = i < 0 ? i + this.n : i;
    return at >= 0 && at < this.n ? at : hinted(INDEX_ERROR, `${i} numaralı ışık yok: ${this.n} ışık var ve saymak 0'dan başlar, son ışık ${this.n - 1}.`, `There is no light ${i}: there are ${this.n}, and counting starts at 0, so the last one is ${this.n - 1}.`, 'Index out of range');
  }
  color(m: Runner, v: Value): number[] {
    const o = bare(v);
    if (isInt(o)) {
      const c = [(Number(o) >> 16) & 255, (Number(o) >> 8) & 255, Number(o) & 255, Math.floor(Number(o) / 2 ** 24) & 255];
      return c.slice(0, this.bpp);
    }
    const list = m.items(o) as Value[] | undefined;
    if (!list) return hinted(VALUE_ERROR, 'Renk üç sayıdır: (kırmızı, yeşil, mavi). Örnek: (255, 0, 0)', 'A colour is three numbers: (red, green, blue). Example: (255, 0, 0)', 'Unexpected color');
    if (list.length !== this.bpp && !(this.bpp === 4 && list.length === 3)) hinted(VALUE_ERROR, `Bu ışıklar için renk ${this.bpp} sayıdır, ${list.length} sayı verildi.`, `A colour has ${this.bpp} numbers for these lights, but ${list.length} were given.`, `Expected tuple of length ${this.bpp}, got ${list.length}`);
    return [...list.map((x) => int(x) & 255), 0].slice(0, this.bpp);
  }
  set(i: number, color: readonly number[]): void {
    color.forEach((c, k) => (this.given[i * this.bpp + k] = c));
  }
  changed(m: Runner): void {
    if (this.auto) return this.show(m);
    this.waiting ??= m.time;
    if (m.time - this.waiting > 1e6) m.world.note('neopixel show', 'Renkler ayarlandı ama ışıklara gönderilmedi. auto_write=False yazınca renklerden sonra show() gerekir.', 'The colours were set but not sent to the lights. With auto_write=False the program has to call show() after setting them.');
  }
  show(m: Runner): void {
    this.waiting = undefined;
    if (m.time < this.done + 300) m.pause(this.done + 300 - m.time);
    const bytes = new Array<number>(this.given.length);
    this.given.forEach((c, i) => (bytes[i - (i % this.bpp) + this.order[i % this.bpp]!] = Math.trunc(c * this.bright)));
    m.took(200);
    if (LIGHTS.includes(this.line.n) || m.world.chip.model === '5') shine(core(m), this.line.n, bytes);
    m.time += bytes.length * 8 * 1.25;
    this.done = m.time;
  }
}
const strip = kind(
  'NeoPixel(pin, n, *, bpp=3, brightness=1.0, auto_write=True, pixel_order=None)',
  (m: Runner, cls: Class, pin: Value, n: Value, bpp: Value, bright: Value, auto: Value, order: Value) => {
    const line = lineAt(m, pinOf(pin));
    const five = m.world.chip.model === '5';
    if (!five && !LIGHTS.includes(line.n)) hinted(RUNTIME_ERROR, `Işık şeridi ${line.name} pininde çalışmaz. Şeridin DIN ucunu GPIO18 (Pin 12) pinine bağla ve board.D18 yaz.`, `A strip of lights does not work on ${line.name}. Connect DIN of the strip to GPIO18 (Pin 12) and write board.D18.`, 'ws2811_init failed with code -11 (Selected GPIO not possible)');
    if (five) m.world.note('neopixel five', "Raspberry Pi 5'te neopixel için bir paket daha kurulur: pip install Adafruit-Blinka-Raspberry-Pi5-Neopixel. Coff'ta kurulu sayılır.", 'On a Raspberry Pi 5 neopixel needs one more package: pip install Adafruit-Blinka-Raspberry-Pi5-Neopixel. In Coff it counts as installed.');
    else m.world.note('neopixel root', 'Gerçek Raspberry Pi\'de neopixel yalnız yönetici izniyle çalışır, yoksa "NeoPixel support requires running with sudo" hatası gelir. Programı orada şöyle başlat: sudo python3 main.py', 'On a real Raspberry Pi neopixel works only with administrator rights, or else the error "NeoPixel support requires running with sudo" comes. Start the program there with: sudo python3 main.py');
    line.output(m, 0);
    return new Strip(cls, line, int(n), order === null ? (int(bpp) === 4 ? 'GRBW' : 'GRB') : String(order), float(bright), m.truth(auto));
  },
  {
    __module__: 'neopixel',
    n: field((_, s: Strip) => s.n),
    bpp: field((_, s: Strip) => s.bpp),
    byteorder: field((_, s: Strip) => 'RGBW'.slice(0, s.bpp)),
    auto_write: field((_, s: Strip) => s.auto, (m, s: Strip, v) => void (s.auto = m.truth(v))),
    brightness: field((_, s: Strip) => new Float(s.bright), (m, s: Strip, v) => {
      s.bright = Math.max(0, Math.min(1, float(v)));
      s.changed(m);
    }),
    '__len__()': (_: Runner, s: Strip) => s.n,
    '__getitem__(index)': (_: Runner, s: Strip, i: Value) => {
      const one = (k: number) => s.given.slice(k * s.bpp, (k + 1) * s.bpp);
      const list = slice(i, s.n);
      return list ? list.map(one) : one(s.place(int(i)));
    },
    '__setitem__(index, val)': (m: Runner, s: Strip, i: Value, v: Value) => {
      const list = slice(i, s.n);
      m.took(20);
      if (list) {
        const colors = (m.items(v) ?? []) as Value[];
        if (colors.length !== list.length) raise(VALUE_ERROR, 'Slice and input sequence size do not match.');
        list.forEach((k, j) => s.set(k, s.color(m, colors[j]!)));
      } else s.set(s.place(int(i)), s.color(m, v));
      s.changed(m);
    },
    'fill(color)': (m: Runner, s: Strip, v: Value) => {
      const c = s.color(m, v);
      for (let i = 0; i < s.n; i++) s.set(i, c);
      m.took(20 + s.n);
      s.changed(m);
    },
    'show()': (m: Runner, s: Strip) => s.show(m),
    'write()': (m: Runner, s: Strip) => s.show(m),
    'deinit()': (m: Runner, s: Strip) => {
      s.given.fill(0);
      s.show(m);
    },
    '__enter__()': (_: Runner, s: Strip) => s,
    '__exit__(*args)': (m: Runner, s: Strip) => {
      s.given.fill(0);
      s.show(m);
    },
  },
);
computer('neopixel', { NeoPixel: strip, RGB: 'RGB', GRB: 'GRB', RGBW: 'RGBW', GRBW: 'GRBW', BGR: 'BGR', BRG: 'BRG' });
