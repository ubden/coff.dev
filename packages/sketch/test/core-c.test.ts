import { describe, expect, it } from 'vitest';
import { plain } from './plain.ts';
import { Trial } from './show.ts';

const run = (body: string, more: Parameters<typeof plain>[1] = {}) => plain(`void setup() { Serial.begin(115200); ${body} }\nvoid loop() {}`, more);
/** Reads what the computer sent. */
const reads = (input: string, body: string, ms = 2500) => run(body, { input, ms }).out;

describe('texts as lists of letters', () => {
  it('strtok takes a line apart and leaves empty places out', () => {
    expect(run('char line[] = "255,120,,7"; for (char* p = strtok(line, ","); p != NULL; p = strtok(NULL, ",")) { Serial.print(atoi(p)); Serial.print(" "); } Serial.print(line);').out).toBe('255 120 7 255');
  });
  it('two lines at the same time with strtok_r', () => {
    expect(run('char a[] = "k=1;n=2"; char* outer; for (char* p = strtok_r(a, ";", &outer); p; p = strtok_r(NULL, ";", &outer)) { char* in; char* name = strtok_r(p, "=", &in); char* value = strtok_r(NULL, "=", &in); Serial.print(value); Serial.print(name); }').out).toBe('1k2n');
  });
  it('sscanf', () => {
    expect(run('int h, m, s; int n = sscanf("12:07:59", "%d:%d:%d", &h, &m, &s); Serial.print(n); Serial.print(h * 100 + m); Serial.print(s);').out).toBe('3120759');
    expect(run('int id; char name[10]; int n = sscanf("led 13 on", "led %d %9s", &id, name); Serial.print(n); Serial.print(id); Serial.print(name);').out).toBe('213on');
    expect(run('int a = 1, b = 2; Serial.print(sscanf("7,x", "%d,%d", &a, &b)); Serial.print(a); Serial.print(b); Serial.print(sscanf("", "%d", &a));').out).toBe('172-1');
    expect(run('byte mac[6]; sscanf("24:6F:28:00:FF:62", "%hhx:%hhx:%hhx:%hhx:%hhx:%hhx", &mac[0], &mac[1], &mac[2], &mac[3], &mac[4], &mac[5]); for (int i = 0; i < 6; i++) { Serial.print(mac[i]); Serial.print(" "); }').out).toBe('36 111 40 0 255 98 ');
    expect(run('float t; char unit; Serial.print(sscanf("T=22.5C", "T=%f%c", &t, &unit)); Serial.print(t); Serial.print(unit);', { wide: true }).out).toBe('222.50C');
    expect(run('char key[8], value[8]; Serial.print(sscanf("mode=auto", "%[^=]=%s", key, value)); Serial.print(key); Serial.print(value);').out).toBe('2modeauto');
  });
  it('tells what small boards leave out', () => {
    expect(run('float t; Serial.print(sscanf("1.5", "%f", &t));')).toMatchObject({ out: '0', notes: ['%f'] });
    expect(run('char b[20]; sprintf(b, "%.1f C", 21.5); Serial.print(b);')).toMatchObject({ out: '? C', notes: ['%f'] });
    expect(run('long x = 0; sscanf("5", "%d", &x);').notes).toEqual(['scan long']);
  });
  it('numbers out of texts', () => {
    expect(run('char* end; long c = strtol("#ff8000" + 1, &end, 16); Serial.print(c); Serial.print(strtol("0x1F rest", &end, 0)); Serial.print(end); Serial.print(strtoul("101", NULL, 2)); Serial.print(strtod("2.5e1", NULL));').out).toBe('1674444831 rest525.00');
  });
  it('the other helpers', () => {
    expect(run('char b[] = "one, two"; Serial.print(strcspn(b, " ,")); Serial.print(strcspn(b, "x")); Serial.print(strspn("00120", "0")); Serial.print(strcasestr(b, "TWO")); Serial.print(strndup(b, 3)); b[strcspn(b, ",")] = 0; Serial.print(b);').out).toBe('382twooneone');
    expect(run('char b[6]; int n = strlcpy(b, "abcdefgh", sizeof(b)); Serial.print(b); Serial.print(n); Serial.print(strrchr("a/b/c", \'/\')); strupr(b); Serial.print(b);').out).toBe('abcde8/cABCDE');
    expect(run('int a[] = {1, 2, 3}, b[] = {1, 2, 4}; Serial.print(memcmp(a, b, 4)); Serial.print(memcmp(a, b, 6) < 0); memmove(a + 1, a, 4); Serial.print(a[2]);').out).toBe('012');
    expect(run('char b[8]; strcpy_P(b, PSTR("ok")); Serial.print(b); Serial.print(strcmp_P(b, PSTR("ok"))); snprintf_P(b, 8, PSTR("%d%%"), 50); Serial.print(b);').out).toBe('ok050%');
    expect(run('String s = "Coff"; for (char c : s) { Serial.print(c); Serial.print(\'.\'); } byte b[5]; s.getBytes(b, 5); Serial.print(b[1]); Serial.print(String("a/b/c").lastIndexOf(\'/\', 2));').out).toBe('C.o.f.f.1111');
  });
});

