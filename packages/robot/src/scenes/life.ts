import { senseOf, type SenseName } from '@coff/catalog';
import { isHigh, ledsOf, legsOf, type AllHands, type Bench, type Hands, type Items, type Project, type Scene } from '@coff/project';
import { LOOK } from '../life.ts';
import { shareAt, type Reading } from '../robot.ts';
import { endsOf, hire, lampsOf, shareOfWarmth, workersOf, type Crew, type Skill, type Worker } from './hire.ts';
import { type Model, type Power, type Site } from './model.ts';
import { clamp } from './physics.ts';
import { siteOf, SITES } from './sites.ts';

/** What a part of the circuit feels, with the contacts that are closed for it. */
export interface Felt extends Reading {
  closed?: number[];
}

/** What the lights of a part with a chip do, which the circuit alone does not know. */
export type Shines = (uid: string) => { level: number; color: number } | undefined;

/** Amperes at which a light is as bright as one wants it. */
const BRIGHT = 0.01;
/** Seconds in which the eye, and a light sensor, evens out a light that goes on and off. */
const LAG = 0.06;
/** Looks between two times that a buzzer is listened to. */
const LISTENS = 20;
/** Seconds that a servo has stood still when its arm is put on. */
const RESTS = 0.1;
/** Volts at which a magnet sensor or its like is a 1. */
const MAGNET = 40;
/** How finely a place tells the sensors what there is. What is finer would only keep the circuit busy. */
const GRAIN: Partial<Record<SenseName, number>> = { celsius: 0.05, target: 0.1, tip: 0.1, humidity: 0.5, moisture: 0.5, centimetres: 0.1, water: 0.2, loudness: 1, grams: 1, hectopascal: 0.1, uv: 0.1 };

export const crewOf = (project: Project, items: Items, site: Site): Crew => hire(site.jobs, workersOf(project, items), project.scene?.jobs);

/** Jobs that could be done in every place say little about which one is meant. */
const EVERYWHERE: ReadonlySet<Skill> = new Set<Skill>(['light', 'screen', 'sound', 'button', 'knob']);

/** The place in which most parts of a circuit have something to do. */
export function siteSuiting(project: Project, items: Items): Site {
  const workers = workersOf(project, items);
  // What a job asks for first counts more than a part that only does as well, and a lamp of the right colour more than any lamp.
  const worth = (site: Site) =>
    [...hire(site.jobs, workers)].reduce((sum, [id, { skill, tone }]) => {
      const job = site.jobs.find((j) => j.id === id)!;
      return sum + (EVERYWHERE.has(skill) ? 1 : 4) / (1 + job.takes.indexOf(skill)) + (tone && tone === job.tone ? 0.5 : 0);
    }, 0);
  return SITES.reduce((best, site) => (worth(site) > worth(best) ? site : best));
}

/** Ties the parts of a running circuit to the things of an everyday place. */
export class SceneLife {
  model: Model;
  crew: Crew;
  /** What the parts feel, by uid. */
  readings = new Map<string, Felt>();
  /** What the parts do for their jobs. */
  readonly powers = new Map<string, Power>();
  private scene: Scene;
  private person: AllHands = new Map();
  private readonly stood = new Map<string, number>();
  private looks = 0;
  private told = '';

  constructor(project: Project, items: Items) {
    this.scene = project.scene!;
    const site = siteOf(this.scene.place);
    this.crew = crewOf(project, items, site);
    this.model = new site.make(site, this.scene, this.crew);
    this.feel();
  }

  /** The circuit or the scene has changed. Things stay where they are as long as it is the same place. */
  adopt(project: Project, items: Items): SceneLife {
    const site = siteOf(project.scene!.place);
    if (site !== this.model.site) return new SceneLife(project, items);
    this.scene = project.scene!;
    this.crew = crewOf(project, items, site);
    for (const job of [...this.powers.keys()]) if (!this.crew.has(job)) this.powers.delete(job);
    this.model.adopt(this.scene, this.crew);
    this.feel();
    return this;
  }

  /** Everything as it was at first. */
  reset(): void {
    this.powers.clear();
    this.stood.clear();
    this.looks = 0;
    this.model = new this.model.site.make(this.model.site, this.scene, this.crew);
    this.feel();
  }

  /** The circuit has run for so many seconds, and the place does the same. Tells whether the sensors notice something new. */
  follow(bench: Bench, seconds: number, shines?: Shines): boolean {
    this.looks++;
    for (const [job, w] of this.crew) {
      const now = this.powerOf(bench, job, w, seconds, shines);
      if (now) this.powers.set(job, now);
    }
    this.model.run(seconds, this.powers);
    return this.feel();
  }

