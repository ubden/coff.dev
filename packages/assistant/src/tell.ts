import { controlSense, isOwn, LIMITS, limitOf, senseOf, titleOf, type Item, type Lang, type LimitName, type Text } from '@coff/catalog';
import { checkProject, isKnob, tellCircuit, type Finding, type Items, type Project } from '@coff/project';
import { boardOf, doesHere, isIdle, missingOn, runsLinux, runsSketches, speaksChip, speaksPython } from '@coff/sketch';
import { tellInstead, type Found, type Listed } from './find.ts';
import { placesOn } from './hands.ts';
import type { Report, Sight } from './work.ts';

const figure = (n: number, lang: Lang) => n.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumSignificantDigits: 4 });

/** A line for each item of a search. */
export const lineOf = (item: Listed, lang: Lang): string => {
  const title = titleOf(item)[lang];
  const model = item.brand === 'Generic' ? '' : `${item.brand} ${item.name}`;
  return `${item.id}  ${[...new Set([title, ...(model && !title.includes(item.name) ? [model] : [])])].join(', ')}. ${item.summary[lang]}`;
};

/** What a search found, the first ones of it. */
export const tellFound = ({ found, instead }: Found<Listed>, most: number, lang: Lang): string => [...tellInstead(instead), ...(found.length ? found.slice(0, most).map((i) => lineOf(i, lang)) : ['Nothing found.']), ...(found.length > most ? [`${found.length - most} more.`] : [])].join('\n');

export const noPart = (id: string, near: readonly string[]): string => `the catalogue has no "${id}"${isOwn(id) ? '. read_circuit shows the chips that a project brings along' : near.length ? `. Like it: ${near.join(', ')}` : ''}`;

