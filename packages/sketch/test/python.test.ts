import { Bench } from '@coff/project';
import type { Item } from '@coff/catalog';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { build as desk, load } from '../../project/test/desk.ts';
import { Ear, fromBytes, Net, type Bus, type Chip, type World } from '../src/index.ts';
import { build, Rig } from '../src/rig.ts';
import { call, wait } from '../src/python/later.ts';
import { field, int, kind, MISSING, register, text } from '../src/python/native.ts';
import { diskAt, PYTHON_KEYWORDS, readPython, speaksPython, wordsForPython } from '../src/python/index.ts';
import type { Runner } from '../src/python/runner.ts';
import { Instance, raise, Tuple, VALUE_ERROR, type Class, type Value } from '../src/python/value.ts';
import { SketchError } from '../src/problem.ts';

const PICO = 'raspberry-pi/pico';
const ESP32 = 'espressif/esp32-devkitc-v4';

interface Options {
  ms?: number;
  family?: string;
  model?: string;
  net?: Net;
  input?: string;
}

/** A board without a circuit that has a program and has not started yet. */
function board(source: string, { family = 'rp2040', model = family, net = new Net(), input = '' }: Options = {}) {
  let out = '';
  let n = 1;
  const notes: string[] = [];
  const chip = { kind: 'fast', family, model, pins: new Map(), volts: 3.3, adcBits: 12, adcVolts: 3.3, lines: {}, uarts: [] } as unknown as Chip;
  const bus: Bus = { send: () => 2, ask: () => undefined, swap: (_lines, bytes) => Array.from(bytes, () => 255), at: () => [], wired: () => false, listen: (_pin, baud, room) => new Ear(baud, room, () => 0), leave: () => undefined, say: () => undefined };
  const world: World = { uid: 'u', chip, bus, net, talks: [], sync: () => undefined, drive: () => undefined, level: () => 0, volts: () => undefined, print: (b) => void (out += b), inbox: Array.from(new TextEncoder().encode(input)), chance: () => (n = (n * 48271) % 2147483647) / 2147483647, note: (key) => void notes.push(key), touched: () => false, restart: () => undefined };
  const program = readPython(source, chip);
  const engine = program.start(world);
  return { program, engine, world, notes, get raw() { return out; }, get out() { return fromBytes(out).replace(/\r/g, ''); }, get values() { return Object.fromEntries(program.values(engine).map((v) => [v.name, v.value])); } };
}

/** Runs a program for a while in small steps, as the app does. */
function run(source: string, options: Options = {}) {
  const b = board(source, options);
  const end = (options.ms ?? 1000) * 1000;
  for (let t = 1000; t <= end && !b.engine.problem; t += 1000) b.engine.run(t);
  return b;
}

/** What a program prints. The prompt that comes after the last line is left out. */
function prints(source: string, options: Options = {}): string[] {
  const b = run(source, options);
  if (b.engine.problem) throw new Error(`${b.engine.problem.line}: ${b.engine.problem.text.en}\n${b.out}`);
  return b.out.replace(/>>> $/, '').trimEnd().split('\n');
}

/** What is wrong with a program that cannot be read. */
function mistake(source: string): { at: [number, number]; tr: string; en: string } {
  try {
    readPython(source, board('').world.chip);
  } catch (e) {
    if (e instanceof SketchError) return { at: [e.problem.line, e.problem.col], tr: e.problem.text.tr, en: e.problem.text.en };
    throw e;
  }
  throw new Error(`nothing is wrong with ${source}`);
}

/** The last line of the traceback, the line of the program, and the sentences for people. */
function fails(source: string, options: Options = {}): { last: string; line: number; tr: string; en: string; out: string } {
  const b = run(source, options);
  const { problem } = b.engine;
  if (!problem) throw new Error(`it goes well: ${b.out}`);
  return { last: b.out.trimEnd().split('\n').at(-1)!, line: problem.line, tr: problem.text.tr, en: problem.text.en, out: b.out };
}

