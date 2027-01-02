import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const on = (source: string, board = 'raspberry-pi/pico'): Trial => new Trial({ u: board }, [], source, 'python');
/** Runs on, and gives back what came since the last time. */
const news = (t: Trial, seconds = 0.1): string => {
  t.rig.run(seconds);
  return t.board.news();
};

describe('the prompt of MicroPython', () => {
  it('comes with Ctrl+C in the middle of a program, and the variables are still there', () => {
    const t = on('import time\nn = 0\nwhile True:\n    n += 1\n    time.sleep(1)\n');
    expect(news(t, 2.5)).toBe('');
    t.board.send('\x03', '');
    expect(news(t)).toBe(`Traceback (most recent call last):
  File "main.py", line 5, in <module>
KeyboardInterrupt: 
MicroPython v1.25.0; Raspberry Pi Pico with RP2040
Type "help()" for more information.
>>> `);
    expect(t.board.problem).toBeUndefined();
    t.board.send('n');
    expect(news(t)).toBe('n\n3\n>>> ');
  });

  it('takes back a line with Ctrl+C, and starts the program again with Ctrl+D', () => {
    const t = on('print("hi")');
    expect(news(t)).toBe('hi\n>>> ');
    t.board.send('print(1', '');
    t.board.send('\x03', '');
    expect(news(t)).toBe('print(1\n>>> ');
    t.board.send('for i in range(3):');
    t.board.send('\x03', '');
    t.board.send('x = 4');
    expect(news(t)).toBe('for i in range(3):\n... \n>>> x = 4\n>>> ');
    t.board.send('\x04', '');
    expect(news(t)).toBe('\nMPY: soft reboot\nhi\n>>> ');
    t.board.send('x');
    expect(news(t)).toContain("NameError: name 'x' isn't defined");
    t.board.send('\x02', '');
    expect(news(t)).toBe('\nMicroPython v1.25.0; Raspberry Pi Pico with RP2040\nType "help()" for more information.\n>>> ');
  });

  it('answers after a mistake has ended the program', () => {
    const t = on('led = 7\nvolts = [1, 2]\nprint(volts[led])\n');
    expect(news(t, 1)).toContain('IndexError: list index out of range\n');
    expect(t.board.problem?.line).toBe(3);
    expect(t.rig.busy).toBe(false);
    t.board.send('led, volts');
    expect(news(t)).toBe('>>> led, volts\n(7, [1, 2])\n>>> ');
    expect(t.rig.busy).toBe(true);
    // The explanation stays at its line.
    expect(t.board.problem).toBeUndefined();
    expect([...t.board.notes.values()].map((n) => n.line)).toEqual([3]);
    t.board.reset();
    expect(t.board.notes.size).toBe(0);
    expect(news(t)).toContain('IndexError');
  });

  it('can be kept away from a program', () => {
    const t = on('import micropython, sys\nmicropython.kbd_intr(-1)\nwhile True:\n    print(ord(sys.stdin.read(1)))\n');
    t.board.send('\x03', '');
    expect(news(t)).toBe('3\n');
    const own = on('import time\ntry:\n    while True:\n        time.sleep(1)\nexcept KeyboardInterrupt:\n    print("bye")\n');
    news(own);
    own.board.send('\x03', '');
    expect(news(own)).toBe('bye\n>>> ');
  });

  it('helps', () => {
    const t = on('');
    t.board.send('help()');
    expect(news(t)).toContain("help('modules')");
    t.board.send("help('modules')");
    const modules = news(t);
    expect(modules).toMatch(/\bmachine\b/);
    expect(modules).toContain('Plus any modules on the filesystem');
    t.board.send('help([])');
    expect(news(t)).toMatch(/object \[\] is of type list\n {2}append -- <bound_method>/);
  });
});

describe('the key Tab at the prompt', () => {
  const program = 'from machine import Pin\nimport time\nlamp = Pin(15, Pin.OUT)\nlamps = [lamp]\nclass Door:\n    def __init__(self):\n        self.width = 3\n        self.lamp = lamp\n    def close(self):\n        pass\n    @property\n    def area(self):\n        print("nobody asked")\n        return lamp\ndoor = Door()\n';
  const at = (line: string, t = on(program)) => (t.rig.run(0.2), t.board.goesOn(line));

  it('ends a word, or shows what it could be', () => {
    expect(at('doo')).toEqual({ line: 'door', choices: [] });
    expect(at('la')).toEqual({ line: 'lamp', choices: [] });
    expect(at('lamp')).toEqual({ line: 'lamp', choices: ['lamp', 'lamps'] });
    expect(at('x = door.w')).toEqual({ line: 'x = door.width', choices: [] });
    expect(at('door.')).toEqual({ line: 'door.', choices: ['area', 'close', 'lamp', 'width'] });
    expect(at('print(time.sleep_')?.choices).toEqual(['sleep_ms', 'sleep_us']);
    expect(at('door.lamp.va')).toEqual({ line: 'door.lamp.value', choices: [] });
    expect(at('pri')).toEqual({ line: 'print', choices: [] });
    expect(at('Pin.IRQ_F')).toEqual({ line: 'Pin.IRQ_FALLING', choices: [] });
  });

  it('knows the modules behind import', () => {
    expect(at('import mac')).toEqual({ line: 'import machine', choices: [] });
    expect(at('from rp')).toMatchObject({ line: expect.stringMatching(/^from rp2?$/) });
    expect(at('from machine import Pin, AD')).toEqual({ line: 'from machine import Pin, ADC', choices: [] });
  });

  it('runs nothing and prints nothing for it', () => {
    const t = on(program);
    t.rig.run(0.2);
    t.board.news();
    expect(at('door.area.va', t)).toEqual({ line: 'door.area.va', choices: [] });
    expect(at('door.nothing.', t)).toEqual({ line: 'door.nothing.', choices: [] });
    expect(at('Door().w', t)).toEqual({ line: 'Door().w', choices: [] });
    expect(at('lamps[0].v', t)).toEqual({ line: 'lamps[0].v', choices: [] });
    expect(at('3.', t)).toEqual({ line: '3.', choices: [] });
    expect(at('', t)).toEqual({ line: '', choices: [] });
    expect(news(t)).toBe('');
  });

  it('knows the board that it is on', () => {
    expect(at('from microbit import disp', on('', 'bbc/microbit-v2'))).toEqual({ line: 'from microbit import display', choices: [] });
    expect(at('from microbit import disp')).toEqual({ line: 'from microbit import disp', choices: [] });
    expect(at('import netw', on('', 'espressif/esp32-devkitc-v4'))).toEqual({ line: 'import network', choices: [] });
  });

  it('works after a mistake, and not while the program runs', () => {
    const fell = on('lamp = 3\nnobody()');
    expect(at('la', fell)).toEqual({ line: 'lamp', choices: [] });
    expect(at('la', on('lamp = 3\nwhile True:\n    pass'))).toBeUndefined();
    expect(at('la', on('lamp = 3\ninput()'))).toBeUndefined();
  });
});
