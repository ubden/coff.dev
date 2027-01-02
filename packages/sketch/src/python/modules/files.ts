import { Disk } from '../disk.ts';
import { BUILTINS, Bytes, hinted, Instance, Iter, DONE, OS_ERROR, raise, STR, TYPE_ERROR, VALUE_ERROR, type Class, type Value } from '../value.ts';
import { data, decode, func, int, kind, register, room, text } from '../native.ts';
import type { Runner } from '../runner.ts';
import { ERRNO } from '../show.ts';

/** `open`, `io.StringIO` and `io.BytesIO`: things that are read and written like a file. */

const error = (name: string): never => raise(OS_ERROR, ERRNO[name]);

/** Bytes in memory with a place where reading and writing goes on. */
export class Stream extends Instance {
  bytes: Bytes;
  at = 0;
  readonly texts: boolean;
  open = true;
  constructor(cls: Class, bytes: Uint8Array, texts: boolean) {
    super(cls);
    this.bytes = new Bytes(bytes, false);
    this.texts = texts;
  }
  give(bytes: Uint8Array): Value {
    return this.texts ? decode(bytes) : new Bytes(bytes);
  }
  look(): void {
    if (!this.open) raise(VALUE_ERROR, 'I/O operation on closed file');
  }
  /** Some bytes from the current place. A text counts letters, not bytes. */
  read(count: number): Uint8Array {
    this.look();
    const all = this.bytes.data;
    let end = count < 0 ? all.length : Math.min(all.length, this.at + count);
    if (this.texts && count >= 0) {
      end = this.at;
      for (let n = 0; n < count && end < all.length; n++) do end++; while (end < all.length && (all[end]! & 0xc0) === 0x80);
    }
    const part = all.slice(this.at, end);
    this.at = Math.max(this.at, end);
    return part;
  }
  line(): Uint8Array {
    this.look();
    const all = this.bytes.data;
    const i = all.indexOf(10, this.at);
    const part = all.slice(this.at, i < 0 ? all.length : i + 1);
    this.at += part.length;
    return part;
  }
  write(more: Uint8Array): void {
    this.look();
    const end = this.at + more.length;
    if (end > this.bytes.data.length) this.bytes.add(new Uint8Array(end - this.bytes.data.length));
    this.bytes.data.set(more, this.at);
    this.at = end;
  }
  /** Everything that was written is kept for good. */
  flush(_m: Runner): void {}
  close(m: Runner): void {
    if (this.open) this.flush(m);
    this.open = false;
  }
}

class File extends Stream {
  readonly path: string;
  readonly mode: string;
  private changed = false;
  constructor(cls: Class, path: string, mode: string, bytes: Uint8Array) {
    super(cls, bytes, !mode.includes('b'));
    this.path = path;
    this.mode = mode;
    if (mode.startsWith('a')) this.at = bytes.length;
    this.changed = mode.startsWith('w');
  }
  protected refuse(): void {
    error('EPERM');
  }
  override write(more: Uint8Array): void {
    this.look();
    // It was opened for reading only.
    if (this.mode.startsWith('r') && !this.mode.includes('+')) this.refuse();
    if (this.mode.startsWith('a')) this.at = this.bytes.data.length;
    super.write(more);
    this.changed = true;
  }
  override read(count: number): Uint8Array {
    if (!this.mode.startsWith('r') && !this.mode.includes('+')) this.refuse();
    return super.read(count);
  }
  override flush(m: Runner): void {
    if (!this.changed) return;
    this.changed = false;
    // Clearing a block of the flash and writing it again takes about 50 milliseconds. A card needs the time on its wires.
    const card = m.disk.mounted(this.path);
    m.sleep(card ? 5000 + ((Math.ceil(this.bytes.data.length / 512) + 4) * 516 * 8e6) / card.hertz : 50_000);
    if (!m.disk.write(this.path, this.bytes.data.slice(), m.clock + m.time / 1e6)) error('ENOSPC');
  }
}

class Lines extends Iter {
  private readonly from: Stream;
  constructor(from: Stream) {
    super();
    this.from = from;
  }
  next(m: Runner): Value {
    m.took(30);
    const line = this.from.line();
    return line.length ? this.from.give(line) : DONE;
  }
}

/** What all of them can do. Used for the serial line as well. */
export const STREAM = {
  'read(size=-1, /)': (m: Runner, self: Stream, n: Value) => {
    const part = self.read(n === null ? -1 : int(n));
    m.took(30 + part.length * 0.5);
    m.take(part.length);
    return self.give(part);
  },
  'readline(size=-1, /)': (m: Runner, self: Stream) => {
    const part = self.line();
    m.took(30 + part.length);
    return self.give(part);
  },
  'readlines()': (_: Runner, self: Stream) => {
    const out: Value[] = [];
    for (let line = self.line(); line.length; line = self.line()) out.push(self.give(line));
    return out;
  },
  'readinto(buf, size=-1, /)': (_: Runner, self: Stream, buf: Value) => {
    const into = room(buf);
    const all = self.bytes.data.subarray(self.at, self.at + into.length);
    into.set(all);
    self.at += all.length;
    return all.length;
  },
  'write(data, /)': (m: Runner, self: Stream, v: Value) => {
    if (self.texts && typeof v !== 'string') raise(TYPE_ERROR, 'object with buffer protocol required');
    const more = data(v);
    m.took(30 + more.length * 0.5);
    self.write(more);
    return self.texts ? Array.from(v as string).length : more.length;
  },
  'seek(offset, whence=0, /)': (_: Runner, self: Stream, n: Value, from: Value) => {
    self.look();
    self.at = Math.max(0, int(n) + (from === 1 ? self.at : from === 2 ? self.bytes.data.length : 0));
    return self.at;
  },
  'tell()': (_: Runner, self: Stream) => self.at,
  'flush()': (m: Runner, self: Stream) => self.flush(m),
  'close()': (m: Runner, self: Stream) => self.close(m),
  '__enter__()': (_: Runner, self: Stream) => self,
  '__exit__(*args)': (m: Runner, self: Stream) => self.close(m),
  '__iter__()': (_: Runner, self: Stream) => new Lines(self),
};