describe('the language of MicroPython', () => {
  it('works with numbers of any size', () => {
    expect(prints(`
print(2 ** 100, -7 // 2, -7 % 3, 7 // -2, divmod(-7, 2), 1 << 40, ~5, 0xff ^ 0x0f)
print(5 / 2, 10 ** 20 % 7, 2 ** -1, 2 ** 3 ** 2, -2 ** 2, 7.5 // 2, 1_000_000)
x = 9007199254740991
x += 2
print(x, x * x, int("ff", 16), int("-42"), int(3.9), hex(255), bin(5), oct(8))
print(True + 1, 1 == 1.0, 3 < 5 < 4, not 0, 1 and 2, 0 or "a", None is None)
`)).toEqual([
      '1267650600228229401496703205376 -4 2 -4 (-4, 1) 1099511627776 -6 240',
      '2.5 2 0.5 512 -4 3.0 1000000',
      '9007199254740993 81129638414606699710187514626049 255 -42 3 0xff 0b101 0o10',
      '2 True False True 2 a True',
    ]);
  });

  it('prints floats with the digits that 32 bits give', () => {
    expect(prints('print(1 / 3, 0.1 + 0.2, 3.14159265, 100000.0, 1e10, 12345678.0, 1e-5, -0.0, 25.0, float("inf"), float("nan"))')).toEqual(['0.3333333 0.3 3.141593 100000.0 1e+10 1.234568e+07 1e-05 -0.0 25.0 inf nan']);
    // The next number a float of this size can hold is 2 further on.
    expect(prints('x = 16777216.0\nx += 1\nprint(int(x))')).toEqual(['16777216']);
  });

  it('has texts with their methods and formats', () => {
    expect(prints(`
s = "Merhaba Şule"
print(len(s), s[0], s[-1], s[0:7], s[8:], s * 2, "Ş" in s, s.lower(), s.upper(), s.find("a"), s.replace("a", "e"))
print("a,b,,c".split(","), " x ".strip() + "|", "-".join(["1", "2"]), "abc".startswith("ab"), "a b  c".split(), "x=1".partition("="))
print("%5.2f|%-4d|%04d|%x|%s|%r|%%" % (3.14159, 42, 7, 255, "a", "b"))
print("{:>5}|{:<5}|{:^5}|{:07.3f}|{:,}|{:+d}|{}|{n}".format("a", "b", "c", 3.14159, 1234567, 5, [1], n=2))
t = 21.456
print(f"{t:.1f} C {'warm' if t > 20 else 'cold'} {t!r:>10} {{}} {5:03d} {len(s)}")
print('''two
lines''', "tab\\tx", r"raw\\n", "a" "b", b"\\x01ab", "ş".encode(), b"\\xc5\\x9f".decode(), ord("ş"), chr(351))
`)).toEqual([
      '12 M e Merhaba Şule Merhaba ŞuleMerhaba Şule True merhaba Şule MERHABA ŞULE 4 Merhebe Şule',
      "['a', 'b', '', 'c'] x| 1-2 True ['a', 'b', 'c'] ('x', '=', '1')",
      " 3.14|42  |0007|ff|a|'b'|%",
      '    a|b    |  c  |003.142|1,234,567|+5|[1]|2',
      '21.5 C warm     21.456 {} 005 12',
      'two',
      "lines tab\tx raw\\n ab b'\\x01ab' b'\\xc5\\x9f' ş 351 ş",
    ]);
  });

  it('has lists, tuples, dictionaries and sets', () => {
    expect(prints(`
a = [3, 1, 2]
a.append(5); a.insert(0, 9); a.extend((7, 8)); a.remove(1)
print(str(a), a.pop(), a[1:3], a[::-1], a.index(5), sorted(a), sorted(a, key=lambda v: -v), sum(a), min(a), max(a))
a[1:3] = [0]; del a[0]
print(a, [0] * 3, [1, 2] + [3], 3 in [1, 2], [1, [2]] == [1, [2]], (1, 2) < (1, 3))
d = {"a": 1, "b": 2}
d["c"] = 3; d.update(a=5)
print(str(d), d.get("z", 0), "b" in d, d.pop("b"), list(d.items()), len(d), list(d.keys()), d.setdefault("q", []))
s = {1, 2, 2}; s.add(3); s.discard(1)
print(sorted(s), sorted(s | {9}), s & {2}, frozenset([1]) == {1}, {1: "a"}[True])
first, *rest = range(4); (x, y), z = (1, 2), 3
print(first, rest, x, y, z, [*rest, *"ab"], {**d, "e": 1}["e"])
print([i * j for i in range(3) for j in range(3) if i != j], {k: v for k, v in zip("ab", [1, 2])}, {n % 2 for n in range(4)}, list(enumerate("ab", 1)))
b = bytearray(3); b[0] = 255; m = memoryview(b); m[1] = 7
print(b, bytes([65, 66]), list(b"ab"), any([0, 1]), all([]), list(map(str, [1, 2])), list(filter(None, [0, 3])), list(reversed([1, 2])))
`)).toEqual([
      '[9, 3, 2, 5, 7, 8] 8 [3, 2] [7, 5, 2, 3, 9] 3 [2, 3, 5, 7, 9] [9, 7, 5, 3, 2] 26 2 9',
      '[0, 5, 7] [0, 0, 0] [1, 2, 3] False True True',
      "{'a': 5, 'b': 2, 'c': 3} 0 True 2 [('a', 5), ('c', 3)] 2 ['a', 'c'] []",
      '[2, 3] [2, 3, 9] {2} True a',
      "0 [1, 2, 3] 1 2 3 [1, 2, 3, 'a', 'b'] 1",
      "[0, 0, 0, 2, 0, 2] {'a': 1, 'b': 2} {0, 1} [(1, 'a'), (2, 'b')]",
      "bytearray(b'\\xff\\x07\\x00') b'AB' [97, 98] True True ['1', '2'] [3] [2, 1]",
    ]);
  });

  it('has functions with all kinds of parameters, closures and decorators', () => {
    expect(prints(`
def f(a, b=2, *rest, c=3, **more):
    return a, b, rest, c, more
print(f(1), f(1, 5, 6, 7, c=8, d=9), f(*[1, 2, 3], **{"c": 4}))
def counter():
    n = 0
    def up(by=1):
        nonlocal n
        n += by
        return n
    return up
c = counter(); c(); print(c(5))
total = 0
def add(x):
    global total
    total += x
add(3); add(4); print(total)
def twice(f):
    def inner(*a, **k):
        return f(f(*a, **k))
    return inner
@twice
def plus(x): return x + 1
print(plus(1), (lambda x, y=2: x * y)(4), [g(10) for g in [lambda x, i=i: x + i for i in range(3)]])
if (n := len("abc")) > 2: print("walrus", n)
`)).toEqual(['(1, 2, (), 3, {}) (1, 5, (6, 7), 8, {\'d\': 9}) (1, 2, (3,), 4, {})', '6', '7', '3 8 [10, 11, 12]', 'walrus 3']);
  });

  it('has classes that inherit, properties and special methods', () => {
    expect(prints(`
class Animal:
    count = 0
    def __init__(self, name):
        self.name = name
        Animal.count += 1
    def say(self): return self.name + ": " + self.sound()
    def sound(self): return "?"
    @property
    def size(self): return self._size
    @size.setter
    def size(self, v): self._size = v * 2
    @staticmethod
    def two(): return 2
    @classmethod
    def make(cls): return cls("new")
    def __str__(self): return "<" + self.name + ">"
class Dog(Animal):
    def __init__(self, name):
        super().__init__(name)
    def sound(self): return "hav"
    def __repr__(self): return "Dog(%r)" % self.name
d = Dog("Karabaş"); d.size = 3
print(d.say(), d.size, Animal("x").say(), Animal.count, Dog.make(), [d], Dog.two(), isinstance(d, Animal), issubclass(Dog, Animal), type(d).__name__)
class V:
    def __init__(self, x): self.x = x
    def __add__(self, o): return V(self.x + o.x)
    def __eq__(self, o): return self.x == o.x
    def __lt__(self, o): return self.x < o.x
    def __len__(self): return self.x
    def __getitem__(self, i): return self.x * i
    def __setitem__(self, i, v): self.x = v
    def __contains__(self, v): return v == self.x
    def __call__(self, a): return a + self.x
    def __iter__(self):
        yield self.x
        yield 0
    def __repr__(self): return "V%d" % self.x
v = V(2)
v[0] = 4
print(v + V(1), v == V(4), v != V(4), sorted([V(3), V(1)]), len(v), v[3], 4 in v, v(1), list(v), bool(V(0)))
`)).toEqual(["Karabaş: hav 6 x: ? 2 <new> [Dog('Karabaş')] 2 True True Dog", 'V5 True False [V1, V3] 4 12 True 5 [4, 0] False']);
  });

  it('catches exceptions and tidies up', () => {
    expect(prints(`
def f(n):
    for i in range(3):
        try:
            if i == n: continue
            10 / i
        except ZeroDivisionError as e:
            print("zero", e)
        else:
            print("fine", i)
        finally:
            print("end", i)
    return "done"
print(f(1))
class Low(Exception):
    pass
try:
    try:
        {}["x"]
    except KeyError as e:
        raise Low("battery") from e
except (ValueError, Low) as e:
    print(type(e).__name__, e, e.args, repr(e))
class Door:
    def __enter__(self): print("open"); return self
    def __exit__(self, kind, value, trace): print("shut", kind is ValueError); return True
with Door() as d:
    raise ValueError("x")
def g():
    try:
        return "back"
    finally:
        print("last")
print(g())
`)).toEqual(['zero divide by zero', 'end 0', 'end 1', 'fine 2', 'end 2', 'done', "Low battery ('battery',) Low('battery',)", 'open', 'shut True', 'last', 'back']);
  });

  it('has generators that take values and hand on others', () => {
    expect(prints(`
def inner():
    got = yield 1
    print("got", got)
    return "end"
def outer():
    r = yield from inner()
    print(r)
    yield 2
g = outer()
print(next(g), g.send("a"), next(g, "nothing"), sum(x * x for x in range(4)))
def forever():
    try:
        while True: yield 5
    finally:
        print("closed")
f = forever(); next(f); f.close()
`)).toEqual(['got a', 'end', '1 2 nothing 14', 'closed']);
  });

  it('runs code from texts', () => {
    expect(prints('exec("a = 5\\nprint(a + 1)")\nprint(eval("a * 2"), eval("x + 1", {"x": 1}))')).toEqual(['6', '10 2']);
  });
});

