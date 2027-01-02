import { readAddress } from '@coff/sketch';
import { BRIDGE } from './net-bridge.ts';

/** What the browser of the phone has found out about the text of a page. */
export interface Dressed {
  html: string;
  /** Scripts and styles that the page wants from other addresses, as they are written there. */
  wants: string[];
  /** The page asks to be loaded again. */
  refresh: Refresh | undefined;
}
export interface Refresh {
  /** Seconds. */
  after: number;
  to: string | undefined;
}

// Tags and comments. What is between two of them is text.
const TAG = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-z][^\s/>]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const PAIR = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
const SIGNS: Record<string, string> = { '&amp;': '&', '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>' };
const plain = (words: string): string => words.replace(/&(?:amp|quot|#39|lt|gt);/g, (s) => SIGNS[s]!);
const quoted = (words: string): string => words.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

function pairs(words: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, name, a, b, c] of words.matchAll(PAIR)) if (!out.has(name!.toLowerCase())) out.set(name!.toLowerCase(), plain(a ?? b ?? c ?? ''));
  return out;
}

/** `5; url=/x`, in a tag or in a header. */
export function readRefresh(words: string): Refresh | undefined {
  const m = /^\s*(\d+(?:\.\d*)?|\.\d+)\s*(?:[;,\s]\s*(?:url\s*=\s*)?["']?([^"']*)["']?)?\s*$/i.exec(words);
  return m ? { after: Number(m[1]), to: m[2]?.trim() || undefined } : undefined;
}

// A page in a frame has no address of its own, and nobody can teach the real `location` another one. So its
// scripts get a thing that behaves like it. Only where something is done with it: a word in a text stays.
const PLACE = new RegExp(
  String.raw`(?<![\w$.'"\x60-])(?<!\b(?:var|let|const)\s+)(?:(?:window|document|self|top|parent)\s*\.\s*)?location(?=\s*(?:=(?!=)|\.\s*(?:href|hostname|host|origin|pathname|search|hash|port|protocol|reload|replace|assign|toString)\b))` +
    // A text can be a small program too: setTimeout("location.reload()", 5000).
    String.raw`|(?<=['"\x60])(?:(?:window|document)\.)?location(?=\.(?:href\s*=(?!=)|(?:reload|replace|assign)\s*\())`,
  'g',
);
export const movePlace = (code: string): string => code.replace(PLACE, 'phoneLocation');

/**
 * Makes the text of a page ready for the frame: scripts and styles from other addresses move into the page, because
 * the frame may load nothing by itself. `files`: what the board gave for them. Undefined: it is not there.
 */
