import { describe, expect, test } from 'vitest';
import { build } from '../src/rig.ts';
import { load } from '../../project/test/desk.ts';
import { fails, PI4, prints, Trial } from './pi.ts';

/** What Python 3 on a Raspberry Pi does otherwise than MicroPython. */

describe('Python 3', () => {
  test('numbers and texts look as in Python 3', () => {
    expect(prints(`
print(0.1 + 0.2, 1/3, 10**20, 7 // 2, 1e16, 1.0)
print(f"{3.14159:.2f} {42:05d} {'x':>5} {1234567:,} {0.256:.1%} {255:#x}")
x = 5
print(f"{x=} {x!r:>4}", "%5.1f|%-5s|%03d" % (3.14159, "ab", 7), "{:>4} {name}".format("hi", name="you"))
print({1, 2}, (1,), [1, 'a', None, True], {'a': 1.5}, b'\\x00a')`)).toEqual([
      '0.30000000000000004 0.3333333333333333 100000000000000000000 3 1e+16 1.0',
      '3.14 00042     x 1,234,567 25.6% 0xff',
      'x=5    5   3.1|ab   |007   hi you',
      "{1, 2} (1,) [1, 'a', None, True] {'a': 1.5} b'\\x00a'",
    ]);
  });

  test('classes, dataclasses, enums, decorators and generators', () => {
    expect(prints(`
import functools
from dataclasses import dataclass, field
from enum import Enum, IntEnum, auto
class Sensor:
    count = 0
    def __init__(self, pin: int) -> None:
        self.pin = pin
        Sensor.count += 1
    @property
    def name(self) -> str:
        return f"sensor {self.pin}"
    def __repr__(self):
        return f"{type(self).__name__}({self.pin!r})"
class Warm(Sensor):
    def __init__(self, pin, limit=30):
        super().__init__(pin)
        self.limit = limit
w = Warm(4)
print(w, w.name, w.limit, isinstance(w, Sensor), Sensor.count)
@dataclass(order=True)
class Point:
    x: int
    y: int = 0
    tags: list = field(default_factory=list)
print(Point(1), Point(1) == Point(1, 0), Point(1) < Point(2))
class Color(Enum):
    RED = 1
    GREEN = auto()
class Code(IntEnum):
    OK = 200
print(Color.RED, Color(2), list(Color), Code.OK, Code.OK in {200: 'x'}, {Code.OK: 'x'}[200])
def twice(f):
    @functools.wraps(f)
    def g(*args, **kwargs):
        return f(*args, **kwargs) * 2
    return g
@twice
def add(a, b=1): return a + b
print(add(2), add(2, b=3), add.__name__)
def numbers():
    try:
        yield from range(2)
        got = yield 5
        print("got", got)
    finally:
        print("closed")
g = numbers()
print(next(g), next(g), next(g))
g.close()
match ("go", 5):
    case ("go", n) if n > 3: print("match", n)`)).toEqual([
      'Warm(4) sensor 4 30 True 1',
      'Point(x=1, y=0, tags=[]) True True',
      'Color.RED Color.GREEN [<Color.RED: 1>, <Color.GREEN: 2>] 200 True x',
      '6 10 add',
      '0 1 5',
      'closed',
      'match 5',
    ]);
  });

  test('the modules of Python that programs use', () => {
    expect(prints(`
import csv, datetime, itertools, json, logging, math, os, queue, random, statistics, sys, threading, time
from collections import Counter, defaultdict, deque, namedtuple
from pathlib import Path
print(sys.version_info[:2], os.getcwd(), sys.argv)
print(datetime.timedelta(days=2, hours=3), datetime.datetime(2024, 5, 17, 13, 5).strftime("%d.%m.%Y %H:%M %A"))
random.seed(42)
print(random.random(), statistics.mean([1, 2, 3, 4]), round(statistics.stdev([1, 2, 3, 4]), 3), math.hypot(3, 4))
print(json.dumps({"a": [1.5, None, True]}), json.loads('{"x": 2}')['x'])
print(Counter("aab"), defaultdict(int), deque([1, 2, 3], maxlen=2), namedtuple("P", "x y")(1, 2))
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
logging.info("started %d", 3)
with open("d.csv", "w", newline="") as f:
    csv.writer(f).writerow([1, "a,b"])
print(Path("d.csv").read_text().strip(), list(itertools.pairwise([1, 2, 3])))
q = queue.Queue()
def work():
    for i in range(2):
        time.sleep(0.01)
        q.put(i)
t = threading.Thread(target=work, daemon=True)
t.start()
print(q.get(), q.get(), t.name)
a = time.perf_counter()
time.sleep(0.2)
print(round(time.perf_counter() - a, 2))`)).toEqual([
      "(3, 13) /home/pi ['main.py']",
      '2 days, 3:00:00 17.05.2024 13:05 Friday',
      '0.6394267984578837 2.5 1.291 5.0',
      '{"a": [1.5, null, true]} 2',
      "Counter({'a': 2, 'b': 1}) defaultdict(<class 'int'>, {}) deque([2, 3], maxlen=2) P(x=1, y=2)",
      'INFO started 3',
      '1,"a,b" [(1, 2), (2, 3)]',
      '0 1 Thread-1 (work)',
      '0.2',
    ]);
  });

  test('mistakes read as in Python 3', () => {
    const says = prints(`
def show(f):
    try:
        f()
    except Exception as e:
        print(type(e).__name__, "|", e)
def a(x, y=1): pass
show(lambda: a())
show(lambda: "a" + 1)
show(lambda: [1][5])
show(lambda: range(3)[7])
show(lambda: {}["k"])
show(lambda: int("x"))
show(lambda: open("none.txt"))
show(lambda: open("/etc/x", "w"))
show(lambda: None.foo)
show(lambda: 1 / 0)`);
    expect(says).toEqual([
      "TypeError | a() missing 1 required positional argument: 'x'",
      'TypeError | can only concatenate str (not "int") to str',
      'IndexError | list index out of range',
      'IndexError | range object index out of range',
      "KeyError | 'k'",
      "ValueError | invalid literal for int() with base 10: 'x'",
      "FileNotFoundError | [Errno 2] No such file or directory: 'none.txt'",
      "PermissionError | [Errno 13] Permission denied: '/etc/x'",
      "AttributeError | 'NoneType' object has no attribute 'foo'",
      'ZeroDivisionError | division by zero',
    ]);
  });

  test('a mistake that nobody catches ends the program with a traceback', () => {
    const r = fails(`def read(n):
    raise ValueError("bad " + str(n))

read(3)`);
    expect(r.all).toBe('Traceback (most recent call last):\n  File "/home/pi/main.py", line 4, in <module>\n    read(3)\n  File "/home/pi/main.py", line 2, in read\n    raise ValueError("bad " + str(n))\nValueError: bad 3\n');
    expect(r.line).toBe(2);
    expect(r.tr).toContain('bad 3');
  });

  test('a mistake in a thread is printed, and the rest goes on', () => {
    const t = new Trial({ u: PI4 }, [], `import threading, time
def work():
    1 / 0
threading.Thread(target=work).start()
time.sleep(0.1)
print("on")`).run(0.5);
    expect(t.text).toContain('Exception in thread Thread-1 (work):\nTraceback (most recent call last):');
    expect(t.lines.at(-1)).toBe('on');
    expect(t.board.problem).toBeUndefined();
  });
});