describe('modules of MicroPython', () => {
  it('works on two things at a time', () => {
    const source = (end: string) => `
import _thread, time
lock = _thread.allocate_lock()
count = 0
def work(name, times):
    global count
    for i in range(times):
        with lock:
            before = count
            time.sleep_ms(1)
            count = before + 1
    print(name, time.ticks_ms() // 10)
_thread.start_new_thread(work, ('second', 50))
work('first', 50)
time.sleep_ms(50)
print(count, lock.locked(), lock.acquire(0), lock.acquire(0))
${end}`;
    // One after the other: the lock lets only one of them in.
    expect(prints(source('')).slice(-1)).toEqual(['100 False True False']);
    const broken = run(source('def bad(): print(1 / 0)\n_thread.start_new_thread(bad, ())\ntime.sleep_ms(9)\nprint("goes on")'));
    expect(broken.out).toMatch(/Unhandled exception in thread started by <function bad at 0x\w+>\nTraceback[^]*divide by zero\ngoes on/);
    expect(broken.notes).toEqual(['thread']);
    const more = 'def long():\n    while True: time.sleep(1)\n_thread.start_new_thread(long, ())\n';
    expect(fails(source(`${more}_thread.start_new_thread(long, ())`)).last).toBe('OSError: core1 in use');
    expect(fails(source(more + more.split('\n')[2]!.replace('()', '5')), { family: 'esp32' }).en).toContain('(5,)');
    expect(fails('import _thread', { family: 'esp8266' }).en).toContain('Raspberry Pi Pico, ESP32');
  });

  it('steps through one of two threads', () => {
    const b = board('import _thread, time\ndef f():\n    while True:\n        time.sleep_ms(1)\n_thread.start_new_thread(f, ())\na = 1\nb = 2\nc = 3');
    b.engine.stops = new Set([6]);
    b.engine.run(50_000);
    expect([b.engine.halted, b.engine.line]).toEqual([true, 6]);
    b.engine.goOn(true);
    b.engine.run(50_000);
    expect(b.engine.line).toBe(7);
  });

  it('knows asyncio with names, waits as tasks, and const without an import', () => {
    expect(prints(`
import asyncio
BLINK = const(100)
done = asyncio.Event(); lock = asyncio.Lock()
async def later():
    await asyncio.sleep_ms(BLINK); done.set()
async def main():
    asyncio.create_task(later())
    try: await asyncio.wait_for(done.wait(), timeout=0.05)
    except asyncio.TimeoutError: print('late')
    print(await asyncio.gather(done.wait(), lock.acquire()))
asyncio.run(main())
print(isinstance(True, int), isinstance(True, bool), True + 1)
print(b'{0:3.1f},'.format(21.46))`)).toEqual(['late', '[True, True]', 'False True 2', "b'21.5,'"]);
    expect(fails('import asyncio\nasync def main(): await asyncio.gather(asyncio.sleep(1))\nasyncio.run(main())').en).toContain('async def');
  });

  it('measures time and waits', () => {
    const lines = prints(`
import time, utime
a = time.ticks_ms(); time.sleep(0.25); print(time.ticks_diff(time.ticks_ms(), a))
a = time.ticks_us(); time.sleep_us(300); print(290 < time.ticks_diff(time.ticks_us(), a) < 400)
print(time.ticks_diff(5, time.ticks_add(5, -10)), time.localtime()[:3], time.gmtime(0)[:3], time.mktime((2026, 1, 2, 3, 4, 5, 0, 0)), utime.sleep_ms(1))
`);
    expect(lines).toEqual(['250', 'True', '10 (2021, 1, 1) (1970, 1, 1) 1767323045 None']);
    // ESP boards count from the year 2000.
    expect(prints('import time\nprint(time.localtime()[:3], time.time())', { family: 'esp32' })).toEqual(['(2000, 1, 1) 0']);
  });

  it('has math, random, json, struct, re, binascii, array and collections', () => {
    expect(prints(`
import math, random, json, struct, re, binascii, array
from collections import namedtuple, OrderedDict, deque
print(math.sqrt(2), math.floor(-1.5), math.ceil(1.2), math.degrees(math.pi), math.atan2(1, 1))
random.seed(4); a = [random.randint(1, 6) for i in range(20)]; random.seed(4)
print(a == [random.randint(1, 6) for i in range(20)], min(a) >= 1, max(a) <= 6, random.choice("a"), 0 <= random.random() < 1)
print(json.dumps({"t": [1, 2.5, None, True, "ş"]}), json.loads('{"x": [1, -2.5e3, null, "\\\\u015f"]}'))
print(struct.pack("<HbI", 500, -3, 70000), struct.unpack(">Hh", b"\\x01\\x02\\xff\\xfe"), struct.calcsize("<Bf"))
m = re.match(r"(\\w+)=(\\d+)", "temp=25C"); print(m.group(1), int(m.group(2)), re.sub("[aeiou]", "*", "merhaba"), re.match("x", "y"))
print(binascii.hexlify(b"\\x01\\xff"), binascii.b2a_base64(b"hi"))
print(array.array("h", [1, -2]), namedtuple("P", "x y")(1, 2), OrderedDict([("z", 1)]))
q = deque((), 2); q.append(1); q.append(2); q.append(3); print(q.popleft(), len(q))
`)).toEqual([
      '1.414214 -2 2 180.0 0.7853982', 'True True True a True', "{\"t\": [1, 2.5, null, true, \"ş\"]} {'x': [1, -2500.0, None, 'ş']}",
      "b'\\xf4\\x01\\xfdp\\x11\\x01\\x00' (258, -2) 5", 'temp 25 m*rh*b* None', "b'01ff' b'aGk=\\n'", "array('h', [1, -2]) P(x=1, y=2) OrderedDict({'z': 1})", '2 1',
    ]);
  });

  it('knows the board', () => {
    expect(prints('import sys, os\nprint(sys.platform, sys.implementation[0], os.uname().machine)')).toEqual(['rp2 micropython Raspberry Pi Pico with RP2040']);
    expect(prints('import sys\nprint(sys.platform)', { family: 'esp8266' })).toEqual(['esp8266']);
    const [before, less, after] = prints('import gc\ngc.collect()\na = gc.mem_free()\nx = bytearray(50000)\nb = gc.mem_free()\nx = None\ngc.collect()\nprint(a)\nprint(b)\nprint(gc.mem_free())').map(Number) as [number, number, number];
    expect(before).toBeGreaterThan(150_000);
    expect(before).toBeLessThan(192_064);
    expect(before - less).toBeGreaterThanOrEqual(50_000);
    expect(after).toBeGreaterThan(before - 500);
  });

  it('keeps files over a reset, a new program and in the hands of the app', () => {
    const net = new Net();
    expect(prints(`
import os
with open("diary.txt", "w") as f:
    f.write("one\\n")
with open("diary.txt", "a") as f:
    print(f.write("iki ş\\n"))
os.mkdir("data")
with open("data/b.bin", "wb") as f: f.write(bytes([1, 2]))
for line in open("diary.txt"): print(repr(line))
print(os.listdir(), os.listdir("data"), os.stat("diary.txt")[6])
os.rename("diary.txt", "log.txt")
try: open("diary.txt")
except OSError as e: print(e)
`, { net })).toEqual(['6', "'one\\n'", "'iki ş\\n'", "['data', 'diary.txt', 'main.py'] ['b.bin'] 11", '[Errno 2] ENOENT']);
    expect(prints('import os\nprint(open("log.txt").read(), open("data/b.bin", "rb").read())\nos.remove("log.txt")\nprint(os.listdir())', { net })).toEqual(['one', 'iki ş', " b'\\x01\\x02'", "['data', 'main.py']"]);
    expect(diskAt(net, 'u')?.list().map((f) => f.name)).toEqual(['data/b.bin', 'main.py']);
    // Another board has files of its own.
    expect(diskAt(net, 'v')).toBeUndefined();
  });

  it('imports files that the program has written', () => {
    expect(prints('with open("tools.py", "w") as f:\n    f.write("SIZE = 3\\ndef twice(x):\\n    return x * 2\\n")\nimport tools\nfrom tools import twice as t\nprint(tools.SIZE, t(4), tools.__name__)')).toEqual(['3 8 tools']);
  });

  it('runs tasks side by side with asyncio', () => {
    expect(prints(`
import asyncio, time
async def blink(name, ms, times):
    for i in range(times):
        print(name, i, time.ticks_ms() // 10 * 10)
        await asyncio.sleep_ms(ms)
    return name
async def main():
    t = asyncio.create_task(blink("a", 100, 3))
    print(await asyncio.gather(blink("b", 50, 2), blink("c", 170, 1)))
    print(await t)
    try:
        await asyncio.wait_for(blink("d", 500, 5), 0.1)
    except asyncio.TimeoutError:
        print("too late")
    e = asyncio.Event()
    async def ring():
        await e.wait()
        print("rings")
    r = asyncio.create_task(ring())
    await asyncio.sleep_ms(1)
    e.set()
    await r
    return 7
print(asyncio.run(main()))
`)).toEqual(['a 0 0', 'b 0 0', 'c 0 0', 'b 1 50', 'a 1 100', "['b', 'c']", 'a 2 200', 'a', 'd 0 300', 'too late', 'rings', '7']);
  });
});

