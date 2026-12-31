import { limitOf, type Item } from '@coff/catalog';
import { Bench, isFlat, isPulse, ledsOf, legsOf, Supply, waveOf, type Check, type Hands, type Items, type Lesson, type Picture, type Range, type Solved } from '@coff/project';
import { build, Rig } from './rig.ts';

/** The mean of this many seconds is what somebody sees and what a meter shows. */
const BLINK_OF_AN_EYE = 0.02;
const LIT_AMPS = 2e-4;

const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const partOf = (name: string): [uid: string, rest: string] => {
  const dot = name.indexOf('.');
  return dot < 0 ? [name, ''] : [name.slice(0, dot), name.slice(dot + 1)];
};

/** The circuit of a lesson at work, with a pair of hands and eyes. */
export class Trial {
  readonly rig: Rig;
  /** What went wrong, a sentence for each. */
  readonly problems: string[] = [];
  private readonly lesson: Pick<Lesson, 'project' | 'code' | 'language'>;
  private readonly items: Items;
  private hands = new Map<string, Hands>();
  private supply: Supply;
  private printed = 0;
  private pictures = new Map<string, string>();
  private readonly told = new Set<string>();

  constructor(lesson: Pick<Lesson, 'project' | 'code' | 'language'>, items: Items, lang: 'tr' | 'en' = 'en') {
    this.lesson = lesson;
    this.items = items;
    const { project } = lesson;
    this.supply = new Supply(project, items);
    this.rig = new Rig(new Bench(project, items, this.hands, undefined, { fed: this.supply.fed }));
    this.feed();
    for (const placed of project.items) {
      const item = items.get(placed.item);
      const code = placed.code ?? lesson.code?.[lang];
      if (item?.kind !== 'board' || !code) continue;
      const { program, problem } = build(code, item, placed.code === undefined ? lesson.language : placed.language);
      if (problem) this.problems.push(`${placed.uid} does not take its program. Line ${problem.line}: ${problem.text.en}`);
      else if (!this.supply.has(placed.uid)) this.problems.push(`${placed.uid} gets no power`);
      else this.rig.load(placed.uid, program);
    }
  }

  /** What the program has printed. */
  get text(): string {
    return this.rig.controllers.map((c) => c.text).join('');
  }

  hold(hands: Record<string, Hands>): void {
    this.hands = new Map([...this.hands, ...Object.entries(hands)]);
    this.rig.bench.setHands(this.hands);
    this.feed();
  }

  /** Boards on a battery follow its voltage. */
  private feed(): void {
    for (let i = 0; i < 4 && this.supply.look(this.rig.bench.look(), (uid, amps) => this.rig.bench.load(uid, amps)); i++)
      this.rig.move(new Bench(this.lesson.project, this.items, this.hands, this.rig.bench, { fed: this.supply.fed }));
  }

  /** Lets the time go on, and looks at the end of it. */
  run(seconds: number): Solved {
    const { bench } = this.rig;
    this.rig.run(Math.max(0, seconds - BLINK_OF_AN_EYE));
    bench.look();
    this.rig.run(Math.min(seconds, BLINK_OF_AN_EYE));
    const seen = bench.look();
    this.complain(seen);
    return seen;
  }

  private complain(seen: Solved): void {
    const once = (what: string) => {
      if (!this.told.has(what)) this.problems.push(what);
      this.told.add(what);
    };
    if (seen.short) once(`short circuit at ${seen.short.uid} ${seen.short.pin}`);
    else if (!seen.settled) once('the circuit does not come to rest');
    for (const o of seen.overloads) once(`${o.uid}${o.pin ? ` ${o.pin}` : ''} carries too much (${o.kind}): ${o.value.toFixed(1)} of ${o.max}`);
    for (const c of this.rig.controllers) {
      if (c.problem) once(`${c.uid} stopped. Line ${c.problem.line}: ${c.problem.text.en}`);
      for (const n of c.notes.values()) once(`${c.uid}, line ${n.line}: ${n.text.en}`);
    }
    for (const { uid } of this.lesson.project.items) {
      const { advice } = this.rig.wiring.device(uid) ?? {};
      if (advice) once(`${uid}: ${advice.en}`);
    }
  }