describe('numbers', () => {
  it('round gives a whole number on small boards and one with a point on the others', () => {
    // On the Uno `round` is a macro; the plain board of this test only has the function.
    expect(run('Serial.print(round(-2.5)); Serial.print(" "); Serial.print(lround(2.5)); Serial.print(" "); Serial.print(hypot(3, 4)); Serial.print(sqrtf(2.25f));', { wide: true }).out).toBe('-3.00 3 5.001.50');
  });
  it('rand begins with the same numbers after every start', () => {
    const one = 'Serial.print(rand()); Serial.print(" "); Serial.print(rand() < 32768);';
    expect(run(one).out).toBe(run(one).out);
    expect(run(`srand(7); ${one}`).out).not.toBe(run(one).out);
  });
  it('exit ends the program', () => expect(run('Serial.print("a"); exit(0); Serial.print("b");').out).toBe('a'));
});

describe('reading a serial line', () => {
  it('numbers one after the other', () => {
    expect(reads('3,-14 x2.75\n', 'Serial.print(Serial.parseInt()); Serial.print(" "); Serial.print(Serial.parseInt()); Serial.print(" "); Serial.print(Serial.parseFloat());')).toBe('3 -14 2.75');
    // A whole number ends at the point, and what comes behind it is the next one.
    expect(reads('12.5\n', 'Serial.print(Serial.parseInt()); Serial.print(" "); Serial.print(Serial.parseInt());')).toBe('12 5');
    expect(reads('1,234\n', "Serial.print(Serial.parseInt(SKIP_ALL, ','));")).toBe('1234');
    expect(reads('abc', 'long t = millis(); Serial.print(Serial.parseInt()); Serial.print(millis() - t >= 1000);')).toBe('01');
  });
  it('texts up to a sign', () => {
    expect(reads('hello,world\n', "char b[20]; int n = Serial.readBytesUntil(',', b, 19); b[n] = 0; Serial.print(b); Serial.print(n); n = Serial.readBytes(b, 3); b[n] = 0; Serial.print(b); Serial.print(Serial.available());")).toBe('hello5wor3');
    expect(reads('AT\r\nOK\r\n+IP:7', 'Serial.print(Serial.find("OK")); Serial.print(Serial.find("+IP:")); Serial.print(Serial.parseInt());')).toBe('117');
    expect(reads('no luck', 'long t = millis(); Serial.setTimeout(200); Serial.print(Serial.find("OK")); t = millis() - t; Serial.print(t >= 200 && t < 220);')).toBe('01');
  });
  it('serialEvent runs after a loop when something came', () => {
    expect(plain('String in; void setup() { Serial.begin(9600); } void loop() { delay(1); } void serialEvent() { while (Serial.available()) in += (char)Serial.read(); Serial.print(in); }', { input: 'hey' }).out).toBe('hey');
  });
});

