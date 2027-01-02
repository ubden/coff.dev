import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { purposeOf } from '../../packages/catalog/src/does.ts';
import type { Item } from '@coff/catalog';

const root = resolve(import.meta.dirname, '../..');
const NAME = 'virtual:catalogue';

/**
 * Offers all boards and parts as a small list that is there at once, and each full file only when it is
 * needed. With more than a thousand items nothing else would start quickly.
 */
export function catalogue(): Plugin {
  const files = () =>
    (['boards', 'parts'] as const).flatMap((kind) =>
      readdirSync(join(root, kind), { recursive: true, encoding: 'utf8' })
        .map((p) => p.replaceAll('\\', '/'))
        .filter((p) => /^[^/]+\/[^/]+\/(board|part)\.json$/.test(p))
        .sort()
        .map((p) => join(root, kind, p).replaceAll('\\', '/')),
    );
  return {
    name: 'coff-catalogue',
    resolveId: (id) => (id === NAME ? `\0${NAME}` : undefined),
    load(id) {
      if (id !== `\0${NAME}`) return undefined;
      const list = files().map((file) => {
        this.addWatchFile(file);
        const i = JSON.parse(readFileSync(file, 'utf8')) as Item;
        return { file, entry: { id: i.id, kind: i.kind, brand: i.brand, name: i.name, title: i.title, category: i.category, summary: i.summary, chip: i.chip, aliases: i.aliases, features: i.features?.map((f) => f.what), size: i.size, job: purposeOf(i), state: i.review.state } };
      });
      return `export const entries = ${JSON.stringify(list.map((l) => l.entry))};
export const load = { ${list.map((l) => `${JSON.stringify(l.entry.id)}: () => import(${JSON.stringify(l.file)})`).join(', ')} };`;
    },
    configureServer(server) {
      server.watcher.add([join(root, 'boards'), join(root, 'parts')]);
      const refresh = (file: string) => {
        if (!/[\\/](board|part)\.json$/.test(file)) return;
        const module = server.moduleGraph.getModuleById(`\0${NAME}`);
        if (module) server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', refresh).on('unlink', refresh);
    },
  };
}
