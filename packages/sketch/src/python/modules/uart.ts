import { mode } from '../../core.ts';
import { Format, type Ear } from '../../uart.ts';
import { data, int, kind, room, type Table } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { Bytes, Class, hinted, Instance, raise, VALUE_ERROR, type Value } from '../value.ts';
import { choices, core, each, either, familyOf, given, nameOf } from './board.ts';
import { pinOf, type Pin } from './pins.ts';

/** machine.UART: bytes over two wires. Number 0 of the ESP boards goes to the computer. */
export class Uart extends Instance {
  readonly id: number;
  tx: Pin | undefined;
  rx: Pin | undefined;
  baud = 115200;
  bits = 8;
  parity: Value = null;
  stop = 1;
  /** Milliseconds to wait for the first byte and between two bytes. */
  timeout = 0;
  gap = 0;
  rxbuf = 256;
  txbuf = 256;
  invert = 0;
  /** This line goes to the computer. */
  readonly repl: boolean;
  private ear: Ear | undefined;
  /** Moment at which the last byte has left. */
  done = 0;

  constructor(cls: Class, id: number, repl: boolean) {
    super(cls);
    this.id = id;
    this.repl = repl;
  }

  begin(m: Runner): void {
    const { bus } = m.world;
    if (this.repl) return;
    this.done = m.time;
    if (this.rx) {
      this.rx.lend('UART');
      mode(core(m), this.rx.n, 'up');
      this.ear = bus.listen(this.rx.n, this.baud, this.rxbuf, this.format);
    }
    if (this.tx) {
      if (this.rx) bus.crossed?.(this.rx.n, this.tx.n);
      this.tx.lend('UART');
      // The line rests at 1.
      if (bus.wired(this.tx.n)) m.world.drive(this.tx.n, 'high');
    }
  }
  /** As `parity` says it: None, 0 for even and 1 for odd. */
  private get format(): Format {
    return new Format(this.bits, this.parity === null ? 'N' : int(this.parity) & 1 ? 'O' : 'E', this.stop);
  }
  end(m: Runner): void {
    if (this.rx && this.ear) m.world.bus.leave(this.rx.n);
    this.ear = undefined;
  }

  /** Bytes that the program has not read yet. What it reads it takes out of the list. */
  inbox(m: Runner): number[] {
    if (this.repl) return m.world.inbox;
    if (!this.ear) return [];
    const bytes = this.ear.bytes();
    const { odd, strange } = this.ear;
    if (odd !== undefined) m.world.note(`speed uart ${this.id}`, `Karşı taraf ${odd} hızında konuşuyor, UART(${this.id}) ise ${this.baud} hızında dinliyor: baytlar bozuk gelir. İki hız aynı olmalı: baudrate=${odd}`, `The other side talks at ${odd} baud, but UART(${this.id}) listens at ${this.baud}: the bytes come out wrong. Both need the same speed: baudrate=${odd}`);
    else if (strange) {
      const [mine, other] = [this.format, strange].map(({ data: bits, check, stop }) => `bits=${bits}, parity=${{ N: 'None', E: '0', O: '1' }[check]}, stop=${stop}`);
      m.world.note(`format uart ${this.id}`, `Karşı taraf baytları ${other} ile yolluyor, UART(${this.id}) ise ${mine} bekliyor: baytlar bozuk gelir ya da kaybolur. İki tarafta aynı olmalı.`, `The other side sends its bytes with ${other}, but UART(${this.id}) expects ${mine}: bytes come out wrong or get lost. Both need the same.`);
    }
    return bytes;
  }

  /** Sends bytes. They leave on their own, but only so many can wait. */
  write(m: Runner, bytes: Uint8Array): number {
    m.took(20 + bytes.length);
    const chars = Array.from(bytes, (b) => String.fromCharCode(b)).join('');
    if (this.repl) {
      m.write(chars);
      return bytes.length;
    }
    if (!this.tx || !this.baud) return bytes.length;
    const each = (this.format.bits * 1e6) / this.baud;
    const from = Math.max(this.done, m.time);
    m.world.bus.say(this.tx.n, chars, this.baud, (from - m.time) / 1e6, this.format);
    this.done = from + bytes.length * each;
    m.time = Math.max(m.time, this.done - (this.txbuf + 32) * each);
    return bytes.length;
  }

