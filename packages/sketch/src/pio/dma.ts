import { beside, type Worker } from '../beside.ts';
import type { World } from '../machine.ts';
import type { Pio } from './pio.ts';

/**
 * The DMA of the Pico: channels that copy numbers from one place to another without the program, most often from a list
 * into the inbox of a state machine. RP2040 data sheet 2.5, RP2350 12.6. Everything has an address, as on the chip.
 */

/** Fields of the control register: name, lowest bit, bits, and whether it can only be read. */
export type CtrlField = readonly [name: string, low: number, count: number, fixed?: boolean];
const FIELDS: readonly (readonly CtrlField[])[] = [
  [['enable', 0, 1], ['high_pri', 1, 1], ['size', 2, 2], ['inc_read', 4, 1], ['inc_write', 5, 1], ['ring_size', 6, 4], ['ring_sel', 10, 1], ['chain_to', 11, 4], ['treq_sel', 15, 6], ['irq_quiet', 21, 1], ['bswap', 22, 1], ['sniff_en', 23, 1], ['busy', 24, 1, true], ['write_err', 29, 1], ['read_err', 30, 1], ['ahb_err', 31, 1, true]],
  [['enable', 0, 1], ['high_pri', 1, 1], ['size', 2, 2], ['inc_read', 4, 1], ['inc_read_rev', 5, 1], ['inc_write', 6, 1], ['inc_write_rev', 7, 1], ['ring_size', 8, 4], ['ring_sel', 12, 1], ['chain_to', 13, 4], ['treq_sel', 17, 6], ['irq_quiet', 23, 1], ['bswap', 24, 1], ['sniff_en', 25, 1], ['busy', 26, 1, true], ['write_err', 29, 1], ['read_err', 30, 1], ['ahb_err', 31, 1, true]],
];
/** Values of treq_sel: the four timers, and none at all. */
const TIMER0 = 0x3b;
const ALWAYS = 0x3f;

/** Where the registers of the PIOs and of the DMA lie, and the memory. Chapter 2.2 of both data sheets. */
const PIO0 = 0x50200000;
const TXF = 0x10;
const RXF = 0x20;
const DMA = 0x50000000;
const RAM = 0x20010000;
export const queueAddress = (n: number, out: boolean): number => PIO0 + (n >> 2) * 0x100000 + (out ? RXF : TXF) + (n & 3) * 4;
export const channelAddress = (n: number): number => DMA + n * 0x40;

export interface Channel {
  readonly n: number;
  read: number;
  write: number;
  /** Transfers that are left, and those of the next start. */
  left: number;
  count: number;
  ctrl: number;
  busy: boolean;
  claimed: boolean;
  /** It has finished and nobody has heard of it yet. */
  done: boolean;
  /** Moment of the next transfer when a timer sets the pace. */
  due: number;
}

export class Dma implements Worker {
  readonly channels: readonly Channel[];
  readonly fields: readonly CtrlField[];
  /** Transfers in a microsecond that each of the four timers allows. */
  readonly timers: (number | undefined)[] = [undefined, undefined, undefined, undefined];
  /** Somebody has finished. */
  news = false;
  private readonly world: World;
  private readonly pio: Pio;
  private readonly places: { at: number; bytes: Uint8Array }[] = [];
  private top = RAM;
  /** Starts at the same moment, so that two channels that start each other cannot go on for ever. */
  private starts = 0;

  constructor(world: World, pio: Pio) {
    this.world = world;
    this.pio = pio;
    this.fields = FIELDS[pio.version]!;
    this.channels = Array.from({ length: pio.version ? 16 : 12 }, (_, n) => ({ n, read: 0, write: 0, left: 0, count: 0, ctrl: 0, busy: false, claimed: false, done: false, due: Infinity }));
    beside(world).add(this);
  }

  get next(): number {
    return Math.min(...this.channels.map((c) => c.due));
  }
  go(until: number): void {
    for (;;) {
      const c = this.channels.reduce((a, b) => (b.due < a.due ? b : a));
      if (c.due >= until) return;
      const time = c.due;
      c.due = time + 1 / this.timers[this.field(c, 'treq_sel') - TIMER0]!;
      this.starts = 0;
      this.one(c, time);
    }
  }

