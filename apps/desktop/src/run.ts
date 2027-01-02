import { KNOB_DEGREES, type Item, type Point, type SenseName } from '@coff/catalog';
import { Bench, boardOfCable, isKnob, meanOf, pinKey, Supply, takenBy, type AllHands, type Feed, type End, type Fan, type Items, type NoSweep, type Ohms, type Overload, type PinSource, type PinState, type Project, type Solved, type Spread, type Sweep, type Trace } from '@coff/project';
import { fitRobot, Life, LOOK, placeFor, type Pose, type Reading } from '@coff/robot';
import { build, keepStored, languageOf, Rig, runsSketches, Tap, type Built, type Controller, type Device, type Language, type Message, type Photo, type More, type Net, type Talk } from '@coff/sketch';
import { signalFace } from './faces.ts';
import { NOTCH_DEGREES } from './grasp.ts';
import { powerSource, withHands } from './power.ts';
import { moreOf } from './program.ts';
import type { Heard } from './sound.ts';
import { canBurn, Wear } from './wear.ts';

/** Milliseconds of computing for one picture. The rest of the 16 belongs to the drawing. */
const WORK = 9;
/** Milliseconds between two drawings, and drawings between two sets of numbers. */
const DRAW = 30;
const NUMBERS = 6;
/** Milliseconds an overload stays on the screen, so that a short one can be read. */
const HOLD = 2500;

/** The program on a board, as it was when it was put there. */
export type Loaded = Built & { source: string; language: Language; more: More };

/**
 * A circuit whose time goes on with the clock on the wall. The drawing follows about 30 times a second,
 * the numbers about 5 times, as the mean of what happened in between.
 */
export class Run {
  /** What the numbers show. */
  solved!: Solved;
  /** Seconds in the circuit for each second on the wall. */
  pace = 1;
  paused = false;
  /** Share of the wanted speed that this computer reaches. */
  speed = 1;
  /** Seconds that the circuit is ahead: a library that waits within one call (a DS18B20 measures for 750 ms) goes on in one piece. */
  private ahead = 0;
  /** Programs by board. Boards without one have their pins set by the person. */
  readonly programs = new Map<string, Loaded>();
  readonly source: PinSource;
  private bench: Bench;
  private supply: Supply;
  private readonly rig: Rig;
  private hands: AllHands;
  private now!: PinSource;
  private looks: Solved[] = [];
  private probes: readonly End[] = [];
  private traced: Trace | undefined;
  private readonly overloads = new Map<string, { overload: Overload; until: number }>();
  private readonly drawings = new Set<() => void>();
  private readonly numbers: () => void;
  /** What the buzzers and speakers sound like. At a slower pace their tones get lower, as those of a slow tape do. */
  sounds: ReadonlyMap<string, Heard> = new Map();
  /** Called whenever that may have changed. */
  onSound: ((sounds: ReadonlyMap<string, Heard>) => void) | undefined;
  private frame = 0;
  private last = 0;
  private drawn = 0;
  private count = 0;
  /** Seconds in the circuit since the wear of the parts was looked at. */
  private worked = 0;
  /** On the way to the next line: a long delay() is not waited for. */
  private rush = false;
  /** An overload that is over still stands on the screen for a while. */
  private fading = false;
  private readonly wear = new Wear();
  /** Parts that carried too much for too long, with what broke them. */
  readonly burnt = new Map<string, { item: string; overload: Overload }>();
  /** The robot that this circuit is, on its floor. */
  life: Life | undefined;

