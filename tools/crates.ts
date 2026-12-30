/**
 * Lists the Rust packages that end up in the installed program, with their licence texts, for the page "About".
 * `tauri build` runs it by itself:
 *
 *   node tools/crates.ts        writes apps/desktop/crates.json
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface Licensed {
  name: string;
  version: string;
  licence: string;
  /** Where exactly this source can be had. */
  url: string;
  texts: string[];
}

export interface Metadata {
  packages: { id: string; name: string; version: string; license: string | null; authors: string[]; manifest_path: string; targets: { kind: string[] }[] }[];
  resolve: { root: string; nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] };
}
type Crate = Metadata['packages'][number];

/** What is linked into the program. Macros and what only builds it run on the computer of the builder. */
export function linked({ packages, resolve }: Metadata): Crate[] {
  const crates = new Map(packages.map((p) => [p.id, p]));
  const nodes = new Map(resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const visit = (id: string) => {
    for (const { pkg, dep_kinds } of nodes.get(id)?.deps ?? []) {
      if (seen.has(pkg) || !dep_kinds.some((d) => d.kind === null) || crates.get(pkg)!.targets.some((t) => t.kind.includes('proc-macro'))) continue;
      seen.add(pkg);
      visit(pkg);
    }
  };
  visit(resolve.root);
  return [...seen].map((id) => crates.get(id)!).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

const TEXT = /^(un)?licen[cs]es?([-_. ]|$)|^(copying|copyright|notice)([-_. ]|$)/i;

function texts(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .filter((f) => TEXT.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((f) => (f.isDirectory() ? readdirSync(join(folder, f.name)).map((n) => join(folder, f.name, n)) : [join(folder, f.name)]))
    .map((f) => readFileSync(f, 'utf8').replace(/\r/g, '').trim());
}

const BSD = `Copyright (c)

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

/** For a package that names its licence but forgot the text. `known`: texts that are the same for everybody. */
export function usualText(licence: string, authors: string[], known: Readonly<Record<string, string | undefined>>): string | undefined {
  const offered = licence.split(/\s+OR\s+|\//).map((l) => l.replace(/[()]/g, '').trim());
  const mine = offered.map((l) => ({ MIT: known['MIT'], 'BSD-3-Clause': BSD })[l]).find((t) => t);
  if (mine) return mine.replace(/^Copyright.*$/m, `Copyright (c) ${authors.map((a) => a.replace(/\s*<.*>/, '')).join(', ') || 'the authors'}`);
  return offered.map((l) => (l === 'MIT' ? undefined : known[l])).find((t) => t);
}

function run(): void {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const shell = join(root, 'apps/desktop/src-tauri');
  const say = (program: string, words: string[]) => execFileSync(program, words, { cwd: shell, encoding: 'utf8', maxBuffer: 1 << 28 });
  const target = process.env['TAURI_ENV_TARGET_TRIPLE'] ?? /^host: (.+)$/m.exec(say('rustc', ['-vV']))![1]!;
  const metadata = JSON.parse(say('cargo', ['metadata', '--locked', '--format-version', '1', '--filter-platform', target])) as Metadata;
  const [apache, mit] = ['LICENSE-APACHE', 'LICENSE-MIT'].map((f) => readFileSync(join(root, f), 'utf8').replace(/\r/g, '').trim());

  const crates = linked(metadata).map((c) => ({ c, own: texts(dirname(c.manifest_path)) }));
  const known = { MIT: mit!, 'Apache-2.0': apache!, 'MPL-2.0': crates.find(({ c, own }) => c.license === 'MPL-2.0' && own.length === 1)?.own[0] };
  const without: string[] = [];
  const list = crates.map(({ c, own }): Licensed => {
    const usual = own.length ? undefined : usualText(c.license ?? '', c.authors, known);
    if (!own.length && !usual) without.push(`${c.name} ${c.version} (${c.license ?? 'no licence named'})`);
    return { name: c.name, version: c.version, licence: c.license ?? 'see text', url: `https://crates.io/crates/${c.name}/${c.version}`, texts: usual ? [usual] : own };
  });

  const papers = join(say('rustc', ['--print', 'sysroot']).trim(), 'share/doc/rust');
  const rust = ['LICENSE-MIT', 'LICENSE-APACHE'].map((f) => join(papers, f)).filter((f) => existsSync(f));
  list.push({ name: 'Rust standard library', version: say('rustc', ['-V']).split(' ')[1]!, licence: 'MIT OR Apache-2.0', url: 'https://github.com/rust-lang/rust', texts: rust.map((f) => readFileSync(f, 'utf8').trim()) });
  if (target.includes('linux')) {
    const lgpl = '/usr/share/common-licenses/LGPL-2.1';
    list.push({
      name: 'WebKitGTK, GTK and the libraries they need',
      version: 'Ubuntu 22.04',
      licence: 'LGPL-2.1-or-later and others',
      url: 'https://packages.ubuntu.com/source/jammy/webkit2gtk',
      texts: ['Only the AppImage carries these libraries. They are unchanged packages of Ubuntu 22.04. Their source and their licences are at https://packages.ubuntu.com, under the name of each library.', ...(existsSync(lgpl) ? [readFileSync(lgpl, 'utf8').trim()] : [])],
    });
  }
  writeFileSync(join(root, 'apps/desktop/crates.json'), JSON.stringify(list));
  console.log(`${list.length} Rust packages for ${target}`);
  // Nobody should get a program whose licences are not kept.
  if (without.length) throw new Error(`No licence text: ${without.join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) run();
