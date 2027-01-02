/**
 * Builds the extension for VS Code and packs it into one file, which VS Code installs as it is.
 *
 *   node apps/vscode/build.ts                     makes dist/coff-dev-<version>.vsix
 *   node apps/vscode/build.ts --app <folder>      takes the program from there and does not build it again
 */
import { zip } from '@coff/project';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import { build } from 'vite';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DESKTOP = join(HERE, '../desktop');
const ROOT = join(HERE, '../..');

const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const safe = (words: string): string => words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface Manifest {
  name: string;
  displayName: string;
  publisher: string;
  engines: { vscode: string };
  categories: string[];
  keywords: string[];
  extensionKind: string[];
  homepage: string;
}

/** What VS Code reads before it opens the package. A version has no word behind it there. */
export function listing(manifest: Manifest, version: string, about: string): string {
  const property = (id: string, value: string) => `      <Property Id="Microsoft.VisualStudio.${id}" Value="${safe(value)}" />`;
  return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${manifest.name}" Version="${version}" Publisher="${manifest.publisher}" />
    <DisplayName>${safe(manifest.displayName)}</DisplayName>
    <Description xml:space="preserve">${safe(about)}</Description>
    <Tags>${safe(manifest.keywords.join(','))}</Tags>
    <Categories>${safe(manifest.categories.join(','))}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
${[property('Code.Engine', manifest.engines.vscode), property('Code.ExtensionKind', manifest.extensionKind.join(',')), property('Code.LocalizedLanguages', 'tr'), property('Services.Links.Source', manifest.homepage), property('Services.GitHubFlavoredMarkdown', 'true')].join('\n')}
    </Properties>
    <License>extension/LICENSE.txt</License>
    <Icon>extension/icon.png</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Code.Translation.TR" Path="extension/package.nls.tr.json" Addressable="true" />
  </Assets>
</PackageManifest>
`;
}

/** The kinds of files in the package, which has to name each of them. */
export const kindsOf = (names: Iterable<string>): string => {
  const known: Record<string, string> = { json: 'application/json', js: 'application/javascript', cjs: 'application/javascript', css: 'text/css', html: 'text/html', md: 'text/markdown', png: 'image/png', svg: 'image/svg+xml', txt: 'text/plain', vsixmanifest: 'text/xml' };
  const ends = [...new Set([...names].map((n) => n.split('.').at(-1)!.toLowerCase()))].sort();
  return `<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${ends.map((e) => `<Default Extension=".${e}" ContentType="${known[e] ?? 'application/octet-stream'}" />`).join('')}</Types>\n`;
};

function filesIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((f) => (f.isFile() ? [relative(folder, join(f.parentPath, f.name)).split(sep).join('/')] : []));
}

async function main(args: string[]): Promise<void> {
  const out = join(HERE, 'dist');
  const inside = join(out, 'extension');
  const ready = args[0] === '--app' ? args[1] : undefined;
  const version = json<{ version: string }>(join(DESKTOP, 'package.json')).version.replace(/-.*/, '');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(inside, { recursive: true });

  if (ready) cpSync(ready, join(inside, 'app'), { recursive: true });
  else {
    const was = process.cwd();
    process.chdir(DESKTOP);
    await build({ root: DESKTOP, logLevel: 'warn', build: { outDir: join(inside, 'app'), emptyOutDir: true } });
    process.chdir(was);
  }
  if (!existsSync(join(inside, 'app/index.html'))) throw new Error('There is no program to put into the extension.');
  // It runs in VS Code and in a browser, so it is one plain file without anything of Node.
  await build({
    configFile: false,
    logLevel: 'warn',
    build: { lib: { entry: join(HERE, 'src/extension.ts'), formats: ['cjs'], fileName: () => 'extension.cjs' }, outDir: inside, emptyOutDir: false, target: 'es2022', rollupOptions: { external: ['vscode'] } },
  });

  const manifest = json<Manifest>(join(HERE, 'manifest.json'));
  writeFileSync(join(inside, 'package.json'), JSON.stringify({ ...manifest, version }, null, 2));
  cpSync(join(HERE, 'nls.json'), join(inside, 'package.nls.json'));
  cpSync(join(HERE, 'nls.tr.json'), join(inside, 'package.nls.tr.json'));
  cpSync(join(HERE, 'README.md'), join(inside, 'README.md'));
  cpSync(join(ROOT, 'CHANGELOG.md'), join(inside, 'CHANGELOG.md'));
  cpSync(join(DESKTOP, 'src-tauri/icons/128x128.png'), join(inside, 'icon.png'));
  writeFileSync(join(inside, 'LICENSE.txt'), ['LICENSE-MIT', 'LICENSE-APACHE'].map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\n\n'));

  const names = filesIn(inside);
  const about = json<{ description: string }>(join(HERE, 'nls.json')).description;
  const files = new Map<string, string | Uint8Array>([
    ['extension.vsixmanifest', listing(manifest, version, about)],
    ['[Content_Types].xml', kindsOf(['extension.vsixmanifest', ...names])],
    ...names.map((name) => [`extension/${name}`, new Uint8Array(readFileSync(join(inside, name)))] as const),
  ]);
  const pack = join(out, `${manifest.name}-${version}.vsix`);
  const bytes = zip(files, new Date(), (b) => deflateRawSync(b, { level: 9 }));
  writeFileSync(pack, bytes);
  console.log(`${relative(process.cwd(), pack)}  ${(bytes.length / 1e6).toFixed(1)} MB, ${files.size} files`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