  /** `numbers` is called when there are new ones. `before`: the last run of the same desk. What boards and parts had stored then is still there. */
  constructor(project: Project, items: Items, hands: AllHands, numbers: () => void, before?: Run) {
    this.numbers = numbers;
    this.hands = hands;
    this.settle(project, items);
    this.supply = new Supply(project, items);
    this.bench = new Bench(project, items, this.held, undefined, { fed: this.supply.fed });
    this.rig = new Rig(this.bench);
    if (before) keepStored(before.rig, this.rig);
    this.source = {
      kind: 'simulation',
      read: (uid, pin) => {
        if (pin !== 'sound') return this.glow(uid, pin) ?? this.now.read(uid, pin);
        const sound = this.sounds.get(uid);
        return sound && { on: true, level: sound.volume };
      },
      screen: (uid) => this.rig.wiring.picture(uid) ?? signalFace(this.itemOf(uid), this.project.items.find((i) => i.uid === uid)),
      turn: (uid) => this.turnOf(uid),
      lean: (uid) => (this.senses(uid, 'across') ? [this.bench.sense(uid, 'across') / 100, this.bench.sense(uid, 'along') / 100] : undefined),
      // A cable shows that something flows also when nobody knows how much the board itself takes.
      wire: (id) => (id === boardOfCable(id) ? this.now.wire!(id) : this.solved.short || !this.solved.settled ? 0 : Math.max(0.02, this.takes(boardOfCable(id))?.amps ?? 0)),
      burnt: (uid) => this.burnt.has(uid),
      subscribe: (changed) => {
        this.drawings.add(changed);
        return () => this.drawings.delete(changed);
      },
    };
    for (const placed of project.items) if (placed.code?.trim()) this.put(placed.uid);
    this.jolt();
  }

  /** The values of the last picture alone, without the mean that makes numbers quiet. For a recording, where one stops at a moment. */
  get moment(): PinSource {
    const now = powerSource(this.bench.project, this.bench.items, this.allHands, this.looks.at(-1)!, undefined, (uid) => this.hasPower(uid));
    const wire = (id: string) => (id === boardOfCable(id) ? now.wire!(id) : this.source.wire!(id));
    return { ...this.source, wire, read: (uid, pin) => (pin === 'sound' ? this.source.read(uid, pin) : (this.glow(uid, pin) ?? now.read(uid, pin))) };
  }

  /** The last picture that the program of a board took with its camera. */
  photo = (uid: string): Photo | undefined => this.controller(uid)?.photo;

  /** Holds a picture of the person before the camera of a board. Undefined: takes it away. */
  show = (uid: string, picture: Photo | undefined): void => this.controller(uid)?.show(picture);

  /** What people still see when the power is gone: the picture on e-paper. Undefined: nothing. */
  get rest(): PinSource | undefined {
    const { wiring } = this.rig;
    if (!this.project.items.some((i) => wiring.remains(i.uid))) return undefined;
    return { kind: 'simulation', read: () => undefined, screen: wiring.remains, subscribe: () => () => undefined };
  }

  get project(): Project {
    return this.bench.project;
  }

  get items(): Items {
    return this.bench.items;
  }

  get time(): number {
    return this.bench.time;
  }

  get trace(): Trace | undefined {
    return this.traced;
  }

  /** A light that a chip on the part switches. */
  private glow(uid: string, name: string): PinState | undefined {
    if (!this.rig.wiring.has(uid)) return undefined;
    const light = this.rig.wiring.device(uid)?.light(name);
    return light && { on: light.level > 0.004, level: light.level, ...(light.color !== undefined && { color: light.color }) };
  }

  /** Degrees by which something is turned: a motor by the circuit, a knob by the person. */
  private turnOf(uid: string): number | undefined {
    const turn = this.bench.turn(uid)?.turn;
    if (turn !== undefined) return turn;
    const item = this.itemOf(uid);
    if (item && isKnob(item)) return ((this.hands.get(uid)?.turned ?? 0.5) - 0.5) * KNOB_DEGREES;
    return this.senses(uid, 'notches') ? this.bench.sense(uid, 'notches') * NOTCH_DEGREES : undefined;
  }

  private senses = (uid: string, sense: SenseName): boolean => !!this.itemOf(uid)?.senses?.some((s) => s.id === sense);

  /** How a motor stands or how far a knob was turned, in degrees as the maker counts them, and how fast it runs. */
  stands(uid: string): ReturnType<Bench['turn']> {
    return this.bench.turn(uid);
  }

  /** The network around the desk. */
  get net(): Net {
    return this.rig.net;
  }

  /** Parts and programs that a phone can talk to. */
  get talks(): { uid: string; talk: Talk }[] {
    return this.rig.talks;
  }

  /** Writes down from now on what the boards and parts tell each other, or stops doing it. */
  listenTo(on: boolean): void {
    const { wiring } = this.rig;
    if (!on) wiring.tap = undefined;
    else wiring.tap ??= new Tap();
  }

