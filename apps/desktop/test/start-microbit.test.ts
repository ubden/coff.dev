import { boardOf, build } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { A, School } from '../../../packages/sketch/test/microbit.ts';
import { blinkFor, STARTER_MICROBIT, startsIn } from '../src/code/start.ts';
import { Trial } from '../../../packages/sketch/src/trial.ts';
import { itemOf } from './code-links-place.ts';

const V2 = 'bbc/microbit-v2';

describe('a new program on a micro:bit', () => {
  it('begins in its own Python, on no other board', () => {
    expect(startsIn(itemOf(V2))).toBe('python');
    for (const id of ['arduino/uno-r3', 'raspberry-pi/pico', 'doit/esp32-devkit-v1', 'raspberry-pi/4-model-b']) expect(startsIn(itemOf(id)), id).toBeUndefined();
    expect(boardOf(itemOf(V2), 'arduino')).toBeDefined();
  });
  it.each(['tr', 'en'] as const)('shows a heart and answers to the button (%s)', (lang) => {
    const code = STARTER_MICROBIT[lang];
    expect(build(code, itemOf(V2), 'python').program!.warnings).toEqual([]);
    const t = new School(code).run(0.5);
    const heart = ['09090', '99999', '99999', '09990', '00900'];
    expect(t.lights()).toEqual(heart);
    expect(t.press([A]).run(1).lights()).not.toEqual(heart);
    expect(t.run(6).lights()).toEqual(heart);
    expect(t.notes).toEqual([]);
  });
  it('blinks a light that is there in an Arduino program', () => {
    const item = itemOf(V2);
    const project = { format: 1 as const, name: '', items: [{ uid: 'b', item: V2, at: [0, 0] as [number, number], rot: 0 as const }], wires: [] };
    const trial = new Trial({ project, code: blinkFor(item, 'arduino')! }, new Map([[V2, item]]), 'en');
    const level = () => trial.rig.wiring.device('b')!.light('0,0')?.level ?? 0;
    trial.run(0.2);
    expect(level()).toBeGreaterThan(0.9);
    trial.run(0.5);
    expect(level()).toBeLessThan(0.1);
    expect(blinkFor(item, 'python')).toBeUndefined();
  });
});