describe('the serial line', () => {
  it('ends lines with \\r\\n and shows the prompt after the last one', () => {
    const b = run('print("a", 1, sep="-", end="!\\n")\nprint("ş")');
    expect(b.raw).toBe('a-1!\r\n\xc5\x9f\r\n>>> ');
    expect(b.engine.problem).toBeUndefined();
  });

  it('waits at input() and echoes what comes', () => {
    const b = run('name = input("Name? ")\nprint("Hi", name)\nn = int(input())\nprint(n + 1)', { ms: 50 });
    expect(b.out).toBe('Name? ');
    b.world.inbox.push(...new TextEncoder().encode('Ada\n'));
    b.engine.run(100_000);
    expect(b.out).toBe('Name? Ada\nHi Ada\n');
    b.world.inbox.push(...new TextEncoder().encode('41\n'));
    b.engine.run(150_000);
    expect(b.out).toBe('Name? Ada\nHi Ada\n41\n42\n>>> ');
  });

  it('works through lines that are typed at the prompt', () => {
    const b = run('x = 5', { ms: 10 });
    b.world.inbox.push(...new TextEncoder().encode('x + 1\nprint(x)\nfor i in range(2):\n  print(i)\n\ny\n'));
    b.engine.run(200_000);
    expect(b.out).toContain('>>> x + 1\n6\n>>> print(x)\n5\n');
    expect(b.out).toContain('0\n1\n');
    expect(b.out).toContain("NameError: name 'y' isn't defined");
    // A mistake at the prompt does not end anything.
    expect(b.out.endsWith('>>> ')).toBe(true);
    expect(b.engine.problem).toBeUndefined();
  });

  it('asks without waiting', () => {
    const b = run('import select, sys\np = select.poll(); p.register(sys.stdin, select.POLLIN)\nn = 0\nwhile not p.poll(10): n += 1\nprint(n > 3, sys.stdin.readline())', { ms: 60 });
    expect(b.out).toBe('');
    b.world.inbox.push(...new TextEncoder().encode('go\n'));
    b.engine.run(100_000);
    expect(b.out).toContain('True go\n');
  });
});

