import { itemLights, type Lang } from '@coff/catalog';
import { Called, isPulse, ledsOf, legsOf, toVcd, waveOf, type Check, type End, type Picture, type Solved } from '@coff/project';
import { Trial } from '@coff/sketch';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { Wrong, type Opened } from './open.ts';
import { differs, fromPng, toPng } from './png.ts';
import { readSteps, type Step } from './steps.ts';

/** Amperes and brightness from which on people see a light. */
const [LIT_AMPS, LIT_LEVEL] = [2e-4, 0.01];
/** Percent of the dots of a picture that may differ from the one on the disk. */
const ALIKE = 0.5;

export interface Measured {
  at: string;
  volts?: number | undefined;
  milliamps: number;
  /** Lowest and highest volts, and how often it goes up and down, for what does not stand still. */
  least?: number;
  most?: number;
  hertz?: number;
}

/** What somebody in front of the circuit would see and hear. */
export interface Sight {
  lights: { part: string; light?: string; color?: string; milliamps?: number }[];
  /** Lights that are dark. */
  dark: string[];
  screens: { part: string; lines?: string[]; size?: string }[];
  sounds: { part: string; hertz: number }[];
  motors: { part: string; degrees?: number; rpm?: number }[];
}

export interface Report {
  good: boolean;
  /** Stopped because working it out took too long. */
  late: boolean;
  /** Seconds that went by in the circuit, and on the computer. */
  seconds: number;
  took: number;
  /** What went wrong outside of the steps. */
  problems: string[];
  steps: { name: string; problems: string[] }[];
  printed: { board: string; text: string }[];
  sight: Sight;
  measured: Measured[];
}

export interface Work {
  lang: Lang;
  /** Seconds after the last step, or the whole time without steps. */
  seconds?: number | undefined;
  steps?: unknown;
  /** Typed into the serial window at the start. */
  send?: string | undefined;
  /** Pins to look at, such as `uno.D9`. */
  measure?: readonly string[] | undefined;
  /** File for a recording of these pins. */
  vcd?: string | undefined;
  /** Milliseconds of real time. */
  patience?: number;
  /** Folder of the pictures that steps name, and whether to write them anew. */
  folder?: string;
  update?: boolean | undefined;
}

export interface Done extends Report {
  trial: Trial;
  called: Called;
}

const round = (n: number, places = 4): number => Number(n.toPrecision(places));
/** Thousandths are enough. What is left of nothing after a calculation is nothing. */
const fine = (n: number): number => Math.round(n * 1000) / 1000 + 0;

/** Lets a circuit work and tells what happened. */
export function work({ project, items, check }: Opened, { lang, seconds, steps: raw = check, send, measure = [], vcd, patience = 60_000, folder = '.', update }: Work): Done {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const called = new Called(project, items, lang);
  const { steps, wrong } = raw === undefined ? { steps: [], wrong: [] } : readSteps(raw, called, lang);
  const ends = measure.map((name): End => {
    const end = called.end(name);
    if (!end) wrong.push(t(`devrede "${name}" yok. Olanlar: ${called.others(name)}`, `the circuit has no "${name}". There is: ${called.others(name)}`));
    return end ?? ['', ''];
  });
  if (vcd !== undefined && !ends.length) wrong.push(t('kayıt için en az bir pin adı gerekiyor', 'a recording needs the name of a pin at least'));
  if (wrong.length) throw new Wrong(wrong.join('\n'));

  const began = performance.now();
  const trial = new Trial({ project }, items, lang, { patience });
  const { rig } = trial;
  if (send !== undefined) for (const c of rig.controllers) c.send(send);
  // Everything a step complains about belongs to the step, the rest to nobody.
  const told: Report['steps'] = [];
  let known = trial.problems.length;
  const problems = [...trial.problems];
  const fails = (words: string[], name: string) => words.map((w) => (w.startsWith(`${name}: `) ? w.slice(name.length + 2) : w));
  steps.forEach((step, i) => {
    if (trial.late) return;
    const name = step.name ?? `${t('adım', 'step')} ${i + 1}`;
    trial.check(step.check, name);
    for (const [part, file] of Object.entries(step.looks)) compare(trial, called, part, resolve(folder, file), name, !!update, lang);
    told.push({ name, problems: fails(trial.problems.slice(known), name) });
    known = trial.problems.length;
  });

  const last = seconds ?? (steps.length ? 0 : 1);
  const trace = ends.length ? rig.bench.record(ends) : undefined;
  const from = rig.bench.time;
  const seen = trial.run(last);
  rig.bench.stopRecording();
  problems.push(...trial.problems.slice(known));
  if (trace && vcd !== undefined) {
    mkdirSync(dirname(resolve(vcd)), { recursive: true });
    writeFileSync(vcd, toVcd(trace, ends.map((_, i) => ({ name: measure[i]!, read: (k) => trace.volts(i, k) })), from, rig.bench.time));
  }
  const measured = ends.map(([uid, pin], i): Measured => {
    const wave = trace && last > 0 ? waveOf(trace, (k) => trace.volts(i, k), from, rig.bench.time) : undefined;
    const volts = seen.volts(uid, pin);
    return {
      at: measure[i]!,
      volts: volts === undefined ? undefined : fine(volts),
      milliamps: fine(seen.amps(uid, pin) * 1000),
      ...(wave && wave.high - wave.low > 0.05 && { least: fine(wave.low), most: fine(wave.high), ...(wave.hertz !== undefined && { hertz: round(wave.hertz) }) }),
    };
  });
  return {
    good: !problems.length && told.every((s) => !s.problems.length) && told.length === steps.length,
    late: trial.late,
    seconds: round(rig.bench.time),
    took: round((performance.now() - began) / 1000, 3),
    problems,
    steps: told,
    printed: rig.controllers.map((c) => ({ board: called.name(c.uid), text: c.text })),
    sight: look(trial, called, seen, project, items),
    measured,
    trial,
    called,
  };
}

