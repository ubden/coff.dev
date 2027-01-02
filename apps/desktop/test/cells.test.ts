import type { End, Project } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Run } from '../src/run.ts';
import { spanWords } from '../src/texts-battery.ts';
import { itemsOf } from './scene.ts';

const place = (uid: string, item: string, props = {}) => ({ uid, item, at: [0, 0] as [number, number], rot: 0 as const, props });
const wire = (id: string, from: End, to: End) => ({ id, from, to, color: 'green' as const });

describe('batteries of a circuit that runs', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  const frames = (n: number, until = () => false) => {
    for (let i = 0; i < n && next && !until(); i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
  };

  it('get empty only when somebody lets their time pass faster', () => {
    const project: Project = {
      format: 1,
      name: '',
      items: [place('b', 'generic/battery-9v'), place('r', 'generic/resistor', { ohms: 900 })],
      wires: [wire('a', ['b', '+'], ['r', '1']), wire('c', ['r', '2'], ['b', '-'])],
    };
    const run = new Run(project, itemsOf(project), new Map(), () => undefined);
    frames(20);
    // A circuit at rest: the time stands still, and the current of this moment is the mean.
    expect(next).toBeUndefined();
    expect(run.drawnFrom('b')).toEqual({ amps: expect.closeTo(0.01, 4), seconds: undefined });
    expect(run.solved.volts('b', '+')).toBeCloseTo(9, 2);
    run.drain(21_600);
    frames(125);
    // Two seconds with six hours each, at about 10 mA out of 600 mAh.
    expect(run.batteries.age / 3600).toBeCloseTo(12, 0);
    expect(run.batteries.used('b')).toBeGreaterThan(0.17);
    expect(run.batteries.used('b')).toBeLessThan(0.23);
    frames(2000, () => !!run.drained);
    expect(run.drained).toMatchObject({ uid: 'b' });
    expect(run.drained!.board).toBeUndefined();
    expect(run.batteries.faster).toBe(0);
    expect(run.solved.volts('b', '+')).toBeLessThan(5.5);
    run.freshCells();
    frames(5);
    expect(run.batteries.used('b')).toBe(0);
    expect(run.solved.volts('b', '+')).toBeCloseTo(9, 2);
    run.stop();
  });

  it('let a board go off while there is still something in them', () => {
    const project: Project = {
      format: 1,
      name: '',
      items: [place('b', 'generic/battery-9v'), place('u', 'arduino/uno-r3')],
      wires: [wire('a', ['b', '+'], ['u', 'VIN']), wire('c', ['b', '-'], ['u', 'GND1'])],
    };
    const run = new Run(project, itemsOf(project), new Map(), () => undefined);
    run.start('u', 'void setup() { pinMode(13, OUTPUT); }\nvoid loop() { digitalWrite(13, HIGH); delay(200); digitalWrite(13, LOW); delay(200); }');
    frames(30);
    expect(run.hasPower('u')).toBe(true);
    run.drain(21_600);
    frames(3000, () => !!run.drained);
    expect(run.drained).toMatchObject({ uid: 'b', board: 'u' });
    expect(run.batteries.faster).toBe(0);
    expect(run.hasPower('u')).toBe(false);
    expect(run.batteries.used('b')).toBeLessThan(1);
    expect(run.drained!.volts).toBeGreaterThan(4.9);
    expect(run.drained!.volts).toBeLessThan(5.3);
    // Its maker says nothing about the whole board: the chip alone takes 9.2 mA, out of 600 mAh, and some is left.
    expect(run.takes('u')).toBeUndefined();
    expect(run.drained!.age / 3600).toBeGreaterThan(50);
    expect(run.drained!.age / 3600).toBeLessThan(600 / 9.2);
    run.freshCells();
    frames(10);
    expect(run.hasPower('u')).toBe(true);
    expect(run.drained).toBeUndefined();
    run.stop();
  });

  it('go on getting empty after the first of them is, until none has any volts left', () => {
    const project: Project = {
      format: 1,
      name: '',
      items: [place('small', 'generic/battery-9v'), place('q', 'generic/resistor', { ohms: 300 }), place('big', 'generic/battery-aa-4'), place('r', 'generic/resistor', { ohms: 100 })],
      wires: [wire('a', ['small', '+'], ['q', '1']), wire('c', ['q', '2'], ['small', '-']), wire('d', ['big', '+'], ['r', '1']), wire('e', ['r', '2'], ['big', '-'])],
    };
    const run = new Run(project, itemsOf(project), new Map(), () => undefined);
    run.drain(21_600);
    frames(3000, () => !!run.drained);
    expect(run.drained).toMatchObject({ uid: 'small' });
    const before = run.batteries.used('big');
    expect(before).toBeLessThan(0.95);
    // Whoever wants to know which one lasts longer lets the time go on.
    run.drain(21_600);
    frames(3000, () => !!run.drained);
    expect(run.drained).toMatchObject({ uid: 'big' });
    expect(run.solved.volts('small', '+')).toBeLessThan(3);
    run.drain(86_400);
    frames(3000, () => !run.batteries.faster);
    expect(run.batteries.faster).toBe(0);
    frames(40);
    for (const uid of ['small', 'big']) expect(run.solved.volts(uid, '+')).toBeCloseTo(0, 2);
    run.stop();
  });
});

describe('a long time in words', () => {
  it.each([
    [0.4, '0 saniye', '0 seconds'],
    [1, '1 saniye', '1 second'],
    [130, '2 dakika 10 saniye', '2 minutes 10 seconds'],
    [3600, '1 saat', '1 hour'],
    [18.7 * 3600, '19 saat', '19 hours'],
    [1.33 * 86_400, '1 gün 8 saat', '1 day 8 hours'],
    [1.995 * 86_400, '2 gün', '2 days'],
    [40 * 86_400, '1 ay 10 gün', '1 month 10 days'],
    [3.5 * 365.25 * 86_400, '3 yıl 6 ay', '3 years 6 months'],
  ])('%d seconds', (seconds, tr, en) => {
    expect([spanWords(seconds, 'tr'), spanWords(seconds, 'en')]).toEqual([tr, en]);
  });
});
