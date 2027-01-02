import type { Chip } from './chip.ts';
import { pinOf } from './chips.ts';
import type { Packing } from './outside.ts';
import type { Flag, Part } from './part.ts';

const CHECKS = ['N', 'N', 'E', 'O'] as const;

/** A serial line. Each byte takes as long as the divider UBRR says, going out as well as coming in. */
export class Usart implements Part {
  /** The earlier of the two moments below. */
  due = Infinity;
  private readonly chip: Chip;
  private readonly n: number;
  private readonly rx: number;
  private readonly tx: number;
  private readonly received: Flag;
  private readonly empty: Flag;
  private readonly sent: Flag;
  /** A byte leaves until this cycle, and another one waits behind it. */
  private busy = Infinity;
  private waiting = -1;
  /** When the next byte has come in. */
  private comes = Infinity;
  /** Bytes that the program has not read yet. Two fit, and a third one waits at the door. */
  private box: number[] = [];
  private lost = false;
  private a = 0;
  private b = 0;
  private packing: Packing;
  private open = false;

  constructor(chip: Chip, n: number) {
    this.chip = chip;
    this.n = n;
    const { pins, names } = chip.plan;
    this.rx = pinOf(pins[`RXD${n}`]!);
    this.tx = pinOf(pins[`TXD${n}`]!);
    const name = names.includes(`USART${n}_RX`) ? `USART${n}` : 'USART';
    this.received = chip.source(`${name}_RX`, false);
    this.empty = chip.source(`${name}_UDRE`, false);
    this.sent = chip.source(`${name}_TX`);
    this.packing = this.settings();
    chip.on(`UDR${n}`, (v) => this.write(v), () => this.read());
    chip.view(`UDR${n}`, () => this.box[0] ?? this.last);
    chip.on(`UCSR${n}A`, (v) => this.status(v), () => this.a | (Number(this.received.up) << 7) | (Number(this.sent.up) << 6) | (Number(this.empty.up) << 5) | (this.lost ? 8 : 0));
    chip.on(`UCSR${n}B`, (v) => this.control(v), () => this.b);
    for (const r of [`UCSR${n}C`, `UBRR${n}L`, `UBRR${n}H`]) {
      const at = chip.at(r);
      chip.cpu.writes[at] = (v) => {
        // A new speed counts as soon as its low byte is there.
        chip.cpu.data[at] = r.endsWith('H') ? v & 15 : v;
        if (!r.endsWith('H')) this.tune();
      };
    }
    chip.parts.push(this);
  }

  reset(): void {
    Object.assign(this, { due: Infinity, busy: Infinity, waiting: -1, comes: Infinity, box: [], lost: false, a: 0, b: 0 });
    this.chip.cpu.data[this.chip.at(`UCSR${this.n}C`)] = 6;
    this.empty.up = true;
    this.take();
    this.tune();
  }

  private settings(): Packing {
    const { chip, n } = this;
    const { data } = chip.cpu;
    const c = data[chip.at(`UCSR${n}C`)]!;
    const divider = data[chip.at(`UBRR${n}L`)]! | (data[chip.at(`UBRR${n}H`)]! << 8);
    const size = ((c >> 1) & 3) | (this.b & 4);
    return { baud: chip.hertz / ((this.a & 2 ? 8 : 16) * (divider + 1)), data: size > 3 ? 9 : 5 + size, check: CHECKS[(c >> 4) & 3]!, stop: c & 8 ? 2 : 1 };
  }
  private tune(): void {
    const { chip, n } = this;
    const mode = chip.cpu.data[chip.at(`UCSR${n}C`)]! >> 6;
    if (mode && this.b & 24) chip.missing(`UMSEL${n}1`, `Program seri hattı UCSR${n}C ile eşzamanlı (saatli) kipe aldı. Burada yalnız saatsiz kip (UART) var: UMSEL bitlerini 0 yap. Saatli haberleşme için SPI kullan.`, `The program put the serial line into a mode with a clock (UCSR${n}C). Only the mode without one (UART) is built here: set the UMSEL bits to 0. For talking with a clock use SPI.`);
    const before = this.packing;
    this.packing = this.settings();
    if (!this.open) return;
    const { packing } = this;
    if (packing.baud !== before.baud || packing.data !== before.data || packing.check !== before.check || packing.stop !== before.stop) chip.outside.serial.listen(n, this.rx, packing);
    this.hear();
  }
  /** Cycles for one byte with everything around it. */
  private get length(): number {
    const { data, check, stop, baud } = this.packing;
    return ((1 + data + (check === 'N' ? 0 : 1) + stop) * this.chip.hertz) / baud;
  }

