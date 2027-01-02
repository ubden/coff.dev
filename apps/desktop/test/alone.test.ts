import { cablesOf, type AllHands } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build as desk } from '../../../packages/project/test/desk.ts';
import { allTogether, boardsOf, pulledOut, stateOf, withAlone } from '../src/boards-alone.ts';
import { withSaved } from '../src/saved.ts';
import { Run } from '../src/run.ts';

const UNO = 'arduino/uno-r3';
const { project, items } = desk({ a: UNO, b: UNO, l: 'generic/led-5mm' }, ['a:GND1 b:GND1']);

describe('boards by themselves', () => {
  it('are changed without touching what else a hand does', () => {
    const hands: AllHands = new Map([['a', { pressed: true } as never]]);
    const off = withAlone(hands, ['a', 'b'], { stopped: true });
    expect([off.get('a'), off.get('b')]).toEqual([{ pressed: true, stopped: true }, { stopped: true }]);
    expect(withAlone(off, ['b'], { stopped: true })).toBe(off);
    expect(pulledOut(withAlone(off, ['b', 'a'], { unplugged: true }))).toEqual(['a', 'b']);
    expect([...allTogether(off).values()]).toEqual([{ pressed: true }, {}]);
  });

  it('are those that run programs', () => expect(boardsOf(project, items)).toEqual(['a', 'b']));
});

describe('a desk with two boards', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  const frames = (n: number) => {
    for (let i = 0; i < n && next; i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
  };

  it('says for each of them what it does', () => {
    let hands: AllHands = new Map();
    const run = new Run(project, items, hands, () => undefined);
    run.onHands = (change) => run.follow(project, items, (hands = change(hands)));
    const count = (uid: string) => run.controller(uid)?.time ?? -1;
    for (const uid of ['a', 'b']) run.start(uid, 'void setup() {} void loop() { delay(1); }');
    frames(5);
    expect([stateOf(run, 'a'), stateOf(run, 'b')]).toEqual(['on', 'on']);
    run.alone(['a'], { stopped: true });
    frames(5);
    const [a, b] = [count('a'), count('b')];
    frames(20);
    expect(stateOf(run, 'a')).toBe('stopped');
    expect(count('a')).toBe(a);
    expect(count('b')).toBeGreaterThan(b);
    run.alone(['a'], { stopped: false, unplugged: true });
    frames(3);
    expect([stateOf(run, 'a'), stateOf(run, 'b')]).toEqual(['unplugged', 'on']);
    run.alone(['b'], { paused: true });
    frames(3);
    expect(stateOf(run, 'b')).toBe('paused');
  });
});

describe('what boards saved', () => {
  const keeps = { ...project, items: project.items.map((p) => (p.uid === 'a' ? { ...p, keeps: true as const } : p)) };
  const clock = (seconds: number, at: number) => [{ name: 'clock.json', text: JSON.stringify({ seconds, at }) }];

  it('goes into the project where somebody wants it', () => {
    const files = [{ name: 'eeprom/atmega328p', text: 'x' }];
    const next = withSaved(keeps, () => ({ kept: files, over: 0 }));
    expect(next.items.map((p) => p.kept)).toEqual([files, undefined, undefined]);
    expect(withSaved(next, () => ({ kept: [...files], over: 0 }))).toBe(next);
    expect(withSaved(next, () => ({ kept: [], over: 0 })).items[0]).not.toHaveProperty('kept');
  });

  it('takes the memory of a board and the card in its slot one by one', () => {
    const [own, card] = [[{ name: 'values.json', text: '{}' }], [{ name: 'log.txt', text: 'x' }]];
    const both = withSaved(keeps, () => ({ kept: own, stored: card, over: 0 }));
    expect(both.items[0]).toMatchObject({ kept: own, stored: card });
    const emptied = withSaved(both, () => ({ stored: [], over: 0 })).items[0]!;
    expect(emptied.stored).toEqual([]);
    expect(emptied).not.toHaveProperty('kept');
    // A board without a slot says nothing about a card.
    expect(withSaved(both, () => ({ kept: own, over: 0 }))).toBe(both);
  });

  it('takes a clock that only went on for the same', () => {
    const one = withSaved(keeps, () => ({ kept: clock(1000, 5000), over: 0 }));
    expect(withSaved(one, () => ({ kept: clock(1060, 5060), over: 0 }))).toBe(one);
    expect(withSaved(one, () => ({ kept: clock(1090, 5060), over: 0 }))).not.toBe(one);
  });
});

describe('a plug that is out', () => {
  it('lies beside its board, and the other one stays', () => {
    const plugs = (pulled: string) => cablesOf(project, items, undefined, pulled);
    const [before, after] = [plugs(''), plugs('a')];
    expect(before).toHaveLength(2);
    expect(JSON.stringify(after[0])).not.toBe(JSON.stringify(before[0]));
    expect(JSON.stringify(after[1])).toBe(JSON.stringify(before[1]));
    expect(JSON.stringify(plugs(''))).toBe(JSON.stringify(before));
  });
});
