import { describe, expect, it } from 'vitest';
import { SketchError } from '../src/index.ts';
import { plain } from './plain.ts';

/** What a beginner reads: the place and both texts. */
function message(source: string): { line: number; tr: string; en: string } {
  try {
    const { problem } = plain(source, { ms: 200 });
    if (problem) return { line: problem.line, ...problem.text };
  } catch (e) {
    if (e instanceof SketchError) return { line: e.problem.line, ...e.problem.text };
    throw e;
  }
  throw new Error(`no message for: ${source}`);
}
const inside = (code: string) => `void setup() {\n${code}\n}\nvoid loop() {}`;

describe('mistakes that everybody makes once', () => {
  const list: [name: string, source: string, line: number, tr: RegExp, en: RegExp][] = [
    ['semicolon', inside('  pinMode(13, OUTPUT)\n  digitalWrite(13, HIGH);'), 2, /noktalı virgül/, /semicolon/],
    ['small letters', inside('digitalwrite(13, HIGH);'), 2, /"digitalWrite" mi demek istedin.*Büyük ve küçük harf/, /Did you mean "digitalWrite"/],
    ['typing error', inside('int ledPin = 3; pinMode(ledPn, OUTPUT);'), 2, /"ledPin" mi demek istedin/, /Did you mean "ledPin"/],
    ['no declaration', inside('total = 5;'), 2, /"total" bilinmiyor.*int total = 0;/, /"total" is unknown/],
    ['closing brace', 'void setup() {\n  if (true) {\n    delay(1);\n}\nvoid loop() {}', 1, /}/, /}/],
    ['too many braces', 'void setup() {}\n}\nvoid loop() {}', 2, /Fazladan bir "}"/, /one "}" too many/],
    ['bracket', inside('delay(100;'), 2, /"\)" eksik/, /"\)" is missing/],
    ['comma', inside('digitalWrite(13 HIGH);'), 2, /virgül/, /comma/],
    ['one = in if', inside('int a = 1; if (a = 2) delay(1); if (a == 3) {} Serial.print(q);'), 2, /"q" bilinmiyor/, /"q" is unknown/],
    ['missing value', inside('delay();'), 2, /Doğrusu: delay\(ms\)/, /delay\(ms\)/],
    ['too many values', inside('digitalWrite(13, HIGH, 3);'), 2, /digitalWrite\(pin, value\)/, /digitalWrite\(pin, value\)/],
    ['command outside', 'pinMode(13, OUTPUT);\nvoid setup() {}\nvoid loop() {}', 1, /fonksiyonun dışında/, /outside of any function/],
    ['no loop', 'void setup() {}', 1, /void loop\(\)/, /void loop\(\)/],
    ['Setup', 'void Setup() {}\nvoid loop() {}', 1, /"setup" olmalı/, /should be "setup"/],
    ['no type', 'blink() {\n}\nvoid setup() {}\nvoid loop() {}', 1, /void blink/, /void blink/],
    ['String type', inside('string s = "a";'), 2, /"String" mi demek istedin/, /Did you mean "String"/],
    ['twice', inside('int a = 1;\nint a = 2;'), 3, /zaten tanımlı/, /declared here already/],
    ['text into number', inside('int a = "5";'), 2, /tam sayı.*gerekiyor.*metin/, /should be a whole number/],
    ['number into text', inside('String s = 5;'), 2, /String\(…\)/, /String\(…\)/],
    ['constant', 'const int LED = 3;\nvoid setup() { LED = 4; }\nvoid loop() {}', 2, /"LED" bir sabit/, /"LED" is a constant/],
    ['outside of the list', inside('int a[3]; for (int i = 0; i <= 3; i++) a[i] = i;'), 2, /3 öğesi var, istenen sıra 3/, /3 items and number 3/],
    ['zero', inside('int a = 0; Serial.println(5 / a);'), 2, /sıfıra bölün/, /divided by zero/],
    ['calls itself without end', 'int f(int a) { return f(a + 1); }\nvoid setup() { f(1); }\nvoid loop() {}', 1, /kendini/, /itself/],
    ['quotes', inside('Serial.println("merhaba);'), 2, /sonundaki " işareti eksik/, /no " at its end/],
    ['library', '#include <Servoo.h>\nvoid setup() {}\nvoid loop() {}', 1, /bulunamadı|henüz yok/, /not found|not here yet/],
    ['three points', inside('int a = 3,5;'), 2, /./, /./],
    ['result of void', inside('int a = delay(5);'), 2, /değer vermiyor/, /gives nothing back/],
    ['value from void', 'void f() { return 5; }\nvoid setup() {}\nvoid loop() {}', 1, /void türünde/, /is void/],
    ['name as a function', inside('int led = 3; led(5);'), 2, /bir değişken/, /is a variable/],
    ['brackets', inside('unsigned long t = millis;'), 2, /parantezleri eksik/, /brackets are missing/],
  ];
  for (const [name, source, line, tr, en] of list)
    it(name, () => {
      const m = message(source);
      expect([m.line, m.tr, m.en]).toEqual([line, expect.stringMatching(tr), expect.stringMatching(en)]);
    });
});