describe('programs that went wrong once', () => {
  test('classes made from dict, list, set and str', () => {
    expect(prints(`class Settings(dict):
    def __getitem__(self, k):
        return dict.__getitem__(self, k.lower())
    def __setitem__(self, k, v):
        super().__setitem__(k.lower(), v)
    def __setattr__(self, k, v):
        super().__setattr__(k, v)
s = Settings()
s["Speed"] = 5
s.note = "x"
print(s["SPEED"], s, s.note)
class Last(list):
    def append(self, v):
        list.append(self, v)
        if len(self) > 2:
            del self[0]
l = Last()
for i in range(5):
    l.append(i)
print(l, l + [9])
class Bag(set):
    pass
print(Bag(), Bag([1]), {1: Bag()})
class Name(str):
    def __add__(self, o):
        return Name(super().__add__(" " + o))
print(Name("a") + "b")`)).toEqual(["5 {'speed': 5} x", '[3, 4] [3, 4, 9]', 'Bag() Bag({1}) {1: Bag()}', 'a b']);
  });

  test('the words of mistakes that many people meet', () => {
    expect(prints(`def tell(f):
    try:
        f()
    except Exception as e:
        print(type(e).__name__, e, sep=": ")
def put(o):
    o.x = 3
tell(lambda: "abc"[10])
tell(lambda: int(None))
tell(lambda: float([1]))
tell(lambda: isinstance(1, "a"))
tell(lambda: dict([1]))
tell(lambda: dict([(1, 2), (1, 2, 3)]))
tell(lambda: put(None))
tell(lambda: int("5", 99))`)).toEqual([
      'IndexError: string index out of range',
      "TypeError: int() argument must be a string, a bytes-like object or a real number, not 'NoneType'",
      "TypeError: float() argument must be a string or a real number, not 'list'",
      'TypeError: isinstance() arg 2 must be a type, a tuple of types, or a union',
      'TypeError: cannot convert dictionary update sequence element #0 to a sequence',
      'ValueError: dictionary update sequence element #1 has length 3; 2 is required',
      "AttributeError: 'NoneType' object has no attribute 'x' and no __dict__ for setting new attributes",
      'ValueError: int() base must be >= 2 and <= 36, or 0',
    ]);
  });

  test('a file shows every end of a line as \\n', () => {
    expect(prints(`import csv
with open("t.csv", "w", newline="") as f:
    csv.writer(f).writerows([[1, 2], ["a", "b"]])
print(open("t.csv").readlines(), open("t.csv", "rb").read())
print(repr(open("t.csv", newline="").read()))`)).toEqual(["['1,2\\n', 'a,b\\n'] b'1,2\\r\\na,b\\r\\n'", "'1,2\\r\\na,b\\r\\n'"]);
  });

  test('signs by their names, pprint, timeit and names of signals', () => {
    expect(prints(`from pprint import pprint
import signal, timeit
print("\\N{DEGREE SIGN}C", f"{21.5}\\N{DEGREE SIGN}")
pprint({"b": 1, "a": {"list": list(range(12))}}, width=30)
print(signal.Signals(15).name, timeit.timeit("x = 1", number=10) < 1)
print(repr("a\\u200bb"))`)).toEqual(['°C 21.5°', "{'a': {'list': [0,", '                1,', ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `                ${n},`), '                11]},', " 'b': 1}", 'SIGTERM True', "'a\\u200bb'"]);
    const item = load(PI4);
    expect(build('print("\\N{WHITE SMILING FACE}")', item, 'python').problem?.text.en).toContain('WHITE SMILING FACE');
    expect(build('type Row = list[int]', item, 'python').problem?.text.en).toContain('Row = int');
  });

  test('a mistake in a thread shows the lines of threading.py', () => {
    const { all } = fails('from threading import Thread, active_count\ndef work():\n    1 / 0\nThread(target=work).start()\nfrom time import sleep\nsleep(0.1)\nprint(active_count())');
    expect(all).toContain('File "/usr/lib/python3.13/threading.py", line 1041, in _bootstrap_inner\n    self.run()\n');
    expect(all).toContain('line 992, in run\n    self._target(*self._args, **self._kwargs)\n  File "/home/pi/main.py", line 3, in work\n');
  });

  test('a thread is at work when start() comes back, and sleeping is no work', () => {
    expect(prints('import threading, time\nt = threading.Timer(0.2, print, ("never",))\nt.start()\nprint(threading.active_count())\nt.cancel()\ns = time.process_time()\ntime.sleep(0.5)\nprint(time.process_time() - s < 0.1)')).toEqual(['2', 'True']);
  });

  test('commands that old programs give to Linux', () => {
    expect(prints('import os\nprint(os.system("modprobe w1-gpio"), os.system("sudo modprobe w1-therm"))\nprint(os.system("cls"))')).toEqual(['0 0', 'sh: 1: cls: not found', '32512']);
    const t = new Trial({ u: PI4 }, [], 'import os\nprint("old")\nos.system("clear")\nprint("new")').run(0.5);
    expect(t.lines).toEqual(['new']);
    expect(t.notes).toEqual([]);
  });
});

