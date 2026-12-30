import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import type { Licensed } from '../../tools/crates.ts';

const root = resolve(import.meta.dirname, '../..');
const NAME = 'virtual:licences';

interface Manifest {
  name: string;
  version: string;
  license?: string;
  homepage?: string;
  repository?: string | { url?: string };
  dependencies?: Record<string, string>;
}

/**
 * Lists the open source packages that really end up in the program, with their licence texts. The installed program has
 * Rust packages too: tools/crates.ts wrote them down before.
 */
export function licences(): Plugin {
  const find = (name: string, from: string): string | undefined => {
    for (let at = from; ; at = dirname(at)) {
      const file = join(at, 'node_modules', name, 'package.json');
      if (existsSync(file)) return file;
      if (at === dirname(at)) return undefined;
    }
  };
  return {
    name: 'coff-licences',
    resolveId: (id) => (id === NAME ? `\0${NAME}` : undefined),
    load(id) {
      if (id !== `\0${NAME}`) return undefined;
      const seen = new Map<string, Licensed>();
      const visit = (file: string) => {
        const m = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
        const folder = dirname(file);
        for (const dep of Object.keys(m.dependencies ?? {})) {
          // Type descriptions are only used while building.
          if (dep.startsWith('@types/')) continue;
          const next = find(dep, folder);
          if (!next || seen.has(dep)) continue;
          const d = JSON.parse(readFileSync(next, 'utf8')) as Manifest;
          if (!dep.startsWith('@coff/')) {
            const text = readdirSync(dirname(next)).find((f) => /^(licen[cs]e|copying)/i.test(f));
            const repo = typeof d.repository === 'string' ? d.repository : d.repository?.url;
            const url = d.homepage ?? repo?.replace(/^git\+/, '').replace(/\.git$/, '') ?? `https://www.npmjs.com/package/${dep}`;
            seen.set(dep, { name: dep, version: d.version, licence: d.license ?? 'see text', url, texts: text ? [readFileSync(join(dirname(next), text), 'utf8')] : [] });
          } else seen.set(dep, { name: '', version: '', licence: '', url: '', texts: [] });
          visit(next);
        }
      };
      visit(join(root, 'apps/desktop/package.json'));
      const crates = join(import.meta.dirname, 'crates.json');
      const list = [...[...seen.values()].filter((l) => l.name), ...(existsSync(crates) ? (JSON.parse(readFileSync(crates, 'utf8')) as Licensed[]) : [])];
      // Hundreds of packages share a few texts.
      const texts = [...new Set(list.flatMap((l) => l.texts))];
      const place = new Map(texts.map((t, i) => [t, i]));
      const licences = list.sort((a, b) => a.name.localeCompare(b.name)).map((l) => ({ ...l, texts: l.texts.map((t) => place.get(t)) }));
      return `export const texts = ${JSON.stringify(texts)};\nexport const licences = ${JSON.stringify(licences)};`;
    },
  };
}
