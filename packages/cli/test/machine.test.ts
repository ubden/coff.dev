import { assemble, planOf } from '@coff/avr';
import { writeProject, type Project } from '@coff/project';
import { writeHex } from '@coff/sketch';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';

/** Programs for the chip itself on the command line. */

const root = mkdtempSync(join(tmpdir(), 'coff-machine-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const coff = async (...words: string[]): Promise<{ code: number; out: string }> => {
  const out: string[] = [];
  const code = await main(['--lang', 'en', ...words], (x) => out.push(x), (x) => out.push(x));
  return { code, out: out.join('\n') };
};
const SAY = (letters: string) => `#define __SFR_OFFSET 0
#include <avr/io.h>
main: ldi r16, 103
  sts UBRR0L, r16
  ldi r16, 1 << TXEN0
  sts UCSR0B, r16
  ldi r30, lo8(words)
  ldi r31, hi8(words)
1: lpm r16, Z+
  tst r16
2: breq 2b
3: lds r17, UCSR0A
  sbrs r17, UDRE0
  rjmp 3b
  sts UDR0, r16
  rjmp 1b
words: .asciz "${letters}"
`;
const circuit = (item: string): string => {
  const path = join(root, `${item.replace('/', '-')}.coff`);
  writeFileSync(path, writeProject({ format: 1, name: '', items: [{ uid: 'b', item, at: [0, 0], rot: 0 }], wires: [] } satisfies Project));
  return path;
};

describe('coff run with machine code', () => {
  const uno = circuit('arduino/uno-r3');
  it('assembles a file, and a folder whose program is in assembly', async () => {
    writeFileSync(join(root, 'hello.S'), SAY('selam'));
    expect((await coff('run', uno, '--program', join(root, 'hello.S'), '--for', '0.1', '--expect', 'selam')).code).toBe(0);
    mkdirSync(join(root, 'words'));
    writeFileSync(join(root, 'words', 'words.S'), '#include <avr/io.h>\n.include "say.inc"\n');
    writeFileSync(join(root, 'words', 'say.inc'), SAY('folder'));
    expect((await coff('run', uno, '--program', join(root, 'words'), '--for', '0.1', '--expect', 'folder')).code).toBe(0);
  });
  it('runs a compiled program, and says what does not fit', async () => {
    writeFileSync(join(root, 'hello.hex'), writeHex(assemble([{ name: 'a.S', code: SAY('from hex') }], planOf('atmega328p')!).flash));
    expect((await coff('run', uno, '--program', join(root, 'hello.hex'), '--for', '0.1', '--expect', 'from hex')).code).toBe(0);
    writeFileSync(join(root, 'broken.hex'), ':0200000012345\n');
    const broken = await coff('run', uno, '--program', join(root, 'broken.hex'));
    expect([broken.code, broken.out.includes('broken.hex')]).toEqual([2, true]);
    const esp = await coff('run', circuit('espressif/esp32-devkitc-v4'), '--program', join(root, 'hello.hex'));
    expect([esp.code, esp.out.includes('ATmega328P')]).toEqual([1, true]);
  });
  it('names the line of a mistake', async () => {
    writeFileSync(join(root, 'wrong.S'), 'main: ldi r16, 1\n  lid r16, 2\n');
    const { code, out } = await coff('run', uno, '--program', join(root, 'wrong.S'));
    expect([code, /line 2/i.test(out)]).toEqual([1, true]);
  });
});

describe('coff without `npm install`', () => {
  it('finds every package that it needs', () => {
    // The list in coff.mjs is written by hand. A package that is missing there breaks every command in a fresh copy.
    const needed = new Set<string>();
    const look = (name: string): void => {
      const src = fileURLToPath(new URL(`../../${name}/src/`, import.meta.url));
      for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
        if (!file.endsWith('.ts')) continue;
        for (const [, other] of readFileSync(join(src, file), 'utf8').matchAll(/from '@coff\/([\w-]+)'/g)) if (!needed.has(other!)) (needed.add(other!), look(other!));
      }
    };
    look('cli');
    const listed = /@coff\\\/\(([^)]*)\)/.exec(readFileSync(new URL('../coff.mjs', import.meta.url), 'utf8'))![1]!.split('|');
    expect(listed.toSorted()).toEqual([...needed].toSorted());
  });
});
