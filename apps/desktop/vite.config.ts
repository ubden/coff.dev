import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { catalogue } from './catalogue.plugin.ts';
import { examples } from './examples.plugin.ts';
import { licences } from './licences.plugin.ts';

export default defineConfig({
  plugins: [react(), catalogue(), examples(), licences()],
  // The desktop shell loads the files from disk, so addresses must not start with "/".
  base: './',
  server: { port: 5178, strictPort: true },
  build: { target: 'es2023', chunkSizeWarningLimit: 900 },
});
