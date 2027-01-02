import { unzip, zip } from '@coff/project';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { kindsOf, listing } from '../build.ts';

const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')) as T;
const manifest = read<Parameters<typeof listing>[0] & { contributes: { commands: { title: string }[]; keybindings: { when: string }[] }; icon: string }>('manifest.json');

describe('the package for VS Code', () => {
  it('names a kind for each file', () => {
    const kinds = kindsOf(['a/b.json', 'c.cjs', 'd.woff2', 'e.JSON']);
    expect([...kinds.matchAll(/Extension="\.(\w+)"/g)].map((m) => m[1])).toEqual(['cjs', 'json', 'woff2']);
  });

  it('says who made it and for which VS Code', () => {
    const text = listing(manifest, '1.2.3', 'A & "B" <c>');
    expect(text).toContain('<Identity Language="en-US" Id="coff-dev" Version="1.2.3" Publisher="ubden" />');
    expect(text).toContain('A &amp; &quot;B&quot; &lt;c&gt;');
    expect(text).toContain(`Value="${manifest.engines.vscode}"`);
  });

  it('has every text in both languages', () => {
    const [en, tr] = [read<Record<string, string>>('nls.json'), read<Record<string, string>>('nls.tr.json')];
    const used = [...readFileSync(new URL('../manifest.json', import.meta.url), 'utf8').matchAll(/"%(\w+)%"/g)].map((m) => m[1]!);
    expect(Object.keys(tr)).toEqual(Object.keys(en));
    expect([...new Set(used)].sort()).toEqual(Object.keys(en).sort());
  });

  it('keeps its keys inside of the circuit', () => {
    for (const { when } of manifest.contributes.keybindings) expect(when).toBe("activeCustomEditorId == 'coff.circuit' && !inputFocus && !sideBarFocus && !auxiliaryBarFocus && !panelFocus && !terminalFocus");
  });
});

describe('a ZIP file that was made smaller', () => {
  it('comes out the same', async () => {
    const files = new Map<string, string | Uint8Array>([['long.txt', 'abc'.repeat(5000)], ['short', 'a'], ['empty', '']]);
    const small = zip(files, new Date(2027, 0, 2), (b) => deflateRawSync(b));
    expect(small.length).toBeLessThan(600);
    const back = await unzip(small);
    expect(back.map((f) => [f.name, new TextDecoder().decode(f.data)])).toEqual([...files]);
  });
});
