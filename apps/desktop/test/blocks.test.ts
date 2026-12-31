import { build } from '@coff/sketch';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyEdit, planBlock, slotsOf, whyNot } from '../src/code/blocks.ts';
import { blocks, ESP32, PICO, placeOf, Play, UNO, wireUp } from './blocks-desk.ts';

/** Every ready block, on its boards, with its part wired as the guide says: into an empty program and into that of a lesson. */

const lesson = (id: string): Record<'tr' | 'en', string> => {
  const all = JSON.parse(readFileSync(new URL(`../../../content/lessons/${id}.json`, import.meta.url), 'utf8')) as { code: unknown };
  const find = (o: unknown): Record<'tr' | 'en', string> | undefined => {
    if (!o || typeof o !== 'object') return undefined;
    const { tr, en } = o as Record<string, unknown>;
    if (typeof tr === 'string' && typeof en === 'string') return { tr, en };
    return Object.values(o).map(find).find(Boolean);
  };
  return find(all.code)!;
};

/** Words that belong to a block that is right: the lab has no time server. */
const EXPECTED: Record<string, RegExp> = { 'internet-time': /comes from the clock of your computer/ };

const only = process.env['ONLY']?.split(',');
const BOARDS = [
  { board: UNO, language: 'arduino', program: lesson('button') },
  { board: ESP32, language: 'arduino', program: lesson('touch-lamp') },
  { board: PICO, language: 'python', program: lesson('pico-light') },
  { board: ESP32, language: 'python', program: lesson('pico-light') },
] as const;

describe.each(BOARDS)('blocks on $board in $language', ({ board, language, program }) => {
  const bare = placeOf({ parts: { u: board }, wires: [] }, language);
  for (const block of blocks.filter((b) => (!only || only.includes(b.id)) && !whyNot(b, bare)))
    it(block.id, () => {
      for (const [source, lang, seconds] of [['', 'tr', 2], ['', 'en', 0], [program.tr, 'tr', 0], [program.en, 'en', 1]] as const) {
        const wired = wireUp(block, board, language, source);
        const place = placeOf(wired, language, source);
        // The wires lead back to the pins that they were drawn to.
        for (const s of slotsOf(block, place)) if (s.slot.part) expect(s.pin, s.slot.name).toBeDefined();
        const { edit, wrong } = planBlock(source, block, {}, place, lang);
        expect(wrong).toBeUndefined();
        const code = applyEdit(source, edit);
        const built = build(code, place.item, language);
        expect(built.problem).toBeUndefined();
        expect(built.program!.warnings.map((w) => `${w.line}: ${w.text.en}`)).toEqual([]);
        if (seconds) expect(new Play(wired, code, language).run(seconds).notes.filter((n) => !EXPECTED[block.id]?.test(n)), code).toEqual([]);
      }
    });
});

describe('the files of the blocks', () => {
  /** The program without its comments and the words that it prints. */
  const lines = (text = '', python: boolean) =>
    text
      .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
      .split('\n')
      .map((l) => l.replace(python ? /\s*#.*$/ : /\s*\/\/.*$/, ''))
      .filter((l) => l.trim())
      .sort();

  it.each(blocks.map((b) => [b.id, b] as const))('%s says the same in both languages', (_, block) => {
    for (const text of [block.title, block.summary, ...(block.slots ?? []).map((s) => s.title)]) for (const words of [text.tr, text.en]) expect(words).toMatch(/^[^!\u2014\u{1f300}-\u{1faff}]+$/u);
    for (const [pieces, python] of [
      [block.arduino, false],
      [block.python, true],
    ] as const) {
      if (!pieces) continue;
      expect(pieces.en.include).toEqual(pieces.tr.include);
      for (const where of ['top', 'setup', 'loop', 'below'] as const) expect(lines(pieces.en[where], python), where).toEqual(lines(pieces.tr[where], python));
      // A name of the program that the text speaks of is there: it can be another one in the other programming language.
      if (block.arduino && block.python) for (const name of block.summary.en.match(/\b[a-z]+(?:[A-Z]\w*|_\w+)\b|\b\w+(?=\()/g) ?? []) expect(JSON.stringify(pieces.en), name).toContain(name);
    }
  });
});
