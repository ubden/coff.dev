import { limitOf, LIMITS, type LimitName } from '@coff/catalog';
import { Circuit, isBreadboard } from './circuit.ts';
import { headsOf, languageOf } from './files.ts';
import { namesOf, seatList, standsIn } from './list.ts';
import { pinKey } from './nets.ts';
import type { Items, Project } from './project.ts';
import { checkProject, powerBudget } from './rules.ts';

type Lang = 'tr' | 'en';

/** What somebody has to know about a part to give advice. */
const TOLD: readonly LimitName[] = ['supplyVoltsMin', 'supplyVoltsMax', 'supplyMilliamps', 'supplyMilliampsPeak', 'sleepMilliamps', 'logicVolts', 'ioVoltsMax', 'ioMilliampsSafe', 'forwardVolts', 'forwardMilliampsMax'];

const WORDS = {
  tr: {
    title: 'Devrem',
    intro: "Bu, Coff.dev'de kurduğum bir elektronik devre. Yalnız bağlantılar denetlendi, devre çalıştırılmadı.",
    ran: "Bu, Coff.dev'de kurduğum bir elektronik devre. Bağlantılar denetlendi, devre benzetimde çalıştırıldı.",
    ask: 'Kısa ve sade anlat. Listede olmayan bir değer gerekiyorsa tahmin etme, bana sor.',
    parts: 'Parçalar',
    addresses: 'I2C adresi',
    nets: 'Bağlantılar',
    netsNote: 'Her satırdaki uçlar birbirine bağlı.',
    none: 'Henüz bağlantı yok.',
    seats: "Breadboard'daki yerler",
    checks: 'Denetimin bulduğu',
    clean: 'Bir sorun bulunmadı.',
    danger: 'Tehlike',
    caution: 'Dikkat',
    info: 'Bilgi',
    power: 'Besleme',
    draws: (now: string, peak: string | undefined, max: string | undefined) => `bağlı parçalar ${now} mA çeker${peak ? `, kısa süreliğine ${peak} mA` : ''}${max ? `; en çok ${max} mA verir` : ''}`,
    unknown: (n: number) => `${n} parçanın akımı bilinmiyor`,
    program: 'Program',
    libraries: 'Projedeki kütüphaneler',
    compiled: 'Derlenmiş program',
    chip: 'Kendi yaptığım çip',
    question: 'Sorum',
  },
  en: {
    title: 'My circuit',
    intro: 'This is an electronic circuit I built in Coff.dev. Only the connections were checked, the circuit did not run.',
    ran: 'This is an electronic circuit I built in Coff.dev. The connections were checked, and the circuit ran in the simulation.',
    ask: 'Keep it short and simple. If you need a value that is not in the list, do not guess, ask me.',
    parts: 'Parts',
    addresses: 'I2C address',
    nets: 'Connections',
    netsNote: 'The ends in each line are connected to each other.',
    none: 'Nothing is connected yet.',
    seats: 'Places in the breadboard',
    checks: 'What the check found',
    clean: 'No problem was found.',
    danger: 'Danger',
    caution: 'Caution',
    info: 'Note',
    power: 'Supply',
    draws: (now: string, peak: string | undefined, max: string | undefined) => `the parts draw ${now} mA${peak ? `, ${peak} mA for a moment` : ''}${max ? `; it gives ${max} mA at most` : ''}`,
    unknown: (n: number) => `the current of ${n} ${n === 1 ? 'part is' : 'parts is'} not known`,
    program: 'Program',
    libraries: 'Libraries in the project',
    compiled: 'Compiled program',
    chip: 'A chip I made',
    question: 'My question',
  },
} as const;

/**
 * The whole circuit in words, for a person or an assistant who cannot see the desk. Ends with an empty question.
 * `measured`: what the running circuit shows, with a heading of its own.
 */
