import type { Point, SenseName, Text } from '@coff/catalog';
import type { Scene } from '@coff/project';
import { blockOf, radians, rayAt, type Block } from '../shapes.ts';
import type { Crew, Job } from './hire.ts';
import { clamp, FALL, Sky } from './physics.ts';
import { HALF, type FigureKind, type Move, type Piece, type Vec } from './pieces.ts';

/** Something that a person can set in a place. */
export interface Setting {
  id: string;
  name: Text;
  unit: string;
  min: number;
  max: number;
  step: number;
  start: number;
}

/** Something that a person can let happen. */
export interface Act {
  id: string;
  name: Text;
}

/** Somebody or something that goes around in a place. */
export interface FigureOf {
  id: string;
  name: Text;
  kind: FigureKind;
  color: string;
  at: Vec;
  turned?: number;
  /** Not there at first. */
  away?: true;
  /** Millimetres a second. */
  speed: number;
}

/** A model of an everyday place, as large as a table, as one builds it from wood and foam board. */
export interface Site {
  id: string;
  title: Text;
  /** What it is good for, and what one can do there. */
  tip: Text;
  size: Vec;
  jobs: readonly Job[];
  settings: readonly Setting[];
  acts: readonly Act[];
  figures: readonly FigureOf[];
  pieces: readonly Piece[];
  /** Degrees to the right of straight ahead from where one looks at it best. */
  from?: number;
  /** A room seen from inside: no rain falls there. */
  roofed?: true;
  make: new (site: Site, scene: Scene, crew: Crew) => Model;
}

/** What a part of the circuit does at the moment for its job. */
export interface Power {
  /** 0 to 1, and below zero for a motor that turns backwards. */
  share: number;
  /** Where a servo stands. */
  degrees?: number;
  /** Turns a minute of a shaft. */
  perMinute?: number;
  /** Newton millimetres that hold the shaft. */
  torque?: number;
  /** Which way the voltage wants to turn it, also while it stands still. */
  pushes?: number;
  /** 0xrrggbb */
  color?: number;
  /** Of a sound. */
  hertz?: number;
}
export const OFF: Power = { share: 0 };

/** Everything that could be measured at a place. A sensor takes from it what it knows. */
export type Around = Partial<Record<SenseName, number>> & {
  /** A magnet is near, or a button is held. */
  closed?: boolean;
};

/** A line of what is going on. */
export interface Fact {
  name: Text;
  value: number | Text;
  unit?: string;
  digits?: number;
}

/** A point to go to, seconds to wait, or something to do on the way. */
export type Leg = Point | number | (() => void);

export class Figure {
  readonly id: string;
  readonly name: Text;
  readonly kind: FigureKind;
  readonly color: string;
  readonly speed: number;
  x: number;
  y: number;
  z: number;
  /** Degrees to the left, 0 looks along x. */
  turned: number;
  away: boolean;
  way: Leg[] = [];
  /** When it last moved. */
  moved = -Infinity;
  private waited = 0;

  constructor(o: FigureOf) {
    [this.id, this.name, this.kind, this.color, this.speed] = [o.id, o.name, o.kind, o.color, o.speed];
    [this.x, this.y, this.z] = o.at;
    [this.turned, this.away] = [o.turned ?? 0, !!o.away];
  }

  get idle(): boolean {
    return !this.way.length;
  }

  /** Goes on its way for a moment. `free`: whether it may go to this point. */
  step(h: number, time: number, free: (x: number, y: number) => boolean): void {
    const next = this.way[0];
    if (next === undefined) return;
    if (typeof next === 'number') {
      this.waited += h;
      if (this.waited < next) return;
      this.waited = 0;
      this.way.shift();
      return;
    }
    if (typeof next === 'function') {
      this.way.shift();
      next();
      return;
    }
    const [dx, dy] = [next[0] - this.x, next[1] - this.y];
    const far = Math.hypot(dx, dy);
    const go = this.speed * h;
    if (far < 1e-6) return void this.way.shift();
    const share = Math.min(1, go / far);
    const to = [this.x + dx * share, this.y + dy * share] as const;
    // Cars drive backwards out of a garage: who has to go back keeps looking ahead.
    const way = (Math.atan2(dy, dx) * 180) / Math.PI;
    const back = this.kind === 'car' && Math.abs(turnTo(this.turned, way)) > 135;
    if (!free(...to)) return;
    this.turned += clamp(back ? turnTo(this.turned, way + 180) : turnTo(this.turned, way), -540 * h, 540 * h);
    [this.x, this.y] = to;
    this.moved = time;
    if (share === 1) this.way.shift();
  }

