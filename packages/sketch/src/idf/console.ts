import { format, takes, toConsole } from '../core.ts';
import { behind, scanned } from '../core-c.ts';
import { crew } from '../tasks.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import { openOf } from './descriptors.ts';
import { refusing, whyNow, whyWords, type Why } from './errno.ts';
import { fileOf, FLAGS, look, openFile, rename, rmdir, unlink, type FileHandle } from './files.ts';

/**
 * stdio.h: what C writes to the computer and reads from it, and files. A FILE is a struct with a number in it:
 * 0 to 2 are the computer, the others are files that are open. A closed one has the number -1.
 */

const EOF = -1;
const [NONE, IN, OUT, ERR] = [-1, 0, 1, 2];

/** What a FILE knows besides its number: bytes that were put back, and how its last reading or writing went. */
interface Stream {
  back: number[];
  ended: boolean;
  failed: boolean;
}
const streams = new WeakMap<object, Stream>();
const fieldsOf = (f: unknown): number[] | undefined => (f instanceof Ref ? (f.at[f.i] as number[] | undefined) : undefined);
const numberOf = (f: unknown): number => fieldsOf(f)?.[0] ?? NONE;
function streamOf(f: unknown): Stream {
  const fields = fieldsOf(f) ?? [];
  let s = streams.get(fields);
  if (!s) streams.set(fields, (s = { back: [], ended: false, failed: false }));
  return s;
}

/** The file behind a FILE. Undefined with a word of why: nobody opened it, or it is closed. */
function file(m: Machine, f: unknown): FileHandle | undefined {
  const it = fileOf(m, numberOf(f));
  if (it) return it;
  const fields = fieldsOf(f);
  if (!fields) m.stop('Program açılmamış bir dosyayı kullanıyor: fopen NULL verdi. Gerçek kart burada durur ve yeniden başlar. fopen satırından sonra if (f == NULL) ile bak.', 'The program uses a file that did not open: fopen gave NULL. A real board stops here and starts again. Check if (f == NULL) after fopen.');
  else m.world.note('file closed', 'Program fclose ile kapattığı bir dosyayı kullanıyor. Önce fopen ile yeniden aç.', 'The program uses a file that it has closed with fclose. Open it again with fopen first.');
  refusing(m)('EBADF');
  return undefined;
}
function fail(m: Machine, f: unknown, why: Why): void {
  refusing(m)(why);
  streamOf(f).failed = true;
  const it = fileOf(m, numberOf(f));
  if (why !== 'EBADF' || !it) return;
  const path = `${it.mount.base}${it.path}`;
  if (it.reads) m.world.note(`write ${path}`, `${path} yalnız okumak için açıldı, bu yüzden yazılmıyor. fopen içinde "w", "a" ya da "r+" yaz.`, `${path} was opened only for reading, so nothing is written. Use "w", "a" or "r+" in fopen.`);
  else m.world.note(`read ${path}`, `${path} yalnız yazmak için açıldı, bu yüzden okunmuyor. fopen içinde "r" yaz.`, `${path} was opened only for writing, so nothing can be read. Use "r" in fopen.`);
}

/** Programs whose stdin goes over the driver of the serial line (uart_vfs_dev_use_driver). They wait for what is typed. */
const driven = new WeakSet<Machine>();
export const useDriver = (m: Machine, on: boolean): void => void (on ? driven.add(m) : driven.delete(m));
/** Runs `work` as soon as enough was typed: so many bytes, or a whole line of them. */
function patient<T>(m: Machine, f: unknown, most: number, line: boolean, work: () => T): T | undefined {
  const box = m.world.inbox;
  const ready = (): boolean => box.length >= most || (line && (box.includes(10) || box.includes(13)));
  if (numberOf(f) !== IN || !driven.has(m) || most <= 0 || ready()) return work();
  crew(m);
  m.wait = { until: Infinity, each: 1000, test: () => (ready() ? work() : undefined) };
  return undefined;
}
const KEYS = new Ref([[IN]], 0);

