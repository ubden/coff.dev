import { titleOf, type Lang, type PropValues, type Text } from '@coff/catalog';
import { settingsOf, type Items } from '@coff/project';
import { C } from '../texts-chat.ts';
import type { Part } from './chat.ts';

export interface Detail {
  title: Text | undefined;
  lines?: string[];
  /** A program or a report, letter by letter. */
  text?: string;
  /** `text` is a program. */
  code?: 'arduino' | 'python';
}

/** What a tool answered is written for the model. These parts of it say nothing to a person. */
const forPeople = (told: string): string => told.split('\n## Short names')[0]!.trim();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const word = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

interface PartIn {
  uid: string;
  part?: string | undefined;
  name?: string | undefined;
  program?: string | undefined;
  language?: string | undefined;
  /** A file without a text goes away. */
  files: (readonly [name: string, text: string | undefined])[];
  props?: PropValues;
}

/** A change as the model wrote it. It can be anything, because what a tool refused is shown too. Whatever makes no sense is left out. */
function changeIn(input: unknown) {
  const { parts, wires, cut, remove } = isObject(input) ? input : {};
  const ends = (list: unknown) => (Array.isArray(list) ? list.flatMap((w) => (Array.isArray(w) && typeof w[0] === 'string' && typeof w[1] === 'string' ? [[w[0], w[1]] as const] : [])) : []);
  return {
    parts: Object.entries(isObject(parts) ? parts : {}).flatMap(([uid, p]): PartIn[] => {
      if (typeof p === 'string') return [{ uid, part: p, files: [] }];
      if (!isObject(p)) return [];
      const props = Object.fromEntries(Object.entries(isObject(p.props) ? p.props : {}).filter((x): x is [string, PropValues[string]] => typeof x[1] === 'number' || typeof x[1] === 'string'));
      const files = Object.entries(isObject(p.files) ? p.files : {}).flatMap(([name, text]): PartIn['files'] => (typeof text === 'string' ? [[name, text]] : text === null ? [[name, undefined]] : []));
      return [{ uid, files, part: word(p.part), name: word(p.name), program: word(p.program), language: word(p.language), ...(Object.keys(props).length && { props }) }];
    }),
    wires: ends(wires),
    cut: ends(cut),
    remove: Array.isArray(remove) ? remove.filter((r) => typeof r === 'string') : [],
  };
}