describe('mistakes that are found while reading', () => {
  it.each([
    ['if x == 5\n    pass', [1, 10], 'iki nokta', 'colon'],
    ['if x = 5:\n    pass', [1, 6], 'iki tane yaz: ==', 'write two: =='],
    ['while True:\nprint(1)', [2, 1], 'içeriden başlamalı', 'start further in'],
    ['x = 1\n    y = 2', [2, 1], 'fazla içeride', 'too far in'],
    ['def f():\n    a = 1\n   b = 2', [3, 1], 'hiçbirine uymuyor', 'fits none'],
    ['if True:\n\tx = 1\n        y = 2', [3, 1], 'karışmış', 'mixed'],
    ['print("a', [1, 7], 'eksik', 'never closed'],
    ['x = [1, 2\ny = 3', [1, 5], 'için bir ] eksik', 'a ] is missing'],
    ['print(1))', [1, 9], 'hiç açılmamış', 'never opened'],
    ['print "a"', [1, 7], 'parantez', 'brackets'],
    ['x++', [1, 2], '+= 1', '+= 1'],
    ['if a && b:\n    pass', [1, 6], '"and"', '"and"'],
    ['int x = 5', [1, 1], 'türü yazılmaz', 'does not write the kind'],
    ['void setup() {\n}', [1, 1], 'Arduino', 'Arduino'],
    ['else:\n    pass', [1, 1], 'hiçbir "if"', 'no "if"'],
    ['return 5', [1, 1], 'fonksiyon', 'function'],
    ['print(“hi”)', [1, 7], 'süslü', 'curly'],
    ['// note', [1, 1], '#', '#'],
    ['5 = x', [1, 1], 'yer değiştirmeli', 'change places'],
    ['f(a=1, 2)', [1, 8], 'sonda', 'at the end'],
    ['While True:\n    pass', [1, 1], '"While" değil "while"', 'not "While" but "while"'],
    ['x = 1\nif x > 0:\n    pass\nElse:\n    pass', [4, 1], '"else"', '"else"'],
    ['if x > 1 AND x < 5: pass', [1, 10], '"and"', '"and"'],
    ['f"{x"', [1, 3], 'kapanmamış', 'never closes'],
  ] as [string, [number, number], string, string][])('%j', (source, at, tr, en) => {
    const m = mistake(source);
    expect(m.at).toEqual(at);
    expect(m.tr).toContain(tr);
    expect(m.en).toContain(en);
  });

  it('allows Turkish letters in names', () => {
    expect(prints('şeker_sayısı = 3\nprint(şeker_sayısı)')).toEqual(['3']);
  });

  it('warns about names nobody has given a value', () => {
    const { warnings } = board('import time\ntime.sleep(1)\nprnt("a")\ndelay(5)\nsleep(1)').program;
    expect(warnings.map((w) => [w.line, w.text.en])).toEqual([
      [3, 'The name prnt is not known. Did you mean print?'],
      [4, 'The name delay is not known. Python writes it like this: time.sleep_ms(500)'],
      [5, 'sleep is not known. This line is missing at the top of the program: from time import sleep'],
    ]);
  });

  it('warns when a function runs at once instead of later', () => {
    const { warnings } = board('from machine import Pin, Timer\ndef go(t=None): print("go")\ndef maker():\n    return go\np = Pin(4, Pin.IN)\np.irq(go(), Pin.IRQ_FALLING)\np.irq(handler=go())\np.irq(handler=maker(), trigger=Pin.IRQ_FALLING)\np.irq(go)\nTimer(period=100, callback=go())\nclass A: pass\nA.when_pressed = go()\nA.when_pressed = maker()').program;
    expect(warnings.map((w) => [w.line, w.text.en.split(': ')[1]])).toEqual([[6, 'irq(go, ...)'], [7, 'handler=go'], [10, 'callback=go'], [12, 'when_pressed = go']]);
  });

  it('leaves the words of the small processors of the Pico alone', () => {
    expect(board('import rp2\n@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)\ndef blink():\n    wrap_target()\n    set(pins, 1) [31]\n    nop()\n    wrap()').program.warnings).toEqual([]);
  });

  it('knows the drivers that a real board needs as a file', () => {
    expect(board('from mfrc522 import MFRC522').program.warnings[0]!.text.en).toBe('The module mfrc522 does not come with Coff. On a real board it has to be put there first as well. If you have its file, add it to the libraries.');
  });
});

describe('exceptions that nobody catches', () => {
  it('says so when the brackets of a function are missing', () => {
    expect(run('def value(): return 0\nif value == 0: print("a")').notes).toEqual(['brackets value']);
    expect(run('def value(): return 0\nif value() == 0: print("a")\nprint(value is None)').notes).toEqual([]);
  });

  it('shows the traceback of the board and a sentence with the line', () => {
    const f = fails('def half(x):\n    return x / 0\n\nprint("a")\nhalf(4)\nprint("b")');
    expect(f.out).toBe('a\nTraceback (most recent call last):\n  File "main.py", line 5, in <module>\n  File "main.py", line 2, in half\nZeroDivisionError: divide by zero\n');
    expect([f.line, f.tr, f.en]).toEqual([2, 'Bir sayı sıfıra bölünemez.', 'A number cannot be divided by zero.']);
  });

  it.each([
    ['print(prnt)', "NameError: name 'prnt' isn't defined", 'Şunu mu demek istedin: print?', 'Did you mean print?'],
    ['x = 1\ndef f():\n    x += 1\nf()', 'NameError: local variable referenced before assignment', 'global x', 'global x'],
    ['x = "5"\ny = x + 1', "TypeError: can't convert 'int' object to str implicitly", 'str(...)', 'str(...)'],
    ['x = 1 + "a"', "TypeError: unsupported types for __add__: 'int', 'str'", 'str(...)', 'str(...)'],
    ['x = [1, 2]\nx[2]', 'IndexError: list index out of range', "0'dan başlar", 'counted from 0'],
    ['x = {}\nx["a"]', 'KeyError: a', '.get(...)', '.get(...)'],
    ['x = [1]\nx.push(2)', "AttributeError: 'list' object has no attribute 'push'", 'x.append(5)', 'x.append(5)'],
    ['import time\ntime.slep(1)', "AttributeError: 'module' object has no attribute 'slep'", 'sleep?', 'Did you mean sleep?'],
    ['int("a")', 'ValueError: invalid syntax for integer with base 10', 'rakam', 'digits'],
    ['for i in 5: pass', "TypeError: 'int' object isn't iterable", 'range(...)', 'range(...)'],
    ['def f(a): pass\nf(1, 2)', 'TypeError: function takes 1 positional arguments but 2 were given', '1 değer', 'takes 1 value, but 2'],
    ['open("a.txt")', 'OSError: [Errno 2] ENOENT', '"a.txt" adında bir dosya yok', 'no file called "a.txt"'],
    ['import numpy', "ImportError: no module named 'numpy'", 'bilgisayardaki', 'on a computer'],
    ['import tme', "ImportError: no module named 'tme'", 'time?', 'Did you mean time?'],
    ['def f(): f()\nf()', 'RuntimeError: maximum recursion depth exceeded', 'iç içe', 'levels deep'],
    ['x = []\nwhile True: x.append("a" * 500)', 'MemoryError: memory allocation failed, allocating', 'belleği doldu', 'memory of the board is full'],
    ['import time\ntime.sleep()', 'TypeError: function takes 1 positional arguments but 0 were given', 'hiç değer verilmedi. Şöyle yazılır: sleep(seconds)', 'none was given. It is written like this: sleep(seconds)'],
    ['class A:\n    def on(): pass\nA().on()', 'TypeError: function takes 0 positional arguments but 1 were given', 'ilk parametresi self', 'needs self as its first parameter'],
    ['import time\ntime.delay(5)', "AttributeError: 'module' object has no attribute 'delay'", 'time.sleep_ms(500)', 'time.sleep_ms(500)'],
    ['def f(): return 5\nprint(f > 3)', "TypeError: unsupported types for __gt__: 'function', 'int'", 'parantez', 'brackets'],
    ['import json\njson.loads("")', 'ValueError: syntax error in JSON', 'close()', 'close()'],
    ['raise ValueError("oops")', 'ValueError: oops', 'Program bir hata yüzünden durdu. ValueError: oops', 'An error stopped the program. ValueError: oops'],
  ] as [string, string, string, string][])('%j', (source, last, tr, en) => {
    const f = fails(source, { ms: 3000 });
    expect(f.last.startsWith(last)).toBe(true);
    expect(f.tr).toContain(tr);
    expect(f.en).toContain(en);
  });

  it('numbers the mistakes of the system as each board does', () => {
    const source = 'import errno\nprint(errno.ENOENT, errno.ETIMEDOUT, errno.errorcode[errno.ETIMEDOUT])\ntry: raise OSError(errno.ETIMEDOUT)\nexcept OSError as e: print(e, e.errno)';
    expect(prints(source)).toEqual(['2 110 ETIMEDOUT', '[Errno 110] ETIMEDOUT 110']);
    expect(prints(source, { family: 'esp32' })).toEqual(['2 116 ETIMEDOUT', '[Errno 116] ETIMEDOUT 116']);
  });

  it('knows from where a forgotten name comes', () => {
    for (const [name, line] of [['I2C(0)', 'from machine import I2C'], ['SSD1306_I2C(128, 64, None)', 'from ssd1306 import SSD1306_I2C'], ['MQTTClient("a", "b")', 'from umqtt.simple import MQTTClient'], ['Servo(15)', 'from servo import Servo']] as const) {
      const f = fails(name);
      expect(f.tr, name).toContain(line);
      expect(f.en, name).toContain(line);
    }
  });

  it('waits in the middle of a library function', () => {
    register('waits', { 'twice()': (m: Runner) => (m.pause(30_000), m.took(0), Math.round(m.time / 1000)) });
    expect(prints('import waits, time\na = time.ticks_ms()\nb = waits.twice()\nprint(29 <= b - a <= 31, 29 <= time.ticks_ms() - a <= 31)')).toEqual(['True True']);
  });

  it('says that a module does not work here yet', () => {
    const f = fails('import espnow');
    expect(f.last).toBe("ImportError: no module named 'espnow'");
    expect(f.en).toBe('The module espnow does not work in Coff yet. A real board has it.');
  });

  it('goes on after an exception about memory that is caught', () => {
    const lines = prints('x = []\ntry:\n    while True: x.append("a" * 1000)\nexcept MemoryError:\n    n = len(x)\n    x = None\nprint(150 < n < 192)', { ms: 3000 });
    expect(lines).toEqual(['True']);
  });
});

