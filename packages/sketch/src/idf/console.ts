import { format, takes, toConsole } from '../core.ts';
import type { Functions } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';

/** What C writes to the computer and reads from it. ESP-IDF calls the streams by these numbers here. */
export const STREAMS = { stdin: 0, stdout: 1, stderr: 2, EOF: -1, _IONBF: 2, _IOLBF: 1, _IOFBF: 0 };

/** One byte that came from the computer. Nobody waits for it: without one there is EOF. */
const read = (m: Machine): number => {
  takes(m, 2, 1);
  const c = m.world.inbox.shift();
  if (c === undefined) m.world.note('getchar', 'getchar() burada beklemez: bilgisayardan harf gelmediyse hemen -1 (EOF) verir. Döngüde vTaskDelay ile biraz bekleyip yeniden bak.', 'getchar() does not wait here: when no letter has come from the computer it gives -1 (EOF) at once. Look again in a loop, with a vTaskDelay in it.');
  return c ?? -1;
};
const write = (m: Machine, c: number): number => (toConsole(m, String.fromCharCode(c & 255)), c & 255);

export const CONSOLE: Functions = {
  'int puts(text line)': (m: Machine, line: string) => toConsole(m, `${line}\n`),
  'int putchar(int c)': write,
  'int fputc(int c, int stream)': write,
  'int putc(int c, int stream)': write,
  'int fputs(text line, int stream)': (m: Machine, line: string) => toConsole(m, line),
  'int fprintf(int stream, text pattern, ...)': (m: Machine, _to: number, pattern: string, ...values: unknown[]) => toConsole(m, format(m, pattern, values)),
  'int fflush(int stream)': () => 0,
  'int setvbuf(int stream, any place, int way, size_t size)': () => 0,
  'void setbuf(int stream, any place)': () => 0,
  'int getchar()': read,
  'int fgetc(int stream)': read,
  'int getc(int stream)': read,
  'char* fgets(char* to, int room, int stream)': (m: Machine, to: Ref, most: number) => {
    const bytes: number[] = [];
    while (bytes.length < most - 1 && bytes.at(-1) !== 10) {
      const c = read(m);
      if (c < 0) break;
      bytes.push(c);
    }
    if (!bytes.length) return 0;
    [...bytes, 0].forEach((c, i) => (to.at[to.i + i] = c));
    return to;
  },
};
