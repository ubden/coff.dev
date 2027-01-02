import type { Measured } from '@coff/assistant';
import type { Lang, Text } from '@coff/catalog';
import { buildNets } from '@coff/project';
import { SERVO_TURN, type LinkSource } from './link.ts';

/** What a pin of the real board did while somebody watched it. Volts where the board tells them, else 0 and 1 for low and high. */
export interface Watched {
  pin: string;
  label: string;
  /** `read`: an input, or a pin of a board that only tells what it reads. `up`: an input with the resistor of the chip. */
  does: 'out' | 'pulses' | 'servo' | 'volts' | 'up' | 'read';
  /** Pulses: the share of the time that is high. Servo: microseconds. */
  least: number;
  most: number;
  now: number;
}

const DOES: Record<string, Watched['does']> = { O: 'out', o: 'out', P: 'pulses', S: 'servo', A: 'volts', V: 'volts', U: 'up', u: 'up', I: 'read', i: 'read', X: 'read', x: 'read' };
/** An output with pulses says for a moment that it is just high or low. */
const MORE: readonly Watched['does'][] = ['servo', 'pulses', 'volts', 'out', 'up', 'read'];
const LEVELS: ReadonlySet<Watched['does']> = new Set(['out', 'up', 'read']);

/** Looks at the pins with something on them as often as it is asked to. */
export class Watch {
  private readonly source: LinkSource;
  private readonly rows = new Map<string, Watched>();

  constructor(source: LinkSource) {
    this.source = source;
  }

  look(): void {
    for (const { id, label, word, state } of this.source.hung) {
      const does = DOES[word.letter];
      if (!does) continue;
      const value = does === 'pulses' ? word.value / 255 : does === 'servo' ? word.value : does === 'volts' ? state.volts : Number(state.on);
      if (value === undefined) continue;
      const before = this.rows.get(id);
      if (!before || MORE.indexOf(does) < MORE.indexOf(before.does)) {
        // analogWrite(pin, 255) is high and no pulse any more.
        const from = before && does === 'pulses' && before.does === 'out' ? before : undefined;
        this.rows.set(id, { pin: id, label, does, least: Math.min(value, from?.least ?? value), most: Math.max(value, from?.most ?? value), now: value });
        continue;
      }
      const same = before.does === does || (before.does === 'pulses' && does === 'out');
      if (same) Object.assign(before, { least: Math.min(before.least, value), most: Math.max(before.most, value), now: value });
    }
  }

  get seen(): Watched[] {
    return [...this.rows.values()];
  }
}

/** Watches the board for so many seconds. `heard` calls back whenever the board said something. */
export function watch(source: LinkSource, heard: (then: () => void) => () => void, seconds: number, signal?: AbortSignal): Promise<Watched[]> {
  const eye = new Watch(source);
  eye.look();
  const stop = heard(() => eye.look());
  return new Promise((done) => {
    const over = () => {
      clearTimeout(timer);
      stop();
      signal?.removeEventListener('abort', over);
      done(eye.seen);
    };
    const timer = setTimeout(over, seconds * 1000);
    signal?.addEventListener('abort', over, { once: true });
    if (signal?.aborted) over();
  });
}

// ---- A wire that is not where the drawing has it ----

/** A pin that the drawing ties to ground or to a supply, and that reads something else. This cannot be if the real wires are like the drawing. */
export interface Loose {
  pin: string;
  label: string;
  /** Where the drawing ties it to. */
  to: string;
  high: boolean;
}

export function looseWires(source: LinkSource, seen: readonly Watched[]): Loose[] {
  const { project, items, uid } = source.desk;
  const nets = buildNets(project, items);
  const clear = source.logic * 0.3;
  return seen.flatMap(({ pin, label, does, least, most }) => {
    if (does === 'out' || does === 'pulses' || does === 'servo') return [];
    const own = nets.of(uid, pin)?.contacts.filter((c) => c.placed.uid === uid) ?? [];
    const ground = own.find((c) => c.pin.kind === 'ground');
    const rail = own.find((c) => c.pin.kind === 'rail');
    // Both of them is a short, and the check tells about that.
    if (!ground === !rail) return [];
    const level = does !== 'volts';
    const to = (ground ?? rail)!.pin;
    const wrong = ground ? (level ? least > 0 : least > clear) : level ? most < 1 : most < clear;
    return wrong ? [{ pin, label, to: to.label ?? to.id, high: !!ground }] : [];
  });
}

// ---- Beside the simulation ----

/** `same`: undefined where nobody can tell, such as a line that is too quick to be watched from here. */
export interface Beside extends Watched {
  sim: { least: number; most: number; mean: number; hertz?: number | undefined } | undefined;
  same: boolean | undefined;
}

/** Turns a second from which on the real board does not say every change. */
const QUICK = 4;
/** A change takes this many of its turns within the time of watching, or it may just have been missed. */
const TURNS = 2;

