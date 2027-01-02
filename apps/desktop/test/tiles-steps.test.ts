import { boardOf, build, runsLinux, type More } from '@coff/sketch';
import { codeOf, offered, read, sites, type Kind, type Site, type Speech, type Step, type Tree } from '@coff/tiles';
import { describe, expect, it } from 'vitest';
import { partTiles, weaveFor } from '../src/code/part-tiles.ts';
import type { Place } from '../src/code/types.ts';
import { hereOn, readyFor } from '../src/tiles/here.ts';
import { pinFor } from '../src/tiles/pins.ts';
import { troubleOn } from '../src/tiles/sound.ts';
import { act, changesIn, type Ways } from '../src/tiles/work.ts';
import { apply, desk, lesson, LESSONS, ownPlaces } from './code-links-place.ts';

/** Random steps on the real lessons, one after the other as a person takes them: after each one the program builds as before, or the step said why not. */

// Always the same dice, so that a failed test fails again.
let seed = 0;
const dice = (n: number): number => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = <T>(of: readonly T[]): T => of[dice(of.length)]!;

const speechOf = ({ item, language }: Place): Speech => (language !== 'python' ? 'arduino' : runsLinux(item) ? 'pi' : boardOf(item, 'python')?.chip.family === 'microbit' ? 'microbit' : 'python');

interface Program {
  name: string;
  text: string;
  place: Place;
  more: More;
  speech: Speech;
}
const PROGRAMS: readonly Program[] = LESSONS.flatMap((id) => {
  const l = lesson(id);
  const out: Program[] = [];
  const one = (name: string, text: string, place: Place, more: More): void => void out.push({ name, text, place: { ...place, board: { ...place.board, code: text } }, more: { ...more, options: place.board.options }, speech: speechOf(place) });
  if (l.place && l.code) one(id, l.code.en, l.place, l.more);
  for (const p of ownPlaces(id)) one(`${id}, ${p.board.uid}`, p.board.code!, p, { files: p.board.files, libraries: p.project.libraries });
  return out;
});

const ODD = ['ğüşİ 😀', 'C:\\', 'two\nlines', '"""', '*/ <b>x</b>', '# //', ''];
function stepOn(tree: Tree, place: Place, isHere: (name: string) => boolean): Step | undefined {
  const all = [...sites(tree).values()];
  const kinds = offered(tree, boardOf(place.item, place.language)?.chip.family, isHere);
  const { tile, mouth, field, parent }: Site = pick(all);
  const row = (): { into: string; at: number } => {
    const s = pick([undefined, ...all.filter((x) => x.tile.mouth)]);
    return { into: s?.tile.id ?? '', at: dice((s?.tile.mouth ?? tree.top).tiles.length + 1) };
  };
  const fields = (kind: Kind): Record<string, string> => {
    const pins = Object.entries(kind.blanks ?? {}).flatMap(([name, b]) => (b.is === 'value' && b.pin ? [[name, pinFor(tree.text, place, b.pin, kind.shape === 'value')] as const] : []));
    return { ...readyFor(tree, kind, isHere), ...Object.fromEntries(pins.flatMap(([name, pin]) => (pin === undefined ? [] : [[name, pin]]))) };
  };
  const line = pick(kinds.filter((k) => k.shape === 'line' || k.shape === 'mouth' || k.shape === 'event'));
  const steps: Step[] = [
    { do: 'remove', tile: tile.id },
    { do: 'insert', kind: line.id, fields: fields(line), at: line.shape === 'event' ? { into: '', at: dice(tree.top.tiles.length + 1) } : row() },
    { do: 'write', tile: tile.id, text: pick(['(', codeOf(tree, tile.id)!, `${codeOf(tree, tile.id)!} `, 'x = 1']) },
  ];
  if (mouth || tile.shape === 'arm') steps.push({ do: 'note', tile: tile.id, where: pick(['above', 'behind'] as const), text: pick(ODD) });
  if (mouth) steps.push({ do: 'move', tile: tile.id, count: 1 + dice(3), at: row() }, { do: 'copy', tile: tile.id, count: 1 + dice(2) }, { do: 'paste', text: codeOf(tree, tile.id)!, at: row() });
  if (field !== undefined) {
    const value = pick(kinds.filter((k) => k.shape === 'value'));
    steps.push({ do: 'insert', kind: value.id, fields: fields(value), at: { tile: parent!.id, field } }, { do: 'copy', tile: tile.id, at: { tile: parent!.id, field } });
  }
  return pick(steps);
}