  get block(): Block {
    const [w, d] = HALF[this.kind];
    return blockOf({ at: [this.x, this.y], size: [2 * w, 2 * d], turned: this.turned });
  }
}

/** The shorter way from one angle to another. */
const turnTo = (from: number, to: number): number => ((((to - from + 180) % 360) + 360) % 360) - 180;

/** Seconds of one step of a place. */
export const STEP = 5e-3;
/** Seconds for which news can be read. */
const NEWS = 6;
/** So long ago somebody may have moved that a motion sensor still notices it. */
const JUST = 0.25;
/** Candela of the lamps of a model: one light, and what a relay switches. */
const CANDELA = { light: 0.6, relay: 5 } as const;

/** An everyday place that lives: the things in it are moved by a circuit, and the sensors of the circuit feel it. */
export abstract class Model {
  readonly site: Site;
  readonly sky = new Sky();
  readonly figures: readonly Figure[];
  /** Seconds since it began. */
  time = 0;
  /** Percent of what stops its motor, by job. */
  readonly loads = new Map<string, number>();
  /** What has just happened, in words. */
  news: Text | undefined;
  /** All of what happened, the last at the end. */
  readonly story: Text[] = [];
  private said = -Infinity;
  protected scene: Scene;
  protected crew: Crew;
  private powers: ReadonlyMap<string, Power> = new Map();
  private due = 0;
  private rounds = 0;
  /** What each job says when a person moves the slider of its sensor. */
  protected readonly pushers: Record<string, Partial<Record<SenseName, (value: number) => void>>> = {};
  /** Seconds after which something happens by itself, and what: one after the other. */
  protected readonly routine: readonly (readonly [after: number, act: string])[] = [];
  /** Whether anything happens here without a hand. */
  get lively(): boolean {
    return this.routine.length > 0;
  }

  constructor(site: Site, scene: Scene, crew: Crew) {
    [this.site, this.scene, this.crew] = [site, scene, crew];
    this.figures = site.figures.map((f) => new Figure(f));
    this.sky.hour = scene.set?.hour ?? site.settings.find((s) => s.id === 'hour')?.start ?? 12;
    this.sky.weather = scene.weather ?? 'clear';
    this.weigh();
  }

  /** What the scene says about the sky. */
  private weigh(): void {
    const { sky, scene } = this;
    sky.day = scene.day;
    if (this.site.settings.some((s) => s.id === 'warm')) sky.warm = this.setting('warm');
  }

  /** The person has changed the scene or the circuit while it runs. Everything stays where it is. */
  adopt(scene: Scene, crew: Crew): void {
    const before = this.scene;
    [this.scene, this.crew] = [scene, crew];
    // The clock and the clouds go on from where they are now, unless these are what has changed.
    if (scene.set?.hour !== before.set?.hour && scene.set?.hour !== undefined) this.sky.hour = scene.set.hour;
    if (scene.weather !== before.weather) this.sky.weather = scene.weather ?? 'clear';
    this.weigh();
    for (const { id } of this.site.settings) if (scene.set?.[id] !== before.set?.[id]) this.changed(id);
  }

  /** A setting is another one now. Most are only read when they are needed. */
  protected changed(_: string): void {}

  setting(id: string): number {
    const s = this.site.settings.find((x) => x.id === id);
    if (!s) throw new Error(`no setting ${id}`);
    return clamp(this.scene.set?.[id] ?? s.start, s.min, s.max);
  }

  /** Whether a part of the circuit does this job. */
  hired(job: string): boolean {
    return this.crew.has(job);
  }

  protected power(job: string): Power {
    return this.powers.get(job) ?? OFF;
  }

  /** What a part that switches, shines or blows gives for this job, 0 to 1. */
  protected on(job: string): number {
    return clamp(Math.abs(this.power(job).share));
  }

  /** Lux that the lamp of this job brings to a place so many millimetres away. */
  protected lit(job: string, away: number): number {
    const w = this.crew.get(job);
    return w ? (this.on(job) * (w.skill === 'relay' ? CANDELA.relay : CANDELA.light * (w.item.works?.as === 'ws2812' || w.item.works?.as === 'apa102' ? 10 : 1))) / (away / 1000) ** 2 : 0;
  }

  /** Percent that a microphone hears of a buzzer or a speaker in the same room. */
  protected loud(job = 'sound'): number {
    return 5 + 85 * this.on(job);
  }