describe('the terminal', () => {
  test('input() waits for a line and gives it back', () => {
    const t = new Trial({ u: PI4 }, [], `name = input("Name? ")
print(f"Hello {name}")
print(int(input()) * 2)`).run(0.2);
    expect(t.text).toBe('Name? ');
    t.type('Ada').run(0.2);
    expect(t.text).toContain('Hello Ada\n');
    expect(t.type('21').run(0.2).lines.at(-1)).toBe('42');
  });

  test('Ctrl+C raises KeyboardInterrupt', () => {
    const t = new Trial({ u: PI4 }, [], `import time
from gpiozero import LED
led = LED(17)
led.on()
try:
    while True:
        time.sleep(1)
except KeyboardInterrupt:
    print("stopped")
finally:
    led.close()`).run(0.5);
    expect(t.hand('GPIO17')).toBe('high');
    t.type('\x03').run(0.3);
    expect(t.lines.at(-1)).toBe('^Cstopped');
    expect(t.hand('GPIO17')).not.toBe('high');
    expect(t.board.problem).toBeUndefined();
  });

  test('Ctrl+C that nobody catches is no mistake of the program', () => {
    const t = new Trial({ u: PI4 }, [], 'from signal import pause\npause()').run(0.5);
    t.type('\x03').run(0.3);
    expect(t.text).toContain('^C');
    expect(t.lines.at(-1)).toBe('KeyboardInterrupt');
    expect(t.board.problem).toBeUndefined();
  });

  test('says that a program ended when its functions wait for a button', () => {
    const t = new Trial({ u: PI4 }, [], `from gpiozero import Button
b = Button(17)
b.when_pressed = lambda: print("x")`).run(0.6);
    expect(t.notes).toContain('ended');
  });
});

