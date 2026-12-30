import type { Item } from '@coff/catalog';
import { emptyProject, itemGrips, type Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Fingers, keyOf, keyText, pressedBy, printedKeys } from '../src/keys.ts';

const item = (path: string): Item => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8'));
const [button, pad] = [item('parts/generic/push-button-6mm/part.json'), item('parts/generic/keypad-4x4/part.json')];
const items = new Map([[button.id, button], [pad.id, pad]]);
const pressed = (key: string, more = {}) => keyOf({ key, ctrlKey: false, altKey: false, metaKey: false, ...more });

describe('keys of the keyboard for buttons', () => {
  it('leaves shortcuts and keys of the system alone', () => {
    expect(pressed('B')).toBe('b');
    expect(pressed(' ')).toBe(' ');
    expect(pressed('ArrowUp')).toBe('ArrowUp');
    for (const key of ['Escape', 'Tab', 'F5', 'Shift']) expect(pressed(key), key).toBeUndefined();
    expect(pressed('s', { ctrlKey: true })).toBeUndefined();
    expect(['b', ' ', 'ArrowUp', 'Enter'].map((k) => keyText(k, (t) => t.en))).toEqual(['B', 'Space', '↑', 'Enter']);
  });

  it('finds the buttons of a key', () => {
    const place = { at: [0, 0] as [number, number], rot: 0 as const };
    const keys = printedKeys(itemGrips(pad))!;
    const project: Project = { ...emptyProject('x'), items: [{ uid: 'a', item: button.id, ...place, keys: { 'press:0': '5' } }, { uid: 'b', item: button.id, ...place }, { uid: 'p', item: pad.id, ...place, keys }] };
    expect(pressedBy('5', project, items).map((p) => [p.uid, p.grip.label])).toEqual([['a', undefined], ['p', '5']]);
    expect(pressedBy('d', project, items).map((p) => p.grip.label)).toEqual(['D']);
    expect(pressedBy('z', project, items)).toEqual([]);
    expect(printedKeys(itemGrips(button))).toBeUndefined();
  });

  it('holds a button as long as the key is down', () => {
    const [fingers, up] = [new Fingers(), vi.fn()];
    const hold = vi.fn(() => [{ move: () => {}, up }]);
    expect(fingers.press('a', hold)).toBe(true);
    // The keyboard repeats a key that stays down.
    expect(fingers.press('a', hold)).toBe(true);
    expect(hold).toHaveBeenCalledTimes(1);
    expect(up).not.toHaveBeenCalled();
    fingers.lift('a');
    fingers.lift('a');
    expect(up).toHaveBeenCalledTimes(1);
    expect(fingers.press('b', () => [])).toBe(false);
    fingers.press('a', hold);
    fingers.liftAll();
    expect(up).toHaveBeenCalledTimes(2);
  });
});