  private powerOf(bench: Bench, job: string, w: Worker, seconds: number, shines: Shines | undefined): Power | undefined {
    const { uid, no = 0, item, skill, flipped } = w;
    const was = this.powers.get(job);
    const volts = (): number => {
      const ends = endsOf(w);
      return (ends && bench.probe(uid, ends[0], ends[1])) ?? 0;
    };
    const even = (share: number): number => {
      const old = was?.share ?? 0;
      const next = old + (share - old) * (1 - Math.exp(-seconds / LAG));
      return Math.abs(next - share) < 1e-3 ? share : next;
    };
    switch (skill) {
      case 'servo': {
        const { shows, goal } = bench.turn(uid) ?? {};
        // Nobody knows how a servo stands before its first pulses. One lets it go there, and then puts the arm on.
        if (!was) {
          const rests = shows !== undefined && goal !== undefined && Math.abs(shows - goal) < 1 ? (this.stood.get(uid) ?? 0) + seconds : 0;
          this.stood.set(uid, rests);
          if (rests < RESTS) return undefined;
        }
        // Without power it stays where it is.
        return shows === undefined ? was : { share: 1, degrees: flipped ? 180 - shows : shows };
      }
      case 'motor':
      case 'fan': {
        const turn = bench.turn(uid);
        let perMinute = turn?.perMinute;
        if (perMinute === undefined) {
          const [now, before] = [turn?.turn ?? 0, this.stood.get(uid)];
          this.stood.set(uid, now);
          perMinute = before === undefined || !seconds ? 0 : ((now - before) / 360 / seconds) * 60;
        }
        const way = flipped ? -1 : 1;
        const full = item.works?.spins?.at(-1)?.[1] ?? item.works?.turns?.speed ?? 60;
        return { share: clamp((way * perMinute) / full, -1, 1), perMinute: way * perMinute, pushes: way * Math.sign(volts() || perMinute), ...(item.works?.draws?.torque !== undefined && { torque: item.works.draws.torque }) };
      }
      case 'pump':
        return { share: even(clamp(volts() / 6)) };
      case 'relay':
        return { share: bench.pulledIn(uid).includes(no) ? 1 : 0 };
      case 'coil':
        return { share: bench.pulled(uid) ? 1 : 0 };
      case 'sound': {
        if (this.looks % LISTENS !== 1) return undefined;
        const sound = bench.sound(uid);
        return { share: sound?.volume ?? 0, ...(sound?.hertz !== undefined && { hertz: sound.hertz }) };
      }
      case 'light': {
        const chip = shines?.(uid);
        if (chip) return { share: chip.level, color: chip.color };
        const lamp = lampsOf(item, undefined)[no];
        if (!lamp?.signal) return undefined;
        const [kind, pin] = [lamp.signal.slice(0, lamp.signal.indexOf(':')), lamp.signal.slice(lamp.signal.indexOf(':') + 1)];
        if (kind === 'pin' || kind === 'pin-low') {
          const ground = item.pins.find((p) => p.kind === 'ground')?.id;
          const at = ground === undefined ? undefined : bench.probe(uid, pin, ground);
          return { share: even(at !== undefined && isHigh(item, pin, at) !== (kind === 'pin-low') ? 1 : 0) };
        }
        // Three lights in one lens: the eye mixes them.
        if (lamp.signal === 'lit' && !item.pins.some((p) => p.id === 'A')) {
          const parts = ledsOf(item).slice(0, 3).map((pair) => Math.max(0, ...legsOf(item, pair).map((leg) => bench.glow(uid, leg) ?? 0)) / BRIGHT);
          return { share: even(clamp(Math.sqrt(Math.max(0, ...parts)))) };
        }
        return { share: even(clamp(Math.sqrt((bench.glow(uid, lamp.signal === 'lit' ? 'A' : pin) ?? 0) / BRIGHT))) };
      }
      case 'button':
        return { share: this.person.get(uid)?.closed?.includes(no) || this.readings.get(uid)?.closed?.includes(no) ? 1 : 0 };
      case 'keypad':
        return { share: this.person.get(uid)?.closed?.length ? 1 : 0 };
      case 'touch':
        return { share: bench.sense(uid, 'touch') > 0 ? 1 : 0 };
      default:
        return undefined;
    }
  }

  /** What the parts feel now. True when that is something new. */
  feel(): boolean {
    const all = new Map<string, Felt>();
    const closed = new Map<string, number[]>();
    for (const [job, w] of this.crew) {
      const load = this.model.loads.get(job);
      if (load !== undefined && w.item.senses?.some((s) => s.id === 'load')) all.set(w.uid, { sense: { load: Math.round(load) } });
      const felt = this.feltBy(w, job);
      if (!felt) continue;
      if (felt.closed) closed.set(w.uid, [...(closed.get(w.uid) ?? []), ...felt.closed]);
      const before = all.get(w.uid);
      all.set(w.uid, { ...before, ...felt, ...(felt.sense && { sense: { ...before?.sense, ...felt.sense } }), ...(closed.has(w.uid) && { closed: closed.get(w.uid)! }) });
    }
    this.readings = all;
    const now = JSON.stringify([...all]);
    if (now === this.told) return false;
    this.told = now;
    return true;
  }

