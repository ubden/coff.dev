import type { Item, Text } from '@coff/catalog';
import { PYTHON_KEYWORDS, wordsForPython, type Word, type Words } from '@coff/sketch';
import { COMMANDS, PYTHON_ORDER, pythonCommand } from './commands.ts';
import { highlight, plainWay } from './highlight.ts';

/** What the editor knows about the program that is being written: where a line belongs, which word comes next and what a word means. */

const KEYWORDS = ['if', 'else', 'for', 'while', 'switch', 'case', 'break', 'return', 'int', 'long', 'float', 'bool', 'byte', 'String', 'const', 'void', 'unsigned', 'true', 'false'];
/** Letters of a name before or behind a place. Python names may have letters such as ç and ı. */
const BEFORE = /[\p{L}\p{N}_]*$/u;
const BEHIND = /^[\p{L}\p{N}_]*/u;

/** What the word at the cursor means. */
export interface Help {
  name: string;
  way?: string | undefined;
  /** The program has made it itself, so nothing is known about it but how it is written. */
  own?: true;
  /** What it means, where that does not stand among the commands. */
  says?: Text;
}

/** The name in front of the dot at the end of a text. In C++ also `server->` and `BLEDevice::`, in Python also `leds[0].`, which is `leds[]`. */
export function ownerOf(before: string, python: boolean): string | undefined {
  const near = before.slice(before.lastIndexOf('\n') + 1);
  const m = (python ? /([\p{L}_][\p{L}\p{N}_]*)(\[[^[\]]*\])?\.$/u : /([\p{L}_][\p{L}\p{N}_]*)(?:\.|->|::)$/u).exec(near);
  return m?.[1] && m[1] + (m[2] ? '[]' : '');
}

