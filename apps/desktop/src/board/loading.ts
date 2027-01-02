import {
  BoardTrouble,
  bytesOf,
  checkMicrobit,
  checkUf2,
  closeEsp,
  compare,
  espPort,
  fitsPort,
  hurryEsp,
  importsOf,
  leaveAvr,
  nameOfCopy,
  missing,
  openAvr,
  openEsp,
  openPython,
  placed,
  planEsp,
  readAvr,
  readDrive,
  readEsp,
  remarks,
  saidBy,
  save,
  span,
  touch,
  wayOf,
  writeAvr,
  writeEsp,
  writeHex,
  type AvrBoard,
  type BoardFile,
  type Compared,
  type Drive,
  type EspFile,
  type Progress,
  type PythonBoard,
  type Step,
  type Usb,
  type Way,
} from '@coff/board-link';
import type { Text } from '@coff/catalog';
import { LineError } from '../link.ts';
import { LINK } from '../texts-link.ts';
import { fill, LOAD } from '../texts-load.ts';
import { keepCopy, type Copy } from './backups.ts';
import { listenTo, lookAvr, lookEsp, seenDrive, seenPython, type Seen } from './look.ts';
import { readBuild } from './idf-build.ts';
import { PICK_ROOM, readPicked, tooBig, type Picked } from './pick.ts';
import { around as here, choosePlace, type Around, type Place } from './places.ts';

/** python: files for MicroPython. file: a program that was built somewhere else. */
export type Kind = 'python' | 'file';
export type Tab = 'load' | 'files' | 'talk' | 'copies';

/** The board that is meant. */
export interface Target {
  /** Its id in the catalogue. */
  id: string;
  name: string;
  chip: string;
  speaks: boolean;
  /** Its name on the desk. Two boards of the same kind have a program each. */
  uid?: string | undefined;
}

/** What goes on right now. */
export interface Job {
  doing: Text;
  step?: Step;
  /** Milliseconds, and how far the step was at the beginning: for the time that is left. */
  since: number;
  /** It ends only when the person or the program says so. */
  endless?: boolean;
}

/** Signs of the terminal that are kept. */
const KEEP = 40_000;
/** Milliseconds between two drawings of the window. */
const DRAW = 80;
/** Signs that go into the terminal at once. */
const PASTE = 8000;
/** Milliseconds that a board gets to leave and to come back as its own loader. */
const RETURN = 12_000;
/** The ports that the loaders of Arduino boards with a 32U4 show. */
const LOADER_PIDS = [0x0036, 0x0037, 0x0236, 0x0237, 0x9205, 0x9206, 0x000c, 0x000d];

const wrongBoard = (real: string, wanted: string): BoardTrouble => new BoardTrouble('chip', fill(LOAD.otherChip, real, wanted), LOAD.otherChipTodo);

/** Turns everything that can be thrown into words for people. */
function troubleOf(e: unknown): BoardTrouble {
  if (e instanceof BoardTrouble) return e;
  if (e instanceof LineError) return new BoardTrouble(e.why === 'cancelled' ? 'stopped' : 'refused', LINK[e.why]);
  return new BoardTrouble('refused', LOAD.strange, LOAD.strangeTodo, e instanceof Error ? e.message : String(e));
}