  /** The address of some bytes. The same bytes keep theirs. */
  place(bytes: Uint8Array): number {
    const known = this.places.find((p) => p.bytes.buffer === bytes.buffer && bytes.byteOffset >= p.bytes.byteOffset && bytes.byteOffset + bytes.length <= p.bytes.byteOffset + p.bytes.length);
    if (known) return known.at + bytes.byteOffset - known.bytes.byteOffset;
    // They begin where a ring of their size can begin.
    const size = 2 ** Math.ceil(Math.log2(Math.max(16, bytes.length)));
    const at = Math.ceil(this.top / size) * size;
    this.top = at + size;
    this.places.push({ at, bytes });
    return at;
  }

  private bits(name: string): CtrlField {
    return this.fields.find((f) => f[0] === name)!;
  }
  field(c: Channel, name: string): number {
    const [, low, count] = this.bits(name);
    return (c.ctrl >>> low) & (2 ** count - 1);
  }
  /** Copies words one after the other, enabled, without a sign at the end. */
  usual(n: number): number {
    const set: Record<string, number> = { enable: 1, size: 2, inc_read: 1, inc_write: 1, chain_to: n, treq_sel: ALWAYS, irq_quiet: 1 };
    return this.fields.reduce((v, [name, low]) => v + (set[name] ?? 0) * 2 ** low, 0);
  }

  start(c: Channel, time: number): void {
    if (!this.field(c, 'enable') || c.busy) return;
    c.left = c.count;
    c.busy = true;
    if (++this.starts > 1000) {
      this.world.note('dma ring', "İki DMA kanalı hiç beklemeden birbirini başlatıp duruyor. Birine treq_sel ver ki bir durum makinesini ya da bir zamanlayıcıyı beklesin.", 'Two DMA channels start each other again and again without waiting. Give one of them a treq_sel, so that it waits for a state machine or a timer.');
      return this.stop(c);
    }
    if (!c.left) return this.finish(c, time);
    const pace = this.field(c, 'treq_sel');
    if (pace >= TIMER0 && pace < ALWAYS) {
      const rate = this.timers[pace - TIMER0];
      if (!rate) return this.world.note('dma timer', 'Bu DMA kanalı bir zamanlayıcıyı bekliyor ama zamanlayıcının freq değeri verilmemiş.', 'This DMA channel waits for a timer, but nobody has given the timer a freq.');
      c.due = time + 1 / rate;
    } else if (pace === ALWAYS) while (c.busy) this.one(c, time);
    else if (pace >> 3 < this.pio.blocks.length) this.follow(c, pace, time);
    else this.world.note(`dma ${pace}`, `DMA burada yalnız PIO'yu ve kendi zamanlayıcılarını bekleyebilir. treq_sel=${pace} Coff'ta henüz çalışmıyor.`, `The DMA can only wait for the PIO and for its own timers here. treq_sel=${pace} does not work in Coff yet.`);
  }
  stop(c: Channel): void {
    c.busy = false;
    c.due = Infinity;
  }

  /** Goes at the pace of a state machine: a word whenever there is room in its inbox, or something in its outbox. */
  private follow(c: Channel, pace: number, time: number): void {
    const n = ((pace >> 3) << 2) | (pace & 3);
    const [, s] = this.pio.machine(n);
    const out = (pace & 4) !== 0;
    const go = (): void => {
      // The state machine is at it right now, so its queue is changed without a detour.
      if (c.busy && this.field(c, 'treq_sel') === pace) this.one(c, this.pio.time, true);
    };
    if (out) s.drain = go;
    else s.feed = go;
    this.starts = 0;
    while (c.busy) {
      const q = this.pio.waiting(n, time);
      if (out ? !q.rx : q.tx >= q.txRoom) break;
      this.one(c, time);
    }
  }