describe('many steps, one after the other', () => {
  it.each<[Speech, number, number]>([['arduino', 1, 23], ['arduino', 2, 23], ['python', 3, 16], ['pi', 4, 4], ['microbit', 5, 3]])('on the lessons in %s: the program still builds, or the step says why not (%i)', (speech, start, each) => {
    seed = start;
    let [taken, refused] = [0, 0];
    for (const [i, { name, text, place, more }] of PROGRAMS.filter((p) => p.speech === speech).entries()) {
      if (i % each !== start % each) continue;
      const problem = (code: string): string | undefined => build(code, place.item, place.language, more).problem?.text.en;
      if (problem(text)) continue;
      const isHere = hereOn(place);
      const ways: Ways = { lang: 'en', weave: (source, needs) => weaveFor(source, needs, place), trouble: troubleOn({ ...place, board: { ...place.board, ...(more.files && { files: [...more.files] }) } }) };
      let tree = read(text, speech, partTiles(text, place, 'en'));
      for (let n = 0; n < 12 && tree.top.tiles.length; n++) {
        const step = stepOn(tree, place, isHere);
        if (!step) continue;
        const what = `${name} ${JSON.stringify(step)}`;
        const after = act({ tree, loose: [] }, 'p', step, ways);
        if (after.why) {
          refused++;
          expect(after.why.tr && after.why.en, what).toBeTruthy();
          continue;
        }
        taken++;
        expect(apply(tree.text, { changes: after.changes } as Parameters<typeof apply>[1]), what).toBe(after.tree.text);
        // What a person writes alone may be wrong, as in the editor. Blocks that are put, moved or taken away never break the program.
        if (problem(after.tree.text)) {
          expect(['write', 'set', 'note'], `${what}\n${problem(after.tree.text)}\n${JSON.stringify(after.changes)}`).toContain(step.do);
          expect(step.do, `${what}\n${problem(after.tree.text)}`).not.toBe('note');
          continue;
        }
        tree = read(after.tree.text, speech, partTiles(after.tree.text, place, 'en'));
      }
    }
    expect(taken).toBeGreaterThan(25);
    expect(refused, `${taken} taken`).toBeLessThan(taken);
  }, 90_000);
});