export function tellCircuit(project: Project, items: Items, lang: Lang, measured?: string): string {
  const w = WORDS[lang];
  const circuit = new Circuit(project, items);
  const names = namesOf(project, items, lang);
  const number = (n: number) => (Math.round(n * 100) / 100).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
  const lines = [`# ${w.title}${project.name ? `: ${project.name}` : ''}`, '', measured ? w.ran : w.intro, w.ask, '', `## ${w.parts}`];

  for (const p of project.items) {
    const item = items.get(p.item);
    if (!item) {
      lines.push(`- ${p.item}`);
      continue;
    }
    const facts = TOLD.flatMap((name) => {
      const limit = limitOf(item, name, p);
      return limit ? [`${LIMITS[name].label[lang].toLocaleLowerCase(lang)} ${number(limit.value)} ${LIMITS[name].unit}`] : [];
    });
    const address = circuit.addressOf(p, item);
    if (address) facts.push(`${w.addresses} ${address}`);
    const model = item.brand === 'Generic' ? '' : item.name.startsWith(item.brand) ? item.name : `${item.brand} ${item.name}`;
    const called = names.get(p.uid)!;
    lines.push(`- ${called}${model && !called.startsWith(model) ? ` [${model}]` : ''}${facts.length ? `: ${facts.join('; ')}` : ''}`);
  }

  // Pins that are only joined inside an item are left out: nobody put anything there.
  const touched = new Set(project.wires.flatMap((x) => [pinKey(...x.from), pinKey(...x.to)]));
  for (const p of project.items) for (const [pin] of standsIn(p, project, items)?.holes ?? []) touched.add(pinKey(p.uid, pin));
  const nets = circuit.nets.list.flatMap((net) => {
    const ends = net.contacts.filter((c) => !isBreadboard(c) && touched.has(pinKey(c.placed.uid, c.pin.id)));
    return ends.length > 1 ? [`- ${ends.map((c) => `${names.get(c.placed.uid)!}: ${c.pin.label ?? c.pin.id}`).join(' ↔ ')}`] : [];
  });
  lines.push('', `## ${w.nets}`, ...(nets.length ? [w.netsNote, ...nets] : [w.none]));

  const seats = seatList(project, items, lang);
  if (seats.length) lines.push('', `## ${w.seats}`, ...seats.map((s) => `- ${s.name}: ${s.holes}`));

  const found = checkProject(project, items);
  lines.push('', `## ${w.checks}`, ...(found.length ? found.map((f) => `- ${w[f.level]}: ${f.title[lang]}. ${f.text[lang]}`) : [w.clean]));

  const power = powerBudget(project, items);
  if (power.length)
    lines.push(
      '',
      `## ${w.power}`,
      ...power.map((b) => {
        const drawn = w.draws(number(b.steady), b.total > b.steady ? number(b.total) : undefined, b.max === undefined ? undefined : number(b.max));
        return `- ${names.get(b.uid) ?? b.name[lang]} ${b.pin} (${number(b.volts)} V): ${drawn}${b.unknown ? `; ${w.unknown(b.unknown)}` : ''}`;
      }),
    );
  if (measured) lines.push('', measured);
  for (const p of project.items) {
    const language = languageOf(items.get(p.item), p.language);
    const mark = language === 'python' ? '```python' : language === 'assembly' ? '```asm' : '```cpp';
    if (language === 'compiled') {
      // Numbers that only the chip reads say nothing here.
      lines.push('', `## ${w.program}: ${names.get(p.uid) ?? p.item}`, `${w.compiled}${/^; file (.+)$/m.exec(p.code ?? '')?.[1]?.replace(/^(?=.)/, ': ') ?? ''}`);
      continue;
    }
    if (p.code?.trim()) lines.push('', `## ${w.program}: ${names.get(p.uid) ?? p.item}`, mark, p.code.trim(), '```');
    for (const f of p.files ?? []) lines.push('', `### ${f.name}`, mark, f.text.trim(), '```');
  }
  // Only what a program writes to get them. The texts of a library can be longer than all the rest.
  if (project.libraries?.length) lines.push('', `## ${w.libraries}`, ...project.libraries.map((l) => `- ${l.name}: ${[...headsOf(l).slice(0, 12), ...(headsOf(l).length > 12 ? ['…'] : [])].join(', ')}`));
  for (const [name, { description, program }] of Object.entries(project.chips ?? {})) lines.push('', `## ${w.chip}: ${name}`, '```json', description.trim(), '```', '```c', program.trim(), '```');
  return [...lines, '', `## ${w.question}`, ''].join('\n');
}
