import { describe, expect, it } from 'vitest';
import { build } from '../src/rig.ts';
import { wordsForPython } from '../src/index.ts';
import { load } from '../../project/test/desk.ts';
import { A, fails, prints, School } from './microbit.ts';

/** Programs as they are written in a classroom: where the micro:bit is stricter or smaller than other boards, and says so in its own way. */

const M = 'from microbit import *\n';
const wrong = (source: string): { tr: string; en: string } => {
  const { problem } = build(source, load('bbc/microbit-v2'), 'python');
  return problem ? problem.text : { tr: '', en: '' };
};
const note = (t: School, key: string): string | undefined => t.board.notes.get(key)?.text.en;

describe('letters that the board does not have', () => {
  it('shows two question marks for a letter like ğ, and says how to write it', () => {
    const t = new School(`${M}display.show("ğ")\nprint(running_time())`).run(1);
    // Two signs of 400 ms, as on the real board.
    expect(Number(t.lines[0])).toBeGreaterThan(800);
    expect(t.lights()).toEqual(new School(`${M}display.show("?")`).run(0.1).lights());
    expect(t.board.notes.get('microbit letters')?.text.tr).toContain('Şöyle yaz: "g"');
    const long = new School(`${M}display.scroll("Işık")`).run(0.2);
    expect(note(long, 'microbit letters')).toContain('ş, ı. Write it like this: "Isik"');
  });
  it('offers nothing where no letter comes close', () => {
    expect(note(new School(`${M}display.scroll("5 €")`).run(0.1), 'microbit letters')).toMatch(/€\.$/);
    expect(new School(`${M}display.scroll("Hello")`).run(0.1).notes).toEqual([]);
  });
  it('makes no picture of it', () => {
    expect(fails(`${M}Image("ğ")`).says).toBe('ValueError: unexpected character in Image definition');
  });
});

describe('a list on the lights', () => {
  it('ends at a word without an error, and leaves the last picture on', () => {
    const t = new School(`${M}display.show([Image.HEART, "ab", Image.SAD], delay=200, clear=True)\nprint("on", running_time())`).run(1);
    expect(t.lines[0]).toMatch(/^on 2\d\d$/);
    expect(t.lights()[1]).toBe('99999');
    expect(note(t, 'microbit show words')).toContain('display.scroll(...)');
  });
  it('wants pictures and letters, and a list for a loop', () => {
    expect(fails(`${M}display.show([1, 2])`).says).toBe('TypeError: not an image');
    expect(fails(`${M}display.show((i for i in "ab"), loop=True)`)).toMatchObject({ says: "TypeError: object of type 'generator' has no len()", en: expect.stringContaining('display.show(list(...), loop=True)') });
    expect(prints(`${M}display.show((i for i in "ab"), delay=100)\nprint("end")`)).toEqual(['end']);
  });
  it('tells which values need their names', () => {
    expect(fails(`${M}display.show("abc", 400, True)`).en).toContain('.show(image, delay=400, *, clear=False, wait=True, loop=False). What stands behind the * needs its name, for example clear=False.');
  });
});

describe('usual mistakes', () => {
  it('knows which pins there are', () => {
    expect(fails(`${M}pin17.write_digital(1)`).tr).toBe("micro:bit'te pin17 yok. Pinler pin0'dan pin16'ya kadar gider, pin19 ve pin20 de vardır.");
    expect(fails('pin20.read_digital()').en).toContain('This line is missing at the top of the program: from microbit import *');
  });
  it('tells where the pictures are', () => {
    expect(fails(`${M}display.show(HEART)`).en).toContain('Image.HEART');
    expect(fails(`${M}display.show(Image.KALP)`).en).toContain('print(dir(Image))');
    expect(fails(`${M}display.show(Image.HAERT)`).en).toContain('Did you mean HEART?');
    expect(prints(`${M}print("HEART" in dir(Image))`)).toEqual(['True']);
  });
  it('wants bytes on the wires', () => {
    expect(fails(`${M}i2c.write(0x3c, 5)`).en).toContain('bytes([5]) instead of 5');
  });
  it('uses the words of the board for values that are too many, missing or unknown', () => {
    expect(fails(`${M}display.show("A", 400, True)`).says).toBe('TypeError: extra positional arguments given');
    expect(fails(`${M}display.show()`).says).toBe("TypeError: 'image' argument required");
    expect(fails(`${M}display.show("A", dely=5)`)).toMatchObject({ says: 'TypeError: extra keyword arguments given', en: expect.stringContaining('does not know a value called dely') });
    expect(fails('import speech\nspeech.say()').says).toBe('TypeError: function missing 1 required positional arguments');
    expect(fails(`${M}pin0.write_digital()`).says).toBe('TypeError: function takes 2 positional arguments but 1 were given');
  });
});

