import type { Text } from '../packages/catalog/src/index.ts';

const REPOSITORY = 'ubden/coff.dev';
export const RELEASES = `https://github.com/${REPOSITORY}/releases`;

export interface Download {
  system: string;
  about: Text;
  url: string;
}
interface Release {
  tag_name: string;
  draft: boolean;
  assets: { name: string; browser_download_url: string }[];
}

const KINDS: [end: RegExp, system: string, about: Text][] = [
  [/_x64-setup\.exe$/, 'Windows', { tr: 'Windows 10 ve 11', en: 'Windows 10 and 11' }],
  [/_aarch64\.dmg$/, 'macOS', { tr: 'Apple işlemcili Mac, macOS 13.3 ve üstü', en: 'Macs with an Apple chip, macOS 13.3 and newer' }],
  [/_x64\.dmg$/, 'macOS', { tr: 'Intel işlemcili Mac, macOS 13.3 ve üstü', en: 'Macs with an Intel chip, macOS 13.3 and newer' }],
  [/_amd64\.AppImage$/, 'Linux', { tr: 'AppImage, kurmadan çalışır', en: 'AppImage, runs without installing' }],
  [/_amd64\.deb$/, 'Linux', { tr: 'Ubuntu ve Debian paketi', en: 'Package for Ubuntu and Debian' }],
  [/\.x86_64\.rpm$/, 'Linux', { tr: 'Fedora ve openSUSE paketi', en: 'Package for Fedora and openSUSE' }],
];

/** The packages of a release that people download, one of each kind. */
export function packagesOf(release: Release): Download[] {
  return KINDS.flatMap(([end, system, about]) => {
    const file = release.assets.find((a) => end.test(a.name));
    return file ? [{ system, about, url: file.browser_download_url }] : [];
  });
}

/** The newest version that has packages. Without one the page says that it is not out yet. */
export async function downloads(): Promise<{ files: Download[]; version?: string }> {
  const token = process.env['GITHUB_TOKEN'];
  const answer = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=20`, { headers: { accept: 'application/vnd.github+json', ...(token && { authorization: `Bearer ${token}` }) } });
  if (!answer.ok) throw new Error(`GitHub did not tell the versions: ${answer.status}`);
  for (const release of (await answer.json()) as Release[]) {
    const files = release.draft ? [] : packagesOf(release);
    if (files.length) return { files, version: release.tag_name.replace(/^v/, '') };
  }
  return { files: [] };
}
