import { LIBRARIES, type Word, type Words } from '@coff/sketch';
import { piecesOf } from '../highlight.ts';
import { IMPORTS } from '../writing.ts';
import { startOfLine } from './cm-edit.ts';
import { IDF_VALUES, idfHeaders } from './cm-idf.ts';

/** How commands are called: which values they take, which one comes now, and what the editor writes when one is picked. */

export interface Param {
  name: string;
  /** It may be left out. */
  spare: boolean;
}

/** The parts between commas, without looking into brackets. */
function parted(list: string): string[] {
  const out = [''];
  let depth = 0;
  for (const c of list) {
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    if (c === ',' && !depth) out.push('');
    else out[out.length - 1] += c;
  }
  return out.map((p) => p.trim()).filter(Boolean);
}

/** The values in a way to write a command: `void tone(uint8_t pin, unsigned int hertz, unsigned long ms = 0)`. */
export function paramsOf(way: string, python: boolean): Param[] {
  const open = way.indexOf('(', way.search(/[\p{L}_][\p{L}\p{N}_]*\(/u));
  if (open < 0) return [];
  const list = parted(way.slice(open + 1, way.lastIndexOf(')')));
  if (!python) return list.map((p) => (p === '...' ? { name: '…', spare: true } : { name: /(\w+)\s*(?:=.*)?$/.exec(p)?.[1] ?? p, spare: p.includes('=') }));
  // What stands behind a star is only given by its name, and so can be left out.
  const star = list.findIndex((p) => p === '*');
  return list.flatMap((p, i) => (p === '*' || p === '/' || p.startsWith('**') ? [] : p.startsWith('*') ? [{ name: '…', spare: true }] : [{ name: p.replace(/\s*=.*$/, ''), spare: p.includes('=') || (star >= 0 && i > star) }]));
}

export interface Call {
  name: string;
  owner?: string;
  /** `lcd` in `LiquidCrystal lcd(12, 11, …)`: what stands in front of a new object. */
  type?: string;
  /** Where its bracket is. */
  open: number;
  /** Which value the place belongs to. */
  index: number;
  /** `freq` in `PWM(pin, freq=…)`. */
  named?: string;
}

const NO_CALL = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'elif', 'and', 'or', 'not', 'in', 'def']);

/** The same letters, but comments and texts are empty: brackets in them do not count. */
export const bareOf = (source: string, python: boolean): string => piecesOf(source, python).map(([w, ink]) => (ink === 'note' || ink === 'text' ? w.replace(/[^\n]/g, ' ') : w)).join('');

/** The call whose brackets a place stands in. */
export function callAt(source: string, at: number, python: boolean): Call | undefined {
  const bare = bareOf(source, python);
  let [depth, index] = [0, 0];
  for (let i = at - 1; i >= 0; i--) {
    const c = bare[i]!;
    if (')]}'.includes(c)) depth++;
    else if (c === '(' && !depth) {
      const m = /(?:([\p{L}_][\p{L}\p{N}_]*(?:\[[^[\]]*\])?)\s*(?:\.|->)\s*|([\p{L}_][\p{L}\p{N}_]*)\s+)?([\p{L}_][\p{L}\p{N}_]*)\s*$/u.exec(bare.slice(startOfLine(bare, i), i));
      if (!m || NO_CALL.has(m[3]!) || m[2] === 'def') return undefined;
      const part = source.slice(bare.lastIndexOf(',', at - 1) > i && index ? bare.lastIndexOf(',', at - 1) + 1 : i + 1, at);
      const named = python ? /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*=(?!=)/u.exec(part)?.[1] : undefined;
      return { name: m[3]!, open: i, index, ...(m[1] && { owner: m[1].replace(/\[.*/, '[]') }), ...(m[2] && { type: m[2] }), ...(named && { named }) };
    } else if ('([{'.includes(c)) {
      if (!depth) index = 0;
      // A list as a value: go on outside of it. A block: there is no call around it.
      if (!depth && c === '{' && !python && /[)\s;]$/.test(bare.slice(0, i).trimEnd().slice(-1))) return undefined;
      if (depth) depth--;
    } else if (!depth && c === ',') index++;
    else if (!depth && !python && c === ';') return undefined;
  }
  return undefined;
}

export interface Signature {
  name: string;
  owner?: string;
  params: Param[];
  /** The one that is written now. -1 when it takes no more. */
  now: number;
  open: number;
}

