import { channelAddress, Dma, queueAddress, type Channel } from '../../pio/dma.ts';
import { call, type Steps } from '../later.ts';
import { data, field, int, kind, MISSING, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Class, Dict, hinted, Instance, isInt, MemoryView, OS_ERROR, raise, Tuple, TYPE_ERROR, VALUE_ERROR, type Named, type Value } from '../value.ts';
import { callable, CLOCK, errno, given } from './board.ts';
import { listOf } from './rp2-asm.ts';
import { Machine, pioOf } from './rp2-pio.ts';

/** rp2.DMA and rp2.DMATimer. */

const dmaOf = (m: Runner): Dma => m.keep(Dma, () => new Dma(m.world, pioOf(m)));
const word = (v: Value): number => Number(BigInt.asUintN(32, BigInt(isInt(v) && typeof v !== 'bigint' ? Number(v) : typeof v === 'bigint' ? v : int(v))));

class Copier extends Instance {
  /** Undefined after `close()`. */
  channel: Channel | undefined;
  irq: Irq | undefined;
  constructor(cls: Class, channel: Channel) {
    super(cls);
    this.channel = channel;
  }
  get open(): Channel {
    return this.channel ?? raise(VALUE_ERROR, 'channel closed');
  }
}
class Irq extends Instance {
  readonly parent: Copier;
  handler: Value = null;
  flags = 0;
  constructor(parent: Copier) {
    super(IRQ);
    this.parent = parent;
  }
}
const IRQ = kind('irq', undefined, {
  'flags()': (_: Runner, self: Irq) => self.flags,
  *'__call__()'(_: Runner, self: Irq): Steps {
    return self.handler === null ? null : yield* call(self.handler, self.parent);
  },
});

/** An address: a number, the bytes of something, or a queue of a state machine. */
function address(m: Runner, v: Value, reading: boolean): number {
  const o = bare(v);
  if (o instanceof Machine) return queueAddress(o.n, reading);
  if (isInt(o)) return word(o);
  // The registers of a channel are given out as a list of numbers that knows where it lies.
  if (o instanceof MemoryView) {
    const at = REGISTERS.get(o.data.buffer);
    if (at !== undefined) return at + o.data.byteOffset;
  }
  return dmaOf(m).place(data(o));
}
const REGISTERS = new WeakMap<ArrayBufferLike, number>();

function config(m: Runner, self: Copier, read: Value, write: Value, count: Value, ctrl: Value, trigger: Value): void {
  const c = self.open;
  if (read !== MISSING) c.read = address(m, read, true);
  if (write !== MISSING) c.write = address(m, write, false);
  if (count !== MISSING) c.count = word(count);
  if (ctrl !== MISSING) c.ctrl = word(ctrl);
  if (m.truth(trigger)) dmaOf(m).start(c, m.time);
}

/** Tells the program about the channels that are through. */
const listen = (m: Runner): void => {
  const dma = dmaOf(m);
  if (!dma.news) return;
  dma.news = false;
  for (const o of copiers(m)) {
    if (!o.channel?.done || !o.irq || o.irq.handler === null) continue;
    o.channel.done = false;
    o.irq.flags = 1;
    m.interrupt(o.irq.handler, o);
  }
};
const copiers = (m: Runner): Set<Copier> => m.keep('copiers', () => new Set<Copier>());

const place = (which: 'read' | 'write') => field((_: Runner, self: Copier) => self.open[which], (m: Runner, self: Copier, v: Value) => void (self.open[which] = address(m, v, which === 'read')));

export const DMA: Class = kind(
  'DMA()',
  (m: Runner, cls: Class) => {
    const c = dmaOf(m).channels.find((one) => !one.claimed);
    if (!c) return hinted(OS_ERROR, `Bütün DMA kanalları kullanılıyor. Bu kartta ${dmaOf(m).channels.length} tane var. İşi biten kanalı dma.close() ile bırak.`, `All DMA channels are in use. This board has ${dmaOf(m).channels.length}. Give a channel back with dma.close() when it is done.`, errno(m, 'EBUSY'));
    c.claimed = true;
    const self = new Copier(cls, c);
    copiers(m).add(self);
    return self;
  },
  {
    'config(*, read=..., write=..., count=..., ctrl=..., trigger=False)': config,
    'active(value=..., /)': (m: Runner, self: Copier, v: Value) => {
      const c = self.open;
      if (v !== MISSING) m.truth(v) ? dmaOf(m).start(c, m.time) : dmaOf(m).stop(c);
      m.sync();
      return c.busy;
    },
    'irq(handler=..., hard=False)': (m: Runner, self: Copier, handler: Value) => {
      const irq = (self.irq ??= new Irq(self));
      if (handler === MISSING) return irq;
      if (given(handler) && !callable(m, handler)) hinted(VALUE_ERROR, 'handler için fonksiyonun adı parantezsiz yazılır.', 'handler takes the name of the function without brackets.', 'handler must be callable');
      irq.handler = handler;
      irq.flags = 0;
      self.open.done = false;
      m.watchers.add(listen);
      return irq;
    },
    'close()': (m: Runner, self: Copier) => {
      const c = self.channel;
      if (!c) return;
      dmaOf(m).stop(c);
      Object.assign(c, { read: 0, write: 0, left: 0, count: 0, ctrl: 0, claimed: false, done: false });
      self.channel = undefined;
      copiers(m).delete(self);
    },
    'pack_ctrl(*args, default=..., **named)': (m: Runner, self: Copier, init: Value, args: Value[], named: Named) => {
      if (args.length) raise(TYPE_ERROR, 'pack_ctrl only takes keyword arguments');
      const dma = dmaOf(m);
      let v = init === MISSING ? dma.usual(self.open.n) : word(init);
      for (const [name, value] of named) {
        const f = dma.fields.find((one) => one[0] === name) ?? raise(TYPE_ERROR, `unexpected keyword argument '${name}'`);
        const [, low, count, fixed] = f;
        if (fixed) continue;
        const n = value instanceof Pacer ? 0x3b + value.n : word(value);
        if (n >= 2 ** count) raise(VALUE_ERROR, 'bad field value');
        v = ((v & ~((2 ** count - 1) << low)) | (n << low)) >>> 0;
      }
      return v;
    },
    'static unpack_ctrl(value)': (m: Runner, value: Value) => {
      const v = word(value);
      const out = new Dict();
      for (const [name, low, count] of dmaOf(m).fields) out.set(name, (v >>> low) & (2 ** count - 1));
      return out;
    },
    read: place('read'),
    write: place('write'),
    count: field((m: Runner, self: Copier) => (m.sync(), self.open.busy ? self.open.left : 0), (_: Runner, self: Copier, v: Value) => void (self.open.count = word(v))),
    ctrl: field((_: Runner, self: Copier) => self.open.ctrl, (_: Runner, self: Copier, v: Value) => void (self.open.ctrl = word(v))),
    channel: field((_: Runner, self: Copier) => self.open.n),
    registers: field((m: Runner, self: Copier) => {
      const list = dmaOf(m).registers(self.open);
      REGISTERS.set(list.buffer, channelAddress(self.open.n));
      return new MemoryView('I', list, false);
    }),
    '__str__()': (_: Runner, self: Copier) => `DMA(${self.channel?.n ?? 255})`,
    '__repr__()': (_: Runner, self: Copier) => `DMA(${self.channel?.n ?? 255})`,
  } satisfies Table,
);