  /** Tells the person what has happened. The same again only after a while. */
  protected say(tr: string, en: string): void {
    const again = this.story.at(-1)?.en === en && this.time - this.said < NEWS;
    this.said = this.time;
    if (again) return;
    this.news = { tr, en };
    this.story.push(this.news);
    if (this.story.length > 50) this.story.shift();
  }

  /** Tells why nothing happens, to a person who asked for it. What comes by itself only tries again later. */
  protected sorry(tr: string, en: string): void {
    if (!this.byItself) this.say(tr, en);
  }
  private byItself = false;

  /** The time goes on. Always in the same steps, so that the same circuit does the same again. */
  run(seconds: number, powers: ReadonlyMap<string, Power>): void {
    this.powers = powers;
    this.due += seconds;
    while (this.due > STEP - 1e-9) {
      this.due -= STEP;
      this.time += STEP;
      this.sky.step(STEP);
      if (this.scene.alone && this.routine.length) {
        const [after, act] = this.routine[this.rounds % this.routine.length]!;
        if (this.time >= this.last + after) {
          this.last = this.time;
          this.rounds++;
          this.byItself = true;
          this.act(act);
          this.byItself = false;
        }
      }
      for (const f of this.figures) if (!f.away) f.step(STEP, this.time, (x, y) => this.free(f, x, y));
      this.step(STEP);
      if (this.news && this.time - this.said > NEWS) this.news = undefined;
    }
  }
  private last = 0;

  protected abstract step(h: number): void;
  /** What there is where the part of this job sits. */
  abstract around(job: string): Around;
  abstract facts(): Fact[];
  /** What has moved of the things, by the name of the piece. */
  abstract moves(): Record<string, Move>;

  /** Whether somebody can go there. Cars and people do not run into each other, unless they already touch. */
  protected free(f: Figure, x: number, y: number): boolean {
    return !this.blocked(f, x, y, this.figures.filter((o) => o !== f && !o.away && o.kind !== 'cat').map((o) => o.block));
  }

  /** Something stands close in front of who wants to go there. */
  protected blocked(f: Figure, x: number, y: number, things: readonly Block[]): boolean {
    const far = Math.hypot(x - f.x, y - f.y);
    if (!far) return false;
    const [dx, dy] = [(x - f.x) / far, (y - f.y) / far];
    const half = HALF[f.kind][0];
    const wide = f.kind === 'car' ? [-26, 0, 26] : [0];
    return things.some((b) => wide.some((s) => {
      const hit = rayAt(b, f.x - dy * s, f.y + dx * s, dx, dy);
      return !!hit && hit.distance > half * 0.8 && hit.distance < half + 14;
    }));
  }

  figure(id: string): Figure {
    return this.figures.find((f) => f.id === id)!;
  }

  /** A hand puts somebody somewhere else. They stay there until something else makes them go. */
  put(id: string, x: number, y: number): void {
    const f = this.figures.find((o) => o.id === id);
    if (!f) return;
    const [w, d] = this.site.size;
    f.away = false;
    f.way = [];
    [f.x, f.y] = [clamp(x, -60, w + 60), clamp(y, -60, d + 60)];
    f.moved = this.time;
    this.placed(f);
  }

  /** Somebody was put down here. */
  protected placed(_: Figure): void {}

  /** Lets something happen that the place offers. */
  act(id: string): void {
    this.acts[id]?.();
  }
  protected readonly acts: Record<string, () => void> = {};

  /** Whether the slider of this sensor moves the place. */
  pushes(job: string, sense: SenseName): boolean {
    return !!this.pushers[job]?.[sense];
  }

  push(job: string, sense: SenseName, value: number): void {
    this.pushers[job]?.[sense]?.(value);
  }

  /** What is measured outside. */
  protected get outside(): Around {
    const { sky } = this;
    return { celsius: sky.celsius, humidity: sky.humidity, lux: sky.lux, uv: clamp(sky.lux / 10_000, 0, 11), loudness: 8 };
  }

  /** Somebody warm who moves in this part of the place. */
  protected motion(x1: number, y1: number, x2: number, y2: number): number {
    return this.figures.some((f) => !f.away && f.kind !== 'fish' && this.time - f.moved < JUST && f.x >= x1 && f.x <= x2 && f.y >= y1 && f.y <= y2) ? 1 : 0;
  }