  /** Takes bytes until `enough` says how many, or until nothing more comes. */
  *take(m: Runner, enough: (box: number[]) => number | undefined): Steps<number[]> {
    m.took(20);
    let seen = this.inbox(m).length;
    for (;;) {
      const n = enough(this.inbox(m));
      if (n !== undefined) return this.inbox(m).splice(0, n);
      const pause = (seen ? Math.max(this.gap, this.timeout) : this.timeout) * 1000;
      if (pause <= 0) break;
      const more = yield* wait(m.time + pause, () => (this.inbox(m).length > seen ? true : undefined), 100);
      if (more !== true) break;
      seen = this.inbox(m).length;
    }
    return this.inbox(m).splice(0);
  }

  /** For `select.poll`. */
  ready(m: Runner): { read: boolean; write: boolean } {
    return { read: this.inbox(m).length > 0, write: true };
  }

  show(m: Runner): string {
    const { id, baud, bits, stop, tx, rx, txbuf, rxbuf, timeout, gap } = this;
    const parity = this.parity === null ? 'None' : String(this.parity as number);
    const head = `UART(${id}, baudrate=${baud}, bits=${bits}, parity=${parity}, stop=${stop}, tx=${tx?.n ?? -1}, rx=${rx?.n ?? -1}`;
    if (familyOf(m) === 'rp2040') return `${head}, txbuf=${txbuf}, rxbuf=${rxbuf}, timeout=${timeout}, timeout_char=${Math.max(1, gap)}, invert=None, irq=0)`;
    return `${head}, rts=-1, cts=-1, txbuf=${txbuf}, rxbuf=${rxbuf}, timeout=${timeout}, timeout_char=${gap}, irq=0)`;
  }
}

/** Which UART a pin of the Pico belongs to. */
const lineOf = (n: number): number => (((n + 4) >> 3) & 1);

function check(m: Runner, id: number, pin: Pin, tx: boolean): void {
  const { n } = pin;
  const newer = m.world.chip.model.startsWith('rp2350');
  const fits = (k: number) => (newer ? k % 2 : k % 4) === (tx ? 0 : 1);
  if (!pin.outside && fits(n) && lineOf(n) === id) return;
  const role = tx ? 'TX' : 'RX';
  const name = nameOf(m, n);
  const can = choices(m).filter((k) => fits(k) && lineOf(k) === id).map((k) => nameOf(m, k));
  const words = `bad ${role} pin`;
  if (!pin.outside && fits(n))
    hinted(VALUE_ERROR, `${name} UART(${id}) için değil, UART(${1 - id}) için ${role} olabilir. UART(${1 - id}, ...) yaz ya da şu pinlerden birini seç: ${either(can, 'ya da')}.`, `${name} can be ${role} of UART(${1 - id}), but not of UART(${id}). Write UART(${1 - id}, ...), or choose ${either(can, 'or')}.`, words);
  hinted(VALUE_ERROR, `${name} ${role} olamaz. UART(${id}) için ${role} şunlar olabilir: ${either(can, 'ya da')}.`, `${name} cannot be ${role}. ${role} of UART(${id}) can be ${either(can, 'or')}.`, words);
}

/** Pins of each line when the program names none. */
function usual(m: Runner, id: number): { tx?: number; rx?: number } | undefined {
  const { family, model } = m.world.chip;
  if (family === 'rp2040') return [{ tx: 0, rx: 1 }, { tx: 4, rx: 5 }][id];
  if (family === 'esp8266') return [{ tx: 1, rx: 3 }, { tx: 2 }][id];
  if (id === 0) return model === 'esp32' ? { tx: 1, rx: 3 } : {};
  if (id === 1) return { tx: 10, rx: 9 };
  return id === 2 && /^esp32$|s3/.test(model) ? { tx: 17, rx: 16 } : undefined;
}

type Settings = [baud: Value, bits: Value, parity: Value, stop: Value, tx: Value, rx: Value, timeout: Value, gap: Value, txbuf: Value, rxbuf: Value];
function set(m: Runner, self: Uart, [baud, bits, parity, stop, tx, rx, timeout, gap, txbuf, rxbuf]: Settings): void {
  const pico = familyOf(m) === 'rp2040';
  if (given(baud)) self.baud = int(baud);
  if (self.baud < 0) raise(VALUE_ERROR, 'invalid baudrate');
  if (given(bits)) self.bits = int(bits);
  if (parity !== undefined && typeof parity !== 'symbol') self.parity = parity;
  if (given(stop)) self.stop = int(stop);
  if (given(timeout)) self.timeout = int(timeout);
  if (given(gap)) self.gap = int(gap);
  if (given(txbuf)) self.txbuf = Math.max(32, int(txbuf));
  if (given(rxbuf)) self.rxbuf = Math.max(32, int(rxbuf));
  for (const [v, isTx] of [[tx, true], [rx, false]] as const) {
    if (!given(v)) continue;
    const p = pinOf(m, v);
    if (pico) check(m, self.id, p, isTx);
    if (isTx) self.tx = p;
    else {
      self.end(m);
      self.rx = p;
    }
  }
  if (self.tx && self.tx === self.rx) m.world.note('uart same', `TX ve RX için aynı pin yazılmış: ${nameOf(m, self.tx.n)}. İki ayrı pin gerekir.`, `TX and RX are the same pin: ${nameOf(m, self.tx.n)}. Two pins are needed.`);
  self.begin(m);
}

