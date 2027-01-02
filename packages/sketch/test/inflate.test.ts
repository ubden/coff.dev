import { deflateRawSync, deflateSync, gzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { inflate } from '../src/inflate.ts';

const page = `<!doctype html><title>Lamp</title>${Array.from({ length: 300 }, (_, i) => `<p>Row ${i}: ${Math.imul(i, 2654435761) >>> 0}</p>`).join('\n')}`;
const text = (b: Uint8Array | undefined) => b && new TextDecoder().decode(b);

test('unpacks what the usual programs pack, at every level', () => {
  for (const words of ['a', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', page, page.repeat(40)])
    for (const level of [0, 1, 6, 9]) for (const pack of [gzipSync, deflateSync, deflateRawSync]) expect(text(inflate(pack(words, { level }))) === words, `${words.length} ${level}`).toBe(true);
  // Bytes without any order.
  const noise = Uint8Array.from({ length: 5000 }, (_, i) => Math.imul(i + 7, 2654435761) >>> 24);
  expect(inflate(gzipSync(noise))).toEqual(noise);
});

test('gives nothing for bytes that are something else or that end too early', () => {
  expect(inflate(new Uint8Array())).toBeUndefined();
  expect(inflate(new TextEncoder().encode('<!doctype html>'))).toBeUndefined();
  expect(inflate(gzipSync(page).subarray(0, 200))).toBeUndefined();
});