describe('lists and addresses', () => {
  it('a list whose length only shows while the program runs', () => {
    expect(run('int n = 4; char text[n + 1]; int a[n]; for (int i = 0; i < n; i++) { a[i] = i * i; text[i] = \'a\' + i; } text[n] = 0; Serial.print(text); Serial.print(a[3]); Serial.print(sizeof(text));').out).toBe('abcd95');
    expect(run('int n = 3; int* a = new int[n]; a[2] = 7; Serial.print(a[2]); delete[] a; char* p = (char*)malloc(10); strcpy(p, "ok"); Serial.print(p); free(p);').out).toBe('7ok');
  });
  it('the bytes of a value, seen over an address of nothing', () => {
    expect(run('unsigned int v = 0x1234; byte* p = (byte*)(void*)&v; Serial.print(p[0], HEX); Serial.print(p[1], HEX);').out).toBe('3412');
  });
  it('while (1); costs no computing time and still answers interrupts', () => {
    const before = performance.now();
    expect(run('Serial.print("end"); while (1);', { ms: 60_000 }).out).toBe('end');
    expect(performance.now() - before).toBeLessThan(1500);
  });
});

describe('functions that print to anything', () => {
  const report = 'void report(Print &out, float t) { out.print("T="); out.println(t, 1); }';
  it('to the computer and to a screen', () => {
    const t = new Trial({ u: 'arduino/uno-r3', l: 'generic/lcd1602-i2c' }, ['u:5V l:VCC', 'u:GND1 l:GND', 'u:A4 l:SDA', 'u:A5 l:SCL'], `
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(0x27, 16, 2);
${report}
void setup() { Serial.begin(9600); lcd.init(); lcd.backlight(); report(Serial, 21.52); report(lcd, 3.21); }
void loop() {}`).run(2);
    expect(t.text).toBe('T=21.5');
    expect(t.dots('l').join('')).toContain('#');
  });
  it('to a file, and reads it as a stream', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4' }, [], `
#include <LittleFS.h>
${report}
String firstLine(Stream &in) { return in.readStringUntil('\\n'); }
void copy(Stream &in, Print &out) { while (in.available()) out.write(in.read()); }
void setup() {
  Serial.begin(115200);
  LittleFS.begin(true);
  File f = LittleFS.open("/a.txt", "w"); report(f, 3.21); f.print("rest"); f.close();
  f = LittleFS.open("/a.txt"); Serial.println(firstLine(f)); copy(f, Serial);
}
void loop() {}`).run(0.5);
    // The end of the line was "\r\n", so the first line still has its "\r". Nobody sees that.
    expect(t.text).toBe('T=3.2\nrest');
  });
});

describe('a String', () => {
  const code = "String s; void setup() { Serial.begin(9600); s = '0'; s += 5; int n = 7; Serial.println(s); s = n; Serial.println(s); }\nvoid loop() {}";
  it('takes a letter or a number on the ESP8266', () => {
    expect(new Trial({ u: 'nodemcu/devkit-v1' }, [], code).run(0.2).text).toBe('05\n7');
  });
  it('and does not on the other boards', () => {
    expect(() => new Trial({ u: 'arduino/uno-r3' }, [], code)).toThrow(/double quotes/);
  });
});

describe('libraries that are missing', () => {
  const missing = (name: string) => new Trial({ u: 'arduino/uno-r3' }, [], `#include <${name}>\nvoid setup() {}\nvoid loop() {}`);
  it('a real one is not called a typing mistake', () => {
    expect(() => missing('Adafruit_GPS.h')).toThrow(/not here yet/);
    expect(() => missing('Servoo.h')).toThrow(/Did you mean "Servo.h"/);
  });
});

describe('qsort and bsearch', () => {
  const says = (source: string, u = 'arduino/uno-r3') => new Trial({ u }, [], `${source}\nvoid loop() {}`).run(0.5).text;
  const wrong = (source: string) => () => new Trial({ u: 'arduino/uno-r3' }, [], `${source}\nvoid loop() {}`).run(0.5);
  const UP = 'int up(const void* x, const void* y) { return *(const int*)x - *(const int*)y; }\n';
  const show = (list: string, n: number) => `for (int i = 0; i < ${n}; i++) { Serial.print(${list}[i]); Serial.print(' '); }`;

  it('sort numbers, also only a part of them and the other way round', () => {
    expect(says(`${UP}int a[] = {5, 2, 9, -1, 7};
void setup() { Serial.begin(9600); qsort(a, 5, sizeof(int), up); ${show('a', 5)} qsort(a + 1, 3, sizeof a[0], [](const void* x, const void* y) { return *(int*)y - *(int*)x; }); ${show('a', 5)} }`)).toBe('-1 2 5 7 9 -1 7 5 2 9');
  });
  it('sort texts, addresses of texts and structs', () => {
    expect(says(`char names[3][10] = {"pear", "apple", "fig"};
int words(const void* x, const void* y) { return strcmp((const char*)x, (const char*)y); }
void setup() { Serial.begin(9600); qsort(names, 3, sizeof(names[0]), words); ${show('names', 3)} }`)).toBe('apple fig pear');
    expect(says(`const char* names[] = {"pear", "apple", "fig"};
int words(const void* x, const void* y) { return strcmp(*(const char**)x, *(const char**)y); }
void setup() { Serial.begin(9600); qsort(names, 3, sizeof(names[0]), words); ${show('names', 3)} const char* key = "fig"; const char** at = (const char**)bsearch(&key, names, 3, sizeof(names[0]), words); Serial.print(at - names); }`)).toBe('apple fig pear 1');
    expect(says(`struct Score { char name[8]; float points; }; Score all[] = {{"Ada", 3.5}, {"Can", 9}, {"Ece", 1}};
int down(const void* x, const void* y) { const Score* a = (const Score*)x; const Score* b = (const Score*)y; return (b->points > a->points) - (b->points < a->points); }
void setup() { Serial.begin(9600); qsort(all, 3, sizeof(Score), down); for (Score& s : all) Serial.print(s.name); }`)).toBe('CanAdaEce');
  });
  it('leave functions of the program with the same name alone', () => {
    expect(says(`int a[] = {5, 2, 9, 1};
void qsort(int* l, int lo, int hi) { if (lo >= hi) return; int p = l[hi], i = lo; for (int j = lo; j < hi; j++) if (l[j] < p) { int t = l[i]; l[i] = l[j]; l[j] = t; i++; } int t = l[i]; l[i] = l[hi]; l[hi] = t; qsort(l, lo, i - 1); qsort(l, i + 1, hi); }
void setup() { Serial.begin(9600); qsort(a, 0, 3); ${show('a', 4)} }`)).toBe('1 2 5 9');
  });
  it('take a function as another kind with a cast, and say when it does not fit', () => {
    expect(says(`int a[] = {5, 2, 9}; int up(const int* x, const int* y) { return *x - *y; }
void setup() { Serial.begin(9600); qsort((void*)a, 3, sizeof(a[0]), (int (*)(const void*, const void*))up); ${show('a', 3)} void (*say)() = reinterpret_cast<void (*)()>(setup); Serial.print(say == setup); }`)).toBe('2 5 9 1');
    expect(wrong(`int a[] = {5, 2, 9}; int up(int x, int y) { return x - y; }
void setup() { qsort(a, 3, sizeof(int), up); }`)).toThrow(/A function like this is needed here: int\(void\*, void\*\)\. This one is int\(int, int\)/);
  });
  it('say when the number is that of the bytes', () => {
    expect(wrong(`${UP}int a[] = {5, 2, 9};
void setup() { qsort(a, sizeof(a), sizeof(int), up); }`)).toThrow(/should work on 6 items, but the list has 3/);
  });
});
