import { describe, expect, it } from 'vitest';
import { build } from '../src/index.ts';
import { ESP32, Lab } from './net-lab.ts';
import { Trial } from './show.ts';

/** What the language C and its library bring, in programs for ESP-IDF and for the Arduino boards. */

const UNO = 'arduino/uno-r3';
const main = (body: string, head = '', board = ESP32): string[] => new Trial({ u: board }, [], `#include <stdio.h>\n${head}\nvoid app_main(void) {\n${body}\n}`).run(0.2).text.split(/\r?\n/);
const sketch = (body: string, head = '', board = UNO): string[] => new Trial({ u: board }, [], `${head}\nvoid setup() {\nSerial.begin(115200);\n${body}\n}\nvoid loop() {}`).run(0.3).text.split(/\r?\n/);
const wrong = (source: string): string => {
  const item = new Lab({ u: { item: ESP32, source: 'void app_main(void) {}' } }).rig.bench.items.get(ESP32)!;
  const text = build(source, item).problem?.text;
  expect(text?.tr).not.toBe(text?.en);
  return text?.en ?? '';
};
const warnings = (body: string): string[] => {
  const item = new Lab({ u: { item: ESP32, source: 'void app_main(void) {}' } }).rig.bench.items.get(ESP32)!;
  return build(`#include <stdio.h>\n#include "freertos/FreeRTOS.h"\nvoid app_main(void) { ${body} }`, item).program!.warnings.map((w) => w.text.en);
};

describe('functions that take any number of values', () => {
  const SAY = 'static void say(const char *pattern, ...) { char text[40]; va_list list; va_start(list, pattern); vsnprintf(text, sizeof(text), pattern, list); va_end(list); printf("<%s>\\n", text); }';
  it('hand them on to the family of vprintf', () => {
    expect(main('say("%d %s %.1f", 5, "pears", 2.5f); say("none");', `#include <stdarg.h>\n${SAY}`)).toEqual(['<5 pears 2.5>', '<none>']);
  });
  it('take them one by one, and a second time from a copy', () => {
    const sum = 'static int sum(int count, ...) { va_list a, b; int all = 0; va_start(a, count); va_copy(b, a); for (int i = 0; i < count; i++) all += va_arg(a, int); va_end(a); all += 100 * va_arg(b, int); va_end(b); return all; }';
    expect(main('printf("%d\\n", sum(3, 4, 5, 6));', sum)).toEqual(['415']);
  });
  it('know values of every kind', () => {
    const head = 'typedef struct { int a; } box_t;\nstatic void show(const char *kinds, ...) { va_list a; va_start(a, kinds); for (; *kinds; kinds++) switch (*kinds) { case \'d\': printf("%.2f ", va_arg(a, double)); break; case \'t\': printf("%s ", va_arg(a, const char *)); break; default: printf("%d ", va_arg(a, box_t *)->a); } va_end(a); }';
    expect(main('box_t b = { 9 }; show("dtb", 1.25, "x", &b);', head)).toEqual(['1.25 x 9']);
  });
  it('work in a sketch and in a class as well', () => {
    const head = 'class Door { public: void say(const char *p, ...) { char t[20]; va_list a; va_start(a, p); vsprintf(t, p, a); va_end(a); Serial.println(t); } };\nDoor door;';
    expect(sketch('door.say("%d/%c", 7, \'q\');', head)).toEqual(['7/q']);
  });
  it('say what is wrong', () => {
    const sum = '#include <stdarg.h>\nint sum(int count, ...) { va_list a; va_start(a, count); int x = va_arg(a, int); return x; }\n';
    expect(wrong(`${sum}void app_main(void) { sum(); }`)).toContain('sum(int count, ...)');
    expect(wrong('#include <stdarg.h>\nvoid f(int n) { va_list a; va_start(a, n); }\nvoid app_main(void) { f(1); }')).toContain('ends with "..."');
    expect(() => main('sum(0);', sum)).toThrow('va_arg asks for more values');
  });
});

describe('what GCC takes', () => {
  it('a range in a switch', () => {
    const head = 'static const char *mark(int n) { switch (n) { case 0 ... 49: return "low"; case 50: case 60 ... 100: return "high"; default: return "none"; } }';
    expect(main('printf("%s %s %s %s %s %s\\n", mark(0), mark(49), mark(50), mark(55), mark(100), mark(-1));', head)).toEqual(['low low high none high none']);
    expect(wrong('void app_main(void) { switch (3) { case 5 ... 2: break; } }')).toContain('the smaller one comes first');
  });
  it('the place of a field in a struct', () => {
    expect(main('printf("%d %d %d\\n", (int)offsetof(box_t, b), (int)offsetof(box_t, in.y), (int)offsetof(tight_t, b));', '#include <stddef.h>\ntypedef struct { char a; int b; struct { short x, y; } in; } box_t;\ntypedef struct __attribute__((packed)) { char a; int b; } tight_t;')).toEqual(['4 10 1']);
    expect(wrong('#include <stddef.h>\ntypedef struct { int a; } box_t;\nvoid app_main(void) { int n = offsetof(box_t, q); }')).toContain('no such field for offsetof: "q"');
  });
  it('but not lines inside of brackets', () => {
    expect(wrong('void app_main(void) { int a = ({ int b = 2; b * 2; }); }')).toContain('Put these lines into a function');
  });
  it('names that are types only for Arduino', () => {
    expect(main('word w = { .byte = 3 }; int String = 4; printf("%d %d\\n", w.byte, String);', 'typedef struct { int byte; } word;')).toEqual(['3 4']);
  });
});