describe('the shelf of a board', () => {
  const START: Readonly<Record<Speech, string>> = { arduino: 'void setup() {\n}\n\nvoid loop() {\n}\n', python: 'x = 1\n', microbit: 'from microbit import *\n\nwhile True:\n    sleep(1)\n', pi: 'x = 1\n' };
  const onDesk = (id: string, language: Place['language'] = 'arduino'): { place: Place; tree: Tree; ids: Kind[]; isHere: (name: string) => boolean } => {
    const bare = desk(id, {}, [], language);
    const speech = speechOf(bare);
    const place = { ...bare, board: { ...bare.board, code: START[speech] } };
    const tree = read(START[speech], speech, partTiles(START[speech], place, 'en'));
    const isHere = hereOn(place);
    return { place, tree, isHere, ids: offered(tree, boardOf(place.item, language)?.chip.family, isHere) };
  };

  it.each<[string, Place['language']]>([['arduino/uno-r3', 'arduino'], ['arduino/uno-r4-wifi', 'arduino'], ['espressif/esp32-devkitc-v4', 'arduino'], ['espressif/esp32-devkitc-v4', 'python'], ['bbc/microbit-v2', 'python'], ['raspberry-pi/5', 'python']])('has only lines that work on %s (%s)', (id, language) => {
    const { place, tree, ids, isHere } = onDesk(id, language);
    const ways: Ways = { lang: 'tr', weave: (source, needs) => weaveFor(source, needs, place), trouble: troubleOn(place) };
    const wrong = ids.flatMap((kind) => {
      // These only stand in a function, in a block that repeats, or once in a program.
      if (kind.shape === 'value' || kind.shape === 'arm' || /^(?:setup|loop|return|return-value|break|continue|job-wait.*)$/.test(kind.id)) return [];
      const fields = { ...readyFor(tree, kind, isHere) };
      for (const [name, b] of Object.entries(kind.blanks ?? {})) {
        const pin = b.is === 'value' && b.pin ? pinFor(tree.text, place, b.pin, false) : undefined;
        if (pin !== undefined) fields[name] = pin;
      }
      const at = kind.shape === 'event' || language === 'python' ? { into: '', at: tree.top.tiles.length } : { into: '1', at: 0 };
      const after = act({ tree, loose: [] }, 'p', { do: 'insert', kind: kind.id, fields, at }, ways);
      return after.why ? [`${kind.id}: ${after.why.en}`] : [];
    });
    expect(ids.length).toBeGreaterThan(100);
    expect(wrong).toEqual([]);
  }, 90_000);

  it('has nothing for a radio or a second line that the board does not have', () => {
    const names = (id: string): string[] => onDesk(id).ids.map((k) => k.id);
    const [uno, esp] = [names('arduino/uno-r3'), names('espressif/esp32-devkitc-v4')];
    expect(uno.filter((k) => /^(?:wifi|near)-/.test(k))).toEqual([]);
    expect(esp).toEqual(expect.arrayContaining(['wifi-begin', 'near-begin']));
  });

  it('brings the library of the board: the UNO R4 has its WiFi in a file of its own', () => {
    const { place, tree } = onDesk('arduino/uno-r4-wifi');
    const ways: Ways = { lang: 'en', weave: (source, needs) => weaveFor(source, needs, place), trouble: troubleOn(place) };
    const after = act({ tree, loose: [] }, 'p', { do: 'insert', kind: 'wifi-begin', at: { into: '1', at: 0 } }, ways);
    expect(after.why ?? after.tree.text).toContain('#include <WiFiS3.h>\n');
  });

  it('keeps a block back that would spoil the program, and says what is wrong', () => {
    const { place } = onDesk('arduino/uno-r3');
    const text = 'void setup() {\n  pinMode(13, OUTPUT);\n}\n\nvoid loop() {\n}\n';
    const ways: Ways = { lang: 'en', weave: () => [], trouble: troubleOn(place) };
    const step: Step = { do: 'paste', text: 'digitalWrite(13);', at: { into: '1', at: 0 } };
    const after = act({ tree: read(text, 'arduino'), loose: [] }, 'p', step, ways);
    expect(after.why?.en).toMatch(/would not work like this.*digitalWrite/);
    expect(after.why?.tr).toMatch(/digitalWrite/);
    // In a program that does not build yet everything can be moved, or nobody could ever repair it.
    const torn = act({ tree: read(text.replace('(13,', '(13;'), 'arduino'), loose: [] }, 'p', step, ways);
    expect(torn.why).toBeUndefined();
  });
});

describe('what the editor is told', () => {
  it.each([7, 8, 9])('leads from any text to any other one (%i)', (start) => {
    seed = start;
    const text = (): string => Array.from({ length: dice(7) }, () => pick(['', '', 'a', 'b', '  a', 'a b', 'ğ😀'])).join('\n') + pick(['', '\n']);
    for (let i = 0; i < 4000; i++) {
      const [now, next] = [text(), text()];
      expect(apply(now, { changes: changesIn(now, next) } as Parameters<typeof apply>[1]), JSON.stringify([now, next])).toBe(next);
    }
  });

  it('holds for a program that begins with an empty line', () => {
    for (const [now, next] of [['\nx = 1\n', '\ny = 2\nx = 1\n'], ['\n\nwhile True:\n\tpass\n', ''], ['\na()\n', 'b()\n\na()\n']] as const) expect(apply(now, { changes: changesIn(now, next) } as Parameters<typeof apply>[1])).toBe(next);
  });
});
