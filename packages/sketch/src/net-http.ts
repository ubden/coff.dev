/** An address such as http://lamba.local:81/on?x=1 in its parts. */
export interface Address {
  scheme: string;
  host: string;
  port: number;
  /** With the slash in front and with what follows the question mark. */
  path: string;
}

/** Without a scheme it is a page. Undefined when this is no address. */
export function readAddress(text: string): Address | undefined {
  const m = /^(?:([a-z]+):\/\/)?(?:[^/@?#]*@)?([^\s/:?#]+)(?::(\d+))?([/?][^#\s]*)?(?:#.*)?$/i.exec(text.trim());
  if (!m) return undefined;
  const scheme = (m[1] ?? 'http').toLowerCase();
  const path = m[4] ?? '/';
  return { scheme, host: m[2]!.toLowerCase(), port: m[3] ? Number(m[3]) : scheme === 'https' || scheme === 'wss' ? 443 : 80, path: path.startsWith('/') ? path : `/${path}` };
}

/** As people write it: the port only when it is not the usual one. */
export const writeAddress = (a: Address): string => `${a.scheme}://${a.host}${a.port === (a.scheme === 'https' || a.scheme === 'wss' ? 443 : 80) ? '' : `:${a.port}`}${a.path}`;

/** `a%20b+c` is "a b c". Bytes stay bytes. */
export const unescape_ = (text: string): string => text.replace(/\+/g, ' ').replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

/** `a=1&b=2` as pairs. */
export const readPairs = (text: string): [name: string, value: string][] =>
  text
    .split('&')
    .filter(Boolean)
    .map((part) => {
      const i = part.indexOf('=');
      return i < 0 ? [unescape_(part), ''] : [unescape_(part.slice(0, i)), unescape_(part.slice(i + 1))];
    });

export const REASONS: Record<number, string> = { 100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 413: 'Content Too Large', 415: 'Unsupported Media Type', 418: "I'm a teapot", 429: 'Too Many Requests', 500: 'Internal Server Error', 501: 'Not Implemented', 503: 'Service Unavailable' };

/** The text of a request or an answer: first line, headers, empty line, body. */
export const writeMessage = (first: string, headers: readonly (readonly [string, string])[], body = ''): string => `${first}\r\n${headers.map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n${body}`;

/** Reads a request or an answer piece by piece, as it comes in. */
export class Reader {
  /** The first line. Undefined as long as not all headers are there. */
  first: string | undefined;
  readonly headers: [name: string, value: string][] = [];
  body = '';
  /** Everything is here. */
  done = false;
  /** What came is no HTTP. */
  broken = false;
  private box = '';
  private left = 0;
  private how: 'count' | 'pieces' | 'end' = 'count';
  /** An answer without a length goes on until the other side closes. A request without one has no body. */
  private readonly isAnswer: boolean;
  private readonly bare: boolean;
  private readonly raw: boolean;

  /**
   * `bare`: the answer to a HEAD request, which never has a body. `raw`: an answer without any line of HTTP is a page,
   * as in the first years of the web. Browsers still take it on port 80, other programs do not.
   */
  constructor(isAnswer: boolean, bare = false, raw = false) {
    this.isAnswer = isAnswer;
    this.bare = bare;
    this.raw = raw;
  }

  header(name: string): string | undefined {
    const low = name.toLowerCase();
    return this.headers.find(([k]) => k.toLowerCase() === low)?.[1];
  }

  /** Number of the answer: 200, 404. */
  get status(): number {
    return Number(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(this.first ?? '')?.[1] ?? 0);
  }

  /** The answer says neither how long it is nor that it comes in pieces: only the end of the connection ends it. */
  get endless(): boolean {
    return this.first !== undefined && this.how === 'end' && !this.done;
  }

  add(bytes: string): void {
    this.box += bytes;
    if (this.first === undefined && !this.head()) return;
    if (this.done) return;
    if (this.how === 'end') {
      this.body += this.box;
      this.box = '';
    } else if (this.how === 'count') {
      const piece = this.box.slice(0, this.left);
      this.body += piece;
      this.box = this.box.slice(piece.length);
      this.left -= piece.length;
      this.done = !this.left;
    } else this.pieces();
  }

  /** The other side has closed. */
  end(): void {
    if (this.first === undefined) this.broken = this.box.length > 0;
    this.done = true;
  }

  private head(): boolean {
    if (this.raw && this.box.length > 4 && !this.box.startsWith('HTTP/')) {
      this.first = 'HTTP/0.9 200';
      this.how = 'end';
      return true;
    }
    // Programs written by hand sometimes end their lines with \n alone.
    const m = /\r?\n\r?\n/.exec(this.box);
    if (!m) {
      this.broken = this.isAnswer && this.box.length > 4 && !this.box.startsWith('HTTP/');
      return false;
    }
    const [first, ...lines] = this.box.slice(0, m.index).split(/\r?\n/);
    this.box = this.box.slice(m.index + m[0].length);
    this.first = first!;
    for (const line of lines) {
      const i = line.indexOf(':');
      if (i > 0) this.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
    const length = this.header('Content-Length');
    if (this.isAnswer && (this.bare || this.status === 204 || this.status === 304)) this.done = true;
    else if (/chunked/i.test(this.header('Transfer-Encoding') ?? '')) this.how = 'pieces';
    else if (length !== undefined) {
      this.left = Number(length) || 0;
      this.done = !this.left;
    } else if (this.isAnswer) this.how = 'end';
    else this.done = true;
    return true;
  }

  /** Each piece starts with its length in a line of its own. */
  private pieces(): void {
    for (;;) {
      const m = /^([0-9a-f]+)[^\r\n]*\r\n/i.exec(this.box);
      if (!m) return;
      const n = parseInt(m[1]!, 16);
      const from = m[0].length;
      if (this.box.length < from + n + 2) return;
      this.body += this.box.slice(from, from + n);
      this.box = this.box.slice(from + n + 2);
      if (!n) {
        this.done = true;
        return;
      }
    }
  }
}