  /** One transfer. `inside`: the state machine that waits for it is at work. */
  private one(c: Channel, time: number, inside = false): void {
    const size = 1 << this.field(c, 'size');
    let v = this.load(c.read, size, time, inside);
    if (this.field(c, 'bswap')) v = size === 4 ? (((v & 255) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0 : size === 2 ? ((v & 255) << 8) | (v >> 8) : v;
    const to = c.write;
    c.read = this.along(c, c.read, size, 'inc_read', 0);
    c.write = this.along(c, to, size, 'inc_write', 1);
    c.left--;
    const over = !c.left;
    if (over) c.busy = false;
    this.save(to, size, v, time, inside);
    if (over) this.finish(c, time);
  }
  private along(c: Channel, at: number, size: number, which: 'inc_read' | 'inc_write', ring: 0 | 1): number {
    if (!this.field(c, which)) return at;
    const bits = this.field(c, 'ring_sel') === ring ? this.field(c, 'ring_size') : 0;
    if (!bits) return at + size;
    const round = 2 ** bits;
    return Math.floor(at / round) * round + ((at + size) % round);
  }
  private finish(c: Channel, time: number): void {
    this.stop(c);
    if (!this.field(c, 'irq_quiet')) c.done = this.news = true;
    const next = this.field(c, 'chain_to');
    if (next !== c.n && this.channels[next]) this.start(this.channels[next]!, time);
  }

  /** The state machine and the queue behind an address. */
  private queue(at: number): { n: number; out: boolean } | undefined {
    const [b, low] = [Math.floor((at - PIO0) / 0x100000), at & 0xfffff];
    if (at < PIO0 || b >= this.pio.blocks.length || low < TXF || low >= RXF + 16) return undefined;
    return { n: b * 4 + ((low >> 2) & 3), out: low >= RXF };
  }
  private bytes(at: number, size: number): DataView | undefined {
    const p = this.places.find((q) => at >= q.at && at + size <= q.at + q.bytes.length);
    return p && new DataView(p.bytes.buffer, p.bytes.byteOffset + at - p.at, size);
  }
  private load(at: number, size: number, time: number, inside: boolean): number {
    const q = this.queue(at);
    // An empty queue gives something, but nobody knows what.
    if (q) return (inside ? this.pio.machine(q.n)[1].rx.shift() : this.pio.get(q.n, time)) ?? 0;
    const view = this.bytes(at, size);
    if (view) return size === 4 ? view.getUint32(0, true) : size === 2 ? view.getUint16(0, true) : view.getUint8(0);
    this.lost(at);
    return 0;
  }
  private save(at: number, size: number, v: number, time: number, inside: boolean): void {
    const q = this.queue(at);
    if (q) {
      // Narrow values arrive on every part of a register at once (2.1.4 of the data sheet of the RP2040).
      const word = size === 4 ? v : size === 2 ? (v * 0x10001) >>> 0 : (v * 0x1010101) >>> 0;
      if (inside) this.pio.machine(q.n)[1].tx.push(word);
      else if (!this.pio.put(q.n, word, time)) this.world.note('dma full', 'DMA, durum makinesinin kuyruğu doluyken de yazıyor, bu yüzden sayılar kayboluyor. pack_ctrl(...) içine treq_sel ver: ilk durum makinesi için 0.', 'The DMA writes although the queue of the state machine is full, so numbers get lost. Give pack_ctrl(...) a treq_sel: 0 for the first state machine.');
      return;
    }
    const channel = Math.floor((at - DMA) / 0x40);
    if (at >= DMA && channel < this.channels.length) return this.register(this.channels[channel]!, ((at - DMA) % 0x40) / 4, v, time);
    const view = this.bytes(at, size);
    if (!view) return this.lost(at);
    if (size === 4) view.setUint32(0, v, true);
    else if (size === 2) view.setUint16(0, v, true);
    else view.setUint8(0, v);
  }
  private lost(at: number): void {
    this.world.note(`dma at ${at}`, `DMA'nın kullandığı 0x${at.toString(16)} adresinde Coff'un bildiği bir şey yok. Burada listeler, durum makineleri ve başka DMA kanalları kullanılabilir.`, `Coff knows nothing at the address 0x${at.toString(16)} that the DMA uses. Lists, state machines and other DMA channels work here.`);
  }

  /** The four registers of a channel lie there four times, in another order each. Whatever comes last starts it. */
  private register(c: Channel, i: number, v: number, time: number): void {
    const which = (['read', 'write', 'count', 'ctrl', 'ctrl', 'read', 'write', 'count', 'ctrl', 'count', 'read', 'write', 'ctrl', 'write', 'count', 'read'] as const)[i];
    if (!which) return;
    c[which] = v;
    // Zero stops a row of transfers that start each other.
    if (i % 4 === 3 && v) this.start(c, time);
  }
  /** What the program reads there. */
  registers(c: Channel): Uint32Array {
    const { read, write, left, ctrl } = c;
    return Uint32Array.of(read, write, left, ctrl, ctrl, read, write, left, ctrl, left, read, write, ctrl, write, left, read);
  }
}
