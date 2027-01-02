import type { Machine } from './machine.ts';

/** Programs that another board can call: over I2C with an address of their own, or over SPI with a select pin. */

/** A program that answers over I2C, on the chip that somebody calls. */
export interface I2cPeer {
  readonly address: number;
  /** Its program has not seen to the last message yet. Until then its chip holds the clock line. */
  busy(): boolean;
  /** Bytes for it. Gives how many it took: to the next one it said no. */
  receive(bytes: readonly number[]): number;
  /** Somebody asks for so many bytes. `open`: nobody knows yet how many it will really be, so it gives those that it has at once, and `more` asks for the next ones of the same reading. */
  request(count: number, open?: Open): void;
  /** What it gives. Undefined as long as its program has not come to that. */
  answer(): number[] | undefined;
  /** An open reading is over, after so many bytes. */
  took?(count: number): void;
}
/** Whether an open reading begins or goes on. */
export type Open = 'first' | 'more';

/** A program that listens to the clock of another board over SPI. */
export interface SpiPeer {
  /** How it expects the clock to run, 0 to 3. */
  readonly mode: number;
  /** Its select pin says that it is meant. */
  chosen(): boolean;
  /** A byte begins. Gives what it puts on its line meanwhile. */
  begin(): number;
  /** The byte has gone by. */
  end(byte: number): void;
  /** The clock stands still for a while. */
  rest?(): void;
  /** Its select pin changed. */
  edge?(high: boolean): void;
}

/** Pins with which a program listens to SPI, as numbers of its own board. */
export interface SpiSeat {
  clock: number;
  hears: number;
  speaks: number | undefined;
  select: number | undefined;
}

/** Where such a program sits: its board and the names of its pins. */
export interface Seat<Peer> {
  uid: string;
  peer: Peer;
  /** Its other pins by what they are for. A board may have two holes for one of them. */
  pins: Readonly<Record<string, readonly string[]>>;
}

/** The select pin of a board that listens to SPI says that it is meant. In the air it would say anything. */
export function selected(m: Pick<Machine, 'world'>, pin: number | undefined): boolean {
  if (pin === undefined || pin < 0) return false;
  if (m.world.bus.wired(pin)) return m.world.level(pin) === 0;
  m.world.note('spi select', `Diğer kart SPI ile konuşuyor, ama bu kartın seçme pini (${pin}) boşta, bu yüzden dinlemiyor. Onu diğer kartın CS için kullandığı pine bağla.`, `The other board talks over SPI, but the select pin of this one (${pin}) is not connected, so it does not listen. Connect it to the pin that the other board uses for CS.`);
  return false;
}

/** What several boards put on one wire at the same time: a 0 of one of them wins. */
export const mixed = (all: readonly (readonly number[])[]): number[] => all.reduce<number[]>((sum, one) => sum.map((b, i) => b & (one[i] ?? 255)), [...(all[0] ?? [])]);
