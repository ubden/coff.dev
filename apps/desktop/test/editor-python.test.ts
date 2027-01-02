import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { PYTHON_KEYWORDS, wordsForPython } from '../../../packages/sketch/src/python/index.ts';
import { strangers } from '../src/code/cm-repairs.ts';
import { MICROBIT } from '../src/commands-microbit.ts';
import { PI } from '../src/commands-pi.ts';
import { COMMANDS, pythonCommand } from '../src/commands.ts';
import { highlight } from '../src/highlight.ts';
import { helpAt, indentAfter, indentOfPartner, suggest } from '../src/writing.ts';

const load = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
const pico = load('boards/raspberry-pi/pico/board.json');
const picoW = load('boards/raspberry-pi/pico-w/board.json');
const esp32 = load('boards/doit/esp32-devkit-v1/board.json');
const pi = load('boards/raspberry-pi/4-model-b/board.json');

/** What the editor offers at the sign | in a program. */
const offers = (marked: string, item = pico): string[] => {
  const at = marked.indexOf('|');
  const source = marked.replace('|', '');
  const start = at - /[\p{L}\p{N}_]*$/u.exec(source.slice(0, at))![0].length;
  return suggest(wordsForPython(source, item), source, start, at, true, item).map((w) => w.name);
};
/** What it says about the word there. */
const help = (marked: string, item = pico) => {
  const source = marked.replace('|', '');
  const h = helpAt(wordsForPython(source, item), source, marked.indexOf('|'), true);
  return h && { ...h, tr: COMMANDS[h.name]?.tr };
};

describe('colours of a Python program', () => {
  it('know texts of every kind, comments and what comes in front of a function', () => {
    const inks = (source: string) => Object.fromEntries(highlight(source, true).filter(([, ink]) => ink));
    expect(inks('@rp2.asm_pio()\ndef f(x):  # while\n    print(f"{x} for", b\'\\x00\', 0x1F, 1e-3)')).toEqual({ '@rp2.asm_pio': 'head', def: 'word', f: 'command', '# while': 'note', print: 'type', 'f"{x} for"': 'text', "b'\\x00'": 'text', '0x1F': 'number', '1e-3': 'number' });
    expect(inks('"""one\nif two\n"""\n\'\'\'a\nb\'\'\' + "open\nışık1 = 5')).toEqual({ '"""one\nif two\n"""': 'text', "'''a\nb'''": 'text', '"open': 'text', 5: 'number' });
    // The second line of a comment belongs to it too.
    expect(highlight('/* a\nif b */ if')).toEqual([['/* a\nif b */', 'note'], [' '], ['if', 'word']]);
  });
});

describe('writing Python', () => {
  it('pushes the next line in after a colon, and back after the end of a block', () => {
    for (const [line, next] of [['while True:', 4], ['    if x == "#":  # note: yes', 8], ['    x = 1', 4], ['        return x', 4], ['    pass', 0], ['returned = 1', 0], ['# note:', 0], ['    print("a:")', 4]] as const) expect(indentAfter(line), line).toBe(' '.repeat(next));
  });
  it('puts else below its if', () => {
    expect(indentOfPartner('if a:\n    b()\n', '    else')).toBe('');
    expect(indentOfPartner('while True:\n    if a:\n        b()\n\n        # c\n', '        elif b')).toBe('    ');
    expect(indentOfPartner('if a:\n    if b:\n        c()\n', '    else')).toBeUndefined();
    expect(indentOfPartner('if a:\n    if b:\n        c()\n    d()\n', '    else')).toBe('');
    expect(indentOfPartner('try:\n    a()\n', '    except OSError as e')).toBe('');
    expect(indentOfPartner('try:\n    a()\n', '    else')).toBe('');
    expect(indentOfPartner('x = 1\n', '    lse')).toBeUndefined();
  });
});

