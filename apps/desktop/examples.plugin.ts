import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Lesson } from '@coff/project';
import type { Plugin } from 'vite';
import { exampleOf } from './src/example.ts';

const folder = resolve(import.meta.dirname, '../../content/lessons');
const NAME = 'virtual:examples';

/** Offers what the list of examples shows and filters by as one small file. The lessons themselves are loaded one by one. */
export function examples(): Plugin {
  return {
    name: 'coff-examples',
    resolveId: (id) => (id === NAME ? `\0${NAME}` : undefined),
    load(id) {
      if (id !== `\0${NAME}`) return undefined;
      const files = readdirSync(folder).filter((f) => f.endsWith('.json'));
      const all = files.map((f) => {
        const file = join(folder, f);
        this.addWatchFile(file);
        return exampleOf(JSON.parse(readFileSync(file, 'utf8')) as Lesson);
      });
      // As a text it is read several times faster than as a program.
      return `export const examples = JSON.parse(${JSON.stringify(JSON.stringify(all.sort((a, b) => a.order - b.order)))});`;
    },
    configureServer(server) {
      server.watcher.add(folder);
      const refresh = (file: string) => {
        if (!file.replaceAll('\\', '/').includes('/content/lessons/')) return;
        const module = server.moduleGraph.getModuleById(`\0${NAME}`);
        if (module) server.moduleGraph.invalidateModule(module);
        server.ws.send({ type: 'full-reload' });
      };
      server.watcher.on('add', refresh).on('unlink', refresh);
    },
  };
}
