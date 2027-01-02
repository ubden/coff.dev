import { readPins, type PinsRead } from '@coff/sketch';
import { wantOf, type Want } from './links-read.ts';
import type { Place } from './types.ts';

/** Where the cursor stands: behind a sign, in a place for a pin, or in a comment where nobody wants to be helped. */

export interface Here {
  sign: '@' | '#' | '';
  /** What is typed so far, with its sign. */
  from: number;
  to: number;
  /** Without the sign. */
  query: string;
  /** The line in front of it. */
  before: string;
  /** Nothing else in front of it in its line, or in front of it in the block: a whole command goes here. */
  command: boolean;
  /** The program without what is typed, letter for letter as long. */
  blank: string;
}

const WORDS = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|R"\([\s\S]*?(?:\)"|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g;
const WORDS_PYTHON = /#[^\n]*|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g;

/** Does this place stand in a comment or between quotes? */
function hidden(source: string, at: number, python: boolean): boolean {
  for (const m of source.matchAll(python ? WORDS_PYTHON : WORDS)) {
    if (m.index >= at) return false;
    const end = m.index + m[0].length;
    if (end < at) continue;
    if (end > at) return true;
    const open = m[0][0]!;
    return open === '#' || m[0].startsWith('//') || ((open === '"' || open === "'") && (m[0].length < 2 || !m[0].endsWith(open)));
  }
  return false;
}

export function hereAt(source: string, at: number, python: boolean): Here | null {
  const start = source.lastIndexOf('\n', at - 1) + 1;
  const line = source.slice(start, at);
  const signed = /([#@])([\p{L}\p{N}_-]*)$/u.exec(line);
  const from = at - (signed ?? /[\p{L}\p{N}_]*$/u.exec(line)!)[0].length;
  const before = source.slice(start, from);
  const last = before.trimEnd().at(-1);
  if (signed) {
    // `#include` begins like this, and in Python every comment does.
    if (signed[1] === '#' && (python ? !last || !'(,=[<>+-*/%'.includes(last) : !last)) return null;
    if (/[\p{L}\p{N}_)\]'"]$/u.test(before)) return null;
  } else if (/[.\p{L}\p{N}_]$/u.test(before) || /^[\p{L}\p{N}_.]/u.test(source.slice(at))) return null;
  if (hidden(source, from, python)) return null;
  // A call can go on over several lines.
  const goesOn = !last && '(,['.includes(source.slice(0, start).trimEnd().at(-1) ?? ' ');
  return {
    sign: (signed?.[1] ?? '') as Here['sign'],
    from,
    to: at,
    query: signed ? signed[2]! : source.slice(from, at),
    before,
    command: (!last && !goesOn) || (!!last && (python ? /:\s*$/.test(before) && !/[[{(][^\])}]*$/.test(before) : /[;{}]\s*$/.test(before) || /\)\s+$/.test(before) || /\belse\s+$/.test(before) || /^\s*(?:case\b[^?]*|default\s*):\s*$/.test(before))),
    blank: source.slice(0, from) + ' '.repeat(at - from) + source.slice(at),
  };
}

/** A place that takes a pin. */
export interface Socket {
  wants: Want[];
  /** The constant whose value is written here. */
  defines?: string;
  /** Here the pin goes into brackets of its own: `attachInterrupt(digitalPinToInterrupt(2)`. */
  wrap?: string;
  /** How this place writes a pin, in programs for ESP-IDF. Undefined: this pin cannot stand here. */
  writes?: (pin: number) => string | undefined;
  /** The program, read with a pin in this place. */
  pins: PinsRead;
}

const NO_PINS = /^(?:if|while|for|switch|return|delay|delayMicroseconds|print|println|printf|map|constrain|min|max|abs|random|randomSeed|sleep|sleep_ms|sleep_us|range|len|int|str|float|write|lcd|millis|setCursor|setTextSize)$/;
const TYPE = '(?:const\\s+|constexpr\\s+|static\\s+|unsigned\\s+)*(?:int|byte|char|short|long|auto|(?:u?int(?:8|16|32)_t)|gpio_num_t)';
const NAMED = new RegExp(`(?:^|[;{}(,]|\\n)\\s*(?:${TYPE}\\s+(?:\\w+\\s*=[^;,]*,\\s*)*|)(\\w+)\\s*=\\s*$`);

/** Does a pin number belong here? Found out by putting one there and reading the program again. */
export function socketAt(source: string, here: Here, place: Place): Socket | undefined {
  const python = place.language === 'python';
  const { from, to, before } = here;
  const last = before.trimEnd().at(-1);
  const define = python ? null : /^\s*#\s*define\s+(\w+)\s+$/.exec(before);
  if (!define && (!last || !'(,={['.includes(last))) return undefined;
  const callee = /([\p{L}_][\p{L}\p{N}_]*)\s*(?:<[^<>]*>\s*)?\((?:[^()]|\([^()]*\))*$/u.exec(before)?.[1];
  if (last === '(' && callee && NO_PINS.test(callee)) return undefined;

  const name = define?.[1] ?? NAMED.exec(before)?.[1];
  const [head, tail] = [source.slice(0, from), source.slice(to)];
  const rest = /^[^\n]*/.exec(tail)![0];
  const unclosed = (before.match(/\(/g)?.length ?? 0) - (before.match(/\)/g)?.length ?? 0) - (rest.match(/\)/g)?.length ?? 0) + (rest.match(/\(/g)?.length ?? 0);
  const close = ')'.repeat(Math.max(0, unclosed));
  const end = python || define || /[;{]/.test(rest) ? '' : ';';
  const attempt = (more: string): Socket | undefined => {
    const text = `${head}0${more}${close && !rest.trim() ? close + end : ''}${close && !rest.trim() ? '' : rest.trim() ? '' : end}${tail}`;
    const pins = readPins(text, place.item, python ? 'python' : undefined);
    if (!pins) return undefined;
    const asks = pins.asks.filter((a) => a.pins.some((p) => p.at === from && !p.loop));
    const own = asks.find((a) => a.writes);
    if (asks.length) return { wants: asks.flatMap((a) => wantOf(a) ?? []), ...(name && { defines: name }), ...(own && { writes: own.writes! }), pins };
    if (name && (here.sign === '#' || /(?:^|_)pin\d*$|[a-z\d]Pin\d*$/i.test(name))) return { wants: [], defines: name, pins };
    return undefined;
  };
  const found = attempt('');
  if (found) return found;
  if (/\battachInterrupt\s*\(\s*$/.test(before)) {
    const pins = readPins(here.blank, place.item);
    return pins && { wants: [wantOf({ by: 'attachInterrupt' })!], wrap: 'digitalPinToInterrupt', pins };
  }
  // Calls that take several values are only known with all of them.
  const declared = !python && /[\p{L}_][\p{L}\p{N}_]*\s+[\p{L}_][\p{L}\p{N}_]*\s*\([^()]*$/u.test(before);
  if (callee && (declared || python || /^(?:begin|attach|setPins|[A-Z])/.test(callee)) && !/^\s*,/.test(rest)) return attempt(', 0') ?? (declared ? attempt(', 0, 0, 0') : undefined);
  return undefined;
}