/** What somebody sees who opens a line of the assistant. Empty: the line says all there is. */
export function detailsOf({ name, input, told = '', state }: Extract<Part, { kind: 'tool' }>, items: Items, lang: Lang): Detail[] {
  const given = isObject(input) ? input : {};
  const out: Detail[] = [];
  if (name === 'write_circuit' || name === 'propose_repair') {
    const { parts, wires, cut, remove } = changeIn(input);
    const list = parts.flatMap(({ uid, part, props, name: called }) => {
      const item = part === undefined ? undefined : items.get(part);
      const says = [called, item ? titleOf(item)[lang] : part, ...(item && props ? settingsOf(item, props, lang) : Object.entries(props ?? {}).map(([k, v]) => `${k}: ${v}`))].filter(Boolean);
      return says.length ? [`${uid}: ${says.join(', ')}`] : [];
    });
    if (list.length) out.push({ title: C.didParts, lines: list });
    if (wires.length) out.push({ title: C.didWires, lines: wires.map(([a, b]) => `${a} – ${b}`) });
    const away = [...remove, ...parts.flatMap((p) => p.files.flatMap(([file, text]) => (text === undefined ? [`${p.uid}: ${file}`] : []))), ...cut.map(([a, b]) => `${a} – ${b}`)];
    if (away.length) out.push({ title: C.didGone, lines: away });
    for (const { uid, program, language, files } of parts) {
      if (program !== undefined) out.push({ title: { tr: `Program: ${uid}`, en: `Program: ${uid}` }, text: program, code: language === 'python' || (language === undefined && /^[ \t]*(?:from|import)\s/m.test(program) && !/#include/.test(program)) ? 'python' : 'arduino' });
      for (const [file, text] of files) if (text !== undefined) out.push({ title: { tr: `Dosya: ${uid}, ${file}`, en: `File: ${uid}, ${file}` }, text, code: file.endsWith('.py') ? 'python' : 'arduino' });
    }
    if (state === 'bad' && told) out.push({ title: C.didFound, text: told });
    return out;
  }
  if (name === 'write_chip') {
    const { name: called, description, program, remove } = given;
    if (remove === true && typeof called === 'string') out.push({ title: C.didGone, lines: [`own/${called}`] });
    if (typeof description === 'string' || isObject(description)) out.push({ title: { tr: 'chip.json', en: 'chip.json' }, text: typeof description === 'string' ? description : JSON.stringify(description, null, 2) });
    if (typeof program === 'string') out.push({ title: { tr: 'chip.c', en: 'chip.c' }, text: program, code: 'arduino' });
    if (state === 'bad' && told) out.push({ title: C.didFound, text: told });
    return out;
  }
  if (name === 'run_circuit') {
    const { steps, send, measure, seconds } = given;
    const asked = [
      ...(Array.isArray(steps) ? steps.map((s) => stepText(s, lang)) : []),
      ...(typeof seconds === 'number' ? [lang === 'tr' ? `${seconds} saniye çalıştır` : `run for ${seconds} seconds`] : []),
      ...(typeof send === 'string' ? [lang === 'tr' ? `seri porta yaz: ${send}` : `type into the serial port: ${send}`] : []),
      ...(Array.isArray(measure) ? [`${lang === 'tr' ? 'ölç' : 'measure'}: ${measure.map(String).join(', ')}`] : []),
    ].filter(Boolean);
    if (asked.length) out.push({ title: C.didAsked, lines: asked });
    if (told) out.push({ title: asked.length ? C.didFound : undefined, text: told });
    return out;
  }
  // The line of a check without a find says it already.
  if (name === 'check_circuit' && !/ \[[^\]]*\]$/m.test(told) && state !== 'bad') return [];
  if (told && told !== 'The desk is empty.') out.push({ title: undefined, text: forPeople(told) });
  return out;
}

/** Units of what a step looks at. */
const UNITS: Record<string, string> = { volts: 'V', milliamps: 'mA', hertz: 'Hz', degrees: '°', rpm: 'rpm' };

/** One step of a run in words: `led: should be on; 0.5 seconds go by`. What has no words of its own is shown as the model wrote it. */
function stepText(step: unknown, lang: Lang): string {
  if (typeof step !== 'object' || step === null) return String(step);
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const value = (v: unknown, depth = 0): string => (typeof v === 'object' && v !== null ? (depth > 4 ? '…' : Array.isArray(v) ? v.map((x) => value(x, depth + 1)).join(' … ') : Object.entries(v).map(([k, x]) => `${k} ${value(x, depth + 1)}`).join(', ')) : typeof v === 'number' ? v.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US') : String(v));
  const quoted = (v: unknown) => (Array.isArray(v) ? v : [v]).map((x) => `"${value(x)}"`).join(', ');
  const { name, ...rest } = step as Record<string, unknown>;
  const does = Object.entries(rest).flatMap(([word, v]): string[] => {
    if (word === 'run') return [t(`${value(v)} saniye geçer`, `${value(v)} seconds go by`)];
    if (word === 'send') return [t(`seri porta ${quoted(v)} yazılır`, `${quoted(v)} is typed into the serial port`)];
    if (word === 'said') return [t(`${quoted(v)} yazmalı`, `should print ${quoted(v)}`)];
    if (word === 'typed') return [t(`bilgisayara ${quoted(v)} yazmalı`, `should type ${quoted(v)} on the computer`)];
    if (word === 'unsaid') return [t(`${quoted(v)} yazmamalı`, `should not print ${quoted(v)}`)];
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return [`${word}: ${value(v)}`];
    return Object.entries(v).map(([who, x]) => {
      if (word === 'hold') return `${who}: ${x === true ? t('basılı', 'pressed') : x === false ? t('bırakılmış', 'let go') : value(x)}`;
      if (word === 'lit') return `${who}: ${x === true ? t('yanmalı', 'should be on') : x === false ? t('sönük olmalı', 'should be off') : value(x)}`;
      if (word === 'pulled') return `${who}: ${x === true ? t('çekmeli', 'should pull') : t('bırakmış olmalı', 'should have let go')}`;
      if (word === 'reads') return `${who}: ${t(`kenarlarından ${quoted(x)} okunmalı`, `its edges should read ${quoted(x)}`)}`;
      if (word === 'climbs') return `${who}: ${t(`${value(x)} µs içinde yükselmeli`, `should climb within ${value(x)} µs`)}`;
      if (word === 'lasts') return `${who}: ${t(`${value(x)} saat dayanmalı`, `should last ${value(x)} hours`)}`;
      if (word === 'shows') return `${who}: ${t(`${quoted(x)} göstermeli`, `should show ${quoted(x)}`)}`;
      return UNITS[word] ? `${who}: ${value(x)} ${UNITS[word]}` : `${word}: ${who} ${value(x)}`;
    });
  });
  return [...(typeof name === 'string' ? [name] : []), ...does].join('; ');
}

/** The parts that a line speaks about, by their short names. */
export function touchedBy({ name, input }: Extract<Part, { kind: 'tool' }>): string[] {
  if (name !== 'write_circuit') return [];
  const { parts, wires } = changeIn(input);
  return [...new Set([...parts.map((p) => p.uid), ...wires.flat().map((e) => e.split('.')[0]!)])];
}
