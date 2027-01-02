import { itemLights, type Item, type Lang, type Text } from '@coff/catalog';
import { abreast, Called, checkProject, cut, lightKeys, litFrom, toVcd, voltsAt, waveOf, type Check, type End, type Hands, type Items, type Picture, type Project, type Solved } from '@coff/project';
import { asText, FastLines, lampsOn, lightsInFields, shownOn, Tap, Trial } from '@coff/sketch';
import type { Dots } from './png.ts';
import { readSteps } from './steps.ts';
import { glanceAt, tellFindings, tellReport } from './tell.ts';
import { Wrong } from './wrong.ts';

/** Brightness from which on people see a light. */
const LIT_LEVEL = 0.01;

/** A circuit with everything that is needed to work it out. */
export interface Opened {
  project: Project;
  items: Items;
  /** What the circuit has to do, if somebody wrote it down. */
  check?: Check[] | undefined;
  /** What the attributes of a project of Wokwi say about the world around the parts, by uid. */
  hands?: Readonly<Record<string, Hands>> | undefined;
}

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
  /** `digits`: what digits made of bars say. `rows`: the picture on a field of lights. */
  screens: { part: string; lines?: string[]; size?: string; digits?: string; rows?: string[] }[];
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
  /** What is good to know although it is no mistake. */
  facts: string[];
  steps: { name: string; problems: string[] }[];
  /** `chip`: the log of a chip that somebody wrote, not the serial port of a board. */
  printed: { board: string; text: string; chip?: true }[];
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
  /** Milliseconds of real time. */
  patience?: number;
  /** Compares what a display shows with the file that a step names, and says what is wrong with it. */
  looks?: (picture: Picture | undefined, file: string) => string | undefined;
  /** Somebody wants the recording, with the bits of the fast lines. */
  records?: boolean;
}

export interface Done extends Report {
  trial: Trial;
  called: Called;
  /** The measured pins as a recording for a logic analyser. */
  vcd: () => string;
}

/** Messages of fast lines that a recording holds. */
const RECORDED = 50_000;
const round = (n: number, places = 4): number => Number(n.toPrecision(places));
/** Thousandths are enough. What is left of nothing after a calculation is nothing. */
const fine = (n: number): number => Math.round(n * 1000) / 1000 + 0;

/** Lets a circuit work and tells what happened. */
export function work({ project, items, check, hands }: Opened, { lang, seconds, steps: raw = check, send, measure = [], patience = 60_000, looks, records }: Work): Done {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const called = new Called(project, items, lang);
  const { steps, wrong } = raw === undefined ? { steps: [], wrong: [] } : readSteps(raw, called, lang);
  const ends = measure.map((name): End => {
    const end = called.end(name);
    if (!end) wrong.push(t(`devrede "${name}" yok. Olanlar: ${called.others(name)}`, `the circuit has no "${name}". There is: ${called.others(name)}`));
    return end ?? ['', ''];
  });
  if (!looks && steps.some((s) => Object.keys(s.looks).length)) wrong.push('"looks" only works on the command line');
  if (wrong.length) throw new Wrong(wrong.join('\n'));

  const began = performance.now();
  const trial = new Trial({ project, check: steps.map((s) => s.check) }, items, lang, { patience, hands, measured: ends });
  const { rig } = trial;
  if (send !== undefined) {
    // The boards have no program before the power is on, and nobody would read it.
    trial.hold({});
    for (const c of rig.controllers) c.send(send);
  }
  // Everything a step complains about belongs to the step, the rest to nobody.
  const told: Report['steps'] = [];
  let known = trial.problems.length;
  const problems = [...trial.problems];
  const fails = (words: string[], name: string) => words.map((w) => (w.startsWith(`${name}: `) ? w.slice(name.length + 2) : w));
  steps.forEach((step, i) => {
    if (trial.late) return;
    const name = step.name ?? `${t('adım', 'step')} ${i + 1}`;
    trial.check(step.check, name);
    for (const [part, file] of Object.entries(step.looks)) {
      const other = looks?.(rig.wiring.picture(called.part(part)!), file);
      if (other !== undefined) trial.problems.push(`${name}: ${part}: ${other}`);
    }
    told.push({ name, problems: fails(trial.problems.slice(known), name) });
    known = trial.problems.length;
  });

  const last = seconds ?? (steps.length ? 0 : 1);
  const trace = ends.length ? rig.bench.record(ends) : undefined;
  const from = rig.bench.time;
  const tap = records && trace ? (rig.wiring.tap = new Tap(RECORDED)) : undefined;
  const seen = trial.run(last);
  rig.bench.stopRecording();
  problems.push(...trial.problems.slice(known));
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
    facts: trial.facts,
    steps: told,
    printed: [...rig.controllers.map((c) => ({ board: called.name(c.uid), text: c.text })), ...[...rig.wiring.chips()].flatMap((c) => (c.log.length ? [{ board: called.name(c.site.uid), text: c.log.map((l) => `${l.text}\n`).join(''), chip: true as const }] : []))],
    sight: look(trial, called, seen, project, items),
    measured,
    trial,
    called,
    vcd: () => {
      if (!trace) return '';
      const { bench, controllers } = rig;
      const fast = new FastLines(() => ({ bench, high: (uid) => controllers.find((c) => c.uid === uid)?.board.chip.volts }));
      const { moments, reads } = abreast(ends.map((end, i) => {
        const read = (k: number): number => trace.volts(i, k);
        const over = tap?.messages.length ? fast.look(tap.messages, end, from, bench.time, 0, (time) => voltsAt(trace, read, time)).over : [];
        return cut(trace, read, from, bench.time, over);
      }));
      return toVcd(moments, reads.map((read, i) => ({ name: measure[i]!, read })), from, bench.time);
    },
  };
}

