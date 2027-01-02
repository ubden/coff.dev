import { FAR, Reader, writeMessage, type Carrier, type FarLine, type FarQuestion, type FarWait } from '@coff/sketch';
import { bytesOf, WireError, wires, wordsOf, type Wire, type Wires } from './wires.ts';

/** Carries the questions of the boards into the real internet. What may go there was decided before, in net-far.ts. */

const hostOf = ({ host, port, secure }: FarQuestion): string => (port === (secure ? 443 : 80) ? host : `${host}:${port}`);

/** Takes an answer only as long as it is no bigger than a program may have. */
async function readSome(answer: Response, most: number): Promise<string | undefined> {
  if (!answer.body) return '';
  const reader = answer.body.getReader();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out;
    out += wordsOf(value);
    if (out.length > most) return void reader.cancel().catch(() => undefined);
  }
}

/** With what every page has: a browser asks for the board, and only shows the answers that it may show. */
export class PageCarrier implements Carrier {
  private readonly fetch: typeof fetch;
  /** Opened over https. Such a page may not ask over http. */
  private readonly safe: () => boolean;

  constructor(ask: typeof fetch = (...all) => fetch(...all), safe = () => globalThis.location?.protocol === 'https:') {
    this.fetch = ask;
    this.safe = safe;
  }

  ask(q: FarQuestion): FarWait {
    if (!q.secure && this.safe()) return { trouble: 'plain', stop: () => undefined };
    const end = new AbortController();
    const wait: FarWait = { stop: () => end.abort() };
    let late = false;
    const timer = setTimeout(() => ((late = true), end.abort()), FAR.seconds * 1000);
    void this.fetch(`${q.secure ? 'https' : 'http'}://${hostOf(q)}${q.path}`, {
      method: q.method,
      // The name of a program in "User-Agent" makes browsers ask twice, and most servers say no to that.
      headers: q.headers.filter(([k]) => !/^user-agent$/i.test(k)).map(([k, v]) => [k, v] as [string, string]),
      ...(/^(?:GET|HEAD)$/.test(q.method) ? {} : { body: bytesOf(q.body) }),
      mode: 'cors',
      credentials: 'omit',
      // Where it leads has to be looked at first, and a browser does not say it.
      redirect: 'manual',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: end.signal,
    })
      .then(async (r) => {
        if (r.type === 'opaqueredirect') return void (wait.trouble = 'moved');
        const body = await readSome(r, FAR.answer);
        if (body === undefined) wait.trouble = 'large';
        else wait.answer = { status: r.status, reason: r.statusText, headers: [...r.headers], body };
      })
      .catch(() => void (wait.trouble = late ? 'late' : 'page'))
      .finally(() => clearTimeout(timer));
    return wait;
  }

  dial(address: string): FarLine {
    return new SocketLine(address);
  }
}

/** Bytes that may wait for a board that does not take them. */
const WAITING = 1024 * 1024;

class SocketLine implements FarLine {
  state: FarLine['state'] = 'opening';
  readonly inbox: string[] = [];
  private readonly socket: WebSocket | undefined;

  constructor(address: string) {
    try {
      // The name "mqtt" belongs to the standard: servers say no without it.
      this.socket = new WebSocket(address, 'mqtt');
    } catch {
      this.state = 'shut';
      return;
    }
    const { socket } = this;
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => void (this.state = 'open');
    socket.onclose = socket.onerror = () => void (this.state = 'shut');
    socket.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer)) return;
      this.inbox.push(wordsOf(new Uint8Array(data)));
      if (this.inbox.reduce((n, b) => n + b.length, 0) > WAITING) this.close();
    };
  }
  send(bytes: string): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(bytesOf(bytes));
  }
  close(): void {
    this.state = 'shut';
    this.socket?.close();
  }
}

/** In the installed program. Its own lines have none of the limits of a page, and it looks where a name leads. */
export class ShellCarrier implements Carrier {
  private readonly wires: Wires;
  private readonly page: Carrier;

  constructor(lines: Wires, page: Carrier = new PageCarrier()) {
    this.wires = lines;
    this.page = page;
  }

  ask(q: FarQuestion): FarWait {
    // Many schools and offices only let browsers out, through a server in between. Where the name leads was looked at by then, and nothing was sent.
    let wait = this.over(q, q.secure ? () => void (wait = this.page.ask(q)) : undefined);
    return {
      get answer() {
        return wait.answer;
      },
      get trouble() {
        // Nobody knows whether the browser kept an answer back or whether there was none.
        return wait.trouble === 'page' ? 'failed' : wait.trouble;
      },
      stop: () => wait.stop(),
    };
  }

  /** `otherwise`: what to do when the line does not open at all. */
  private over(q: FarQuestion, otherwise?: () => void): FarWait {
    const reader = new Reader(true, q.method === 'HEAD');
    let wire: Wire | undefined;
    let size = 0;
    const end = (what: Partial<FarWait>) => {
      if (wait.answer || wait.trouble) return;
      clearTimeout(timer);
      Object.assign(wait, what);
      wire?.close();
    };
    const wait: FarWait = { stop: () => end({ trouble: 'failed' }) };
    const timer = setTimeout(() => end({ trouble: 'late' }), FAR.seconds * 1000);
    const look = () => {
      if (reader.broken || (reader.done && !reader.status)) end({ trouble: 'failed' });
      else if (size > FAR.answer + 16_384) end({ trouble: 'large' });
      else if (reader.done) end({ answer: { status: reader.status, reason: /^\S+\s+\d+\s?(.*)$/.exec(reader.first ?? '')?.[1] ?? '', headers: reader.headers, body: reader.body } });
    };
    this.wires
      .open(
        q.host,
        q.port,
        // What the person allowed to a window of the program is not allowed to the circuits.
        !!q.byHand,
        (bytes) => {
          size += bytes.length;
          reader.add(bytes);
          look();
        },
        () => (reader.end(), look()),
        q.secure,
      )
      .then(
        (line) => {
          wire = line;
          if (wait.trouble) return line.close();
          line.send(writeMessage(`${q.method} ${q.path} HTTP/1.1`, [['Host', hostOf(q)], ...q.headers, ...(q.body || /^(?:POST|PUT|PATCH)$/.test(q.method) ? [['Content-Length', String(q.body.length)] as const] : []), ['Connection', 'close']], q.body));
        },
        (e: unknown) => {
          if (!otherwise || wait.trouble || !(e instanceof WireError) || e.why !== 'failed') return end({ trouble: why(e) });
          clearTimeout(timer);
          otherwise();
        },
      );
    return wait;
  }

  dial(address: string): FarLine {
    return this.page.dial(address);
  }
}

const why = (e: unknown): NonNullable<FarWait['trouble']> => (e instanceof WireError && e.why !== 'name' ? e.why : 'failed');

/** The carrier of this window. */
export function carrier(): Carrier {
  const lines = wires();
  return lines ? new ShellCarrier(lines) : new PageCarrier();
}