describe('programs that ask for far too much', () => {
  it('fills the memory of the board, not the one of the computer', () => {
    for (const source of ['list(range(10**9))', '"a" * 10**9', '(1,) * 10**9', 'x = 2 ** 10**9', '1 << 10**9', 'sorted(range(10**8))', 'bytearray(10**9)', 'x = "ab"\nwhile True: x += x', 'str(3 ** 2000000)']) {
      expect(fails(source, { ms: 3000 }).last, source).toMatch(/^MemoryError: memory allocation failed/);
    }
  });

  it('stays easy to stop in one long calculation', () => {
    for (const source of ['sum(range(10**8))', 'max(range(10**8))', 'any(False for i in range(10**8))']) {
      const b = board(source);
      const start = performance.now();
      b.engine.run(60_000_000, 20);
      expect(performance.now() - start, source).toBeLessThan(1000);
      expect(b.engine.problem, source).toBeUndefined();
    }
    // A number that gets twice as long each time needs all the memory in the end.
    const b = board('x = 3\nwhile True: x = x * x');
    const start = performance.now();
    while (!b.engine.problem) b.engine.run(b.engine.time + 1000);
    expect(performance.now() - start).toBeLessThan(2000);
    expect(b.out).toContain('MemoryError');
    expect(prints('print(sum(range(20000)), max(range(3000)), min(x * x for x in range(-50, 50)), max([], default=7))')).toEqual(['199990000 2999 0 7']);
  });

  it('gives up a pattern with too many ways', () => {
    expect(fails('import re\nre.match("(a*)*b", "a" * 40)').en).toContain('too many ways');
  });
});

describe('patterns of re', () => {
  it('finds groups, sets and the shortest way', () => {
    expect(prints(String.raw`
import re
m = re.search(r"(\w+)@((?:\w+\.)+)(com|org)", "to: ada@mail.example.org!")
print(m.groups(), m.span(), m.span(3), m.start(1), m.end())
print(re.match("(a)|(b)", "b").groups())
print(re.match("<.*?>", "<b>x</b>").group(0), re.match("<.*>", "<b>x</b>").group(0))
print(re.search("[^0-9.-]+", "-12.5cm").group(0), re.search("[]x]+", "a]x").group(0))
print(re.compile(r"\s*,\s*").split("a , b,c"), re.sub(r"(\d)(\d)", r"\2\1", "12 34"))
print(re.match("a$", "ab"), re.match(b"a+", b"aab").group(0))
`)).toEqual(["('ada', 'mail.example.', 'org') (4, 24) (21, 24) 4 24", "(None, 'b')", '<b> <b>x</b>', 'cm ]x', "['a', 'b', 'c'] 21 43", "None b'aa'"]);
  });

  it('says what MicroPython does not know', () => {
    const b = run('import re\nprint(re.search(r"\\n", "a\\nn").start())');
    expect(b.out).toContain('2');
    expect(b.notes).toEqual(['pattern']);
    expect(fails('import re\nre.match("(?P<x>a)", "a")')).toMatchObject({ last: 'ValueError: error in regex', line: 2 });
  });
});