function look(trial: Trial, called: Called, seen: Solved, project: Opened['project'], items: Opened['items']): Sight {
  const { bench, wiring } = trial.rig;
  const sight: Sight = { lights: [], dark: [], screens: [], sounds: [], motors: [] };
  if (!seen.settled || seen.short) return sight;
  for (const placed of project.items) {
    const { uid, props } = placed;
    const item = items.get(placed.item)!;
    const part = called.name(uid);
    const device = wiring.device(uid);

    // Nobody reads a display light by light.
    const field = shownOn(trial.rig, placed, item, seen);
    const inField: ReadonlySet<string> = field?.rows || (field?.digits?.length ?? 0) > 1 ? lightsInFields(item, props) : new Set();
    if (field?.digits) sight.screens.push({ part, digits: asText(field) });
    if (field?.rows) sight.screens.push({ part, rows: field.rows });

    const pairs = lightKeys(item);
    for (const pair of pairs) {
      const pin = pair.find((p) => seen.light(uid, p) !== undefined);
      if (pin === undefined || inField.has(pin.replace(/:[RGB]$/, ''))) continue;
      const amps = seen.light(uid, pin)!;
      if (amps > litFrom(item)) sight.lights.push({ part, ...(pairs.length > 1 && { light: pin }), milliamps: round(amps * 1000, 3) });
      else sight.dark.push(pairs.length > 1 ? `${part}.${pin}` : part);
    }
    const names = new Set(itemLights(item, props).flatMap((l) => (l.signal?.startsWith('light:') && !inField.has(l.signal.slice(6)) ? [l.signal.slice(6)] : [])));
    let dark = 0;
    for (const light of names) {
      const glow = device?.light(light);
      if (glow && glow.level > LIT_LEVEL) sight.lights.push({ part, light, ...(glow.color !== undefined && { color: `#${glow.color.toString(16).padStart(6, '0')}` }) });
      else if (glow) dark++;
    }
    if (!pairs.length) for (const [light, on] of lampsOn(trial.rig, placed, item, seen)) if (on) sight.lights.push({ part, light });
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

/** A run as plain data, so that it can be handed to a worker. */
export interface RunJob extends Omit<Opened, 'items'>, Pick<Work, 'lang' | 'patience'> {
  items: Item[];
  seconds?: unknown;
  steps?: unknown;
  send?: unknown;
  measure?: unknown;
}

export interface RunDone {
  good: boolean;
  /** Seconds that went by in the circuit. */
  seconds: number;
  /** Everything that happened, in words. */
  text: string;
  /** What meets the eye first, in a few words. */
  sees?: Text | undefined;
  /** What the first displays show. */
  displays: Dots[];
  /** The pins that somebody asked for, in that order. */
  measured: Measured[];
}

/** Seconds that a circuit may run for an assistant. */
const LONGEST = 120;

/** Whether a run tries what the circuit promises: when nobody says what else to do. */
export const triesPromises = ({ seconds, steps }: Pick<RunJob, 'seconds' | 'steps'>): boolean => seconds === undefined && steps === undefined;

/** Runs a circuit for an assistant. Plain data goes in and comes out. */
export function runCircuit({ project, items: list, check, hands, lang, seconds, steps, send, measure, patience }: RunJob): RunDone {
  if (seconds !== undefined && !(typeof seconds === 'number' && seconds >= 0 && seconds <= LONGEST)) throw new Wrong(`"seconds" goes from 0 to ${LONGEST}`);
  const items = new Map(list.map((i) => [i.id, i]));
  const done = work({ project, items, check, hands }, { lang, seconds, steps: steps ?? (seconds === undefined ? check : []), send: send as string | undefined, measure: measure as string[] | undefined, ...(patience !== undefined && { patience }) });
  const wrong = tellFindings(checkProject(project, items).filter((f) => f.level !== 'info'), lang);
  const displays = project.items.flatMap((p) => done.trial.rig.wiring.picture(p.uid) ?? []).slice(0, 4);
  return {
    good: done.good && !wrong.length,
    seconds: done.seconds,
    text: [tellReport(done, lang), ...(wrong.length ? ['', ...wrong] : [])].join('\n'),
    sees: glanceAt(done.sight),
    displays: displays.map(({ width, height, pixels }) => ({ width, height, pixels })),
    measured: done.measured,
  };
}
