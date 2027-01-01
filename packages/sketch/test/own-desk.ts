import { OWN, type Item, type Lang } from '@coff/catalog';
import { Bench, type ChipFiles, type Hands, type Placed, type Project, type Solved } from '@coff/project';
import { load } from '../../project/test/desk.ts';
import { build, Rig, withChips, type Language, type OwnChip } from '../src/index.ts';

/** A chip as people write one: its program, and the description as far as it says more than the pins. */
export const chip = (pins: string[] | Record<string, string[]>, program: string, more: object = {}): ChipFiles => ({ description: JSON.stringify({ name: 'Test', pins, ...more }), program });

type Parts = Record<string, string | [string, Placed['props']]>;

/** A circuit with chips of one's own. `code`: the program of the board, which is called "u". `others`: programs of more boards. */
export class OwnDesk {
  readonly rig: Rig;
  project: Project;
  items: ReadonlyMap<string, Item>;
  lang: Lang = 'en';
  private readonly known: ReadonlyMap<string, Item>;
  private hands = new Map<string, Hands>();
  constructor(chips: Record<string, ChipFiles>, parts: Parts, wires: string[], code?: string, language?: Language, others: Record<string, string> = {}) {
    const list = Object.entries(parts).map(([uid, p], i): Placed => ({ uid, item: typeof p === 'string' ? p : p[0], at: [i * 200, 0], rot: 0, ...(typeof p !== 'string' && p[1] && { props: p[1] }) }));
    this.known = new Map(list.filter((p) => !p.item.startsWith(OWN)).map((p) => [p.item, load(p.item)]));
    this.project = {
      format: 1,
      name: 'test',
      items: list,
      wires: wires.map((w, i) => {
        const [from, to] = w.split(' ').map((e) => [e.slice(0, e.indexOf(':')), e.slice(e.indexOf(':') + 1)] as [string, string]);
        return { id: `w${i}`, from: from!, to: to!, color: 'green' };
      }),
      chips,
    };
    this.items = withChips(this.known, this.project);
    for (const { from, to } of this.project.wires) for (const [uid, pin] of [from, to]) if (!this.items.get(list.find((p) => p.uid === uid)!.item)?.pins.some((p) => p.id === pin)) throw new Error(`no pin ${uid}:${pin}`);
    const programs = Object.entries(code === undefined ? others : { u: code, ...others }).map(([uid, source]) => {
      const built = build(source, this.items.get(list.find((p) => p.uid === uid)!.item)!, language);
      if (built.problem) throw new Error(`${uid} ${built.problem.line}: ${built.problem.text.en}`);
      return [uid, built.program] as const;
    });
    this.rig = new Rig(new Bench(this.project, this.items), new Map(programs));
  }
  /** The circuit or a chip is changed while everything goes on. */
  change(how: (project: Project) => Project): this {
    this.project = how(this.project);
    this.items = withChips(this.known, this.project, this.lang);
    this.rig.move(new Bench(this.project, this.items, this.hands, this.rig.bench));
    return this;
  }
  run(seconds: number): this {
    this.rig.run(seconds);
    const { problem } = this.rig.controllers[0] ?? {};
    if (problem) throw new Error(`${problem.line}: ${problem.text.en}`);
    return this;
  }
  hold(uid: string, hands: Hands): this {
    this.hands = new Map(this.hands).set(uid, hands);
    this.rig.bench.setHands(this.hands);
    return this;
  }
  look = (): Solved => this.rig.bench.look();
  volts = (uid: string, pin: string, ground = 'GND'): number => this.rig.bench.probe(uid, pin, ground) ?? Number.NaN;
  /** The chip with this name on the desk. */
  chip(uid = 'c'): OwnChip {
    return [...this.rig.wiring.chips()].find((d) => d.site.uid === uid)!;
  }
  log = (uid = 'c'): string[] => this.chip(uid).log.map((l) => l.text);
  /** The mistake that stopped it, with its line. */
  wrong = (uid = 'c'): string | undefined => {
    const { problem } = this.chip(uid);
    return problem && `${problem.line}: ${problem.text.en}`;
  };
  get text(): string {
    return this.rig.controllers[0]!.text.trimEnd();
  }
  get notes(): string[] {
    return [...this.rig.controllers[0]!.notes.values()].map((n) => n.text.en);
  }
}
