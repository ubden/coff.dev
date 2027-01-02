import type { Item } from '@coff/catalog';
import { Bench, type Hands, type Picture } from '@coff/project';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig, type Language } from '../src/index.ts';

type Parts = Parameters<typeof desk>[0];

/** A circuit of real parts with a program on its board, which is called "u". */
export class Trial {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  /** `files`: more files of the project. */
  constructor(parts: Parts, wires: string[], source: string, language?: Language, files: { name: string; text: string }[] = []) {
    const { project, items } = desk(parts, wires);
    const built = build(source, items.get(project.items.find((p) => p.uid === 'u')!.item) as Item, language, { files });
    if (built.problem) throw new Error(`${built.problem.line}: ${built.problem.text.en}`);
    this.rig = new Rig(new Bench(project, items), new Map([['u', built.program]]));
  }
  /** Lets the time go on. */
  run(seconds: number): this {
    this.rig.run(seconds);
    if (this.board.problem) throw new Error(`${this.board.problem.line}: ${this.board.problem.text.en}`);
    return this;
  }
  /** Changes what is around a sensor. */
  sense(uid: string, values: Record<string, number>): this {
    return this.hold(uid, { sense: { ...this.hands.get(uid)?.sense, ...values } });
  }
  hold(uid: string, hands: Hands): this {
    this.hands = new Map(this.hands).set(uid, { ...this.hands.get(uid), ...hands });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  /** What came over the serial line, without the last empty line. */
  get text(): string {
    return this.board.text.trimEnd();
  }
  get notes(): string[] {
    return [...this.board.notes.values()].map((n) => n.text.en);
  }
  screen(uid: string): Picture | undefined {
    return this.rig.wiring.picture(uid);
  }
  /** A part of the picture as text, a sign for each dot. */
  dots(uid: string, x = 0, y = 0, w = Infinity, h = Infinity): string[] {
    const p = this.screen(uid);
    if (!p) return [];
    const lines = Array.from({ length: Math.min(h, p.height - y) }, (_, j) => Array.from({ length: Math.min(w, p.width - x) }, (_, i) => (p.pixels[((y + j) * p.width + x + i) * 4 + 3]! > 40 ? '#' : '.')).join(''));
    return lines;
  }
}
