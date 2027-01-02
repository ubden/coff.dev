import { hmac256 } from '@coff/sketch';
import type { Transport } from './link.ts';
import { bytesOf, WireError, wordsOf, type Wire, type Wires, type WireTrouble } from './wires.ts';

// The same messages as over the USB cable, over the network. firmware/coff-link/PROTOCOL.md describes how both sides
// show that they know the password before a single message goes out.

/** The door that CoffLink opens on a board or a Raspberry Pi when nobody chooses another one. */
export const AIR_PORT = 2633;
/** Bytes of a password. The board refuses others as well. */
const SHORTEST = 8;
const LONGEST = 64;
export const fitsPassword = (password: string): boolean => {
  const size = new TextEncoder().encode(password).length;
  return size >= SHORTEST && size <= LONGEST;
};
/** Milliseconds between two signs of life. Without them the board hangs up, so that it does not wait for somebody who is gone. */
const BEAT = 1000;
/** Milliseconds for the whole greeting. */
const PATIENCE = 6000;
/** Signs of one line of the greeting. */
const MOST = 100;

/** `password`: it does not fit. `taken`: another computer is connected. `other`: this is no CoffLink. `false`: it does not know the password itself. */
export type AirTrouble = WireTrouble | 'password' | 'taken' | 'other' | 'false' | 'late';
export class AirError extends Error {
  readonly why: AirTrouble;
  constructor(why: AirTrouble) {
    super(why);
    this.why = why;
  }
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/** What only somebody with the password can say about these two numbers. */
export const proof = (password: string, who: 'board' | 'computer', board: string, computer: string): string => hex(hmac256(new TextEncoder().encode(password), bytesOf(`${who} ${board} ${computer}`)));

/** A board or a Raspberry Pi in the network of the person. */
export class WifiTransport implements Transport {
  readonly air = true;
  private readonly wire: Wire;
  private early: string[] | undefined = [];
  private heard: (bytes: Uint8Array) => void = () => undefined;
  private gone: () => void = () => undefined;
  private over = false;
  private readonly beat = setInterval(() => void this.write(Uint8Array.of(10)), BEAT);

  private constructor(wire: Wire) {
    this.wire = wire;
  }

  /** Calls the board and greets it. Throws an `AirError`. */
  static async call(wires: Wires, host: string, port: number, password: string, nonce = hex(crypto.getRandomValues(new Uint8Array(16)))): Promise<WifiTransport> {
    let box = '';
    let ended = false;
    let wake = () => undefined as void;
    let line: WifiTransport | undefined;
    let wire: Wire;
    try {
      wire = await wires.open(
        host,
        port,
        true,
        (bytes) => (line ? line.hear(bytes) : ((box += bytes), wake())),
        () => ((ended = true), line?.end(), wake()),
      );
    } catch (e) {
      throw new AirError(e instanceof WireError ? e.why : 'failed');
    }
    const end = Date.now() + PATIENCE;
    /** The next line of the greeting. */
    const next = async (): Promise<string> => {
      for (;;) {
        const at = box.indexOf('\n');
        if (at > MOST || (at < 0 && box.length > MOST)) throw new AirError('other');
        if (at >= 0) {
          const words = box.slice(0, at).replace(/\r$/, '');
          box = box.slice(at + 1);
          return words;
        }
        if (ended) throw new AirError(box ? 'other' : 'failed');
        const left = end - Date.now();
        if (left <= 0) throw new AirError('late');
        await new Promise<void>((go) => {
          const timer = setTimeout(go, left);
          wake = () => (clearTimeout(timer), go());
        });
      }
    };
    try {
      const first = await next();
      if (first === 'CoffLink busy') throw new AirError('taken');
      const board = /^CoffLink 1 ([\da-f]{32})$/.exec(first)?.[1];
      if (!board) throw new AirError('other');
      wire.send(`${nonce} ${proof(password, 'computer', board, nonce)}\n`);
      const answer = await next();
      if (answer === 'no') throw new AirError('password');
      // Somebody who only waits for passwords does not get past this.
      if (answer !== `ok ${proof(password, 'board', board, nonce)}`) throw new AirError('false');
    } catch (e) {
      wire.close();
      throw e;
    }
    line = new WifiTransport(wire);
    if (box) line.hear(box);
    if (ended) line.end();
    return line;
  }

  async open(heard: (bytes: Uint8Array) => void, gone: () => void): Promise<void> {
    [this.heard, this.gone] = [heard, gone];
    const { early } = this;
    this.early = undefined;
    for (const piece of early ?? []) heard(bytesOf(piece));
    if (this.over) gone();
  }

  private hear(bytes: string): void {
    if (this.early) this.early.push(bytes);
    else this.heard(bytesOf(bytes));
  }
  private end(): void {
    if (this.over) return;
    this.over = true;
    clearInterval(this.beat);
    if (!this.early) this.gone();
  }

  /** The air has no speed that a program chooses. */
  async setSpeed(): Promise<void> {}
  send(words: string): Promise<void> {
    return this.write(new TextEncoder().encode(words));
  }
  async write(bytes: Uint8Array): Promise<void> {
    if (!this.over) this.wire.send(wordsOf(bytes));
  }
  async setSignals(): Promise<void> {}
  async close(): Promise<void> {
    this.over = true;
    clearInterval(this.beat);
    this.wire.close();
  }
}
