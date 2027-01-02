import { emptyProject, isBuilt, type Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { foldersOf, moved, noFolder, noMove, rowsOf, withoutPath } from '../src/file-tree.ts';
import { fullName } from '../src/program.ts';
import { changedFiles, markSaved, readClosed } from '../src/tabs.ts';

const NAMES = ['Lamp.cpp', 'Lamp.h', 'src/tones/Tones.cpp', 'src/tones/Tones.h', 'src/Knob.h'];
const project = (files: Record<string, string>, code = ''): Project => ({ ...emptyProject('x'), items: [{ uid: 'u', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code, files: Object.entries(files).map(([name, text]) => ({ name, text })) }] });
const filesOf = (p: Project): Record<string, string> => Object.fromEntries((p.items[0]!.files ?? []).map((f) => [f.name, f.text]));

describe('files as a tree', () => {
  it('puts folders first and shows what lies in the open ones', () => {
    expect(rowsOf(NAMES, [], new Set()).map((r) => `${' '.repeat(r.depth)}${r.name}${r.folder ? '/' : ''}`)).toEqual(['src/', ' tones/', '  Tones.cpp', '  Tones.h', ' Knob.h', 'Lamp.cpp', 'Lamp.h']);
    expect(rowsOf(NAMES, [], new Set(['src/tones'])).map((r) => r.path)).toEqual(['src', 'src/tones', 'src/Knob.h', 'Lamp.cpp', 'Lamp.h']);
    expect(rowsOf(NAMES, [], new Set(['src'])).map((r) => r.path)).toEqual(['src', 'Lamp.cpp', 'Lamp.h']);
  });

  it('shows a new folder that nothing lies in yet', () => {
    expect(rowsOf(['a.h'], ['lib/deep'], new Set())).toEqual([
      { path: 'lib', name: 'lib', depth: 0, folder: true, open: true },
      { path: 'lib/deep', name: 'deep', depth: 1, folder: true, open: true, empty: true },
      { path: 'a.h', name: 'a.h', depth: 0, folder: false },
    ]);
    expect(foldersOf(NAMES, ['new'])).toEqual(['new', 'src', 'src/tones']);
  });

  it('moves a file, and every line that brings it in follows', () => {
    const p = project({ 'Lamp.cpp': '#include "Lamp.h"\n#include <Arduino.h>\n', 'Lamp.h': '#pragma once\n' }, '#include "Lamp.h"\nvoid setup() {}\nvoid loop() {}');
    const one = moved(p, 'u', 'Lamp.h', 'src/Lamp.h');
    expect(one.items[0]!.code).toContain('#include "src/Lamp.h"');
    expect(filesOf(one)['Lamp.cpp']).toContain('#include "src/Lamp.h"');
    const two = moved(one, 'u', 'Lamp.cpp', 'src/Lamp.cpp');
    expect(filesOf(two)['src/Lamp.cpp']).toBe('#include "Lamp.h"\n#include <Arduino.h>\n');
  });

  it('moves a whole folder', () => {
    const p = project({ 'src/Knob.h': '', 'src/tones/Tones.cpp': '#include "Tones.h"\n#include "../Knob.h"\n', 'src/tones/Tones.h': '' }, '#include "src/tones/Tones.h"');
    const next = moved(p, 'u', 'src/tones', 'src/sound/tones');
    expect(Object.keys(filesOf(next)).sort()).toEqual(['src/Knob.h', 'src/sound/tones/Tones.cpp', 'src/sound/tones/Tones.h']);
    expect(filesOf(next)['src/sound/tones/Tones.cpp']).toBe('#include "Tones.h"\n#include "../../Knob.h"\n');
    expect(next.items[0]!.code).toBe('#include "src/sound/tones/Tones.h"');
    expect(filesOf(moved(next, 'u', 'src/sound/tones', 'src/tones'))).toEqual(filesOf(p));
    expect(Object.keys(filesOf(withoutPath(next, 'u', 'src/sound')))).toEqual(['src/Knob.h']);
  });

  it('says why something cannot go there', () => {
    expect(noMove(NAMES, 'src', 'src/tones/src', undefined)!.en).toMatch(/into itself/);
    expect(noMove(NAMES, 'src/Knob.h', 'Lamp.h', undefined)!.en).toMatch(/already/);
    expect(noMove(NAMES, 'src/Knob.h', '../Knob.h', undefined)).toBeDefined();
    expect(noMove(NAMES, 'src/Knob.h', 'libraries/Knob.h', undefined)).toBeDefined();
    expect(noMove(NAMES, 'src/Knob.h', 'a/b/c/d/e/f/g/h/Knob.h', undefined)!.en).toMatch(/deep/);
    expect(noMove(NAMES, 'src/tones', 'tones', undefined)).toBeUndefined();
    expect(noMove(NAMES, 'src/Knob.h', 'src/knob.h', undefined)).toBeUndefined();
    expect(noMove(NAMES, 'src/Knob.h', `${'x'.repeat(80)}.h`, undefined)!.en).toMatch(/too long/);
  });

  it('looks at the name of an empty folder too', () => {
    for (const name of ['../../x', 'src/../x', 'con', 'a/b/c/d/e/f/g/h', '<b>', 'libraries', 'Lamp.h', '', 'x'.repeat(80)]) expect([name, noFolder(NAMES, name, undefined)]).not.toEqual([name, undefined]);
    for (const name of ['lib', 'src/new', 'ışık']) expect([name, noFolder(NAMES, name, undefined)]).toEqual([name, undefined]);
    expect(noMove(NAMES, 'lib', '../../x', undefined)).toBeDefined();
    expect(noMove(NAMES, 'lib', 'parts', undefined)).toBeUndefined();
  });
});

describe('a name without an ending', () => {
  it('keeps the one that the file had', () => {
    expect(fullName('Motor', false)).toBe('Motor.ino');
    expect(fullName('Motor', true)).toBe('Motor.py');
    expect(fullName('src/Motor', false, 'src/Lamp.h')).toBe('src/Motor.h');
    expect(fullName('notes.txt', true, 'a.py')).toBe('notes.txt');
  });

  it('knows which files the Arduino IDE builds', () => {
    expect(['a.ino', 'a.cpp', 'src/x/a.c', 'lib/a.h', 'lib/notes.txt'].filter((n) => !isBuilt(n))).toEqual([]);
    expect(['lib/a.ino', 'src/a.ino', 'lib/a.cpp', 'lib/a.c'].filter((n) => isBuilt(n))).toEqual([]);
  });
});

describe('tabs', () => {
  it('reads only what makes sense', () => {
    expect(readClosed(null)).toEqual({});
    expect(readClosed('[1,2]')).toEqual({});
    expect(readClosed('{"a.u":["x.h",5],"b":7}')).toEqual({ 'a.u': ['x.h'] });
    expect(readClosed('{')).toEqual({});
  });

  it('knows which files changed since they were saved', () => {
    const p = project({ 'a.h': '1', 'b.h': '2' }, 'x');
    expect(changedFiles('id', p, 'u').size).toBe(0);
    const next = project({ 'a.h': '1', 'b.h': '3', 'c.h': '' }, 'y');
    expect([...changedFiles('id', next, 'u')]).toEqual([undefined, 'b.h', 'c.h']);
    markSaved('id', next);
    expect(changedFiles('id', next, 'u').size).toBe(0);
  });
});