/** Everything the window for real boards knows and does. It needs no page, so all of it can be tested with pretended boards. */
export class Loading {
  open = false;
  tab: Tab = 'load';
  target: Target | undefined;
  kind: Kind = 'file';
  place: Place | undefined;
  /** The person chose a port, or a board has answered there. Before that it is a guess. */
  settled = false;
  /** Path of the drive that the board shows. */
  drive: string | undefined;
  job: Job | undefined;
  trouble: BoardTrouble | undefined;
  done: Text | undefined;
  /** Something the person should know before it goes on. */
  question: { words: Text[]; go: () => void } | undefined;
  /** A browser cannot find a board that came back. The person has to choose it again. */
  again: ((place: Place) => void) | undefined;
  seen: Seen | undefined;
  /** The open line to a board with MicroPython. */
  python: PythonBoard | undefined;
  files: BoardFile[] | undefined;
  /** The files of the project next to those on the board. */
  compared: Compared[] | undefined;
  /** Modules that the program asks for and the board does not have. */
  missing: string[] = [];
  picked: Picked | undefined;
  /** Files out of a copy take the place of those of the project. */
  brought: { name: string; files: EspFile[] } | undefined;
  /** A copy is made before something is written over. */
  keep = true;
  talk = '';
  /** The program of the person runs. */
  running = false;
  /** Another number after each change. */
  version = 0;
  private readonly around: Around;
  private stopper: AbortController | undefined;
  /** When the program was asked to stop. 0: not yet. */
  private asked = 0;
  /** What ran on the board was stopped by us. */
  private halted = false;
  /** The last board is being let go. The computer has one line, so nothing else begins before. */
  private leaving: Promise<void> = Promise.resolve();
  private decoder = new TextDecoder();
  private drawing: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(around: Around) {
    this.around = around;
  }

  readonly subscribe = (changed: () => void): (() => void) => {
    this.listeners.add(changed);
    return () => this.listeners.delete(changed);
  };
  private tell(): void {
    clearTimeout(this.drawing);
    this.drawing = undefined;
    this.version++;
    for (const changed of this.listeners) changed();
  }
  /** Much comes at once from a board. The page is drawn a moment later. */
  private soon(): void {
    this.drawing ??= setTimeout(() => this.tell(), DRAW);
  }

  get way(): Way {
    return this.target ? wayOf(this.target.id, this.target.chip) : { kind: 'none' };
  }
  /** Ports can be listed. */
  get lists(): boolean {
    return !!this.around.ports;
  }
  ports = (): Promise<Place[]> => this.around.ports?.() ?? Promise.resolve([]);
  drives = (): Promise<Drive[]> => this.around.drives?.().catch(() => []) ?? Promise.resolve([]);

  // ---- What the person chooses

  show(tab: Tab = 'load'): void {
    [this.open, this.tab] = [true, tab];
    this.tell();
  }

  setTab(tab: Tab): void {
    this.tab = tab;
    this.tell();
  }

  setTarget(target: Target | undefined, kind?: Kind): void {
    const other = target?.id !== this.target?.id || target?.uid !== this.target?.uid;
    if (this.job || (!other && (kind ?? this.kind) === this.kind)) return;
    this.target = target;
    const wanted = kind ?? this.kind;
    this.kind = !target?.speaks ? 'file' : this.way.kind === 'none' ? 'python' : wanted;
    if (other) this.forget();
    this.tell();
  }

  setKind(kind: Kind): void {
    this.setTarget(this.target, kind);
  }

  /** `itself`: nobody chose it, the board left its port or came back at another one. Then the file and the last words stay. */
  setPlace(place: Place | undefined, itself = false): void {
    if (this.job || place?.key === this.place?.key) return;
    void this.letGo();
    this.place = place;
    this.forgetBoard();
    if (!itself) [this.trouble, this.done, this.settled] = [undefined, undefined, true];
    this.tell();
  }

  setDrive(path: string | undefined): void {
    if (this.job || path === this.drive) return;
    this.drive = path;
    this.tell();
  }

  /** Opens the list of the browser. */
  async choose(): Promise<void> {
    this.trouble = undefined;
    try {
      const place = await choosePlace();
      if (!place) return;
      if (this.again) this.again(place);
      else this.setPlace(place);
    } catch (e) {
      this.trouble = troubleOf(e);
    }
    this.tell();
  }

  setKeep(keep: boolean): void {
    this.keep = keep;
    this.tell();
  }

  /** What is known about the other board is not true for this one. */
  private forgetBoard(): void {
    [this.seen, this.files, this.compared, this.question, this.missing] = [undefined, undefined, undefined, undefined, []];
  }
  private forget(): void {
    this.forgetBoard();
    [this.trouble, this.done, this.picked, this.brought] = [undefined, undefined, undefined, undefined];
  }

  /** Whether the board on the port can be the one that was chosen. Undefined: the port does not say enough. */
  get fits(): boolean | undefined {
    return this.target && this.place?.usb ? fitsPort(this.place.usb, this.target.id, this.target.chip) : undefined;
  }