describe('numbers', () => {
  it('a long number in hex is unsigned, also when it begins with a letter', () => {
    expect(main('printf("%d %d\\n", 0xFFFFFFFF > 0, (int)sizeof(0xFFFFFFFF));')).toEqual(['1 4']);
    expect(sketch('Serial.println(sizeof(0xFFFF)); Serial.println(0xFFFF > 0);')).toEqual(['2', '1']);
  });
  it('the longest wait goes into an int without a warning, a number that is too long does not', () => {
    expect(warnings('int a = portMAX_DELAY; int b = 0xFFFFFFFF; printf("%d %d\\n", a, b);')).toEqual([]);
    expect(warnings('int a = 3000000000; printf("%d\\n", a);')).not.toEqual([]);
  });
  it('shows addresses, short numbers and a text that is not there', () => {
    expect(main('int a = 1; printf("%d %p %02hhx %hhd %s\\n", printf("%p\\n", &a) > 8, NULL, (signed char)-1, 300, (char *)NULL);')[1]).toBe('1 0x0 ff 44 (null)');
  });
  it('has the types of stdint.h and a time with a sign', () => {
    expect(main('time_t a = 3, b = 5; intmax_t c = -5; uintmax_t d = 6; void *p = (void *)(uintptr_t)7; printf("%d %jd %ju %d\\n", a - b < 0, c, d, (int)(intptr_t)p);', '#include <time.h>\n#include <stdint.h>')).toEqual(['1 -5 6 7']);
  });
  it('keeps all digits of a long number of 8 bytes', () => {
    const body = 'uint64_t a = 0x6A00000B2D132428ULL, h = 14695981039346656037ULL; uint8_t *b = (uint8_t *)&a, c[8]; memcpy(c, &a, 8); printf("%llX %02X %02X\\n", a, b[0], c[7]); for (const char *p = "abc"; *p; p++) { h ^= *p; h *= 1099511628211ULL; } printf("%016llx\\n", h); printf("%llX %llu %lld\\n", ~0ULL, UINT64_MAX, INT64_MAX);';
    // The second one is the known answer of the hash FNV-1a for "abc".
    expect(main(body, '#include <stdint.h>\n#include <string.h>')).toEqual(['6A00000B2D132428 28 6A', 'e71fa2190541574b', 'FFFFFFFFFFFFFFFF 18446744073709551615 9223372036854775807']);
  });
  it('counts bits of 64', () => {
    expect(main('uint64_t v = 1ULL << 40; printf("%d %d %d\\n", __builtin_ctzll(v), __builtin_clzll(v), __builtin_popcountll(v | 3));', '#include <stdint.h>')).toEqual(['40 23 3']);
  });
});

describe('small headers', () => {
  it('regex.h may stand there, and says what to do when somebody uses it', () => {
    expect(main('printf("fine\\n");', '#include <regex.h>')).toEqual(['fine']);
    expect(wrong('#include <regex.h>\nvoid app_main(void) { regex_t r; }')).toContain('strstr(…)');
  });
  it('stdatomic.h, strings.h and assert.h', () => {
    expect(main('int was = atomic_fetch_add(&n, 5); n++; printf("%d %d %d %d\\n", was, atomic_load(&n), ffs(8), strcasecmp("Ab", "aB")); assert(n == 6);', '#include <stdatomic.h>\n#include <strings.h>\n#include <assert.h>\nstatic atomic_int n = 0;')).toEqual(['0 6 4 0']);
  });
  it('sys/lock.h', () => {
    expect(main('_lock_init(&l); _lock_acquire(&l); printf("%d ", _lock_try_acquire(&l) != 0); _lock_release(&l); printf("%d\\n", _lock_try_acquire(&l)); _lock_release(&l); _lock_close(&l);', '#include <sys/lock.h>\nstatic _lock_t l;')).toEqual(['1 0']);
  });
  it('texts that get a place of their own', () => {
    expect(main('char *t; int n = asprintf(&t, "%d pears", 12); printf("%d %s\\n", n, t); free(t);', '#include <stdlib.h>')).toEqual(['8 12 pears']);
  });
});
