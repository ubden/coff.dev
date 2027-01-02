import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Lesson } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { tokensIn } from '../src/index.ts';

const folder = join(import.meta.dirname, '../../../content/lessons');
const told = (code: string) => tokensIn(code).map((t) => `${t.kind} ${code.slice(t.from, t.to)}`);

describe('the words of a program with their places', () => {
  it('keeps comments and lines with # where they are', () => {
    expect(told('#include <Servo.h>  // motor\nint a = 5;  /* five */\n// end')).toEqual(['line #include <Servo.h>', 'note // motor', 'name int', 'name a', 'op =', 'number 5', 'op ;', 'note /* five */', 'note // end']);
  });

  it('takes a # inside of a comment or a raw text for what it is', () => {
    expect(told('/*\n# no line\n*/ int a;\nconst char page[] = R"(\n#menu { }\n)";\n#define X \\\n  5')).toEqual(['note /*\n# no line\n*/', 'name int', 'name a', 'op ;', 'name const', 'name char', 'name page', 'op [', 'op ]', 'op =', 'text R"(\n#menu { }\n)"', 'op ;', 'line #define X \\\n  5']);
  });

  it('knows how long a text is, also one that goes on in the next line', () => {
    expect(told('say("a \\"b\\" \\\n c", \'\\\'\');')).toEqual(['name say', 'op (', 'text "a \\"b\\" \\\n c"', 'op ,', "char '\\''", 'op )', 'op ;']);
  });

  it('reads on behind letters that mean nothing', () => {
    expect(told('print("abc);\r\nint b;\nint ş = 5;\nint c;\n/* open\nint d;')).toEqual(['name print', 'op (', 'lost "abc);', 'name int', 'name b', 'op ;', 'name int', 'lost ş = 5;', 'name int', 'name c', 'op ;', 'lost /* open\nint d;']);
  });

  it('gives and for &&, at the place of the word', () => {
    expect(tokensIn('a and b')[1]).toEqual({ kind: 'op', from: 2, to: 5, text: '&&' });
  });

  it('leaves no letter of any example out', () => {
    for (const file of readdirSync(folder)) {
      const { code, language }: Lesson = JSON.parse(readFileSync(join(folder, file), 'utf8'));
      if (!code || language) continue;
      let at = 0;
      for (const t of tokensIn(code.tr)) {
        expect(code.tr.slice(at, t.from).replace(/\\\n/g, '').trim(), file).toBe('');
        expect(t.kind, file).not.toBe('lost');
        at = t.to;
      }
      expect(code.tr.slice(at).trim(), file).toBe('');
    }
  });
});
