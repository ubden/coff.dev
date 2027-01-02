import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { build, tokensIn } from '../src/index.ts';
import { plain } from './plain.ts';

const printing = (code: string): string => plain(`void setup() {\n  Serial.begin(9600);\n${code}\n}\nvoid loop() {}\n`, { ms: 200 }).out;

describe('a comment that ends with a backslash', () => {
  it('takes the next line along, as a real compiler does', () => {
    expect(printing('  Serial.print("a");  // C:\\\n  Serial.print("b");\n  Serial.print("c");')).toBe('ac');
    expect(printing('  // one \\  \n  two \\\n  three\n  Serial.print("c");')).toBe('c');
    expect(printing('  // one \\\r\n  Serial.print("b");\r\n  Serial.print("c");\r')).toBe('c');
  });

  it('is an ordinary one when the backslash stands somewhere else, or in /* */', () => {
    expect(printing('  // C:\\ is a drive\n  Serial.print("b");  /* C:\\ */\n  Serial.print("//\\\\");')).toBe('b//\\');
  });

  it('keeps the lines counted', () => {
    const { problem } = build('// one \\\nint a;\nvoid setup() {\n  nothing();\n}\nvoid loop() {}\n', board('arduino/uno-r3'), 'arduino', {});
    expect(problem?.line).toBe(4);
  });

  it('is one word for the blocks and the colours', () => {
    const code = 'a(); // C:\\\nb();\nc();';
    expect(tokensIn(code).filter((t) => t.kind === 'note').map((t) => code.slice(t.from, t.to))).toEqual(['// C:\\\nb();']);
  });
});

function board(id: string): Item {
  return JSON.parse(readFileSync(join(import.meta.dirname, '../../../boards', id, 'board.json'), 'utf8')) as Item;
}

describe('an object that only its library makes', () => {
  it.each(['WiFiClass w;', 'void f() {\n  WiFiClass w = WiFiClass();\n}'])('says the name of the one that is there (%s)', (line) => {
    const { problem } = build(`#include <WiFi.h>\n${line}\nvoid setup() {}\nvoid loop() {}\n`, board('espressif/esp32-devkitc-v4'), 'arduino', {});
    expect(problem?.text.en).toMatch(/There is a "WiFiClass" already, its name is WiFi/);
    expect(problem?.text.tr).toMatch(/"WiFiClass" nesnesi zaten hazır, adı WiFi/);
  });
});
