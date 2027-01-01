import type { Text } from '@coff/catalog';
import type { Token } from './lex.ts';
import { FnRef, Kind, Ref, type Machine, type Native } from './machine.ts';
import { line, type Struct, type Type } from './types.ts';

// `class Panel : public Print`: a class of the person that says how one byte is written, and gets print() and println() for it.
// The Print and Stream of a library take whole texts at once. Those who build on them get these two, written in C++.

/** The other name, so that nobody mixes them up with those of the libraries. */
const OWN: Readonly<Record<string, string>> = { Print: '__Print', Stream: '__Stream' };

const PRINT = `
class __Print {
 public:
  virtual size_t write(uint8_t value) = 0;
  virtual size_t write(const uint8_t* values, size_t count) {
    size_t done = 0;
    while (count--) done += write(*values++);
    return done;
  }
  size_t write(const char* words) { return words ? write((const uint8_t*)words, strlen(words)) : 0; }
  size_t write(const char* words, size_t count) { return write((const uint8_t*)words, count); }
  virtual int availableForWrite() { return 0; }
  virtual void flush() {}
  int getWriteError() { return 0; }
  void clearWriteError() {}
  size_t print(char value) { return write((uint8_t)value); }
  size_t print(const char* value) { return write(value); }
  template <typename T> size_t print(T value) { return __text(String(value)); }
  template <typename T> size_t print(T value, int base) { return __text(String(value, base)); }
  size_t println() { return write("\\r\\n"); }
  template <typename T> size_t println(T value) { return print(value) + println(); }
  template <typename T> size_t println(T value, int base) { return print(value, base) + println(); }
  template <typename... T> size_t printf(const char* pattern, T... values) {
    char words[256];
    snprintf(words, sizeof(words), pattern, values...);
    return write(words);
  }

 private:
  size_t __text(const String& value) { return write(value.c_str(), value.length()); }
};
`;
const STREAM = `
class __Stream : public __Print {
 public:
  virtual int available() = 0;
  virtual int read() = 0;
  virtual int peek() = 0;
  void setTimeout(unsigned long ms) { __patience = ms; }
  unsigned long getTimeout() { return __patience; }
  String readString() {
    String all = "";
    for (int c = __next(); c >= 0; c = __next()) all += (char)c;
    return all;
  }
  String readStringUntil(char end) {
    String all = "";
    for (int c = __next(); c >= 0 && c != end; c = __next()) all += (char)c;
    return all;
  }
  size_t readBytes(uint8_t* to, size_t count) {
    size_t n = 0;
    for (; n < count; n++) {
      int c = __next();
      if (c < 0) break;
      to[n] = c;
    }
    return n;
  }
  size_t readBytes(char* to, size_t count) { return readBytes((uint8_t*)to, count); }

 protected:
  int __next() {
    unsigned long start = millis();
    do {
      int c = read();
      if (c >= 0) return c;
    } while (millis() - start < __patience);
    return -1;
  }
  unsigned long __patience = 1000;
};
`;

/** The program with the other names where a class is built on Print or Stream, and the C++ that it needs for that. */
export function withBases(tokens: Token[]): { tokens: Token[]; code: string } {
  const at = (i: number): string => tokens[i]?.text ?? '';
  const out = [...tokens];
  let [print, stream] = [false, false];
  const put = (i: number): void => {
    print = true;
    stream ||= at(i) === 'Stream';
    out[i] = { ...tokens[i]!, text: OWN[at(i)]! };
  };
  tokens.forEach((t, i) => {
    if (t.kind !== 'name') return;
    if (t.text === 'class' || t.text === 'struct') {
      let k = i + 1;
      while (tokens[k]?.kind === 'name') k++;
      if (at(k) === ':') for (k++; k < tokens.length && !/^[{;()]$/.test(at(k)); k++) if (OWN[at(k)] && /^(?:public|private|protected|virtual|[:,])$/.test(at(k - 1)) && /^[,{]$/.test(at(k + 1))) put(k);
    }
  });
  if (!print) return { tokens, code: '' };
  // `using Print::write;` and `Print::print(x)` speak of the same class.
  tokens.forEach((t, i) => t.kind === 'name' && OWN[t.text] && at(i + 1) === '::' && put(i));
  return { tokens: out, code: PRINT + (stream ? STREAM : '') };
}

/** Is this a class of the person that can stand where a library asks for a Print? The libraries read at once, so for a Stream it cannot. */
export const isPrint = (t: Type): t is Struct => builtOn(t, 'Print');
const builtOn = (t: Type, base: string): boolean => t.k === 'struct' && line(t).some((c) => c.name === OWN[base]);
/** What to say when such a class is given to something that wants to read from a Stream. `wanted`: a parameter as it is written. */
export function noStream(from: Type, wanted: string): Text | undefined {
  const own = from.k === 'ptr' || from.k === 'ref' ? from.to : from;
  if (!/^(const )?Stream\b/.test(wanted) || !builtOn(own, 'Print')) return undefined;
  const name = (own as Struct).name;
  return { tr: `Kendi sınıfın "${name}" burada Stream yerine geçemiyor: hazır Stream sınıfı yalnız gerçek seri hatlardan okuyor. Parametreyi "${name}&" yap ya da yalnız yazıyorsan "Print&" kullan.`, en: `Your own class "${name}" cannot stand for a Stream here: the built-in Stream reads from real serial lines only. Write "${name}&" as the parameter, or "Print&" if you only write to it.` };
}

const faces = new WeakMap<object, object>();
/** Turns an object of such a class, or its address, into something that the functions of libraries can write to. */
export function printTo(t: Struct): Native {
  const root = line(t).find((c) => c.name === OWN['Print'])!;
  const [one, many] = [1, 2].map((n) => root.methods.find((f) => f.name === 'write' && f.slot && f.params.length === n)!.slot!) as [object, object];
  const ask = (name: string, params: number): object | undefined => line(t).flatMap((c) => c.methods).find((f) => f.name === name && f.slot && f.params.length === params)?.slot;
  const flush = ask('flush', 0);
  const face = (self: unknown[]): object => {
    let known = faces.get(self);
    if (known) return known;
    const way = (slot: object): FnRef | undefined => (self[t.kind!] as Kind).table.get(slot);
    known = {
      write: (m: Machine, bytes: string): number => {
        const list = Array.from(bytes, (c) => c.charCodeAt(0) & 255);
        if (list.length === 1) m.call(way(one)!, self, list[0]);
        else if (list.length) m.call(way(many)!, self, new Ref(list, 0), list.length);
        return list.length;
      },
      flush: (m: Machine): void => void (flush && m.call(way(flush)!, self)),
      timeout: 1000,
    };
    faces.set(self, known);
    return known;
  };
  return (_m, v: unknown) => {
    if (!(v instanceof Ref)) return v ? face(v as unknown[]) : v;
    const self = v.at[v.i];
    return self ? new Ref([face(self as unknown[])], 0) : v;
  };
}
