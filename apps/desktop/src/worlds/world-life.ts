import { limitOf, senseOf, titleOf, type Item, type SenseName } from '@coff/catalog';
import { hasContacts, isKnob, ledsOf, legsOf, type AllHands, type Bench, type Hands, type Items, type PinSource, type Project } from '@coff/project';
import { LOOK, type Felt, type Shines } from '@coff/robot';
import type { Toy, ToyFloor } from '@coff/world3d';
import { W } from '../texts-worlds.ts';
import { filled, readAnswer, WORLD_ROOM, type Answer, type Trouble } from './answer.ts';
import { openFrame, wholeProgram, type Cell, type OpenCell } from './cell.ts';

/** Looks of a circuit for one step of a world: 20 ms. */
const LOOKS = 4;
export const WORLD_STEP = LOOKS * LOOK;
/** What a world says counts so many steps later. So the circuit need not wait for it, and the same start still gives the same run on a fast and on a slow computer. */
const LATER = 3;
/** So much older is what one sees of it, in seconds. */
export const WORLD_LATE = LATER * WORLD_STEP;
/** Amperes at which a light is as bright as one wants it. */
const BRIGHT = 0.01;

/** A part of the circuit as the program of a world knows it. */
export interface WorldPart {
  uid: string;
  names: string[];
  /** Pins of a board that can be read. */
  pins: string[];
  /** What it can be given. */
  senses: string[];
}

/** Everything in a circuit that a world can read or move. */
export function worldParts(project: Project, items: Items): WorldPart[] {
  const used = new Map<string, number>();
  return project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    if (!item || item.category === 'breadboard') return [];
    const title = titleOf(item);
    // Two of the same are called one and two.
    const names = [...new Set(placed.name === undefined ? [title.tr, title.en] : [placed.name])].map((name) => {
      const count = (used.get(name) ?? 0) + 1;
      used.set(name, count);
      return count > 1 ? `${name} ${count}` : name;
    });
    return [{ uid: placed.uid, names, pins: item.kind === 'board' ? item.pins.filter((p) => p.kind !== 'ground' && p.kind !== 'supply').map((p) => p.id) : [], senses: sensesOf(item) }];
  });
}

/** Volts of a 1. */
const logicOf = (board: Item): number => limitOf(board, 'logicVolts')?.value ?? 5;

/** `turned` is a knob or a part whose resistance follows the light, `closed` a button or a contact. */
const sensesOf = (item: Item): string[] => [...(item.senses ?? []).map((s) => s.id as string), ...(isKnob(item) || (item.varies && !item.senses?.length) ? ['turned'] : []), ...(hasContacts(item) ? ['closed'] : [])];

/** Ties a running circuit to the world that a person has written for it. */
export class WorldLife {
  /** How its program is started. Tests have a way of their own. */
  static open: OpenCell = openFrame;
  floor: ToyFloor = { width: 1000, depth: 700, color: '#f4f1e8' };
  /** Every shape, by its number. Another map for another picture. */
  toys: ReadonlyMap<number, Toy> = new Map();
  /** What its parts feel. */
  readonly readings = new Map<string, Felt>();
  says: readonly string[] = [];
  /** Lines that it has written, those that are forgotten too. */
  said = 0;
  trouble: Trouble | undefined;
  /** Its `setup` is done. */
  built = false;
  private readonly code: string;
  private readonly parts: WorldPart[];
  private items: Items;
  private placed: Project['items'];
  private cell: Cell | undefined;
  private readonly answers = new Map<number, Answer>();
  private readonly listeners = new Set<() => void>();
  private clicks: number[] = [];
  private looks = 0;
  private no = 0;
  /** Something for the sensors has come that the circuit does not know yet. */
  private news = false;

  /** `before`: what is seen until the new program has built something. So a typing mistake does not take the picture away. */
  constructor(project: Project, items: Items, before?: WorldLife) {
    if (before) [this.floor, this.toys] = [before.floor, before.toys];
    this.code = project.drive!.world!.code;
    this.items = items;
    this.placed = project.items;
    this.parts = worldParts(project, items);
    this.cell = WorldLife.open(wholeProgram(this.code), (words) => this.hear(words));
    this.cell.send(JSON.stringify({ parts: this.parts }));
  }

  /** The circuit has changed. The world goes on as long as its program and the names of the parts are the same. */
  adopt(project: Project, items: Items): WorldLife {
    if (project.drive!.world!.code === this.code && JSON.stringify(worldParts(project, items)) === JSON.stringify(this.parts)) {
      [this.placed, this.items] = [project.items, items];
      return this;
    }
    this.close();
    return new WorldLife(project, items, this);
  }

  close(): void {
    this.cell?.close();
    this.cell = undefined;
  }

  /** Calls back after something has changed. Returns a function that ends it. */
  subscribe(changed: () => void): () => void {
    this.listeners.add(changed);
    return () => this.listeners.delete(changed);
  }

  click(id: number): void {
    if (this.clicks.length < 20) this.clicks.push(id);
  }

  /** The circuit may go on. Without that it waits for an answer of the program. */
  get ready(): boolean {
    if (this.trouble || !this.cell) return true;
    if (!this.built) return false;
    return this.looks < LOOKS - 1 || this.knows(this.no + 1 - LATER);
  }

  /** Whether the sensors feel something else than before. Asked once for each time. */
  get fresh(): boolean {
    const was = this.news;
    this.news = false;
    return was;
  }

  /** The circuit has gone on by one look. */
  follow(bench: Bench, shines?: Shines): boolean {
    if (this.trouble || !this.cell || ++this.looks < LOOKS) return this.fresh;
    this.looks = 0;
    this.step(this.live(bench, shines));
    return this.fresh;
  }