describe('time', () => {
  /** Rounds per second that a loop makes on a board. */
  const rounds = (source: string, options: Options = {}): number => {
    const { values } = run(source, { ...options, ms: 1000 });
    return Number(values['n']);
  };

  it('takes about as long as the boards', () => {
    const pico = rounds('n = 0\nwhile True:\n    n += 1');
    expect(pico).toBeGreaterThan(100_000);
    expect(pico).toBeLessThan(200_000);
    expect(rounds('n = 0\nwhile True:\n    n += 1', { family: 'esp32' })).toBeGreaterThan(pico);
    expect(rounds('n = 0\nwhile True:\n    n += 1', { family: 'esp8266' })).toBeLessThan(pico * 0.6);
  });

  it('runs much faster than the boards, and waits for next to nothing', () => {
    const speed = (source: string): number => {
      run(source, { ms: 1000 });
      // Other programs use this computer too, so the best of some tries counts.
      return Math.max(...Array.from({ length: 5 }, () => {
        const start = performance.now();
        run(source, { ms: 1000 });
        return 1000 / (performance.now() - start);
      }));
    };
    // Measured alone it is 50 to 90 times; less is asked for here, because tests run side by side.
    expect(speed('n = 0\nwhile True:\n    n += 1')).toBeGreaterThan(10);
    expect(speed('import time\nn = 0\nwhile True:\n    n += 1\n    print(n)\n    time.sleep_ms(20)')).toBeGreaterThan(50);
  });

  it('stops anywhere and goes on later', () => {
    const source = 'import time\ndef g():\n    for i in range(5):\n        time.sleep_ms(3)\n        yield i\nfor v in g():\n    print(v, sorted([3, 1, 2], key=lambda x: -x), time.ticks_ms())';
    const whole = board(source);
    whole.engine.run(100_000);
    const bits = board(source);
    for (let t = 0; t <= 100_000; t += 7) bits.engine.run(t);
    expect(bits.out).toBe(whole.out);
    expect(whole.out.split('\n')[0]).toBe('0 [3, 2, 1] 3');
  });

  it('gives the computer back when its time is used up', () => {
    const { engine } = board('while True: pass');
    engine.run(1e9, 5);
    expect(engine.time).toBeGreaterThan(0);
    expect(engine.time).toBeLessThan(1e9);
  });
});

describe('looking into a program', () => {
  const source = 'x = 1\ndef f(a):\n    b = a + 1\n    return b\nfor i in range(2):\n    x = f(i)\n"""\ntext\n"""\nprint(x)\n';

  it('stops at lines and goes step by step', () => {
    const b = board(source);
    expect([...b.program.lines]).toEqual([1, 2, 3, 4, 5, 6, 10]);
    b.engine.stops = new Set([4]);
    b.engine.run(1e6);
    expect([b.engine.halted, b.engine.line, b.engine.spot()]).toEqual([true, 4, { kind: 'word', text: 'return', line: 4, col: 5, length: 6 }]);
    expect(b.values).toEqual({ x: '1', i: '0' });
    const at = b.engine.time;
    b.engine.run(2e6);
    expect(b.engine.time).toBe(at);
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      b.engine.goOn(true);
      b.engine.run(1e6);
      seen.push(b.engine.line);
    }
    expect(seen).toEqual([5, 6, 3, 4, 5, 10]);
    b.engine.goOn();
    b.engine.run(1e6);
    expect([b.engine.halted, b.out]).toEqual([false, '2\n>>> ']);
  });

  it('shows variables but no functions, classes and modules', () => {
    expect(run('import time\nfrom math import sin\nclass A: pass\ndef f(): pass\nt = 21.5\nnames = ["a", "ş"]\non = True\nnothing = None').values).toEqual({ t: '21.5', names: "['a', 'ş']", on: 'True', nothing: 'None' });
    const { program } = board('t = 1\ndef f(): pass');
    expect(program.values()).toEqual([{ name: 't', value: '–' }]);
  });

  it('jumps into functions as interrupts do', () => {
    const b = run('import micropython, time\nn = 0\ndef bell(x):\n    global n\n    n += x\n    if n == 3: raise ValueError("bad")\nmicropython.schedule(bell, 1)\nmicropython.schedule(bell, 2)\ntime.sleep_ms(5)\nprint(n)');
    expect(b.out).toBe('Unhandled exception in IRQ callback handler\nTraceback (most recent call last):\n  File "main.py", line 6, in bell\nValueError: bad\n3\n>>> ');
    expect(b.notes).toEqual(['interrupt']);
  });
});

describe('modules written in TypeScript', () => {
  class Bell extends Instance {
    readonly pin: number;
    loud = 1;
    readonly rings: number[] = [];
    constructor(cls: Class, pin: number) {
      super(cls);
      this.pin = pin;
    }
  }
  const BELL = kind('Bell(pin, *, loud=1)', (_: Runner, cls: Class, pin: Value, loud: Value) => {
    const b = new Bell(cls, int(pin) < 0 ? raise(VALUE_ERROR, 'invalid pin') : int(pin));
    b.loud = int(loud);
    return b;
  }, {
    LOW: 1,
    HIGH: 9,
    'ring(times=1)': (_: Runner, self: Bell, times: Value) => void self.rings.push(int(times)),
    loud: field((_: Runner, self: Bell) => self.loud, (_: Runner, self: Bell, v: Value) => (self.loud = int(v))),
    'static count()': () => 2,
    '__len__()': (_: Runner, self: Bell) => self.rings.length,
    '__iter__()': (_: Runner, self: Bell) => [...self.rings],
    '__getitem__(i)': (_: Runner, self: Bell, i: Value) => self.rings[int(i)],
    '__exit__(*args)': (m: Runner, self: Bell) => m.print(`off ${self.pin}\n`),
    *'measure(done)'(m: Runner, self: Bell, done: Value) {
      const at = m.time;
      yield* wait(m.time + 750_000, () => (m.time - at > 100_000 ? 1 : undefined));
      return yield* call(done, self.pin, Math.round((m.time - at) / 10_000));
    },
  });
  register('bells ubells', {
    LOUD: 10,
    'chime(ms, times=1, *, volume=LOUD, name=None)': (m: Runner, ms: Value, times: Value, volume: Value, name: Value) => {
      m.sleep(int(ms) * 1000);
      return new Tuple([ms, times, volume, name === null ? '-' : text(name)]);
    },
    'maybe(x=...)': (_: Runner, x: Value) => x === (MISSING as unknown),
    'later(ms, fn)': (m: Runner, ms: Value, fn: Value) => void m.at(m.time + int(ms) * 1000, (r) => r.interrupt(fn, 'ding')),
    Bell: BELL,
  });
  register('bellesp', { ONE: 1 }, ['esp32']);

  it('takes values by position, by name and with defaults', () => {
    expect(prints(`
import bells, time
print(bells.chime(5), bells.chime(5, 2, volume=3), bells.chime(times=4, ms=1, name="a"), time.ticks_ms())
print(bells.maybe(), bells.maybe(None))
for wrong in (lambda: bells.chime(), lambda: bells.chime(1, 2, 3), lambda: bells.chime(1, tone=2), lambda: bells.chime("a")):
    try: wrong()
    except TypeError as e: print(e)
`)).toEqual(["(5, 1, 10, '-') (5, 2, 3, '-') (1, 4, 10, 'a') 11", 'True False', "function missing 1 required positional arguments", 'function expected at most 2 arguments, got 3', "unexpected keyword argument 'tone'", "can't convert str to int"]);
  });

  it('has classes with attributes, iteration, with, waiting and calling back', () => {
    expect(prints(`
from bells import Bell
import bells, time
with Bell(4, loud=Bell.HIGH) as b:
    b.ring(); b.ring(times=3); b.loud += 1
    print(b.loud, len(b), list(b), b[1], Bell.count())
class Big(Bell):
    def __init__(self, pin): super().__init__(pin, loud=5)
    def ring(self, times=1): super().ring(times * 2)
g = Big(7); g.ring(2)
print(g.loud, list(g), isinstance(g, Bell), g.measure(lambda pin, t: (pin, t)))
try: Bell(-1)
except ValueError as e: print(e)
bells.later(20, lambda word: print(word, time.ticks_ms() - t))
t = time.ticks_ms(); time.sleep_ms(50)
print("end")
`)).toEqual(['10 2 [1, 3] 3 2', 'off 4', '5 [4] True (7, 10)', 'invalid pin', 'ding 20', 'end']);
  });

  it('is only there on boards that have it', () => {
    expect(prints('import bellesp\nprint(bellesp.ONE)', { family: 'esp32' })).toEqual(['1']);
    expect(fails('import bellesp').en).toBe('This board has no module bellesp. Only these have it: ESP32.');
  });

  it('can be offered while writing', () => {
    const words = wordsForPython('import bells\nfrom bells import Bell\nb = Bell(4)\n');
    expect(words.members.get('bells')?.get('chime')).toEqual({ name: 'chime', kind: 'function', ways: ['chime(ms, times=1, *, volume=LOUD, name=None)'] });
    expect([...words.members.get('b')!.keys()]).toEqual(['LOW', 'HIGH', 'ring', 'loud', 'count', 'measure']);
  });
});