describe('mistakes with classes and templates', () => {
  const uses = (top: string, code = '') => `${top}\nvoid setup() {\n${code}\n}\nvoid loop() {}`;
  const counter = 'class Counter { int n = 0; public: void up() { n++; } };';
  const animal = 'class Animal { public: virtual void say() = 0; };';
  const list: [name: string, source: string, line: number, tr: RegExp, en: RegExp][] = [
    ['private field', uses(counter, 'Counter c; c.n = 5;'), 3, /"n".*private.*public:/, /"n" is private in "Counter".*public:/],
    ['private field of the class below', uses(`${counter} class Loud : public Counter { public: int twice() { return n * 2; } };`), 1, /"n".*private/, /"n" is private/],
    ['private constructor', uses('class One { One() {} };', 'One a;'), 3, /"One\(\)".*private/, /"One\(\)" is private/],
    ['function that is not written', uses(animal, 'Animal a;'), 3, /"say" fonksiyonunun içi yazılmamış/, /its function "say" is not written/],
    ['override of nothing', uses(`${animal} class Cat : public Animal { void sya() override {} };`), 1, /böyle bir virtual "sya" yok/, /no such virtual "sya"/],
    ['function that the class does not name', uses(`${counter}\nvoid Counter::down() { n--; }`), 2, /böyle bir "down" yok/, /has no such "down"/],
    ['change in a const function', uses('struct A { int x; void go() const { x = 1; } };'), 1, /sonunda const yazıyor/, /ends with const/],
    ['change of a const object', uses('struct A { int x; };\nvoid go(const A &a) { a.x = 1; }'), 2, /"a" bir sabit/, /"a" is a constant/],
    ['copy that is forbidden', uses('struct A { A() {} A(const A &) = delete; };', 'A a; A b = a;'), 3, /= delete/, /= delete/],
    ['constructor of the class below', uses('struct A { A(int x) {} };\nstruct B : A { B() {} };'), 2, /Beklenen: A\(int x\)/, /Expected: A\(int x\)/],
    ['semicolon after a class', uses('struct A {\n  int x;\n}', 'A a;'), 3, /noktalı virgül/, /semicolon/],
    ['class without its owner', uses('struct A { struct Config { int x; }; };', 'Config c;'), 3, /"A::Config" mi demek istedin/, /Did you mean "A::Config"/],
    ['sign that the class does not have', uses('struct A { int x; };', 'A a, b; a = a + b;'), 3, /bir "A" nesnesi arasında çalışmaz/, /does not work between an object of "A"/],
    ['name without its namespace', uses('namespace motor { int speed; }', 'motor::sped = 1;'), 3, /"motor::speed" mi demek istedin/, /Did you mean "motor::speed"/],
    ['template without a type', uses('template <typename T> struct Box { T v; };', 'Box b;'), 3, /Box<int>/, /Box<int>/],
    ['template with two types for one', uses('template <typename T> T big(T a, T b) { return a > b ? a : b; }', 'big(1, 2.5);'), 3, /Kendin yaz: big<float>/, /Write it yourself: big<float>/],
    ['many values that differ in type', uses('template <typename T, typename... R> void put(T a, R... r) { put(r...); }', 'put(1, 2);'), 1, /"put"/, /"put"/],
    ['many values without a start', uses('template <typename... A> int sum(A... a) { return (a + ...); }', 'sum();'), 1, /Bir başlangıç yaz/, /Write a start/],
    ['template anew for some types', uses('template <typename T> struct Box { T v; };\ntemplate <typename T> struct Box<T*> { T *v; };'), 2, /bazı türler için/, /for some of its types/],
    ['static_assert', uses('static_assert(sizeof(int) == 9, "other board");'), 1, /other board/, /other board/],
    ['too many bits', uses('struct A { byte mode : 9; };'), 1, /bit sayısı/, /number of bits/],
    ['try', uses('', 'try { delay(1); } catch (int e) {}'), 3, /"try" gerçek kartta çalışır/, /"try" works on a real board/],
  ];
  for (const [name, source, line, tr, en] of list)
    it(name, () => {
      const m = message(source);
      expect([m.line, m.tr, m.en]).toEqual([line, expect.stringMatching(tr), expect.stringMatching(en)]);
    });
  it('lets friends in', () => {
    const { out, problem } = plain(uses('class A { int x = 4; friend class B; friend int peek(const A &); };\nclass B { public: int f() { A a; return a.x; } };\nint peek(const A &a) { return a.x + 1; }', 'Serial.begin(9600); B b; Serial.print(b.f()); Serial.print(peek(A()));'));
    expect(problem).toBeUndefined();
    expect(out).toBe('45');
  });
});