describe('words of Python', () => {
  it('offers what fits the place', () => {
    expect(offers('from machine import Pi|')).toEqual(['Pin']);
    expect(offers('import ma|').slice(0, 2)).toEqual(['machine', 'math']);
    expect(offers('from machine import Pin\nled = Pin(15, Pin.|)').slice(0, 4)).toEqual(['OUT', 'IN', 'PULL_UP', 'PULL_DOWN']);
    expect(offers('from machine import Pin\nled = Pin(15, Pin.OUT)\nled.|')).toEqual(['value', 'on', 'off', 'high', 'low', 'toggle', 'irq', 'init']);
    expect(offers('from machine import Pin\nled = Pin(15, Pin.OUT)\nled.to|')).toEqual(['toggle']);
    expect(offers('import machine\nmachine.Pin.PULL_|')).toEqual(['PULL_UP', 'PULL_DOWN']);
    expect(offers('names = []\nnames.ap|')).toEqual(['append']);
    expect(offers('wh|')).toEqual(['while']);
    expect(offers('ışıklar = 5\nprint(ışı|)')).toEqual(['ışıklar']);
    expect(offers('print("wh|")')).toEqual([]);
    expect(offers('# wh|')).toEqual([]);
  });
  it('knows what a list is made of', () => {
    const leds = 'from machine import Pin\nleds = [Pin(n, Pin.OUT) for n in (2, 3, 4)]\n';
    const pin = ['value', 'on', 'off', 'high', 'low', 'toggle', 'irq', 'init'];
    for (const line of ['leds[0].|', 'leds[i + 1].|', 'for led in leds:\n    led.|', 'for i, led in enumerate(leds):\n    led.|', 'if a: leds[-1].|']) expect(offers(leds + line), line).toEqual(pin);
    expect(offers(`${leds}keys = [Pin(5), Pin(6)]\nfor led, key in zip(leds, keys):\n    key.to|`)).toEqual(['toggle']);
    expect(offers('import machine\nlamps = []\nlamps.append(machine.Pin(3))\nlamps[0].to|')).toEqual(['toggle']);
    expect(offers('names = ["a", "b"]\nnames[0].upp|')).toEqual(['upper']);
    expect(offers('for name in ("a", "b"):\n    names.|')).toEqual([]);
    expect(help(`${leds}leds[0].val|ue(1)`)).toMatchObject({ name: 'py Pin.value', way: 'value(x)' });
    expect(help(`${leds}for led in leds:\n    led.val|ue(1)`)).toMatchObject({ name: 'py Pin.value', way: 'value(x)' });
  });
  it('calls nothing wrong in a list of different things', () => {
    const source = 'from machine import Pin, PWM\nall = [Pin(2), PWM(Pin(3))]\nall[1].duty_u16(5)\nfor one in all:\n    one.freq(5)\n';
    expect(strangers(source, pico)).toEqual([]);
  });
  it('knows which class self is', () => {
    const two = 'class Lamp:\n    def __init__(self, pin): self.pin = pin\n    def light(self): pass\nclass Room:\n    def __init__(self):\n        self.lamps = [Lamp(1), Lamp(2)]\n    def all(self):\n        ';
    expect(offers(`${two}self.|`).sort()).toEqual(['all', 'lamps']);
    expect(offers(`${two}self.lamps[0].|`).sort()).toEqual(['light', 'pin']);
    expect(offers(`${two}for lamp in self.lamps:\n            lamp.li|`)).toEqual(['light']);
    expect(offers(two.replace('pass', 'self.|')).sort()).toEqual(['light', 'pin']);
  });
  it('knows what the chip of the board has', () => {
    expect(offers('from machine import Pin\nled = Pin(2)\nled.hi|')).toEqual(['high']);
    expect(offers('from machine import Pin\nled = Pin(2)\nled.hi|', esp32)).toEqual([]);
    expect(offers('from machine import ADC\na = ADC(34)\na.att|', esp32)[0]).toBe('atten');
    expect(offers('from machine import ADC\na = ADC(26)\na.att|')).toEqual([]);
    expect(offers('import network\nw = network.WLAN(network.STA_|)', picoW)).toEqual(['STA_IF']);
    expect(offers('import network\nw = network.WLAN(network.STA_|)')).toEqual([]);
  });
  it('knows the modules inside of another and all that a file of the person brings', () => {
    const strange = (source: string, board = pi) => strangers(source, board, { files: [{ name: 'config.py', text: 'from machine import Pin\nNAME = "lab"\nlow, high = 1, 9\nRED: int = 3\ndef go():\n    global late\n    late = hidden = 2\n' }] }).map((s) => source.slice(...s.range));
    expect(strange('from PIL import Image, ImageDraw, ImageFont, UnidentifiedImageError\nfrom flask import Flask, request\n')).toEqual([]);
    expect(strange('import urllib.request\nurllib.request.urlopen("x")\nimport PIL.ImageDraw\nPIL.ImageDraw.Draw(a)\n')).toEqual([]);
    expect(strange('from PIL import Imag\nimport os.path\nos.listdirr("/")\n')).toEqual(['listdirr', 'Imag']);
    for (const board of [pi, pico]) {
      expect(strange('import config\nprint(config.NAME, config.low, config.high, config.RED, config.late, config.Pin)\n', board)).toEqual([]);
      expect(strange('from config import NAME, high, go, hidden\n', board)).toEqual(['hidden']);
    }
    expect(offers('from PIL import ImageD|', pi)).toEqual(['ImageDraw']);
    expect(offers('from PIL import Image\nImage.op|', pi)).toEqual(['open']);
  });
  it('explains the word at the cursor in the sense of Python', () => {
    expect(help('from machine import Pin\nled = Pin(15, Pin.OUT)\nled.val|ue(1)')).toMatchObject({ name: 'py Pin.value', way: 'value(x)' });
    expect(help('import time\ntime.sleep(|1)')).toMatchObject({ name: 'py time.sleep', way: 'sleep(seconds)' });
    expect(help('from time import sleep\nsleep(|0.5)')?.name).toBe('py time.sleep');
    expect(help('import utime\nutime.sleep_ms(|5)')?.name).toBe('py time.sleep_ms');
    expect(help('from ssd1306 import SSD1306_I2C\nekran = SSD1306_I2C(128, 64, i2c)\nekran.te|xt("a", 0, 0)')?.name).toBe('py Screen.text');
    expect(help('import machine\ni2c = machine.SoftI2C(scl=a, sda=b)\ni2c.sc|an()')?.name).toBe('py I2C.scan');
    expect(help('with open("a.txt", "w") as f:\n    f.wri|te("a")')?.name).toBe('py file.write');
    expect(help('fo|r i in range(5):')?.tr).toContain('range(5)');
    expect(help('def beep(ms, times=1): pass\nbeep(|5)')).toMatchObject({ way: 'beep(ms, times=1)' });
    expect(help('for i in range(5):\n    x = 1|')).toBeNull();
    // Inside a program for the PIO of a Pico set and irq are instructions.
    const pio = 'from rp2 import asm_pio, PIO, StateMachine\n@asm_|pio(set_init=PIO.OUT_LOW)\ndef p():\n    set(pins, 1) [31]\n';
    expect(help(pio)).toMatchObject({ name: 'py asm_pio' });
    expect(help(pio.replace('|', '').replace('set(pins', 's|et(pins'))).toMatchObject({ name: 'py asm_pio.set', way: 'set(dest, data)' });
    // The same words mean something else in an Arduino program.
    expect(COMMANDS['for']!.en).toContain('start; how long');
  });
  it('has a text in both languages only for words that exist', () => {
    const programs: Record<string, string> = {
      str: 'x = ""', list: 'x = []', file: 'x = open("a")', DHT: 'import dht\nx = dht.DHT22(1)', Screen: 'import ssd1306\nx = ssd1306.SSD1306_I2C(1)', Lcd: 'from pico_i2c_lcd import I2cLcd\nx = I2cLcd(1)', NeoPixel: 'import neopixel\nx = neopixel.NeoPixel(1)',
      DS18X20: 'import ds18x20\nx = ds18x20.DS18X20(1)', HCSR04: 'import hcsr04\nx = hcsr04.HCSR04(1)', Servo: 'import servo\nx = servo.Servo(1)', LED: 'from picozero import LED\nx = LED(1)', WLAN: 'import network\nx = network.WLAN(1)', MQTTClient: 'from umqtt.simple import MQTTClient\nx = MQTTClient(1)',
      StateMachine: 'from rp2 import StateMachine\nx = StateMachine(1)', RMT: 'import esp32\nx = esp32.RMT(1)', RMTRX: 'import esp32\nx = esp32.RMTRX(1)',
    };
    const every = 'from machine import *\nfrom neopixel import *\nfrom dht import *\nfrom ssd1306 import *\nfrom sh1106 import *\nfrom pico_i2c_lcd import *\nfrom hcsr04 import *\nfrom servo import *\nfrom network import *\nfrom umqtt.simple import *\nfrom onewire import *\nfrom ds18x20 import *\nfrom picozero import *\nfrom rp2 import *\nfrom esp32 import *\n';
    const all = [picoW, esp32].map((item) => wordsForPython(every, item).all);
    let count = 0;
    for (const name in COMMANDS) {
      // Those of a Raspberry Pi are looked at in pi.test.tsx, those of a micro:bit in editor-microbit.test.ts.
      if (!name.startsWith('py ') || name.slice(3) in PI || name.slice(3) in MICROBIT) continue;
      count++;
      const { tr, en } = COMMANDS[name]!;
      expect(tr && en, name).toBeTruthy();
      if (['Button', 'RGBLED', 'Speaker', 'Robot', 'Pot', 'DistanceSensor'].some((k) => name.startsWith(`py ${k}`))) programs[name.slice(3).split('.')[0]!] = `import picozero\nx = picozero.${name.slice(3).split('.')[0]}(1)`;
      const [owner, member] = name.slice(3).split('.') as [string, string?];
      const there = [picoW, esp32].some((item, i) => {
        // What a program for the PIO is written with.
        if (owner === 'asm_pio' && member) return wordsForPython('@asm_pio()', item).all.get(member)?.kind === 'function';
        if (!member) return all[i]!.has(owner) || PYTHON_KEYWORDS.has(owner);
        const w = wordsForPython(programs[owner] ?? (/^[a-z_]/.test(owner) ? `import ${owner}` : `from machine import ${owner}\nx = ${owner}(1)`), item);
        return !!(w.members.get('x') ?? w.members.get(owner))?.has(member);
      });
      expect(there, name).toBe(true);
    }
    expect(count).toBeGreaterThan(120);
    expect(pythonCommand('', 'constructor')).toBeUndefined();
  });
});
