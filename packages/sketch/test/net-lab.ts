import { Bench, type Hands, type Placed } from '@coff/project';
import { expect } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, fromBytes, Rig, type Built, type Language, type Question } from '../src/index.ts';

export const ESP32 = 'espressif/esp32-devkitc-v4';
export const ESP8266 = 'nodemcu/devkit-v1';
export const PICO_W = 'raspberry-pi/pico-w';
export const R4 = 'arduino/uno-r4-wifi';
export const ROUTER = 'generic/wifi-router';

/** A thing on the desk: what it is, where it stands in millimetres, its settings or its program. */
export interface Thing {
  item: string;
  at?: [number, number];
  props?: Placed['props'];
  source?: string;
  language?: Language;
  /** More files of its project. */
  files?: { name: string; text: string }[];
}

/** Boards and access points on a desk. */
export class Lab {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  constructor(things: Record<string, Thing>) {
    const { project, items } = desk(Object.fromEntries(Object.entries(things).map(([uid, t]) => [uid, t.props ? [t.item, t.props] : t.item])), []);
    for (const p of project.items) p.at = things[p.uid]!.at ?? [0, 0];
    const programs = new Map<string, NonNullable<Built['program']>>();
    for (const [uid, t] of Object.entries(things)) {
      if (t.source === undefined) continue;
      const built = build(t.source, items.get(t.item)!, t.language, t.files ? { files: t.files } : {});
      expect(built.problem?.text.en, uid).toBeUndefined();
      programs.set(uid, built.program!);
    }
    this.rig = new Rig(new Bench(project, items), programs);
  }
  get net() {
    return this.rig.net;
  }
  get now() {
    return this.rig.bench.time;
  }
  run(seconds: number, fine = true): this {
    for (let left = seconds; left > 1e-9; left -= 0.05) this.rig.run(Math.min(0.05, left));
    if (fine) for (const c of this.rig.controllers) expect(c.problem?.text.en, c.uid).toBeUndefined();
    return this;
  }
  board(uid = 'u') {
    return this.rig.controllers.find((c) => c.uid === uid)!;
  }
  lines(uid = 'u') {
    return this.board(uid)
      .text.replace(/>>> $/, '')
      .trimEnd()
      .split(/\r?\n/);
  }
  notes(uid = 'u') {
    return [...this.board(uid).notes.values()].map((n) => n.text.en).join('\n');
  }
  turkish(uid = 'u') {
    return [...this.board(uid).notes.values()].map((n) => n.text.tr).join('\n');
  }
  /** What a person does to a part. */
  sense(uid: string, sense: Record<string, number>): this {
    this.hands.set(uid, { sense: { ...this.hands.get(uid)?.sense, ...sense } });
    this.rig.bench.setHands(new Map(this.hands));
    return this;
  }
  /** Puts something somewhere else, while everything goes on. */
  move(uid: string, at: [number, number], props?: Placed['props']): this {
    const { project, items, time } = this.rig.bench;
    const next = { ...project, items: project.items.map((p) => (p.uid === uid ? { ...p, at, ...(props ? { props } : {}) } : p)) };
    const bench = new Bench(next, items, this.hands, this.rig.bench);
    this.rig.move(bench);
    expect(this.rig.bench.time).toBe(time);
    return this;
  }
  /** The phone asks for a page and waits. */
  ask(address: string, more: Partial<Question> = {}) {
    const x = this.net.ask(this.net.phone, { address, ...more }, this.now);
    for (let i = 0; i < 200 && !x.look(this.now).done; i++) this.run(0.05);
    return { trouble: x.trouble, status: x.reader.status, body: fromBytes(x.reader.body), header: (name: string) => x.reader.header(name) };
  }
}