describe('hints for programs that run', () => {
  const hints = (source: string) => {
    const { warnings, notes } = plain(source, { ms: 50 });
    return [...warnings.map((w) => w.text.tr), ...notes].join('\n');
  };
  it('point at = in a condition', () => expect(hints(inside('int a = 0; if (a = 1) delay(1);'))).toMatch(/==/));
  it('point at a semicolon behind if', () => expect(hints(inside('int a = 0; if (a == 1); { delay(1); }'))).toMatch(/noktalı virgül/));
  it('point at whole numbers that are divided', () => expect(hints(inside('float a = 1 / 2; Serial.print(a);'))).toMatch(/1\.0 \/ 2/));
  it('point at numbers that do not fit', () => expect(hints(inside('long ms = 60 * 1000; Serial.print(ms);'))).toMatch(/60000.*sığmıyor.*L yaz/));
  it('point at a missing Serial.begin', () => expect(hints(inside('Serial.println("a");'))).toMatch(/begin/));
  it('point at a missing pinMode', () => expect(hints(inside('digitalWrite(5, HIGH);'))).toMatch(/mode 5/));
  it('point at a pin without PWM', () => expect(hints(inside('analogWrite(4, 100);'))).toMatch(/pwm 4/));
  it('are quiet when all is well', () => expect(hints(inside('pinMode(5, OUTPUT); analogWrite(5, 100); Serial.begin(9600); Serial.println(5 / 2); long ms = 60 * 1000L; byte b = 255; if (ms == 5) b = 1; Serial.print(b);'))).toBe(''));
});

describe('addresses', () => {
  it('that are only a number lead to no variable', () => expect(plain(inside('int *p = (int *)0x100; Serial.print(*p);')).problem?.text.en).toMatch(/only a number \(256\)/));
  it('that are empty point at nothing', () => expect(plain(inside('volatile int *p = (volatile int *)0; Serial.print(*p);')).problem?.text.en).toMatch(/nullptr/));
});
