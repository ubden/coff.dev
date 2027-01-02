import type { Cable, Signals } from '../src/line.ts';

/** What can be wrong with a cable or a board. */
export interface Faults {
  /** Every so many bytes from the board one gets lost. */
  loses?: number;
  /** Every so many bytes to the board one gets lost. */
  swallows?: number;
  /** The cable is pulled after so many bytes went to the board. */
  pulledAfter?: number;
  /** The board says nothing at all. */
  mute?: boolean;
  /** After so many bytes it takes no more, and the computer waits for ever to get rid of the rest. */
  fullAfter?: number;
  /** It never stops to send this. */
  chatters?: ArrayLike<number>;
  /** Something else is heard before the first answer: the old program was still talking. */
  noise?: string;
}

/** A cable to a board that is only pretended. What is on the other end is written for each protocol, after its official paper. */
export abstract class PlayedBoard implements Cable {
  opened = false;
  speed = 0;
  /** Each speed that the line had. */
  readonly speeds: number[] = [];
  /** Bytes that went to the board. */
  took = 0;
  dtr = false;
  rts = false;
  readonly faults: Faults;
  private heard: ((bytes: Uint8Array) => void) | undefined;
  private gone: (() => void) | undefined;
  private said = 0;
  private chatting: ReturnType<typeof setInterval> | undefined;

  constructor(faults: Faults = {}) {
    this.faults = faults;
  }

  async open(heard: (bytes: Uint8Array) => void, gone: () => void, speed: number): Promise<void> {
    // Only one can hold a port.
    if (this.opened) throw new Error('in use');
    [this.heard, this.gone, this.opened, this.speed] = [heard, gone, true, speed];
    this.speeds.push(speed);
    const before = { dtr: this.dtr, rts: this.rts };
    [this.dtr, this.rts] = [true, true];
    this.onSignals(before);
    clearInterval(this.chatting);
    if (this.faults.chatters) this.chatting = setInterval(() => this.say(this.faults.chatters!), 1);
  }

  async write(bytes: Uint8Array): Promise<void> {
    if (!this.opened) throw new Error('not open');
    for (const b of bytes) {
      if (this.faults.fullAfter !== undefined && this.took >= this.faults.fullAfter) return new Promise(() => undefined);
      this.took++;
      if (this.faults.pulledAfter !== undefined && this.took >= this.faults.pulledAfter) return this.pull();
      if (this.faults.swallows && this.took % this.faults.swallows === 0) continue;
      this.onByte(b);
    }
  }

  async setSignals({ dtr, rts }: Signals): Promise<void> {
    const before = { dtr: this.dtr, rts: this.rts };
    this.dtr = dtr ?? this.dtr;
    this.rts = rts ?? this.rts;
    this.onSignals(before);
  }

  async setSpeed(speed: number): Promise<void> {
    this.speed = speed;
    this.speeds.push(speed);
  }

  async close(): Promise<void> {
    this.opened = false;
    this.heard = undefined;
    clearInterval(this.chatting);
    this.onClose();
  }

  pull(): void {
    if (!this.opened) return;
    this.opened = false;
    this.gone?.();
  }

  /** The board sends this. */
  say(bytes: ArrayLike<number> | string): void {
    if (this.faults.mute || !this.opened) return;
    const all = typeof bytes === 'string' ? [...new TextEncoder().encode(bytes)] : Array.from(bytes);
    const out = all.filter(() => !(this.faults.loses && ++this.said % this.faults.loses === 0));
    if (out.length) this.heard?.(Uint8Array.from(out));
  }

  protected abstract onByte(byte: number): void;
  protected onSignals(_before: Required<Signals>): void {}
  protected onClose(): void {}
}