  /** Centimetres to the first thing that a distance sensor at this point sees in its cone, or `most`. */
  protected ahead(at: Point, way: number, most: number, walls: readonly Block[] = []): number {
    const things = [...walls, ...this.figures.filter((f) => !f.away).map((f) => f.block)];
    let best = most;
    for (let i = -3; i <= 3; i++) {
      const a = radians(way + 4 * i);
      for (const b of things) best = Math.min(best, rayAt(b, at[0], at[1], Math.cos(a), Math.sin(a))?.distance ?? Infinity);
    }
    return Math.max(2, best / 10);
  }

  /** Puts somebody so far in front of such a sensor: what its slider does. */
  protected bring(f: Figure, at: Point, way: number, centimetres: number): void {
    const a = radians(way);
    // Whoever is brought there looks at it.
    if (f.kind !== 'car') f.turned = way + 180;
    const half = f.kind === 'car' ? HALF.car[Math.abs(Math.cos(radians(f.turned - way))) > 0.7 ? 0 : 1] : HALF[f.kind][0];
    const far = centimetres * 10 + half;
    this.put(f.id, at[0] + Math.cos(a) * far, at[1] + Math.sin(a) * far);
  }
}

/** Settings that several places have. */
export const HOUR = (start = 12): Setting => ({ id: 'hour', name: { tr: 'Saat', en: 'Time of day' }, unit: '', min: 0, max: 23.75, step: 0.25, start });
export const WARM = (start = 20): Setting => ({ id: 'warm', name: { tr: 'Dışarının sıcaklığı', en: 'Temperature outside' }, unit: '°C', min: -15, max: 40, step: 1, start });

/** Lines about how far something is open and how much there is of it. */
export const share = (tr: string, en: string, v: number): Fact => ({ name: { tr, en }, value: Math.round(100 * v), unit: '%' });
export const fact = (tr: string, en: string, value: number, unit = '', digits = 0): Fact => ({ name: { tr, en }, value, unit, digits });
export const state = (tr: string, en: string, trValue: string, enValue: string): Fact => ({ name: { tr, en }, value: { tr: trValue, en: enValue } });
export const act = (id: string, tr: string, en: string): Act => ({ id, name: { tr, en } });

/** Degrees of a servo that go by before a thing moves, and how often in a second the quickest of them opens and shuts one. */
const TIGHT = 5;
const QUICK = 10;

/** Something that goes up and down or to and fro between two ends: a door, a curtain, a flap. */
export class Leaf {
  /** 0 is shut, 1 is open. */
  at: number;
  /** Millimetres from one end to the other. */
  readonly travel: number;
  /** Kilograms that a motor has to lift when it opens. */
  readonly kg: number;
  /** Millimetres across of the drum that its rope goes around. */
  readonly drum: number;
  /** Seconds that it takes when it is only switched on and off. */
  readonly seconds: number;
  /** Degrees of a servo at which it is shut and open. */
  readonly ends: readonly [number, number];

  constructor(o: { travel: number; kg?: number; drum?: number; seconds?: number; ends?: readonly [number, number]; at?: number }) {
    [this.travel, this.kg, this.drum, this.seconds, this.ends, this.at] = [o.travel, o.kg ?? 0, o.drum ?? 20, o.seconds ?? 1.5, o.ends ?? [0, 90], o.at ?? 0];
  }

  /** `least` and `most`: how far it can shut and open, when something is in its way. Gives the load on a motor in percent. */
  step(h: number, p: Power, hired: boolean, least = 0, most = 1): number {
    if (!hired) return 0;
    if (p.degrees !== undefined) {
      // The arm of the servo takes it along. Its first and last degrees only pull the string tight.
      const [shut, open] = this.ends;
      const tight = TIGHT * Math.sign(open - shut);
      const to = clamp((p.degrees - shut - tight) / (open - shut - 2 * tight));
      this.at = clamp(this.at + clamp(to - this.at, -QUICK * h, QUICK * h), least, most);
      return 0;
    }
    if (p.perMinute !== undefined) {
      const turns = (p.perMinute * h) / 60;
      const before = this.at;
      this.at = clamp(before + (turns * Math.PI * this.drum) / this.travel, least, most);
      const push = Math.sign(p.pushes ?? p.perMinute);
      // At its end, or on something that is in the way, nothing moves any more.
      if ((push > 0 && this.at >= most) || (push < 0 && this.at <= least)) return 100;
      return push > 0 && p.torque ? clamp((100 * this.kg * FALL * (this.drum / 2)) / p.torque, 0, 100) : 0;
    }
    const to = p.share > 0.5 ? 1 : 0;
    this.at = clamp(this.at + clamp(to - this.at, -h / this.seconds, h / this.seconds), least, most);
    return 0;
  }
}
