import { Ear, Net, type Bus, type Chip, type World } from '@coff/sketch';
import { diskAt, readPython } from '../../sketch/src/python/index.ts';
import { PlayedBoard, type Faults } from './played.ts';

export interface PlayedPythonWith extends Faults {
  /** `paste`: knows raw paste mode. `refuses`: knows the question and says no. `old`: does not know it at all. */
  knows?: 'paste' | 'refuses' | 'old';
  /** The program of the board catches Ctrl-C so many times. */
  stubborn?: number;
  /** So does a program that it was told to run. */
  deaf?: number;
  /** The files cannot be written. */
  locked?: boolean;
  /** Bytes that raw paste mode takes at once. */
  window?: number;
  /** What a program says that does not end by itself. Undefined: this one ends. */
  endless?: (code: string) => string | undefined;
}

/** What a program prints, and its error. */
interface Ran {
  out: string;
  error: string;
}

/**
 * A board with MicroPython. The line follows the chapter "REPL" of its documentation byte by byte.
 * What it is told to run is run by the MicroPython of this project, with a disk that stays.
 */
export class PlayedPython extends PlayedBoard {
  /** Programs that it was told to run. */
  readonly ran: string[] = [];
  starts = 0;
  mode: 'program' | 'friendly' | 'raw' | 'paste' | 'lines' | 'busy' = 'program';
  protected readonly with: PlayedPythonWith;
  private line: number[] = [];
  private room = 0;
  private stops = 0;
  private readonly net = new Net();

  constructor(all: PlayedPythonWith = {}) {
    super(all);
    this.with = all;
  }

  /** The files on it. The simulated board writes the piece that runs over `main.py`, so the real one has another name there. */
  file(name: string): string | undefined {
    const data = diskAt(this.net, 'u')?.read(name.replace('main.py', 'main_py'));
    return data && new TextDecoder().decode(data);
  }
  put(name: string, text: string | Uint8Array): void {
    this.exec('pass');
    const disk = diskAt(this.net, 'u')!;
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) disk.addFolder(parts.slice(0, i).join('/'));
    disk.write(name.replace('main.py', 'main_py'), typeof text === 'string' ? new TextEncoder().encode(text) : text);
  }

  protected exec(code: string): Ran {
    if (code.startsWith("help('modules')")) return { out: '__main__          framebuf          micropython       usocket\r\n_asyncio          machine           neopixel          umqtt/simple\r\nasyncio/__init__  math              time\r\nPlus any modules on the filesystem\r\n', error: '' };
    let out = '';
    const chip = { kind: 'fast', family: 'rp2040', model: 'rp2040', pins: new Map(), volts: 3.3, adcBits: 12, adcVolts: 3.3, lines: {}, uarts: [] } as unknown as Chip;
    const bus: Bus = { send: () => 2, ask: () => undefined, swap: (_lines, bytes) => Array.from(bytes, () => 255), at: () => [], wired: () => false, listen: (_pin, baud, room) => new Ear(baud, room, () => 0), leave: () => undefined, say: () => undefined };
    const world: World = { uid: 'u', chip, bus, net: this.net, talks: [], sync: () => undefined, drive: () => undefined, level: () => 0, volts: () => undefined, print: (b) => void (out += b), inbox: [], chance: () => 0.5, note: () => undefined, touched: () => false, restart: () => undefined };
    const engine = readPython(code.replaceAll('main.py', 'main_py'), chip).start(world);
    for (let t = 1000; t <= 20_000_000 && !engine.problem && !out.endsWith('>>> '); t += 20_000) engine.run(t);
    const words = new TextDecoder().decode(Uint8Array.from(out, (c) => c.charCodeAt(0))).replace(/(\r?\n)?>>> $/, '$1');
    const at = words.indexOf('Traceback');
    const shown = (at < 0 ? words : words.slice(0, at)).split('\n').filter((l) => !/^f \d+ '\/main\.py'/.test(l)).join('\n').replaceAll('main_py', 'main.py');
    return { out: shown, error: at < 0 ? (engine.problem?.text.en ?? '') : words.slice(at) };
  }

  /** With its power, or after a soft reset. */
  private greet(): void {
    this.say('\r\nMicroPython v1.24.1 on 2024-11-29; Raspberry Pi Pico with RP2040\r\nType "help()" for more information.\r\n>>> ');
  }

  protected onByte(byte: number): void {
    if (this.mode === 'program') {
      if (byte === 3 && ++this.stops > (this.with.stubborn ?? 0)) {
        this.say('Traceback (most recent call last):\r\n  File "main.py", line 4, in <module>\r\nKeyboardInterrupt: \r\n');
        this.mode = 'friendly';
        this.greet();
      }
      return;
    }
    if (this.mode === 'busy') {
      if (byte === 3 && ++this.stops > (this.with.deaf ?? 0)) {
        this.mode = 'raw';
        this.say('\x04Traceback (most recent call last):\r\n  File "<stdin>", line 2, in <module>\r\nKeyboardInterrupt: \r\n\x04>');
      }
      return;
    }
    if (this.mode === 'friendly') return this.friendly(byte);
    if (this.mode === 'lines') return this.lines(byte);
    if (this.mode === 'paste') return this.paste(byte);
    if (byte === 1) {
      // The question for raw paste mode ends with the same byte.
      if (this.line.length === 2 && this.line[0] === 5 && this.line[1] === 0x41) return this.asked();
      this.line = [];
      this.say('raw REPL; CTRL-B to exit\r\n>');
    } else if (byte === 2) {
      this.line = [];
      this.mode = 'friendly';
      this.greet();
    } else if (byte === 3) this.line = [];
    else if (byte === 4) {
      const code = this.take();
      this.say('OK');
      if (code) return this.work(code);
      this.starts++;
      this.say('\r\nMPY: soft reboot\r\nraw REPL; CTRL-B to exit\r\n>');
    } else this.line.push(byte);
  }

  private asked(): void {
    const { knows = 'paste', window = 32 } = this.with;
    this.line = [];
    if (knows === 'old') return this.say('raw REPL; CTRL-B to exit\r\n>');
    if (knows === 'refuses') return this.say('R\0');
    this.mode = 'paste';
    this.room = window;
    this.say([0x52, 1, window & 255, window >> 8, 1]);
  }

  private paste(byte: number): void {
    const { window = 32 } = this.with;
    if (byte === 4) {
      this.mode = 'raw';
      const code = this.take();
      this.say([4]);
      return this.work(code);
    }
    this.line.push(byte);
    // Whoever sends more than was allowed has not read the documentation.
    if (this.line.length > this.room + window) throw new Error('too much at once');
    if (this.line.length >= this.room) {
      this.room += window;
      this.say([1]);
    }
  }

  private take(): string {
    const code = new TextDecoder().decode(Uint8Array.from(this.line));
    this.line = [];
    return code;
  }

  private work(code: string): void {
    this.ran.push(code);
    const goes = this.with.endless?.(code) ?? (code.startsWith('while True:') ? 'round\r\n' : undefined);
    if (goes !== undefined) {
      [this.mode, this.stops] = ['busy', 0];
      return this.say(goes);
    }
    const { out, error } = this.with.locked && /'[wa]b'/.test(code) ? { out: '', error: 'Traceback (most recent call last):\r\n  File "<stdin>", line 1, in <module>\r\nOSError: [Errno 30] Read-only filesystem\r\n' } : this.exec(code);
    this.say(out.replaceAll(/\r?\n/g, '\r\n'));
    this.say([4]);
    this.say(error.replaceAll(/\r?\n/g, '\r\n'));
    this.say([4]);
    this.say('>');
  }

  /** Paste mode of the terminal: it takes all lines, shows them, and runs them as one piece. */
  private lines(byte: number): void {
    if (byte === 3) {
      this.line = [];
      this.mode = 'friendly';
      this.say('\r\n>>> ');
    } else if (byte === 4) {
      const code = this.take();
      this.ran.push(code);
      this.mode = 'friendly';
      const { out, error } = this.exec(code);
      this.say(`\r\n${(out + error).replaceAll(/\r?\n/g, '\r\n')}>>> `);
    } else {
      this.line.push(byte === 13 ? 10 : byte);
      this.say(byte === 13 ? '\r\n=== ' : [byte]);
    }
  }

  private friendly(byte: number): void {
    const words = new TextDecoder().decode(Uint8Array.from(this.line));
    if (byte === 1) {
      this.mode = 'raw';
      this.line = [];
      this.say('\r\nraw REPL; CTRL-B to exit\r\n>');
    } else if (byte === 3) {
      this.line = [];
      this.say('\r\n>>> ');
    } else if (byte === 4) {
      this.starts++;
      this.say('\r\nMPY: soft reboot\r\n');
      this.mode = 'program';
      this.stops = 0;
    } else if (byte === 5 && !this.line.length) {
      this.mode = 'lines';
      this.say('\r\npaste mode; Ctrl-C to cancel, Ctrl-D to finish\r\n=== ');
    } else if (byte === 13) {
      this.line = [];
      this.say('\r\n>>> ');
    } else if (byte === 9) {
      const all = ['machine', 'math', 'micropython'];
      const fit = all.filter((m) => m.startsWith(words.slice(words.lastIndexOf(' ') + 1)));
      const word = words.slice(words.lastIndexOf(' ') + 1);
      if (fit.length === 1) this.say(fit[0]!.slice(word.length));
      else if (fit.length) this.say(`\r\n${fit.join('         ')}\r\n>>> ${words}`);
    } else {
      this.line.push(byte);
      this.say([byte]);
    }
  }
}