  /** What was said since somebody listens. */
  get messages(): readonly Message[] {
    return this.rig.wiring.tap?.messages ?? [];
  }

  forgetMessages(): void {
    this.rig.wiring.tap?.clear();
  }

  /** The chip of a part, when it has power and understands messages. */
  device(uid: string): Device | undefined {
    return this.rig.wiring.has(uid) ? this.rig.wiring.device(uid) : undefined;
  }

  /** The memory card in the slot of a board. */
  slot(uid: string): Device | undefined {
    return this.rig.wiring.slot(uid);
  }

  /** The person does something to a phone, a card or a part. The circuit follows at once. */
  act(what: () => void): void {
    what();
    this.jolt();
    this.numbers();
  }

  /** The board at work on its program. */
  controller(uid: string): Controller | undefined {
    return this.rig.controllers.find((c) => c.uid === uid);
  }

  /** Reads the recorded volts between two pins, or between a pin and ground. Undefined when they are not recorded. */
  reader(red: End, black: End | null): ((i: number) => number) | undefined {
    const place = (end: End) => this.probes.findIndex((p) => p[0] === end[0] && p[1] === end[1]);
    const [trace, a, b] = [this.traced, place(red), black ? place(black) : -1];
    if (!trace || a < 0 || (black && b < 0)) return undefined;
    return b < 0 ? (i) => trace.volts(a, i) : (i) => trace.volts(a, i) - trace.volts(b, i);
  }

  /** What becomes of signals of every frequency on their way from one pin to others. The time does not go on for that. */
  sweep(input: End, outputs: readonly End[], black: End | null): Sweep | NoSweep {
    return this.bench.sweep(input, outputs, black);
  }

  /** Between which voltages these pins can rest with real parts, which are never exactly what is printed on them. */
  spread(outputs: readonly End[], black: End | null): (Spread | undefined)[] {
    return this.bench.spread(outputs, black);
  }

  /** What an ohmmeter shows between these pins and the black lead. */
  ohms(ends: readonly End[], black: End | null): (Ohms | undefined)[] {
    return ends.map((end) => this.bench.ohms(end, black));
  }

  /** The same for the curves of a sweep. */
  sweepSpread(input: End, outputs: readonly End[], black: End | null, sweep: Sweep): (Fan | undefined)[] {
    return this.bench.sweepSpread(input, outputs, black, sweep);
  }

  /** Changes with everything that a sweep depends on. */
  get mark(): string {
    return `${this.benches} ${this.bench.mark}`;
  }
  private benches = 0;

  /** Changes with the circuit and with the hands, but not with what a program does. */
  get setting(): string {
    return `${this.benches} ${this.bench.version}`;
  }

  /** Takes over what changed on the desk or under the hands. */
  follow(project: Project, items: Items, hands: AllHands): void {
    const other = !sameCircuit(project, this.bench.project) || items !== this.bench.items;
    const elsewhere = project.drive !== this.drive;
    if (!other && !elsewhere && hands === this.hands) return;
    this.hands = hands;
    if (other || elsewhere) this.settle(project, items);
    if (other) {
      for (const [uid, { item }] of this.burnt) if (project.items.find((i) => i.uid === uid)?.item !== item) this.burnt.delete(uid);
      const known = new Map(this.project.items.map((i) => [i.uid, i.item]));
      const now = new Map(project.items.map((i) => [i.uid, i.item]));
      // Another board in the place of one has nothing of the old program in it.
      for (const uid of [...this.programs.keys()]) {
        if (now.get(uid) === known.get(uid)) continue;
        this.programs.delete(uid);
        this.awake.delete(uid);
        this.rig.load(uid, undefined);
      }
      this.rebuild(project, items);
      // A board that comes with a program, for example out of the clipboard, starts it.
      for (const placed of project.items) if (placed.code?.trim() && known.get(placed.uid) !== placed.item) this.put(placed.uid);
    } else this.bench.setHands(this.held);
    this.jolt();
  }

  /** The way the project described its robot when it was put together. */
  private drive: Project['drive'];

  private settle(project: Project, items: Items): void {
    this.drive = project.drive;
    const fit = project.drive && fitRobot(project, items);
    this.life = fit && new Life(fit, placeFor(project.drive), this.life);
  }

