import { mode } from '../../core.ts';
import { shift } from '../../libraries/spi.ts';
import { core } from '../modules/board.ts';
import { I2c } from '../modules/i2c.ts';
import type { Pin } from '../modules/pins.ts';
import { Uart } from '../modules/uart.ts';
import { data, int, kind, room } from '../native.ts';
import type { Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, hinted, Instance, raise, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { exchange, pinOf, PINS, type Mode, type SchoolPin } from './pins.ts';

/** The lines on which the micro:bit talks to other chips: i2c, spi and uart. They are there without making them first. */

/** A pin as the classes of the other boards want it. */
const lineOf = (p: SchoolPin): Pin => ({ n: p.n, lend: () => undefined }) as unknown as Pin;
const pin = (n: number): SchoolPin => PINS[`pin${n}`]!;
const chosen = (v: Value, usual: number): SchoolPin => (v === null ? pin(usual) : pinOf(v));

// ---- I2C

/** Microseconds that a part may hold the line. */
const PATIENCE = 50_000;
const KIND = kind('I2C', undefined);
interface Wire {
  bus: I2c;
  sda: SchoolPin;
  scl: SchoolPin;
}
const wire = (m: Runner): Wire => m.keep('microbit i2c', () => wired(m, pin(20), pin(19), 100_000));
function wired(m: Runner, sda: SchoolPin, scl: SchoolPin, hertz: number): Wire {
  const bus = new I2c(KIND, 0, lineOf(scl), lineOf(sda), hertz, PATIENCE);
  bus.begin(m);
  return { bus, sda, scl };
}
/** Pins that the program chose before, and that nobody works on any more. */
const swapped = (m: Runner, before: SchoolPin, now: SchoolPin, to: Mode): void => void exchange(m, before, now, to);

export const I2C = new Instance(
  kind('MicroBitI2C', undefined, {
    'init(freq=100000, sda=None, scl=None)': (m: Runner, _: Value, freq: Value, sda: Value, scl: Value) => {
      const w = wire(m);
      const [a, b] = [chosen(sda, 20), chosen(scl, 19)];
      swapped(m, w.sda, a, 'i2c');
      swapped(m, w.scl, b, 'i2c');
      Object.assign(w, wired(m, a, b, Math.max(1, int(freq))));
    },
    'scan()': (m: Runner) => wire(m).bus.scan(m),
    *'read(addr, n, repeat=False)'(m: Runner, _: Value, address: Value, n: Value): Steps {
      const count = int(n);
      if (count < 0) raise(VALUE_ERROR, 'invalid number of bytes');
      return new Bytes(Uint8Array.from(yield* wire(m).bus.get(m, int(address), count)));
    },
    *'write(addr, buf, repeat=False)'(m: Runner, _: Value, address: Value, buf: Value): Steps {
      yield* wire(m).bus.put(m, int(address), data(buf));
      return null;
    },
  }),
);

// ---- SPI

interface Shift {
  sclk: SchoolPin;
  mosi: SchoolPin;
  miso: SchoolPin;
  hertz: number;
  mode: number;
  on: boolean;
}
const line = (m: Runner): Shift => m.keep('microbit spi', () => ({ sclk: pin(13), mosi: pin(15), miso: pin(14), hertz: 1_000_000, mode: 0, on: false }));
function swap(m: Runner, bytes: ArrayLike<number>): number[] {
  const s = line(m);
  if (!s.on) hinted(VALUE_ERROR, 'SPI hattı henüz açık değil. Önce spi.init() yaz.', 'The SPI line is not open yet. Write spi.init() first.', 'SPI not initialised');
  m.took(10);
  return bytes.length ? shift(core(m), { clock: s.sclk.n, out: s.mosi.n, in: s.miso.n, mode: s.mode }, bytes, s.hertz) : [];
}
export const SPI = new Instance(
  kind('MicroBitSPI', undefined, {
    'init(baudrate=1000000, bits=8, mode=0, *, sclk=None, mosi=None, miso=None)': (m: Runner, _: Value, baud: Value, bits: Value, way: Value, sclk: Value, mosi: Value, miso: Value) => {
      const s = line(m);
      if (int(bits) !== 8) hinted(VALUE_ERROR, 'SPI hattı burada yalnız 8 bitlik baytlarla çalışır, bits=8 yaz.', 'The SPI line only works with bytes of 8 bits here, so write bits=8.', 'bits must be 8');
      const [a, b, c] = [chosen(sclk, 13), chosen(mosi, 15), chosen(miso, 14)];
      swapped(m, s.sclk, a, 'spi');
      swapped(m, s.mosi, b, 'spi');
      swapped(m, s.miso, c, 'spi');
      Object.assign(s, { sclk: a, mosi: b, miso: c, hertz: Math.max(1, int(baud)), mode: int(way) & 3, on: true });
      mode(core(m), a.n, 'out');
      mode(core(m), b.n, 'out');
      mode(core(m), c.n, 'in');
    },
    'write(buf, /)': (m: Runner, _: Value, buf: Value) => void swap(m, data(buf)),
    'read(nbytes, out=0, /)': (m: Runner, _: Value, n: Value, out: Value) => {
      const count = int(n);
      if (count < 0) raise(VALUE_ERROR, 'invalid number of bytes');
      return new Bytes(Uint8Array.from(swap(m, new Uint8Array(count).fill(int(out)))));
    },
    'write_readinto(out, in, /)': (m: Runner, _: Value, out: Value, into: Value) => {
      const [from, to] = [data(out), room(into)];
      if (from.length !== to.length) raise(VALUE_ERROR, 'write and read buffers must be the same length');
      to.set(swap(m, from));
    },
  }),
);

// ---- the serial line

/** Bytes that wait until the program reads them. */
const BOX = 64;
const COMPUTER = 115_200;
const SERIAL = kind('UART', undefined);
interface Talk {
  line: Uart;
  tx: SchoolPin | undefined;
  rx: SchoolPin | undefined;
}
const talk = (m: Runner): Talk => m.keep('microbit uart', () => ({ line: new Uart(SERIAL, 0, true), tx: undefined, rx: undefined }));
const some = (list: number[]): Value => (list.length ? new Bytes(Uint8Array.from(list)) : null);

export const UART = new Instance(
  kind('MicroBitUART', undefined, {
    ODD: 1,
    EVEN: 0,
    'init(baudrate=9600, bits=8, parity=None, stop=1, *, pins=None, tx=None, rx=None)': (m: Runner, _: Value, baud: Value, bits: Value, parity: Value, stop: Value, pins: Value, tx: Value, rx: Value) => {
      const t = talk(m);
      const hertz = int(baud);
      if (hertz <= 0) raise(VALUE_ERROR, 'invalid baudrate');
      // Older programs give both pins at once.
      if (pins !== null) {
        const two = m.items(bare(pins)) ?? raise(TYPE_ERROR, `object '${typeOf(pins).name}' isn't a tuple or list`);
        if (two.length !== 2) hinted(VALUE_ERROR, 'pins iki pin ister, önce yollayan sonra alan: uart.init(tx=pin0, rx=pin1)', 'pins takes two pins, first the one that sends and then the one that receives: uart.init(tx=pin0, rx=pin1)', `requested length 2 but object has length ${two.length}`);
        [tx, rx] = two as [Value, Value];
      }
      const [a, b] = [tx === null ? undefined : pinOf(tx), rx === null ? undefined : pinOf(rx)];
      t.line.end(m);
      const outside = !!(a ?? b);
      const next = new Uart(SERIAL, 0, !outside);
      Object.assign(next, { baud: hertz, bits: int(bits), parity, stop: int(stop), rxbuf: BOX, gap: Math.floor(13_000 / hertz) + 1, tx: a && lineOf(a), rx: b && lineOf(b) });
      Object.assign(t, { line: next, tx: a, rx: b });
      next.begin(m);
      m.out = outside ? (bytes) => void next.write(m, Uint8Array.from(bytes, (c) => c.charCodeAt(0))) : undefined;
      if (outside) m.world.note('microbit uart', `uart.init pinleri kullanınca print() de o pinlere yazar, bilgisayardaki seri pencere boş kalır. Bilgisayara dönmek için uart.init(115200) yaz.`, 'After uart.init with pins, print() writes to these pins as well, and the serial window on the computer stays empty. Write uart.init(115200) to go back to the computer.');
      else if (hertz !== COMPUTER) m.world.note('microbit baud', `USB hattı artık ${hertz} hızında. Bilgisayardaki seri pencerelerin çoğu 115200 bekler ve bozuk harfler gösterir. uart.init(115200) yazman yeterli.`, `The USB line now goes at ${hertz}. Most serial windows on a computer expect 115200 and show broken letters. Write uart.init(115200).`);
    },
    'any()': (m: Runner) => talk(m).line.inbox(m).length > 0,
    *'read(nbytes=None, /)'(m: Runner, _: Value, n: Value): Steps {
      return some(yield* talk(m).line.take(m, (box) => (n !== null && int(n) >= 0 && box.length >= int(n) ? int(n) : undefined)));
    },
    *'readline()'(m: Runner): Steps {
      return some(yield* talk(m).line.take(m, (box) => (box.includes(10) ? box.indexOf(10) + 1 : undefined)));
    },
    *'readinto(buf, nbytes=None, /)'(m: Runner, _: Value, buf: Value, n: Value): Steps {
      const to = room(buf);
      const most = n === null ? to.length : Math.min(to.length, int(n));
      const got = yield* talk(m).line.take(m, (box) => (box.length >= most ? most : undefined));
      to.set(got.slice(0, most));
      return Math.min(got.length, most) || null;
    },
    'write(buf, /)': (m: Runner, _: Value, buf: Value) => talk(m).line.write(m, data(buf)),
  }),
);
