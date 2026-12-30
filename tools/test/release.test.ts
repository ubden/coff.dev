import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compare, isPreview, notesOf, problems, storeVersion, winget } from '../release.ts';

describe('versions', () => {
  it('are in order', () => {
    const order = ['0.1.0', '0.2.0', '0.10.0', '1.0.0-preview.2', '1.0.0-preview.10', '1.0.0', '1.0.1', '2.0.0'];
    for (const [i, a] of order.entries()) for (const [j, b] of order.entries()) expect(compare(a, b), `${a} ${b}`).toBe(Math.sign(i - j));
    expect(() => compare('1.0', '1.0.0')).toThrow('not a version');
  });
  it('are previews until 1.0.0', () => expect(['0.9.0', '1.0.0-preview.1', '1.0.0'].map(isPreview)).toEqual([true, true, false]));
  // https://learn.microsoft.com/windows/apps/publish/publish-your-app/msix/app-package-requirements#package-version-numbering
  it('never begin with a 0 in the Microsoft Store', () => expect(['0.1.0', '0.12.3', '1.0.0'].map(storeVersion)).toEqual(['1.1.0.0', '1.12.3.0', '2.0.0.0']));
});

describe('notes', () => {
  const changes = '# 0.2.0\n\n## Türkçe\n- Yeni\n\n## English\n- New\n\n# 0.1.0\n\n- First\n';
  it('belong to one version', () => {
    expect(notesOf(changes, '0.2.0')).toBe('## Türkçe\n- Yeni\n\n## English\n- New');
    expect(notesOf(changes, '0.1.0')).toBe('- First');
    expect(notesOf(changes, '0.3.0')).toBe('');
  });
  it('stop a release that is not ready', () => {
    const ready = { version: '0.2.0', changes, key: 'key', lock: true };
    expect(problems('v0.2.0', ready)).toEqual([]);
    expect(problems('0.2.0', ready)).toHaveLength(1);
    expect(problems('v0.1.0', ready)).toHaveLength(2);
    expect(problems('v0.2.0', { ...ready, key: '', lock: false })).toHaveLength(2);
  });
});

describe('files for winget', () => {
  const files = winget('0.2.0', 'ab'.repeat(32), '2027-01-15');
  it('name the installer of this version', () => {
    expect(Object.keys(files)).toHaveLength(4);
    const installer = files['Ubden.Coff.installer.yaml']!;
    expect(installer).toContain('InstallerUrl: https://github.com/ubden/coff.dev/releases/download/v0.2.0/Coff.dev_0.2.0_x64-setup.exe');
    expect(installer).toContain(`InstallerSha256: ${'AB'.repeat(32)}`);
    for (const text of Object.values(files)) expect(text).toMatch(/PackageIdentifier: Ubden\.Coff\nPackageVersion: 0\.2\.0\n/);
  });
});

describe('the settings of the installed program', () => {
  const conf = JSON.parse(readFileSync(new URL('../../apps/desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8')) as {
    productName: string;
    identifier: string;
    bundle: { createUpdaterArtifacts: boolean; publisher: string };
  };
  // Another identifier would be another program: nobody would find their projects again.
  it('stay as they are', () => expect([conf.productName, conf.identifier, conf.bundle.publisher, conf.bundle.createUpdaterArtifacts]).toEqual(['Coff.dev', 'dev.coff.desktop', 'Ubden', true]));
});