/** What the call at a place takes. When it can be written in several ways, the first one that has room. */
export function signatureAt(words: Words, source: string, at: number, python: boolean): Signature | undefined {
  const call = callAt(source, at, python);
  if (!call) return undefined;
  const made = !python && call.type ? words.all.get(call.type) : undefined;
  const name = source.slice(0, call.open).search(/[\p{L}\p{N}_]+\s*$/u);
  const behind = name > 0 ? words.behind?.(source.slice(0, name))?.get(call.name) : undefined;
  const word = made?.kind === 'class' ? made : behind ? behind : call.owner ? words.members.get(call.owner)?.get(call.name) : words.all.get(call.name);
  const ways = word?.ways.filter((w) => w.includes('(')).map((w) => paramsOf(w, python)) ?? [];
  if (!ways.length) return undefined;
  const params = ways.find((p) => p.length > call.index) ?? ways.toSorted((a, b) => b.length - a.length)[0]!;
  if (!params.length) return undefined;
  const open = params.findIndex((p) => p.name === '…');
  const now = call.named ? params.findIndex((p) => p.name === call.named) : call.index < params.length ? call.index : open;
  return { name: word!.name, ...(call.owner && !call.owner.endsWith('[]') && word !== made && { owner: call.owner }), params, now, open: call.open };
}

/** Values that belong to a place. The first is the usual one. */
const KNOWN: Record<string, readonly string[]> = {
  'pinMode.mode': ['OUTPUT', 'INPUT', 'INPUT_PULLUP'],
  'digitalWrite.value': ['HIGH', 'LOW'],
  'attachInterrupt.mode': ['RISING', 'FALLING', 'CHANGE'],
  'pulseIn.level': ['HIGH', 'LOW'],
  'shiftOut.order': ['MSBFIRST', 'LSBFIRST'],
  'shiftIn.order': ['MSBFIRST', 'LSBFIRST'],
  'begin.baud': ['9600', '115200'],
  'print.base': ['DEC', 'HEX', 'BIN'],
  'println.base': ['DEC', 'HEX', 'BIN'],
  'delay.ms': ['1000', '500', '100'],
  ...IDF_VALUES,
};
const KNOWN_PYTHON: Record<string, readonly string[]> = {
  'Pin.mode': ['Pin.OUT', 'Pin.IN'],
  'Pin.pull': ['Pin.PULL_UP', 'Pin.PULL_DOWN'],
  'irq.trigger': ['Pin.IRQ_FALLING', 'Pin.IRQ_RISING'],
  'value.x': ['1', '0'],
  // On a micro:bit.
  'show.image': ['Image.HEART', 'Image.HAPPY', 'Image.SAD', 'Image.YES', 'Image.NO', 'Image.ARROW_N'],
  'play.music': ['music.POWER_UP', 'music.JUMP_UP', 'music.BIRTHDAY', 'music.ODE'],
  'play.source': ['Sound.HAPPY', 'Sound.HELLO', 'Sound.GIGGLE', 'Sound.SAD'],
  'is_event.event': ['SoundEvent.LOUD', 'SoundEvent.QUIET'],
  'was_event.event': ['SoundEvent.LOUD', 'SoundEvent.QUIET'],
  'set_threshold.event': ['SoundEvent.LOUD', 'SoundEvent.QUIET'],
  'write_digital.value': ['1', '0'],
};
/** Values that are written although the command would do without. */
const WANTED = new Set(['Pin.mode', 'PWM.freq']);

export const valuesFor = (name: string, param: string, python: boolean, source = ''): readonly string[] => {
  const list = (python ? KNOWN_PYTHON : KNOWN)[`${name}.${param}`] ?? [];
  // Programs that begin with `import microbit` write `microbit.Image.HEART`.
  return python && /^[ \t]*import[ \t]+microbit\b/m.test(source) ? list.map((v) => v.replace(/^(?=Image|Sound)/, 'microbit.')) : list;
};

/** One place to fill in. The words of a program may have signs that mean something here. */
const place = (words: string): string => `\${${words.replace(/[{}\\]/g, '\\$&')}}`;

/**
 * What a picked command writes, with places to fill in: `digitalWrite(${pin}, ${HIGH});${}`. The last place is behind it.
 * Undefined: only its name.
 */