  private feltBy({ item, skill, no = 0 }: Worker, job: string): Felt | undefined {
    const around = this.model.around(job);
    switch (skill) {
      case 'button':
        return around.closed === undefined ? undefined : { closed: around.closed ? [no] : [] };
      case 'reed': {
        const sense = item.senses?.find((s) => s.id === 'field');
        return sense ? { sense: { field: around.closed ? MAGNET : 0 } } : { closed: around.closed ? [0] : [] };
      }
      case 'servo':
      case 'motor':
      case 'fan':
      case 'pump':
      case 'relay':
      case 'coil':
      case 'light':
      case 'screen':
      case 'sound':
      case 'keypad':
      case 'knob':
        return undefined;
    }
    const { varies } = item;
    if (varies && !item.senses?.length) {
      const turned = skill === 'celsius' ? shareOfWarmth(varies.steps, around.celsius ?? 22) : shareAt(varies.steps, around.lux ?? 300);
      return { turned: Math.round(turned * 1e4) / 1e4 };
    }
    const sense: NonNullable<Felt['sense']> = {};
    for (const own of item.senses ?? []) {
      const value = around[own.id] ?? (own.id === 'touch' && around.closed !== undefined ? (around.closed ? 1 : 0) : undefined);
      if (value === undefined) continue;
      const { min, max } = senseOf(own);
      // Light, gas and the like go over many powers of ten: two digits of them are enough.
      const grain = GRAIN[own.id] ?? (own.id === 'lux' || own.id === 'gas' || own.id === 'co2' ? 10 ** (Math.floor(Math.log10(Math.max(1, value))) - 1) : 1);
      sense[own.id] = Math.max(min, Math.min(max, Math.round(Math.round(value / grain) * grain * 1e3) / 1e3));
    }
    return Object.keys(sense).length ? { sense } : undefined;
  }

  /** What the person does, and what the parts feel in the place. They have been there for a while, so that a sensor that needs to warm up is warm. */
  hands(person: AllHands): AllHands {
    this.person = person;
    const all = new Map(person);
    for (const [uid, { sense, turned, closed }] of this.readings) {
      const own = person.get(uid);
      const button = closed && [...this.crew.values()].some((w) => w.uid === uid && w.skill === 'button');
      // A finger of the person counts as well as one in the place. A magnet is only where it is.
      const together = closed && (button ? [...new Set([...(own?.closed ?? []), ...closed])] : closed);
      const next: Hands = { ...own, ...(turned !== undefined && { turned }), ...(sense && { warm: true, sense: { ...own?.sense, ...sense } }), ...(together && { closed: together }) };
      all.set(uid, next);
    }
    return all;
  }

  /** The job that this part does, when it feels something there. */
  private jobOf(uid: string): string | undefined {
    return [...this.crew].find(([, w]) => w.uid === uid)?.[0];
  }

  /** Whether the slider of this sensor moves the place. */
  pushes(uid: string, sense: SenseName): boolean {
    const job = this.jobOf(uid);
    return job !== undefined && this.model.pushes(job, sense);
  }

  /** A hand moves the slider of a sensor: the place goes along. */
  push(uid: string, sense: SenseName, value: number): void {
    const job = this.jobOf(uid);
    if (job !== undefined) this.model.push(job, sense, value);
  }

  /** The same for a part that has no numbers of its own but a resistance that goes along with the light or the warmth. */
  pushesTurn(uid: string): boolean {
    return this.pushes(uid, this.follows(uid));
  }

  pushTurn(uid: string, turned: number): void {
    const [job, w] = [...this.crew].find(([, w]) => w.uid === uid) ?? [];
    const steps = w?.item.varies?.steps;
    if (job === undefined || !steps) return;
    const sense = this.follows(uid);
    // Both ways along a slider only ever go up, so the value is found by halving.
    let [low, high] = sense === 'celsius' ? [-60, 200] : [Math.log(1e-3), Math.log(2e5)];
    for (let i = 0; i < 40; i++) {
      const mid = (low + high) / 2;
      if ((sense === 'celsius' ? shareOfWarmth(steps, mid) : shareAt(steps, Math.exp(mid))) < turned) low = mid;
      else high = mid;
    }
    this.model.push(job, sense, sense === 'celsius' ? low : Math.exp(low));
  }

  private follows(uid: string): 'celsius' | 'lux' {
    return [...this.crew.values()].some((w) => w.uid === uid && w.skill === 'celsius') ? 'celsius' : 'lux';
  }
}

/** Seconds between two looks, as for robots. */
export { LOOK };