describe('words for the editor', () => {
  it('knows what is built in, what is imported and what the program makes', () => {
    const words = wordsForPython('import time\nspeed = 5\nnames = []\nclass Robot:\n    def __init__(self, name): self.name = name\n    def go(self, steps=1): pass\ndef turn(angle): pass\nr = Robot("a")\n# hidden\ntime.');
    expect(words.all.get('print')?.kind).toBe('function');
    expect(words.all.get('turn')).toEqual({ name: 'turn', kind: 'function', ways: ['turn(angle)'] });
    expect(words.all.get('Robot')).toEqual({ name: 'Robot', kind: 'class', ways: ['Robot(name)'] });
    expect(words.all.has('speed')).toBe(true);
    expect(words.all.has('hidden')).toBe(false);
    expect(words.members.get('time')?.has('sleep_ms')).toBe(true);
    expect(words.members.get('names')?.has('append')).toBe(true);
    expect([...words.members.get('r')!.keys()].sort()).toEqual(['go', 'name']);
    expect(PYTHON_KEYWORDS.has('while')).toBe(true);
  });

  it('knows properties, second names and what comes from the class above', () => {
    const words = wordsForPython('from picozero import Button, LED, Rover as R\nled = LED(15)\nclass Door(Button):\n    OPEN = 1\n    def __init__(self, pin, name): self.name = name\n    @property\n    def state(self): return 1\n    @state.setter\n    def state(self, x): pass\n    def shut(self, how=(1, 2), t=3): pass\n    close = shut\nd = Door(2, "a")\nr = R((1, 2), (3, 4))');
    expect(words.all.get('LED')).toEqual({ name: 'LED', kind: 'function', ways: ['LED(pin, pwm=True, active_high=True, initial_value=False)'] });
    expect(words.all.get('R')!.ways).toEqual(['R(left, right, pwm=True)']);
    expect(words.all.get('Door')!.ways).toEqual(['Door(pin, name)']);
    expect(words.members.get('led')!.get('brightness')!.kind).toBe('object');
    const door = words.members.get('d')!;
    expect(door.get('is_pressed')!.kind).toBe('object');
    expect(door.get('state')).toEqual({ name: 'state', kind: 'object', ways: [] });
    expect(door.get('close')!.ways).toEqual(['close(how=(1, 2), t=3)']);
    expect(words.members.get('r')!.get('forward')!.ways).toEqual(['forward(speed=1, t=None, wait=False)']);
    expect([...door.keys()].filter((k) => k.startsWith('_'))).toEqual([]);
  });
});

describe('in the app', () => {
  it('runs on boards with an RP2040, RP2350, ESP32 or ESP8266', () => {
    for (const id of [PICO, 'raspberry-pi/pico-2', ESP32, 'nodemcu/devkit-v1']) expect([id, speaksPython(load(id))]).toEqual([id, true]);
    for (const id of ['arduino/uno-r3', 'arduino/mega-2560-rev3']) expect([id, speaksPython(load(id))]).toEqual([id, false]);
  });

  it('reads the programs of the lessons', () => {
    const folder = new URL('../../../content/lessons/', import.meta.url);
    let count = 0;
    for (const file of readdirSync(folder).filter((f) => f.startsWith('pico-') && f.endsWith('.json'))) {
      const lesson = JSON.parse(readFileSync(new URL(file, folder), 'utf8')) as { language?: string; code: { tr: string; en: string } };
      if (lesson.language !== 'python') continue;
      for (const source of [lesson.code.tr, lesson.code.en]) {
        const built = build(source, load(PICO), 'python');
        expect([file, built.problem?.text.en]).toEqual([file, undefined]);
        count++;
      }
    }
    expect(count).toBeGreaterThanOrEqual(10);
  });

  it.each([PICO, ESP32])('counts, waits, answers and starts again on %s', (id) => {
    const { project, items } = desk({ u: id }, []);
    const built = build('import time\nn = 0\nname = input("? ")\nwhile n < 3:\n    n += 1\n    print(name, n)\n    time.sleep(0.1)\nprint("end")', items.get(id) as Item, 'python');
    if (built.problem) throw new Error(built.problem.text.en);
    const rig = new Rig(new Bench(project, items), new Map([['u', built.program]]));
    const c = rig.controllers[0]!;
    rig.run(0.05);
    expect(c.text).toBe('? ');
    c.send('Ada');
    rig.run(0.2);
    expect(c.text).toBe('? Ada\nAda 1\nAda 2\n');
    rig.run(0.2);
    expect(c.text).toBe('? Ada\nAda 1\nAda 2\nAda 3\nend\n>>> ');
    expect(built.program.values(c.machine)).toEqual([{ name: 'n', value: '3' }, { name: 'name', value: "'Ada'" }]);
    c.reset();
    rig.run(0.05);
    expect(c.text.endsWith('? ')).toBe(true);
  });
});