export function patternOf(word: Word, source: string, from: number, to: number, python: boolean): string | undefined {
  if (word.kind !== 'function' && !(python && word.kind === 'class') && !(word.kind === 'own' && word.ways[0]?.includes('('))) return undefined;
  if (source[to] === '(' || (python && IMPORTS.test(source.slice(0, from)))) return undefined;
  // Behind @ and in front of a colon only the name is wanted, and a class of Python is often named without being made.
  if (python && word.kind === 'class' && !word.ways.length) return undefined;
  const ways = word.ways.map((w) => paramsOf(w, python));
  // Of several ways the one that needs the least but something: print(value) and not println().
  const params = ways.toSorted((a, b) => need(a) - need(b)).find((p) => need(p)) ?? ways[0] ?? [];
  const wanted = params.filter((p) => p.name !== '…' && (!p.spare || WANTED.has(`${word.name}.${p.name}`)));
  const inside = wanted.map((p) => (word.name === 'attachInterrupt' && p.name === 'number' ? `digitalPinToInterrupt(${place('pin')})` : `${p.spare && p.name !== 'mode' ? `${p.name}=` : ''}${place(valuesFor(word.name, p.name, python, source)[0] ?? p.name)}`)).join(', ');
  const open = !wanted.length && params.length > 0;
  return `${word.name}(${inside || (open ? '${}' : '')})${isStatement(word, source, from, to, python) ? ';' : ''}${open ? '' : '${}'}`;
}

const need = (params: Param[]): number => params.filter((p) => !p.spare).length;

/** The command stands alone in its line and gives nothing back, so a semicolon follows. */
function isStatement(word: Word, source: string, from: number, to: number, python: boolean): boolean {
  if (python || !word.ways.some((w) => /^(?:void|size_t) /.test(w) || w.startsWith('uint8_t attach('))) return false;
  const before = source.slice(startOfLine(source, from), from).replace(/(?:[\w.]|->|::|\[[^[\]]*\]|\([^()]*\))*(?:\.|->|::)$/, '');
  return /^\s*$/.test(before) && /^[ \t]*(?:\n|$|\/\/|\})/.test(source.slice(to));
}

/** Headers that somebody would write into a program. The others only come along with them. */
const HEADERS = Object.keys(LIBRARIES).filter((n) => /^[\w.]+\.h$/.test(n) && !/^(?:Arduino|math|string|stdio|stdlib|stdint|stdbool|limits|float|stddef|inttypes|ctype)\.h$/.test(n) && Object.keys(LIBRARIES[n]!).length > 0);

/** What most programs begin with stands in front of its neighbours in the alphabet. */
const EVERYDAY = new Set('Servo Wire SPI SoftwareSerial LiquidCrystal LiquidCrystal_I2C Adafruit_SSD1306 Adafruit_NeoPixel DHT SD Stepper WiFi EEPROM'.split(' ').map((n) => `${n}.h`));
const byUse = (a: string, b: string): number => Number(EVERYDAY.has(b)) - Number(EVERYDAY.has(a)) || a.localeCompare(b);

/** Names of libraries behind `#include`, and where they go. Behind a `#` alone each brings its `lead` along. */
export function headersAt(source: string, at: number, own: readonly string[] = []): { from: number; to: number; names: string[]; lead: string } | undefined {
  const line = source.slice(startOfLine(source, at), at);
  const m = /^\s*#\s*include\s*([<"]?)([\w./]*)$/.exec(line);
  if (!m) {
    const sign = /^\s*(#(\w*))$/.exec(line);
    return sign && 'include'.startsWith(sign[2]!) && /^\s*(?:\n|$)/.test(source.slice(at)) ? { from: at - sign[1]!.length, to: at, names: [...own, ...idfHeaders(source, HEADERS.toSorted(byUse), '')], lead: '#include ' } : undefined;
  }
  const typed = m[2]!.toLowerCase();
  const rest = /^[\w./]*[>"]?/.exec(source.slice(at))![0];
  const names = [...own.filter((n) => n.toLowerCase().includes(typed)), ...idfHeaders(source, HEADERS.filter((n) => n.toLowerCase().includes(typed)).sort((a, b) => Number(b.toLowerCase().startsWith(typed)) - Number(a.toLowerCase().startsWith(typed)) || byUse(a, b)), typed)];
  return { from: at - m[2]!.length - m[1]!.length, to: at + rest.length, names, lead: '' };
}
