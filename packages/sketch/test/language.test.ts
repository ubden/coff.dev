import type { Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
/** What a program says that only has a `setup`, line by line. */
const says = (body: string, head = '', u: Project['items'][number]['item'] = UNO): string[] => trial(body, head, u).text.split('\n').filter(Boolean);
const trial = (body: string, head = '', u = UNO): Trial => new Trial({ u }, [], `${head}\nvoid setup() { Serial.begin(115200);\n${body}\n}\nvoid loop() {}`).run(0.5);

describe('ways to write C++ that tutorials use', () => {
  it('takes a text in curly brackets for a list of characters', () => {
    const out = says('char l[] = { "ab" }; Serial.println(sizeof(message)); Serial.println(message); Serial.println(sizeof(l)); Serial.println(strlen(m));', 'char m[10] = { "" }; char message[] = { "Bouncing Ball" };');
    expect(out).toEqual(['14', 'Bouncing Ball', '3', '0']);
  });

  it('measures a text in quotes with the zero at its end', () => {
    expect(says('Serial.println(sizeof("abc")); Serial.println(sizeof(NAME) - 1); Serial.println(sizeof(room)); Serial.println(sizeof(p));', '#define NAME "Lamp"\nchar room[sizeof("ab") + sizeof(NAME)];\nconst char *p = "abcd";')).toEqual(['4', '4', '8', '2']);
  });

  it('lets a variable have the name of a type such as byte', () => {
    expect(says('uint8_t byte = 0; byte = 7; byte++; Serial.println(byte); Serial.println(count(7));', 'int count(uint8_t byte) { int n = 0; while (byte) { n += byte & 1; byte >>= 1; } return n; }')).toEqual(['8', '3']);
    expect(says('for (byte i = 0; i < 2; i++) f(i, 2); byte x(5); Serial.println(byte(260) + x);', 'void f(byte a, byte b) { byte c = a + b; Serial.println(c); }')).toEqual(['2', '3', '9']);
  });

  it('calls the own function of a class, also when an object outside has its name', () => {
    const head = 'struct Sonar { int n; Sonar(int n) : n(n) {} int ping() { return n; } int twice() { return ping() * 2; } int near() { int ping = 1; return ping; } }; Sonar ping(4);';
    expect(says('Serial.println(ping.twice()); Serial.println(ping.ping()); Serial.println(ping.near());', head)).toEqual(['8', '4', '1']);
  });

  it('ties a reference with round brackets', () => {
    expect(says('const T& t(list[1]); Serial.println(t.a); int n = 3; int& r(n); r = 5; Serial.println(n);', 'struct T { int a; }; T list[2] = {{1},{2}};')).toEqual(['2', '5']);
  });

  it('reads over what only the compiler of the board wants to know', () => {
    const head = 'int f(int a) __attribute__((always_inline)); int f(int a) { return a + 1; } static inline __attribute__((always_inline)) int h(int a) { return a * 2; }';
    expect(says('Serial.println(f(1) + h(2));', head)).toEqual(['6']);
  });

  it('gives the address of a list as void* and gets the list back', () => {
    const head = `struct T { const char* text; int n; }; T what[] = {{"a", 1}, {"b", 2}};
void show(const void* p) { const T* w = (const T*)p; Serial.print(w[0].text); Serial.print(w[1].text); Serial.println(reinterpret_cast<const T*>(p)[1].n); }`;
    expect(says('show(&what); show(what);', head)).toEqual(['ab2', 'ab2']);
  });

  it('makes a String with round brackets', () => {
    expect(says("String a(3.14159, 1); String b(65); String c('x'); String d(255, HEX); String e(a); String f(\"ab\"); Serial.println(a + b + c + d + e + f);")).toEqual(['3.165xff3.1ab']);
    expect(says('Serial.println(one + two);', 'String one(7), two(2.5, 2);')).toEqual(['72.50']);
    expect(() => says('String s(1, 2, 3);')).toThrow('takes one value');
  });

  it('copies bytes into a struct through void*', () => {
    const head = 'struct D { uint16_t a, b, c; }; D d; uint16_t w[3] = {1, 2, 515};';
    expect(says('memcpy((void *)&d, (void *)w, 6); Serial.println(d.c); memset((void *)&d, 0, sizeof(d)); Serial.println(d.c); memcpy(&d, w, sizeof d); Serial.println(d.b);', head)).toEqual(['515', '0', '2']);
  });

  it('prints into a StreamString, which only two boards have', () => {
    const body = 'StreamString s; s.print("a"); s.print(5); s.println(2.5); Serial.print(s); Serial.println(s.length()); String t = s; Serial.println(t.substring(1, 3)); Serial.println((char)s.read()); Serial.println(s.readStringUntil(\'.\'));';
    expect(says(body, '#include <StreamString.h>', 'espressif/esp32-devkitc-v4')).toEqual(['a52.50', '8', '52', 'a', '52']);
  });
});

describe('a text that is too long for its list', () => {
  it('goes on when it is only a few bytes, and says so', () => {
    const t = trial('char f[5]; strcpy(f, "1234567"); Serial.println(f);');
    expect(t.text.trim()).toBe('1234567');
    expect(t.notes.join()).toContain('make the list larger');
  });
  it('stops when it is far too long', () => {
    expect(() => trial('char f[5]; strcpy(f, "12345678901234567890"); Serial.println(f);')).toThrow('does not fit');
  });
});

describe('a name that is made in the brackets of a condition', () => {
  it('is made anew in every round of a while', () => {
    expect(says('while (int got = next()) { if (got == 4) continue; if (got == 2) break; Serial.println(got); }\nSerial.println(left);', 'int left = 6;\nint next() { return --left; }')).toEqual(['5', '3', '2']);
    expect(says('int i = 3; while (bool more = i > 0) Serial.println(i-- + more);')).toEqual(['4', '3', '2']);
  });
});
