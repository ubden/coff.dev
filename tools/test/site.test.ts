import { describe, expect, it } from 'vitest';
import { packagesOf } from '../../site/downloads.ts';
import { scenes } from '../../site/scenes.ts';

describe('the page of the project', () => {
  it('shows mistakes that the program finds, and circuits without one', () => {
    const { list, layers } = scenes();
    expect(list.map((s) => s.finding.title.en)).toEqual(['LED without a resistor', 'Short circuit', expect.stringContaining('GND')]);
    for (const { id } of list) for (const state of ['wrong', 'right']) expect(layers).toContain(`data-on="${id}-${state}"`);
  });

  it('offers one package of each kind and none of the files for updates', () => {
    const names = ['Coff.dev_0.1.0_x64-setup.exe', 'Coff.dev_0.1.0_x64-setup.exe.sig', 'Coff.dev_0.1.0_aarch64.dmg', 'Coff.dev_0.1.0_x64.dmg', 'Coff.dev_0.1.0_amd64.AppImage', 'Coff.dev_0.1.0_amd64.AppImage.sig', 'Coff.dev_0.1.0_amd64.deb', 'Coff.dev-0.1.0-1.x86_64.rpm', 'Coff.dev_aarch64.app.tar.gz', 'latest.json'];
    const files = packagesOf({ tag_name: 'v0.1.0', draft: false, assets: names.map((name) => ({ name, browser_download_url: name })) });
    expect(files.map((f) => f.url)).toEqual([names[0], names[2], names[3], names[4], names[6], names[7]]);
  });
});
