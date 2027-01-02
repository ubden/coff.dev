import type { Item } from '@coff/catalog';
import { itemGrips, type AllHands, type Grip } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { grasp } from '../src/grasp.ts';

const item = (path: string): Item => JSON.parse(readFileSync(resolve(import.meta.dirname, '../../..', path), 'utf8'));

/** A hand on one place of a part, and what it left behind. */
function hand(of: Item, which: (g: Grip) => boolean = () => true, run = { paused: false, reset: vi.fn() }) {
  let hands: AllHands = new Map();
  const grip = itemGrips(of).find(which)!;
  return {
    run,
    grip,
    get now() {
      return hands.get('x') ?? {};
    },
    hold: (at = grip.at, keep = false, finger = false) => grasp({ run, uid: 'x', item: of, grip, at, keep, finger, hands, setHands: (change) => void (hands = change(hands)) }),
  };
}

describe('hands in the drawing', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
  afterEach(() => void vi.useRealTimers());

  it('holds a button as long as the hand is on it, and not shorter than a program can see', () => {
    const h = hand(item('parts/generic/push-button-6mm/part.json'));
    const held = h.hold();
    expect(h.now.closed).toEqual([0]);
    held.up();
    vi.advanceTimersByTime(80);
    expect(h.now.closed).toEqual([0]);
    vi.advanceTimersByTime(20);
    expect(h.now.closed).toEqual([]);
  });

  it('leaves a button down with Shift, until the next click', () => {
    const h = hand(item('parts/generic/push-button-6mm/part.json'));
    h.hold(undefined, true).up();
    vi.advanceTimersByTime(500);
    expect(h.now.closed).toEqual([0]);
    h.hold().up();
    vi.advanceTimersByTime(500);
    expect(h.now.closed).toEqual([]);
  });

  it('keeps several fingers on a touch pad: with Shift, or after a lasting touch on a screen', () => {
    const pad = (n: number) => (g: Grip) => g.does === 'feel' && g.level === n;
    const keypad = item('parts/generic/ttp229-touch-keypad/part.json');
    let hands: AllHands = new Map();
    const hold = (n: number, keep = false, finger = false) => grasp({ run: { paused: false, reset: vi.fn() }, uid: 'x', item: keypad, grip: itemGrips(keypad).find(pad(n))!, at: [0, 0], keep, finger, hands, setHands: (change) => void (hands = change(hands)) });
    const fingers = () => hands.get('x')?.fingers;
    hold(3, true).up();
    const second = hold(7);
    expect(fingers()).toEqual([3, 7]);
    second.up();
    vi.advanceTimersByTime(200);
    expect(fingers()).toEqual([3]);
    expect(hands.get('x')?.sense).toEqual({ fields: 3 });
    // A finger that rests stays, a mouse button that is held does not.
    for (const finger of [true, false]) {
      const long = hold(9, false, finger);
      vi.advanceTimersByTime(900);
      long.up();
      vi.advanceTimersByTime(200);
      expect(fingers()).toEqual(finger ? [3, 9] : [3]);
      if (finger) hold(9).up();
    }
    hold(3).up();
    expect(fingers()).toEqual([]);
    expect(hands.get('x')?.sense).toEqual({ fields: 0 });
  });

  it('leaves a button down while the time stands still', () => {
    const h = hand(item('parts/generic/push-button-6mm/part.json'), undefined, { paused: true, reset: vi.fn() });
    h.hold().up();
    vi.advanceTimersByTime(500);
    expect(h.now.closed).toEqual([0]);
  });

  it('turns a knob around its axis, but not beyond its ends', () => {
    const h = hand(item('parts/generic/potentiometer/part.json'));
    const [x, y] = h.grip.at;
    const held = h.hold([x, y - 3]);
    held.move([x + 3, y]);
    expect(h.now.turned).toBeCloseTo(0.5 + 90 / 280);
    for (const at of [[x, y + 3], [x - 3, y], [x, y - 3]] as [number, number][]) held.move(at);
    expect(h.now.turned).toBe(1);
    held.move([x - 3, y]);
    expect(h.now.turned).toBeCloseTo(1 - 90 / 280);
  });

  it('counts the notches of an encoder', () => {
    const h = hand(item('parts/generic/rotary-encoder-ky-040/part.json'));
    const [x, y] = h.grip.at;
    const held = h.hold([x, y - 3]);
    held.move([x + 3, y]);
    expect(h.now.sense).toEqual({ notches: 5 });
    held.move([x, y - 3]);
    held.up();
    expect(h.now.sense).toEqual({ notches: 0 });
    expect(h.now.closed).toBeUndefined();
  });

  it('presses the shaft of an encoder with a click', () => {
    const h = hand(item('parts/generic/rotary-encoder-ky-040/part.json'));
    h.hold().up();
    expect(h.now.closed).toEqual([2]);
    vi.advanceTimersByTime(100);
    expect(h.now).toEqual({ closed: [] });
  });

  it('pushes a stick, which springs back, and presses it when nothing moves', () => {
    const h = hand(item('parts/generic/joystick-ky-023/part.json'));
    const [x, y] = h.grip.at;
    const far = h.grip.size[0];
    let held = h.hold();
    held.move([x + far, y]);
    expect(h.now).toMatchObject({ sense: { across: 100, along: 0 } });
    held.up();
    expect(h.now).toMatchObject({ sense: { across: 0, along: 0 } });
    expect(h.now.closed ?? []).toEqual([]);
    held = h.hold();
    vi.advanceTimersByTime(500);
    expect(h.now.closed).toEqual([0]);
    held.up();
    vi.advanceTimersByTime(100);
    expect(h.now.closed).toEqual([]);
  });

  it('presses the buttons of a board', () => {
    const esp = item('boards/espressif/esp32-devkitc-v4/board.json');
    const boot = hand(esp, (g) => g.does === 'press');
    const held = boot.hold();
    expect(boot.now.pressed).toEqual(['GPIO0']);
    held.up();
    vi.advanceTimersByTime(100);
    expect(boot.now.pressed).toEqual([]);
    const reset = hand(esp, (g) => g.does === 'reset');
    reset.hold().up();
    expect(reset.run.reset).toHaveBeenCalledWith('x');
  });
});
