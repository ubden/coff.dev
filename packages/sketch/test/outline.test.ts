import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Item } from '@coff/catalog';
import { outline, outlineOfPython, wordsFor, wordsForPython } from '../src/index.ts';

const uno = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../boards/arduino/uno-r3/board.json'), 'utf8')) as Item;
const HEADER = `#pragma once
#include <Arduino.h>
#define BLINKS(n) ((n) * 2)

/** class Ghost { }; */
class Lamp : public Print {
public:
  explicit Lamp(int pin, bool turned = false);
  void on();
  int level() const { return _level; }
  static int made;
  size_t write(uint8_t c) override;
private:
  int _pin, _level = 0;
  void send();
};

enum class Mood { Calm, Wild };
typedef unsigned long moment;
using Count = int;
struct Point { float x, y; };
extern int total;
template <typename T> T larger(T a, T b) { return a > b ? a : b; }
`;
const SOURCE = `#include "Lamp.h"
static const int PINS[] = {3, 5, 6};
int total = 0;
Lamp::Lamp(int pin, bool turned) : _pin(pin) { pinMode(pin, OUTPUT); int hidden = 3; }
void Lamp::on() {
  if (_level) { return; }
}
Lamp desk(9, true), other(3);
LiquidCrystal lcd(12, 11, 5, 4, 3, 2);
Point middle = {1, 2};
int half(int raw);
int half(int raw) { return raw / 2; }
void setup() { desk.on(); }
void loop() {
`;

describe('what a program names', () => {
  it('knows functions, classes, constants and objects', () => {
    const all = outline(HEADER);
    const short = all.map((n) => `${n.kind} ${n.of ? `${n.of}.` : ''}${n.name}${n.closed ? ' closed' : ''}${n.whole ? '' : ' announced'}`);
    expect(short).toEqual([
      'macro BLINKS', 'class Lamp', 'function Lamp.Lamp announced', 'function Lamp.on announced', 'function Lamp.level', 'variable Lamp.made', 'function Lamp.write announced', 'variable Lamp._pin closed', 'function Lamp.send closed announced',
      'type Mood', 'type moment', 'type Count', 'class Point', 'variable Point.x', 'variable total announced', 'function larger',
    ]);
    for (const n of all) expect(HEADER.slice(n.at, n.at + n.name.length), n.name).toBe(n.name);
    expect(all.find((n) => n.name === 'Lamp')?.from).toBe('Print');
    expect(all.find((n) => n.of === 'Lamp' && n.name === 'Lamp')?.way).toBe('Lamp(int pin, bool turned = false)');
  });
  it('tells an object from a function', () => {
    const all = outline(SOURCE);
    expect(all.map((n) => `${n.kind} ${n.of ? `${n.of}.` : ''}${n.name}${n.whole ? '' : ' announced'}`)).toEqual(['variable PINS', 'variable total', 'function Lamp.Lamp', 'function Lamp.on', 'variable desk', 'variable lcd', 'variable middle', 'function half announced', 'function half', 'function setup', 'function loop']);
    for (const n of all) expect(SOURCE.slice(n.at, n.at + n.name.length), n.name).toBe(n.name);
  });
  it('survives everything that is half written', () => {
    for (const source of [HEADER, SOURCE]) for (let i = 0; i < source.length; i += 7) expect(() => outline(source.slice(0, i))).not.toThrow();
    for (const s of ['}}}}', '((((', '{{{{(', 'class', 'class {', 'enum', '#define', 'template <', 'operator (', '::x(', '= = = ;', 'a'.repeat(20000)]) expect(() => outline(s)).not.toThrow();
  });
  it('offers what the classes of the person can do', () => {
    const { all, members } = wordsFor(uno, SOURCE, [HEADER]);
    expect(all.get('half')).toMatchObject({ kind: 'own', ways: ['int half(int raw)'] });
    expect(all.get('Lamp')).toMatchObject({ kind: 'class', ways: ['Lamp(int pin, bool turned = false)', 'Lamp(int pin, bool turned)'] });
    expect([...members.get('desk')!.keys()].filter((n) => !/^(print|println|printf)$/.test(n))).toEqual(['write', 'on', 'level', 'made']);
    expect(members.get('middle')?.has('x')).toBe(true);
    // Those of the libraries stay as they are.
    expect(all.get('digitalWrite')?.kind).toBe('function');
  });
});

describe('the same in MicroPython', () => {
  const SCALE = `"""def ghost(): pass"""\nNOTES = {'C': 262}\n\nclass Player:\n    loud = 3\n    def __init__(self, pin):\n        self.pin = pin\n    def play(self, note, ms=200):\n        length = 3\n\ndef tone(n): return NOTES[n]\n`;
  it('knows functions, classes and names', () => {
    const all = outlineOfPython(SCALE);
    expect(all.map((n) => `${n.kind} ${n.of ? `${n.of}.` : ''}${n.name}`)).toEqual(['variable NOTES', 'class Player', 'variable Player.loud', 'function Player.__init__', 'function Player.play', 'function tone']);
    for (const n of all) expect(SCALE.slice(n.at, n.at + n.name.length), n.name).toBe(n.name);
  });
  it('knows the modules of the person', () => {
    const more = { files: [{ name: 'scale.py', text: SCALE }], libraries: [{ name: 'grove', language: 'python' as const, files: [{ name: 'grove/__init__.py', text: 'def led(): pass\n' }] }] };
    const words = wordsForPython('import scale\nfrom scale import Player\np = Player(15)\np.play("C")\nimport grove\n', undefined, more);
    expect([...words.members.get('scale')!.keys()]).toEqual(['NOTES', 'Player', 'tone'].filter((n) => words.members.get('scale')!.has(n)));
    expect(words.members.get('scale')?.get('tone')?.ways).toEqual(['tone(n)']);
    expect(words.members.get('p')?.get('play')?.ways).toEqual(['play(note, ms=200)']);
    expect(words.members.get('grove')?.has('led')).toBe(true);
    expect(words.inside?.('scale')?.has('Player')).toBe(true);
    expect(wordsForPython('im', undefined, more).all.get('scale')?.ways).toEqual(['import scale']);
  });
});