  /** A real board has gone on by one step. False: the program has to answer first. */
  goOn(board: PinSource): boolean {
    if (this.trouble || !this.cell || !this.built || !this.knows(this.no + 1 - LATER)) return false;
    const live = this.parts.map(({ uid, pins }) => {
      const high = logicOf(this.itemOf(uid));
      const light = board.read(uid, 'lit');
      const turn = board.turn?.(uid);
      return [uid, {
        ...(pins.length && { pins: Object.fromEntries(pins.map((pin) => { const state = board.read(uid, pin); return [pin, state?.volts ?? (state?.on ? high : 0)]; })) }),
        ...(turn !== undefined && { turn }),
        ...(light?.on && { light: light.level ?? 1 }),
      }] as const;
    });
    this.step(Object.fromEntries(live));
    return true;
  }

  private knows = (no: number): boolean => no < 1 || this.answers.has(no);
  private itemOf = (uid: string): Item => this.items.get(this.placed.find((p) => p.uid === uid)!.item)!;

  private step(live: Record<string, unknown>): void {
    const no = ++this.no;
    this.cell!.send(JSON.stringify({ no, time: Math.round(no * WORLD_STEP * 1e6) / 1e6, seconds: WORLD_STEP, live, clicks: this.clicks }));
    this.clicks = [];
    const answer = this.answers.get(no - LATER);
    this.answers.delete(no - LATER);
    if (answer) this.take(answer);
  }

  /** What the circuit does right now. */
  private live(bench: Bench, shines: Shines | undefined): Record<string, unknown> {
    const neat = (v: number) => Math.round(v * 1e3) / 1e3;
    return Object.fromEntries(
      this.parts.map(({ uid, pins }) => {
        const item = this.itemOf(uid);
        const ground = pins.length ? item.pins.find((p) => p.kind === 'ground')?.id : undefined;
        const turn = item.works ? bench.turn(uid) : undefined;
        const shown = typeof turn?.shows === 'number' ? turn.shows : turn?.turn;
        const amps = Math.max(0, ...ledsOf(item).flatMap((pair) => legsOf(item, pair).map((leg) => bench.glow(uid, leg) ?? 0)));
        const light = shines?.(uid)?.level ?? Math.min(1, Math.sqrt(amps / BRIGHT));
        return [uid, {
          ...(ground !== undefined && { pins: Object.fromEntries(pins.map((pin) => [pin, neat(bench.mean(uid, pin, ground, logicOf(item)) ?? 0)])) }),
          ...(shown !== undefined && { turn: neat(shown) }),
          ...(turn?.perMinute !== undefined && { speed: neat(turn.perMinute) }),
          ...(light > 0 && { light: neat(light) }),
        }];
      }),
    );
  }

  private hear(words: string): void {
    if (this.trouble || !this.cell) return;
    const answer = readAnswer(words);
    if ('text' in answer) this.stop(answer);
    else if (!this.built) {
      if (answer.no !== 0) return this.stop({ text: W.broken });
      this.toys = new Map();
      this.take(answer);
      if (!this.trouble) this.built = true;
    } else if (answer.no > this.no || answer.no <= Math.max(0, this.no - LATER) || this.answers.has(answer.no)) return this.stop({ text: W.broken });
    else this.answers.set(answer.no, answer);
    this.tell();
  }

  /** Lets what the program has said come true. */
  private take({ floor, toys, gone, senses, says }: Answer): void {
    if (floor) this.floor = floor;
    if (toys.length || gone.length) {
      const all = new Map(this.toys);
      for (const id of gone) all.delete(id);
      for (const toy of toys) all.set(toy.id, toy);
      if (all.size > WORLD_ROOM.toys) return this.stop({ text: filled(W.many, [String(WORLD_ROOM.toys)]) });
      this.toys = all;
    }
    this.said += says.length;
    if (says.length) this.says = [...this.says, ...says].slice(-WORLD_ROOM.lines);
    for (const [uid, sense, value] of senses) this.give(uid, sense, value);
    this.tell();
  }

  private give(uid: string, sense: string, value: number): void {
    const part = this.parts.find((p) => p.uid === uid);
    if (!part?.senses.includes(sense)) return;
    const before = this.readings.get(uid);
    let next: Felt;
    if (sense === 'turned') next = { ...before, turned: Math.max(0, Math.min(1, value)) };
    else if (sense === 'closed') next = { ...before, closed: value ? [0] : [] };
    else {
      const { min, max } = senseOf(this.itemOf(uid).senses!.find((s) => s.id === sense)!);
      // Finer steps would only keep the circuit busy.
      next = { ...before, sense: { ...before?.sense, [sense as SenseName]: Math.max(min, Math.min(max, Math.round(value * 1e3) / 1e3)) } };
    }
    if (JSON.stringify(next) === JSON.stringify(before)) return;
    this.readings.set(uid, next);
    this.news = true;
  }

  /** What the person does, and what the parts feel in this world. */
  hands(person: AllHands): AllHands {
    const all = new Map(person);
    for (const [uid, { sense, turned, closed }] of this.readings) {
      const own = person.get(uid);
      // A finger of the person counts as well as one in the world.
      const next: Hands = { ...own, ...(turned !== undefined && { turned }), ...(sense && { sense: { ...own?.sense, ...sense } }), ...(closed && { closed: [...new Set([...(own?.closed ?? []), ...closed])] }) };
      all.set(uid, next);
    }
    return all;
  }

  private stop(trouble: Trouble): void {
    this.trouble = trouble;
    this.close();
  }

  private tell(): void {
    for (const changed of this.listeners) changed();
  }
}
