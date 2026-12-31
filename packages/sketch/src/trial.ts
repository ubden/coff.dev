import { limitOf, type Item } from '@coff/catalog';
import { Bench, Called, isFlat, isPulse, ledsOf, legsOf, overloadText, Supply, waveOf, type Check, type Hands, type Items, type Lesson, type Picture, type Range, type Solved } from '@coff/project';
import { build, Rig } from './rig.ts';

/** The mean of this many seconds is what somebody sees and what a meter shows. */
const BLINK_OF_AN_EYE = 0.02;
const LIT_AMPS = 2e-4;

const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

export interface TrialOptions {
  /** Milliseconds of real time after which it gives up. */
  patience?: number;
}

/** The circuit of a lesson at work, with a pair of hands and eyes. */
export class Trial {
  readonly rig: Rig;
  /** What went wrong, a sentence for each. */
  readonly problems: string[] = [];
  /** It took too long and was stopped. */
  late = false;
  private readonly called: Called;
  private readonly lang: 'tr' | 'en';
  private readonly until: number;
  private readonly lesson: Pick<Lesson, 'project' | 'code' | 'language'>;
  private readonly items: Items;
  private hands = new Map<string, Hands>();
  private supply: Supply;
  private printed = 0;
  private pictures = new Map<string, string>();
  private readonly told = new Set<string>();

  constructor(lesson: Pick<Lesson, 'project' | 'code' | 'language'>, items: Items, lang: 'tr' | 'en' = 'en', { patience = Infinity }: TrialOptions = {}) {
    this.lesson = lesson;
    this.lang = lang;
    this.until = performance.now() + patience;
    this.items = items;
    const { project } = lesson;
    this.called = new Called(project, items, lang);
    const t = this.say;
    this.supply = new Supply(project, items);
    this.rig = new Rig(new Bench(project, items, this.hands, undefined, { fed: this.supply.fed }));
    this.feed();
    for (const placed of project.items) {
      const item = items.get(placed.item);
      const code = placed.code ?? lesson.code?.[lang];
      if (item?.kind !== 'board' || !code) continue;
      const { program, problem } = build(code, item, placed.code === undefined ? lesson.language : placed.language);
      const name = this.called.name(placed.uid);
      if (problem) this.problems.push(t(`${name} programı kabul etmiyor. Satır ${problem.line}: ${problem.text.tr}`, `${name} does not take its program. Line ${problem.line}: ${problem.text.en}`));
      else if (!this.supply.has(placed.uid)) this.problems.push(t(`${name} güç almıyor`, `${name} gets no power`));
      else this.rig.load(placed.uid, program);
    }
  }

  private readonly say = (tr: string, en: string): string => (this.lang === 'tr' ? tr : en);

  /** The part and the rest of a name such as `uno.D9`. Of a pin its name in the catalogue. */
  private partOf(name: string): [uid: string, rest: string] {
    const [uid, rest] = this.called.split(name) ?? [name, ''];
    return [uid, (rest && this.called.pin(uid, rest)?.id) || rest];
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
    this.pass(Math.max(0, seconds - BLINK_OF_AN_EYE));
    bench.look();
    this.pass(Math.min(seconds, BLINK_OF_AN_EYE));
    const seen = bench.look();
    this.complain(seen);
    return seen;
  }

  private pass(seconds: number): void {
    if (this.until === Infinity) return void this.rig.run(seconds);
    const left = this.until - performance.now();
    const passed = left > 0 ? this.rig.run(seconds, left) : 0;
    if (passed > seconds - 1e-9 || performance.now() < this.until || this.late) return;
    this.late = true;
    this.problems.push(this.say(`Bu devrenin hesabı çok uzun sürdü ve ${this.rig.bench.time.toFixed(2)}. saniyede durduruldu`, `Working out this circuit took too long and was stopped at second ${this.rig.bench.time.toFixed(2)}`));
  }

  private complain(seen: Solved): void {
    const t = this.say;
    const { lang, called: { name } } = this;
    const once = (what: string) => {
      if (!this.told.has(what)) this.problems.push(what);
      this.told.add(what);
    };
    if (seen.short) once(t(`kısa devre: ${name(seen.short.uid)} ${seen.short.pin}`, `short circuit at ${name(seen.short.uid)} ${seen.short.pin}`));
    else if (!seen.settled) once(t('devre durulmuyor, bu yüzden hesaplanamıyor', 'the circuit does not come to rest'));
    for (const o of seen.overloads) if (!this.told.has(`${o.uid} ${o.kind} ${o.pin}`)) (this.told.add(`${o.uid} ${o.kind} ${o.pin}`), this.problems.push(`${name(o.uid)}: ${overloadText(o, lang)}`));
    for (const c of this.rig.controllers) {
      if (c.problem) once(t(`${name(c.uid)} durdu. Satır ${c.problem.line}: ${c.problem.text.tr}`, `${name(c.uid)} stopped. Line ${c.problem.line}: ${c.problem.text.en}`));
      for (const n of c.notes.values()) once(t(`${name(c.uid)}, satır ${n.line}: ${n.text.tr}`, `${name(c.uid)}, line ${n.line}: ${n.text.en}`));
    }
    for (const { uid } of this.lesson.project.items) {
      const { advice } = this.rig.wiring.device(uid) ?? {};
      if (advice) once(`${name(uid)}: ${advice[lang]}`);
    }
  }

