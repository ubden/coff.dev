import type { Functions, Library } from '../library.ts';
import { bytesOf, target, typed } from '../libraries/radio-bytes.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { handle, held, patient } from './help.ts';

/** freertos/ringbuf.h: items of any length on their way from one task or interrupt to another. They stay where they are until the program gives them back. */

const [NOSPLIT, BYTES] = [0, 2];
/** Each item has its length and its state in front of it, and begins at a multiple of four. */
const HEAD = 8;
const BYTE: Type = { k: 'num', name: 'uint8_t', size: 1, signed: false };

interface Item {
  ref: Ref;
  bytes: number;
  /** The program is reading it. */
  out: boolean;
}
export class Ring {
  readonly size: number;
  readonly kind: number;
  items: Item[] = [];
  constructor(size: number, kind: number) {
    this.size = kind === BYTES ? size : (size + 3) & ~3;
    this.kind = kind;
  }
  private room(bytes: number): number {
    return this.kind === BYTES ? bytes : ((bytes + 3) & ~3) + HEAD;
  }
  get free(): number {
    return this.size - this.items.reduce((sum, i) => sum + this.room(i.bytes), 0);
  }
  get most(): number {
    return this.kind === BYTES ? this.size : Math.max(0, this.kind === NOSPLIT ? Math.floor(this.size / 2) - HEAD : this.size - 2 * HEAD);
  }
  /** False: there is no room for it now. */
  put(ref: Ref, bytes: number): boolean {
    if (bytes > this.most || this.room(bytes) > this.free) return false;
    this.items.push({ ref, bytes, out: false });
    return true;
  }
  /** The next item, or as many bytes as there are. */
  take(m: Machine, most: number): Item | undefined {
    const waiting = this.items.filter((i) => !i.out);
    const [first] = waiting;
    if (!first) return undefined;
    if (this.kind === BYTES) {
      // Bytes have no borders between them.
      const all = waiting.flatMap((i) => bytesOf(m, i.ref, { k: 'ptr', to: BYTE }, i.bytes));
      const now: Item = { ref: typed(m, BYTE, all.slice(0, most)), bytes: Math.min(most, all.length), out: true };
      const rest = all.slice(most);
      this.items = [...this.items.filter((i) => i.out), now, ...(rest.length ? [{ ref: typed(m, BYTE, rest), bytes: rest.length, out: false }] : [])];
      return now;
    }
    first.out = true;
    return first;
  }
}
const ringOf = (m: Machine, h: unknown): Ring => held(m, h, Ring, 'xRingbufferCreate');

const send = (m: Machine, h: unknown, data: unknown, type: Type, size: number, ticks: number): number => {
  const ring = ringOf(m, h);
  if (size > ring.most) {
    m.world.note('ringbuf big', `${size} bayt bu halka tampona sığmaz: tek parça en çok ${ring.most} bayt olabilir.`, `${size} bytes do not fit into this ring buffer: one item can have ${ring.most} bytes at most.`);
    return 0;
  }
  const ref = typed(m, ring.kind === BYTES || typeof data === 'string' ? BYTE : target(m, data, type), bytesOf(m, data, type, size));
  return patient(m, ticks, () => (ring.put(ref, size) ? 1 : undefined), 0);
};
const receive = (m: Machine, h: unknown, to: unknown, ticks: number, most = Infinity): unknown => {
  const ring = ringOf(m, h);
  const look = (): unknown => {
    const item = ring.take(m, most);
    if (item && to instanceof Ref) to.at[to.i] = item.bytes;
    return item?.ref;
  };
  return patient(m, ticks, look as () => number | undefined, 0);
};
const back = (m: Machine, h: unknown, item: unknown): number => {
  const ring = ringOf(m, h);
  const before = ring.items.length;
  ring.items = ring.items.filter((i) => !(i.out && item instanceof Ref && i.ref.at === item.at));
  if (ring.items.length === before) m.world.note('ringbuf return', 'vRingbufferReturnItem(…) yalnız xRingbufferReceive(…) ile alınan adresi alır.', 'vRingbufferReturnItem(…) takes only the address that xRingbufferReceive(…) gave.');
  return 0;
};
const split = (m: Machine, h: unknown, head: Ref, tail: Ref, headSize: Ref, tailSize: Ref, ticks: number): number => {
  const ring = ringOf(m, h);
  return patient(m, ticks, () => {
    const item = ring.take(m, Infinity);
    if (!item) return undefined;
    // Here an item never has to be cut in two at the end of the memory.
    [head.at[head.i], tail.at[tail.i], headSize.at[headSize.i], tailSize.at[tailSize.i]] = [item.ref, 0, item.bytes, 0];
    return 1;
  }, 0);
};

