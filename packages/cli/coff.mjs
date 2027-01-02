#!/usr/bin/env node
// Coff.dev without a window. Needs Node.js 22.18 or newer and nothing else: the packages of this repository are found
// even where nobody ran `npm install`.
import { registerHooks } from 'node:module';

const OWN = /^@coff\/(assistant|avr|catalog|project|robot|sketch)$/;
registerHooks({
  resolve: (name, context, next) => (OWN.test(name) ? { url: new URL(`../${OWN.exec(name)[1]}/src/index.ts`, import.meta.url).href, format: 'module-typescript', shortCircuit: true } : next(name, context)),
});
// Whoever reads the output may stop in the middle of it, as `head` does.
process.stdout.on('error', (e) => process.exit(e.code === 'EPIPE' ? 0 : 1));
const { main } = await import('./src/main.ts');
process.exitCode = await main(process.argv.slice(2));