  /** What the person holds, and what the robot notices around it. */
  private get held(): AllHands {
    return this.life ? this.life.hands(this.hands) : this.hands;
  }

  /** What a sensor on the robot measures. Undefined for one that the person holds. */
  noticed(uid: string): Reading | undefined {
    return this.life?.readings.get(uid);
  }

  /** A hand puts the robot somewhere else. */
  carry(to: Partial<Pose>): void {
    if (!this.life) return;
    const { x, y, a } = { ...this.life.robot.pose, ...to };
    this.life.robot.put(x, y, a);
    this.life.feel();
    this.bench.setHands(this.held);
    this.jolt();
  }

  /** A hand puts a cube somewhere else. */
  putCube(index: number, at: Point): void {
    this.life?.robot.putCube(index, at);
    this.carry({});
  }

  /** A hand puts a target somewhere else. */
  putTarget(index: number, at: Point): void {
    this.life?.robot.putTarget(index, at);
    this.carry({});
  }

  /** The robot goes back to where it started. */
  goHome(): void {
    this.life?.robot.reset();
    this.carry({});
  }

  /** Lets the circuit go on, and the robot with it. Returns the seconds that this computer managed. */
  private advance(seconds: number): number {
    if (!this.life) return this.rig.run(seconds, WORK);
    const end = performance.now() + WORK;
    let done = 0;
    while (seconds - done > 1e-9 && !this.rig.halted) {
      const left = end - performance.now();
      if (left <= 0) break;
      const went = this.rig.run(Math.min(LOOK, seconds - done), left);
      if (!went) break;
      done += went;
      if (this.life.follow(this.bench, went)) this.bench.setHands(this.held);
    }
    return done;
  }

  /** Puts the program on its board and starts it. */
  start(uid: string, source: string, language: Language = 'arduino', more?: More): void {
    this.put(uid, source, language, more);
    this.paused = false;
    this.jolt();
    this.numbers();
  }

  /** Takes the program off its board. */
  unload(uid: string): void {
    this.programs.delete(uid);
    this.rig.load(uid, undefined);
    this.jolt();
    this.numbers();
  }

  /** Lines in front of which the program of a board stops. One that has only just begun starts anew, or it would be past its first lines already. */
  stopAt(uid: string, lines: ReadonlySet<number>): void {
    const program = this.programs.get(uid)?.program;
    if (program && lines.size && this.begun.delete(uid)) {
      this.rig.load(uid, program);
      this.numbers();
    }
    this.controller(uid)?.stopAt(lines);
  }

  /** Goes through the program one line at a time. */
  step(uid: string): void {
    const c = this.controller(uid);
    if (!c || c.problem) return;
    c.machine.goOn(true);
    this.rush = true;
    this.paused = false;
    this.go();
  }

  /** As the button on the board does. */
  reset(uid: string): void {
    const c = this.controller(uid);
    c?.reset();
    // While the time stands still the program waits in front of its first line.
    if (this.paused) c?.machine.goOn(true);
    this.jolt();
    this.numbers();
  }

  private put(uid: string, source?: string, language?: Language, more?: More): void {
    const placed = this.project.items.find((p) => p.uid === uid);
    const item = this.itemOf(uid);
    if (!item || !runsSketches(item)) return;
    source ??= placed?.code ?? '';
    language ??= languageOf(item, placed?.language);
    more ??= moreOf(this.project, placed);
    const built = build(source, item, language, more);
    this.programs.set(uid, { ...built, source, language, more });
    this.awake.delete(uid);
    this.rig.load(uid, undefined);
    this.wake();
  }

  /** Boards whose program has power. */
  private readonly awake = new Set<string>();
  /** Those of them whose program has done no more than its first microsecond. */
  private readonly begun = new Set<string>();

  /** Starts the programs of boards that got power, and stops those of boards that lost it. */
  private wake(): void {
    for (const [uid, { program }] of this.programs) {
      const on = this.hasPower(uid);
      if (on === this.awake.has(uid)) continue;
      this.rig.load(uid, on ? program : undefined);
      if (on) this.begun.add(uid);
      if (on) this.awake.add(uid);
      else this.awake.delete(uid);
    }
  }