describe('what is not there', () => {
  const item = load(PI4);
  const problem = (source: string) => build(source, item, 'python').problem ?? fails(source);
  const textOf = (x: ReturnType<typeof problem>) => ('text' in x ? x.text : { tr: x.tr, en: x.en })!;
  test.each([
    ['from machine import Pin', /MicroPython/, 'gpiozero'],
    ['import numpy', /Raspberry Pi/, 'numpy'],
    ['from picamera2 import Picamera2', /kamera yok/, 'picamera2'],
    ['import pigpio', /Raspberry Pi/, 'gpiozero'],
    ['import subprocess\nsubprocess.run(["ls"])', /program/i, 'ls'],
    ['from gpiozero import LED\nLED(40)', /40/, '40'],
    ['import sqlite3', /Gerçek Raspberry Pi'de vardır/, 'sqlite3'],
    ['import xml.etree.ElementTree as ET', /xml modülü/, 'xml'],
    ['import adafruit_tcs34725', /pip/, 'adafruit_tcs34725'],
    ['import I2C_LCD_driver', /pip/, 'from RPLCD.i2c import CharLCD'],
    ['from mfrc522 import SimpleMFRC522', /pip/, 'mfrc522'],
    ['import msvcrt', /Windows/, 'msvcrt'],
    ['import GPIO', /Şöyle yazılır/, 'import RPi.GPIO as GPIO'],
    ['import RPi.gpio as GPIO', /RPi\.GPIO/, 'RPi.GPIO'],
    ['from gpiozero import PiStop', /ek kart/, 'LED(17)'],
    ['from adafruit_motor import motor', /servo/, 'from gpiozero import Motor'],
  ])('%s', (source, tr, word) => {
    const t = textOf(problem(source));
    expect(t.tr).toMatch(tr);
    expect(`${t.tr} ${t.en}`).toContain(word);
  });
});

test('calendar makes the sheet of a month', () => {
  expect(prints('import calendar\nprint(calendar.monthcalendar(2027, 2))\nprint(calendar.leapdays(2000, 2029))\ncalendar.prmonth(2027, 3)')).toEqual([
    '[[1, 2, 3, 4, 5, 6, 7], [8, 9, 10, 11, 12, 13, 14], [15, 16, 17, 18, 19, 20, 21], [22, 23, 24, 25, 26, 27, 28]]', '8',
    '     March 2027', 'Mo Tu We Th Fr Sa Su', ' 1  2  3  4  5  6  7', ' 8  9 10 11 12 13 14', '15 16 17 18 19 20 21', '22 23 24 25 26 27 28', '29 30 31',
  ]);
});