/** One of the four timers that set the pace of a DMA: so many transfers in so many steps of the clock. */
class Pacer extends Instance {
  readonly n: number;
  ratio: [number, number] = [0, 1];
  closed = false;
  constructor(cls: Class, n: number) {
    super(cls);
    this.n = n;
  }
}
const pacers = (m: Runner): (Pacer | undefined)[] => m.keep('pacers', () => [undefined, undefined, undefined, undefined] as (Pacer | undefined)[]);
function setRatio(m: Runner, self: Pacer, x: number, y: number): void {
  if (x < 1 || x > 65535 || y < 1 || y > 65535 || x > y) raise(VALUE_ERROR, 'value out of range');
  self.ratio = [x, y];
  dmaOf(m).timers[self.n] = ((CLOCK(m) / 1e6) * x) / y;
}
function setHertz(m: Runner, self: Pacer, hertz: number): void {
  const clock = CLOCK(m);
  if (hertz > clock || Math.floor(clock / 65535) > hertz) hinted(VALUE_ERROR, `Bu zamanlayıcı saniyede en az ${Math.floor(clock / 65535)}, en çok ${clock} kez izin verebilir.`, `This timer can allow at least ${Math.floor(clock / 65535)} and at most ${clock} transfers a second.`, 'value out of range');
  // The nearest fraction whose parts have 16 bits: the best one with each number above the line is tried.
  let best: [number, number] = [1, 65535];
  for (let x = 1; x <= 65535; x++) {
    const y = Math.round((x * clock) / hertz);
    if (y > 65535) break;
    if (Math.abs(x / y - hertz / clock) < Math.abs(best[0] / best[1] - hertz / clock) - 1e-15) best = [x, y];
  }
  setRatio(m, self, ...best);
}
export const DMA_TIMER: Class = kind(
  'DMATimer(id=..., /, *, freq=..., ratio=...)',
  (m: Runner, cls: Class, id: Value, freq: Value, ratio: Value) => {
    const list = pacers(m);
    const n = id === MISSING ? list.indexOf(undefined) : int(id);
    if (id !== MISSING && (n < 0 || n > 3)) raise(VALUE_ERROR, 'value out of range');
    if (n < 0 || list[n]) raise(OS_ERROR, errno(m, 'EBUSY'));
    const self = (list[n] = new Pacer(cls, n));
    if (ratio !== MISSING) RATIO.set!(m, self as never, ratio);
    else if (freq !== MISSING) setHertz(m, self, int(freq));
    return self;
  },
  {
    freq: field((m: Runner, self: Pacer) => Math.floor((CLOCK(m) * self.ratio[0]) / self.ratio[1]), (m: Runner, self: Pacer, v: Value) => setHertz(m, self, int(v))),
    'close()': (m: Runner, self: Pacer) => {
      if (pacers(m)[self.n] === self) pacers(m)[self.n] = dmaOf(m).timers[self.n] = undefined;
    },
    '__int__()': (_: Runner, self: Pacer) => 0x3b + self.n,
    '__str__()': (_: Runner, self: Pacer) => `DMATimer(${self.n})`,
    '__repr__()': (_: Runner, self: Pacer) => `DMATimer(${self.n})`,
  },
);
const RATIO = field((_: Runner, self: Pacer) => new Tuple(self.ratio), (m: Runner, self: Pacer, v: Value) => {
  const two = listOf(v);
  if (two?.length !== 2) return raise(VALUE_ERROR, 'requested length 2');
  setRatio(m, self, int(two[0]), int(two[1]));
});
DMA_TIMER.attrs.set('ratio', RATIO);
