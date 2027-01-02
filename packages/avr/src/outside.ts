import type { Note } from './cpu.ts';

/** What the chip meets outside of itself. Pins are numbers, see `pinOf`; all times are microseconds since the power came on. */

/** What a pin does: it is held at 1 or 0, pulled up by its weak resistor, or switches by itself. Undefined: it only listens. */
export type Hand = 'high' | 'low' | 'up' | { duty: number; hertz: number } | undefined;

/** How a serial line packs its bytes. */
export interface Packing {
  baud: number;
  /** Bits of a byte, 5 to 9. */
  data: number;
  check: 'N' | 'E' | 'O';
  stop: 1 | 2;
}

/** The other end of the serial lines. */
export interface Serial {
  /** The line listens from now on, or not any more. */
  listen(unit: number, pin: number, packing: Packing | undefined): void;
  /** A byte begins to leave. */
  say(unit: number, pin: number, byte: number, packing: Packing, time: number): void;
  /** When the next byte has come in. Infinity: nobody sends anything. */
  next(unit: number, time: number): number;
  /** Takes that byte. */
  take(unit: number): number;
}

/** A program that others call over I2C. Everything goes by the message, as the parts on the desk understand it. */
export interface Called {
  readonly address: number;
  /** It has not seen to the last message yet, and holds the clock line. */
  busy(): boolean;
  receive(bytes: readonly number[]): number;
  request(count: number, open?: 'first' | 'more'): void;
  answer(): number[] | undefined;
  took(count: number): void;
}
/** The two wires of I2C. */
export interface Wires {
  there(address: number): boolean;
  send(address: number, bytes: readonly number[], hertz: number): void;
  ask(address: number, count: number, hertz: number, open: 'first' | 'more'): number[] | undefined;
  took(count: number): void;
  /** The board that was called is still at it: asks again for what `ask` would have given. */
  readonly late: (() => number[] | undefined) | undefined;
  answer(peer: Called | undefined): void;
}

/** A program that follows the clock of another board over SPI. */
export interface Follower {
  readonly mode: number;
  begin(): number;
  end(byte: number): void;
  /** Its select pin. */
  edge?(high: boolean): void;
}
export interface Spi {
  /** One byte goes out and another one comes in. */
  swap(byte: number, hertz: number, mode: number): number;
  /** Somebody at the wires only understands single bits, so the pins have to move for each of them. */
  bits?(): boolean;
  /** Moves a pin for them. Whoever understands whole bytes has got his already. */
  move?(work: () => void): void;
  /** Something holds the line on which bits come in at a voltage. Parts that understand whole bytes do not show that. */
  held?(): boolean;
  follow(peer: Follower | undefined): void;
}

export interface Outside {
  drive(pin: number, hand: Hand, time: number): void;
  /** Lets the world come up to this moment. Gives the one until which nothing changes there by itself. */
  quiet(time: number): number;
  /** Another number after every change outside. */
  readonly changed: number;
  level(pin: number): 0 | 1;
  /** What was read last stays as it is until something changes. In the air it does not. */
  readonly calm: boolean;
  /** Volts on a pin. */
  volts(pin: number): number;
  /** Volts on the pin AREF. Undefined: nothing holds it. */
  reference(): number | undefined;
  /** Volts the chip runs with. */
  supply(): number;
  /** Between 0 and 1. */
  chance(): number;
  note: Note;
  serial: Serial;
  wires: Wires;
  spi: Spi;
}
