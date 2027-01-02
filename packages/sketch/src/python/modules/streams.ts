import { call, Later, type Steps } from '../later.ts';
import { attrs, data, int, kind, LIBRARY, room, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Bytes, Class, EOF_ERROR, Instance, raise, Tuple, TYPE_ERROR, type Value } from '../value.ts';
import { at, host, lookup, netOf, online, PATIENCE, unreachable } from './air.ts';
import { Asking, turns } from './asyncio.ts';
import { fail } from './board.ts';
import { listen, Sock, SOCKET } from './socket.ts';
import { Serial } from './system.ts';
import { Uart } from './uart.ts';

/** The streams of asyncio: a connection, a serial line or the keyboard, read while others have their turns. */

/** Something that bytes come from. */
interface Source {
  inbox(m: Runner): number[];
  over?(m: Runner): boolean;
}
const sourceOf = (v: Value): Source => {
  if (v instanceof Sock || v instanceof Uart) return v;
  // sys.stdin: what the person types.
  if (v instanceof Serial) return { inbox: (m) => m.world.inbox };
  return raise(TYPE_ERROR, 'stream operation not supported');
};

class Stream extends Instance {
  readonly s: Value;
  readonly from: Source;
  /** Bytes that wait for drain(). */
  out: number[] = [];
  constructor(s: Value) {
    super(STREAM);
    this.s = s;
    this.from = sourceOf(s);
  }
  /** Waits until `count` says how many bytes may go. */
  take(count: (box: number[], over: boolean) => number | undefined): Asking {
    return new Asking((m) => {
      if (this.s instanceof Sock) this.s.connected(m);
      const box = this.from.inbox(m);
      const n = count(box, this.from.over?.(m) ?? false);
      if (n === undefined) return undefined;
      m.took(50);
      m.take(n);
      return new Bytes(Uint8Array.from(box.splice(0, n)));
    });
  }
  *send(m: Runner): Steps {
    const bytes = Uint8Array.from(this.out);
    this.out = [];
    if (!bytes.length) return null;
    if (this.s instanceof Sock || this.s instanceof Uart) this.s.write(m, bytes);
    else yield* call(m.attr(this.s, 'write'), new Bytes(bytes));
    return null;
  }
}
const STREAM: Class = kind('Stream(s, e=None)', (_: Runner, _cls: Class, s: Value) => new Stream(s), {
  'read(n=-1)': (_: Runner, r: Stream, n: Value) => r.take((box, over) => (int(n) < 0 ? (over ? box.length : undefined) : box.length || over ? Math.min(box.length, int(n)) : undefined)),
  'readexactly(n)': (_: Runner, r: Stream, n: Value) => r.take((box, over) => (box.length >= int(n) ? int(n) : over ? raise(EOF_ERROR) : undefined)),
  'readline()': (_: Runner, r: Stream) => r.take((box, over) => (box.includes(10) ? box.indexOf(10) + 1 : over ? box.length : undefined)),
  'readinto(buf)': (_: Runner, r: Stream, buf: Value) =>
    new Asking((m) => {
      const box = r.from.inbox(m);
      if (!box.length && !(r.from.over?.(m) ?? false)) return undefined;
      const to = room(buf);
      const got = box.splice(0, to.length);
      to.set(got);
      return got.length;
    }),
  'write(buf)': (m: Runner, r: Stream, buf: Value) => {
    const bytes = data(buf);
    m.took(20 + bytes.length * 0.5);
    for (const b of bytes) r.out.push(b);
  },
  'drain()': (_: Runner, r: Stream) => new Asking((m) => new Later(r.send(m))),
  'close()': () => null,
  'wait_closed()': (_: Runner, r: Stream) => new Asking((m) => (r.s instanceof Sock ? r.s.close(m) : null, null)),
  'get_extra_info(v)': (_: Runner, r: Stream) => {
    const other = r.s instanceof Sock ? r.s.line?.other : undefined;
    return other ? new Tuple([other.ip, other.port]) : null;
  },
});

/** What start_server gives. */
class Hall extends Instance {
  readonly sock: Sock;
  shut = false;
  constructor(sock: Sock) {
    super(HALL);
    this.sock = sock;
  }
  /** Lets in everyone who calls. Each one gets a task of its own. */
  serve(work: Value): Asking {
    return new Asking((m) => {
      if (this.shut) {
        this.sock.close(m);
        return null;
      }
      const line = this.sock.server!.accept(at(m));
      if (!line) return undefined;
      const s = new Stream(new Sock(SOCKET, 1, line));
      m.take(200);
      return new Later(
        (function* (): Steps {
          turns(m).add(yield* call(work, s, s), m);
          return undefined as unknown as Value;
        })(),
      );
    });
  }
}
const HALL = kind('Server', undefined, {
  'close()': (_: Runner, h: Hall) => void (h.shut = true),
  'wait_closed()': (_: Runner, h: Hall) => new Asking(() => (h.sock.shut ? null : undefined)),
  '__aenter__()': (_: Runner, h: Hall) => new Asking(() => h),
  '__aexit__(*args)': (_: Runner, h: Hall) => new Asking(() => ((h.shut = true), false)),
});

const MORE: Table = {
  Stream: STREAM,
  StreamReader: STREAM,
  StreamWriter: STREAM,
  'start_server(cb, host, port, backlog=5, ssl=None)': (_: Runner, work: Value, _name: Value, port: Value) => {
    return new Asking((m) => {
      const sock = new Sock(SOCKET, 1);
      listen(m, sock, int(port));
      const hall = new Hall(sock);
      turns(m).add(hall.serve(work), m);
      return hall;
    });
  },
  'open_connection(host, port, ssl=None, server_hostname=None)': (r: Runner, name: Value, port: Value, lock: Value) => {
    let sock: Sock | undefined;
    let wrong: { why: 'lost' | 'refused'; ip: string; until: number } | undefined;
    return new Asking((m) => {
      if (!sock) {
        const ip = lookup(m, text(name));
        if (!online(m)) fail(m, 'EHOSTUNREACH');
        const line = netOf(m).connect(host(m), ip, int(port), at(m), r.truth(lock) ? { trust: 'any' } : undefined);
        sock = new Sock(SOCKET, 1, typeof line === 'string' ? undefined : line);
        if (typeof line === 'string') wrong = { why: line, ip, until: at(m) + (line === 'lost' ? PATIENCE : 0.006) };
      }
      if (wrong) return at(m) < wrong.until ? undefined : unreachable(m, wrong.why, wrong.ip, int(port));
      if (at(m) < sock.line!.since) return undefined;
      const s = new Stream(sock);
      return new Tuple([s, s]);
    });
  },
};
const { open, families } = LIBRARY.get('asyncio')!;
let more: Map<string, Value> | undefined;
for (const name of ['asyncio', 'uasyncio']) LIBRARY.set(name, { families, open: (m) => new Map([...open(m), ...(more ??= attrs(MORE, false))]) });
