import type { Lock, Net } from './net.ts';
import { readAddress, Reader, writeMessage, type Address } from './net-http.ts';
import { ONE_WAY, type Host, type Socket } from './net-way.ts';

/**
 * Why there is no answer. `address`: this is none. `offline`: the one who asks is in no network. `internet`: the
 * address is not on the desk. `name`: nobody has this name. `lost`: nobody has this address. `refused`: somebody
 * has it, but does not listen. `empty`: closed without a word. `broken`: the answer is no page. `late`: nothing came.
 */
export type Trouble = 'address' | 'offline' | 'internet' | 'name' | 'lost' | 'refused' | 'empty' | 'broken' | 'late';

export interface Question {
  address: string;
  method?: string | undefined;
  headers?: readonly (readonly [string, string])[] | undefined;
  /** Bytes. */
  body?: string | undefined;
  /** Seconds without a word after which it gives up. */
  patience?: number | undefined;
  /** How it makes sure who the server is. Undefined: it talks without a lock, whatever the address says. */
  lock?: Lock | undefined;
}

/** A question to a web server and its answer, as the bytes come in. */
export class Exchange {
  readonly to: Address | undefined;
  readonly method: string;
  readonly reader: Reader;
  trouble: Trouble | undefined;
  /** Nothing more will come. */
  done = false;
  private readonly socket: Socket | undefined;
  private readonly patience: number;
  /** Moment of the last byte. */
  private last: number;
  private size = 0;
  private later: { trouble: Trouble; at: number } | undefined;

  constructor(net: Net, from: Host, { address, method = 'GET', headers = [], body = '', patience = 5, lock }: Question, now: number) {
    this.method = method.toUpperCase();
    this.patience = patience;
    this.last = now;
    const to = (this.to = readAddress(address));
    this.reader = new Reader(true, this.method === 'HEAD', from === net.phone && to?.port === 80);
    net.tend(now);
    const fails = (trouble: Trouble, after: number): void => void (this.later = { trouble, at: now + after });
    if (!to || !/^https?$/.test(to.scheme) || !from.networks.length) {
      fails(to && /^https?$/.test(to.scheme) ? 'offline' : 'address', 0);
      return;
    }
    const ip = net.resolve(from, to.host, now);
    if (ip === undefined || net.beyond(from, ip)) {
      fails(/\.local$/.test(to.host) ? 'name' : 'internet', 2 * ONE_WAY);
      return;
    }
    const socket = net.connect(from, ip, to.port, now, lock);
    if (typeof socket === 'string') {
      fails(socket, socket === 'lost' ? patience : 2 * ONE_WAY);
      return;
    }
    this.socket = socket;
    this.last = socket.since;
    const usual = to.port === (lock ? 443 : 80) ? to.host : `${to.host}:${to.port}`;
    const has = (name: string) => headers.some(([k]) => k.toLowerCase() === name);
    const all: (readonly [string, string])[] = [['Host', usual], ...headers, ...(has('connection') ? [] : [['Connection', 'close'] as const]), ...((body || /^(POST|PUT|PATCH)$/.test(this.method)) && !has('content-length') ? [['Content-Length', String(body.length)] as const] : [])];
    // The first bytes leave as soon as the connection stands.
    socket.write(socket.since, writeMessage(`${this.method} ${to.path} HTTP/1.1`, all, body));
  }

  /** Lets the answer come in up to this moment. */
  look(now: number): this {
    if (this.done) return this;
    const { later, socket, reader } = this;
    if (later) {
      if (now >= later.at) this.end(now, later.trouble);
      return this;
    }
    const bytes = socket!.read(now);
    if (bytes) {
      this.last = now;
      this.size += bytes.length;
      reader.add(bytes);
    }
    if (!reader.done && socket!.over(now)) reader.end();
    if (reader.broken) this.end(now, 'broken');
    else if (reader.done) this.end(now, this.size ? undefined : (socket!.fate ?? 'empty'));
    else if (now - this.last > this.patience && !reader.endless) this.end(now, 'late');
    return this;
  }

  /** Seconds since the last byte came. Some programs send a page and never say that this was all. */
  quiet(now: number): number {
    return now - this.last;
  }

  /** The one who asked does not want to hear more. */
  stop(now: number): void {
    if (!this.done) this.end(now, this.trouble);
  }
  private end(now: number, trouble: Trouble | undefined): void {
    this.trouble = trouble;
    this.done = true;
    this.socket?.close(now);
  }
}
