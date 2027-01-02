import { ask, channel, installed } from './shell.ts';

/**
 * TCP for the circuits. Only the installed program has it: a page in a browser can open no lines of its own and no doors.
 * `src-tauri/src/net.rs` does the work and looks at every address once more. Letters stand for bytes here, as in the network of the lab.
 */

export const bytesOf = (words: string): Uint8Array<ArrayBuffer> => Uint8Array.from(words, (c) => c.charCodeAt(0));
export function wordsOf(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/** `local`: the address lies in the home network or on this computer, and nobody allowed it. `name`: nobody knows this name. `door`: this port is none for pages. */
export type WireTrouble = 'local' | 'name' | 'door' | 'failed' | 'many';
export class WireError extends Error {
  readonly why: WireTrouble;
  constructor(why: WireTrouble) {
    super(why);
    this.why = why;
  }
}

export interface Wire {
  send(bytes: string): void;
  close(): void;
}
/** A door on this computer behind which a board answers. */
export interface Door {
  /** As a browser wants it: 127.0.0.1:53817 */
  readonly host: string;
  send(line: number, bytes: string): void;
  /** Ends one line. What was sent before still arrives. */
  hang(line: number): void;
  /** Opens it in the browser of the person. */
  show(): void;
  close(): void;
}

export interface Wires {
  /** Calls somebody. `home`: the person allowed this address, so it may lie in the home network. `gone` is called once, when the line ends by itself. */
  open(host: string, port: number, home: boolean, heard: (bytes: string) => void, gone: () => void): Promise<Wire>;
  /** Throws when the name leads into the home network, or nowhere. */
  look(host: string): Promise<void>;
  /** The system asks the person whether this address may be used. */
  allow(host: string, port: number, turkish: boolean): Promise<boolean>;
  /** Opens a door for the browser of this computer, or after another question for the home network. No bytes: the line is over. */
  serve(lan: boolean, turkish: boolean, heard: (line: number, bytes: string) => void): Promise<Door | undefined>;
}

const troubles: readonly string[] = ['local', 'name', 'door', 'failed', 'many'] satisfies WireTrouble[];
const tell = async <T>(command: string, args: Record<string, unknown>): Promise<T> => {
  try {
    return await ask<T>(command, args);
  } catch (e) {
    throw new WireError(troubles.includes(e as string) ? (e as WireTrouble) : 'failed');
  }
};

/** Commands of the program may overtake each other. Those of one line wait for the one before. */
function inTurn(): (next: () => Promise<unknown>) => void {
  let last: Promise<unknown> = Promise.resolve();
  return (next) => void (last = last.then(next, next).catch(() => undefined));
}

export class ShellWires implements Wires {
  async open(host: string, port: number, home: boolean, heard: (bytes: string) => void, gone: () => void): Promise<Wire> {
    let over = false;
    const line = await tell<number>('net_open', {
      host,
      port,
      home,
      heard: channel<ArrayBuffer | number[]>((piece) => {
        if (over) return;
        const bytes = new Uint8Array(piece);
        if (bytes.length) return heard(wordsOf(bytes));
        over = true;
        gone();
      }),
    });
    const next = inTurn();
    return {
      send: (bytes) => next(() => ask('net_send', { line, bytes: Array.from(bytesOf(bytes)) })),
      close: () => ((over = true), next(() => ask('net_hang', { line }))),
    };
  }

  look(host: string): Promise<void> {
    return tell('net_look', { host });
  }

  allow(host: string, port: number, turkish: boolean): Promise<boolean> {
    return tell('net_allow', { host, port, turkish });
  }

  async serve(lan: boolean, turkish: boolean, heard: (line: number, bytes: string) => void): Promise<Door | undefined> {
    const door = await tell<{ id: number; host: string } | null>('net_serve', {
      lan,
      turkish,
      heard: channel<ArrayBuffer | number[]>((piece) => {
        // The number of the line stands in front of what came over it.
        const bytes = new Uint8Array(piece);
        if (bytes.length >= 4) heard(new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true), wordsOf(bytes.subarray(4)));
      }),
    });
    if (!door) return undefined;
    const turns = new Map<number, ReturnType<typeof inTurn>>();
    const next = (line: number) => {
      let turn = turns.get(line);
      if (!turn) turns.set(line, (turn = inTurn()));
      return turn;
    };
    return {
      host: door.host,
      send: (line, bytes) => next(line)(() => ask('net_send', { line, bytes: Array.from(bytesOf(bytes)) })),
      hang: (line) => (next(line)(() => ask('net_hang', { line })), void turns.delete(line)),
      show: () => void ask('net_show', { id: door.id }).catch(() => undefined),
      close: () => void ask('net_unserve', { id: door.id }).catch(() => undefined),
    };
  }
}

let shell: Wires | undefined;
/** Undefined in a browser. */
export const wires = (): Wires | undefined => (installed() ? (shell ??= new ShellWires()) : undefined);
