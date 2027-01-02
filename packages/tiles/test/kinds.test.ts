import { describe, expect, it } from 'vitest';
import { change, GROUPS, KINDS, offered, read, sample, sentence, tileOf } from '../src/index.ts';
import { grammarOf } from '../src/grammars.ts';
import { waysOf } from '../src/match.ts';
import { WHY } from '../src/why.ts';
import { done } from './lessons.ts';

const START = 'void setup() {\n}\n\nvoid loop() {\n}\n';

describe('the kinds of blocks', () => {
  it.each(KINDS.map((k) => [k.id, k] as const))('%s says what it is in both languages and can be recognised', (_, kind) => {
    const blanks = Object.keys(kind.blanks ?? {});
    for (const lang of ['tr', 'en'] as const) {
      expect(kind.say[lang].trim()).not.toBe('');
      for (const piece of sentence(kind, lang)) if ('blank' in piece) expect(blanks).toContain(piece.blank);
      // A blank that nobody sees has to look after itself.
      const shown = new Set(sentence(kind, lang).flatMap((p) => ('blank' in p ? [p.blank] : [])));
      for (const b of blanks) if (!shown.has(b)) expect(kind.blanks![b]!.is).toBe('choice');
    }
    for (const speech of ['arduino', 'python'] as const) {
      for (const { code, with: silent = {} } of waysOf(kind, speech)) {
        const used = new Set([...code.matchAll(/\$\$?([A-Za-z]\w*)/g)].map((m) => m[1]!));
        for (const name of used) expect(blanks, code).toContain(name);
        for (const name of Object.keys(silent)) expect(used.has(name), code).toBe(false);
        for (const b of blanks) if (!(b in silent) && kind.blanks![b]!.is !== 'choice') expect([...used], code).toContain(b);
        expect(code.includes('...'), code).toBe(['event', 'mouth', 'arm'].includes(kind.shape) && kind.id !== 'switch');
        for (const node of grammarOf(speech)?.pattern(code, kind.shape) ?? []) expect(node.k, code).not.toBe('raw');
      }
    }
  });

  it('have names of their own and a drawer', () => {
    expect(new Set(KINDS.map((k) => k.id)).size).toBe(KINDS.length);
    for (const k of KINDS) expect(GROUPS.map((g) => g.id)).toContain(k.group);
  });

  it.each(offered(read(START, 'arduino')).map((k) => [k.id, k] as const))('a new %s reads back as what it is, and can be shown in the drawer', (_, kind) => {
    for (const lang of ['tr', 'en'] as const) {
      const shown = sample(read(START, 'arduino'), kind, lang)!;
      expect(shown.tile.kind).toBe(kind.id);
      if (kind.id === 'setup' || kind.id === 'loop') continue;
      // Some only work at one place.
      const inside = kind.id === 'return-value' ? 'int f() {\n}\n' : /^(?:break|continue)$/.test(kind.id) ? 'void loop() {\n  while (a) {\n  }\n}\n' : undefined;
      const before = inside ?? (kind.shape === 'arm' ? `void loop() {\n  ${kind.id.startsWith('else') ? 'if (a) {\n  }' : 'switch (a) {\n  }'}\n}\n` : kind.shape === 'value' ? 'void loop() {\n  Serial.println(x);\n}\n' : START);
      const at = kind.shape === 'event' ? { into: '', at: 9 } : kind.shape === 'arm' || (inside && kind.id !== 'return-value') ? { into: '0.0', at: 0 } : kind.shape === 'value' ? { tile: '0.0', field: 'what' } : { into: inside ? '0' : '1', at: 0 };
      const { tree, tile } = done(change(read(before, 'arduino'), { do: 'insert', kind: kind.id, at }, lang));
      expect(tileOf(tree, tile!)?.kind, tree.text).toBe(kind.id);
      expect(tree.trouble).toBeUndefined();
    }
  });

  it('leave the words of Arduino out of a program for ESP-IDF, and blocks out that this chip cannot do', () => {
    const ids = (text: string, family?: string): string[] => offered(read(text, 'arduino', [{ id: 'touch', group: 'parts', shape: 'line', say: { tr: 'dokun', en: 'touch' }, code: { arduino: 'touch();' }, chips: ['esp32'] }]), family).map((k) => k.id);
    expect(ids('extern "C" void app_main() {\n}\n')).toEqual(expect.arrayContaining(['if', 'repeat', 'set', 'math', 'function', 'note']));
    for (const id of ['touch', 'pin-write', 'wait', 'serial-line', 'loop', 'map', 'text-of']) {
      expect(ids('extern "C" void app_main() {\n}\n')).not.toContain(id);
      expect(ids(START, 'esp32')).toContain(id);
    }
    expect(ids(START, 'avr')).not.toContain('touch');
    for (const id of ['loop', 'serial-start', 'return-value']) expect(offered(read('', 'pi')).map((k) => k.id).includes(id)).toBe(id === 'return-value');
  });

  it('speak to a child: no shouting, no long dashes, no polite form', () => {
    const texts = [...KINDS.map((k) => k.say), ...GROUPS.map((g) => g.say), ...Object.values(WHY).map((w) => (typeof w === 'function' ? (w as (...a: unknown[]) => { tr: string; en: string })('x', 1, 2) : w))];
    for (const { tr, en } of texts) {
      expect(`${tr} ${en}`).not.toMatch(/[!—–]/);
      expect(tr).not.toMatch(/(?:iniz|ınız|unuz|ünüz)\b/);
    }
  });
});
