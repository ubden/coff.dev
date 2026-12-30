import type { Machine } from '../machine.ts';
import { TwoWire } from './wire.ts';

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

/** Nothing holds this pin, neither a resistor nor another part. */
export function noteFloating(m: Machine, pin: number): void {
  if (!m.world.chip.pins.has(pin) || m.world.volts(pin) !== undefined) return;
  m.world.note(`floating ${pin}`, `${pin} numaralı pin düğmeye basılmayınca boşta kalıyor ve rastgele okunuyor. INPUT yerine INPUT_PULLUP yaz.`, `While the button is not pressed, nothing holds pin ${pin} and it reads anything. Write INPUT_PULLUP instead of INPUT.`);
}