  pick(files: readonly EspFile[]): void {
    [this.trouble, this.done, this.question, this.picked] = [undefined, undefined, undefined, undefined];
    try {
      this.picked = readPicked(files, this.way);
    } catch (e) {
      this.trouble = troubleOf(e);
    }
    this.tell();
  }

  /** The same with files of the computer. What is much too big is not even read. */
  async pickFiles(files: readonly Pick<File, 'name' | 'size' | 'arrayBuffer'>[]): Promise<void> {
    const big = files.find((f) => f.size > PICK_ROOM.bytes);
    if (big) {
      [this.picked, this.done, this.trouble] = [undefined, undefined, tooBig(big.name)];
      return this.tell();
    }
    if (files.length) this.pick(await Promise.all(files.slice(0, PICK_ROOM.files + 1).map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) }))));
  }

  /** Takes what ESP-IDF has built: the folder `build`, with the list of the places. */
  async pickBuild(files: Parameters<typeof readBuild>[0]): Promise<void> {
    if (!files.length || this.job) return;
    try {
      const { files: found, at } = await readBuild(files);
      this.pick(found);
      if (this.picked?.kind === 'esp') this.picked = { ...this.picked, at };
    } catch (e) {
      [this.picked, this.done, this.trouble] = [undefined, undefined, troubleOf(e)];
    }
    this.tell();
  }

  /** The person typed in where a file belongs. */
  setAt(name: string, at: number | undefined): void {
    if (this.picked?.kind !== 'esp') return;
    const { [name]: _, ...rest } = this.picked.at;
    this.picked = { ...this.picked, at: at === undefined ? rest : { ...rest, [name]: at } };
    this.tell();
  }

  /** Takes the files of a copy as if the person had chosen them. Nothing is written yet. */
  bring(copy: Copy): void {
    if (this.job || copy.id !== this.target?.id) return;
    if (this.target.speaks) this.kind = copy.what === 'files' ? 'python' : 'file';
    this.tab = 'load';
    if (copy.what === 'files') {
      this.brought = { name: copy.board, files: copy.files };
      this.compared = undefined;
    } else this.pick(copy.files);
    if (copy.at !== undefined && this.picked?.kind === 'esp') this.setAt(copy.files[0]!.name, copy.at);
    this.tell();
    // The board is there already: nobody has to ask again what is different on it.
    if (copy.what === 'files' && this.python) void this.connect(copy.files);
  }
  /** Back to the files of the project. */
  dropBrought(own?: readonly EspFile[]): void {
    [this.brought, this.compared] = [undefined, undefined];
    this.tell();
    if (own && this.python) void this.connect(own);
  }

  // ---- The work

  /** Does one piece of work, with a stop button and words for what goes wrong. */
  private async work(doing: Text, task: (signal: AbortSignal, step: Progress) => Promise<void>, endless = false): Promise<boolean> {
    if (this.job) return false;
    const stopper = (this.stopper = new AbortController());
    [this.trouble, this.done, this.question, this.asked] = [undefined, undefined, undefined, 0];
    this.job = { doing, since: performance.now(), ...(endless && { endless }) };
    this.tell();
    try {
      if (this.place) this.settled = true;
      await this.leaving;
      await this.around.free();
      await task(stopper.signal, (step) => {
        const before = this.job!;
        this.job = { ...before, step, since: before.step?.doing === step.doing ? before.since : performance.now() };
        this.soon();
      });
      return true;
    } catch (e) {
      this.trouble = troubleOf(e);
      if (['gone', 'silent', 'asleep'].includes(this.trouble.kind)) await this.drop();
      return false;
    } finally {
      [this.job, this.again, this.running] = [undefined, undefined, false];
      this.tell();
    }
  }

  stop(): void {
    // A program of the person ends with the key that stops programs. Then the line stays in order.
    if (this.running && this.python && !this.asked) {
      this.asked = performance.now();
      void this.python.stop();
      // It did not listen. Whoever presses again wants to get away from it. A double click is one press.
    } else if (!this.running || performance.now() - this.asked > 500 * this.around.pace) this.stopper?.abort();
  }

  private cable = () => {
    if (!this.place) throw new BoardTrouble('silent', LOAD.noPlace);
    return this.place.cable();
  };
  private options = (signal: AbortSignal) => ({ signal, pace: this.around.pace });
  private async rest(ms: number, signal: AbortSignal): Promise<void> {
    await new Promise((go) => setTimeout(go, ms * this.around.pace));
    if (signal.aborted) throw new BoardTrouble('stopped', LOAD.stopped);
  }

  // ---- Boards with MicroPython

  private async session(signal: AbortSignal): Promise<PythonBoard> {
    if (this.python) {
      this.python.line.watch(signal);
      this.python.line.ear = undefined;
    } else {
      const python = await openPython(this.cable(), this.options(signal));
      python.line.left = () => {
        if (this.job) return;
        [this.trouble, this.done] = [new BoardTrouble('gone', LINK.gone), undefined];
        void this.drop().then(() => this.tell());
      };
      this.python = python;
      this.seen = seenPython(python.facts!);
    }
    this.halted = true;
    return this.python;
  }

  /** Lets the terminal talk to the board again. */
  private async friendly(): Promise<void> {
    const { python } = this;
    if (!python) return;
    python.line.watch(undefined);
    python.line.drop();
    this.decoder = new TextDecoder();
    python.line.ear = (bytes) => this.hear(this.decoder.decode(bytes, { stream: true }));
    await python.friendly().catch(() => undefined);
  }

  /** Something with the board that speaks Python. Afterwards it listens to the terminal again. */
  private withPython(doing: Text, task: (python: PythonBoard, step: Progress, signal: AbortSignal) => Promise<void>, endless = false): Promise<boolean> {
    return this.work(
      doing,
      async (signal, step) => {
        const python = await this.session(signal);
        try {
          await task(python, step, signal);
        } catch (e) {
          // After a stop nobody knows what the board is waiting for. It is asked from the beginning.
          if (e instanceof BoardTrouble && e.kind === 'stopped') await this.drop();
          throw e;
        } finally {
          await this.friendly();
        }
      },
      endless,
    );
  }

  private hear(words: string): void {
    let text = this.talk;
    // Boards move the writing mark around with these signs. Here only the going back of one sign matters.
    for (const part of words.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replaceAll('\r', '').split(/(\x08)/)) text = part === '\x08' ? text.slice(0, -1) : text + part;
    this.talk = text.replace(/[\x00-\x07\x0b-\x1f\x7f]/g, '').slice(-KEEP);
    this.soon();
  }
  clearTalk(): void {
    this.talk = '';
    this.tell();
  }

  /** Opens the line, asks who is there, and compares the files of the project with those on the board. */
  connect(files: readonly EspFile[] = []): Promise<boolean> {
    return this.withPython(LOAD.connecting, (python, step) => this.study(python, this.brought?.files ?? files, step));
  }

  private async study(python: PythonBoard, files: readonly EspFile[], step: Progress): Promise<void> {
    this.seen = seenPython(await python.look());
    this.files = await python.list();
    this.compared = files.length ? await compare(python, files, step) : undefined;
    const programs = files.filter((f) => f.name.endsWith('.py')).map((f) => new TextDecoder().decode(f.data));
    // Not every board can tell its modules. Then nothing is said about them.
    const modules = programs.some((p) => importsOf(p).length) ? await python.modules().catch(() => undefined) : undefined;
    this.missing = modules?.size ? missing(programs, modules, [...files, ...this.files].map((f) => f.name)) : [];
  }

  /** Keeps what lies on the board and will be written over. */
  private async keepOld(files: readonly { name: string; data: Uint8Array }[]): Promise<void> {
    if (!this.keep || !files.length || !this.target) return;
    await keepCopy({ board: this.target.name, id: this.target.id, what: 'files', files: files.map(({ name, data }) => ({ name, data })) });
  }

  /** Writes files onto the board. With `main.py` among them the board starts again and runs it. */
  saveFiles(files: readonly EspFile[]): Promise<boolean> {
    return this.withPython(LOAD.saving, async (python, step) => {
      const all = await compare(python, files, step);
      await this.keepOld(all.flatMap(({ name, old }) => (old ? [{ name, data: old }] : [])));
      await save(python, all, step);
      this.files = await python.list();
      this.compared = all.map((f) => ({ ...f, state: 'same', old: undefined }));
      if (files.some((f) => f.name === 'main.py')) {
        await python.start();
        this.halted = false;
        this.done = LOAD.savedRuns;
      } else this.done = LOAD.saved;
    });
  }

  /** Runs the program without storing it. Its other files have to be on the board, so they are written there first. */
  runOnce(files: readonly EspFile[]): Promise<boolean> {
    const main = files.find((f) => f.name === 'main.py');
    if (!main) return Promise.resolve(false);
    return this.withPython(
      LOAD.runs,
      async (python, step) => {
        const others = files.filter((f) => f !== main);
        if (others.length) {
          const all = await compare(python, others, step);
          await this.keepOld(all.flatMap(({ name, old }) => (old ? [{ name, data: old }] : [])));
          await save(python, all, step);
          this.files = await python.list();
        }
        this.tab = 'talk';
        this.running = true;
        this.job = { doing: LOAD.runs, since: performance.now(), endless: true };
        this.talk = '';
        this.tell();
        const { error } = await python.run(new TextDecoder().decode(main.data), (words) => this.hear(words)).catch((e: unknown) => {
          throw e instanceof BoardTrouble && e.kind === 'stopped' ? new BoardTrouble('stopped', LOAD.stillRuns) : e;
        });
        this.running = false;
        if (!error.trim()) this.done = LOAD.ranToEnd;
        else if (/KeyboardInterrupt/.test(error)) this.done = LOAD.stoppedRun;
        else {
          this.hear(`\n${error}`);
          throw new BoardTrouble('program', LOAD.programError, LOAD.programErrorTodo, error.trim().split(/\r?\n/).slice(-3).join('\n'));
        }
      },
      true,
    );
  }

  /** Reads one file of the board. */
  async readFile(name: string): Promise<Uint8Array | undefined> {
    let data: Uint8Array | undefined;
    const ran = this.python && !this.halted;
    const size = this.files?.find((f) => f.name === name)?.size ?? 0;
    await this.withPython(LOAD.reading, async (python, step) => {
      data = await python.read(name, (done) => step({ doing: 'read', done: Math.min(done, size), all: size }));
      if (!ran) return;
      await python.start();
      this.halted = false;
    });
    return data;
  }

  /** Deletes a file. What it held is kept as a copy. */
  removeFile(name: string): Promise<boolean> {
    return this.withPython(LOAD.deleting, async (python) => {
      const folder = this.files?.find((f) => f.name === name)?.folder;
      const gone = (this.files ?? []).filter((f) => !f.folder && (f.name === name || (folder && f.name.startsWith(`${name}/`))));
      const old: EspFile[] = [];
      if (this.keep) for (const f of gone) old.push({ name: f.name, data: await python.read(f.name) });
      await this.keepOld(old);
      await python.remove(name);
      this.seen = seenPython(await python.look());
      this.files = await python.list();
      this.compared = undefined;
    });
  }

  /** Starts the board again with its own program. */
  restart(): Promise<boolean> {
    return this.withPython(LOAD.restarting, async (python) => {
      await python.start();
      this.halted = false;
    });
  }

  /** The stop key, for the program that the board runs by itself. */
  async interrupt(): Promise<void> {
    await this.python?.stop();
  }

  /** What the person typed for the board, or several lines that were copied from somewhere. */
  async type(words: string): Promise<void> {
    const { python } = this;
    const lines = words.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (lines.length > PASTE) {
      this.trouble = new BoardTrouble('room', LOAD.pasteLong, LOAD.pasteLongTodo);
      return this.tell();
    }
    // While a program runs, it gets the lines one after the other, as from every terminal.
    const atOnce = lines.includes('\n') && !this.job && /(^|\n)>>> $/.test(this.talk);
    await (atOnce ? python?.paste(lines) : python?.line.cable.write(bytesOf(`${lines.replaceAll('\n', '\r')}\r`)))?.catch(() => undefined);
  }

  /** How the board would go on with a word. Only while it waits for a line. */
  async complete(words: string): Promise<{ line: string; choices: string[] } | undefined> {
    const { python } = this;
    if (!python || this.job || !/(^|\n)>>> $/.test(this.talk)) return undefined;
    const { ear } = python.line;
    python.line.ear = undefined;
    try {
      return await python.complete(words);
    } catch {
      return undefined;
    } finally {
      python.line.ear = ear;
      python.line.drop();
    }
  }

  /** Closes the line as it is. */
  private async drop(): Promise<void> {
    const { python } = this;
    [this.python, this.halted] = [undefined, false];
    if (python) {
      python.line.left = python.line.ear = undefined;
      await python.line.close();
    }
  }

  /** Starts what we stopped, and closes the line. */
  private letGo(): Promise<void> {
    const { python, halted } = this;
    [this.python, this.halted] = [undefined, false];
    if (!python) return this.leaving;
    python.line.watch(undefined);
    python.line.left = python.line.ear = undefined;
    return (this.leaving = (halted ? python.start().catch(() => undefined) : Promise.resolve()).then(() => python.line.close()));
  }

  /** The window is closed. The board goes on with its own program. When the window opens again, the program of the project can be another one. */
  async hide(): Promise<void> {
    this.open = false;
    this.tell();
    this.stop();
    for (const until = performance.now() + 2000 * this.around.pace; this.job; await new Promise((go) => setTimeout(go, 20))) if (performance.now() > until) this.stopper?.abort();
    await this.letGo();
    this.talk = '';
    this.forget();
    this.tell();
  }

  // ---- What is on the board

  look(files: readonly EspFile[] = []): Promise<boolean> {
    const { way, target } = this;
    if (!target) return Promise.resolve(false);
    if (this.kind === 'python') return this.connect(files);
    return this.work(LOAD.looking, async (signal, step) => {
      // Python may still hold the port.
      await this.letGo();
      const drive = way.kind === 'drive' ? await this.boardDrive() : undefined;
      if (drive) {
        this.seen = seenDrive(drive);
        return;
      }
      if (!this.place) throw new BoardTrouble('silent', way.kind === 'drive' ? LOAD.noDrive : LOAD.noPlace, way.kind === 'drive' ? LOAD.noDriveTodo(way.takes === '.uf2') : undefined);
      const options = this.options(signal);
      let seen: Seen = { rows: [], words: [] };
      if (way.kind === 'avr') {
        // A Leonardo leaves the computer when its loader begins, so its program is heard first.
        const heard = await listenTo(this.place, options, step);
        const place = way.board.way === 'avr109' ? await this.touched(signal) : this.place;
        const found = await lookAvr(place, way.board, options, step);
        seen = { ...found, rows: [...found.rows, ...heard.rows], words: [...new Set([...heard.words, ...found.words])] };
      } else if (way.kind === 'esp') {
        const found = await lookEsp(this.place, espPort(this.place.usb), options);
        const heard = await listenTo(this.place, options, step).catch(() => seen);
        seen = { ...found, rows: [...found.rows, ...heard.rows], words: heard.words };
      } else {
        seen = await listenTo(this.place, options, step);
        if (!seen.rows.length && !seen.words.length) throw new BoardTrouble('asleep', LOAD.saysNothing, LOAD.saysNothingTodo);
      }
      this.seen = seen;
      if (seen.chip && way.kind === 'esp' && seen.chip !== way.chip) this.trouble = wrongBoard(seen.chip, target.name);
    });
  }

  private async keepHex(target: Target, image: Uint8Array): Promise<void> {
    await keepCopy({ board: target.name, id: target.id, what: 'hex', size: image.length, files: [{ name: 'program.hex', data: bytesOf(writeHex([{ at: 0, data: image }])) }] });
  }
  /** Keeps the program that was just read, without writing anything. */
  async keepSeen(): Promise<void> {
    if (this.target && this.seen?.image?.length) await this.keepHex(this.target, this.seen.image);
  }

  /** The drive of the chosen board, when it shows one. */
  private async boardDrive(): Promise<Drive | undefined> {
    const { way } = this;
    if (way.kind !== 'drive') return undefined;
    const all = (await this.drives()).filter((d) => readDrive(d.info)?.takes === way.takes);
    return all.find((d) => d.path === this.drive) ?? all[0];
  }

  // ---- Programs that were built somewhere else

  /** Tells a board to become its own loader, and finds it again. */
  private async touched(signal: AbortSignal): Promise<Place> {
    const before = this.place!;
    const old = await this.ports();
    this.job = { ...this.job!, doing: LOAD.waking };
    this.soon();
    await touch(before.cable(), this.options(signal));
    if (!this.lists) return this.chosenAgain(signal);
    const until = performance.now() + RETURN * this.around.pace;
    let left = false;
    while (performance.now() < until) {
      await this.rest(200, signal);
      const now = await this.ports();
      left ||= !now.some((p) => p.key === before.key);
      const fresh = now.filter((p) => !old.some((o) => o.key === p.key));
      const back = fresh.find((p) => p.usb && LOADER_PIDS.includes(p.usb.pid)) ?? fresh[0] ?? (left ? now.find((p) => p.key === before.key) : undefined);
      if (back) {
        // The system needs a moment until it lets somebody open it.
        await this.rest(300, signal);
        return back;
      }
    }
    throw new BoardTrouble('asleep', LOAD.noLoader, LOAD.noLoaderTodo);
  }

  /** In a browser only the person can find a board that came back as another one. */
  private chosenAgain(signal: AbortSignal): Promise<Place> {
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new BoardTrouble('asleep', LOAD.noLoader, LOAD.noLoaderTodo)), 9000 * this.around.pace);
      signal.addEventListener('abort', () => (clearTimeout(timer), fail(new BoardTrouble('stopped', LOAD.stopped))));
      this.again = (place) => {
        clearTimeout(timer);
        this.again = undefined;
        done(place);
      };
      this.tell();
    });
  }

  /** Writes the chosen file. `sure`: the person has read the question before. */
  write(sure = false): Promise<boolean> {
    const { picked, target, way } = this;
    if (!picked || !target) return Promise.resolve(false);
    return this.work(LOAD.writing, async (signal, step) => {
      await this.letGo();
      if (picked.kind === 'avr' && way.kind === 'avr') await this.writeAvr(picked.image, way.board, target, signal, step);
      else if (picked.kind === 'esp' && way.kind === 'esp') await this.writeEsp(picked, way.chip, target, sure, signal, step);
      else if (way.kind === 'drive' && (picked.kind === 'uf2' || picked.kind === 'microbit')) await this.copyToDrive(picked, signal);
      if (!this.question) this.seen = undefined;
    });
  }

  private async writeAvr(image: Uint8Array, board: AvrBoard, target: Target, signal: AbortSignal, step: Progress): Promise<void> {
    const place = board.way === 'avr109' ? await this.touched(signal) : this.place;
    if (!place) throw new BoardTrouble('silent', LOAD.noPlace);
    const open = await openAvr(place.cable(), board, this.options(signal));
    try {
      if (this.keep) {
        // Read again, although it was looked at before: the Arduino IDE may have written another program since then.
        const old = await readAvr(open, { progress: step });
        if (old.length) await this.keepHex(target, old);
      }
      await writeAvr(open, image, { progress: step });
    } finally {
      await leaveAvr(open);
    }
    this.done = LOAD.wroteChecked;
  }

  private async writeEsp(picked: Extract<Picked, { kind: 'esp' }>, chip: string, target: Target, sure: boolean, signal: AbortSignal, step: Progress): Promise<void> {
    const port = espPort(this.place?.usb);
    const esp = await openEsp(this.cable(), { ...this.options(signal), port });
    try {
      const { facts } = esp;
      if (facts.chip.name !== chip) throw wrongBoard(facts.chip.name, target.name);
      const plan = await placed(esp, planEsp(picked.files, facts.chip, { flash: facts.flash, at: picked.at }));
      const more = remarks(plan, facts.flash, facts.chip);
      if (more.length && !sure) {
        this.question = { words: more, go: () => void this.write(true) };
        return;
      }
      await hurryEsp(esp, port);
      const old = facts.chip.name === 'ESP8266' || !this.keep ? undefined : span(plan);
      if (old) {
        const data = await readEsp(esp, old.at, Math.min(old.size, (facts.flash ?? Infinity) - old.at), step);
        // Empty flash is not worth a copy.
        if (data.some((b) => b !== 0xff)) await keepCopy({ board: target.name, id: target.id, what: 'bin', at: old.at, files: [{ name: nameOfCopy(old.at), data }] });
      }
      const { checked } = await writeEsp(esp, plan, step);
      this.done = checked ? LOAD.wroteChecked : LOAD.wroteUnchecked;
    } finally {
      await closeEsp(esp, port);
    }
  }

  private async copyToDrive(picked: Extract<Picked, { kind: 'uf2' | 'microbit' }>, signal: AbortSignal): Promise<void> {
    const { copy } = this.around;
    const { way } = this;
    if (!copy || way.kind !== 'drive') throw new BoardTrouble('unable', LOAD.copyYourself);
    let drive = await this.boardDrive();
    if (!drive && way.touch && this.place) {
      this.job = { ...this.job!, doing: LOAD.waking };
      this.soon();
      await touch(this.place.cable(), this.options(signal)).catch((e: unknown) => {
        if (signal.aborted) throw e;
      });
      for (const until = performance.now() + RETURN * this.around.pace; !drive && performance.now() < until; ) {
        await this.rest(300, signal);
        drive = await this.boardDrive();
      }
    }
    if (!drive) throw new BoardTrouble('silent', LOAD.noDrive, LOAD.noDriveTodo(way.takes === '.uf2'));
    const facts = readDrive(drive.info)!;
    // The drive knows its chip better than the board on the desk does.
    if (picked.kind === 'uf2') checkUf2(picked.data, facts.chip);
    else {
      checkMicrobit(new TextDecoder().decode(picked.data));
      const version = facts.chip === 'nRF51822' ? 'V1' : 'V2';
      if (picked.versions.length && !picked.versions.includes(version)) throw new BoardTrouble('chip', fill(LOAD.otherMicrobit, picked.versions.join(', '), version), LOAD.otherMicrobitTodo);
    }
    if (signal.aborted) throw new BoardTrouble('stopped', LOAD.stopped);
    this.job = { ...this.job!, doing: LOAD.copying, endless: true };
    this.soon();
    const { path } = drive;
    const whole = await copy(path, picked.data).catch((e: unknown) => {
      throw e === 'gone' ? new BoardTrouble('gone', LOAD.driveGone, LOAD.noDriveTodo(way.takes === '.uf2')) : new BoardTrouble('refused', LOAD.driveRefused, LOAD.driveRefusedTodo);
    });
    // A board that has the whole program takes its drive away and starts.
    let there: Drive | undefined = drive;
    for (const until = performance.now() + RETURN * this.around.pace; there && performance.now() < until; ) {
      await this.rest(300, signal);
      there = (await this.drives()).find((d) => d.path === path);
      if (there?.fail) throw new BoardTrouble('refused', LOAD.driveRefused, LOAD.driveRefusedTodo, there.fail.replace(/[^\x20-\x7e\n]+/g, ' ').trim().slice(0, 300));
      // The drive of a micro:bit comes back by itself.
      if (there && picked.kind === 'microbit' && whole) break;
    }
    if (there && picked.kind === 'uf2') throw new BoardTrouble('refused', LOAD.driveStays, LOAD.driveRefusedTodo);
    this.done = whole ? LOAD.copied : LOAD.copiedMaybe;
  }
}

/** The one window of this page. */
export const loading = new Loading(here());

/** The board of the catalogue that a port names without doubt. */
export const namedBy = (usb: Usb | undefined): string | undefined => usb && saidBy(usb).board;