/** A line of Python that brings names in. */
export const IMPORTS = /(?:^|\n)[ \t]*(?:from[ \t]+([\w.]+)[ \t]+)?import[ \t]+[^\n#]*$/;

/** How far the line after this one of a Python program is pushed in. */
export function indentAfter(line: string): string {
  const indent = /^[ \t]*/.exec(line)![0];
  const words = highlight(line, true).flatMap(([w, ink]) => (ink === 'note' ? [] : [w])).join('').trim();
  if (words.endsWith(':')) return `${indent}    `;
  // Nothing can follow these in the same block.
  return /^(?:return|break|continue|pass|raise)\b/.test(words) ? indent.replace(/ {1,4}$|\t$/, '') : indent;
}

/** `else` belongs below its `if`: the indent of that line, when `line` stands deeper. */
export function indentOfPartner(above: string, line: string): string | undefined {
  const word = /^[ \t]+(else|elif|except|finally)\b/.exec(line)?.[1];
  if (!word) return undefined;
  const partner = { else: /^(?:if|elif|for|while|try|except)\b/, elif: /^(?:if|elif)\b/, except: /^(?:try|except)\b/, finally: /^(?:try|except|else)\b/ }[word]!;
  const size = (l: string) => l.length - l.trimStart().length;
  let least = size(line);
  for (const l of above.split('\n').reverse()) {
    if (!l.trim() || /^\s*#/.test(l) || size(l) > least) continue;
    if (partner.test(l.trim())) return size(l) < size(line) ? l.slice(0, size(l)) : undefined;
    // What stands there is done with the blocks above it that are as deep.
    least = size(l) - 1;
  }
  return undefined;
}

/** Where the word begins that ends here. */
export const wordStart = (value: string, at: number): number => at - BEFORE.exec(value.slice(0, at))![0].length;

/** Inside a comment or a text nothing is suggested. */
export function isPlain(value: string, at: number, python: boolean): boolean {
  let done = 0;
  for (const [words, ink] of highlight(value.slice(0, at), python)) {
    done += words.length;
    if (done === at) return ink !== 'note' && ink !== 'text' && ink !== 'head';
  }
  return true;
}

export function suggest(words: Words, value: string, start: number, at: number, python: boolean, item: Item, most = 8): Word[] {
  if (!isPlain(value, at, python)) return [];
  const typed = value.slice(start, at);
  const owner = ownerOf(value.slice(0, start), python);
  const behind = words.behind?.(value.slice(0, start));
  if (!behind && !owner && /(?:\.|->|::)$/.test(value.slice(0, start))) return [];
  // Behind `from machine import` only the names of that module make sense.
  const module = python && !owner ? IMPORTS.exec(value.slice(0, start))?.[1] : undefined;
  const modules = python && !owner && !module && /(?:^|\n)[ \t]*(?:from|import)[ \t]+[\w., \t]*$/.test(value.slice(0, start));
  const from = behind ? behind.values() : owner ? words.members.get(owner)?.values() : module ? (words.inside?.(module) ?? wordsForPython(`import ${module}`, item).members.get(module.split('.')[0]!))?.values() : words.all.values();
  if (!from || (!owner && !behind && !typed)) return [];
  const low = typed.toLowerCase();
  // The word that is being typed is no suggestion, unless it stands somewhere else too.
  const whole = typed + BEHIND.exec(value.slice(at))![0];
  const alone = value.split(new RegExp(`(?<![\\p{L}\\p{N}_])${whole}(?![\\p{L}\\p{N}_])`, 'u')).length <= 2;
  const list = [...from, ...(owner || behind || module || modules ? [] : (python ? [...PYTHON_KEYWORDS] : KEYWORDS).map((name): Word => ({ name, kind: 'constant', ways: [] })))];
  const seen = new Set<string>();
  /** Where its explanation stands: what is used most is explained first. -1: nowhere. */
  const known = (w: Word): number => (python ? PYTHON_ORDER.indexOf(pythonCommand(value, w.name, owner ?? module) ?? '') : Object.hasOwn(COMMANDS, w.name) ? 0 : -1);
  // An object is there to do something with it: its constants come last.
  const last = (w: Word): number => (python && owner && w.kind === 'constant' && /^\p{Ll}/u.test(owner) ? 3 : 0);
  return list
    .filter((w) => w.name.toLowerCase().startsWith(low) && (!modules || w.kind === 'object') && !(w.kind === 'own' && (w.name === typed || (w.name === whole && alone))) && !seen.has(w.name) && seen.add(w.name))
    .map((w) => ({ w, place: known(w) }))
    .map(({ w, place }) => ({ w, place, at: rank(w, typed, place >= 0) + last(w) }))
    .sort((a, b) => a.at - b.at || (typed ? 0 : a.place - b.place) || a.w.name.length - b.w.name.length || a.w.name.localeCompare(b.w.name))
    .slice(0, most)
    .map(({ w }) => w);
}

/** The program's own names first, then commands that are explained, then the rest. */
const rank = (w: Word, typed: string, known: boolean): number => (w.name.startsWith(typed) ? 0 : 4) + (w.kind === 'own' ? 0 : known ? 1 : 2);

/** The command at the cursor, or the one whose brackets it stands in. */
export function helpAt(words: Words, value: string, caret: number, python: boolean): Help | null {
  const named = (name: string, end: number): Help | null => {
    const before = value.slice(0, end).replace(BEFORE, '');
    const [owner, behind] = [ownerOf(before, python), words.behind?.(before)?.get(name)];
    if (python) {
      const word = behind ? behind : owner ? words.members.get(owner)?.get(name) : words.all.get(name);
      // The program's own names mean what it has made of them.
      const known = word?.kind === 'own' ? undefined : pythonCommand(value, name, owner);
      if (!known && !word?.ways[0]) return null;
      return { name: known ?? name, way: word?.ways[0] ?? (owner ? `${owner}.${name}` : name) };
    }
    const word = behind ? behind : owner ? words.members.get(owner)?.get(name) : words.all.get(name);
    const full = owner ? `${owner}.${name}` : name;
    if (word?.kind === 'own' && word.ways[0]) return { name: full, way: plainWay(word.ways[0]), own: true };
    if (!word || (word.kind === 'own' && !(name in COMMANDS))) return !owner && Object.hasOwn(COMMANDS, name) ? { name } : null;
    const known = owner && !Object.hasOwn(COMMANDS, full) ? name : full;
    // A bare name explains nothing.
    return word.ways[0] || Object.hasOwn(COMMANDS, known) ? { name: known, way: word.ways[0] && plainWay(word.ways[0]) } : null;
  };
  // What stands behind an @ is a command too: `@asm_pio`.
  if (!isPlain(value, caret, python) && !(python && /(?:^|\n)[ \t]*@[\w.]*$/.test(value.slice(0, caret)))) return null;
  const end = caret + BEHIND.exec(value.slice(caret))![0].length;
  const here = /[\p{L}_][\p{L}\p{N}_]*$/u.exec(value.slice(0, end));
  const found = here && named(here[0], end);
  if (found) return found;
  let depth = 0;
  for (let i = caret - 1; i >= 0 && !(python ? endsLine(value, i) : /[;{}]/.test(value[i]!)); i--) {
    if (value[i] === ')') depth++;
    else if (value[i] === '(' && depth-- === 0) {
      const name = /([\p{L}_][\p{L}\p{N}_]*)\s*$/u.exec(value.slice(0, i));
      return name && named(name[1]!, name.index + name[1]!.length);
    }
  }
  return null;
}

/** The end of a line of Python, unless brackets or a comma say that it goes on. */
const endsLine = (value: string, at: number): boolean => value[at] === '\n' && !/[([{,\\]\s*$/.test(value.slice(value.lastIndexOf('\n', at - 1) + 1, at).replace(/#.*$/, ''));