/** What somebody has to know to wire a part, set it and program for it. */
export function tellItem(item: Item, lang: Lang): string {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const lines = [`# ${item.brand === 'Generic' || item.name.startsWith(item.brand) ? '' : `${item.brand} `}${item.name} (${item.id})`, titleOf(item)[lang], item.summary[lang]];
  const board = item.kind === 'board' ? boardOf(item) : undefined;
  if (item.kind === 'board') lines.push(!runsSketches(item) ? t('Program çalıştırmaz.', 'It runs no programs.') : `${t('Çip', 'Chip')}: ${item.chip}. ${t('Diller', 'Languages')}: ${runsLinux(item) ? 'Python 3' : `Arduino C++${speaksPython(item) ? ', MicroPython' : ''}${speaksChip(boardOf(item)) ? ', assembly' : ''}`}.${boardOf(item, 'python')?.chip.family === 'microbit' ? t(' Python programları from microbit import * ile başlar, machine içinde Pin yoktur.', ' Programs in Python begin with from microbit import *, and machine has no Pin.') : ''}`);
  if (isIdle(item) || missingOn(item).length) lines.push(`${t('Simülatörde', 'In the simulator')}: ${doesHere(item)[lang]}`);

  const limits = (Object.keys(item.limits) as LimitName[]).flatMap((name) => {
    const limit = limitOf(item, name);
    return limit && LIMITS[name] ? [`- ${LIMITS[name].label[lang]}: ${figure(limit.value, lang)} ${LIMITS[name].unit}${limit.when ? ` (${limit.when[lang]})` : ''}`] : [];
  });
  if (limits.length) lines.push('', `## ${t('Sınırlar', 'Limits')}`, ...limits);

  lines.push('', `## ${t('Pinler', 'Pins')}`);
  // The hundreds of holes of a breadboard follow a rule.
  if (item.category === 'breadboard') {
    const last = Math.max(...item.pins.map((p) => Number(/\d+$/.exec(p.id)?.[0] ?? 0)));
    const rails = item.pins.some((p) => p.id === 'L+1');
    // Many boards cut their power lines in the middle.
    const half = item.joined?.find((group) => group[0] === 'L+1')?.length ?? 0;
    const cut = rails && item.pins.some((p) => p.id === `L+${half + 1}`);
    lines.push(
      t(
        `${item.pins.length} delik: a1–j${last}, ${rails ? 'hatlar L+1, L-1, R+1, R-1 ve devamı' : 'güç hattı yok'}. a–e ve f–j her sütunda kendi içinde birleşiktir.${cut ? ` Her güç hattı ortada kesiktir: L+${half} ile L+${half + 1} bağlı değildir.` : ''}`,
        `${item.pins.length} holes: a1 to j${last}, ${rails ? 'rails L+1, L-1, R+1, R-1 and so on' : 'no power rails'}. a to e are one wire in each column, and so are f to j.${cut ? ` Every rail is cut in the middle: L+${half} and L+${half + 1} are not joined.` : ''}`,
      ),
    );
  } else
    for (const p of item.pins) {
      const volts = p.volts === undefined ? '' : `, ${figure(p.volts, lang)} V`;
      const uses = [...(p.functions ?? [])].filter((f) => f !== p.id).join(' ');
      const number = board?.numbers.get(p.id);
      const notes = (p.notes ?? []).filter((n) => n.level !== 'info').map((n) => n.text[lang]);
      lines.push(`- ${p.id}${p.label && p.label !== p.id ? ` "${p.label}"` : ''}: ${p.kind}${volts}${uses ? `; ${uses}` : ''}${number === undefined ? '' : `; ${t('programdaki numarası', 'number in programs')} ${number}`}${p.optional ? `; ${t('boş kalabilir', 'may stay free')}` : ''}${notes.length ? `. ${notes.join(' ')}` : ''}`);
    }
  const joined = item.category === 'breadboard' ? [] : (item.joined ?? []);
  if (joined.length) lines.push(`${t('İçeride birleşik', 'Joined inside')}: ${joined.map((g) => g.join(' = ')).join('; ')}`);

  const props = Object.entries(item.props ?? {}).map(([key, p]) => `- ${key}: ${p.label[lang]}, ${p.type === 'choice' ? p.options.map((o) => o.value).join(' | ') : p.type === 'text' ? (p.hint?.[lang] ?? t('bir metin', 'a text')) : `${figure(p.min, lang)}–${figure(p.max, lang)} ${p.unit}`}; ${t('başta', 'at first')} ${p.default}`);
  if (props.length) lines.push('', `## ${t('Ayarlar', 'Settings')} (props)`, ...props);
  const senses = [...(item.senses ?? []).map(senseOf), ...(item.own?.controls ?? []).map(controlSense)].map((s) => `- ${s.id}: ${s.title[lang]}, ${figure(s.min, lang)}–${figure(s.max, lang)} ${s.unit}; ${t('başta', 'at first')} ${figure(s.start, lang)}${'buttons' in s && s.buttons ? `; ${s.buttons.map((b, i) => `${i + 1} = ${typeof b === 'string' ? b : b[lang]}`).join(', ')}` : ''}`);
  if (item.varies) senses.push(`- ${t('0 ile 1 arasında bir sayı', 'a number from 0 to 1')} (${item.varies.what[lang]}): ${item.varies.steps.map((s, i, all) => `${figure(i / (all.length - 1), lang)} = ${s.label[lang]}, ${figure(s.ohms, lang)} Ω`).join('; ')}${item.varies.steps.some((s) => s.lux) ? t('. {"lux": 100} de olur', '. {"lux": 100} works too') : ''}`);
  else if (item.contacts && !item.pins.some((p) => p.kind === 'supply')) senses.push(isKnob(item) ? t('- 0 ile 1 arasında bir sayı çevirir', '- a number from 0 to 1 turns it') : t('- true basar ya da öbür yana alır, false bırakır', '- true presses or flips it, false lets go'));
  for (const word of ['pressed', 'touched'] as const) for (const { pin, title } of placesOn(item, word)) senses.push(`- "${word}": ["${pin}"]${title ? `: ${title[lang]}` : ''}`);
  if (senses.length) lines.push('', `## ${t('Elle değiştirilebilenler', 'What hands can change')} (hold)`, ...senses);
  if (item.i2c) lines.push('', `I2C: ${item.i2c.addresses.join(', ') || t('adrese programı karar verir', 'its program decides about the address')}`);
  if (item.guide?.length) lines.push('', `## ${t('Nasıl bağlanır', 'How to wire it')}`, ...item.guide.map((g, i) => `${i + 1}. ${g.text[lang]}`));
  if (item.review.open) lines.push('', `${t('Kesin olmayan', 'Not certain')}: ${item.review.open}`);
  return lines.join('\n');
}

function tellSight(s: Sight, lang: Lang): string[] {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const lines: string[] = [];
  if (s.lights.length) lines.push(`${t('Yanan ışıklar', 'Lights that are on')}: ${s.lights.map((l) => [l.part + (l.light === undefined ? '' : `.${l.light}`), l.color, l.milliamps === undefined ? undefined : `${figure(l.milliamps, lang)} mA`].filter((x) => x !== undefined).join(' ')).join(', ')}`);
  if (s.dark.length) lines.push(`${t('Sönük', 'Dark')}: ${s.dark.join(', ')}`);
  for (const x of s.screens) lines.push(x.rows ? [`${x.part}:`, ...x.rows.map((r) => `    ${r}`)].join('\n') : x.digits !== undefined ? `${x.part}: ${JSON.stringify(x.digits)}` : `${x.part}${x.size ? ` (${x.size})` : ''}: ${x.lines ? JSON.stringify(x.lines) : t('bir resim gösteriyor', 'shows a picture')}`);
  for (const x of s.sounds) lines.push(`${x.part}: ${x.hertz} Hz ${t('ses', 'sound')}`);
  for (const x of s.motors) lines.push(`${x.part}: ${x.rpm === undefined ? `${figure(x.degrees ?? 0, lang)}°` : `${figure(x.rpm, lang)} ${t('devir/dakika', 'turns a minute')}`}`);
  return lines;
}