  private itemOf(uid: string): Item | undefined {
    return this.items.get(this.project.items.find((p) => p.uid === uid)?.item ?? '');
  }

  /** Puts a new part in the place of a burnt one. */
  replace(uid: string): void {
    if (!this.burnt.delete(uid)) return;
    this.rebuild(this.bench.project, this.bench.items);
    this.jolt();
    this.numbers();
  }

  private burn(broken: readonly Overload[]): void {
    for (const overload of broken) {
      this.burnt.set(overload.uid, { item: this.itemOf(overload.uid)!.id, overload });
      for (const [key, old] of this.overloads) if (old.overload.uid === overload.uid) this.overloads.delete(key);
    }
    this.rebuild(this.bench.project, this.bench.items);
    this.rig.run(1e-6, WORK);
    this.looks = [this.look()];
  }

  /** Whether anything arrives at this board. Without a cable that depends on the circuit. */
  hasPower(uid: string): boolean {
    return this.supply.has(uid);
  }

  /** What a board takes for itself and for everything on its pins, and where from. Undefined for one that is off. */
  takes(uid: string): { amps: number; own: number; known: 'board' | 'chip' | undefined; feed: Feed; pin: string | undefined } | undefined {
    const [item, feed] = [this.itemOf(uid), this.supply.feedOf(uid)];
    if (!item || !feed || !this.hasPower(uid)) return undefined;
    const pin = this.supply.fed.get(uid)?.pin;
    return { ...takenBy(item, uid, this.solved, pin, this.rig.doing(uid)), feed, pin };
  }

  /** Boards on a battery start, stop and start again with what it gives. True when that changed the circuit. */
  private feed(look: Solved): boolean {
    if (!this.supply.look(look, (uid, amps) => this.bench.load(uid, amps), this.rig.doing)) return false;
    this.rebuild(this.bench.project, this.bench.items);
    this.rig.run(1e-6, WORK);
    return true;
  }

  /** What happened since the last look, with the cables of the boards. */
  private look(): Solved {
    const solved = this.bench.look();
    const cables = this.supply.cables(solved, this.rig.doing);
    return cables.length ? { ...solved, overloads: [...solved.overloads, ...cables] } : solved;
  }

  private rebuild(project: Project, items: Items): void {
    if (project !== this.project || items !== this.items) this.supply = new Supply(project, items, this.supply);
    this.bench = new Bench(project, items, this.held, this.bench, { touched: new Set(this.probes.map((p) => pinKey(...p))), broken: new Set(this.burnt.keys()), fed: this.supply.fed });
    this.benches++;
    this.rig.move(this.bench);
    this.wake();
    this.traced = this.probes.length ? this.bench.record(this.probes) : undefined;
  }

  /** Records the voltages of these pins. */
  measure(probes: readonly End[]): void {
    if (probes.length === this.probes.length && probes.every((p, i) => p[0] === this.probes[i]![0] && p[1] === this.probes[i]![1])) return;
    this.probes = probes;
    // The first lead on a pin without a wire makes it a part of the circuit.
    if (probes.some((p) => !this.bench.knows(...p))) this.rebuild(this.bench.project, this.bench.items);
    else if (probes.length) this.traced = this.bench.record(probes);
    else {
      this.bench.stopRecording();
      this.traced = undefined;
    }
    this.go();
  }

  setPace(pace: number): void {
    this.pace = pace;
    this.speed = 1;
    this.ahead = 0;
    this.go();
    this.numbers();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.rush = false;
    this.listen();
    if (!paused) for (const c of this.rig.controllers) c.machine.goOn();
    this.go();
    this.numbers();
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.listen(true);
  }

  /** Can something in this circuit be heard? */
  get hasSound(): boolean {
    return this.bench.sounding.length > 0;
  }

  private listen(silent = this.paused): void {
    const heard = new Map<string, Heard>();
    const music = this.rig.music;
    for (const uid of silent ? [] : this.bench.sounding) {
      const sound = this.bench.sound(uid);
      const tapes = music.get(uid)?.map((t) => ({ ...t, at: t.at / this.pace, rate: t.rate * this.pace }));
      if (tapes) heard.set(uid, { hertz: 0, volume: 0, ...sound, tapes });
      else if (sound) heard.set(uid, sound.hertz === undefined ? sound : { ...sound, hertz: sound.hertz * this.pace });
    }
    if (heard.size || this.sounds.size) this.onSound?.(heard);
    // A click is over at once.
    this.sounds = new Map([...heard].filter(([, sound]) => sound.hertz !== undefined));
  }