/** Bytes that came from the computer. Nobody waits for them: without one there is EOF. */
const typed = (m: Machine): number => {
  takes(m, 2, 1);
  const key = m.world.inbox.shift();
  // The console takes the key Enter of a terminal (13) for the end of a line.
  const c = key === 13 ? 10 : key;
  if (c === undefined) m.world.note('getchar', 'getchar() burada beklemez: bilgisayardan harf gelmediyse hemen -1 (EOF) verir. Döngüde vTaskDelay ile biraz bekleyip yeniden bak.', 'getchar() does not wait here: when no letter has come from the computer it gives -1 (EOF) at once. Look again in a loop, with a vTaskDelay in it.');
  return c ?? EOF;
};

/** The next bytes of a FILE, at most so many, and not past `upTo`. */
function read(m: Machine, f: unknown, most: number, upTo?: number): number[] {
  const n = numberOf(f);
  const out: number[] = [];
  if (n >= IN && n <= ERR) {
    while (out.length < most && (upTo === undefined || out.at(-1) !== upTo)) {
      const c = typed(m);
      if (c < 0) break;
      out.push(c);
    }
    return out;
  }
  const it = file(m, f);
  if (!it) return [];
  const s = streamOf(f);
  while (s.back.length && out.length < most && (upTo === undefined || out.at(-1) !== upTo)) out.push(s.back.pop()!);
  if (out.length >= most || (upTo !== undefined && out.at(-1) === upTo)) return out;
  const bytes = it.bytes(m, most - out.length, upTo);
  if (typeof bytes === 'string') return fail(m, f, bytes), out;
  for (const b of bytes) out.push(b);
  if (out.length < most && (upTo === undefined || out.at(-1) !== upTo)) s.ended = true;
  return out;
}
/** Gives how many bytes were written. */
function write(m: Machine, f: unknown, bytes: ArrayLike<number>): number {
  const it = file(m, f);
  if (!it) return 0;
  streamOf(f).back = [];
  const count = it.add(m, bytes);
  if (typeof count === 'string') return fail(m, f, count), 0;
  if (count < bytes.length) fail(m, f, 'ENOSPC');
  return count;
}
/** The same for a text, which may go to the computer. Gives EOF when something did not fit. */
function say(m: Machine, f: unknown, text: string): number {
  const n = numberOf(f);
  if (n === OUT || n === ERR) return toConsole(m, text);
  if (n === IN) return EOF;
  return write(m, f, Array.from(text, (c) => c.charCodeAt(0) & 255)) < text.length ? EOF : text.length;
}

const WAYS: Record<string, number> = { r: FLAGS.O_RDONLY, 'r+': FLAGS.O_RDWR, w: FLAGS.O_WRONLY | FLAGS.O_CREAT | FLAGS.O_TRUNC, 'w+': FLAGS.O_RDWR | FLAGS.O_CREAT | FLAGS.O_TRUNC, a: FLAGS.O_WRONLY | FLAGS.O_CREAT | FLAGS.O_APPEND, 'a+': FLAGS.O_RDWR | FLAGS.O_CREAT | FLAGS.O_APPEND };
const fopen = (m: Machine, path: string, mode: string): unknown => {
  const way = WAYS[mode.replace(/[bt]/, '')];
  if (way === undefined) {
    m.world.note(`mode ${mode}`, `Dosya "${mode}" ile açılamaz. "r" okur, "w" boş dosyaya yazar, "a" sonuna ekler, "r+" ikisini yapar.`, `A file cannot be opened with "${mode}". "r" reads, "w" writes an empty file, "a" adds to the end, "r+" does both.`);
    return refusing(m)('EINVAL'), 0;
  }
  const n = openFile(m, path, way);
  return n < 0 ? 0 : new Ref([[n]], 0);
};
function fclose(m: Machine, f: unknown): number {
  if (numberOf(f) >= IN && numberOf(f) <= ERR) return 0;
  const it = file(m, f);
  if (!it) return EOF;
  openOf(m).delete(numberOf(f));
  fieldsOf(f)![0] = NONE;
  return it.close(m) < 0 ? EOF : 0;
}
const seek = (m: Machine, f: unknown, offset: number, from: number): number => {
  const it = file(m, f);
  if (!it) return -1;
  const s = streamOf(f);
  // What was put back counts as not read.
  if (from === 1) offset -= s.back.length;
  s.back = [];
  s.ended = false;
  return it.seek(m, offset, from) < 0 ? -1 : 0;
};
const tell = (m: Machine, f: unknown): number => {
  const it = file(m, f);
  return it ? it.at - streamOf(f).back.length : -1;
};
const getc = (m: Machine, f: unknown): number | undefined => patient(m, f, 1, false, () => read(m, f, 1)[0] ?? EOF);
const putc = (m: Machine, c: number, f: unknown): number => (say(m, f, String.fromCharCode(c & 255)) < 0 ? EOF : c & 255);

