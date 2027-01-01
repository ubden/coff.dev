import { Filming, packFilm, readProject, type PinSource } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build, catalogue } from '../../project/test/fixtures.ts';
import { filmInPage, projectInPage, sheetPage } from '../src/page.ts';

const project = build({ u: { item: 'uno', name: '</script><b>$&"' }, r: { item: 'resistor', at: [100, 0] } }, 'u.D2-r.1');
const page = sheetPage(project, catalogue, { lang: 'en', look: 'dark', title: 'A <title> & more', brand: 'Coff.dev' });

describe('a saved page', () => {
  it('holds the project, so that it can be opened again', () => {
    expect(readProject(projectInPage(page)!)).toEqual(project);
    expect(projectInPage('{"format":1}')).toBeUndefined();
  });

  it('is not broken by names', () => {
    expect(page).toContain('<title>A &lt;title&gt; &amp; more</title>');
    expect(page).not.toContain('<b>$');
    // Two pieces of data and the program.
    expect(page.match(/<script/g)).toHaveLength(3);
    expect(page.match(/<\/script>/g)).toHaveLength(3);
    expect(page).not.toMatch(/NaN|undefined"|Infinity/);
  });

  it('knows which pins belong together', () => {
    const data = JSON.parse(/id="data">(.*?)<\/script>/s.exec(page)![1]!) as { pins: { pin: string; net: number }[]; wires: { net: number }[] };
    const joined = data.pins.filter((p) => p.net >= 0);
    expect(joined).toHaveLength(2);
    expect(joined.every((p) => p.net === data.wires[0]!.net)).toBe(true);
  });

  it('lists every pin for those who use no mouse', () => {
    const data = JSON.parse(/id="data">(.*?)<\/script>/s.exec(page)![1]!) as { pins: unknown[] };
    expect(page.match(/<button type="button" aria-pressed="false" data-pin=/g)).toHaveLength(data.pins.length);
  });

  it('is dark on light when it is printed', () => {
    // The names in the drawing carry the colour that the print style replaces.
    const replaced = /svg text\[fill="(#\w+)"\]/.exec(page)![1]!;
    expect(page).toContain(`<text `);
    expect(page.match(/<text [^>]*fill="(#\w+)"[^>]*>&lt;\/script/)![1]).toBe(replaced);
  });

  it('needs nothing from outside', () => {
    expect(page).toContain("default-src 'none'");
    expect(page).not.toMatch(/(?:src|href)=/);
  });

  it('has a program that can be read', () => {
    expect(() => new Function(page.slice(page.lastIndexOf('<script>') + 8, page.lastIndexOf('</script>')))).not.toThrow();
  });

  it('copes with an empty desk', () => {
    expect(sheetPage(build({}), catalogue, { lang: 'tr', look: 'light', title: 'Boş', brand: 'Coff.dev' })).toContain('<svg');
  });
});

describe('the programs in a saved page', () => {
  const code = '// </pre><b>bold</b>\nvoid setup() { pinMode(2, OUTPUT); }\n';
  const both = build({ u: { item: 'uno', code, files: [{ name: 'tones.h', text: '#pragma once' }] }, e: { item: 'esp', code: 'import machine\n', language: 'python' }, r: { item: 'resistor', at: [100, 0] } }, 'u.D2-r.1');
  const text = sheetPage(both, catalogue, { lang: 'tr', look: 'light', title: 'x', brand: 'Coff.dev' });

  it('can be read with their colours without any script', () => {
    const shown = text.slice(text.indexOf('<section class="programs"'), text.indexOf('</section>'));
    expect(shown.match(/<details/g)).toHaveLength(2);
    expect(shown).toContain('<i class="note">// &lt;/pre&gt;&lt;b&gt;bold&lt;/b&gt;</i>');
    expect(shown).toContain('<i class="type">void</i>');
    expect(shown).toContain('tones.h');
    expect(shown).toContain('main.py');
    // What is copied is the text of the element: the program itself.
    const first = /<code>([\s\S]*?)<\/code>/.exec(shown)![1]!;
    expect(first.replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>')).toBe(code);
  });

  it('are left out where there are none', () => {
    expect(page).not.toContain('<section class="programs"');
  });
});

describe('a recording in a saved page', () => {
  const led = { ...catalogue.get('led')!, drawing: [{ use: 'led' as const, at: [2.5, 2.5] as [number, number], color: 'red' as const }] };
  const items = new Map(catalogue).set('led', led);
  const desk = build({ u: 'uno', l: { item: 'led', at: [100, 0] } }, 'u.D2-l.A');
  const source: PinSource = {
    kind: 'simulation',
    read: (uid, pin) => (uid === 'l' && pin === 'lit' ? { on: true, level: 0.5 } : uid === 'u' && pin === 'D2' ? { on: true, volts: 4.98 } : undefined),
    wire: () => 0.01,
    subscribe: () => () => undefined,
  };
  const filming = new Filming(desk, items, source, () => [['u', 'hello </script>\n']], 'x');
  filming.shoot(0);
  filming.shoot(1);

  it('lies on the drawing, dark until it plays, and comes back out of the page', async () => {
    const packed = await packFilm(filming.film);
    const text = sheetPage(desk, items, { lang: 'en', look: 'dark', title: 'x', brand: 'Coff.dev', film: { film: filming.film, packed } });
    expect(text).toMatch(/<g data-on="l" data-name="lit" color="#\w+" style="display:none">/);
    expect(text).toContain('data-on="u" data-name="D2"');
    expect(text).toMatch(/<path data-flow="w1" d="M/);
    expect(text).toContain('max="20"');
    expect(text.match(/<\/script>/g)).toHaveLength(4);
    expect(text).not.toMatch(/NaN|undefined"|Infinity|(?:src|href)=/);
    expect(filmInPage(text)).toBe(packed);
    expect(filmInPage(page)).toBeUndefined();
    expect(readProject(projectInPage(text)!)).toEqual(desk);
    expect(() => new Function(text.slice(text.lastIndexOf('<script>') + 8, text.lastIndexOf('</script>')))).not.toThrow();
  });
});