  /** Something changed: the new values are there at once, the time goes on afterwards. */
  private jolt(): void {
    this.rig.run(1e-6, WORK);
    // A battery feeds a board, and that board may feed another one.
    for (let i = 0; i < 4 && this.feed(this.bench.look()); i++);
    this.looks = [this.look()];
    this.publish();
    // The drawing of this very change comes from the caller, after the present rendering.
    queueMicrotask(() => this.redraw());
    this.go();
  }

  private go(): void {
    if (this.frame || this.paused) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (at: number): void => {
    this.frame = 0;
    if (this.paused) return;
    const real = Math.min(0.1, Math.max(0, at - this.last) / 1000);
    this.last = at;
    const wanted = real * this.pace;
    this.begun.clear();
    const due = wanted - this.ahead;
    if (this.rush) this.advance(2);
    else if (due <= 0) this.ahead = -due;
    else {
      const went = this.advance(due);
      this.ahead = Math.max(0, went - due);
      this.speed += (Math.min(1, went / due) - this.speed) * 0.08;
    }
    if (this.rig.halted) {
      this.paused = true;
      this.rush = false;
    }
    this.listen();
    // A circuit in which nothing moves needs no time. A measurement goes on, as the paper of a plotter does.
    const rests = this.bench.still && !this.traced && !this.rig.busy && !this.wear.busy;
    this.worked += wanted;
    if ((rests && !this.fading) || this.paused || at - this.drawn >= DRAW) {
      this.drawn = at;
      const look = this.look();
      if (this.feed(look)) this.looks = [this.look()];
      else this.looks.push(look);
      if (this.looks.length > NUMBERS) this.looks.shift();
      // Short pulses warm a light no more than their mean does.
      const heating = look.overloads.map((o) => (o.kind === 'light' && o.pin ? { ...o, value: Math.abs(look.light(o.uid, o.pin) ?? 0) * 1000 } : o));
      const broken = this.wear.step(heating, this.worked, (uid) => canBurn(this.itemOf(uid)!));
      this.worked = 0;
      if (broken.length) this.burn(broken);
      if (rests) this.looks = [this.look()];
      const due = rests || this.paused || ++this.count % NUMBERS === 0;
      this.publish(due);
      this.redraw();
      if (due) this.numbers();
    }
    if ((!rests || this.fading || this.wear.busy) && !this.paused) this.frame = requestAnimationFrame(this.tick);
  };

  private redraw(): void {
    for (const changed of this.drawings) changed();
  }

  /** What holds the pins: programs where there are some, the person elsewhere. */
  private get allHands(): AllHands {
    let all = this.hands;
    for (const c of this.rig.controllers) all = withHands(all, c.uid, { pins: Object.fromEntries(c.hands) });
    return all;
  }

  private publish(due = true): void {
    const quick = this.looks.at(-1)!;
    if (due) {
      const mean = meanOf(this.looks);
      const until = performance.now() + HOLD;
      for (const overload of mean.overloads) this.overloads.set(`${overload.uid} ${overload.kind} ${overload.pin ?? ''}`, { overload, until });
      for (const [key, { until }] of this.overloads) if (until < performance.now()) this.overloads.delete(key);
      this.fading = this.overloads.size > mean.overloads.length;
      this.solved = { ...mean, overloads: [...this.overloads.values()].map((o) => o.overload) };
    }
    this.now = powerSource(this.bench.project, this.bench.items, this.allHands, quick, this.solved, (uid) => this.hasPower(uid));
  }
}

/** A changed program or name leaves the circuit as it is. */
function sameCircuit(a: Project, b: Project): boolean {
  if (a === b) return true;
  if (a.wires !== b.wires || a.items.length !== b.items.length) return false;
  return a.items.every((p, i) => {
    const o = b.items[i]!;
    return p === o || (p.uid === o.uid && p.item === o.item && p.at === o.at && p.rot === o.rot && p.props === o.props && p.feed === o.feed);
  });
}
