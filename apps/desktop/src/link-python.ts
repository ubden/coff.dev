import { BoardTrouble, bytesOf, openPython, type Cable, type PythonBoard, type Signals } from '@coff/board-link';
import source from '../../../firmware/coff-link-micropython/coff_link.py?raw';
import { LineError, type Transport } from './link.ts';
import { LINK } from './texts-link.ts';

// The live pins of a board with MicroPython. Its program stays as it is: a small one of ours looks at the pins beside it.

/** The chips whose pins our program can read, and the name of their part in it. */
const PARTS: Readonly<Record<string, string>> = { RP2040: 'RP2', RP2350: 'RP2', ESP32: 'ESP32', ESP32S2: 'ESP32', ESP32S3: 'ESP32', ESP32C3: 'ESP32', ESP32C6: 'ESP32', ESP8266: 'ESP8266' };

/** What a board gets to run: only what its chip needs, and no comments. `machine`: what MicroPython says about the board. Undefined for other chips. */
export function boardSide(machine: string): string | undefined {
  const chip = machine.split(' with ').at(-1)!.replaceAll('-', '').toUpperCase();
  const part = Object.hasOwn(PARTS, chip) ? PARTS[chip] : undefined;
  if (!part) return undefined;
  return source
    .replaceAll('\r', '')
    .replace(/^ *# \[(\w+)\n([^]*?)^ *# \]\n/gm, (_, name: string, code: string) => (name === part ? code : ''))
    .replace(/^ *(?:#.*)?\n/gm, '')
    .replace(/^ +/gm, (room) => ' '.repeat(Math.ceil(room.length / 4)));
}

/** Milliseconds that a program gets to end after the stop key. */
const ENDS = 2000;

/** A board with MicroPython. `open` stops its program, starts ours and then the one of the board again. Nothing is stored on it. */
export class PythonTransport implements Transport {
  readonly python = true;
  /** There is no main.py on the board. */
  empty = false;
  private readonly cable: Cable;
  private readonly pace: number;
  private readonly over = new AbortController();
  private board: PythonBoard | undefined;
  private closing = false;
  /** Done when the program on the board has ended. */
  private running: Promise<void> = Promise.resolve();

  /** `pace`: tests are in a hurry. */
  constructor(cable: Cable, pace = 1) {
    [this.cable, this.pace] = [cable, pace];
  }

  async open(heard: (bytes: Uint8Array) => void, gone: () => void): Promise<void> {
    try {
      const board = (this.board = await openPython(this.cable, { signal: this.over.signal, pace: this.pace }));
      const code = board.facts?.kind === 'micropython' ? boardSide(board.facts.machine ?? '') : undefined;
      if (!code) throw new LineError('board', [LINK.pythonChip]);
      this.empty = !(await board.list()).some((f) => f.name === 'main.py' && !f.folder);
      await new Promise<void>((begun, failed) => {
        board.line.left = () => (failed(new LineError('board', [LINK.gone])), gone());
        const done = board.run(`${code}${this.empty ? '' : "execfile('main.py')\n"}`, (words) => {
          begun();
          if (!this.closing) heard(bytesOf(words));
        });
        this.running = done.then(
          async ({ error }) => {
            if (this.closing) return;
            // The program is over, but our part goes on. Whoever wants to can write to the board now.
            heard(bytesOf(error));
            begun();
            board.line.ear = (bytes) => (board.line.drop(), heard(bytes));
            await board.friendly().catch(() => undefined);
          },
          (e: unknown) => failed(e),
        );
      });
    } catch (e) {
      await this.board?.line.close();
      throw e instanceof BoardTrouble ? new LineError('board', [e.text, ...(e.todo ? [e.todo] : [])]) : e;
    }
  }

  /** MicroPython has one speed. */
  async setSpeed(): Promise<void> {}

  async send(words: string): Promise<void> {
    // The question of the library would be a key for the board.
    if (words[0] !== '\x02') await this.write(bytesOf(words.replace(/\r?\n$/, '\r')));
  }

  write(bytes: Uint8Array): Promise<void> {
    return this.cable.write(bytes);
  }

  setSignals(signals: Signals): Promise<void> {
    return this.cable.setSignals(signals);
  }

  /** The board starts again with its own program, and ours is gone. */
  async close(): Promise<void> {
    const { board } = this;
    if (!board || this.closing) return;
    this.closing = true;
    board.line.ear = undefined;
    await board.stop();
    await Promise.race([this.running, new Promise((go) => setTimeout(go, ENDS * this.pace))]);
    await board.start().catch(() => undefined);
    this.over.abort();
    await board.line.close();
  }
}
