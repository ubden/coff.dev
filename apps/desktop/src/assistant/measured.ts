import type { Lang } from '@coff/catalog';
import { languageOf, namesOf, overloadText, type Items, type Project } from '@coff/project';
import { moreOf, sameMore } from '../program.ts';
import type { Run } from '../run.ts';

/** The last run of the desk. It stays readable after the power is off. */
let last: Run | null = null;

/** The desk tells which circuit runs. */
export const remember = (run: Run | null): void => {
  if (run) last = run;
};

/** What decides how a circuit behaves beside its programs. Its places on the desk and the names do not. */
const nature = ({ items, wires, chips }: Project): string => JSON.stringify([items.map(({ uid, item, props, feed }) => [uid, item, props, feed]), wires.map((w) => [w.from, w.to]), chips]);
const plain = (code = ''): string => code.replace(/\r\n?/g, '\n').trim();

/** Does every board run what stands on the desk now, with all of its files? */
const sameProgram = (project: Project, run: Run, items: Items): boolean =>
  project.items.every((p) => {
    const ran = run.programs.get(p.uid);
    if (!ran) return plain(p.code) === plain(run.project.items.find((i) => i.uid === p.uid)?.code);
    return plain(p.code) === plain(ran.source) && languageOf(items.get(p.item), p.language) === ran.language && sameMore(moreOf(project, p), ran.more, p);
  });

/** What the last run showed, if it was a run of this very circuit with these programs. */
export function measuredOf(project: Project, items: Items, lang: Lang): string | undefined {
  if (!last || nature(project) !== nature(last.project) || !sameProgram(project, last, items)) return undefined;
  return tellMeasured(last, items, lang);
}

/** Letters of the serial window that go along, from its end. */
const PRINTED = 1500;
/** Pins of one part. A part with more is a board or a chip, and the wires tell about those already. */
const MANY = 24;
/** Amperes below which nothing worth a word flows. */
const NOTHING = 5e-5;

/** The numbers and displays of a running circuit in words, with a heading. */
export function tellMeasured(run: Run, items: Items, lang: Lang): string {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const number = (n: number) => (Number(n.toPrecision(3)) + 0).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 3 });
  const { project, solved } = run;
  const names = namesOf(project, items, lang);
  const lines = [`## ${t('Çalışırken ölçülen', 'Measured while it ran')}`];
  if (solved.short) return [...lines, t(`Kısa devre: ${names.get(solved.short.uid)} ${solved.short.pin} ile GND arasında akımı sınırlayan bir şey yok. Elektrik kesildi.`, `Short circuit: nothing limits the current between ${names.get(solved.short.uid)} ${solved.short.pin} and GND. The power was cut.`)].join('\n');
  if (!solved.settled) return [...lines, t('Bu devrenin durağan hâli bulunamadı.', 'No steady state was found for this circuit.')].join('\n');

  lines.push(t('Hızla açılıp kapanan bir sinyalde yazan değer ortalamadır.', 'Of a signal that switches quickly this is the average.'));
  // Wires and breadboards join pins. A pin that nobody touched tells nothing.
  const touched = new Map<string, Set<string>>();
  for (const w of project.wires) for (const [uid, pin] of [w.from, w.to]) touched.set(uid, (touched.get(uid) ?? new Set()).add(pin));
  for (const placed of project.items) {
    const { uid } = placed;
    const item = items.get(placed.item);
    if (!item || item.category === 'breadboard') continue;
    const said: string[] = [];
    if (item.kind === 'board' && !run.hasPower(uid)) said.push(t('gücü yok', 'has no power'));
    // Legs in a breadboard have no wire of their own, so small parts tell about all of their pins.
    const pins = item.pins.filter((p) => touched.get(uid)?.has(p.id) || item.pins.length <= 4).slice(0, MANY);
    for (const { id, label = id } of pins) {
      const volts = solved.volts(uid, id);
      const milliamps = Math.abs(solved.amps(uid, id)) * 1000;
      if (volts !== undefined) said.push(`${label} ${number(volts)} V${milliamps > NOTHING * 1000 ? ` ${number(milliamps)} mA` : ''}`);
    }
    const words = run.device(uid)?.written();
    if (words) said.push(`${t('ekranda', 'shows')} ${JSON.stringify(words.map((l) => l.trimEnd()))}`);
    const turn = run.stands(uid);
    if (turn?.perMinute !== undefined) said.push(`${number(turn.perMinute)} ${t('tur/dk', 'turns a minute')}`);
    else if (turn?.shows !== undefined) said.push(`${number(turn.shows)}°`);
    const sound = run.sounds.get(uid)?.hertz;
    if (sound !== undefined) said.push(`${number(sound)} Hz`);
    const burnt = run.burnt.get(uid)?.overload;
    if (burnt) said.push(`${t('bozuldu', 'broke')}: ${overloadText(burnt, lang)}`);
    if (said.length) lines.push(`- ${names.get(uid)}: ${said.join('; ')}`);
  }
  for (const o of solved.overloads) lines.push(`- ${t('Sınır aşıldı', 'Too much')}, ${names.get(o.uid)}: ${overloadText(o, lang)}`);
  for (const [uid, { problem: unread }] of run.programs) {
    const board = run.controller(uid);
    const problem = unread ?? board?.problem;
    if (problem) lines.push(`- ${t(`${names.get(uid)} programı ${problem.file ? `${problem.file} dosyasının ` : ''}${problem.line}. satırında ${unread ? 'hatalı, başlamadı' : 'durdu'}`, `The program of ${names.get(uid)} ${unread ? 'has a mistake and did not start' : 'stopped'} at line ${problem.line}${problem.file ? ` of ${problem.file}` : ''}`)}: ${problem.text[lang]}`);
    const printed = board?.text.trim();
    if (printed) lines.push('', `${t('Seri ekranda', 'In the serial window')}, ${names.get(uid)}:`, '```', printed.length > PRINTED ? `…${printed.slice(-PRINTED)}` : printed, '```');
  }
  return lines.join('\n');
}
