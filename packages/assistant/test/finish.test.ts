import { describe, expect, it } from 'vitest';
import { ask, finishQuestion, readFinish } from '../src/index.ts';
import { REACH, STREAM } from './stand-in.ts';

/** Reads an answer at the sign | of a program and gives the program that comes of it. */
const put = (marked: string, answer: string): string => {
  const at = marked.indexOf('|');
  const [before, after] = [marked.slice(0, at), marked.slice(at + 1)];
  return before + readFinish(answer, before, after) + after;
};

describe('the next words of a program', () => {
  it('are asked for with the place marked', () => {
    const said = finishQuestion({ board: 'The board: Uno.', before: 'void loop() {\n  ', after: '\n}\n', desk: '## Parts\n- LED' });
    expect(said.tools).toEqual([]);
    expect(said.messages).toHaveLength(1);
    const { text } = said.messages[0] as { text: string };
    expect(text).toBe('The board: Uno.\n\nThe circuit:\n\n## Parts\n- LED\n\nThe program:\n\nvoid loop() {\n  <<<HERE>>>\n}\n');
    expect(said.system).toContain('<<<HERE>>>');
  });

  it('are asked for with what stands near, in whole lines', () => {
    const line = '// a line of a long program\n';
    const { text } = finishQuestion({ board: '', before: line.repeat(2000), after: line.repeat(2000) }).messages[0] as { text: string };
    expect(text.length).toBeLessThan(15_500);
    expect(text.split('\n').filter((l) => l && !/^\/\/ a line of a long program$|^<<<HERE>>>|^The program:$/.test(l))).toEqual([]);
  });

  it('come without the marks that models put around them', () => {
    expect(put('  |\n}', '```cpp\n  delay(500);\n```')).toBe('  delay(500);\n}');
    expect(put('  |\n}', 'Here it is:\n```\ndelay(500);\n```\nThis waits.')).toBe('  delay(500);\n}');
    expect(put('|', '\n\nint a;\n\n')).toBe('int a;');
    expect(put('   |\n', '  delay(500);\n  tone(8, 440);')).toBe('   delay(500);\n  tone(8, 440);\n');
    expect(put('  |\n', '    deep();')).toBe('    deep();\n');
  });

  it('do not repeat what stands there already', () => {
    expect(put('  digitalWr|\n', '  digitalWrite(13, HIGH);')).toBe('  digitalWrite(13, HIGH);\n');
    expect(put('  digitalWr|\n', 'ite(13, HIGH);')).toBe('  digitalWrite(13, HIGH);\n');
    expect(put('int a = |;\n', ' 5;')).toBe('int a = 5;\n');
    expect(put('  tone(|);\n', '8, 440);')).toBe('  tone(8, 440);\n');
    expect(put('  |\n  delay(500);\n}\n', 'digitalWrite(13, HIGH);\n  delay(500);\n}')).toBe('  digitalWrite(13, HIGH);\n  delay(500);\n}\n');
    // A new block may end like the one around it.
    expect(put('  |\n}\n', 'if (a) {\n    b();\n  }')).toBe('  if (a) {\n    b();\n  }\n}\n');
  });

  it('are cut where nobody would read on', () => {
    expect(readFinish('a();\n'.repeat(100), '', '').split('\n')).toHaveLength(16);
  });

  it('may be none', () => {
    expect(put('int a;|\n', '')).toBe('int a;|\n'.replace('|', ''));
    expect(put('  |\n', '   \n')).toBe('  \n');
  });

  it('come from every kind of service', async () => {
    for (const speaks of ['claude', 'openai', 'chat'] as const) {
      const sent: string[] = [];
      const fetch = (async (_: string, init: RequestInit) => {
        sent.push(String(init.body));
        return new Response(STREAM[speaks]({ says: 'delay(500);' }));
      }) as typeof globalThis.fetch;
      const turn = await ask(REACH[speaks], finishQuestion({ board: 'The board: Uno.', before: '  ', after: '\n}' }), { fetch });
      expect(readFinish(turn.message.text, '  ', '\n}')).toBe('delay(500);');
      expect(sent[0]).toContain('<<<HERE>>>');
      // Nothing of it is kept for a next question, which would cost more.
      expect(sent[0]).not.toContain('cache_control');
      if (speaks === 'chat') expect(JSON.parse(sent[0]!)).not.toHaveProperty('tools');
    }
  });
});
