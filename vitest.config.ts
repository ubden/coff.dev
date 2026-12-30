import { defineConfig } from 'vitest/config';

// A circuit that runs for some seconds takes its time on a busy computer.
export default defineConfig({ test: { testTimeout: 20_000 } });
