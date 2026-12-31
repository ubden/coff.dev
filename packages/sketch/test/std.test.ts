import { describe, expect, it } from 'vitest';
import { AVR, compile, MACROS, WIDE } from '../src/index.ts';
import { STD } from '../src/libraries/std.ts';
import { LIBRARIES } from '../src/rig.ts';
import { plain } from './plain.ts';
import { Trial } from './show.ts';

const run = (head: string, code: string) => plain(`${head}\nvoid setup() { Serial.begin(115200);\n${code} }\nvoid loop() {}`, { wide: true, ms: 1500, libraries: STD });
const print = (head: string, code: string) => {
  const { out, problem } = run(head, code);
  expect(problem).toBeUndefined();
  return out.trimEnd().split('\n');
};
/** What the compiler says, for one family of chips. */
const said = (source: string, family = 'esp32') => {
  try {
    return compile(source, { sizes: family === 'avr' ? AVR : WIDE, family, libraries: LIBRARIES, macros: MACROS, names: { A0: 14 } } as Parameters<typeof compile>[1]).warnings.map((w) => `${w.line}: ${w.text.en}`);
  } catch (e) {
    const { problem } = e as { problem?: { line: number; text: { en: string } } };
    if (!problem) throw e;
    return `${problem.line}: ${problem.text.en}`;
  }
};
const sketch = (head: string, code: string) => `${head}\nvoid setup() {\n${code} }\nvoid loop() {}`;

it('knows that the compiler of an AVR takes no list in braces in a loop', () => {
  const loop = sketch('', 'for (int x : {1, 2, 3}) delay(x);');
  expect(said(loop)).toEqual([]);
  expect(said(loop, 'avr')).toContain('Put it into an array first');
  expect(said(sketch('int list[] = {1, 2, 3};', 'for (int x : list) delay(x);'), 'avr')).toEqual([]);
});

describe('mistakes with containers are shown in the line of the program', () => {
  const problem = (head: string, code: string) => {
    const p = run(head, code).problem;
    return p && `${p.line}: ${p.text.en}`;
  };
  it('a place that is not there', () => expect(problem('#include <vector>', 'std::vector<int> v = {1, 2};\nSerial.println(v[2]);')).toBe('4: Outside of the list: it has 2 items and number 2 was asked for. Counting starts at 0, the last item is 1.'));
  it('an empty list', () => {
    expect(problem('#include <vector>', 'std::vector<int> v;\nSerial.println(v.back());')).toMatch(/^4: The list is empty/);
    expect(problem('#include <vector>', 'std::vector<int> v;\nv.pop_back();')).toMatch(/^4: The list is empty/);
  });
  it('a key that nobody stored', () => expect(problem('#include <map>', 'std::map<int, int> m;\nSerial.println(m.at(3));')).toMatch(/^4: Nothing is stored under this key/));
  it('an empty optional', () => expect(problem('#include <optional>', 'std::optional<int> o;\nSerial.println(*o);')).toMatch(/^4: This std::optional is empty/));
  it('a pointer that owns nothing', () => expect(problem('#include <memory>', 'std::unique_ptr<int> p;\nSerial.println(*p);')).toBe('4: This address points at nothing (nullptr).'));
});

describe('the compiler explains', () => {
  it('what sort() needs of a class', () => {
    const wanted = /^4: An object of "P" and an object of "P" cannot be compared\. Write bool operator<\(const P& other\) const/;
    expect(said(sketch('#include <vector>\nstruct P { int x; };', 'std::vector<P> v; std::sort(v.begin(), v.end());'))).toMatch(wanted);
    expect(said(sketch('#include <map>\nstruct P { int x; };', 'std::map<P, int> m; m[P{1}] = 2;'))).toMatch(wanted);
  });
  it('that a unique_ptr has one owner', () => expect(said(sketch('#include <memory>', 'std::unique_ptr<int> p(new int(3)); auto q = p;'))).toMatch(/^3: "std::unique_ptr<int>" cannot be used here/));
  it('which header is missing, and goes on', () => {
    expect(said(sketch('', 'std::vector<int> v = {2, 1}; std::sort(v.begin(), v.end());'))).toEqual(['3: Write #include <vector> at the top: "vector" comes from there.']);
    expect(said(sketch('#include <vector>', 'std::vector<int> v = {2, 1}; std::sort(v.begin(), v.end());'))).toEqual([]);
    expect(said(sketch('', 'Serial.println(std::max(1, 2));'))).toEqual([]);
  });
  it('that the small boards come without them', () => {
    const wanted = /The compiler for this board comes without "vector" of the C\+\+ library/;
    expect(said(sketch('#include <vector>', ''), 'avr')).toMatch(wanted);
    expect(said(sketch('', 'std::vector<int> v;'), 'avr')).toMatch(wanted);
    expect(said(sketch('#include <cmath>', ''), 'avr')).toBe('1: This board has no library "cmath". Write "math.h" instead.');
  });
  it('what is still missing, by its name', () => expect(said(sketch('', 'std::regex r;'))).toBe('3: "std::regex" works on a real board but not here yet.'));
});

