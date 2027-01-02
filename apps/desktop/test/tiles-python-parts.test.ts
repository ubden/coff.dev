import { build } from '@coff/sketch';
import { change, extend, offered, read, sites, tileOf, type Done, type Kind, type Speech, type Tree } from '@coff/tiles';
import { describe, expect, it } from 'vitest';
import { partOf, partTiles, weaveFor } from '../src/code/part-tiles.ts';
import type { Place } from '../src/code/types.ts';
import { blocks, PICO, placeOf } from './blocks-desk.ts';

/** Blocks for the parts on the desk of a program in Python: every one of them goes into the program, which still builds and is read as the same block again. */

const PARTS = { led: 'generic/led-5mm', r: 'generic/resistor', button: 'generic/push-button-6mm', arm: 'towerpro/sg90', far: 'generic/hc-sr04', lights: 'adafruit/neopixel-stick-8', buzzer: 'generic/buzzer-passive' };
/** The same parts on the pins of a board: LED, button, servo, trigger and echo, lights, buzzer, and where the board has a voltage and a ground. */
const wired = (board: string, [led, button, arm, trig, echo, lights, buzzer]: string[], power: string, ground: string, knob?: string): Place =>
  placeOf(
    {
      parts: { u: board, ...PARTS, ...(knob && { knob: 'generic/potentiometer' }) },
      wires: [
        ...[`u:${led} r:1`, 'r:2 led:A', `led:K u:${ground}`, `u:${button} button:1`, `button:3 u:${ground}`, `arm:Signal u:${arm}`, `arm:VCC u:${power}`, `arm:GND u:${ground}`],
        ...[`far:Trig u:${trig}`, `far:Echo u:${echo}`, `far:VCC u:${power}`, `far:GND u:${ground}`, `lights:DIN u:${lights}`, `lights:5V u:${power}`, `lights:GND u:${ground}`, `buzzer:+ u:${buzzer}`, `buzzer:- u:${ground}`],
        ...(knob ? [`u:${power} knob:3`, `knob:2 u:${knob}`, `knob:1 u:${ground}`] : []),
      ],
    },
    'python',
  );

const PI = 'raspberry-pi/4-model-b';
const DESKS: Record<string, { speech: Speech; place: Place; code: string }> = {
  'a micro:bit': {
    speech: 'microbit',
    place: wired('bbc/microbit-v2', ['P8', 'P2', 'P12', 'P13', 'P14', 'P16', 'P0'], '3V', 'GND', 'P1'),
    code: 'from microbit import *\n\nwhile True:\n    sleep(20)\n',
  },
  'a Pico': {
    speech: 'python',
    place: wired(PICO, ['GP15', 'GP14', 'GP13', 'GP12', 'GP11', 'GP10', 'GP9'], '3V3', 'GND1', 'GP26'),
    code: 'import time\n\nwhile True:\n    time.sleep(0.02)\n',
  },
  'a Raspberry Pi': {
    speech: 'pi',
    place: wired(PI, ['GPIO17', 'GPIO27', 'GPIO18', 'GPIO23', 'GPIO24', 'GPIO10', 'GPIO12'], '3V3_1', 'GND1'),
    code: 'from time import sleep\n\nwhile True:\n    sleep(0.02)\n',
  },
  'a Raspberry Pi with RPi.GPIO': {
    speech: 'pi',
    place: wired(PI, ['GPIO17', 'GPIO27', 'GPIO18', 'GPIO23', 'GPIO24', 'GPIO10', 'GPIO12'], '3V3_1', 'GND1'),
    code: 'import time\nimport RPi.GPIO as GPIO\n\nGPIO.setmode(GPIO.BCM)\nGPIO.setup(17, GPIO.OUT)\nGPIO.setup(27, GPIO.IN, pull_up_down=GPIO.PUD_UP)\n\nwhile True:\n    time.sleep(0.02)\n',
  },
};
type Lang = 'tr' | 'en';
const NO_PIECES: typeof blocks = [];

/** The sentence with the first word of every list in it. */
const said = (k: Kind, lang: Lang): string =>
  k.say[lang].replace(/\{(\w+)\}/g, (all, name: string) => {
    const blank = k.blanks?.[name];
    return blank?.is === 'choice' ? blank.of[0]!.say[lang] : all;
  });
