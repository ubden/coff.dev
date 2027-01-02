/**
 * Checks every board.json and part.json, and can write previews.
 *   node tools/check-items.ts [--svg <folder>] [--scale <pixels per mm>] [filter]
 * With --svg it writes one picture per item and a gallery.html that holds them all.
 * A hint is nothing wrong by itself, but somebody should look at it once more.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BLEED, drawItem, toSvg, validateItem, type Item } from '../packages/catalog/src/index.ts';
import { hintsFor } from './item-hints.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function findItems(): { file: string; folder: string }[] {
  return (['boards', 'parts'] as const).flatMap((kind) =>
    readdirSync(join(root, kind), { recursive: true, encoding: 'utf8' })
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => p.endsWith(kind === 'boards' ? '/board.json' : '/part.json'))
      .sort()
      .map((p) => ({ file: `${kind}/${p}`, folder: dirname(p) })),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--svg');
  const out = at >= 0 ? args.splice(at, 2)[1] : undefined;
  const sc = args.indexOf('--scale');
  const scale = Number(sc >= 0 ? args.splice(sc, 2)[1] : 6);
  const filter = args[0];
  let broken = 0;
  const gallery: string[] = [];
  const items = findItems().filter((i) => !filter || i.folder.includes(filter));
  for (const { file, folder } of items) {
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(join(root, file), 'utf8'));
    } catch (e) {
      broken++;
      console.log(`FAIL ${file}\n     not valid JSON: ${(e as Error).message}`);
      continue;
    }
    const problems = validateItem(data, folder);
    if (problems.length) broken++;
    const hints = problems.length ? [] : hintsFor(data as Item);
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${file}${problems.map((p) => `\n     ${p}`).join('')}${hints.map((h) => `\n     hint: ${h}`).join('')}`);
    if (out && !problems.length) {
      const item = data as Item;
      const [w, h] = item.size;
      mkdirSync(out, { recursive: true });
      const name = folder.replace('/', '_');
      const svg = toSvg(drawItem(item), [-BLEED, -BLEED, w + 2 * BLEED, h + 2 * BLEED], `g${gallery.length}-`);
      writeFileSync(join(out, `${name}.svg`), svg);
      gallery.push(`<figure id="${name}" style="--w:${w + 2 * BLEED};--h:${h + 2 * BLEED}">${svg}<figcaption>${item.name}</figcaption></figure>`);
    }
  }
  if (out && gallery.length)
    writeFileSync(
      join(out, 'gallery.html'),
      `<!doctype html><meta charset="utf-8"><title>Drawings</title><style>
body{margin:0;padding:24px;background:radial-gradient(circle at 30% 0,#1b2c33,#0c1216) fixed;color:#9fb0b6;font:12px system-ui;display:flex;flex-wrap:wrap;gap:24px;align-items:flex-end}
figure{margin:0}figure svg{display:block;width:calc(var(--w)*${scale}px);height:calc(var(--h)*${scale}px)}figcaption{padding-top:6px}
</style>${gallery.join('')}`,
    );
  console.log(`${items.length} file(s), ${broken} with problems`);
  process.exitCode = broken ? 1 : 0;
}
