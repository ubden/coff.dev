import { build } from '@coff/sketch';
import { change, extend, offered, read, sample, sites, tileOf, type Kind, type Place as Spot, type Speech, type Tree } from '@coff/tiles';
import { describe, expect, it } from 'vitest';
import { load } from '../../../packages/tiles/test/python-programs.ts';
import { weave, type Way } from '../src/code/weave.ts';
import { byPart, partOf } from '../src/tiles/desk-kinds.ts';

/** Every block that a program in Python is offered: it goes into a program, brings what it needs, builds, and is read as itself again. */

const WAY: Way = { python: true, pins: new Map(), names: {}, isPin: () => false, own: [], first: false };
const START: Record<'python' | 'microbit' | 'pi', { board: string; code: string }> = {
  python: { board: 'raspberry-pi/pico-w', code: 'from machine import Pin\nfrom time import sleep\n\nled = Pin(25, Pin.OUT)\ncount = 0\n\n\ndef job():\n    print(1)\n\n\nasync def slow():\n    print(1)\n\n\nwhile True:\n    sleep(1)\n' },
  microbit: { board: 'bbc/microbit-v2', code: 'from microbit import *\n\ncount = 0\n\n\ndef job():\n    print(1)\n\n\nasync def slow():\n    print(1)\n\n\nwhile True:\n    sleep(100)\n' },
  pi: { board: 'raspberry-pi/5', code: 'from gpiozero import LED\nfrom time import sleep\n\nled = LED(17)\ncount = 0\n\n\ndef job():\n    print(1)\n\n\nasync def slow():\n    print(1)\n\n\nwhile True:\n    sleep(1)\n' },
};
const IN_JOB = new Set(['return', 'return-value', 'global', 'hand-out', 'hand-over']);
const WAITS = /^job-wait/;

/** The program and the place where this kind can go. */
function placeFor(kind: Kind, code: string, speech: Speech): { tree: Tree; at: Spot } {
  const find = (tree: Tree, test: (t: { kind: string; from: number }) => boolean): string => [...sites(tree).values()].find(({ tile }) => test(tile))!.tile.id;
  if (kind.shape === 'value') {
    const tree = read(code.replace('count = 0\n', 'count = 0\nthings = [0]\n'), speech);
    return { tree, at: { tile: find(tree, (t) => t.kind === 'list-make'), field: 'items.0' } };
  }
  if (kind.shape === 'arm') {
    const isElse = kind.id.startsWith('else');
    const tree = read(`${code}${isElse ? '    if count:\n        pass\n' : '    try:\n        pass\n    except ValueError:\n        pass\n'}`, speech);
    return { tree, at: { into: find(tree, (t) => t.kind === (isElse ? 'if' : 'try')), at: 1 } };
  }
  const tree = read(code, speech);
  const inside = WAITS.test(kind.id) ? code.indexOf('async def slow') : IN_JOB.has(kind.id) ? code.indexOf('def job') : code.indexOf('while True');
  return { tree, at: kind.shape === 'event' ? { into: '', at: 2 } : { into: find(tree, (t) => t.from === inside), at: 0 } };
}

describe.each(Object.entries(START))('the blocks for %s', (word, { board, code }) => {
  const speech = word as Speech;
  const item = load(board)!;
  const kinds = offered(read(code, speech), item.chip).filter((k) => k.id !== 'note');

  it('are many, and each has its own name', () => {
    expect(kinds.length).toBeGreaterThan(90);
    expect(new Set(kinds.map((k) => k.id)).size).toBe(kinds.length);
    for (const lang of ['tr', 'en'] as const) {
      const said = kinds.map((k) => `${k.shape} ${k.say[lang]} ${JSON.stringify(Object.entries(k.blanks ?? {}).filter(([, b]) => b.is === 'choice'))}`);
      expect(said.filter((s, i) => said.indexOf(s) !== i)).toEqual([]);
    }
  });

  it.each(['tr', 'en'] as const)('build and are read again, in %s', (lang) => {
    for (const kind of kinds) {
      const { tree, at } = placeFor(kind, code, speech);
      const first = change(tree, { do: 'insert', kind: kind.id, at }, lang);
      expect(first.why?.en, kind.id).toBeUndefined();
      if (first.why) continue;
      const done = first.needs ? extend(tree, first, weave(tree.text, first.needs, WAY).changes) : first;
      expect(tileOf(done.tree, done.tile!)?.kind, `${kind.id}\n${done.text}`).toBe(kind.id);
      expect(build(done.text, item, 'python', {}).problem?.text.en, `${kind.id}\n${done.text}`).toBeUndefined();
      expect(sample(tree, kind, lang)?.tile.kind, kind.id).toBe(kind.id);
    }
  });
});

describe('the blocks of parts', () => {
  it('stand under one heading for each part, and what belongs to none comes last', () => {
    const kinds = offered(read(START.microbit.code, 'microbit')).filter((k) => k.group === 'parts');
    const heads = byPart(kinds).map((k) => partOf(k)?.name.en ?? 'other').filter((name, i, all) => name !== all[i - 1]);
    expect(byPart(kinds)).toHaveLength(kinds.length);
    expect(heads).toEqual(['Display', 'Light and temperature', 'Buttons', 'Logo', 'Motion', 'Compass', 'Microphone', 'Speaker', 'Radio', 'Log of measurements', 'other']);
  });
});

describe('a block that means the same in every language', () => {
  it('speaks of the terminal on a Raspberry Pi, which has no serial monitor', () => {
    const said = (speech: Speech) => offered(read('print(1)\n', speech)).filter((k) => k.group === 'serial').map((k) => k.say.tr);
    expect(said('pi').filter((s) => s.startsWith('terminal'))).toHaveLength(4);
    for (const speech of ['python', 'microbit'] as const) expect(said(speech).filter((s) => s.startsWith('seri ekran'))).toHaveLength(4);
    const tree = read('print(1, 2)\n', 'pi');
    expect(tree.kinds.get(tree.top.tiles[0]!.kind)!.say.tr).toMatch(/^terminale /);
  });


  it('says the same, whatever the program is written in', () => {
    const ids = (speech: Speech, code: string) => new Set(offered(read(code, speech)).map((k) => k.id));
    const arduino = ids('arduino', 'void setup() {\n}\n\nvoid loop() {\n}\n');
    for (const [speech, { code }] of Object.entries(START)) {
      const shared = [...ids(speech as Speech, code)].filter((id) => arduino.has(id));
      expect(shared, speech).toEqual(expect.arrayContaining(['if', 'else', 'repeat', 'while', 'serial-line', 'random', 'set', 'change', 'compare', 'both', 'function', 'call']));
    }
  });
});
