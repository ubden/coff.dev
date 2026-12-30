import { SERIAL_METHODS } from './core.ts';
import type { Signature } from './library.ts';
import { Ref, type Machine, type Native } from './machine.ts';

type Methods = ReadonlyMap<string, readonly Signature[]>;
type Call = (m: Machine, self: object, ...values: unknown[]) => unknown;

/** An object of any library, seen through the few things that Print and Stream ask of it. */
interface Face {
  write(m: Machine, bytes: string): number;
  inbox(m: Machine): number[];
  flush(m: Machine): void;
  timeout: number;
}
const faces = new WeakMap<object, Face>();

function faceOf(methods: Methods, self: object): Face {
  let face = faces.get(self);
  if (face) return face;
  const find = (name: string, params: number, text = false): Call | undefined => methods.get(name)?.find((s) => s.params.length === params && (!text || s.params[0]!.type.k === 'string'))?.native as Call | undefined;
  const [write, available, read, flush] = [find('write', 1, true), find('available', 0), find('read', 0), find('flush', 0)];
  const own = self as Partial<Face>;
  const box: number[] = [];
  face = {
    write: (m, bytes) => Number(write?.(m, self, bytes) ?? 0),
    inbox: (m) => {
      if (typeof own.inbox === 'function') return own.inbox(m);
      if (available && read) for (let n = Number(available(m, self)); n > 0; n--) box.push(Number(read(m, self)) & 255);
      return box;
    },
    flush: (m) => void flush?.(m, self),
    get timeout() {
      return own.timeout ?? 1000;
    },
    set timeout(ms: number) {
      own.timeout = ms;
    },
  };
  faces.set(self, face);
  return face;
}

/** Can an object with these functions stand where a program or a library asks for a Print or a Stream? */
export const serves = (methods: Methods | undefined, as: string): boolean => (as === 'Print' ? methods?.has('print') : methods?.has('available') && methods.has('read')) ?? false;

const made = new WeakMap<Methods, Native>();
/** Turns an object, or the address of one, into something that the functions of Print and Stream can work with. Undefined: it is that already. */
export function facing(methods: Methods): Native | undefined {
  if (methods.get('readString')?.[0]?.native === SERIAL_METHODS['String readString()']) return undefined;
  let native = made.get(methods);
  if (!native) {
    native = (_m: Machine, v: unknown) => {
      if (v instanceof Ref) return v.at[v.i] ? new Ref([faceOf(methods, v.at[v.i] as object)], 0) : v;
      return v ? faceOf(methods, v as object) : v;
    };
    made.set(methods, native);
  }
  return native;
}