export function dressPage(html: string, files: ReadonlyMap<string, string | undefined> = new Map()): Dressed {
  const wants: string[] = [];
  const last: string[] = [];
  let [out, at] = ['', 0];
  let refresh: Refresh | undefined;
  TAG.lastIndex = 0;
  for (let m = TAG.exec(html); m; m = TAG.exec(html)) {
    out += html.slice(at, m.index);
    at = m.index + m[0].length;
    const [all, closing, name = '', words = ''] = m;
    const tag = name.toLowerCase();
    if (closing || !tag) {
      out += all;
      continue;
    }
    const has = pairs(words);
    if (tag === 'script' || tag === 'style') {
      // What is inside is no HTML.
      const end = new RegExp(`</${tag}[^>]*>`, 'gi');
      end.lastIndex = at;
      const close = end.exec(html);
      const inside = html.slice(at, close?.index ?? html.length);
      at = TAG.lastIndex = close ? close.index + close[0].length : html.length;
      const src = tag === 'script' ? has.get('src') : undefined;
      if (src !== undefined && !/^data:/i.test(src)) {
        wants.push(src);
        const code = files.get(src);
        if (code === undefined) continue;
        const kind = has.get('type');
        const text = `<script${kind ? ` type="${quoted(kind)}"` : ''}>${movePlace(code).replace(/<\/(script)/gi, '<\\/$1')}</script>`;
        // A script that comes from elsewhere can wait until the page is there. One in the page cannot.
        if (has.has('defer') || has.has('async')) last.push(text);
        else out += text;
      } else out += `${all}${tag === 'script' ? movePlace(inside) : inside}</${tag}>`;
      continue;
    }
    if (tag === 'link') {
      const href = has.get('href');
      if (/^data:text\/css/i.test(href ?? '')) out += all;
      if (/^data:/i.test(href ?? '')) continue;
      if (href === undefined || !/\bstylesheet\b/i.test(has.get('rel') ?? '')) continue;
      wants.push(href);
      const style = files.get(href);
      const media = has.get('media');
      if (style !== undefined) out += `<style${media ? ` media="${quoted(media)}"` : ''}>${style.replace(/<\/(style)/gi, '<\\/$1')}</style>`;
      continue;
    }
    if (tag === 'base') continue;
    if (tag === 'meta' && /^refresh$/i.test(has.get('http-equiv') ?? '')) {
      refresh ??= readRefresh(has.get('content') ?? '');
      continue;
    }
    // Small programs in a tag: onclick="...".
    out += all.replace(/([\s"']on\w+\s*=\s*|=\s*["']?\s*javascript:)("[^"]*"|'[^']*'|[^"'>]+)/gi, (_, before: string, code: string) => (/^["']/.test(code) ? before + code[0] + movePlace(code.slice(1)) : before + movePlace(code)));
  }
  out += html.slice(at);
  return { html: out + last.join(''), wants, refresh };
}

/** What a page may do: show what is in its own text, and nothing else. Whatever it needs it has to ask the app for. */
export const rulesFor = (address: string): string =>
  ["default-src 'none'", "script-src 'unsafe-inline' 'unsafe-eval' data:", "style-src 'unsafe-inline' data:", 'img-src data: blob:', 'font-src data:', 'media-src data: blob:', "form-action 'none'", `base-uri ${originOf(address)}`].join('; ');

/** What the script in front of a page knows from the start. */
export interface Start {
  /** Proves that a message comes from this page. */
  token: string;
  address: string;
  /** What pages from this address have kept. */
  kept: Record<string, string>;
  /** How far down the same page was. */
  scroll: number;
}

/** The whole text for the frame. The rules come first, so that they hold for everything behind them. */
export function framed(html: string, start: Start): string {
  // A text inside a script must not end the script.
  const words = JSON.stringify(start).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');
  const type = /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html)?.[0] ?? '';
  return `${type}<meta http-equiv="Content-Security-Policy" content="${quoted(rulesFor(start.address))}"><meta http-equiv="x-dns-prefetch-control" content="off"><base href="${quoted(start.address)}"><script>(${BRIDGE})(${words})</script>${html.slice(type.length)}`;
}

/** Something without tags on a page of its own, as browsers show it. */
export const asPage = (words: string): string => `<!doctype html><title></title><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${words.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</pre>`;
export const dataOf = (bytes: string, type: string): string => `data:${type};base64,${btoa(bytes)}`;
export const pictureAsPage = (address: string): string => `<!doctype html><title></title><body style="margin:0;display:grid;place-items:center;min-height:100vh"><img alt="" style="max-width:100%" src="${quoted(address)}">`;

/** Takes a stream of pictures apart, as cameras send it: each part stands behind the same line and has headers of its own. */
export class Parts {
  private line: string;
  private box = '';
  /** `type`: what the header Content-Type says. */
  constructor(type: string) {
    // Some write the two dashes into the name of the line as well.
    const name = /boundary=\s*"?([^";]+)/i.exec(type)?.[1]?.trim().replace(/^-+/, '');
    this.line = name ? `--${name}` : '';
  }

  /** The parts that are complete now. */
  add(bytes: string): { type: string; body: string }[] {
    this.box += bytes;
    this.line ||= /^\s*(--\S+)\r?\n/.exec(this.box)?.[1] ?? '';
    const out: { type: string; body: string }[] = [];
    while (this.line) {
      const at = this.box.indexOf(this.line);
      const rest = at < 0 ? undefined : /\r?\n\r?\n/.exec(this.box.slice(at, at + 2000));
      if (!rest) break;
      const head = this.box.slice(at, at + rest.index);
      const from = at + rest.index + rest[0].length;
      const length = /^content-length:\s*(\d+)/im.exec(head)?.[1];
      const end = length ? from + Number(length) : this.box.indexOf(this.line, from);
      if (end < from || end > this.box.length) break;
      const body = this.box.slice(from, end);
      out.push({ type: /^content-type:\s*([^\s;]+)/im.exec(head)?.[1] ?? '', body: length ? body : body.replace(/\r?\n$/, '') });
      this.box = this.box.slice(end);
    }
    return out;
  }
}

/** Letters out of bytes. `odd`: nobody said which ones they are, so letters such as ğ and ş come out wrong. */
export function lettersOf(bytes: string, type: string, turkish: boolean): { text: string; odd: boolean } {
  const list = Uint8Array.from(bytes, (c) => c.charCodeAt(0));
  const said = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]+charset=["']?\s*([\w-]+)/i.exec(bytes.slice(0, 2048))?.[1];
  const read = (name: string, fatal = false) => new TextDecoder(name, { fatal }).decode(list);
  if (said || !/[\x80-\xff]/.test(bytes) || /json/i.test(type)) {
    try {
      return { text: read(said ?? 'utf-8'), odd: false };
    } catch {
      return { text: read('utf-8'), odd: false };
    }
  }
  // Without a word about it browsers take the old letters of the country, one byte for each.
  let odd = true;
  try {
    read('utf-8', true);
  } catch {
    odd = false;
  }
  return { text: read(turkish ? 'windows-1254' : 'windows-1252'), odd };
}

const originOf = (address: string): string => {
  const a = readAddress(address);
  return a ? `${a.scheme}://${a.host}${a.port === 80 ? '' : `:${a.port}`}` : address;
};
/** Without what goes with it on the desk: 192.168.4.1/on. */
export const shortOf = (address: string): string => address.replace(/^http:\/\//, '').replace(/\/$/, '');

/** What people write into the bar as a whole address. Undefined: it is none. */
export function typedAddress(words: string): string | undefined {
  const text = words.trim();
  if (!text || /\s/.test(text)) return undefined;
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    return /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The whole address of something that a page has written. Pages put addresses together out of `location`, which is empty in a frame. */
export function addressOn(page: string, to: string): string {
  const here = readAddress(page);
  let text = to.trim().replace(/^about:srcdoc/i, page).replace(/^null(?=\/|$)/, originOf(page));
  if (here) text = text.replace(/^(wss?|https?):\/\/(?=[/:?]|$)/i, (_, scheme: string) => `${scheme}://${here.host}`);
  try {
    return new URL(text, page).href;
  } catch {
    return text;
  }
}

/** Words that a stream of events has said so far. `rest`: the beginning of one that is not complete yet. */
export function readEvents(words: string): { events: { type: string; data: string; id: string | undefined }[]; rest: string } {
  // The other half of a line end may still be on its way.
  const half = words.endsWith('\r') ? '\r' : '';
  const blocks = words.slice(0, words.length - half.length).replace(/\r\n?/g, '\n').split('\n\n');
  const rest = blocks.pop()! + half;
  const events = blocks.flatMap((block) => {
    const lines = block.split('\n').map((line) => /^([^:]*)(?:: ?(.*))?$/s.exec(line)!);
    const of = (name: string) => lines.filter(([, n]) => n === name).map(([, , value]) => value ?? '');
    const data = of('data');
    return data.length ? [{ type: of('event').at(-1) || 'message', data: data.join('\n'), id: of('id').at(-1) }] : [];
  });
  return { events, rest };
}
