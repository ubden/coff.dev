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
