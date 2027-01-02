import { Bench, type Hands } from '@coff/project';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/rig.ts';

/** The pins that the two buttons close. */
export const A = 'P5';
export const B = 'P11';

/** One or more micro:bits with MicroPython on a desk. The first one is called "u". */
export class School {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  /** `files`: what lies next to the program on each board. */
  constructor(programs: string | Record<string, string>, parts: Parameters<typeof desk>[0] = {}, wires: string[] = [], files?: Record<string, string>) {
    const sources = typeof programs === 'string' ? { u: programs } : programs;
    const { project, items } = desk({ ...Object.fromEntries(Object.keys(sources).map((uid) => [uid, 'bbc/microbit-v2'])), ...parts }, wires);
    const built = Object.entries(sources).map(([uid, source]) => {
      const b = build(source, items.get('bbc/microbit-v2')!, 'python', files && { files: Object.entries(files).map(([name, text]) => ({ name, text })) });
      if (b.problem) throw new Error(`${b.problem.line}: ${b.problem.text.en}`);
      return [uid, b.program] as const;
    });
    this.rig = new Rig(new Bench(project, items), new Map(built));
  }
  run(seconds: number): this {
    for (let t = 0; t < seconds - 1e-9 && !this.board.problem; t += 0.1) this.rig.run(Math.min(0.1, seconds - t));
    return this;
  }
  hold(hands: Hands, uid = 'u'): this {
    this.hands = new Map(this.hands).set(uid, { ...this.hands.get(uid), ...hands });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  sense(values: Record<string, number>, uid = 'u'): this {
    return this.hold({ sense: { ...this.hands.get(uid)?.sense, ...values } }, uid);
  }
  /** Presses buttons or touches places for a moment. */
  press(pressed: string[], seconds = 0.1): this {
    this.hold({ pressed }).run(seconds);
    return this.hold({ pressed: [] }).run(0.1);
  }
  touch(touched: string[], seconds = 0.1): this {
    this.hold({ touched }).run(seconds);
    return this.hold({ touched: [] }).run(0.1);
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  of(uid: string) {
    return this.rig.controllers.find((c) => c.uid === uid)!;
  }
  get text(): string {
    return this.board.text.replace(/\r/g, '');
  }
  get lines(): string[] {
    return this.text.split('\n').filter((l) => l && l !== '>>> ');
  }
  get notes(): string[] {
    return [...this.board.notes.keys()];
  }
  /** The 25 lights as five rows with the numbers 0 to 9. */
  lights(uid = 'u'): string[] {
    const d = this.rig.wiring.device(uid)!;
    return Array.from({ length: 5 }, (_, y) => Array.from({ length: 5 }, (_, x) => Math.round((d.light(`${y},${x}`)?.level ?? 0) * 9)).join(''));
  }
  /** How brightly a part shines, 0 to 1. */
  glow(uid: string, pin = 'A'): number {
    this.rig.bench.look();
    this.run(0.05);
    return this.rig.bench.look().light(uid, pin) ?? 0;
  }
  get hertz(): number | undefined {
    return this.rig.bench.sound('u')?.hertz;
  }
}
/** Runs a program that ends and gives what it printed. */
export const prints = (source: string, seconds = 1): string[] => {
  const t = new School(source).run(seconds);
  if (t.board.problem) throw new Error(`${t.board.problem.line}: ${t.board.problem.text.en}\n${t.text}`);
  return t.lines;
};
/** The last line of what MicroPython says about a mistake, and the sentence for the person. */
export const fails = (source: string, seconds = 1) => {
  const t = new School(source).run(seconds);
  return { says: t.lines.at(-1), line: t.board.problem?.line, en: t.board.problem?.text.en, tr: t.board.problem?.text.tr, notes: t.notes };
};
