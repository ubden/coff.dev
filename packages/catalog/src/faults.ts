import type { Source, Text } from './types.ts';

/** One entry of the fault dictionary: what a message means and what to do about it. */
export interface Fault {
  id: string;
  /** When it shows up: building the program, sending it to the board, while it runs, or in the wiring. */
  stage: 'build' | 'upload' | 'run' | 'wiring';
  /** Chip families it belongs to; empty means all. */
  family: ('avr' | 'esp32' | 'esp8266' | 'rp2' | 'stm32')[];
  title: Text;
  /** Texts and codes exactly as the tool or chip prints them. The search looks here first. */
  codes: string[];
  /** Regular expressions that recognise the message inside a longer log, without case. */
  match?: string[];
  /** One to three plain sentences: what happened. */
  meaning: Text;
  /** What to do, most likely cause first. */
  fix: Text[];
  sources: Source[];
}

const STAGES = ['build', 'upload', 'run', 'wiring'];
const FAMILIES = ['avr', 'esp32', 'esp8266', 'rp2', 'stm32'];

export function validateFaults(data: unknown): string[] {
  if (!Array.isArray(data)) return ['the file is not a list'];
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const f of data as Fault[]) {
    const bad = (what: string) => problems.push(`${f.id}: ${what}`);
    const text = (where: string, t: Text | undefined) => {
      if (!t?.tr?.trim() || !t?.en?.trim()) bad(`${where} needs a Turkish and an English text`);
    };
    if (!/^[a-z0-9-]+$/.test(f.id ?? '')) bad('the id may only hold small letters, digits and "-"');
    if (ids.has(f.id)) bad('the id appears twice');
    ids.add(f.id);
    if (!STAGES.includes(f.stage)) bad(`unknown stage "${f.stage}"`);
    for (const x of f.family ?? []) if (!FAMILIES.includes(x)) bad(`unknown family "${x}"`);
    text('title', f.title);
    text('meaning', f.meaning);
    if (!f.fix?.length) bad('needs at least one step to fix it');
    f.fix?.forEach((s, i) => text(`step ${i + 1}`, s));
    if (f.stage !== 'wiring' && !f.codes?.length) bad('needs the text that is printed');
    for (const m of f.match ?? []) {
      try {
        const r = new RegExp(m, 'i');
        if (r.test('')) bad(`the pattern "${m}" matches everything`);
      } catch {
        bad(`the pattern "${m}" is broken`);
      }
    }
    if (f.match?.length && !f.codes.some((c) => f.match!.some((m) => new RegExp(m, 'i').test(c)))) bad('no pattern recognises one of the codes');
    if (!f.sources?.length) bad('needs a source');
    for (const s of f.sources ?? []) if (!/^https:\/\/\S+$/.test(s.url ?? '') || !s.title || !/^\d{4}-\d{2}-\d{2}$/.test(s.accessed ?? '')) bad(`source "${s.id}" needs a title, an https address and the day it was read`);
  }
  return problems;
}

/** Text as it is compared in a search: "DİRENÇ", "direnç" and "direnc" are all the same. */
export const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i');

/** Entries that fit a pasted message or a typed word, best first. */
export function findFaults(faults: Fault[], query: string): Fault[] {
  const q = fold(query.trim());
  if (!q) return faults;
  const begins = (part: string) => new RegExp(`(?<![\\p{L}\\p{N}])${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u');
  const whole = begins(q);
  const words = q.split(/\s+/).map(begins);
  const score = (f: Fault): number => {
    if (f.match?.some((m) => new RegExp(m, 'i').test(query))) return 100;
    const codes = f.codes.map(fold);
    if (codes.some((c) => c.length > 3 && q.includes(c))) return 90;
    if (whole.test(fold(f.title.tr)) || whole.test(fold(f.title.en))) return 85;
    if (codes.some((c) => whole.test(c))) return 80;
    const all = fold([f.title.tr, f.title.en, f.meaning.tr, f.meaning.en, ...f.codes, ...f.family].join(' '));
    return words.every((w) => w.test(all)) ? 50 : 0;
  };
  return faults
    .map((f) => [score(f), f] as const)
    .filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([, f]) => f);
}
