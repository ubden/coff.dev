import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Plugin } from 'vite';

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

/** Lists the open source packages that really end up in the program, with their licence texts. */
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
      const seen = new Map<string, { name: string; version: string; licence: string; url: string; text: string }>();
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
            seen.set(dep, { name: dep, version: d.version, licence: d.license ?? 'see text', url, text: text ? readFileSync(join(dirname(next), text), 'utf8') : '' });
          } else seen.set(dep, { name: '', version: '', licence: '', url: '', text: '' });
          visit(next);
        }
      };
      visit(join(root, 'apps/desktop/package.json'));
      return `export const licences = ${JSON.stringify([...seen.values()].filter((l) => l.name).sort((a, b) => a.name.localeCompare(b.name)))};`;
    },
  };
}
