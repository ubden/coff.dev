import { bytesOf, same, wordsOf } from './bytes.ts';
import { Line, type Cable, type LineOptions, type Progress } from './line.ts';
import { bytesFor, readRepr, textFor, type Said } from './repr.ts';
import { BoardTrouble, t } from './trouble.ts';

// Boards with MicroPython. How a program on a computer talks to them is described in the chapter "REPL" of its documentation: raw mode and raw paste mode.

const KEY = { raw: 1, friendly: 2, stop: 3, run: 4, paste: 5 } as const;
const RAW = bytesOf('raw REPL; CTRL-B to exit\r\n>');
/** Bytes of a file that go over at once. A small board has little memory for the line that carries them. */
const PIECE = 512;
/** So many files are listed, and so deep. A memory card can hold more than anybody wants to see. */
const MOST = 400;
const DEEP = 8;
/** So many signs of what a program writes are kept while somebody hears them anyway. It may run for days. */
const KEPT = 200_000;

/** What came out of a piece of Python. */
export interface Ran {
  out: string;
  /** The last lines of a program that ended with an error, word for word. */
  error: string;
}

/** A file or a folder on a board. Names have no stroke in front: `lib/sensor.py`. */
export interface BoardFile {
  name: string;
  size: number;
  folder: boolean;
}

/** What a board with Python says about itself. */
export interface PythonFacts {
  /** `micropython` or `circuitpython`. */
  kind: string;
  /** `1.24.1` */
  version: string;
  platform: string;
  /** Board and chip in its own words: `Raspberry Pi Pico W with RP2040`. */
  machine: string | undefined;
  /** Bytes that are free and all there are. Undefined: this board does not say it. */
  free: number | undefined;
  room: number | undefined;
}

const HELPERS = `import os
def q(f):
 try:return f()
 except Exception:return None
`;

const LOOK = `${HELPERS}import sys
i=sys.implementation
u=q(lambda:os.uname()[4])
c=q(lambda:os.getcwd())
v=q(lambda:os.statvfs(c or '/'))
for x in(i[0],'.'.join(str(n) for n in i[1][:3]),sys.platform,u,c,v and v[1]*v[3],v and v[1]*v[2],q(lambda:os.stat and 1)):print(repr(x))
`;

const list = (home: string): string => `${HELPERS}k=[${MOST}]
def go(p,d):
 l=q(lambda:os.listdir(p or '/'))
 if l is None:l=[] if p else os.listdir()
 for n in l:
  f=p+'/'+n
  s=q(lambda:os.stat(f))
  e=s and s[0]&0x4000
  if k[0]<1:return
  k[0]-=1
  print('d' if e else 'f',s[6] if s else q(lambda:os.size(n)) or 0,repr(f))
  if e and d:go(f,d-1)
go(${textFor(home)},${DEEP})
`;

const notPython = (heard: string): BoardTrouble =>
  new BoardTrouble(
    'asleep',
    t('Kart konuşuyor ama üzerinde MicroPython yanıt vermiyor.', 'The board talks, but no MicroPython answers on it.'),
    t('Kartın üzerinde belki bir Arduino programı var. Önce karta MicroPython yazılmalı. Üzerinde MicroPython olduğundan eminsen kabloyu çıkar, tak ve yeniden dene.', 'Perhaps there is an Arduino program on the board. Then MicroPython has to be written to it first. If you are sure that MicroPython is on it, unplug the cable, plug it in and try again.'),
    heard.replace(/[^\x20-\x7e\n]+/g, ' ').trim().slice(-300) || undefined,
  );

/** The last line of an error says what it is: `OSError: [Errno 28] ENOSPC`. */
const lastLine = (error: string): string => error.trim().split(/\r?\n/).at(-1)?.trim() ?? '';

