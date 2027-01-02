import type { Item } from '@coff/catalog';
import { wordsForPython } from '@coff/sketch';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { build as desk, load } from '../../../packages/project/test/desk.ts';
import { Trial } from '../../../packages/sketch/test/pi.ts';
import { PI } from '../src/commands-pi.ts';
import { COMMANDS, pythonCommand } from '../src/commands.ts';
import { CodePane } from '../src/parts/CodePane.tsx';
import { SerialSend } from '../src/parts/SerialSend.tsx';
import { helpAt, suggest } from '../src/writing.ts';

// The real one looks into the window as soon as it is loaded.
vi.mock('../src/store.ts', () => ({ useApp: (select: (s: object) => unknown) => select({ lang: 'en', history: { program: { past: [], future: [] } } }), useText: () => (t: { en: string }) => t.en }));

// They need the list of all parts, which only the build makes, or the store.
vi.mock('../src/parts/ChatAsk.tsx', () => ({ ChatAsk: () => null }));
vi.mock('../src/parts/Plotter.tsx', () => ({ Plotter: () => null }));
vi.mock('../src/parts/Editor.tsx', () => ({ default: ({ value }: { value: string }) => <pre>{value}</pre> }));

const pi = load('raspberry-pi/4-model-b') as Item;

describe('the program of a Raspberry Pi in the app', () => {
  const shown = (item: string, run: unknown = null, code?: string) => {
    const { project, items } = desk({ u: item }, []);
    if (code) project.items[0]!.code = code;
    const nothing = () => undefined;
    return renderToStaticMarkup(<CodePane project={project} items={items as Map<string, Item>} run={run as null} picked="u" onCode={nothing} onLanguage={nothing} onSwap={nothing} onPower={nothing} onClose={nothing} onShow={nothing} only={false} onOnly={undefined} blocks={false} onBlocks={nothing} handle={null} />);
  };
  it('is written in Python 3 and in nothing else', () => {
    const html = shown('raspberry-pi/4-model-b');
    expect(html).toContain('Python 3');
    // The words stand there in their colours.
    expect(html.replace(/<[^>]*>/g, '')).toContain('from gpiozero import LED');
    expect(html).toContain('Terminal');
    expect(html).not.toContain('MicroPython');
    expect(shown('raspberry-pi/pico')).toContain('MicroPython');
  });
  it('is said to have ended when it came to its last line', () => {
    const state = (source: string) => {
      const { board } = new Trial({ u: 'raspberry-pi/4-model-b' }, [], source).run(0.3);
      const run = { programs: new Map([['u', { source, more: {}, language: 'python' }]]), controller: () => board, paused: false, hand: () => undefined, hasPower: () => true };
      return /code-state[^>]*>([^<]*)/.exec(shown('raspberry-pi/4-model-b', run, source))![1];
    };
    expect(state('print("hi")')).toBe('Ended');
    expect(state('while True:\n    pass')).toBe('Running');
  });
  it('says what is missing when the board is off', () => {
    const run = { programs: new Map(), controller: () => undefined, paused: false, hand: () => undefined, hasPower: () => false, solved: { short: undefined, volts: () => undefined } };
    const html = shown('raspberry-pi/4-model-b', run, 'print(1)');
    expect(/code-state wrong[^>]*>([^<]*)/.exec(html)![1]).toBe('No power');
    expect(html).toContain('Plug the USB cable in');
  });
  it('is stopped with Ctrl+C', () => {
    const controller = { rate: undefined, window: undefined } as never;
    expect(renderToStaticMarkup(<SerialSend controller={controller} terminal />)).toContain('Ctrl+C');
    expect(renderToStaticMarkup(<SerialSend controller={controller} />)).not.toContain('Ctrl+C');
  });
});

describe('help for the libraries of a Raspberry Pi', () => {
  const HOW: Record<string, string> = { GPIO: 'import RPi.GPIO as x', PWM: 'import RPi.GPIO as GPIO\nx = GPIO.PWM(18, 50)', signal: 'import signal as x', SMBus: 'from smbus2 import SMBus\nx = SMBus(1)', SpiDev: 'from spidev import SpiDev\nx = SpiDev()', Flask: 'from flask import Flask\nx = Flask("a")' };
  it.each(Object.keys(PI))('%s', (name) => {
    const words = (source: string) => wordsForPython(source, pi);
    const path = name.split('.');
    const zero = path[0] === 'gpiozero' && path.shift();
    const [first, member] = path as [string?, string?];
    if (!first) return expect(words('').all.has('gpiozero')).toBe(true);
    const source = zero ? `from gpiozero import ${first}\nx = ${first}(1)` : HOW[first]!;
    expect(member ? words(source).members.get('x')?.has(member) : words(source).all.has(first)).toBe(true);
    expect(COMMANDS[`py ${name}`]!.tr).toBeTruthy();
  });
  it('tells the LED of gpiozero from the one of picozero', () => {
    expect(pythonCommand('from gpiozero import LED\nled = LED(1)', 'blink', 'led')).toBe('py gpiozero.LED.blink');
    expect(pythonCommand('from picozero import LED\nled = LED(1)', 'blink', 'led')).toBe('py LED.blink');
    const source = 'import RPi.GPIO as GPIO\nGPIO.setup(17, GPIO.OUT)';
    expect(helpAt(wordsForPython(source, pi), source, source.indexOf('setup') + 2, true)?.name).toBe('py GPIO.setup');
  });
  it('offers what a library has', () => {
    const source = 'from gpiozero import Bu';
    expect(suggest(wordsForPython(source, pi), source, source.length - 2, source.length, true, pi).map((w) => w.name)).toEqual(expect.arrayContaining(['Button', 'Buzzer']));
    // Python 3 has no execfile, MicroPython has one.
    expect(wordsForPython('', pi).all.has('execfile')).toBe(false);
    expect(wordsForPython('', load('raspberry-pi/pico') as Item).all.has('execfile')).toBe(true);
  });
});