/** A micro:bit: a few files, no folders, and nothing that tells about them but their names and sizes. */
export class PlayedMicrobit extends PlayedPython {
  readonly files = new Map<string, number[]>();
  private writing: string | undefined;

  protected override exec(code: string): Ran {
    const done = (out = ''): Ran => ({ out, error: '' });
    if (code.includes('sys.implementation')) return done(`'micropython'\n'1.18.0'\n'microbit'\n'micro:bit with nRF52833'\nNone\nNone\nNone\nNone\n`);
    if (code.includes('def go')) return done([...this.files].map(([n, d]) => `f ${d.length} '/${n}'\n`).join(''));
    const name = /open\('([^']+)','(\w+)'\)/.exec(code);
    if (name?.[2] === 'wb') this.files.set((this.writing = name[1]!), []);
    else if (name?.[2] === 'rb') {
      const data = this.files.get(name[1]!);
      if (!data) return { out: '', error: 'OSError: [Errno 2] ENOENT' };
      return done(data.length ? `b'${data.map((b) => `\\x${b.toString(16).padStart(2, '0')}`).join('')}'\n` : '');
    }
    const piece = /f\.write\(b'([^]*)'\)\)/.exec(code)?.[1];
    if (piece !== undefined) {
      const bytes = [...piece.matchAll(/\\x(..)|\\(n|'|\\)|([^\\])/g)].map((m) => (m[1] ? Number.parseInt(m[1], 16) : m[2] ? (m[2] === 'n' ? 10 : m[2].charCodeAt(0)) : m[3]!.charCodeAt(0)));
      this.files.get(this.writing!)!.push(...bytes);
      return done(`${bytes.length}\n`);
    }
    const gone = /os\.remove\('([^']+)'\)/.exec(code)?.[1];
    if (gone) this.files.delete(gone);
    return done();
  }
}
