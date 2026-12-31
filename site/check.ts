// Reads the finished pages again and says what is wrong with them. The builder stops when something is.
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';

/** `count`: pages that were read. `largest`: the heaviest page of a part, in bytes. */
export interface Findings {
  problems: string[];
  count: number;
  largest: [path: string, bytes: number] | undefined;
}

const unesc = (s: string) => s.replace(/&(?:amp|lt|gt|quot);/g, (c) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' })[c]!);

/** Checks a page by itself. `known`: every address of the site, with the names of the places in it. */
function checkPage(path: string, html: string, home: string, known: ReadonlyMap<string, ReadonlySet<string>>, say: (problem: string) => void): { title: string; description: string; links: string[] } {
  const one = (what: string, match: RegExp): string => {
    const found = [...html.matchAll(match)];
    if (found.length !== 1 || !found[0]![1]?.trim()) say(`${found.length} times ${what}`);
    return unesc(found[0]?.[1] ?? '');
  };
  const title = one('a title', /<title>([^<]*)<\/title>/g);
  const description = one('a description', /<meta name="description" content="([^"]*)">/g);
  one('a heading of the first rank', /<h1[^>]*>([\s\S]*?)<\/h1>/g);
  const canonical = one('a canonical address', /<link rel="canonical" href="([^"]*)">/g);
  if (canonical !== home + path) say(`calls itself ${canonical}`);
  if (!html.includes(`<html lang="${path.startsWith('tr/') ? 'tr' : 'en'}">`)) say('has the wrong language');
  if (title.length > 70) say(`title of ${title.length} letters: ${title}`);
  if (description.length < 50 || description.length > 165) say(`description of ${description.length} letters: ${description}`);
  // "undefined reference" is a message of the compiler and may stand there.
  if (/>undefined(?! reference)|"undefined(?! reference)|undefined"|\/undefined\/|undefined (?:V|mA|A|W|Ω)\b|\bNaN\b|\[object Object/.test(html)) say('shows a value that is not there');

  let rank = 0;
  for (const [, r] of html.matchAll(/<h([1-6])[ >]/g)) {
    if (Number(r) > rank + 1) say(`heading of rank ${r} after rank ${rank}`);
    rank = Number(r);
  }
  for (const [tag] of html.matchAll(/<img\b[^>]*>/g)) if (!/ alt="/.test(tag)) say(`picture without words: ${tag}`);
  for (const [, text] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g))
    try {
      const data = JSON.parse(text!) as Record<string, unknown>;
      if (data['@context'] !== 'https://schema.org' || !data['@type']) say('has data without a type');
      if (/undefined|null/.test(text!.replace(/"(?:\\.|[^"\\])*"/g, ''))) say('has data with an empty value');
    } catch {
      say('has data that cannot be read');
    }

  const links: string[] = [];
  const base = new URL(home + path);
  for (const [, , to] of html.matchAll(/\s(href|src|action|data-list|data-root|data-from)="([^"]*)"/g)) {
    const address = new URL(unesc(to!), base);
    if (!address.href.startsWith(home) || to!.startsWith('data:')) continue;
    // The program in the browser is built elsewhere and has its own checks.
    const target = decodeURIComponent(address.pathname.slice(new URL(home).pathname.length));
    if (target.startsWith('demo/')) continue;
    const places = known.get(target);
    if (!places) say(`leads to ${target}, which is not there`);
    else if (address.hash && (target === '' || target.endsWith('/')) && !address.hash.startsWith('#/') && !places.has(decodeURIComponent(address.hash.slice(1)))) say(`leads to ${target}${address.hash}, which is not there`);
    if (places && (target === '' || target.endsWith('/'))) links.push(target);
  }
  return { title, description, links };
}

/** `folder`: the built site. `home`: the address it is built for. `wanted`: pages that have to be there, without the language. */
export function checkSite(folder: URL, home: string, wanted: string[] = []): Findings {
  const problems: string[] = [];
  const files = globSync('**/*', { cwd: folder }).map((f) => f.replaceAll('\\', '/')).filter((f) => !f.startsWith('demo/') && f !== 'demo' && f !== '404.html' && statSync(new URL(encodeURI(f), folder)).isFile());
  const pages = new Map(files.filter((f) => f.endsWith('index.html')).map((f) => [f.slice(0, -'index.html'.length), readFileSync(new URL(f, folder), 'utf8')]));
  const known = new Map<string, Set<string>>([...files.map((f): [string, Set<string>] => [f, new Set()]), ...['images/', 'parts/', 'tr/parts/'].map((f): [string, Set<string>] => [f, new Set()]), ...[...pages].map(([path, html]): [string, Set<string>] => [path, new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!))])]);

  for (const path of wanted) for (const p of [path, `tr/${path}`]) if (!pages.has(p)) problems.push(`/${p} was not written`);

  const seen = { title: new Map<string, string>(), description: new Map<string, string>() };
  const links = new Map<string, string[]>();
  for (const [path, html] of pages) {
    const say = (p: string) => problems.push(`/${path} ${p}`);
    const found = checkPage(path, html, home, known, say);
    links.set(path, found.links);
    for (const what of ['title', 'description'] as const) {
      // The two languages may call an Arduino by the same name.
      const key = `${path.startsWith('tr/') ? 'tr' : 'en'} ${found[what]}`;
      const other = seen[what].get(key);
      if (other !== undefined) say(`has the same ${what} as /${other}`);
      seen[what].set(key, path);
    }
    const twin = path.startsWith('tr/') ? path.slice(3) : `tr/${path}`;
    if (!pages.has(twin)) say('is missing in the other language');
  }

  // Nobody should have to click more than three times.
  const steps = new Map<string, number>([['', 0], ['tr/', 0]]);
  for (const [path, n] of steps) for (const next of links.get(path) ?? []) if (!steps.has(next)) steps.set(next, n + 1);
  for (const path of pages.keys()) if ((steps.get(path) ?? 9) > 3) problems.push(`/${path} is ${steps.get(path) ?? 'never'} clicks away from the front page`);

  const listed: string[] = [];
  const maps = [...readFileSync(new URL('sitemap.xml', folder), 'utf8').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!);
  for (const map of maps) {
    const file = new URL(map.slice(home.length), folder);
    if (!map.startsWith(home) || !existsSync(file)) problems.push(`sitemap.xml names ${map}, which is not there`);
    else for (const m of readFileSync(file, 'utf8').matchAll(/<(?:loc|image:loc)>([^<]*)<\/(loc|image:loc)>/g)) {
      if (m[2] === 'loc') listed.push(m[1]!);
      else if (!known.has(m[1]!.slice(home.length))) problems.push(`${map} names the picture ${m[1]}, which is not there`);
    }
  }
  const real = new Set([...pages.keys()].map((p) => home + p));
  const named = new Set(listed);
  for (const address of named) if (!real.has(address)) problems.push(`the sitemap names ${address}, which is not there`);
  for (const address of real) if (!named.has(address)) problems.push(`the sitemap misses ${address}`);
  if (named.size !== listed.length) problems.push('the sitemap names a page twice');
  const program = new URL('demo/index.html', folder);
  if (existsSync(program) && !/<meta name="robots" content="noindex">/.test(readFileSync(program, 'utf8'))) problems.push('/demo/ would come up in the search results');
  return { problems, count: pages.size, largest: [...pages].map(([path, html]): [string, number] => [path, Buffer.byteLength(html)]).filter(([path]) => /^parts\/(?!kind\/|brand\/)./.test(path)).sort((a, b) => b[1] - a[1])[0] };
}
