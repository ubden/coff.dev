import { createServer, type Server, type Socket } from 'node:net';
import { WireError, wordsOf, type Door, type Wire, type Wires } from '../src/wires.ts';

/** Plays `src-tauri/src/net.rs` for the tests. Names lead to servers of the test on this computer, and nowhere else. */
export class NodeWires implements Wires {
  /** Port on this computer by the address that is asked for: `example.com:80`. */
  readonly world = new Map<string, number>();
  /** Addresses whose certificate nobody trusts, and those to which only browsers get through. */
  readonly strange = new Set<string>();
  readonly walled = new Set<string>();
  /** Those that were opened with the lock of https. */
  readonly safe: string[] = [];
  /** Names that lead into the home network. */
  readonly local = new Set<string>();
  readonly allowed = new Set<string>();
  /** What the person answers. */
  yes = true;
  readonly doors: Server[] = [];
  private readonly lines = new Map<number, Socket>();
  private count = 0;

  private find(host: string, port: number, home: boolean): number {
    const key = `${host}:${port}`;
    if (this.local.has(host) && !(home && this.allowed.has(key))) throw new WireError('local');
    const to = this.world.get(key);
    if (to === undefined) throw new WireError('name');
    return to;
  }
  async open(host: string, port: number, home: boolean, heard: (bytes: string) => void, gone: () => void, safe = false): Promise<Wire> {
    const to = this.find(host, port, home);
    if (this.walled.has(host)) throw new WireError('failed');
    if (safe && this.strange.has(host)) throw new WireError('lock');
    if (safe) this.safe.push(`${host}:${port}`);
    const { connect } = await import('node:net');
    const s = connect(to, '127.0.0.1');
    await new Promise<void>((ok, no) => (s.once('connect', ok), s.once('error', () => no(new WireError('failed')))));
    let over = false;
    s.on('data', (d) => over || heard(wordsOf(d as Uint8Array)));
    s.on('error', () => undefined);
    s.on('close', () => over || ((over = true), gone()));
    return { send: (bytes) => void s.write(bytes, 'latin1'), close: () => ((over = true), void s.destroy()) };
  }
  async allow(host: string, port: number): Promise<boolean> {
    if (this.yes) this.allowed.add(`${host}:${port}`);
    return this.yes;
  }
  async serve(lan: boolean, _turkish: boolean, heard: (line: number, bytes: string) => void): Promise<Door | undefined> {
    if (lan && !this.yes) return undefined;
    const server = createServer((s) => {
      const line = ++this.count;
      this.lines.set(line, s);
      s.on('data', (d) => heard(line, wordsOf(d as Uint8Array)));
      s.on('error', () => undefined);
      s.on('close', () => (this.lines.delete(line), heard(line, '')));
    });
    this.doors.push(server);
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    return {
      host: `127.0.0.1:${(server.address() as { port: number }).port}`,
      send: (line, bytes) => void this.lines.get(line)?.write(bytes, 'latin1'),
      hang: (line) => void this.lines.get(line)?.end(),
      show: () => undefined,
      close: () => void server.close(),
    };
  }
  async rest(): Promise<void> {
    for (const s of this.lines.values()) s.destroy();
    for (const d of this.doors) d.close();
  }
}