const CALLS: Functions = {
  'RingbufHandle_t xRingbufferCreate(size_t size, RingbufferType_t kind)': (_m: Machine, size: number, kind: number) => handle(new Ring(size, kind)),
  'RingbufHandle_t xRingbufferCreateNoSplit(size_t size, size_t count)': (_m: Machine, size: number, count: number) => handle(new Ring((((size + 3) & ~3) + HEAD) * count, NOSPLIT)),
  'RingbufHandle_t xRingbufferCreateWithCaps(size_t size, RingbufferType_t kind, uint32_t caps)': (_m: Machine, size: number, kind: number) => handle(new Ring(size, kind)),
  'BaseType_t xRingbufferSend(RingbufHandle_t ring, any data, size_t size, TickType_t ticks)': send,
  'BaseType_t xRingbufferSendFromISR(RingbufHandle_t ring, any data, size_t size, BaseType_t* woken)': (m: Machine, h: unknown, data: unknown, type: Type, size: number, woken: unknown) => {
    const done = send(m, h, data, type, size, 0);
    if (done && woken instanceof Ref) woken.at[woken.i] = 1;
    return done;
  },
  'void* xRingbufferReceive(RingbufHandle_t ring, size_t* size, TickType_t ticks)': receive as never,
  'void* xRingbufferReceiveFromISR(RingbufHandle_t ring, size_t* size)': ((m: Machine, h: unknown, to: unknown) => receive(m, h, to, 0)) as never,
  'void* xRingbufferReceiveUpTo(RingbufHandle_t ring, size_t* size, TickType_t ticks, size_t most)': receive as never,
  'void* xRingbufferReceiveUpToFromISR(RingbufHandle_t ring, size_t* size, size_t most)': ((m: Machine, h: unknown, to: unknown, most: number) => receive(m, h, to, 0, most)) as never,
  'BaseType_t xRingbufferReceiveSplit(RingbufHandle_t ring, void** head, void** tail, size_t* headSize, size_t* tailSize, TickType_t ticks)': split,
  'BaseType_t xRingbufferReceiveSplitFromISR(RingbufHandle_t ring, void** head, void** tail, size_t* headSize, size_t* tailSize)': (m: Machine, h: unknown, a: Ref, b: Ref, c: Ref, d: Ref) => split(m, h, a, b, c, d, 0),
  'void vRingbufferReturnItem(RingbufHandle_t ring, void* item)': back,
  'void vRingbufferReturnItemFromISR(RingbufHandle_t ring, void* item, BaseType_t* woken)': back,
  'void vRingbufferDelete(RingbufHandle_t ring)': () => 0,
  'void vRingbufferDeleteWithCaps(RingbufHandle_t ring)': () => 0,
  'size_t xRingbufferGetMaxItemSize(RingbufHandle_t ring)': (m: Machine, h: unknown) => ringOf(m, h).most,
  'size_t xRingbufferGetCurFreeSize(RingbufHandle_t ring)': (m: Machine, h: unknown) => Math.max(0, Math.min(ringOf(m, h).most, ringOf(m, h).free - (ringOf(m, h).kind === BYTES ? 0 : HEAD))),
};

export const RINGBUF: Library = {
  functions: CALLS,
  constants: { RINGBUF_TYPE_NOSPLIT: NOSPLIT, RINGBUF_TYPE_ALLOWSPLIT: 1, RINGBUF_TYPE_BYTEBUF: BYTES, RINGBUF_TYPE_MAX: 3 },
  code: 'typedef void *RingbufHandle_t; typedef int RingbufferType_t;',
  needs: ['freertos/FreeRTOS.h'],
};
