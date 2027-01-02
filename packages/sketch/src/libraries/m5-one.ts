import type { Functions, LibClass } from '../library.ts';
import type { Machine, Native } from '../machine.ts';

/**
 * The class of an object that a library brings itself and that there is only one of, such as M5. `methods` and `fields`
 * are written for what `make` gives. A board that starts again gets a new one.
 */
export function single<T extends object>(make: () => T, methods: Functions, fields: Record<string, (one: T) => unknown>): LibClass & { of: (m: Machine) => T } {
  const ones = new WeakMap<Machine, T>();
  const of = (m: Machine): T => {
    let one = ones.get(m);
    if (!one) ones.set(m, (one = make()));
    return one;
  };
  return {
    of,
    make: {},
    methods: Object.fromEntries(Object.entries(methods).map(([name, native]) => [name, (m: Machine, _self: unknown, ...values: unknown[]) => (native as Native)(m, of(m) as never, ...(values as never[]))])),
    fields: Object.fromEntries(Object.entries(fields).map(([name, read]) => [name, (_self: never, m: Machine) => read(of(m))])),
  };
}
