import { readProject } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build, catalogue } from '../../project/test/fixtures.ts';
import { projectInPage, sheetPage } from '../src/page.ts';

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
