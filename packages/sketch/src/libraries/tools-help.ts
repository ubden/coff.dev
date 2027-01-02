import { memory } from '../core.ts';
import type { Device } from '../devices/device.ts';
import type { Machine } from '../machine.ts';
import { TwoWire } from './wire.ts';

export { background, forget } from '../core.ts';

const wires = new WeakMap<Machine, TwoWire>();

/** The I2C wires a library takes when the program names none: those of the object Wire. */
export function usualWire(m: Machine): TwoWire {
  let wire = wires.get(m);
  if (!wire) {
    // Two objects would not know that the other one has begun already.
    const named = m.code.consts.find((c) => c instanceof TwoWire && (c as unknown as { number: number }).number === 0) as TwoWire | undefined;
    wires.set(m, (wire = named ?? new TwoWire(0)));
  }
  return wire;
}

/** Lets the circuit go on for a while. The program goes on with what `then` gives. `then` must not wait again. */
export function later(m: Machine, us: number, then: () => unknown = () => 0): number {
  const until = m.time + us;
  m.wait = { until, test: () => (m.time >= until ? then() : undefined) };
  return 0;
}

/**
 * Keeps the program busy while something is done again and again. `act` does it and gives the moment of
 * the next time, or undefined when it is finished.
 */
export function repeat(m: Machine, act: () => number | undefined, value: unknown = 0): number {
  let next = act();
  if (next === undefined) return value as number;
  const wait = {
    until: Infinity,
    each: Math.max(1, next - m.time),
    test: () => {
      while (next !== undefined && m.time >= next) next = act();
      if (next === undefined) return value;
      wait.each = Math.max(1, next - m.time);
      return undefined;
    },
  };
  m.wait = wait;
  return 0;
}

type Kind = abstract new (...values: never[]) => Device;
const wired = (m: Machine, pin: number, kind: Kind, output: string): boolean => pin >= 0 && m.world.bus.at(pin).some((c) => c.device instanceof kind && c.pin === output);

/** A part tells the program something with one of its outputs: calls what the program has attached to the pin at the other end. */
export function signal(m: Machine, kind: Kind, output: string): void {
  for (const [pin, { fn, values }] of memory(m).interrupts) if (wired(m, pin, kind, output)) m.call(fn, ...(values ?? []));
}
const quiet = new WeakSet<object>();
/**
 * For an output that the circuit does not know. A pin that nothing holds reads anything, and each change
 * would call the function. From now on only `signal` calls it.
 */
export function hush(m: Machine, kind: Kind, output: string): void {
  for (const [pin, attached] of memory(m).interrupts) {
    if (quiet.has(attached)) continue;
    quiet.add(attached);
    if (wired(m, pin, kind, output)) attached.mode = 0;
  }
}

/** Nothing holds this pin, neither a resistor nor another part. */
export function noteFloating(m: Machine, pin: number): void {
  if (!m.world.chip.pins.has(pin) || m.world.volts(pin) !== undefined) return;
  m.world.note(`floating ${pin}`, `${pin} numaralı pin düğmeye basılmayınca boşta kalıyor ve rastgele okunuyor. INPUT yerine INPUT_PULLUP yaz.`, `While the button is not pressed, nothing holds pin ${pin} and it reads anything. Write INPUT_PULLUP instead of INPUT.`);
}
