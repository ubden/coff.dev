import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // A circuit that runs for some seconds takes its time on a busy computer.
    testTimeout: 20_000,
    exclude: ['**/node_modules/**', '**/.*/**'],
  },
});