describe('names of the C++ library', () => {
  it('work without std:: after "using namespace std"', () =>
    expect(print('#include <vector>\n#include <map>\nusing namespace std;', 'vector<int> v = {1, 2}; string s = "a"; s += "b"; std::map<int, int> m; m[1] = 5; Serial.println(v[1]); Serial.println(s.c_str()); Serial.println(max(3, 4)); Serial.println(m[1]);')).toEqual(['2', 'ab', '4', '5']));
  it('leave variables with the same names alone', () => expect(print('using namespace std;', 'int list = 3; Serial.println(list < 4); Serial.println(map(5, 0, 10, 0, 100));')).toEqual(['1', '50']));
  it('has values for several tasks', () => expect(print('#include <atomic>\nstd::atomic<int> n{0};', 'n++; n += 3; int x = n; Serial.println(x); Serial.println(n.load()); Serial.println(n.exchange(1));')).toEqual(['4', '4', '4']));
});

describe('limits of the numbers', () => {
  it('follow the size of int', () => {
    const code = 'void setup() { Serial.begin(9600); Serial.println(INT_MAX); Serial.println(INT_MIN); Serial.println(UINT_MAX); Serial.println(UINT8_MAX); }\nvoid loop() {}';
    expect(plain(code).out.split('\n').slice(0, 4)).toEqual(['32767', '-32768', '65535', '255']);
    expect(plain(code, { wide: true }).out.split('\n').slice(0, 4)).toEqual(['2147483647', '-2147483648', '4294967295', '255']);
  });
  it('help to look for the smallest value', () => expect(print('', 'float low = FLT_MAX; for (float x : {3.5, 1.25, 9.0}) if (x < low) low = x; Serial.println(low);')).toEqual(['1.25']));
});

describe('lambdas with auto', () => {
  it('take what they are given and what stands around them', () => expect(print('', 'int limit = 3; auto over = [&](auto x) { return x > limit; }; Serial.println(over(4)); limit = 5; Serial.println(over(4)); auto sum = [](auto a, auto b) { return a + b; }; Serial.println(sum(1.5, 2));')).toEqual(['1', '0', '3.50']));
  it('say when a second type comes along', () => expect(said(sketch('', 'auto twice = [](auto x) { return x * 2; }; twice(2);\ntwice(1.5);'))).toMatch(/^4: The value "auto x" of this function was int in its first call and is double here/));
});

it('a list of steps runs LEDs on an ESP32', () => {
  const t = new Trial({ u: 'espressif/esp32-devkitc-v4' }, [], `#include <vector>
#include <functional>
struct Step { int pin; int ms; };
std::vector<Step> steps = {{2, 20}, {4, 10}};
std::vector<std::function<void()>> after;
void setup() {
  Serial.begin(115200);
  for (const auto &[pin, ms] : steps) pinMode(pin, OUTPUT);
  after.push_back([] { Serial.println("done"); });
}
void loop() {
  for (const auto &s : steps) { digitalWrite(s.pin, HIGH); delay(s.ms); digitalWrite(s.pin, LOW); }
  for (auto &f : after) f();
}`).run(0.1);
  expect(t.text.split('\n').filter((l) => l.startsWith('done')).length).toBe(3);
});
