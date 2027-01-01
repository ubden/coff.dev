import { mode } from '../../core.ts';
import { Format, type Ear } from '../../uart.ts';
import { core } from '../modules/board.ts';
import { wait, type Steps } from '../later.ts';
import { computer, data, field, float, int, kind, room, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, Float, hinted, Instance, OS_ERROR, raise, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { strerror } from './errors.ts';
import { headerOf, lineAt, type Line } from './pins.ts';
import { until } from './work.ts';

/** pyserial: bytes over the pins TX and RX. Names, defaults and texts as in https://pyserial.readthedocs.io. */

const SERIAL_EXCEPTION = new Class('SerialException', [OS_ERROR], new Map([['__module__', 'serial.serialutil']]));
const TIMEOUT = new Class('SerialTimeoutException', [SERIAL_EXCEPTION], new Map([['__module__', 'serial.serialutil']]));
const NOT_OPEN = new Class('PortNotOpenError', [SERIAL_EXCEPTION], new Map([['__module__', 'serial.serialutil']]));

/** Bytes that the system keeps for a program that does not read. */
const BOX = 4095;

type Place = 'pins' | 'bluetooth' | 'debug';
/**
 * Where the names under /dev lead, from "Configure UARTs" in the documentation of Raspberry Pi. On boards with Bluetooth the pins have
 * the mini UART, ttyS0. On the Raspberry Pi 5 the first line is on a connector of its own, and the pins have ttyAMA0.
 */
function placesOf(model: string): Record<string, Place> {
  if (model === '5') return { serial0: 'debug', ttyAMA10: 'debug', ttyAMA0: 'pins' };
  if (/^(1|2)-|^zero$/.test(model)) return { serial0: 'pins', ttyAMA0: 'pins' };
  return { serial0: 'pins', ttyS0: 'pins', serial1: 'bluetooth', ttyAMA0: 'bluetooth' };
}

class Serial extends Instance {
  port: Value = null;
  baud = 9600;
  bits = 8;
  parity = 'N';
  stop = 1;
  timeout: Value = null;
  gap: Value = null;
  late: Value = null;
  rest = { xonxoff: false, rtscts: false, dsrdtr: false };
  open = false;
  /** The pins that it uses. Undefined for a line that is not on the pins. */
  pins: { tx: Line; rx: Line } | undefined;
  private ear: Ear | undefined;
  /** Moment at which the last byte has left. */
  done = 0;

  get format(): Format {
    return new Format(this.bits, (this.parity === 'M' || this.parity === 'S' ? 'N' : this.parity) as 'N' | 'E' | 'O', this.stop === 1 ? 1 : 2);
  }
  start(m: Runner): void {
    if (this.port === null) raise(SERIAL_EXCEPTION, 'Port must be configured before it can be used.');
    if (this.open) raise(SERIAL_EXCEPTION, 'Port is already open.');
    const port = this.port as string;
    const places = placesOf(m.world.chip.model);
    const place = places[/^\/dev\/(.+)$/.exec(port)?.[1] ?? ''];
    const good = `/dev/${m.world.chip.model === '5' ? 'ttyAMA0' : 'serial0'}`;
    if (!place) {
      const usb = /USB|ACM/.test(port);
      hinted(SERIAL_EXCEPTION, usb ? `${port} bir USB kablosudur. Coff'ta Raspberry Pi'nin USB'sine bir şey takılmaz. Pinlerdeki seri hat için ${good} yaz, TX GPIO14, RX GPIO15 pinidir.` : `${port} diye bir seri hat yok. Pinlerdeki hattın adı ${good}, TX GPIO14, RX GPIO15 pinidir.`, usb ? `${port} is a USB cable. In Coff nothing plugs into the USB of a Raspberry Pi. Write ${good} for the serial line on the pins, TX is GPIO14 and RX is GPIO15.` : `There is no serial line ${port}. The one on the pins is ${good}, TX is GPIO14 and RX is GPIO15.`, 2, `could not open port ${port}: [Errno 2] ${strerror(2)}: '${port}'`);
    }
    if (place === 'bluetooth') m.world.note('serial bluetooth', `Bu kartta ${port} Bluetooth'a gider, pinlere değil. TX ve RX pinleri için ${good} yaz.`, `On this board ${port} goes to Bluetooth and not to the pins. Write ${good} for the pins TX and RX.`);
    if (place === 'debug') m.world.note('serial debug', `Raspberry Pi 5'te ${port} karttaki küçük UART soketine gider, pinlere değil. TX ve RX pinleri için /dev/ttyAMA0 yaz.`, `On a Raspberry Pi 5 ${port} goes to the small UART connector and not to the pins. Write /dev/ttyAMA0 for the pins TX and RX.`);
    this.open = true;
    this.done = m.time;
    if (place !== 'pins') return;
    const [tx, rx] = [lineAt(m, 14), lineAt(m, 15)];
    this.pins = { tx, rx };
    mode(core(m), rx.n, 'up');
    tx.way = rx.way = 'SERIAL';
    // The line rests at 1.
    m.world.drive(tx.n, 'high');
    this.listen(m);
    m.world.bus.crossed?.(rx.n, tx.n);
  }
  listen(m: Runner): void {
    if (this.pins) this.ear = m.world.bus.listen(this.pins.rx.n, this.baud, BOX, this.format);
  }
  end(m: Runner): void {
    if (this.pins) m.world.bus.leave(this.pins.rx.n);
    this.ear = this.pins = undefined;
    this.open = false;
  }
  look(): void {
    if (!this.open) raise(NOT_OPEN, 'Attempting to use a port that is not open');
  }
  /** Bytes that the program has not read yet. What it reads it takes out of the list. */
  inbox(m: Runner): number[] {
    if (!this.ear) return [];
    const bytes = this.ear.bytes();
    const { odd, strange } = this.ear;
    if (odd !== undefined) m.world.note('speed serial', `Karşı taraf ${odd} hızında konuşuyor, program ise ${this.baud} hızında dinliyor: baytlar bozuk gelir. İki hız aynı olmalı: baudrate=${odd}`, `The other side talks at ${odd} baud, but the program listens at ${this.baud}: the bytes come out wrong. Both need the same speed: baudrate=${odd}`);
    else if (strange) m.world.note('format serial', `Karşı taraf baytları ${strange.data}${strange.check}${strange.stop} ile yolluyor, program ise ${this.bits}${this.parity}${this.stop} bekliyor. İki tarafta aynı olmalı.`, `The other side sends its bytes as ${strange.data}${strange.check}${strange.stop}, but the program expects ${this.bits}${this.parity}${this.stop}. Both need the same.`);
    return bytes;
  }
  /** Waits until so many bytes are there, not longer than `timeout`, and takes them. */
  *take(m: Runner, n: number): Steps<number[]> {
    this.look();
    m.took(50);
    if (this.inbox(m).length < n) {
      if (this.timeout === null && this.pins && !m.world.bus.wired(this.pins.rx.n)) m.world.note('serial rx', `Program bayt bekliyor ama GPIO15 (RX, Pin ${headerOf(15)}) pinine bağlı bir şey yok. timeout=1 yazarsan bir saniye sonra vazgeçer.`, `The program waits for bytes, but nothing is connected to GPIO15 (RX, Pin ${headerOf(15)}). With timeout=1 it gives up after a second.`);
      yield* wait(until(m, this.timeout), () => (!this.open || this.inbox(m).length >= n ? true : undefined), 100);
    }
    return this.inbox(m).splice(0, n);
  }
  write(m: Runner, bytes: Uint8Array): number {
    this.look();
    m.took(50);
    const each = (this.format.bits * 1e6) / this.baud;
    const from = Math.max(this.done, m.time);
    if (this.pins) m.world.bus.say(this.pins.tx.n, Array.from(bytes, (b) => String.fromCharCode(b)).join(''), this.baud, (from - m.time) / 1e6, this.format);
    this.done = from + bytes.length * each;
    // So many bytes wait in the system. A program that sends more has to wait itself.
    m.time = Math.max(m.time, this.done - (BOX + 1) * each);
    return bytes.length;
  }
}
const some = (list: number[]): Bytes => new Bytes(Uint8Array.from(list));
const bytesOf = (v: Value): Uint8Array => {
  const o = bare(v);
  if (typeof o === 'string') hinted(TYPE_ERROR, 'Seri hat baytlar ister. Metni önce çevir: ser.write("merhaba".encode()) ya da ser.write(b"merhaba")', 'The serial line wants bytes. Turn the text into them first: ser.write("hello".encode()) or ser.write(b"hello")', `unicode strings are not supported, please encode to bytes: ${JSON.stringify(o).replaceAll('"', "'")}`);
  return Array.isArray(o) ? Uint8Array.from(o.map((x) => int(x))) : typeof o === 'number' ? hinted(TYPE_ERROR, 'write(5) olmaz. Bir bayt yollamak için: ser.write(bytes([5]))', 'write(5) does not work. To send one byte: ser.write(bytes([5]))', "'int' object is not iterable") : data(o);
};
/** A setting that may change while the line is open. */
const setting = (get: (s: Serial) => Value, set: (s: Serial, v: Value) => void) => field((_, s: Serial) => get(s), (m, s: Serial, v) => {
  set(s, v);
  s.listen(m);
});
const seconds = (v: Value, what: string): Value => (v === null ? null : typeof bare(v) === 'number' || bare(v) instanceof Float ? (float(v) < 0 ? raise(VALUE_ERROR, `Not a valid ${what}: ${float(v)}`) : v) : raise(VALUE_ERROR, `Not a valid ${what}: ${typeOf(v).name}`));
const SET = {
  baudrate: (s: Serial, v: Value) => {
    const n = int(v);
    s.baud = n < 0 ? raise(VALUE_ERROR, `Not a valid baudrate: ${n}`) : n;
  },
  bytesize: (s: Serial, v: Value) => void (s.bits = [5, 6, 7, 8].includes(int(v)) ? int(v) : raise(VALUE_ERROR, `Not a valid byte size: ${int(v)}`)),
  parity: (s: Serial, v: Value) => void (s.parity = /^[NEOMS]$/.test(String(v)) ? String(v) : raise(VALUE_ERROR, `Not a valid parity: '${String(v)}'`)),
  stopbits: (s: Serial, v: Value) => void (s.stop = [1, 1.5, 2].includes(float(v)) ? float(v) : raise(VALUE_ERROR, `Not a valid stop bit size: ${float(v)}`)),
};
const quiet = (name: 'xonxoff' | 'rtscts' | 'dsrdtr') => field((_, s: Serial) => s.rest[name], (m, s: Serial, v) => void (s.rest[name] = m.truth(v)));
const flow = (m: Runner): void => m.world.note('serial flow', "Coff'ta seri hattın yalnız TX ve RX kabloları vardır. rtscts, dsrdtr ve xonxoff bir şey değiştirmez.", 'In Coff a serial line has only the wires TX and RX. rtscts, dsrdtr and xonxoff change nothing.');
const waitingBytes = (m: Runner, s: Serial): number => (s.look(), s.inbox(m).length);
const clear = (m: Runner, s: Serial): void => {
  s.look();
  s.inbox(m).length = 0;
};
/** Bytes that have not left yet. */
const leaving = (m: Runner, s: Serial): number => (s.look(), Math.max(0, Math.ceil(((s.done - m.time) * s.baud) / 1e6 / s.format.bits)));
function* readUntil(m: Runner, s: Serial, end: number[], size: number): Steps<Bytes> {
  s.look();
  const got: number[] = [];
  const last = until(m, s.timeout);
  while (got.length < size) {
    const box = s.inbox(m);
    if (!box.length && (yield* wait(last, () => (s.inbox(m).length ? true : undefined), 100)) !== true) break;
    got.push(s.inbox(m).shift()!);
    m.took(2);
    if (end.every((b, i) => got[got.length - end.length + i] === b)) break;
  }
  return some(got);
}
const LINE = [10];
const table: Table = {
  port: field((_, s: Serial) => s.port, (m, s: Serial, v) => {
    const was = s.open;
    if (was) s.end(m);
    s.port = v === null ? null : text(v);
    if (was) s.start(m);
  }),
  name: field((_, s: Serial) => s.port),
  is_open: field((_, s: Serial) => s.open),
  baudrate: setting((s) => s.baud, SET.baudrate),
  bytesize: setting((s) => s.bits, SET.bytesize),
  parity: setting((s) => s.parity, SET.parity),
  stopbits: setting((s) => (s.stop === 1.5 ? new Float(1.5) : s.stop), SET.stopbits),
  timeout: field((_, s: Serial) => s.timeout, (_, s: Serial, v) => void (s.timeout = seconds(v, 'timeout'))),
  write_timeout: field((_, s: Serial) => s.late, (_, s: Serial, v) => void (s.late = seconds(v, 'timeout'))),
  inter_byte_timeout: field((_, s: Serial) => s.gap, (_, s: Serial, v) => void (s.gap = seconds(v, 'timeout'))),
  xonxoff: quiet('xonxoff'),
  rtscts: quiet('rtscts'),
  dsrdtr: quiet('dsrdtr'),
  in_waiting: field(waitingBytes),
  out_waiting: field(leaving),
  BAUDRATES: field(() => [50, 75, 110, 134, 150, 200, 300, 600, 1200, 1800, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 500000, 576000, 921600, 1000000, 1152000, 1500000, 2000000, 2500000, 3000000, 3500000, 4000000]),
  'open()': (m: Runner, s: Serial) => s.start(m),
  'close()': (m: Runner, s: Serial) => s.end(m),
  '__enter__()': (m: Runner, s: Serial) => {
    if (s.port !== null && !s.open) s.start(m);
    return s;
  },
  '__exit__(*args)': (m: Runner, s: Serial) => s.end(m),
  *'read(size=1)'(m: Runner, s: Serial, n: Value): Steps {
    return some(yield* s.take(m, int(n)));
  },
  *'readinto(b)'(m: Runner, s: Serial, v: Value): Steps {
    const to = room(v);
    const back = yield* s.take(m, to.length);
    to.set(back);
    return back.length;
  },
  'read_all()': (m: Runner, s: Serial) => some(s.inbox(m).splice(0, waitingBytes(m, s))),
  *'read_until(expected=None, size=None)'(m: Runner, s: Serial, end: Value, size: Value): Steps {
    return yield* readUntil(m, s, end instanceof Bytes ? Array.from(end.data) : LINE, size === null ? Infinity : int(size));
  },
  *'readline(size=-1, /)'(m: Runner, s: Serial, size: Value): Steps {
    return yield* readUntil(m, s, LINE, size === null || int(size) < 0 ? Infinity : int(size));
  },
  *'readlines(hint=-1, /)'(m: Runner, s: Serial): Steps {
    if (s.timeout === null) m.world.note('serial readlines', 'readlines() timeout olmadan hiç bitmez. Serial(...) içine timeout=1 yaz ya da readline() kullan.', 'readlines() never ends without a timeout. Write timeout=1 in Serial(...), or use readline().');
    const lines: Value[] = [];
    for (;;) {
      const line = yield* readUntil(m, s, LINE, Infinity);
      if (!line.data.length) return lines;
      lines.push(line);
    }
  },
  *'__next__()'(m: Runner, s: Serial): Steps {
    return yield* readUntil(m, s, LINE, Infinity);
  },
  '__iter__()': (_: Runner, s: Serial) => s,
  'write(data, /)': (m: Runner, s: Serial, v: Value) => s.write(m, bytesOf(v)),
  *'writelines(lines, /)'(m: Runner, s: Serial, v: Value): Steps {
    for (const line of (m.items(v) ?? []) as Value[]) s.write(m, bytesOf(line));
    return null;
  },
  *'flush()'(m: Runner, s: Serial): Steps {
    s.look();
    if (s.done > m.time) yield* wait(s.done);
    return null;
  },
  'reset_input_buffer()': clear,
  'reset_output_buffer()': (_: Runner, s: Serial) => s.look(),
  'flushInput()': clear,
  'flushOutput()': (_: Runner, s: Serial) => s.look(),
  'inWaiting()': waitingBytes,
  'isOpen()': (_: Runner, s: Serial) => s.open,
  'readable()': () => true,
  'writable()': () => true,
  'seekable()': () => false,
  'fileno()': () => 3,
  'cancel_read()': () => null,
  'cancel_write()': () => null,
  *'send_break(duration=0.25)'(m: Runner, s: Serial, v: Value): Steps {
    s.look();
    if (s.pins) m.world.drive(s.pins.tx.n, 'low');
    yield* wait(m.time + float(v) * 1e6);
    if (s.pins) m.world.drive(s.pins.tx.n, 'high');
    return null;
  },
  '__repr__()': (_: Runner, s: Serial) => {
    const show = (v: Value) => (v === null ? 'None' : v instanceof Float ? (Number.isInteger(v.v) ? v.v.toFixed(1) : String(v.v)) : String(v as number));
    const yes = (v: boolean) => (v ? 'True' : 'False');
    return `Serial<id=0x7f8e2c1d90, open=${yes(s.open)}>(port=${s.port === null ? 'None' : `'${s.port as string}'`}, baudrate=${s.baud}, bytesize=${s.bits}, parity='${s.parity}', stopbits=${s.stop}, timeout=${show(s.timeout)}, xonxoff=${yes(s.rest.xonxoff)}, rtscts=${yes(s.rest.rtscts)}, dsrdtr=${yes(s.rest.dsrdtr)})`;
  },
};
const SERIAL = kind(
  "Serial(port=None, baudrate=9600, bytesize=8, parity='N', stopbits=1, timeout=None, xonxoff=False, rtscts=False, write_timeout=None, dsrdtr=False, inter_byte_timeout=None, exclusive=None)",
  (m: Runner, cls: Class, port: Value, baud: Value, bits: Value, parity: Value, stop: Value, timeout: Value, xonxoff: Value, rtscts: Value, late: Value, dsrdtr: Value, gap: Value) => {
    const s = new Serial(cls);
    s.port = port === null ? null : typeof bare(port) === 'string' ? text(port) : raise(VALUE_ERROR, `"port" must be None or a string, not <class '${typeOf(port).name}'>`);
    SET.baudrate(s, baud);
    SET.bytesize(s, bits);
    SET.parity(s, parity);
    SET.stopbits(s, stop);
    s.timeout = seconds(timeout, 'timeout');
    s.late = seconds(late, 'timeout');
    s.gap = seconds(gap, 'timeout');
    s.rest = { xonxoff: m.truth(xonxoff), rtscts: m.truth(rtscts), dsrdtr: m.truth(dsrdtr) };
    if (s.rest.xonxoff || s.rest.rtscts || s.rest.dsrdtr) flow(m);
    if (s.port !== null) s.start(m);
    return s;
  },
  { __module__: 'serial.serialposix', ...table },
);
const names = {
  FIVEBITS: 5, SIXBITS: 6, SEVENBITS: 7, EIGHTBITS: 8, PARITY_NONE: 'N', PARITY_EVEN: 'E', PARITY_ODD: 'O', PARITY_MARK: 'M', PARITY_SPACE: 'S', STOPBITS_ONE: 1, STOPBITS_ONE_POINT_FIVE: new Float(1.5), STOPBITS_TWO: 2,
  SerialException: SERIAL_EXCEPTION, SerialTimeoutException: TIMEOUT, PortNotOpenError: NOT_OPEN,
};
computer('serial', { __version__: '3.5', VERSION: '3.5', LF: new Bytes(Uint8Array.of(10)), CR: new Bytes(Uint8Array.of(13)), Serial: SERIAL, ...names });
computer('serial.serialutil', names);
computer('serial.tools', {});
/** The lines that a computer shows. On a Raspberry Pi without USB cables that is the one of the board. */
computer('serial.tools.list_ports', { '_first()': (m: Runner) => `/dev/${m.world.chip.model === '5' ? 'ttyAMA10' : Object.entries(placesOf(m.world.chip.model)).find(([name, p]) => p === 'pins' && name !== 'serial0')![0]}` }, `
class ListPortInfo:
    def __init__(self, device):
        self.device = device
        self.name = device.rsplit('/', 1)[-1]
        self.description = self.name
        self.hwid = 'n/a'
        self.vid = self.pid = self.serial_number = self.manufacturer = self.product = None
    def __str__(self):
        return f'{self.device} - {self.description}'
    def __iter__(self):
        return iter((self.device, self.description, self.hwid))
def comports(include_links=False):
    return [ListPortInfo(_first())]
def grep(regexp, include_links=False):
    import re
    return (p for p in comports() if re.search(regexp, p.device, re.I))
`);
