/**
 * What a release needs besides the build. The workflows in .github/workflows call it.
 *
 *   node tools/release.ts check v0.2.0            is everything ready for this tag?
 *   node tools/release.ts notes 0.2.0             the notes of a version from CHANGELOG.md
 *   node tools/release.ts store 0.2.0             the same version, numbered for the Microsoft Store
 *   node tools/release.ts newer 0.3.0 0.2.0       ends with 1 if the first one is not newer
 *   node tools/release.ts winget 0.2.0 <setup.exe> <folder>
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const REPO = 'https://github.com/ubden/coff.dev';
const PARTS = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9a-z.]+))?$/i;

function parts(version: string): [major: number, minor: number, patch: number, preview: string] {
  const m = PARTS.exec(version);
  if (!m) throw new Error(`"${version}" is not a version like 0.2.0`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ''];
}

/** 1 if `a` is newer, -1 if it is older. 1.0.0-preview.2 comes before 1.0.0. */
export function compare(a: string, b: string): number {
  const [x, y] = [parts(a), parts(b)];
  for (const i of [0, 1, 2] as const) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  if (x[3] === y[3]) return 0;
  if (!x[3] || !y[3]) return x[3] ? -1 : 1;
  return Math.sign(x[3].localeCompare(y[3], 'en', { numeric: true }));
}

/** Everything before 1.0.0 is a preview. */
export const isPreview = (version: string): boolean => parts(version)[0] === 0 || parts(version)[3] !== '';

/** The Store does not take a 0 in front, so every version is one higher there. The last number belongs to the Store. */
export function storeVersion(version: string): string {
  const [major, minor, patch] = parts(version);
  return `${major + 1}.${minor}.${patch}.0`;
}

/** The part of the change log below `# <version>`. */
export function notesOf(changes: string, version: string): string {
  const all = changes.replace(/\r/g, '').split(/^# +/m);
  const mine = all.find((part) => part.split('\n')[0]!.trim() === version);
  return mine ? mine.split('\n').slice(1).join('\n').trim() : '';
}

/** Everything that would make a release useless, in words. */
export function problems(tag: string, found: { version: string; changes: string; key: string; lock: boolean }): string[] {
  const version = tag.replace(/^v/, '');
  if (!tag.startsWith('v') || !PARTS.test(version)) return [`The tag "${tag}" is not like v0.2.0.`];
  const notes = notesOf(found.changes, version);
  return [
    ...(found.version === version ? [] : [`apps/desktop/package.json says ${found.version}, the tag says ${version}.`]),
    ...(notes ? [] : [`CHANGELOG.md has nothing about ${version}.`]),
    ...(notes && !(/^## +Türkçe$/m.test(notes) && /^## +English$/m.test(notes)) ? ['The notes need a part "## Türkçe" and a part "## English".'] : []),
    ...(found.key ? [] : ['There is no key for updates in tauri.conf.json. Without it the installed program could never be updated.']),
    ...(found.lock ? [] : ['Cargo.lock is missing. Without it nobody can build the same program again.']),
  ];
}

/** The three files that https://github.com/microsoft/winget-pkgs wants. */
export function winget(version: string, sha256: string, date: string): Record<string, string> {
  const id = 'Ubden.Coff';
  const schema = '1.9.0';
  const file = (type: string, lines: string[]) =>
    [`# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${schema}.schema.json`, '', `PackageIdentifier: ${id}`, `PackageVersion: ${version}`, ...lines, `ManifestType: ${type}`, `ManifestVersion: ${schema}`, ''].join('\n');
  const about = (locale: string, short: string, long: string) => [
    `PackageLocale: ${locale}`,
    'Publisher: Ubden',
    'PublisherUrl: https://coff.dev',
    `PublisherSupportUrl: ${REPO}/issues`,
    'PackageName: Coff.dev',
    `PackageUrl: ${REPO}`,
    'License: MIT OR Apache-2.0',
    `LicenseUrl: ${REPO}/blob/main/README.md`,
    `ShortDescription: ${short}`,
    `Description: ${long}`,
    `ReleaseNotesUrl: ${REPO}/releases/tag/v${version}`,
  ];
  return {
    [`${id}.yaml`]: file('version', ['DefaultLocale: en-US']),
    [`${id}.installer.yaml`]: file('installer', [
      'InstallerType: nullsoft',
      'Scope: user',
      'UpgradeBehavior: install',
      'ProductCode: Coff.dev',
      `ReleaseDate: ${date}`,
      'Installers:',
      '- Architecture: x64',
      `  InstallerUrl: ${REPO}/releases/download/v${version}/Coff.dev_${version}_x64-setup.exe`,
      `  InstallerSha256: ${sha256.toUpperCase()}`,
    ]),
    [`${id}.locale.en-US.yaml`]: file('defaultLocale', [
      ...about('en-US', 'An electronics lab for real boards', 'Place real boards and parts, wire them, write the program and watch it run. Everything works without the internet.'),
      'Moniker: coff',
      'Tags:',
      ...['arduino', 'circuit', 'electronics', 'esp32', 'learning', 'microcontroller', 'raspberry-pi-pico', 'robotics', 'simulator'].map((t) => `- ${t}`),
    ]),
    [`${id}.locale.tr-TR.yaml`]: file('locale', about('tr-TR', 'Gerçek kartlar için elektronik laboratuvarı', 'Gerçek kart ve parçaları yerleştir, kabloları bağla, programını yaz ve çalışırken izle. Hepsi internetsiz çalışır.')),
  };
}

function run([task, ...words]: string[]): number {
  const root = new URL('../', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
  const [first = '', second = '', third = ''] = words;
  switch (task) {
    case 'check': {
      let lock = true;
      try {
        read('apps/desktop/src-tauri/Cargo.lock');
      } catch {
        lock = false;
      }
      const { version } = JSON.parse(read('apps/desktop/package.json')) as { version: string };
      const { plugins } = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json')) as { plugins: { updater: { pubkey: string } } };
      const found = problems(first, { version, changes: read('CHANGELOG.md'), key: plugins.updater.pubkey, lock });
      for (const p of found) console.error(`- ${p}`);
      return found.length ? 1 : 0;
    }
    case 'notes':
      console.log(notesOf(read('CHANGELOG.md'), first));
      return 0;
    case 'store':
      console.log(storeVersion(first));
      return 0;
    case 'newer':
      return compare(first, second) > 0 ? 0 : 1;
    case 'winget': {
      const sha256 = createHash('sha256').update(readFileSync(second)).digest('hex');
      mkdirSync(third, { recursive: true });
      for (const [name, text] of Object.entries(winget(first, sha256, new Date().toISOString().slice(0, 10)))) writeFileSync(`${third}/${name}`, text);
      return 0;
    }
    default:
      console.error('check, notes, store, newer or winget');
      return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = run(process.argv.slice(2));