/** Lines that are pushed in by more than one step. */
function jumps(text: string): string[] {
  const lines = text.split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
  const step = /\n([ \t]+)/.exec(text)![1]!.length;
  const deep = (l: string) => /^[ \t]*/.exec(l)![0].length;
  return lines.filter((l, i) => i > 0 && deep(l) > deep(lines[i - 1]!) + step);
}
const at = (place: Place, code: string): Place => ({ ...place, board: { ...place.board, code } });
const blocksOf = (place: Place, code: string, lang: Lang, pieces = NO_PIECES): readonly Kind[] => partTiles(code, at(place, code), lang, pieces);

/** The program with one more block: a command at the start of the loop, a value in a message there. */
function put(text: string, kind: Kind, { speech, place }: { speech: Speech; place: Place }, lang: Lang, pieces = NO_PIECES): Done {
  const go = (tree: Tree, step: Parameters<typeof change>[1]): Done => {
    const done = change(tree, step, lang);
    if (done.why) throw new Error(`${kind.id}: ${done.why.en}`);
    return done.needs ? extend(tree, done, weaveFor(tree.text, done.needs, at(place, tree.text))) : done;
  };
  const tree = read(text, speech, blocksOf(place, text, lang, pieces));
  const loop = tree.top.tiles.find((t) => t.kind === 'forever-always')!;
  const row = { into: loop.id, at: 0 };
  if (kind.shape !== 'value') return go(tree, { do: 'insert', kind: kind.id, at: row });
  const print = go(tree, { do: 'insert', kind: 'serial-print', at: row });
  const field = Object.keys(sites(print.tree).get(print.tile!)!.tile.fields)[0]!;
  return go(print.tree, { do: 'insert', kind: kind.id, at: { tile: print.tile!, field } });
}

describe.each(Object.entries(DESKS))('the parts of %s', (_, desk) => {
  it.each(['tr', 'en'] as const)('give blocks that build, in %s', (lang) => {
    const { code, place, speech } = desk;
    const kinds = blocksOf(place, code, lang);
    const known = new Set(offered(read(code, speech, kinds)).map((k) => k.id));
    const some = kinds.filter((k) => k.offer !== 'never');
    expect(some.length).toBeGreaterThan(10);
    for (const kind of some) {
      expect(known, kind.id).toContain(kind.id);
      expect(partOf(kind), kind.id).toBeDefined();
      const done = put(code, kind, desk, lang);
      const built = build(done.text, place.item, 'python', {});
      expect(built.problem?.text.en, `${kind.id}\n${done.text}`).toBeUndefined();
      expect(jumps(done.text), done.text).toEqual([]);
      if (kind.melts) continue;
      // Once the thing is there, its blocks have another id. They still belong to the same part.
      const after = blocksOf(place, done.text, lang);
      const tile = tileOf(read(done.text, speech, after), done.tile!)!;
      const now = after.find((k) => k.id === tile.kind);
      expect(now && partOf(now)?.uid, `${kind.id} ${tile.kind}\n${done.text}`).toBe(partOf(kind)!.uid);
      for (const line of code.split('\n').filter((l) => !/^(?:from|import) /.test(l))) expect(done.text).toContain(line);
    }
  });

  it('are in both languages', () => {
    for (const kind of blocksOf(desk.place, desk.code, 'tr')) {
      for (const lang of ['tr', 'en'] as const) expect(kind.say[lang].trim(), kind.id).not.toBe('');
      expect(said(kind, 'tr'), kind.id).not.toBe(said(kind, 'en'));
      const blanks = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(String).sort();
      expect(blanks(kind.say.tr), kind.id).toEqual(blanks(kind.say.en));
    }
  });
});

describe('a ready piece', () => {
  it.each([['four spaces', '    '], ['two spaces', '  '], ['tabs', '\t']])('comes into a program with %s as its own lines stand', (_, step) => {
    for (const [name, least] of [['a micro:bit', 15], ['a Pico', 15], ['a Raspberry Pi', 8]] as const) {
      const desk = DESKS[name]!;
      const code = desk.code.replace(/^ {4}/gm, step);
      const ready = blocksOf(desk.place, code, 'en', blocks).filter((k) => k.id.startsWith('ready:'));
      expect(ready.length).toBeGreaterThan(least);
      for (const kind of ready) {
        const { text } = put(code, kind, desk, 'en', blocks);
        expect(build(text, desk.place.item, 'python', {}).problem?.text.en, `${kind.id}\n${text}`).toBeUndefined();
        expect(jumps(text), `${kind.id}\n${text}`).toEqual([]);
      }
    }
  });
});