  private status(v: number): void {
    if (v & this.chip.cpu.mask & 64) this.sent.clear();
    const before = this.a;
    this.a = v & 3;
    if (before !== this.a) this.tune();
  }
  private control(v: number): void {
    const { chip, n } = this;
    const before = this.b;
    this.b = v & 0xfd;
    if ((before ^ v) & 8) this.take();
    this.received.allow(!!(v & 128));
    this.sent.allow(!!(v & 64));
    this.empty.allow(!!(v & 32));
    if ((before ^ v) & 16) {
      this.open = !!(v & 16);
      this.box = [];
      this.lost = false;
      this.received.clear();
      this.packing = this.settings();
      chip.outside.serial.listen(n, this.rx, this.open ? this.packing : undefined);
      // Its own port does not make it an output any more.
      chip.pins.own(this.rx, this.open ? () => (chip.pins.out(this.rx) ? undefined : (chip.pins.plain(this.rx) as 'up' | undefined)) : undefined);
      this.comes = Infinity;
      this.hear();
    } else if ((before ^ v) & 4) this.tune();
  }
  /** The sender holds its pin at 1 while nothing leaves. Switched off in the middle of a byte it still sends it. */
  private take(): void {
    const { pins } = this.chip;
    pins.own(this.tx, this.b & 8 || this.busy < Infinity ? () => 'high' : undefined);
  }

  // Sending

  private write(v: number): void {
    // That everything has left (TXC) stays noted until the program or its interrupt clears it, also when a new byte follows.
    if (!(this.b & 8)) return;
    if (this.busy === Infinity) this.send(v, this.chip.cycle);
    else {
      this.waiting = v;
      this.empty.clear();
    }
  }
  private send(v: number, from: number): void {
    const { chip, packing } = this;
    this.busy = from + this.length;
    chip.outside.serial.say(this.n, this.tx, v, packing, chip.micros(from));
    this.plan();
  }

  // Receiving

  /** Asks whether anything is on its way. */
  hear(): void {
    if (!this.open) return;
    const at = this.chip.outside.serial.next(this.n, this.chip.now);
    const cycle = at === Infinity ? Infinity : Math.max(this.chip.cycle, this.chip.cycleAt(at));
    if (cycle === this.comes) return;
    this.comes = cycle;
    this.plan();
  }
  private read(): number {
    const v = this.box.shift() ?? this.last;
    this.last = v;
    this.lost = false;
    if (!this.box.length) this.received.clear();
    return v;
  }
  private last = 0;

  private plan(): void {
    this.due = Math.min(this.busy, this.comes);
    this.chip.think();
  }
  act(): void {
    const { cycle, outside } = this.chip;
    if (this.comes <= cycle) {
      const byte = outside.serial.take(this.n);
      if (this.box.length < 3) {
        this.box.push(byte);
        this.received.raise();
      } else {
        this.lost = true;
        outside.note(`usart lost ${this.n}`, `Seri hattan gelen baytlar kayboldu: program UDR${this.n} yazmacını yeterince sık okumuyor. İçine yalnız birkaç bayt sığar.`, `Bytes from the serial line are lost: the program does not read UDR${this.n} often enough. Only a few bytes fit into it.`);
      }
      this.comes = Infinity;
      this.hear();
    }
    if (this.busy <= cycle) {
      const from = this.busy;
      this.busy = Infinity;
      if (this.waiting >= 0) {
        const v = this.waiting;
        this.waiting = -1;
        this.send(v, from);
        this.empty.raise();
      } else {
        this.sent.raise();
        if (!(this.b & 8)) this.take();
      }
    }
    this.plan();
  }
}