/** What the same program does in the simulation, pin by pin. `sim`: measured there over as many seconds, by the id of the pin. */
export function beside(real: readonly Watched[], sim: ReadonlyMap<string, Measured>, logic: number, seconds: number): Beside[] {
  return real.map((row) => {
    const there = sim.get(row.pin);
    if (there?.volts === undefined) return { ...row, sim: undefined, same: undefined };
    const scale = row.does === 'volts' ? 1 : row.does === 'servo' ? SERVO_TURN / logic : 1 / logic;
    const [least, most] = [there.least ?? there.volts, there.most ?? there.volts].map((v) => v * scale) as [number, number];
    // A pin that drives a light does not reach the full voltage. The share of its pulses is the same.
    const share = (row.does === 'pulses' || row.does === 'servo') && most > least ? (there.volts * scale - least) / (most - least) : undefined;
    const mean = share === undefined ? there.volts * scale : share * (row.does === 'servo' ? SERVO_TURN : 1);
    const made = { least, most, mean, hertz: there.hertz };
    return { ...row, sim: made, same: agree(row, made, logic, seconds) };
  });
}

function agree({ does, least, most }: Watched, sim: NonNullable<Beside['sim']>, logic: number, seconds: number): boolean | undefined {
  if (!LEVELS.has(does)) {
    const slack = does === 'volts' ? Math.max(0.15, logic * 0.05) : does === 'servo' ? 60 : 0.08;
    // Of the simulation only the mean of the pulses is known, and that says nothing about a light that fades or an arm that swings.
    if (does !== 'volts' && most - least > 3 * slack) return undefined;
    const [low, high] = does === 'volts' ? [sim.least, sim.most] : [sim.mean, sim.mean];
    return low <= most + slack && high >= least - slack;
  }
  const low = sim.least < 0.35;
  const high = sim.most > 0.6;
  // Halfway is no level at all.
  if (!low && !high) return undefined;
  const [wasLow, wasHigh] = [least < 1, most > 0];
  if (wasLow === low && wasHigh === high) return true;
  // The simulation sees every change, the real board tells only what it finds when it looks.
  if (low && high && (wasLow ? low : high) && !(sim.hertz !== undefined && sim.hertz < QUICK && sim.hertz * seconds >= TURNS)) return undefined;
  return false;
}

// ---- In words ----

const t = (tr: string, en: string): Text => ({ tr, en });
export const JOB: Record<Watched['does'], Text> = {
  out: t('çıkış', 'output'),
  pulses: t('PWM çıkışı', 'PWM output'),
  servo: t('servo', 'servo'),
  volts: t('ölçülen gerilim', 'measured voltage'),
  up: t('giriş, iç dirençli', 'input, with pull-up'),
  read: t('okunan', 'read'),
};
export const IS = { low: t('düşük', 'low'), high: t('yüksek', 'high'), both: t('değişiyor', 'changes') };

const number = (n: number, lang: Lang, digits = 2): string => (Number(n.toFixed(digits)) + 0).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: digits });

/** What a pin did: "changes", "50%", "1.65 V". */
export function tellPin({ does, least, most }: Pick<Watched, 'does' | 'least' | 'most'>, lang: Lang): string {
  if (LEVELS.has(does)) return IS[least < 0.35 && most > 0.6 ? 'both' : most > 0.6 ? 'high' : 'low'][lang];
  const [unit, digits, near] = does === 'volts' ? [' V', 2, 0.05] : does === 'servo' ? [' µs', 0, 15] : ['', 0, 2];
  const say = (n: number) => (does === 'pulses' ? (lang === 'tr' ? `%${number(n * 100, lang, 0)}` : `${number(n * 100, lang, 0)}%`) : number(n, lang, digits));
  const apart = (most - least) * (does === 'pulses' ? 100 : 1) > near;
  return `${apart ? `${say(least)} – ${say(most)}` : say((least + most) / 2)}${unit}`;
}

/** The same for the simulation beside it. Pulses count by their mean there. */
export const tellSim = ({ does, sim }: Beside, lang: Lang): string | undefined => sim && tellPin(LEVELS.has(does) || does === 'volts' ? { does, ...sim } : { does, least: sim.mean, most: sim.mean }, lang);

export const tellLoose = ({ label, to, high }: Loose): Text =>
  high
    ? t(`${label} çizimde ${to} ucuna bağlı, ama kartın orada gerilim ölçüyor. O kablo takılı değil, gevşek ya da başka yerde.`, `${label} is tied to ${to} in the drawing, but your board measures a voltage there. That wire is missing, loose or somewhere else.`)
    : t(`${label} çizimde ${to} ucuna bağlı, ama kartın orada gerilim görmüyor. O kablo takılı değil, gevşek ya da başka yerde.`, `${label} is tied to ${to} in the drawing, but your board finds no voltage there. That wire is missing, loose or somewhere else.`);
