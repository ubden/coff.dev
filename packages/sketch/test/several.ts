import type { Item } from '@coff/catalog';
import { Bench, type Hands } from '@coff/project';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/index.ts';

/** A desk with several boards, each with a program of its own. */
export class Several {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  constructor(parts: Parameters<typeof desk>[0], wires: string[], sources: Record<string, string>) {
    const { project, items } = desk(parts, wires);
    const programs = Object.entries(sources).map(([uid, source]) => {
      const built = build(source, items.get(project.items.find((p) => p.uid === uid)!.item) as Item);
      if (built.problem) throw new Error(`${uid} ${built.problem.line}: ${built.problem.text.en}`);
      return [uid, built.program] as const;
    });
    this.rig = new Rig(new Bench(project, items), new Map(programs));
  }
  run(seconds: number): this {
    this.rig.run(seconds);
    for (const { uid, problem } of this.rig.controllers) if (problem) throw new Error(`${uid} ${problem.line}: ${problem.text.en}`);
    return this;
  }
  hold(uid: string, hands: Hands): this {
    this.hands = new Map(this.hands).set(uid, { ...this.hands.get(uid), ...hands });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  sense = (uid: string, values: Record<string, number>): this => this.hold(uid, { sense: { ...this.hands.get(uid)?.sense, ...values } });
  private board = (uid: string) => this.rig.controllers.find((c) => c.uid === uid)!;
  /** The lines that this board wrote. */
  lines = (uid = 'u'): string[] => this.board(uid).text.split(/\r?\n/).filter(Boolean);
  notes = (uid = 'u'): string[] => [...this.board(uid).notes.values()].map((n) => n.text.en);
}
