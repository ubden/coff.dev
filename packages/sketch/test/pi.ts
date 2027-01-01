import { Bench, type Hands } from '@coff/project';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/rig.ts';

/** Programs in Python 3 on real boards with real parts. The board is `u`. */

export const PI4 = 'raspberry-pi/4-model-b';
export const PI5 = 'raspberry-pi/5';
export const ZERO = 'raspberry-pi/zero-2-w';
export const BUTTON = 'generic/push-button-6mm';

type Parts = Parameters<typeof desk>[0];
const idOf = (part: Parts[string]): string => (typeof part === 'string' ? part : part[0]);

export class Trial {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  constructor(parts: Parts, wires: string[], source: string, more: Record<string, string> = {}) {
    const { project, items } = desk(parts, wires);
    const programs = new Map();
    for (const [uid, s] of Object.entries({ u: source, ...more })) {
      const b = build(s, items.get(idOf(parts[uid]!))!, 'python');
      if (b.problem) throw new Error(`${b.problem.line}: ${b.problem.text.en}`);
      programs.set(uid, b.program);
    }
    this.rig = new Rig(new Bench(project, items), programs);
  }
  run(seconds: number): this {
    for (let t = 0; t < seconds - 1e-9 && !this.board.problem; t += 0.1) this.rig.run(Math.min(0.1, seconds - t));
    return this;
  }
  hold(uid: string, hands: Hands): this {
    this.hands = new Map(this.hands).set(uid, { ...this.hands.get(uid), ...hands });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  press(uid: string, down = true): this {
    return this.hold(uid, { closed: down ? [0] : [] });
  }
  sense(uid: string, values: Record<string, number>): this {
    return this.hold(uid, { sense: { ...this.hands.get(uid)?.sense, ...values } });
  }
  type(words: string): this {
    this.board.send(words, words === '\x03' ? '' : '\n');
    return this;
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  get text(): string {
    return this.board.text.replace(/\r/g, '');
  }
  /** What the program printed. */
  get lines(): string[] {
    return this.text.split('\n').filter((l) => l);
  }
  get notes(): string[] {
    return [...this.board.notes.keys()];
  }
  hand(pin: string) {
    return this.board.hands.get(pin);
  }
  /** Milliamperes through a light that is on its own, the mean of the next 50 ms. */
  glow(uid: string, pin = 'A'): number {
    this.rig.bench.look();
    this.run(0.05);
    return Math.max(0, (this.rig.bench.look().light(uid, pin) ?? 0) * 1000);
  }
  light(uid: string, name = '') {
    return this.rig.wiring.device(uid)?.light(name);
  }
  /** Bright points of a display as rows of signs, cut to a part of it. */
  dots(uid: string, x = 0, y = 0, width = Infinity, height = Infinity): string[] {
    const p = this.rig.wiring.picture(uid)!;
    return Array.from({ length: Math.min(height, p.height - y) }, (_, r) =>
      Array.from({ length: Math.min(width, p.width - x) }, (_, c) => {
        const i = ((y + r) * p.width + x + c) * 4;
        return p.pixels[i + 3]! > 40 && p.pixels[i]! + p.pixels[i + 1]! + p.pixels[i + 2]! > 200 ? '#' : '.';
      }).join(''),
    );
  }
}
/** Runs a program that ends and gives what it printed. */
export function prints(source: string, parts: Parts = {}, wires: string[] = [], seconds = 1): string[] {
  const t = new Trial({ u: PI4, ...parts }, wires, source).run(seconds);
  if (t.board.problem) throw new Error(`${t.board.problem.line}: ${t.board.problem.text.en}\n${t.text}`);
  return t.lines;
}
/** What Python says about a mistake, and the sentence for the person. */
export function fails(source: string, parts: Parts = {}, wires: string[] = [], seconds = 1) {
  const t = new Trial({ u: PI4, ...parts }, wires, source).run(seconds);
  return { says: t.lines.at(-1), all: t.text, line: t.board.problem?.line, en: t.board.problem?.text.en, tr: t.board.problem?.text.tr, notes: t.notes };
}