function refused(error: string): BoardTrouble {
  const last = lastLine(error);
  const number = /^OSError: (?:\[Errno )?(\d+)/.exec(last)?.[1];
  if (number === '28') return new BoardTrouble('room', t('Kartta yer kalmadı.', 'The board is full.'), t('Karttan gereksiz dosyaları sil, sonra yeniden dene.', 'Delete files that you do not need from the board, then try again.'), last);
  if (number === '30')
    return new BoardTrouble('unable', t('Kart, dosyalarını bu yoldan değiştirtmiyor.', 'The board does not let its files be changed this way.'), t('CircuitPython kartları bilgisayarda CIRCUITPY adlı bir sürücü olarak görünür. Dosyaları oraya kopyala.', 'A board with CircuitPython shows up as a drive called CIRCUITPY. Copy the files there.'), last);
  if (number === '2') return new BoardTrouble('file', t('Bu dosya kartta yok.', 'This file is not on the board.'), undefined, last);
  if (last.startsWith('MemoryError')) return new BoardTrouble('room', t('Kartın belleği bu iş için yetmedi.', 'The board has too little memory for this.'), t('Kabloyu çıkarıp yeniden tak ve tekrar dene.', 'Unplug the cable, plug it in again and try once more.'), last);
  return new BoardTrouble('refused', t('Kart bu adımı yapamadı.', 'The board could not do this step.'), undefined, last);
}

/** Nothing came at all. A board without MicroPython is the usual reason, not the cable. */
const noPython = (): BoardTrouble =>
  new BoardTrouble(
    'silent',
    t('Karttan MicroPython yanıtı gelmedi.', 'No MicroPython answered on the board.'),
    t('Üzerinde başka bir program varsa ya da kart yeniyse önce karta MicroPython yazılmalı. MicroPython varsa doğru kartı ve bağlantı noktasını seçtiğine bak, başka bir kabloyla da dene.', 'If there is another program on it, or if the board is new, MicroPython has to be written to it first. If it has MicroPython, look whether you chose the right board and port, and try another cable too.'),
  );

/** A board with MicroPython on an open line. */
export class PythonBoard {
  readonly line: Line;
  facts: PythonFacts | undefined;
  /** Its folder for programs: `/flash` on a Pyboard, otherwise empty. */
  private home = '';
  /** Every file system except the one of the micro:bit has `stat`, folders and a mode to go on writing. */
  private full = true;
  private raw = false;
  /** False once a board said that it does not know raw paste mode. */
  private rawPaste = true;
  /** While a program is on its way to the board. */
  private going: { wanted: boolean } | undefined;

  constructor(line: Line) {
    this.line = line;
  }

  /** Stops whatever runs and waits for orders. */
  async enter(): Promise<void> {
    if (this.raw) return;
    for (let n = 0; n < 6; n++) {
      // Twice: the first one may only end what a program is waiting for.
      await this.line.write([13, KEY.stop, KEY.stop]);
      const before = wordsOf(await this.line.quiet(80, 400 + n * 200));
      await this.line.write([13, KEY.raw]);
      try {
        await this.line.until(RAW, 800);
        this.raw = true;
        return;
      } catch (e) {
        if (!(e instanceof BoardTrouble) || e.kind !== 'silent') throw e;
        if (n === 5) throw this.line.came ? notPython(before) : noPython();
      }
    }
  }

  /** Sends a program and waits until the board has taken it. */
  private async send(code: string): Promise<void> {
    const all = bytesOf(code);
    if (this.rawPaste) {
      await this.line.write([KEY.paste, 0x41, 1]);
      const [a, b] = await this.line.read(2, 2000);
      if (a === 0x52 && b === 1) return this.sendPaste(all);
      this.rawPaste = false;
      // An old one begins to greet again: "ra" was the beginning of that.
      if (a !== 0x52) await this.line.until(RAW.subarray(2), 2000);
    }
    // Without a word from the board about how much it can take, slowly.
    for (let i = 0; i < all.length; i += 256) {
      await this.line.write(all.subarray(i, i + 256));
      await this.line.rest(10);
    }
    await this.line.write([KEY.run]);
    const answer = wordsOf(await this.line.read(2, 10_000));
    if (answer !== 'OK') throw new BoardTrouble('refused', t('Kart programı almadı.', 'The board did not take the program.'), t('Kabloyu çıkarıp yeniden tak ve tekrar dene.', 'Unplug the cable, plug it in again and try once more.'), answer);
  }

  /** The board says each time how much more it can take. */
  private async sendPaste(all: Uint8Array): Promise<void> {
    const [low, high] = await this.line.read(2, 2000);
    const more = low! | (high! << 8);
    let room = more;
    for (let i = 0; i < all.length; ) {
      while (!room || this.line.waits) {
        const [said] = await this.line.read(1, 10_000);
        if (said === 1) room += more;
        else if (said === KEY.run) {
          // It does not want the rest. What is wrong comes as an error.
          await this.line.write([KEY.run]);
          return;
        }
      }
      const part = all.subarray(i, i + room);
      await this.line.write(part);
      i += part.length;
      room -= part.length;
    }
    await this.line.write([KEY.run]);
    await this.line.until([KEY.run], 20_000);
  }

  /** Waits for the end of what runs. `heard` gets what it prints, as it comes. Undefined `ms`: as long as it takes. */
  private async finish(ms: number | undefined, heard?: (words: string) => void): Promise<Ran> {
    const decoder = new TextDecoder();
    const parts = ['', ''];
    for (let n = 0; n < 2; ) {
      const piece = await this.line.some(ms ?? 1000);
      if (!piece.length) {
        if (ms === undefined) continue;
        throw new BoardTrouble('silent', t('Kart bu iş için çok uzun sürdü.', 'The board took too long for this.'), t('Kabloyu çıkarıp yeniden tak ve tekrar dene.', 'Unplug the cable, plug it in again and try once more.'));
      }
      let from = 0;
      for (let i = 0; i <= piece.length && n < 2; i++) {
        if (i < piece.length && piece[i] !== KEY.run) continue;
        const words = decoder.decode(piece.subarray(from, i), { stream: i === piece.length });
        parts[n] += words;
        if (heard && parts[n]!.length > 2 * KEPT) parts[n] = parts[n]!.slice(-KEPT);
        if (!n && words) heard?.(words);
        from = i + 1;
        if (i < piece.length) n++;
      }
      // The sign that it is ready again.
      if (n === 2 && from >= piece.length) await this.line.until([0x3e], 2000);
    }
    return { out: parts[0]!, error: parts[1]! };
  }

  /** Runs a piece of our own and gives what it printed. */
  private async ask(code: string, ms = 10_000): Promise<string> {
    await this.enter();
    await this.send(code);
    const { out, error } = await this.finish(ms);
    if (error.trim()) throw refused(error);
    return out.replaceAll('\r\n', '\n');
  }

  /** Who is there. */
  async look(): Promise<PythonFacts> {
    const said = (await this.ask(LOOK)).trim().split('\n').map(readRepr);
    const text = (v: Said | undefined) => (typeof v === 'string' ? v : undefined);
    const number = (v: Said | undefined) => (typeof v === 'number' ? v : undefined);
    const [kind, version, platform, machine, home, free, room, stat] = said;
    this.home = (text(home) ?? '').replace(/\/+$/, '');
    this.full = stat === 1;
    return (this.facts = { kind: text(kind) ?? 'micropython', version: text(version) ?? '', platform: text(platform) ?? '', machine: text(machine), free: number(free), room: number(room) });
  }

  /** Names of the modules that are part of this MicroPython. What lies on the board as a file is not among them. */
  async modules(): Promise<Set<string>> {
    const said = (await this.ask("help('modules')\n")).replace(/^Plus any modules[^]*/m, '');
    return new Set(said.split(/\s+/).filter(Boolean).map((m) => m.split('/')[0]!));
  }

  private async ready(): Promise<PythonFacts> {
    return this.facts ?? this.look();
  }

  private at(name: string): string {
    return this.full ? `${this.home}/${name}` : name;
  }

  async list(): Promise<BoardFile[]> {
    await this.ready();
    const from = `${this.home}/`;
    const out: BoardFile[] = [];
    for (const row of (await this.ask(list(this.home), 30_000)).split('\n')) {
      const [, kind, size, name] = /^([df]) (\d+) (.+)$/.exec(row.trim()) ?? [];
      const said = readRepr(name ?? '');
      if (typeof said === 'string') out.push({ name: said.startsWith(from) ? said.slice(from.length) : said.replace(/^\//, ''), size: Number(size), folder: kind === 'd' });
    }
    return out.sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  async read(name: string, step?: (done: number) => void): Promise<Uint8Array> {
    await this.ready();
    await this.enter();
    await this.send(`f=open(${textFor(this.at(name))},'rb')\nwhile 1:\n b=f.read(128)\n if not b:break\n print(repr(b))\nf.close()\n`);
    let count = 0;
    const { out, error } = await this.finish(10_000, (words) => step?.((count += words.split('\n').length - 1) * 128));
    if (error.trim()) throw refused(error);
    const parts = out.split(/\r?\n/).filter(Boolean).map(readRepr);
    if (parts.some((p) => !(p instanceof Uint8Array))) throw new BoardTrouble('differs', t(`"${name}" karttan eksiksiz okunamadı.`, `"${name}" did not come whole from the board.`), t('Yeniden dene.', 'Try again.'));
    return Uint8Array.from((parts as Uint8Array[]).flatMap((p) => [...p]));
  }

  /** Writes a file and reads it back. The old one stays until the new one is whole, as far as there is room for both. */
  async write(name: string, data: Uint8Array, step?: (done: number) => void): Promise<void> {
    await this.ready();
    const folders = name.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));
    if (folders.length && !this.full) throw new BoardTrouble('unable', t('Bu kartta klasör olamaz.', 'This board cannot have folders.'), t('Dosyayı ana klasöre taşı.', 'Move the file out of its folder.'));
    if (folders.length) await this.ask(`import os\nfor p in(${folders.map((f) => textFor(this.at(f))).join(',')},):\n try:os.mkdir(p)\n except OSError:pass\n`);
    const to = this.at(name);
    const beside = `${to}.new`;
    const spare = this.full && data.length + 8192 < (this.facts?.free ?? 0);
    const into = textFor(spare ? beside : to);
    try {
      await this.ask(`f=open(${into},'wb')\n${this.full ? 'f.close()\n' : ''}`);
      for (let i = 0; i < data.length; i += PIECE) {
        this.line.guard();
        const piece = bytesFor(data.subarray(i, i + PIECE));
        // The file of a micro:bit stays open until all of it is there.
        const wrote = (await this.ask(this.full ? `f=open(${into},'ab')\nprint(f.write(${piece}))\nf.close()\n` : `print(f.write(${piece}))\n`)).trim();
        if (wrote !== String(Math.min(PIECE, data.length - i))) throw refused('OSError: 28');
        step?.(Math.min(data.length, i + PIECE));
      }
      if (!this.full) await this.ask('f.close()\n');
      if (!same(await this.read(spare ? `${name}.new` : name), data)) throw new BoardTrouble('differs', t(`"${name}" karta eksiksiz yazılamadı.`, `"${name}" did not get onto the board whole.`), t('Yeniden dene.', 'Try again.'));
      if (spare) await this.ask(`import os\ntry:os.remove(${textFor(to)})\nexcept OSError:pass\nos.rename(${into},${textFor(to)})\n`);
    } catch (e) {
      if (e instanceof BoardTrouble) e.half = !spare;
      if (spare) await this.forget(into);
      throw e;
    }
  }

  /** Takes a half file off the board again, as far as the board still listens. */
  private async forget(half: string): Promise<void> {
    this.line.tidy();
    this.raw = false;
    await this.ask(`import os\ntry:os.remove(${half})\nexcept OSError:pass\n`).catch(() => undefined);
  }

  /** Deletes a file, or a folder with all that is in it. */
  async remove(name: string): Promise<void> {
    await this.ready();
    const at = textFor(this.at(name));
    await this.ask(this.full ? `import os\ndef rm(p):\n if os.stat(p)[0]&0x4000:\n  for n in os.listdir(p):rm(p+'/'+n)\n  os.rmdir(p)\n else:os.remove(p)\nrm(${at})\n` : `import os\nos.remove(${at})\n`, 30_000);
  }

  /** Forgets everything that ran, without starting the program of the board. */
  async clear(): Promise<void> {
    await this.enter();
    await this.line.write([KEY.run]);
    await this.line.until(RAW, 10_000);
  }

  /** Runs a program once. Nothing is stored. `heard` gets what it prints. It ends by itself, or after `stop`. */
  async run(code: string, heard: (words: string) => void): Promise<Ran> {
    const going = (this.going = { wanted: true });
    try {
      await this.clear();
      await this.send(code);
      if (!going.wanted) await this.halt();
    } finally {
      this.going = undefined;
    }
    return this.finish(undefined, heard);
  }

  /** Ends what `run` started. Does not wait for it. */
  async stop(): Promise<void> {
    // In the middle of a program these keys would be lost, or end up in it.
    if (this.going) this.going.wanted = false;
    else await this.halt();
  }
  private async halt(): Promise<void> {
    await this.line.cable.write(Uint8Array.of(KEY.stop, KEY.stop)).catch(() => undefined);
  }

  /** Goes back to the way in which a person talks to it. */
  async friendly(): Promise<void> {
    if (!this.raw) return;
    this.raw = false;
    await this.line.write([13, KEY.friendly]);
  }

  /** Several lines at once, in the paste mode of the terminal. Typed one after the other, each would get spaces from the board too. */
  async paste(code: string): Promise<void> {
    const all = bytesOf(code.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').replaceAll('\n', '\r'));
    await this.line.write([KEY.paste]);
    // The board does not say how much it can take, so it gets the lines slowly.
    for (let i = 0; i < all.length; i += 64) {
      await this.line.write(all.subarray(i, i + 64));
      await this.line.rest(15);
    }
    await this.line.write([KEY.run]);
  }

  /** Starts the board again with its own program, main.py. */
  async start(): Promise<void> {
    await this.enter();
    await this.friendly();
    await this.line.until(bytesOf('>>> '), 2000).catch(() => undefined);
    await this.line.write([KEY.run]);
  }

  /** Asks the board how the last word of a line goes on. Only while it waits at its `>>> `. */
  async complete(words: string): Promise<{ line: string; choices: string[] }> {
    const none = { line: words, choices: [] };
    if (this.raw || !words.trim() || /[\r\n\t]/.test(words)) return none;
    this.line.drop();
    await this.line.write([...bytesOf(words), 9]);
    const said = wordsOf(await this.line.quiet(150, 1500));
    // This leaves the line. Nothing of it runs.
    await this.line.write([KEY.stop]);
    await this.line.quiet(80, 600);
    return readCompletion(words, said) ?? none;
  }
}

/** What the board answers to a tab: the rest of the word, or a list of words and then the line again. */
export function readCompletion(words: string, said: string): { line: string; choices: string[] } | undefined {
  const plain = said.replaceAll('\r\n', '\n');
  if (!plain.startsWith(words)) return undefined;
  const rest = plain.slice(words.length);
  const end = rest.lastIndexOf('\n>>> ');
  if (end < 0) return rest.includes('\n') ? undefined : { line: words + rest.trimEnd(), choices: [] };
  return { line: rest.slice(end + 5), choices: rest.slice(0, end).split(/\s+/).filter(Boolean) };
}

/** Opens the line to a board with MicroPython and asks who it is. What runs on it stops. */
export async function openPython(cable: Cable, options: LineOptions = {}): Promise<PythonBoard> {
  const line = new Line(cable, options);
  await line.open(115200);
  try {
    const board = new PythonBoard(line);
    await board.look();
    return board;
  } catch (e) {
    await line.close();
    throw e;
  }
}

/** One file of a project, and how it stands on the board. */
export interface Compared {
  name: string;
  data: Uint8Array;
  state: 'new' | 'changed' | 'same';
  /** What lies there now, when it is another one. */
  old: Uint8Array | undefined;
}

/** Looks which files of a project the board has already. */
export async function compare(board: PythonBoard, files: readonly { name: string; data: Uint8Array }[], progress?: Progress): Promise<Compared[]> {
  const there = new Map((await board.list()).filter((f) => !f.folder).map((f) => [f.name, f.size]));
  const all = files.reduce((n, f) => n + (there.get(f.name) ?? 0), 0);
  let done = 0;
  const out: Compared[] = [];
  for (const { name, data } of files) {
    const size = there.get(name);
    if (size === undefined) {
      out.push({ name, data, state: 'new', old: undefined });
      continue;
    }
    const before = done;
    const old = await board.read(name, (n) => progress?.({ doing: 'read', done: before + Math.min(size, n), all }));
    done += size;
    out.push(same(old, data) ? { name, data, state: 'same', old: undefined } : { name, data, state: 'changed', old });
  }
  return out;
}

/** Writes the files that are not the same yet. */
export async function save(board: PythonBoard, files: readonly Compared[], progress?: Progress): Promise<void> {
  const open = files.filter((f) => f.state !== 'same');
  // The program comes last. If something goes wrong before, the old one still runs.
  open.sort((a, b) => Number(a.name === 'main.py') - Number(b.name === 'main.py'));
  const all = open.reduce((n, f) => n + f.data.length, 0);
  const need = open.reduce((n, f) => n + Math.max(0, f.data.length - (f.old?.length ?? 0)), 0);
  const free = (await board.look()).free;
  if (free !== undefined && need > free) throw refused('OSError: 28');
  let done = 0;
  for (const { name, data } of open) {
    const before = done;
    progress?.({ doing: 'write', done, all });
    await board.write(name, data, (n) => progress?.({ doing: 'write', done: before + n, all }));
    done += data.length;
  }
  progress?.({ doing: 'write', done: all, all });
}

/** Modules that a program asks for. */
export function importsOf(program: string): string[] {
  const out = new Set<string>();
  for (const [, many, one] of program.matchAll(/^[ \t]*(?:import[ \t]+([^#;\n]+)|from[ \t]+([\w.]+)[ \t]+import\b)/gm))
    for (const name of one ? [one] : many!.split(',')) {
      const top = /^\s*(\w+)/.exec(name)?.[1];
      if (top) out.add(top);
    }
  return [...out];
}

/** Modules that neither the board nor the files have. Older boards write a `u` in front of some names, and newer ones take both. */
export function missing(programs: readonly string[], modules: ReadonlySet<string>, files: readonly string[]): string[] {
  const there = new Set(files.map((f) => f.replace(/^lib\//, '').split('/')[0]!.replace(/\.(py|mpy)$/, '')));
  const known = (name: string) => [name, `u${name}`, `_${name}`, name.replace(/^u/, '')].some((n) => modules.has(n) || there.has(n));
  return [...new Set(programs.flatMap(importsOf))].filter((name) => !known(name));
}