const some = (list: number[]): Value => (list.length ? new Bytes(Uint8Array.from(list)) : null);
const WAYS = (first: string) => `(${first}bits=..., parity=..., stop=..., *, tx=None, rx=None, timeout=..., timeout_char=..., txbuf=..., rxbuf=..., cts=None, rts=None, invert=..., flow=...)`;

const UART = each((family) => {
  const table: Table = {
    ...(family !== 'esp8266' && { INV_TX: family === 'rp2040' ? 1 : 32, INV_RX: family === 'rp2040' ? 2 : 4 }),
    [`init${WAYS('baudrate=..., ')}`]: (m: Runner, self: Uart, ...v: Value[]) => set(m, self, v.slice(0, 10) as Settings),
    'deinit()': (m: Runner, self: Uart) => self.end(m),
    'any()': (m: Runner, self: Uart) => self.inbox(m).length,
    *'read(nbytes=None, /)'(m: Runner, self: Uart, n: Value): Steps {
      return some(yield* self.take(m, (box) => (n !== null && int(n) >= 0 && box.length >= int(n) ? int(n) : undefined)));
    },
    *'readline()'(m: Runner, self: Uart): Steps {
      return some(yield* self.take(m, (box) => (box.includes(10) ? box.indexOf(10) + 1 : undefined)));
    },
    *'readinto(buf, nbytes=None, /)'(m: Runner, self: Uart, buf: Value, n: Value): Steps {
      const to = room(buf);
      const most = n === null ? to.length : Math.min(to.length, int(n));
      const got = yield* self.take(m, (box) => (box.length >= most ? most : undefined));
      const here = got.slice(0, most);
      to.set(here);
      return here.length || null;
    },
    'write(buf, /)': (m: Runner, self: Uart, buf: Value) => self.write(m, data(buf)),
    'txdone()': (m: Runner, self: Uart) => m.time >= self.done,
    'flush()': (m: Runner, self: Uart) => m.sleep(Math.max(0, self.done - m.time)),
    'sendbreak()': (m: Runner, self: Uart) => m.sleep(13e6 / Math.max(1, self.baud)),
    '__str__()': (m: Runner, self: Uart) => self.show(m),
    '__repr__()': (m: Runner, self: Uart) => self.show(m),
  };
  return kind(`UART${WAYS('id, baudrate=115200, ')}`, (m: Runner, cls: Class, number: Value, ...v: Value[]) => {
    const id = int(number);
    const pins = usual(m, id);
    if (!pins) {
      const ids = [0, 1, 2].filter((i) => usual(m, i)).map((i) => `UART(${i})`);
      hinted(VALUE_ERROR, `Bu çipte UART(${id}) yok, ${either(ids, 'ya da')} yaz.`, `This chip has no UART(${id}). Write ${either(ids, 'or')}.`, `UART(${id}) doesn't exist`);
    }
    const uart = new Uart(cls, id, family !== 'rp2040' && id === 0);
    const [tx, rx] = [v[4], v[5]];
    if (!given(tx) && pins!.tx !== undefined) uart.tx = pinOf(m, pins!.tx);
    if (!given(rx) && pins!.rx !== undefined) uart.rx = pinOf(m, pins!.rx);
    if (m.world.chip.model === 'esp32' && id === 1 && !given(tx) && !given(rx)) m.world.note(`uart pins ${id}`, `UART(${id}) için pinleri de yaz: UART(${id}, baudrate=9600, tx=17, rx=16)`, `UART(${id}) needs its pins as well: UART(${id}, baudrate=9600, tx=17, rx=16)`);
    set(m, uart, v.slice(0, 10) as Settings);
    return uart;
  }, table);
});
export const uartClass = (m: Runner | undefined): Class => UART[m ? familyOf(m) : 'rp2040'];
