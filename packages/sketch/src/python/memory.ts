import type { Code } from './code.ts';
import { Bound, Bytes, Cell, Class, Dict, Float, Fn, Instance, MemoryView, Module, Native, NumberList, PySet, Tuple, type Value } from './value.ts';

/** Memory comes in pieces of 16 bytes. */
const pieces = (bytes: number): number => Math.ceil(bytes / 16) * 16;

/** Texts that stand in the program itself: names and what is in quotes. The board keeps them once. */
export function textsOf(code: Code, texts = new Set<string>()): Set<string> {
  for (const n of code.names) texts.add(n);
  for (const c of code.consts) {
    if (typeof c === 'string') texts.add(c);
    else if (typeof c === 'object' && c !== null && 'ops' in c) textsOf(c as Code, texts);
  }
  return texts;
}

/** About how many bytes all that can be reached from here takes on a chip with 32 bits. */
export function measure(from: Iterable<Value>, texts: ReadonlySet<string>, seen = new Set<Value>()): number {
  const open: Value[] = [...from];
  let bytes = 0;
  const add = (more: Iterable<Value>) => {
    for (const v of more) if ((typeof v === 'object' && v !== null) || typeof v === 'string' || typeof v === 'bigint') open.push(v);
  };
  while (open.length) {
    const v = open.pop();
    if (typeof v === 'bigint') bytes += pieces(12 + v.toString(16).length / 2);
    else if (typeof v === 'string') {
      // Whether two equal texts are the same one cannot be told here. Mostly they are two.
      if (v.length > 1 && !texts.has(v)) bytes += pieces(13 + v.length);
    } else if (typeof v === 'object' && v !== null) {
      if (seen.has(v)) continue;
      seen.add(v);
      if (Array.isArray(v)) {
        bytes += 16 + pieces(4 * v.length);
        add(v);
      } else if (v instanceof Float) bytes += 16;
      else if (v instanceof Tuple) {
        bytes += pieces(8 + 4 * v.items.length);
        add(v.items);
      } else if (v instanceof Dict) {
        bytes += 16 + pieces(8 * v.size * 1.3);
        for (const pair of v.map.values()) add(pair);
      } else if (v instanceof PySet) {
        bytes += 16 + pieces(4 * v.map.size * 1.3);
        add(v.map.values());
      } else if (v instanceof Bytes) bytes += 16 + pieces(v.data.length);
      else if (v instanceof NumberList) bytes += 16 + pieces(v.data.byteLength);
      else if (v instanceof MemoryView) bytes += 16;
      else if (v instanceof Instance) {
        bytes += 16 + pieces(8 * v.attrs.size);
        add(v.attrs.values());
        add([v.native]);
      } else if (v instanceof Bound) {
        bytes += 16;
        add([v.self, v.fn]);
      } else if (v instanceof Fn) {
        bytes += pieces(16 + 4 * (v.defaults.length + v.closure.length));
        add(v.defaults);
        add(v.closure);
      } else if (v instanceof Cell) {
        bytes += 16;
        add([v.v]);
      } else if (v instanceof Class) {
        if (v.make) continue;
        bytes += 64 + 8 * v.attrs.size;
        add(v.attrs.values());
      } else if (v instanceof Module) add(Array.from(v.cells.values(), (c) => c.v));
      else if (v instanceof Map) add(v.values());
      else {
        bytes += 32;
        // Generators and iterators hold on to what they still have to give.
        const { frame, list } = v as { frame?: { regs: Value[] }; list?: Value };
        if (frame) add([frame.regs]);
        if (list) add([list]);
      }
    }
  }
  return bytes;
}

/**
 * Everything that can be reached from here, whatever it lies in. Python 3 throws an object away as soon as nobody holds it, and some
 * do something then: a light of gpiozero goes out. `weak`: what does not count.
 */
export function reach(from: Iterable<unknown>, weak: ReadonlySet<unknown>): Set<unknown> {
  const seen = new Set<unknown>();
  const open = [...from];
  while (open.length) {
    const v = open.pop();
    if (typeof v !== 'object' || v === null || seen.has(v) || weak.has(v) || ArrayBuffer.isView(v) || 'ops' in v || v instanceof Native || (v instanceof Class && v.make)) continue;
    seen.add(v);
    if (Array.isArray(v) || v instanceof Set) for (const x of v) open.push(x);
    else if (v instanceof Map) for (const pair of v) open.push(...pair);
    else if ('regs' in v) open.push(...liveIn(v as unknown as Live), (v as unknown as Live).names, (v as unknown as Live).fn);
    else for (const x of Object.values(v)) open.push(x);
  }
  return seen;
}
interface Live {
  regs: Value[];
  sp: number;
  names: unknown;
  fn: unknown;
}
/** The values of a function that is at work. What lies above `sp` was taken off already. */
const liveIn = (f: Live): Value[] => f.regs.slice(0, f.sp);
