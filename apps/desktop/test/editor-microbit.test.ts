import { build, wordsForPython } from '@coff/sketch';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { load } from '../../../packages/project/test/desk.ts';
import { MICROBIT } from '../src/commands-microbit.ts';
import { patternOf, valuesFor } from '../src/code/cm-calls.ts';
import { values } from '../src/code/cm-complete.ts';
import { repair, strangers } from '../src/code/cm-repairs.ts';
import { applyEdit } from '../src/code/blocks.ts';
import { COMMANDS, pythonCommand } from '../src/commands.ts';
import { helpAt, suggest } from '../src/writing.ts';

/** What the code window knows about the own Python of a micro:bit. */

const v2 = load('bbc/microbit-v2') as Item;
const pico = load('raspberry-pi/pico') as Item;
const offered = (source: string, item = v2) => suggest(wordsForPython(source, item), source, source.length - /\w*$/.exec(source)![0].length, source.length, true, item, 60).map((w) => w.name);
const help = (source: string, word: string) => helpAt(wordsForPython(source, v2), source, source.lastIndexOf(word) + 1, true);

describe('words of a micro:bit', () => {
  it.each(Object.keys(MICROBIT))('%s is there and explained', (name) => {
    const path = name.replace(/^microbit\./, '').split('.');
    const words = wordsForPython('from microbit import *\nimport music, radio, audio, speech, log, power\nfrom neopixel import NeoPixel\n', v2);
    const [first, member] = path as [string, string?];
    const owner = first === 'pin' ? 'pin0' : first === 'button' ? 'button_a' : first;
    expect(member ? words.members.get(owner)?.has(member) : words.all.has(owner)).toBe(true);
    const { tr, en } = COMMANDS[`py ${name}`]!;
    for (const text of [tr, en]) expect(text).toMatch(/^[^!—]+$/);
    expect(tr).not.toBe(en);
  });

  it('offers what stands behind a dot', () => {
    expect(offered('from microbit import *\ndisplay.s')).toEqual(['show', 'scroll', 'set_pixel']);
    expect(offered('from microbit import *\nbutton_a.').slice(0, 3)).toEqual(['is_pressed', 'was_pressed', 'get_presses']);
    expect(offered('from microbit import *\ndisplay.show(Image.HE')).toEqual(['HEART', 'HEART_SMALL']);
    expect(offered('import microbit\nmicrobit.disp')).toEqual(['display']);
    expect(offered('import microbit\nmicrobit.display.scr')).toEqual(['scroll']);
    expect(offered('import radio\nradio.se')).toEqual(['send', 'send_bytes']);
    expect(offered('from microbit import *\nLAMP = pin0\nLAMP.write_a')).toEqual(['write_analog']);
    // Only three pins and the logo feel a finger, and this Python has no Pin.
    expect(offered('from microbit import *\npin8.is_t')).toEqual([]);
    expect(offered('from machine import P')).toEqual([]);
  });
  it('offers names and modules of this board only', () => {
    expect(offered('from microbit import *\nacc')).toContain('accelerometer');
    expect(offered('import mu')).toContain('music');
    expect(offered('import ne')).toEqual(['neopixel']);
    expect(offered('import mu', pico)).not.toContain('music');
    expect(offered('import net')).toEqual([]);
  });
  it('explains the command at the cursor', () => {
    expect(help('from microbit import *\nsleep(500)', 'sleep')).toMatchObject({ name: 'py microbit.sleep', way: 'sleep(ms)' });
    expect(help('from time import sleep\nsleep(5)', 'sleep')?.name).toBe('py time.sleep');
    expect(help('from microbit import *\nLAMP = pin0\nLAMP.write_digital(1)', 'write_digital')?.name).toBe('py microbit.pin.write_digital');
    expect(help('import microbit\nmicrobit.button_b.was_pressed()', 'was_pressed')?.name).toBe('py microbit.button.was_pressed');
    expect(help('import music\nmusic.play(music.ODE)', 'play')?.name).toBe('py microbit.music.play');
    // A radio of another kind has other commands.
    expect(pythonCommand('from nrf24l01 import NRF24L01\nradio = NRF24L01(1, 2, 3)', 'send', 'radio')).not.toBe('py microbit.radio.send');
  });
  it('offers what fits between the brackets', () => {
    expect(valuesFor('show', 'image', true)[0]).toBe('Image.HEART');
    expect(valuesFor('show', 'image', true, 'import microbit\n')[0]).toBe('microbit.Image.HEART');
    const source = 'import microbit\nmicrobit.display.sh';
    const word = wordsForPython(source, v2).members.get('display')!.get('show')!;
    expect(patternOf(word, source, source.length - 2, source.length, true)).toContain('microbit.Image.HEART');
  });
  it('puts the usual pictures above all the others', () => {
    const usual = (source: string) => {
      const found = values(source, source.length, true, wordsForPython(source, v2), false);
      return found && [source.slice(0, found.from), ...found.names];
    };
    // Behind the dot the list begins where that of all pictures begins, so that both become one.
    expect(usual('from microbit import *\ndisplay.show(Image.H')).toEqual(['from microbit import *\ndisplay.show(Image.', 'HEART', 'HAPPY']);
    expect(offered('from microbit import *\ndisplay.show(Image.H')).toEqual(expect.arrayContaining(['HEART_SMALL', 'HOUSE']));
    expect(usual('import microbit\nmicrobit.display.show(microbit.Image.S')).toEqual(['import microbit\nmicrobit.display.show(microbit.Image.', 'SAD']);
    expect(usual('import microbit\nmicrobit.display.show(Image.S')).toEqual(['import microbit\nmicrobit.display.show(', 'microbit.Image.SAD']);
    expect(usual('from microbit import *\ndisplay.show(Im')?.slice(0, 2)).toEqual(['from microbit import *\ndisplay.show(', 'Image.HEART']);
  });
  it('puts usual mistakes right', () => {
    const mended = (source: string) => {
      const p = build(source, v2, 'python').program!.warnings[0]!;
      const fix = repair(source, p, true).fix!;
      return applyEdit(source, fix.edit);
    };
    expect(mended('display.show(1)\n')).toBe('from microbit import *\ndisplay.show(1)\n');
    expect(mended('from microbit import *\nmusic.play(music.ODE)\n')).toBe('from microbit import *\nimport music\nmusic.play(music.ODE)\n');
    expect(mended('from microbit import *\nif button_a.is_pressed:\n    print(1)\n')).toBe('from microbit import *\nif button_a.is_pressed():\n    print(1)\n');
    const old = 'from microbit import *\nt = 20\ndisplay.scroll(f"{t:.1f} C")\n';
    expect(applyEdit(old, repair(old, build(old, v2, 'python').problem!, true).fix!.edit)).toBe('from microbit import *\nt = 20\ndisplay.scroll("{:.1f} C".format(t))\n');
    expect(strangers('from microbit import *\ndisplay.show(Image.HAERT)\n', v2).map((s) => s.says.en)).toEqual([expect.stringMatching(/Did you mean "HEART"/)]);
  });
  it('knows every word that a class uses', () => {
    const source = 'from microbit import *\nimport music\n\nwhile True:\n    if button_a.was_pressed():\n        music.play(music.POWER_UP)\n    display.show(Image.YES if pin_logo.is_touched() else Image.NO)\n    sleep(20)\n';
    const words = wordsForPython(source, v2);
    expect([...words.all.values()].filter((w) => w.kind === 'own').map((w) => w.name).filter((n) => !/^[A-Z]|_pressed|_touched|play|show/.test(n))).toEqual([]);
    expect(build(source, v2, 'python').program!.warnings).toEqual([]);
  });
});