const scan = (m: Machine, f: unknown, pattern: string, ...places: unknown[]): number | undefined =>
  patient(m, f, 1024, true, () => {
    // As much as a line of numbers or words needs. What the pattern did not take is there again for the next one.
    const from = numberOf(f) > ERR ? tell(m, f) : 0;
    const bytes = read(m, f, 1024);
    const ended = bytes.length < 1024;
    const { found, taken } = scanned(m, String.fromCharCode(...bytes), pattern, places);
    if (numberOf(f) > ERR) seek(m, f, from + taken, 0);
    else m.world.inbox.unshift(...bytes.slice(taken));
    if (ended && taken >= bytes.length) streamOf(f).ended = true;
    return found;
  });

export const CONSOLE: Functions = {
  'int puts(text line)': (m: Machine, line: string) => toConsole(m, `${line}\n`),
  'int putchar(int c)': (m: Machine, c: number) => (toConsole(m, String.fromCharCode(c & 255)), c & 255),
  'int getchar()': (m: Machine) => patient(m, KEYS, 1, false, () => typed(m)),
  // The text gets a place of its own, which the program gives back with free().
  'int asprintf(char** to, text pattern, ...)': (m: Machine, to: Ref, pattern: string, ...values: unknown[]) => {
    const text = format(m, pattern, values);
    to.at[to.i] = new Ref([...Array.from(text, (c) => c.charCodeAt(0)), 0], 0);
    return text.length;
  },
  'int vasprintf(char** to, text pattern, void* list)': (m: Machine, to: Ref, pattern: string, list: unknown) => {
    const text = format(m, pattern, behind(m, list));
    to.at[to.i] = new Ref([...Array.from(text, (c) => c.charCodeAt(0)), 0], 0);
    return text.length;
  },
  'int vfprintf(FILE* stream, text pattern, void* list)': (m: Machine, f: unknown, pattern: string, list: unknown) => say(m, f, format(m, pattern, behind(m, list))),
  'int fputc(int c, FILE* stream)': putc,
  'int putc(int c, FILE* stream)': putc,
  'int fputs(text line, FILE* stream)': (m: Machine, line: string, f: unknown) => say(m, f, line),
  'int fprintf(FILE* stream, text pattern, ...)': (m: Machine, f: unknown, pattern: string, ...values: unknown[]) => say(m, f, format(m, pattern, values)),
  'int fgetc(FILE* stream)': getc,
  'int getc(FILE* stream)': getc,
  'int ungetc(int c, FILE* stream)': (_m: Machine, c: number, f: unknown) => {
    if (c < 0) return EOF;
    const s = streamOf(f);
    s.back.push(c & 255);
    s.ended = false;
    return c & 255;
  },
  'char* fgets(char* to, int room, FILE* stream)': (m: Machine, to: Ref, room: number, f: unknown) => patient(m, f, room - 1, true, () => {
    const bytes = read(m, f, Math.max(0, room - 1), 10);
    if (!bytes.length) return 0;
    if (to.i + bytes.length >= to.at.length) m.stop(`fgets ${room} harflik yer bekliyor, ama dizide ${to.at.length - to.i} yer var. sizeof(dizi) yaz.`, `fgets expects room for ${room} letters, but the array has ${to.at.length - to.i}. Write sizeof(array).`);
    [...bytes, 0].forEach((c, i) => (to.at[to.i + i] = c));
    return to;
  }),
  'size_t fread(any to, size_t size, size_t count, FILE* stream)': (m: Machine, to: Ref, t: Type, size: number, count: number, f: unknown) => patient(m, f, size * count, false, () => {
    const bytes = read(m, f, size * count);
    bytesInto(m, to, t, bytes);
    return size ? Math.floor(bytes.length / size) : 0;
  }),
  'size_t fwrite(any from, size_t size, size_t count, FILE* stream)': (m: Machine, from: unknown, t: Type, size: number, count: number, f: unknown) => {
    const bytes = bytesOf(m, from, t, size * count);
    const n = numberOf(f);
    if (n === OUT || n === ERR) return toConsole(m, String.fromCharCode(...bytes)), count;
    return size ? Math.floor(write(m, f, bytes) / size) : 0;
  },
  'int fscanf(FILE* stream, text pattern, ...)': scan,
  'int scanf(text pattern, ...)': (m: Machine, pattern: string, ...places: unknown[]) => scan(m, KEYS, pattern, ...places),
  'FILE* fopen(text path, text mode)': fopen,
  'int fclose(FILE* stream)': fclose,
  'int fseek(FILE* stream, long offset, int from)': seek,
  'int fseeko(FILE* stream, long offset, int from)': seek,
  'long ftell(FILE* stream)': tell,
  'long ftello(FILE* stream)': tell,
  'void rewind(FILE* stream)': (m: Machine, f: unknown) => {
    seek(m, f, 0, 0);
    streamOf(f).failed = false;
  },
  'int feof(FILE* stream)': (_m: Machine, f: unknown) => Number(streamOf(f).ended),
  'int ferror(FILE* stream)': (_m: Machine, f: unknown) => Number(streamOf(f).failed),
  'void clearerr(FILE* stream)': (_m: Machine, f: unknown) => void Object.assign(streamOf(f), { ended: false, failed: false }),
  // The buffer goes to the file, but the list of files does not know it before fsync() or fclose().
  'int fflush(FILE* stream)': () => 0,
  'int fileno(FILE* stream)': (_m: Machine, f: unknown) => numberOf(f),
  'FILE* fdopen(int which, text mode)': (m: Machine, n: number) => (n <= ERR || fileOf(m, n) ? new Ref([[n]], 0) : (refusing(m)('EBADF'), 0)),
  'int setvbuf(FILE* stream, any place, int way, size_t size)': () => 0,
  'void setbuf(FILE* stream, any place)': () => 0,
  'int remove(text path)': (m: Machine, path: string) => {
    const found = look(m, path);
    return typeof found !== 'string' && found.entry.inside ? rmdir(m, path) : unlink(m, path);
  },
  'int rename(text from, text to)': rename,
  'void perror(text before)': (m: Machine, before: string) => void toConsole(m, `${before ? `${before}: ` : ''}${whyWords(whyNow(m))}\n`),
};

/** What stdio.h brings to every program for an ESP32. */
export const STDIO: Pick<Required<Library>, 'code' | 'constants' | 'objects'> = {
  code: 'struct FILE { int n; }; typedef FILE *__file_t;',
  constants: { EOF, _IONBF: 2, _IOLBF: 1, _IOFBF: 0, SEEK_SET: 0, SEEK_CUR: 1, SEEK_END: 2 },
  objects: Object.fromEntries(['stdin', 'stdout', 'stderr'].map((name, n) => [name, ['__file_t', () => new Ref([[n]], 0)]])),
};