describe('the smaller Python', () => {
  it('has no f-strings, and writes the line anew', () => {
    expect(wrong(`${M}t = 5\ndisplay.scroll(f"Temp {t:.1f} {{x}}")`).en).toBe('The MicroPython of the micro:bit has no f-strings. Write it like this: "Temp {:.1f} {{x}}".format(t)');
    expect(wrong('print(f"abc")').tr).toBe('micro:bit\'in MicroPython\'u başında f olan metinleri bilmez. Şöyle yaz: "abc"');
    expect(wrong('a = 1\nprint(f"""a\n{a}""")').en).toContain('Use format instead');
    expect(prints('t = 5\nprint("Temp {:.1f} {{x}}".format(t))')).toEqual(['Temp 5.0 {x}']);
  });
  it('still has them on the other boards', () => {
    expect(build('t = 5\nprint(f"{t}")', load('raspberry-pi/pico'), 'python').problem).toBeUndefined();
  });
  it('leaves out functions and says what does the same', () => {
    expect(fails('import math\nmath.log10(5)')).toMatchObject({ says: "AttributeError: 'module' object has no attribute 'log10'", en: expect.stringContaining('math.log(x, 10)') });
    expect(fails('from collections import deque').en).toContain('list.pop(0)');
    expect(fails('"a".center(5)')).toMatchObject({ says: "AttributeError: 'str' object has no attribute 'center'", en: expect.stringContaining('"{:^10}".format(text)') });
    expect(fails('b"a".hex()').en).toContain('"{:02x}"');
    expect(fails('round(21, 1)').says).toMatch(/^NotImplementedError/);
    expect(prints('print(round(21.55, 1), round(2.5))\nprint("{:^5}|".format("a"), "a:b".split(":", 1))')).toEqual(['21.5 2', "  a  | ['a', 'b']"]);
  });
  it('only asks the classes of a program about some of the signs', () => {
    const point = 'class P:\n    def __init__(self, x):\n        self.x = x\n    def __add__(self, o):\n        return P(self.x + o.x)\n    def __eq__(self, o):\n        return self.x == o.x\n    def __mul__(self, n):\n        return P(self.x * n)\n';
    expect(prints(`${point}a = P(1) + P(2)\na += P(4)\nprint(a.x, a == P(7), a != P(7))`)).toEqual(['7 True False']);
    expect(fails(`${point}P(1) * 2`)).toMatchObject({ says: "TypeError: unsupported types for __mul__: 'P', 'int'", en: expect.stringContaining('never calls __mul__') });
  });
  it('does not offer in the editor what the board does not have', () => {
    const words = (id: string) => wordsForPython('import math\nname = "a"\ndata = bytes(4)\n', load(id)).members;
    const [here, there] = [words('bbc/microbit-v2'), words('raspberry-pi/pico')];
    for (const [of, name] of [['name', 'center'], ['data', 'hex'], ['math', 'log10']] as const) {
      expect(here.get(of)!.has(name)).toBe(false);
      expect(there.get(of)!.has(name)).toBe(true);
    }
    expect(here.get('math')!.has('sin')).toBe(true);
    expect(here.get('name')!.has('split')).toBe(true);
  });
  it('shows the parts of the board by their names', () => {
    expect(prints(`${M}print(pin0, button_a, display)`)).toEqual(['<MicroBitTouchPin> <MicroBitButton> <MicroBitDisplay>']);
  });
});

describe('sound', () => {
  it('ends a melody at something that is no note, and goes on', () => {
    const t = new School('import music\nmusic.play(["c4:4", 440, "e"])\nprint("on")').run(1);
    expect(t.lines).toEqual(['TypeError: expecting a str for note', 'on']);
    expect(note(t, 'microbit note kind')).toContain('music.pitch(440, 500)');
  });
  it('counts a frame from its start only', () => {
    expect(fails('import audio\na = audio.AudioFrame()\na[-1]').says).toBe('ValueError: index out of bounds');
    expect(prints('import audio\nprint(audio.SoundEffect())')[0]).toContain('waveform=WAVEFORM_SQUARE');
  });
  it('speaks up to 80 letters, and more when they are sounds already', () => {
    expect(fails('import speech\nspeech.say("a" * 81)').says).toBe('ValueError: text too long');
    expect(new School('import speech\nspeech.pronounce("AH" * 60)').run(0.1).board.problem).toBeUndefined();
  });
});

describe('small things that take a lesson to find', () => {
  it('says that sleep counts in milliseconds', () => {
    const t = new School(`${M}sleep(0.5)\nprint(running_time())`).run(0.2);
    expect(t.lines).toEqual(['0']);
    expect(note(t, 'microbit sleep short')).toContain('sleep(500) for 0.5 seconds');
  });
  it('takes the two pins of the serial line together', () => {
    const t = new School({ u: `${M}uart.init(9600, pins=(pin0, pin1))\nsleep(50)\nuart.write("hey")`, v: `${M}uart.init(9600, rx=pin1)\nsleep(200)\ngot = uart.read()\nuart.init(115200)\nprint(got)` }, {}, ['u:P0 v:P1', 'u:GND v:GND']).run(0.6);
    expect(t.of('v').text).toContain("b'hey");
    expect(fails(`${M}uart.init(9600, pins=(pin0,))`).says).toBe('ValueError: requested length 2 but object has length 1');
  });
  it('throws other dice on a second board with the same program', () => {
    const dice = `${M}import random\nprint([random.randint(1, 6) for i in range(12)])`;
    const t = new School({ u: dice, v: dice }).run(0.2);
    expect(t.of('u').text).not.toBe(t.of('v').text);
    // The same desk gives the same course again.
    expect(new School({ u: dice, v: dice }).run(0.2).of('v').text).toBe(t.of('v').text);
  });
  it('helps at the prompt with the words of this board', () => {
    const t = new School('').run(0.2);
    t.board.send('help()');
    t.run(0.2);
    expect(t.text).toContain('from microbit import *');
    expect(t.text).not.toContain('machine');
    t.board.send("help('modules')");
    t.run(0.2);
    for (const name of ['microbit', 'music', 'radio', 'speech']) expect(t.text).toMatch(new RegExp(`\\b${name}\\b`));
    t.board.send('\x02', '');
    t.run(0.2);
    expect(t.text).toMatch(/MicroPython v\S+; (BBC )?micro:bit/);
  });
  it('counts presses while something else goes on', () => {
    const t = new School(`${M}while True:\n    print(button_a.get_presses())\n    sleep(1000)`).run(0.1).press([A]).press([A]).run(1);
    expect(t.lines).toEqual(['0', '2']);
  });
});
