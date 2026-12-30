import { CORE, printing } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';

/** A text that one can print into and read from again. */
class Page {
  /** The only place of a list, as the functions of a String want it. */
  readonly at = [''];

  /** Takes bytes from the front. */
  next(count: number): string {
    const out = this.at[0]!.slice(0, count);
    this.at[0] = this.at[0]!.slice(count);
    return out;
  }
}

const asText: Functions = Object.fromEntries(Object.entries(CORE.classes!.String!.methods).map(([head, native]) => [head, (m: Machine, p: Page, ...rest: unknown[]) => (native as (...all: unknown[]) => unknown)(m, new Ref(p.at, 0), ...rest)]));

/** StreamString.h of the ESP32 and the ESP8266: a String that is a Stream too. */
export const STREAM_STRING: Library = {
  classes: {
    StreamString: {
      make: { '()': () => new Page() },
      methods: {
        ...asText,
        ...printing<Page>((_m, p, bytes) => ((p.at[0] += bytes), bytes.length)),
        'int available()': (_m: Machine, p: Page) => p.at[0]!.length,
        'int read()': (_m: Machine, p: Page) => (p.at[0] ? p.next(1).charCodeAt(0) : -1),
        'int peek()': (_m: Machine, p: Page) => (p.at[0] ? p.at[0].charCodeAt(0) : -1),
        'void flush()': () => 0,
        'String readString()': (_m: Machine, p: Page) => p.next(Infinity),
        'String readStringUntil(char end)': (_m: Machine, p: Page, end: number) => {
          const cut = p.at[0]!.indexOf(String.fromCharCode(end & 255));
          return cut < 0 ? p.next(Infinity) : p.next(cut + 1).slice(0, -1);
        },
        'String as_text()': (_m: Machine, p: Page) => p.at[0],
      },
    },
  },
  instead: { avr: '', rp2040: '', other: '' },
};