/** What meets the eye first when a circuit works, in a few words. Undefined: there is nothing to see or hear. */
export function glanceAt(s: Sight): Text | undefined {
  const words = (lang: Lang): string[] => {
    const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
    const [light, ...more] = s.lights;
    return [
      ...(light ? [more.length ? t(`${more.length + 1} ışık yanıyor`, `${more.length + 1} lights are on`) : `${light.part} ${t('yanıyor', 'is on')}${light.milliamps === undefined ? '' : `, ${figure(light.milliamps, lang)} mA`}`] : []),
      ...s.screens.flatMap((x) => (x.digits?.trim() ? [`${x.part}: "${x.digits}"`] : x.rows?.some((r) => /[^.]/.test(r)) ? [`${x.part} ${t('bir resim gösteriyor', 'shows a picture')}`] : x.lines?.some((l) => l) ? [`${x.part}: "${x.lines.filter((l) => l).join(' / ')}"`] : [])),
      ...s.sounds.map((x) => `${x.part} ${t('ses çıkarıyor', 'makes a sound')}`),
      ...s.motors.map((x) => `${x.part} ${x.rpm === undefined ? `${figure(x.degrees ?? 0, lang)}°` : t('dönüyor', 'turns')}`),
    ].slice(0, 2);
  };
  const [tr, en] = [words('tr').join(', '), words('en').join(', ')];
  return tr ? { tr, en } : undefined;
}

/** What happened, for a person who reads it in a terminal and for an assistant alike. */
export function tellReport(r: Report, lang: Lang): string {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const lines: string[] = [];
  for (const s of r.steps) lines.push(`${s.problems.length ? '✗' : '✓'} ${s.name}`, ...s.problems.map((p) => `    ${p}`));
  for (const p of r.problems) lines.push(`✗ ${p}`);
  for (const f of r.facts) lines.push(`${t('Bilgi', 'Note')}: ${f}`);
  for (const p of r.printed) if (p.text) lines.push('', `${p.chip ? t('Çipin günlüğü', 'Log of the chip') : t('Seri port', 'Serial port')}, ${p.board}:`, ...(p.text.length > 4000 ? ['…', p.text.slice(-4000)] : [p.text]).map((x) => x.trimEnd()));
  const sees = tellSight(r.sight, lang);
  if (sees.length) lines.push('', ...sees);
  if (r.measured.length) {
    lines.push('');
    for (const m of r.measured) {
      const swing = m.least === undefined ? '' : t(` (${figure(m.least, lang)} ile ${figure(m.most!, lang)} V arasında${m.hertz === undefined ? '' : `, ${figure(m.hertz, lang)} Hz`})`, ` (from ${figure(m.least, lang)} to ${figure(m.most!, lang)} V${m.hertz === undefined ? '' : `, ${figure(m.hertz, lang)} Hz`})`);
      lines.push(`${m.at}: ${m.volts === undefined ? t('boşta', 'hangs in the air') : `${figure(m.volts, lang)} V`}${swing}, ${figure(m.milliamps, lang)} mA`);
    }
  }
  lines.push('', t(`${r.good ? 'Sorun yok' : 'Sorun var'}. Devrede ${figure(r.seconds, lang)} s geçti, hesabı ${figure(r.took, lang)} s sürdü.`, `${r.good ? 'All right' : 'Not all right'}. ${figure(r.seconds, lang)} s went by in the circuit, working it out took ${figure(r.took, lang)} s.`));
  return lines.join('\n').replace(/^\n+/, '');
}

/** What stands in the way of a circuit, in the order in which it matters. */
export const tellFindings = (found: Finding[], lang: Lang): string[] => {
  const level = { danger: ['Tehlike', 'Danger'], caution: ['Dikkat', 'Caution'], info: ['Bilgi', 'Note'] } as const;
  return found.map((f) => `${level[f.level][lang === 'tr' ? 0 : 1]}: ${f.title[lang]}. ${f.text[lang]} [${f.pins.map((p) => p.join('.')).join(', ')}]`);
};

/** The same as an answer of a tool, also when there is nothing to find. */
export const verdict = (project: Project, items: Items, lang: Lang): string => tellFindings(checkProject(project, items), lang).join('\n') || 'The check of the connections found no problem.';

/** The circuit in words, with the short names that the other tools take. */
export function tellProject(project: Project, items: Items, lang: Lang): string {
  const names = project.items.map((p) => `- ${p.uid} = ${p.item}${p.props ? ` ${JSON.stringify(p.props)}` : ''}`);
  const wires = project.wires.map((w) => `- ${w.from.join('.')} – ${w.to.join('.')}`);
  return [tellCircuit(project, items, lang).replace(/\n## [^\n]*\n$/, ''), '## Short names for the tools', ...names, '', '## Wires', ...(wires.length ? wires : ['none'])].join('\n');
}