export const TEXT_FILE = kind('TextIOWrapper', undefined, STREAM);
export const BYTE_FILE = kind('FileIO', undefined, STREAM);

/** The micro:bit has a list of files without folders, and its files can do less. */
const { 'read(size=-1, /)': read, 'readline(size=-1, /)': readline, 'readinto(buf, size=-1, /)': readinto, 'write(data, /)': write, 'close()': close, '__enter__()': enter, '__exit__(*args)': leave, '__iter__()': lines } = STREAM;
const FEW = {
  'read(size=-1, /)': read, 'readline(size=-1, /)': readline, 'readinto(buf, size=-1, /)': readinto, 'write(data, /)': write, 'close()': close, '__enter__()': enter, '__exit__(*args)': leave, '__iter__()': lines,
  'name()': (_: Runner, self: File) => self.path,
  'writable()': (_: Runner, self: File) => !self.mode.startsWith('r'),
};
export const FEW_TEXTS = kind('TextIO', undefined, FEW);
const FEW_BYTES = kind('FileIO', undefined, FEW);
class FlatFile extends File {
  protected override refuse(): void {
    hinted(OS_ERROR, 'Dosya "r" ile açılınca yalnız okunur, "w" ile açılınca yalnız yazılır.', 'A file that was opened with "r" can only be read, and one opened with "w" can only be written.', ERRNO['EBADF']);
  }
}
function flat(m: Runner, name: string, how: string): Value {
  if (!/^[rwtb]*$/.test(how)) hinted(VALUE_ERROR, `micro:bit dosyaları yalnız "r" (okumak) ve "w" (baştan yazmak) ile açılır. Sona eklemek için önce dosyayı oku, sonra eskisiyle yenisini birlikte yaz.`, `Files on a micro:bit open only with "r" (to read) and "w" (to write anew). To add something at the end, read the file first and then write the old and the new text together.`, 'illegal mode');
  const [path, writes] = [Disk.path(name), how.includes('w')];
  const there = writes ? new Uint8Array() : m.disk.read(path);
  if (!there) return hinted(OS_ERROR, `"${name}" adında bir dosya yok. Önce "w" ile açıp yazmak gerekir ya da ad yanlış yazılmış olabilir.`, `There is no file called "${name}". It has to be written with "w" first, or its name may be misspelled.`, ERRNO['ENOENT']);
  m.took(1500);
  return new FlatFile(how.includes('b') ? FEW_BYTES : FEW_TEXTS, path, (writes ? 'w' : 'r') + (how.includes('b') ? 'b' : ''), there.slice());
}

const open = (m: Runner, name: Value, mode: Value): Value => {
  if (m.world.chip.family === 'microbit') return flat(m, text(name), text(mode));
  const path = Disk.path(text(name), m.keep('folder', () => ({ path: '' })).path);
  const how = text(mode);
  if (!/^(?=[^rwa]*[rwa][^rwa]*$)[rwabt+]+$/.test(how)) raise(VALUE_ERROR, 'invalid mode');
  m.took(1500);
  if (m.disk.isFolder(path)) error('EISDIR');
  const folder = path.split('/').slice(0, -1).join('/');
  const there = m.disk.read(path);
  const card = m.disk.mounted(path);
  if (card && there) m.sleep((Math.ceil(there.length / 512) * 516 * 8e6) / card.hertz);
  if (!there && (how.includes('r') || !m.disk.isFolder(folder))) {
    hinted(OS_ERROR, `"${text(name)}" adında bir dosya yok. Önce "w" ile açıp yazmak gerekir ya da ad yanlış yazılmış olabilir.`, `There is no file called "${text(name)}". It has to be written with "w" first, or its name may be misspelled.`, ERRNO['ENOENT']);
  }
  const file = new File(how.includes('b') ? BYTE_FILE : TEXT_FILE, path, how.replace(/[bt]/g, '').replace(/^\+(.)/, '$1+') + (how.includes('b') ? 'b' : ''), how.includes('w') || !there ? new Uint8Array() : there.slice());
  // Opening a file for writing makes it at once, even when nothing is written.
  if (how.includes('w') || !there) m.disk.write(path, new Uint8Array(), m.clock + m.time / 1e6);
  return file;
};
BUILTINS.set('open', func("open(name, mode='r', /, **options)", open));

const memory = (name: string, texts: boolean) =>
  kind(
    `${name}(initial=None, /)`,
    (m: Runner, cls: Class, first: Value) => {
      if (first !== null && texts !== (typeof first === 'string')) raise(TYPE_ERROR, 'object with buffer protocol required');
      const bytes = first === null || typeof first === 'number' ? new Uint8Array() : data(first).slice();
      m.take(bytes.length + 32);
      return new Stream(cls, bytes, texts);
    },
    { ...STREAM, 'getvalue()': (_: Runner, self: Stream) => self.give(self.bytes.data.slice()) },
  );

register('io uio', { StringIO: memory('StringIO', true), BytesIO: memory('BytesIO', false), open: BUILTINS.get('open'), str: STR });