  /** Does what a check says and tells what is not as it promises. */
  check(check: Check, name = 'the check'): void {
    const bad = (what: string) => this.problems.push(`${name}: ${what}`);
    if (check.hold) this.hold(check.hold);
    if (check.send !== undefined) for (const c of this.rig.controllers) c.send(check.send);
    const { bench, wiring } = this.rig;
    const watched = Object.keys(check.hertz ?? {});
    const trace = watched.length ? bench.record(watched.map(partOf)) : undefined;
    const from = bench.time;
    const seen = this.run(check.run);
    bench.stopRecording();

    const said = this.text.slice(this.printed);
    this.printed = this.text.length;
    let at = 0;
    for (const words of list(check.said)) {
      const found = said.indexOf(words, at);
      if (found < 0) bad(`"${words}" was not printed${said.includes(words) ? ' in this place' : ''}. It printed: ${JSON.stringify(said.slice(-300))}`);
      else at = found + words.length;
    }
    for (const words of list(check.unsaid)) if (said.includes(words)) bad(`"${words}" was printed`);

    const within = (what: string, value: number | undefined, [least, most]: Range, unit: string) => {
      if (value === undefined || !(value >= least && value <= most)) bad(`${what} is ${value === undefined ? 'nothing' : Number(value.toPrecision(4))}${unit}, not from ${least} to ${most}${unit}`);
    };
    for (const [name, want] of Object.entries(check.lit ?? {})) this.light(name, want, seen, bad);
    for (const [name, range] of Object.entries(check.volts ?? {})) within(name, seen.volts(...partOf(name)) ?? this.alone(...partOf(name)), range, ' V');
    for (const [name, range] of Object.entries(check.milliamps ?? {})) within(name, seen.amps(...partOf(name)) * 1000, range, ' mA');
    watched.forEach((name, i) => within(name, waveOf(trace!, (k) => trace!.volts(i, k), from, bench.time)?.hertz ?? 0, check.hertz![name]!, ' Hz'));
    for (const [uid, range] of Object.entries(check.degrees ?? {})) within(uid, bench.turn(uid)?.shows, range, '°');
    for (const [uid, range] of Object.entries(check.rpm ?? {})) within(uid, bench.turn(uid)?.perMinute, range, ' turns a minute');
    for (const [uid, range] of Object.entries(check.sounds ?? {})) {
      const hertz = bench.sound(uid)?.hertz;
      if (range) within(uid, hertz, range, ' Hz');
      else if (hertz !== undefined) bad(`${uid} is not silent, it sounds at ${Math.round(hertz)} Hz`);
    }
    for (const [uid, words] of Object.entries(check.shows ?? {})) {
      const letters = wiring.device(uid)?.written();
      if (!letters) bad(`${uid} shows no letters`);
      else for (const w of list(words)) if (!letters.some((l) => l.includes(w))) bad(`"${w}" does not stand on ${uid}: ${JSON.stringify(letters)}`);
    }
    for (const [uid, range] of Object.entries(check.drawn ?? {})) within(`the picture on ${uid}`, drawnOn(wiring.picture(uid)), range, '%');
    for (const { uid } of this.lesson.project.items) {
      const print = printOf(wiring.picture(uid));
      if (check.changed?.includes(uid) && (print === undefined || print === this.pictures.get(uid))) bad(print === undefined ? `${uid} shows nothing` : `${uid} shows the same as before`);
      if (print !== undefined) this.pictures.set(uid, print);
    }
  }

  /** Volts that a program wants at a pin of its board without a wire. The circuit knows nothing of those. */
  private alone(uid: string, pin: string): number | undefined {
    const hand = this.rig.controllers.find((c) => c.uid === uid)?.hands.get(pin);
    const item = this.items.get(this.lesson.project.items.find((i) => i.uid === uid)?.item ?? '');
    const at = item?.pins.find((p) => p.id === pin);
    if (!hand || !item || !at) return undefined;
    const logic = limitOf(item, 'logicVolts', { pin: at })?.value ?? 5;
    if (isPulse(hand)) return logic * hand.duty;
    if (isFlat(hand)) return hand.volts;
    return hand === 'high' || hand === 'up' ? logic : 0;
  }

  private light(name: string, want: boolean | string, seen: Solved, bad: (what: string) => void): void {
    const [uid, rest] = partOf(name);
    const item = this.items.get(this.lesson.project.items.find((i) => i.uid === uid)?.item ?? '');
    const glow = rest ? this.rig.wiring.device(uid)?.light(rest) : undefined;
    const amps = glow ? undefined : seen.light(uid, rest || anodeOf(item, seen, uid) || 'A');
    if (!glow && amps === undefined) return bad(`${name} is no light`);
    const on = glow ? glow.level > 0.01 : amps! > LIT_AMPS;
    if (typeof want === 'boolean') {
      if (on !== want) bad(`${name} is ${on ? 'on' : 'off'}`);
    } else {
      const [is, goal] = [glow?.color ?? -1, Number.parseInt(want.slice(1), 16)];
      const far = Math.max(...[16, 8, 0].map((s) => Math.abs(((is >> s) & 255) - ((goal >> s) & 255))));
      if (is < 0 || !on || far > 60) bad(`${name} is ${is < 0 || !on ? 'off' : `#${is.toString(16).padStart(6, '0')}`}, not ${want}`);
    }
  }
}

/** The leg by which the light of a part with a single one is known. */
function anodeOf(item: Item | undefined, seen: Solved, uid: string): string | undefined {
  if (!item) return undefined;
  for (const pair of ledsOf(item)) for (const pin of legsOf(item, pair)) if (seen.light(uid, pin) !== undefined) return pin;
  return undefined;
}

/** Percent of the dots that do not have the color most of them have. */
function drawnOn(picture: Picture | undefined): number | undefined {
  if (!picture) return undefined;
  const colors = new Map<number, number>();
  const { pixels } = picture;
  for (let i = 0; i < pixels.length; i += 4) {
    const color = (pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!;
    colors.set(color, (colors.get(color) ?? 0) + 1);
  }
  return 100 * (1 - Math.max(...colors.values()) / (pixels.length / 4));
}

function printOf(picture: Picture | undefined): string | undefined {
  if (!picture) return undefined;
  let hash = 0;
  for (const p of picture.pixels) hash = (hash * 31 + p) | 0;
  return `${picture.width}x${picture.height} ${hash}`;
}

/** Runs the finished circuit of a lesson through everything it promises. Empty: it does all of it, and nothing on the way was wrong. */
export function tryLesson(lesson: Pick<Lesson, 'project' | 'code' | 'language' | 'check'>, items: Items, lang?: 'tr' | 'en'): string[] {
  const trial = new Trial(lesson, items, lang);
  if (!trial.problems.length) (lesson.check ?? [{ run: 0.4 }]).forEach((c, i) => trial.check(c, `check ${i + 1}`));
  return trial.problems;
}
