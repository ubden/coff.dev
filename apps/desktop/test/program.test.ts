import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Item } from '@coff/catalog';
import { wordsFor } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { IDF } from '../src/commands-idf.ts';
import { COMMANDS } from '../src/commands.ts';
import { highlight, plainWay } from '../src/highlight.ts';

const load = (path: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8')) as Item;
const uno = load('boards/arduino/uno-r3/board.json');
const esp32 = load('boards/doit/esp32-devkit-v1/board.json');
const pico = load('boards/raspberry-pi/pico/board.json');

describe('colours of a program', () => {
  it('lose no character, also of an unfinished one', () => {
    for (const text of ['int a = 5; // on\n"open\n\'c\' /* open', '#include <Servo.h>\nvoid setup(){analogWrite(9,0x1F);}', 'ışık = "ç";\t\n', ''])
      for (const python of [false, true])
        expect(
          highlight(text, python)
            .map(([w]) => w)
            .join(''),
        ).toBe(text);
  });
  it('know comments, texts, numbers and commands', () => {
    const ink = Object.fromEntries(highlight('const int LED = 13; // if\nSerial.println("if (1)"); digitalWrite(LED, HIGH);').map(([w, i]) => [w, i]));
    expect(ink).toMatchObject({ const: 'type', 13: 'number', '// if': 'note', '"if (1)"': 'text', println: 'command', digitalWrite: 'command', HIGH: 'fixed' });
  });
});

describe('words for the editor', () => {
  it('name what the board and the program know', () => {
    const { all, members } = wordsFor(uno, 'int ledPin = 3; // secret\nvoid blink() {}');
    expect(all.get('analogRead')?.ways).toEqual(['int analogRead(uint8_t pin)']);
    expect(all.get('A0')?.kind).toBe('constant');
    expect(all.get('ledPin')?.kind).toBe('own');
    expect(all.has('secret')).toBe(false);
    expect(all.has('touchRead')).toBe(false);
    expect(wordsFor(esp32, '').all.has('touchRead')).toBe(true);
    expect(members.get('Serial')?.has('println')).toBe(true);
    expect(wordsFor(uno, 'String name = "a";').members.get('name')?.has('toInt')).toBe(true);
  });
  it('are shown without their types', () => {
    expect(plainWay('int analogRead(uint8_t pin)')).toBe('analogRead(pin)');
    expect(plainWay('void tone(uint8_t pin, unsigned int hertz, unsigned long ms = 0)')).toBe('tone(pin, hertz, ms)');
    expect(plainWay('unsigned long millis()')).toBe('millis()');
  });
  it('are explained in both languages, and only where they exist', () => {
    const words = new Set([...wordsFor(uno, '#include <Wire.h>\n').all.keys(), ...wordsFor(esp32, '').all.keys(), ...wordsFor(pico, '#include <hardware/pio.h>\n#include <hardware/pwm.h>\n#include <pico/multicore.h>').all.keys()]);
    const { members } = wordsFor(uno, '#include <Wire.h>\n#include <SPI.h>\n');
    const language = ['setup', 'loop', 'sizeof', 'if', 'else', 'for', 'while', 'int', 'long', 'float', 'bool', 'byte', 'String', 'const', 'void'];
    for (const [name, text] of Object.entries(COMMANDS)) {
      expect(text.tr && text.en, name).toBeTruthy();
      // Those of ESP-IDF have a test of their own: code-idf.test.ts.
      if (name in IDF) continue;
      const [owner, member] = name.split('.');
      expect(member ? members.get(owner!)?.has(member) : words.has(name) || language.includes(name), name).toBe(true);
    }
  });
});
