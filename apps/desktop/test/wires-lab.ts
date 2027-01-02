import { Bench, type Hands } from '@coff/project';
import { build, fromBytes, Host, LIBRARIES, Rig } from '@coff/sketch';
import { build as desk } from '../../../packages/project/test/desk.ts';
import { LINK } from '../../../packages/sketch/src/libraries/link.ts';
import type { Socket } from '../../../packages/sketch/src/net-way.ts';
import { WireError, type Door, type Wire, type Wires } from '../src/wires.ts';

LIBRARIES['CoffLink.h'] ??= LINK;

/** A computer in the network of the lab. Its lines go to the boards there, never out of the test. */
export class LabWires implements Wires {
  readonly rig: Rig;
  readonly me = new Host('', '5A:1C:0F:00:03:01', 'computer');
  private readonly lines = new Set<() => void>();
  private readonly timer: ReturnType<typeof setInterval>;
  private hands = new Map<string, Hands>();

  /** `u` is the board with this program. */
  constructor(board: string, source: string, parts: Parameters<typeof desk>[0] = {}, wires: Parameters<typeof desk>[1] = []) {
    const { project, items } = desk({ u: board, ...parts }, wires);
    const built = build(source, items.get(board)!);
    if (built.problem) throw new Error(`${built.problem.line}: ${built.problem.text.en}`);
    this.rig = new Rig(new Bench(project, items), new Map([['u', built.program!]]));
    this.rig.net.visitors.add(this.me);
    this.timer = setInterval(() => this.turn(0.02), 5);
  }
  get now(): number {
    return this.rig.bench.time;
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  hold(uid: string, hands: Hands): void {
    this.hands = new Map(this.hands).set(uid, hands);
    this.rig.bench.setHands(this.hands);
  }
  /** Lets the time in the lab go on. */
  turn(seconds: number): void {
    for (let left = seconds; left > 1e-9; left -= 0.02) {
      this.rig.run(Math.min(left, 0.02));
      for (const look of [...this.lines]) look();
    }
    if (this.board.problem) throw new Error(this.board.problem.text.en);
  }
  async open(host: string, port: number, home: boolean, heard: (bytes: string) => void, gone: () => void): Promise<Wire> {
    const { net } = this.rig;
    if (!home) throw new WireError('local');
    net.joins(this.me, net.usual.name, net.usual.password, this.now, 0, net.usual);
    const line: Socket | string = net.connect(this.me, host, port, this.now);
    if (typeof line === 'string') throw new WireError('failed');
    const look = () => {
      const bytes = line.read(this.now);
      if (bytes) heard(bytes);
      else if (this.now > line.since && !line.open(this.now)) (this.lines.delete(look), gone());
    };
    this.lines.add(look);
    while (this.now < line.since) await new Promise((go) => setTimeout(go, 2));
    return { send: (bytes) => void line.write(this.now, bytes), close: () => (this.lines.delete(look), line.close(this.now)) };
  }
  async look(): Promise<void> {
    throw new WireError('local');
  }
  async allow(): Promise<boolean> {
    return true;
  }
  async serve(): Promise<Door | undefined> {
    return undefined;
  }
  /** What the program has written. */
  get text(): string {
    return fromBytes(this.board.text);
  }
  stop(): void {
    clearInterval(this.timer);
  }
}
