import type { Text } from '@coff/catalog';
import { toBytes, type Token } from '../lex.ts';
import { fail, type Problem } from '../problem.ts';

/**
 * Files that a project of ESP-IDF puts into the program: a page, a picture, a certificate. The program reaches them by
 * `extern const char page_start[] asm("_binary_page_html_start");`, and the list of files stands in CMakeLists.txt.
 */

type File = { name: string; text: string };
/** Bytes of a file that the program may carry. A chip has no room for more. */
const MOST = 1_000_000;
const last = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const symbol = (path: string): string => last(path).replace(/[^A-Za-z0-9_]/g, '_');

/** The files that CMakeLists.txt names, by their symbols, and whether a zero follows them. */
function listed(files: readonly File[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const { text } of files.filter((f) => last(f.name) === 'CMakeLists.txt'))
    for (const [, kind, names] of text.replace(/#.*$/gm, '').matchAll(/\b(EMBED_TXTFILES|EMBED_FILES)\b([^)A-Z]*(?:(?!\b[A-Z][A-Z_]{3,}\b)[^)])*)/g))
      for (const [, quoted, bare] of names!.matchAll(/"([^"]+)"|([^\s"]+)/g)) out.set(symbol(quoted ?? bare!), kind === 'EMBED_TXTFILES');
  return out;
}

const OPEN = /^asm$|^__asm(__)?$/;
/** Puts the bytes of the files where the program asks for them. */
export function embed(tokens: readonly Token[], files: readonly File[], say: (hint: Problem) => void): Token[] {
  const out: Token[] = [];
  const inList = listed(files);
  const known = files.some((f) => last(f.name) === 'CMakeLists.txt' && f.text.includes('idf_component_register'));
  /** What the blocks around this place have brought already. */
  const there: Set<string>[] = [new Set()];
  let unit = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if ((t.unit ?? 0) !== unit) [unit, there.length, there[0]] = [t.unit ?? 0, 1, new Set()];
    if (t.text === '{') there.push(new Set());
    if (t.text === '}' && there.length > 1) there.pop();
    if (t.text !== 'extern' || t.kind !== 'name') {
      out.push(t);
      continue;
    }
    let k = i + 1;
    while (tokens[k]?.kind === 'name' && !OPEN.test(tokens[k + 1]?.text ?? '')) k++;
    const [name, isList] = [tokens[k - 1]!, tokens[k]?.text === '[' && tokens[k + 1]?.text === ']'];
    const at = isList ? k + 2 : k + 1;
    const where = tokens[at + 2];
    if (!OPEN.test(tokens[at]?.text ?? '') || tokens[at + 1]?.text !== '(' || where?.kind !== 'text' || tokens[at + 3]?.text !== ')') {
      out.push(t);
      continue;
    }
    const [, which, end] = /^_binary_(\w+)_(start|end)$/.exec(where.bytes ?? '') ?? [];
    if (!which || !isList) fail(where, `"${where.bytes}" burada bilinmiyor. Projedeki bir dosyanın adı şöyle yazılır: extern const char page_start[] asm("_binary_page_html_start");`, `"${where.bytes}" is not known here. A file of the project is written like this: extern const char page_start[] asm("_binary_page_html_start");`);
    const file = files.find((f) => symbol(f.name) === which);
    if (!file) fail(where, `"${where.bytes}" için projede bir dosya yok. Adı "${which!.replace(/_([^_]+)$/, '.$1')}" gibi olan dosyayı projeye ekle.`, `No file of the project belongs to "${where.bytes}". Add the file to the project, its name is like "${which!.replace(/_([^_]+)$/, '.$1')}".`);
    if (known && !inList.has(which!)) {
      const text: Text = { tr: `Gerçek projede bu dosya programa girmez: main/CMakeLists.txt içinde idf_component_register(… EMBED_TXTFILES "${last(file!.name)}") yaz.`, en: `In the real project this file does not get into the program. Write idf_component_register(… EMBED_TXTFILES "${last(file!.name)}") in main/CMakeLists.txt.` };
      say({ line: where.line, col: where.col, length: where.length, text });
    }
    const bytes = toBytes(file!.text);
    // A zero stands behind a text. Behind another file it does not count.
    const size = bytes.length + (inList.get(which!) === false ? 0 : 1);
    if (bytes.length > MOST) fail(where, `"${last(file!.name)}" programa sığmayacak kadar büyük.`, `"${last(file!.name)}" is too large for the program.`);
    const kind = tokens.slice(i + 1, k - 1).filter((x) => x.text !== 'const');
    const put = (...words: (string | Token)[]): void => void out.push(...words.map((w) => (typeof w === 'string' ? { ...t, kind: /^\w/.test(w) ? ('name' as const) : ('op' as const), text: w } : w)));
    const own = `__file_${which}`;
    if (!there.some((s) => s.has(own))) {
      there.at(-1)!.add(own);
      put('static', 'const', 'unsigned', 'char', own, '[', { ...t, kind: 'number', text: String(bytes.length + 1), value: bytes.length + 1, suffix: '' }, ']', '=', { ...where, bytes }, ';');
    }
    put('const', ...kind, '*', 'const', name, '=', '(', 'const', ...kind, '*', ')', '(', own);
    if (end === 'end') put('+', { ...t, kind: 'number', text: String(size), value: size, suffix: '' });
    put(')');
    i = at + 3;
  }
  return out;
}
