import { build } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { A, B, School } from '../../../packages/sketch/test/microbit.ts';
import { applyEdit, blocksFor, planBlock, whyNot } from '../src/code/blocks.ts';
import type { Place } from '../src/code/types.ts';
import { blockOf, blocks, ESP32, placeOf } from './blocks-desk.ts';

/** Ready blocks in the own Python of a micro:bit: each in an empty program and in one of a lesson, and what they promise. */

const V2 = 'bbc/microbit-v2';
const WIRED = {
  'microbit-led': { parts: { led: 'generic/led-5mm', r: 'generic/resistor' }, wires: ['u:P8 r:1', 'r:2 led:A', 'led:K u:GND'] },
  'microbit-knob': { parts: { knob: 'generic/potentiometer' }, wires: ['u:3V knob:3', 'knob:2 u:P1', 'knob:1 u:GND'] },
} as Record<string, { parts: Record<string, string>; wires: string[] }>;
const placeFor = (id: string): Place => {
  const { parts, wires } = WIRED[id] ?? { parts: {}, wires: [] };
  return placeOf({ parts: { u: V2, ...parts }, wires }, 'python');
};
const bare = placeFor('');
const PROGRAM = 'from microbit import *\n\nwhile True:\n    if button_a.is_pressed():\n        print("A")\n    sleep(20)\n';

const codeOf = (id: string, source = '', lang: 'tr' | 'en' = 'en'): string => {
  const { edit, wrong } = planBlock(source, blockOf(id), {}, placeFor(id), lang);
  expect(wrong).toBeUndefined();
  return applyEdit(source, edit);
};
const play = (id: string): School => new School(codeOf(id), WIRED[id]?.parts, WIRED[id]?.wires);

describe('blocks on a micro:bit in Python', () => {
  for (const block of blocks.filter((b) => !whyNot(b, bare)))
    it(block.id, () => {
      for (const [source, lang, seconds] of [['', 'tr', 2], [PROGRAM, 'en', 1]] as const) {
        const code = codeOf(block.id, source, lang);
        const built = build(code, bare.item, 'python');
        expect(built.problem).toBeUndefined();
        expect(built.program!.warnings).toEqual([]);
        const t = new School(code, WIRED[block.id]?.parts, WIRED[block.id]?.wires).run(seconds);
        expect(t.board.problem?.text.en, code).toBeUndefined();
        // Only the compass has something to say: nobody calibrated it.
        if (block.id !== 'microbit-compass') expect(t.notes, code).toEqual([]);
      }
    });

  it('are those of the board and the ones without a part', () => {
    const ids = blocksFor([...blocks], bare).map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(['microbit-heart', 'microbit-radio', 'serial-value']));
    // Its Python has no Pin and no module for a display.
    expect(ids).not.toContain('blink');
    expect(whyNot(blockOf('oled-text'), bare)!.en).toMatch(/Arduino/);
    expect(whyNot(blockOf('microbit-heart'), { ...bare, language: 'arduino' })!.en).toMatch(/Python of a micro:bit/);
    expect(whyNot(blockOf('microbit-heart'), placeOf({ parts: { u: ESP32 }, wires: [] }, 'python'))!.tr).toMatch(/micro:bit/);
  });
});

describe('what they promise', () => {
  const on = (t: School) => t.lights().join('').replace(/0/g, '').length;

  it('beats like a heart', () => {
    const t = play('microbit-heart');
    expect([on(t.run(0.25)), on(t.run(0.5)), on(t.run(0.5))]).toEqual([6, 16, 6]);
  });
  it('counts presses and starts again', () => {
    const t = play('microbit-count').run(0.2);
    const zero = t.lights();
    const one = t.press([A]).lights();
    expect(one).not.toEqual(zero);
    expect(t.press([A]).lights()).not.toEqual(one);
    expect(t.press([B]).lights()).toEqual(zero);
  });
  it('is surprised by a shake', () => {
    const t = play('microbit-shake').run(0.3);
    const happy = t.lights();
    expect(t.sense({ shaking: 1 }).run(0.8).lights()).not.toEqual(happy);
    expect(t.sense({ shaking: 0 }).run(1.6).lights()).toEqual(happy);
  });
  it('moves the dot to the low side', () => {
    const t = play('microbit-level').run(0.3);
    expect(t.lights()[2]).toBe('00900');
    expect(t.sense({ roll: 80 }).run(0.5).lights()[2]).toBe('00009');
    expect(t.sense({ roll: 0, pitch: -80 }).run(0.5).lights().findIndex((row) => row.includes('9'))).not.toBe(2);
  });
  it('lights up in the dark', () => {
    const t = play('microbit-night').sense({ lux: 1000 }).run(0.5);
    expect(on(t)).toBe(0);
    expect(on(t.sense({ lux: 1 }).run(0.5))).toBe(25);
  });
  it('hears a clap', () => {
    const t = play('microbit-clap').run(0.5);
    expect(on(t)).toBe(0);
    expect(on(t.sense({ loudness: 95 }).run(0.3))).toBe(8);
    expect(on(t.sense({ loudness: 5 }).run(1))).toBe(8);
    expect(on(t.sense({ loudness: 95 }).run(0.3))).toBe(0);
  });
  it('points to the north', () => {
    const t = play('microbit-compass');
    // The first reading asks for the game with the lights: turned to every side they come on.
    for (let i = 0; i < 60 && !t.lights().every((r) => r === '99999'); i++) t.sense({ roll: 75 * Math.cos(i / 2), pitch: 75 * Math.sin(i / 2) }).run(0.3);
    const north = t.sense({ roll: 0, pitch: 0, heading: 0 }).run(2).lights();
    const east = t.sense({ heading: 90 }).run(1).lights();
    expect(north).toEqual(['00900', '09990', '90909', '00900', '00900']);
    expect(east).toEqual(['00900', '09000', '99999', '09000', '00900']);
  });
  it('plays at a touch of the logo, once', () => {
    const t = play('microbit-tune').run(0.3);
    expect(t.hertz).toBeUndefined();
    t.hold({ touched: ['LOGO'] }).run(0.15);
    expect(t.hertz).toBeCloseTo(262, 0);
    expect(t.run(2).hertz).toBeUndefined();
  });
  it('sends a smile to the other board', () => {
    const code = codeOf('microbit-radio');
    const t = new School({ u: code, v: code }).run(0.3).press([A]);
    expect(t.lights('v').join('')).toContain('9');
    expect(t.lights('u').join('')).not.toContain('9');
  });
  it('blinks an LED on a pin', () => {
    const t = play('microbit-led').run(0.2);
    expect(t.glow('led')).toBe(0);
    expect(t.run(0.45).glow('led')).toBeGreaterThan(0);
  });
  it('fills the display with the knob', () => {
    const t = play('microbit-knob').hold({ turned: 0 }, 'knob').run(0.3);
    expect(on(t)).toBe(0);
    expect(t.hold({ turned: 1 }, 'knob').run(0.3).lights()).toEqual(Array(5).fill('99999'));
    expect(on(t.hold({ turned: 0.5 }, 'knob').run(0.3))).toBe(10);
  });
});
