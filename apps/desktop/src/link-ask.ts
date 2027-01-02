import type { RunDone, RunJob } from '@coff/assistant';
import type { Lang, Text } from '@coff/catalog';
import { beside, JOB, looseWires, tellLoose, tellPin, tellSim, watch, type Beside, type Loose, type Watched } from './link-look.ts';
import { link, type LinkSource } from './link.ts';

/** Only who compares needs the simulation of the assistant. */
const aside = async (job: RunJob, signal: AbortSignal): Promise<RunDone> => (await import('./assistant/run-aside.ts')).runAside(job, signal);

/** Seconds of watching when nobody says how long. */
export const SECONDS = 5;
/** The program of the real board has been running for a while. The one in the simulation gets this much to start. */
const START = 2;

/** The drawing that the real board feeds. Null without a board, or while nobody knows which board on the desk is meant. */
let fed: LinkSource | null = null;
export const feeds = (source: LinkSource | null): void => void (fed = source);

export interface Looked {
  seconds: number;
  rows: Watched[];
  loose: Loose[];
  /** Pin by pin beside the simulation, where somebody asked for that. */
  beside?: Beside[];
  /** Why the simulation could not run. */
  trouble?: string;
}

const signalOf = (signal: AbortSignal | undefined): AbortSignal => signal ?? new AbortController().signal;

/** Watches the real board, and lets the program on the desk run in the simulation for as long. */
export async function lookAt(source: LinkSource, { seconds = SECONDS, compare = false, lang, signal, run = aside }: { seconds?: number; compare?: boolean; lang: Lang; signal?: AbortSignal; run?: typeof aside }): Promise<Looked> {
  const rows = await watch(source, (then) => link.listen(then), seconds, signal);
  const looked: Looked = { seconds, rows, loose: looseWires(source, rows) };
  if (!compare || !rows.length || signal?.aborted) return looked;
  const { project, items, uid } = source.desk;
  const job: RunJob = { project, items: [...items.values()], lang, steps: [{ run: START }], seconds, measure: rows.map((r) => `${uid}.${r.pin}`) };
  try {
    const { measured } = await run(job, signalOf(signal));
    return { ...looked, beside: beside(rows, new Map(measured.map((m, i) => [rows[i]!.pin, m])), source.logic, seconds) };
  } catch (e) {
    return { ...looked, trouble: (e as Error).message };
  }
}

/** Letters of the terminal that go along, from its end. */
const WRITTEN = 1500;

const line = (tr: string, en: string): Text => ({ tr, en });

/** What the assistant reads about the real board. Nothing goes to the board. */
export async function tellBoard({ seconds, compare }: { seconds: number; compare: boolean }, lang: Lang, signal: AbortSignal): Promise<{ text: string; line: Text }> {
  const open = link.phase === 'waiting' || link.phase === 'on';
  if (!open) return { text: 'No real board is connected. The person connects one in the menu Tools > Connect your board, in Turkish Araçlar > Kartını bağla. The window there shows the steps.', line: line('Bağlı bir kart bulamadı', 'Found no connected board') };
  const source = fed;
  if (link.phase !== 'on' || !source) {
    const why = link.phase !== 'on' ? 'A port is open, but the board does not tell about its pins. Its program may lack the lines of CoffLink; the window "Connect your board" shows them.' : 'A real board is connected, but it is not clear which board on the desk it is. The person chooses that in the panel under the drawing.';
    return { text: [why, ...written()].join('\n'), line: line('Karta baktı, pinlerini göremedi', 'Looked at the board and could not see its pins') };
  }
  const looked = await lookAt(source, { seconds, compare, lang, signal });
  return { text: [...tell(looked, lang), ...written()].join('\n'), line: line(`Gerçek kartına ${seconds} saniye baktı`, `Watched your real board for ${seconds} ${seconds === 1 ? 'second' : 'seconds'}`) };
}

function tell({ seconds, rows, loose, beside: both, trouble }: Looked, lang: Lang): string[] {
  const { hello } = link.board;
  const lines = [`Measured on the real board${hello?.board ? ` (${hello.board})` : ''} during ${seconds} s. Changes quicker than about a tenth of a second are not seen.`];
  if (link.silent) lines.push('The board has not said anything for a while: its program may be stuck or waiting in a long delay. These are its last values.');
  if (!rows.length) lines.push('It tells about no pin that has something on it in the drawing.');
  const sims = new Map(both?.map((b) => [b.pin, b]));
  for (const row of rows) {
    const other = sims.get(row.pin);
    const sim = other && tellSim(other, lang);
    const verdict = other?.same === undefined ? '' : other.same ? ', the same' : ', DIFFERENT';
    lines.push(`- ${row.label} (${JOB[row.does][lang]}): ${tellPin(row, lang)}${sim === undefined ? '' : `; in the simulation ${sim}${verdict}`}`);
  }
  if (both) lines.push('The simulation ran the program on the desk, which may not be the one on the board. Inputs differ when a real knob, button or sensor does not stand like the drawn one.');
  if (trouble) lines.push(`The simulation beside it could not run: ${trouble}`);
  for (const l of loose) lines.push(`- FAULT: ${tellLoose(l)[lang]}`);
  return lines;
}

/** What the program of the board wrote, as data. */
function written(): string[] {
  const text = link.board.text.trim();
  return text && !link.air ? ['', 'Written by the program of the real board:', '```', text.length > WRITTEN ? `…${text.slice(-WRITTEN)}` : text, '```'] : [];
}