  /** Does what a check says and tells what is not as it promises. */
  check(check: Check, name = 'the check'): void {
    const t = this.say;
    const bad = (what: string) => this.problems.push(`${name}: ${what}`);
    const partOf = (name: string) => this.partOf(name);
    const uidOf = (name: string) => partOf(name)[0];
    if (check.hold) this.hold(Object.fromEntries(Object.entries(check.hold).map(([name, hands]) => [uidOf(name), hands])));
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
      if (found < 0) bad(t(`"${words}" ${said.includes(words) ? 'bu sırada ' : ''}yazılmadı. Yazdıkları: ${JSON.stringify(said.slice(-300))}`, `"${words}" was not printed${said.includes(words) ? ' in this place' : ''}. It printed: ${JSON.stringify(said.slice(-300))}`));
      else at = found + words.length;
    }
    for (const words of list(check.unsaid)) if (said.includes(words)) bad(t(`"${words}" yazıldı`, `"${words}" was printed`));

    const within = (what: string, value: number | undefined, [least, most]: Range, unit: string) => {
      if (value === undefined || !(value >= least && value <= most)) {
        const is = value === undefined ? undefined : Number(value.toPrecision(4));
        bad(t(`${what} ${is === undefined ? 'ölçülemiyor' : `${is}${unit}`}, ${least} ile ${most}${unit} arasında olmalı`, `${what} is ${is ?? 'nothing'}${unit}, not from ${least} to ${most}${unit}`));
      }
    };
    for (const [name, want] of Object.entries(check.lit ?? {})) this.light(name, want, seen, bad);
    for (const [name, range] of Object.entries(check.volts ?? {})) within(name, seen.volts(...partOf(name)) ?? this.alone(...partOf(name)), range, ' V');
    for (const [name, range] of Object.entries(check.milliamps ?? {})) within(name, seen.amps(...partOf(name)) * 1000, range, ' mA');
    watched.forEach((name, i) => within(name, waveOf(trace!, (k) => trace!.volts(i, k), from, bench.time)?.hertz ?? 0, check.hertz![name]!, ' Hz'));
    for (const [uid, range] of Object.entries(check.degrees ?? {})) within(uid, bench.turn(uidOf(uid))?.shows, range, '°');
    for (const [uid, range] of Object.entries(check.rpm ?? {})) within(uid, bench.turn(uidOf(uid))?.perMinute, range, t(' devir/dakika', ' turns a minute'));
    for (const [uid, range] of Object.entries(check.sounds ?? {})) {
      const hertz = bench.sound(uidOf(uid))?.hertz;
      if (range) within(uid, hertz, range, ' Hz');
      else if (hertz !== undefined) bad(t(`${uid} susmuyor, ${Math.round(hertz)} Hz ses veriyor`, `${uid} is not silent, it sounds at ${Math.round(hertz)} Hz`));
    }
    for (const [uid, words] of Object.entries(check.shows ?? {})) {
      const letters = wiring.device(uidOf(uid))?.written();
      if (!letters) bad(t(`${uid} üstünde yazı yok`, `${uid} shows no letters`));
      else for (const w of list(words)) if (!letters.some((l) => l.includes(w))) bad(t(`"${w}" ${uid} üstünde yazmıyor: ${JSON.stringify(letters)}`, `"${w}" does not stand on ${uid}: ${JSON.stringify(letters)}`));
    }
    for (const [uid, range] of Object.entries(check.drawn ?? {})) within(t(`${uid} üstündeki çizim`, `the picture on ${uid}`), drawnOn(wiring.picture(uidOf(uid))), range, '%');
    const changed = new Map((check.changed ?? []).map((name) => [uidOf(name), name]));
    for (const { uid } of this.lesson.project.items) {
      const print = printOf(wiring.picture(uid));
      const name = changed.get(uid);
      if (name !== undefined && (print === undefined || print === this.pictures.get(uid))) bad(print === undefined ? t(`${name} bir şey göstermiyor`, `${name} shows nothing`) : t(`${name} öncekiyle aynı şeyi gösteriyor`, `${name} shows the same as before`));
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
    const t = this.say;
    // The lights of a strip have numbers, and so do pins.
    const [uid, light] = this.called.split(name) ?? [name, ''];
    const [, rest] = this.partOf(name);
    const item = this.items.get(this.lesson.project.items.find((i) => i.uid === uid)?.item ?? '');
    const device = light ? this.rig.wiring.device(uid) : undefined;
    const glow = device?.light(light) ?? device?.light(rest);
    const amps = glow ? undefined : seen.light(uid, rest || anodeOf(item, seen, uid) || 'A');
    if (!glow && amps === undefined) return bad(t(`${name} bir ışık değil`, `${name} is no light`));
    const on = glow ? glow.level > 0.01 : amps! > LIT_AMPS;
    if (typeof want === 'boolean') {
      if (on !== want) bad(on ? t(`${name} yanıyor`, `${name} is on`) : t(`${name} sönük`, `${name} is off`));
    } else {
      const [is, goal] = [glow?.color ?? -1, Number.parseInt(want.slice(1), 16)];
      const far = Math.max(...[16, 8, 0].map((s) => Math.abs(((is >> s) & 255) - ((goal >> s) & 255))));
      if (is < 0 || !on || far > 60) {
        const color = is < 0 || !on ? undefined : `#${is.toString(16).padStart(6, '0')}`;
        bad(t(`${name} ${color ?? 'sönük'}, ${want} olmalı`, `${name} is ${color ?? 'off'}, not ${want}`));
      }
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