/** The picture on a display next to the one it should be. The first time, or with `update`, it is written instead. */
function compare(trial: Trial, called: Called, part: string, file: string, step: string, update: boolean, lang: Lang): void {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const bad = (what: string) => trial.problems.push(`${step}: ${part}: ${what}`);
  const picture = trial.rig.wiring.picture(called.part(part)!);
  if (!picture) return void bad(t('bir şey göstermiyor', 'shows nothing'));
  if (update) {
    mkdirSync(dirname(file), { recursive: true });
    return writeFileSync(file, toPng(picture));
  }
  if (!existsSync(file)) return void bad(t(`${file} yok. "--update" onu yazar`, `there is no ${file}. "--update" writes it`));
  const wanted = fromPng(readFileSync(file));
  if (!wanted) return void bad(t(`${file} okunamıyor. 8 bitlik, renkli bir PNG olmalı`, `cannot read ${file}. It has to be a PNG with 8 bits for each color`));
  const share = differs(picture, wanted);
  if (share === undefined) bad(t(`${picture.width}×${picture.height} nokta gösteriyor, ${file} ise ${wanted.width}×${wanted.height}`, `shows ${picture.width}×${picture.height} dots, ${file} has ${wanted.width}×${wanted.height}`));
  else if (share > ALIKE) bad(t(`noktaların yüzde ${round(share, 2)} kadarı ${file} dosyasından farklı`, `${round(share, 2)}% of the dots differ from ${file}`));
}

function look(trial: Trial, called: Called, seen: Solved, project: Opened['project'], items: Opened['items']): Sight {
  const { bench, wiring, controllers } = trial.rig;
  const sight: Sight = { lights: [], dark: [], screens: [], sounds: [], motors: [] };
  if (!seen.settled || seen.short) return sight;
  for (const { uid, item: id, props } of project.items) {
    const item = items.get(id)!;
    const part = called.name(uid);
    const device = wiring.device(uid);

    const pairs = ledsOf(item);
    for (const pair of pairs) {
      const pin = legsOf(item, pair).find((p) => seen.light(uid, p) !== undefined);
      if (pin === undefined) continue;
      const amps = seen.light(uid, pin)!;
      if (amps > LIT_AMPS) sight.lights.push({ part, ...(pairs.length > 1 && { light: pin }), milliamps: round(amps * 1000, 3) });
      else sight.dark.push(pairs.length > 1 ? `${part}.${pin}` : part);
    }
    const hands = controllers.find((c) => c.uid === uid)?.hands;
    const names = new Set(itemLights(item, props).flatMap((l) => (l.signal && l.signal !== 'power' && l.signal !== 'lit' ? [l.signal] : [])));
    let dark = 0;
    for (const signal of names) {
      const cut = signal.indexOf(':');
      const [kind, light] = [signal.slice(0, cut), signal.slice(cut + 1)];
      if (kind === 'light') {
        const glow = device?.light(light);
        if (glow && glow.level > LIT_LEVEL) sight.lights.push({ part, light, ...(glow.color !== undefined && { color: `#${glow.color.toString(16).padStart(6, '0')}` }) });
        else if (glow) dark++;
      } else if (hands) {
        const hand = hands.get(light);
        const level = isPulse(hand) ? hand.duty : hand === 'high' ? 1 : hand === 'low' ? 0 : undefined;
        if (level !== undefined && (kind === 'pin-low' ? 1 - level : level) > LIT_LEVEL) sight.lights.push({ part, light });
      }
    }
    if (dark) sight.dark.push(dark === names.size ? part : `${part} (${dark})`);

    const picture = wiring.picture(uid);
    const lines = device?.written();
    if (picture || lines) sight.screens.push({ part, ...(lines && { lines: lines.map((l) => l.trimEnd()) }), ...(picture && { size: `${picture.width}×${picture.height}` }) });
    const hertz = bench.sound(uid)?.hertz;
    if (hertz !== undefined) sight.sounds.push({ part, hertz: Math.round(hertz) });
    const turn = bench.turn(uid);
    if (turn) sight.motors.push({ part, ...(turn.shows !== undefined && { degrees: round(turn.shows) }), ...(turn.perMinute !== undefined && { rpm: round(turn.perMinute) }) });
  }
  return sight;
}

/** What a display shows as a file: in steps of whole dots, so that a small one can be seen. */
export function pictureOf(picture: Picture): Buffer {
  return toPng(picture, Math.max(1, Math.min(8, Math.floor(512 / Math.max(picture.width, picture.height)))));
}

export type { Check, Step };
