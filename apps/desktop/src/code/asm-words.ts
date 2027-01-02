import type { Text } from '@coff/catalog';
import type { ProgramFile } from '@coff/project';
import { aboutBit, aboutInterrupt, aboutRegister, bitOf, INSTRUCTIONS, tellInstruction, type ChipPlan, type Instruction } from '@coff/sketch';
import type { OpenFile, Spot } from '../program.ts';
import { ASM, DIRECTIVES, FUNCTIONS } from '../texts-machine.ts';
import type { Help } from '../writing.ts';
import type { Stroke } from './cm-strokes.ts';

/** What the words of a program in assembly mean, and where each belongs. */

interface Word {
  text: string;
  /** Counted from the start of the program. */
  from: number;
  to: number;
}
export interface AsmLine {
  from: number;
  labels: Word[];
  /** The instruction or the directive. */
  word?: Word;
  args: Word[];
  /** Where a comment begins, or the end of the line. */
  end: number;
}

const BY_NAME = new Map<string, Instruction[]>();
for (const i of INSTRUCTIONS) BY_NAME.set(i.name, [...(BY_NAME.get(i.name) ?? []), i]);

/** Takes the line at a place apart. */
export function asmLine(source: string, at: number): AsmLine {
  const from = source.lastIndexOf('\n', at - 1) + 1;
  const stop = source.indexOf('\n', at);
  const line = source.slice(from, stop < 0 ? undefined : stop);
  // A semicolon or two strokes inside of quotes are letters.
  const note = /^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|[^;"'/]|\/(?![/*])|["'])*/.exec(line)![0].length;
  const body = line.slice(0, note);
  const labels: Word[] = [];
  let i = 0;
  const word = (way: RegExp): Word | undefined => {
    const found = way.exec(body.slice(i));
    if (!found) return undefined;
    const start = i + found[0].indexOf(found[1]!);
    i += found[0].length;
    return { text: found[1]!, from: from + start, to: from + start + found[1]!.length };
  };
  for (let l; (l = word(/^\s*([\w.$]+)\s*:/)); ) labels.push(l);
  const what = word(/^\s*([#.]?\s*\w+)/);
  const args: Word[] = [];
  if (what)
    for (let [depth, start, k] = [0, i, i]; k <= body.length; k++) {
      const c = body[k];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === undefined || (c === ',' && depth <= 0)) {
        const text = body.slice(start, k);
        const lead = text.length - text.trimStart().length;
        if (text.trim() || c === ',' || args.length) args.push({ text: text.trim(), from: from + start + lead, to: from + start + lead + text.trim().length });
        start = k + 1;
      }
    }
  return { from, labels, ...(what && { word: what }), args, end: from + note };
}

/** What somebody gives a name in a program: a place, or a number. */
export interface AsmName {
  name: string;
  at: number;
  kind: 'label' | 'value' | 'macro';
}
export function asmNames(source: string): AsmName[] {
  const out: AsmName[] = [];
  for (const m of source.matchAll(/^[ \t]*(?:([A-Za-z_]\w*)[ \t]*:|[.#][ \t]*(equ|set|def|define|macro)[ \t]+([A-Za-z_]\w*)|([A-Za-z_]\w*)[ \t]*=(?!=))/gm)) {
    const name = (m[1] ?? m[3] ?? m[4])!;
    out.push({ name, at: m.index + m[0].indexOf(name, m[2] ? m[0].indexOf(m[2]) + m[2].length : 0), kind: m[1] ? 'label' : m[2] === 'macro' ? 'macro' : 'value' });
  }
  return out;
}

/** What the manual calls each kind of argument. */
const LETTER = (arg: string, lang: 'tr' | 'en'): string =>
  /^[XYZ-]/.test(arg) ? arg : arg[0] === 'd' ? 'Rd' : arg[0] === 'r' ? 'Rr' : arg[0] === 'K' ? 'K' : arg[0] === 'A' ? 'A' : arg === 'b' || arg === 's' ? 'b' : arg === 'm' ? (lang === 'tr' ? 'adres' : 'address') : lang === 'tr' ? 'etiket' : 'label';
/** What may stand there, where that is not obvious. */
const limitOf = (i: Instruction): Text[] =>
  i.args.flatMap((a) => {
    const name = a[0] === 'd' ? 'Rd' : a[0] === 'r' ? 'Rr' : a[0] === 'A' ? 'A' : 'K';
    const range = { dh: 'r16…r31', rh: 'r16…r31', dm: 'r16…r23', rm: 'r16…r23', dw: 'r0, r2, … r30', rw: 'r0, r2, … r30', dp: 'r24, r26, r28, r30', K6: '0…63', A5: '0…31' }[a as string];
    return range ? [{ tr: `${name}: ${range}`, en: `${name}: ${range}` }] : [];
  });

const spaced = (t: string): string => t.replace(/\s+/g, '').toUpperCase();

/** The form of an instruction that fits what was written behind it: `ld` has nine of them. */
function formOf(name: string, args: readonly string[]): Instruction | undefined {
  const forms = BY_NAME.get(name.toLowerCase());
  if (!forms) return undefined;
  const fits = (i: Instruction) => i.args.every((a, n) => !/^[XYZ-]/.test(a) || spaced(args[n] ?? '') === a || (/^[YZ]\+q$/.test(a) && new RegExp(`^${a[0]}\\+.`).test(spaced(args[n] ?? ''))));
  return forms.find((i) => i.args.length === args.length && fits(i)) ?? forms[0];
}

/** An instruction as the manual writes it, and what it does. With `args` the words of a line stand in the sentence. */
export function sayInstruction(name: string, lang: 'tr' | 'en', args: readonly string[] = []): { way: string; says: Text; limits: Text[]; cycles: string } | undefined {
  const form = formOf(name, args);
  if (!form) return undefined;
  const letters = (l: 'tr' | 'en') => form.args.map((a) => LETTER(a, l));
  const whole = args.length === form.args.length && args.every(Boolean);
  const says = whole ? sentence(tellInstruction(form, args), args) : sentence({ tr: tellInstruction(form, letters('tr')).tr, en: tellInstruction(form, letters('en')).en }, [...letters('tr'), ...letters('en')]);
  return { way: whole ? `${form.name} ${args.join(', ')}` : `${form.name} ${letters(lang).join(', ')}`.trim(), says, limits: limitOf(form), cycles: form.cycles };
}

const both = (t: Text, more: Text): Text => ({ tr: `${t.tr} ${more.tr}`, en: `${t.en} ${more.en}` });
const fill = (t: Text, ...words: string[]): Text => words.reduce((now, w) => ({ tr: now.tr.replace('{}', w), en: now.en.replace('{}', w) }), t);
const cyclesOf = (n: string): Text | undefined => (n === '-' ? undefined : n === '1' ? ASM.cycle : fill(ASM.cycles, n));

const wordAt = (source: string, at: number, end: number): Word | undefined => {
  const before = /[.#]?\w*$/.exec(source.slice(source.lastIndexOf('\n', at - 1) + 1, at))![0];
  const behind = /^\w*/.exec(source.slice(at, end))![0];
  const text = before + behind;
  return /\w/.test(text) ? { text, from: at - before.length, to: at + behind.length } : undefined;
};

/** What the word at the cursor means. On anything that says nothing by itself: what the line does. */
export function asmHelp(source: string, at: number, plan: ChipPlan, lang: 'tr' | 'en', exact = false): Help | null {
  const line = asmLine(source, at);
  if (at > line.end || (source[at] === '"' && at > line.from)) return null;
  const word = wordAt(source, at, line.end);
  const instruction = (): Help | null => {
    const found = line.word && sayInstruction(line.word.text, lang, line.args.map((a) => a.text));
    if (!found) return null;
    const more = cyclesOf(found.cycles);
    return { name: line.word!.text.toLowerCase(), way: found.way, says: more ? both(found.says, more) : found.says };
  };
  if (!word) return exact ? null : instruction();
  const { text } = word;
  if (line.word && word.from === line.word.from) {
    const known = DIRECTIVES[text.toLowerCase().replace(/^#\s*/, '.')];
    return instruction() ?? (known ? { name: text, says: known } : null);
  }
  const number = /^r(\d\d?)$/i.exec(text)?.[1];
  if (number !== undefined && Number(number) < 32) {
    // The instruction says more than the name of one of its registers.
    if (!exact) return instruction();
    const n = Number(number);
    const pair = n >= 26 ? 'XXYYZZ'[n - 26] : undefined;
    return { name: text.toLowerCase(), says: pair ? fill(n % 2 ? ASM.highHalf : ASM.lowHalf, pair) : n < 16 ? ASM.lowRegister : ASM.highRegister };
  }
  if (/^[XYZ]$/i.test(text)) return { name: text.toUpperCase(), says: fill(ASM.pointer, text.toUpperCase(), { X: 'r27:r26', Y: 'r29:r28', Z: 'r31:r30' }[text.toUpperCase()]!) };
  if (text.endsWith('_vect')) {
    const says = aboutInterrupt(text.slice(0, -5));
    return says ? { name: text, says: { tr: ASM.vector.tr.replace('{}', says.tr), en: ASM.vector.en.replace('{}', says.en) } } : null;
  }
  const own = asmNames(source).find((n) => n.name === text);
  if (own) return exact || own.kind !== 'label' || word.from === own.at ? { name: text, own: true, says: fill(own.kind === 'label' ? ASM.yourLabel : own.kind === 'macro' ? ASM.yourMacro : ASM.yourName, String(source.slice(0, own.at).split('\n').length)) } : instruction();
  const register = plan.registers.find((r) => r.name === text || r.name === `${text}L`);
  if (register) {
    const says = aboutRegister(register.name);
    return { name: text, way: `${text} (0x${register.at.toString(16).toUpperCase().padStart(2, '0')})`, ...(says && { says: sentence(says) }) };
  }
  const bit = bitOf(plan, text);
  if (bit) {
    const says = aboutBit(text);
    return { name: text, way: `${text} = ${bit.bit}, ${bit.register}`, ...(says && { says: sentence(says) }) };
  }
  const known = FUNCTIONS[text.toLowerCase()];
  return known ? { name: text, says: known } : exact ? null : instruction();
}
/** Begins with a large letter, but a name from the program stays as it is written. */
export const sentence = (t: Text, names: readonly string[] = []): Text => {
  const begin = (words: string, lang: string) => `${words.replace(/^\p{Ll}+(?![\p{L}\d_])/u, (w) => (names.includes(w) ? w : w[0]!.toLocaleUpperCase(lang) + w.slice(1)))}.`;
  return { tr: begin(t.tr, 'tr'), en: begin(t.en, 'en') };
};

export interface AsmOffer {
  label: string;
  detail?: string;
  info?: Text;
  kind: 'function' | 'constant' | 'class' | 'own';
}
/** A program is made of few instructions, and these are the ones to learn first. */
const FIRST = ['ldi', 'out', 'in', 'sbi', 'cbi', 'rjmp', 'rcall', 'ret', 'dec', 'inc', 'brne', 'breq', 'add', 'sub', 'subi', 'cpi', 'cp', 'sts', 'lds', 'push', 'pop', 'reti', 'sei', 'nop', 'sbis', 'sbic', 'andi', 'ori', 'eor', 'mov'];

/** Words that can stand at the cursor. */
export function asmOffers(source: string, at: number, plan: ChipPlan, lang: 'tr' | 'en', files: readonly ProgramFile[] = []): { from: number; offers: AsmOffer[] } | undefined {
  const line = asmLine(source, at);
  const typed = /[.#]?\w*$/.exec(source.slice(line.from, at))![0];
  const from = at - typed.length;
  if (at > line.end || /^\d/.test(typed)) return undefined;
  const quote = /^\s*[#.]\s*include\s+(["<])([^">]*)$/i.exec(source.slice(line.from, at));
  if (quote) return { from: at - quote[2]!.length, offers: [...(quote[1] === '<' ? ['avr/io.h'] : []), ...files.filter((f) => /\.(inc|s|asm|h)$/i.test(f.name)).map((f) => f.name)].map((label) => ({ label, kind: 'constant' })) };
  const begins = (name: string) => name.toLowerCase().startsWith(typed.toLowerCase());
  const big = /^[A-Z]{2,}$/.test(typed);
  if (!line.word || from <= line.word.from) {
    if (/^[.#]/.test(typed)) return { from, offers: Object.entries(DIRECTIVES).filter(([n]) => begins(n) || (typed[0] === '#' && begins(`#${n.slice(1)}`) && /^\.(include|define|ifdef|ifndef|if|else|endif)$/.test(n))).map(([n, info]) => ({ label: typed[0] === '#' ? `#${n.slice(1)}` : n, info, kind: 'class' })) };
    const small = (i: string) => plan.large || !/^(f?muls?u?|jmp|call)$/.test(i);
    const names = [...BY_NAME.keys()].filter((n) => begins(n) && small(n) && (plan.wide || !/^(elpm|eijmp|eicall)$/.test(n)));
    const rank = (n: string) => (FIRST.includes(n) ? FIRST.indexOf(n) : FIRST.length);
    names.sort((a, b) => Number(b === typed.toLowerCase()) - Number(a === typed.toLowerCase()) || rank(a) - rank(b) || a.localeCompare(b));
    const macros = asmNames(source).filter((n) => n.kind === 'macro' && begins(n.name));
    return {
      from,
      offers: [
        ...names.map((n): AsmOffer => {
          const s = sayInstruction(n, lang)!;
          return { label: big ? n.toUpperCase() : n, detail: s.way.slice(n.length).trim(), info: s.limits.length ? both(s.says, { tr: s.limits.map((l) => l.tr).join(', '), en: s.limits.map((l) => l.en).join(', ') }) : s.says, kind: 'function' };
        }),
        ...macros.map((m): AsmOffer => ({ label: m.name, kind: 'own' })),
      ],
    };
  }
  const own = asmNames([source, ...files.filter((f) => /\.(inc|s|asm|h)$/i.test(f.name)).map((f) => f.text)].join('\n')).filter((n) => n.kind !== 'macro');
  const registers = plan.registers.map((r): AsmOffer => ({ label: r.name, detail: lang === 'tr' ? 'yazmaç' : 'register', ...(aboutRegister(r.name) && { info: sentence(aboutRegister(r.name)!) }), kind: 'constant' }));
  const bits = plan.registers.flatMap((r) => r.bits.flatMap((b, i): AsmOffer[] => (b === '-' || r.name === 'SREG' ? [] : [{ label: b.replace(/^PORT([A-L]\d)$/, 'P$1'), detail: `${r.name}, ${7 - i}`, ...(aboutBit(b) && { info: sentence(aboutBit(b)!) }), kind: 'constant' }])));
  const all: AsmOffer[] = [
    ...[...new Set(own.map((n) => n.name))].map((label): AsmOffer => ({ label, detail: lang === 'tr' ? 'senin verdiğin ad' : 'your own name', kind: 'own' })),
    ...Array.from({ length: 32 }, (_, n): AsmOffer => ({ label: `r${n}`, kind: 'class' })),
    ...registers,
    ...bits,
    ...Object.entries(FUNCTIONS).map(([label, info]): AsmOffer => ({ label: /^(low|high)$/.test(label) ? label.toUpperCase() : label === '_bv' ? '_BV' : label, info, kind: 'function' })),
  ];
  // `RE` is not meant for r0 to r31.
  return { from, offers: all.filter((o) => (big ? o.label.startsWith(typed) : begins(o.label))) };
}

/** Enter: below a label the line goes in, and below an instruction it stays where it is. */
export function asmEnter(source: string, from: number, to: number): Stroke {
  const start = source.lastIndexOf('\n', from - 1) + 1;
  const line = source.slice(start, from);
  const indent = /^\s*[\w.$]+:\s*(?:;.*)?$/.test(line) ? '    ' : /^[ \t]*/.exec(line)![0];
  return { change: { from, to, insert: `\n${indent}` }, cursor: from + 1 + indent.length };
}

/** Where a name of the program is written, and for a line that takes a file in the file itself. */
export function whereInAssembly(source: string, at: number, file: OpenFile, code: string, files: readonly ProgramFile[] = []): Spot | undefined {
  const line = asmLine(source, at);
  const taken = /^\s*[#.]\s*include\s+["<]([^">]+)/i.exec(source.slice(line.from, line.end))?.[1];
  if (taken) {
    const near = files.find((f) => f.name.toLowerCase() === taken.toLowerCase());
    return near && { file: near.name, at: 0, length: 0 };
  }
  const word = at <= line.end ? wordAt(source, at, line.end)?.text : undefined;
  if (!word) return undefined;
  // The open file comes first, and in it the last place before the cursor for a name that is used again.
  const all = [{ file, text: source }, ...[{ file: undefined as OpenFile, text: code }, ...files.map((f) => ({ file: f.name as OpenFile, text: f.text }))].filter((f) => f.file !== file)];
  for (const f of all) {
    const found = asmNames(f.text).find((n) => n.name === word);
    if (found) return { file: f.file, at: found.at, length: word.length };
  }
  return undefined;
}

/** The pin that a word stands for: PB5, PORTB5, DDB5 and PINB5 are all B5. */
export const portAt = (source: string, at: number): string | undefined => {
  const word = wordAt(source, at, source.length)?.text;
  const found = word && /^(?:P|PORT|DD|PIN)([A-L][0-7])$/.exec(word)?.[1];
  return found ? `P${found}` : undefined;
};
