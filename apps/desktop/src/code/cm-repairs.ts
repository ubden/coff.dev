import type { Item, Text } from '@coff/catalog';
import { closest, isApp, LIBRARIES, wordsForPython, type More, type Problem } from '@coff/sketch';
import { COMMANDS } from '../commands.ts';
import { piecesOf } from '../highlight.ts';
import { indentOfPartner } from '../writing.ts';
import { bareOf } from './cm-calls.ts';
import { difference, endOfLine, placeAt, startOfLine } from './cm-edit.ts';
import type { Change, Edit } from './types.ts';

/** What was probably meant by a mistake: better words for it, and a button that puts it right. */

export interface Fix {
  label: Text;
  edit: Edit;
}

export interface Guess {
  fix?: Fix | undefined;
  /** Words that fit better than those of the problem. */
  says?: Text;
  /** Letters it is about. Without it, those of the problem. */
  range?: [from: number, to: number];
}

const words = (tr: string, en: string): Text => ({ tr, en });
/** Signs that are hard to see in a button are called by their name. */
const NAMES: Record<string, Text> = { ';': words('Noktalı virgül ekle', 'Add a semicolon'), ',': words('Virgül ekle', 'Add a comma') };
const put = (what: string): Text => NAMES[what] ?? words(`${what} ekle`, `Add ${what}`);
const make = (what: string): Text => words(`${what} yap`, `Change to ${what}`);
const drop = (what: string): Text => words(`${what} sil`, `Remove ${what}`);
const BRACKETS = words('Parantez ekle', 'Add the brackets');
const fix = (label: Text, ...changes: Change[]): Fix => ({ label, edit: { changes } });

const list = (words: string): string[] => words.split(' ');
const KEYWORDS = {
  arduino: list('if else for while do switch case default break continue return void int long short char bool boolean byte float double unsigned const static struct class enum String true false include define'),
  python: list('if elif else for while in not and or is break continue return def class import from as with try except finally raise pass lambda global True False None'),
};

/** `fro (int i = 0;` is told as a missing comma, because a keyword that is written wrong upsets what follows. These are the words of the line that could be one. */
function slips(source: string, from: number, to: number, python: boolean): Guess[] {
  const out: Guess[] = [];
  let at = 0;
  for (const [piece, ink] of piecesOf(source, python)) {
    if (at >= to) break;
    if (at >= from && (!ink || ink === 'command' || ink === 'head')) {
      const word = /^#?\s*([A-Za-z]+)$|^\s*#\s*([A-Za-z]+)/.exec(piece);
      const name = word?.[1] ?? word?.[2];
      const meant = name && closest(name, KEYWORDS[python ? 'python' : 'arduino']);
      if (meant && meant !== name) {
        const start = at + piece.indexOf(name);
        const range: Guess['range'] = [start, start + name.length];
        out.push({ range, says: words(`"${name}" bilinmiyor. "${meant}" mi demek istedin?`, `"${name}" is unknown. Did you mean "${meant}"?`), fix: fix(make(meant), { from: range[0], to: range[1], insert: meant }) });
      }
    }
    at += piece.length;
  }
  return out;
}

/** What people write who know another language, or who had no time: what it looks like in a line, and how the line should be. */
interface Habit {
  find: RegExp;
  by: string;
  /** Without it, the button says what stands there afterwards. */
  label?: Text;
  says?: Text;
}

const SIGN: Habit[] = [
  { find: /=>/, by: '>=', says: words('"=>" diye bir işaret yok. Büyük ya da eşit, ">=" ile yazılır.', 'There is no sign "=>". Greater or equal is written ">=".') },
  { find: /=</, by: '<=', says: words('"=<" diye bir işaret yok. Küçük ya da eşit, "<=" ile yazılır.', 'There is no sign "=<". Less or equal is written "<=".') },
];
const TEXTS: Habit[] = [
  { find: /(?<=\bprint(?:ln)?\([ \t]*)(?=[^)]*(?: |[^\x00-\x7f]))\p{L}[\p{L}\p{N}_ !?.:]*?(?=[ \t]*\))/u, by: '"$&"', label: words('Tırnak içine al', 'Put it in quotes'), says: words('Yazılacak metin tırnak içinde durur.', 'A text to write stands in quotes.') },
  { find: /(["'])([^"'\n]*)(?!\1)["'](?=[ \t]*(?:[),;]|$))/, by: '$1$2$1', label: words('Tırnağı düzelt', 'Put the quote right'), says: words('Bir metin hangi tırnakla başlarsa onunla biter.', 'A text ends with the same quote that it starts with.') },
  { find: /(?<=[(,+=][ \t]*)[^"'(),+=\s][^"'(),+=]*"(?=[ \t]*[),;+])/, by: '"$&', label: put('"'), says: words('Metnin başındaki " işareti eksik.', 'The text has no " at its start.') },
];
/** The names of commands and objects, not `else {` and not `Servo arm`. */
const COMMAND = `(?:\\w+\\.\\w+|(?!(?:${KEYWORDS.arduino.join('|')}|\\w+_t)\\b)[a-z]\\w*)`;
const HABITS: Habit[] = [
  ...SIGN,
  ...TEXTS,
  { find: /\b(?:elseif|elsif|elif)\b/, by: 'else if', says: words('Bu iki ayrı sözcükle yazılır: else if', 'It is written with two words: else if') },
  { find: /(?<==\s*)(-?\d+),(\d+)(?=\s*;)/, by: '$1.$2', says: words('Ondalık sayı virgülle değil noktayla yazılır.', 'A number with decimals has a point and no comma.') },
  { find: /:(?=\s*(?:\/\/.*)?$)/, by: ';', says: words('Komutun sonuna ":" değil ";" konur.', 'A command ends with ";" and not with ":".') },
  { find: /\b(if|while|for|switch)[ \t]+(?!\()([^{]+?)([ \t]*)(?=\{|$)/, by: '$1 ($2)$3', label: BRACKETS },
  { find: /\b((?:int|long|float|double|bool|boolean|byte|char|String|u?int\d+_t)[ \t]+\w+)[ \t]+(?=["'\d-])/, by: '$1 = ', label: put('='), says: words('Adla değerin arasında "=" eksik.', 'There is no "=" between the name and the value.') },
  { find: new RegExp(`^([ \\t]*${COMMAND})[ \\t]+(?![=([+\\-*/%<>&|.?])([^;={}/]+?)[ \\t]*;?([ \\t]*(?://.*)?)$`), by: '$1($2);$3', label: BRACKETS, says: words('Komuta verilen değerler parantez içinde durur.', 'The values for a command stand in brackets.') },
  { find: /(?<=[=(][ \t]*)([a-z]+[A-Z]\w*)[ \t]+(\w+)(?=[ \t]*[;)])/, by: '$1($2)', label: BRACKETS, says: words('Komuta verilen değerler parantez içinde durur.', 'The values for a command stand in brackets.') },
  { find: /(?<=\b(?:if|while)[ \t]*\([^;{}]*?[^=!<>\s][ \t]*)=(?!=)/, by: '==', label: make('=='), says: words('Tek "=" değer verir, karşılaştırmaz. Karşılaştırmak için "==" yaz.', 'A single "=" sets a value. Write "==" to compare.') },
  { find: /\b(for[ \t]*\([^;,(){}]*)[;,]([^;,(){}]*)[;,]([^;,{}]*\))/, by: '$1;$2;$3', label: words('Noktalı virgülle ayır', 'Put semicolons between them') },
  { find: /^([ \t]*)include(?=[ \t]*[<"])/, by: '$1#include', says: words('Bu satır # ile başlar: #include', 'This line starts with a #: #include') },
  { find: /^[ \t]*#[ \t]*include[ \t]+([\w./]+)[ \t]*$/, by: '#include <$1>' },
  { find: /^([ \t]*)#(?![ \t]*(?:include|define|undef|if|ifdef|ifndef|elif|else|endif|pragma)\b)/, by: '$1//', label: make('//'), says: words('Açıklamalar "//" ile başlar.', 'Notes start with "//".') },
];
const HABITS_PYTHON: Habit[] = [
  ...SIGN,
  ...TEXTS,
  { find: /'([^'"]*)'(\w[^'"]*)'/, by: '"$1\'$2"', label: words('Çift tırnak kullan', 'Use double quotes'), says: words("Metnin içindeki ' onu erken bitiriyor. Dışına çift tırnak koy.", "The ' inside ends the text too early. Put double quotes around it.") },
  { find: /\bfor[ \t]*\([ \t]*(?:int[ \t]+)?(\w+)[ \t]*=[ \t]*0[ \t]*;[ \t]*\1[ \t]*<[ \t]*(\w+)[ \t]*;[^)]*\)[ \t]*[:{]?/, by: 'for $1 in range($2):', says: words("Python'da for şöyle yazılır: for i in range(5):", 'Python writes for like this: for i in range(5):') },
  { find: /^([ \t]*(?:if|elif|else|while|for|def|class)\b[^{]*?)[ \t]*\{[ \t]*$/, by: '$1:', label: make(':') },
  { find: /\brange[ \t]+(\w+)/, by: 'range($1)', label: BRACKETS, says: words('range parantez ister: range(5)', 'range needs brackets: range(5)') },
];

/** What may have been meant in the line of a problem. Whether it was shows when the program is read with it. */
export function guesses(source: string, problem: Problem, python: boolean): Guess[] {
  const from = startOfLine(source, placeAt(source, problem.line, problem.col));
  const to = endOfLine(source, from);
  const line = source.slice(from, to);
  const out = slips(source, from, to, python);
  for (const { find, by, label, says } of python ? HABITS_PYTHON : HABITS) {
    const better = line.replace(find, by);
    const change = difference(line, better);
    if (!change) continue;
    const m = find.exec(line)!;
    const lead = /^\s*/.exec(m[0])![0].length;
    out.push({ fix: fix(label ?? make(better.slice(m.index, m.index + m[0].length + better.length - line.length)), { from: from + change.from, to: from + change.to, insert: change.insert }), range: [from + m.index + lead, from + m.index + m[0].trimEnd().length], ...(says && { says }) });
  }
  const own = !python && objectFor(source, problem);
  if (own) out.push(own);
  // `if (dark) {` and then `else {` without a `}` between them is told of the bracket at the top.
  if (/^This "\{" is never closed/.test(problem.text.en)) {
    for (const m of source.matchAll(/(?<=[;{][ \t]*\n[ \t]*)else\b/g)) out.push({ range: [m.index, m.index + 4], says: words('Bu "else" önünde "}" eksik.', 'A "}" is missing in front of this "else".'), fix: fix(put('}'), { from: m.index, to: m.index, insert: '} ' }) });
  }
  // `void setup()` or `if (dark)`, lines further in, and then a `}`: that one is right, and the one that opens is missing.
  if (/^There is one "\}" too many/.test(problem.text.en)) {
    for (const m of source.matchAll(/^([ \t]*)((?:(?:void|int|long|float|bool|String)[ \t]+\w+[ \t]*|(?:else[ \t]+)?(?:if|for|while)[ \t]*)\([^{}\n]*\)|else)[ \t]*\n(?:\1[ \t]+\S[^\n]*\n|[ \t]*\n)+\1\}/gm)) {
      const [from, to] = [m.index + m[1]!.length, m.index + m[1]!.length + m[2]!.length];
      out.push({ range: [from, to], says: words('Bu satırın sonunda "{" eksik.', 'The "{" at the end of this line is missing.'), fix: fix(put('{'), { from: to, to, insert: ' {' }) });
    }
  }
  return out;
}

/** `servo.write(90)` in a program that never made a `servo`. */
function objectFor(source: string, problem: Problem): Guess | undefined {
  const name = /^"(\w+)" is unknown/.exec(problem.text.en)?.[1];
  const at = placeAt(source, problem.line, problem.col);
  const type = name && source[at + name.length] === '.' ? [...HOMES.keys()].find((k) => k !== name && k.toLowerCase() === name.toLowerCase()) : undefined;
  if (!type) return undefined;
  const { from, insert } = include(source, HOMES.get(type)!).edit.changes[0]!;
  const there = new RegExp(`^[ \\t]*#[ \\t]*include[ \\t]*[<"]${HOMES.get(type)!.replace('.', '\\.')}`, 'm').test(source);
  return { says: words(`"${name}" bilinmiyor. Önce en üstte oluşturulur: ${type} ${name};`, `"${name}" is unknown. It has to be made at the top first: ${type} ${name};`), fix: fix(put(`${type} ${name};`), { from, to: from, insert: `${there ? '' : insert}${type} ${name};\n` }) };
}

/** Letters that come by themselves on a Turkish keyboard, and that a name of C++ cannot have. */
const PLAIN: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' };

/** `int ışık`: the name with plain letters, everywhere in the program. `İnt` becomes `int`. */
function plainName(source: string, at: number): Guess | undefined {
  if (!(source[at]! in PLAIN)) return undefined;
  const from = at - /[\p{L}\p{N}_]*$/u.exec(source.slice(0, at))![0].length;
  const name = /^[\p{L}\p{N}_]+/u.exec(source.slice(from))![0];
  const bare = name.replace(/[^\x00-\x7f]/g, (c) => PLAIN[c] ?? c);
  const known = [...KEYWORDS.arduino, ...Object.keys(COMMANDS)].find((k) => k.toLowerCase() === bare.toLowerCase());
  const to = known ?? bare;
  const changes = [...bareOf(source, false).matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${name}(?![\\p{L}\\p{N}_])`, 'gu'))].map((m) => ({ from: m.index, to: m.index + name.length, insert: to }));
  return { range: [from, from + name.length], says: words(`"${name}" olmaz: adlarda ç, ğ, ı, İ, ö, ş, ü kullanılmaz.`, `"${name}" does not work: names cannot have letters such as ç, ğ, ı, İ, ö, ş, ü.`), fix: fix(make(to), ...changes) };
}

/** Curly quotes come along when a program is copied out of a document. */
const QUOTES: [RegExp, string][] = [
  [/[“”„‟″]/g, '"'],
  [/[‘’‚′]/g, "'"],
];

function straight(source: string): Fix {
  const changes = QUOTES.flatMap(([signs, plain]) => [...source.matchAll(signs)].map((m) => ({ from: m.index, to: m.index + 1, insert: plain })));
  return fix(words('Tırnakları düzelt', 'Straighten the quotes'), ...changes.sort((a, b) => a.from - b.from));
}

/** What a mistake needs, read out of what it says. Empty when that is not clear. */
export function repair(source: string, problem: Problem, python: boolean): Guess {
  const at = placeAt(source, problem.line, problem.col);
  const says = problem.text.en;
  const end = at + problem.length;
  const marked = source.slice(at, end);
  const named = (pattern: RegExp): string | undefined => pattern.exec(says)?.[1];
  /** Puts `to` in the place of the marked letters, or of `what` among them. */
  const instead = (to: string, what = marked): Fix | undefined => {
    const inside = marked.indexOf(what);
    return inside < 0 || !what ? undefined : fix(make(to), { from: at + inside, to: at + inside + what.length, insert: to });
  };

  const better = leftOver(source, says, at) ?? (python ? undefined : unfinished(source, says, at) ?? betterWords(source, says, at, end, instead));
  if (better) return better;
  const module = named(/^No module called (\S+) is known/);
  const near = named(/(?:Did you mean|The file is called) "?([\w./-]+)"?[?.]/);
  const quoted = named(/^A file of your own is included with quotes: #include ("[^"]+")/);
  const way = named(/Write it like this: #include ("[^"]+")$/);
  const plain = named(/^The MicroPython of the micro:bit has no f-strings\. Write it like this: (.+)$/);
  let found: Fix | undefined;
  if (plain) found = instead(plain);
  else if (way) found = instead(way, `"${named(/^"([^"]+)"/)}"`);
  else if (quoted) found = instead(quoted, `<${quoted.slice(1, -1)}>`);
  else if (near && module) {
    // Of `from machin import Pin` only the first word is marked.
    const from = marked === module ? at : source.indexOf(module, at + marked.length);
    if (from >= 0 && from < endOfLine(source, at)) found = fix(make(near), { from, to: from + module.length, insert: near });
  } else if (near) found = instead(near, named(/^"([^"]+)" (?:is unknown|was not found)/) ?? (python ? /[\p{L}\p{N}_]+/u.exec(marked)?.[0] : marked));
  else if (/quote/.test(says) && /[“”„‟″‘’‚′]/.test(source)) found = straight(source);
  else found = (python ? repairPython : repairSketch)(source, says, at, end, marked, named, instead);
  return found ? { fix: found } : {};
}

/** An `@` that opened the list, and then nothing was picked from it. Python looks for a function below it. */
function leftOver(source: string, says: string, at: number): Guess | undefined {
  if (!/^The sign "@"|^This line is not finished|^Below a line with @|^A value is missing before @/.test(says)) return undefined;
  const from = source.lastIndexOf('@', at);
  const word = from < 0 || source.slice(from, at).split('\n').length > 2 ? undefined : /^@[\p{L}\p{N}_-]*/u.exec(source.slice(from))![0];
  return word ? { range: [from, from + word.length], says: words('"@" yalnız bir liste açar, programda kalmaz. Listeyi yeniden açmak için: Ctrl+Boşluk', '"@" only opens a list and does not stay in the program. To open the list again: Ctrl+Space'), fix: fix(drop(word), { from, to: from + word.length, insert: '' }) } : undefined;
}

/** `int a =` or `servo.`: what is missing is told of the letters behind it, often of the `}` below. It is missing where the line breaks off. */
function unfinished(source: string, says: string, at: number): Guess | undefined {
  const name = /^A name follows after "\."/.test(says);
  if (!name && !/^A value is needed here, not/.test(says)) return undefined;
  const text = bareOf(source.slice(0, at), false).trimEnd();
  if (endOfLine(source, text.length) >= at) return undefined;
  const header = /\b(?:(?:if|for|while)[ \t]*\([^\n]*\)|else)$/.exec(text);
  if (header) return { range: [header.index, text.length], says: words('Bu satırın altına çalışacak bir komut gelmeli.', 'A command to run has to follow below this line.') };
  const last = /(?:\breturn|[-+*/%=<>!&|^?.,]+)$/.exec(text)?.[0];
  if (!last) return undefined;
  const range: Guess['range'] = [text.length - last.length, text.length];
  if (last === 'return') return { range, says: words('Bu satırın sonunda noktalı virgül (;) eksik.', 'A semicolon (;) is missing at the end of this line.'), fix: fix(put(';'), { from: text.length, to: text.length, insert: ';' }) };
  return { range, ...(!name && { says: words(`Bu satır yarım kalmış: "${last}" işaretinden sonra bir değer eksik.`, `This line is not finished: a value is missing after "${last}".`) }) };
}

/** Names that need other words than "a variable has to be declared". */
function betterWords(source: string, says: string, at: number, end: number, instead: (to: string, what?: string) => Fix | undefined): Guess | undefined {
  const told = (says: Text, fix?: Fix): Guess => ({ says, ...(fix && { fix }) });
  if (/^The sign "/.test(says)) return plainName(source, at);
  const name = /^(?:"(\w+)" is unknown|There is no function named "(\w+)")/.exec(says)?.slice(1).find(Boolean);
  if (!name) return undefined;
  if (/^print(?:ln)?$/.test(name) && isApp(source)) return told(words('ESP-IDF’de seri ekrana printf ile yazılır: printf("%d\\n", x);', 'In ESP-IDF printf writes to the serial monitor: printf("%d\\n", x);'), instead('printf'));
  if (/^print(?:ln|f)?$/.test(name)) return told(words('Seri ekrana Serial.print ile yazılır.', 'Serial.print writes to the serial monitor.'), instead(name === 'println' ? 'Serial.println' : 'Serial.print'));
  if (/^D\d+$/.test(name)) return told(words(`Bu kartta pinler yalnız numarayla yazılır: ${name.slice(1)}`, `The pins of this board are written with their number alone: ${name.slice(1)}`), instead(name.slice(1)));
  if (/^A\d+$/.test(name)) return told(words(`Bu kartta ${name} adında bir pin yok.`, `This board has no pin called ${name}.`));
  // Nobody wants `int lcd = 0;` for `lcd.print("a")`.
  if (/ A variable has to be declared/.test(says) && source[end] === '.') return told(words(`"${name}" bilinmiyor. Önce en üstte oluşturulmalı, örneğin: Servo kol;`, `"${name}" is unknown. It has to be made at the top first, for example: Servo arm;`));
  // Somebody who writes `println(merhaba)` wants to see that word.
  if (/ A variable has to be declared/.test(says) && /\bprint(?:ln)?\([ \t]*$/.test(source.slice(startOfLine(source, at), at)) && /^[ \t]*[),]/.test(source.slice(end)))
    return told(words(`"${name}" bilinmiyor. Metinse tırnak içine yaz, değişkense önce tanımla: int ${name} = 0;`, `"${name}" is unknown. A text stands in quotes, a variable has to be declared first: int ${name} = 0;`), instead(`"${name}"`));
  return undefined;
}

/** What the types of other languages are called here. */
const FOREIGN = new Map(Object.entries({ integer: 'int', number: 'int', var: 'int', let: 'int', auto: 'int', str: 'String', text: 'String', real: 'float' }));

type Repair = (source: string, says: string, at: number, end: number, marked: string, named: (pattern: RegExp) => string | undefined, instead: (to: string, what?: string) => Fix | undefined) => Fix | undefined;

const repairSketch: Repair = (source, says, at, end, marked, named, instead) => {
  const insert = (from: number, text: string, label = put(text.trim())) => fix(label, { from, to: from, insert: text });
  if (says.startsWith('Single quotes hold one character')) return fix(words('Çift tırnak kullan', 'Use double quotes'), { from: at, to: end, insert: `"${marked.slice(1, -1)}"` });
  if (/^This should be a character/.test(says) && /^"[\x20-\x7e]"$/.test(marked)) return instead(`'${marked[1]}'`);
  // `void setup()` without its block needs the bracket and no semicolon.
  if (says.startsWith('A semicolon (;) is missing')) return insert(at, /^(?:void|int|long|float|bool|String)[ \t]+\w+[ \t]*\([^;{}]*\)[ \t]*$/.test(source.slice(startOfLine(source, at), at)) ? ' {' : ';');
  if (/^A #define line has no/.test(says)) return fix(drop(marked), { from: at, to: end + /^[ \t]*/.exec(source.slice(end))![0].length, insert: '' });
  const bare = named(/^The library "(\w+)" is not here yet/);
  if (bare && `${bare}.h` in LIBRARIES) return fix(make(`<${bare}.h>`), { from: at + marked.indexOf(bare), to: at + marked.indexOf(bare) + bare.length, insert: `${bare}.h` });
  if (/^A "case" line ends with a colon/.test(says)) return insert(at, ':');
  // `void setup {`, `setup() {`, and `void setup();` with its block below.
  if (/^The variable "\w+" cannot have the type "void"/.test(says) && /^\s*\{/.test(source.slice(end))) return insert(end, '()');
  if (/^The function lacks its type/.test(says)) return insert(at, 'void ');
  const before = source.slice(0, at).trimEnd();
  if (marked === '{' && /^This line stands outside/.test(says) && /^\w[^\n;]*\);$/m.test(before.slice(startOfLine(before, before.length)))) return fix(drop(';'), { from: before.length - 1, to: before.length, insert: '' });
  const function_ = named(/The name of this function should be "(\w+)"/);
  if (function_) return instead(function_);
  const header = named(/^Write #include <([^>]+)> at the top/) ?? homeOf(named(/^There is no type named "(\w+)"/) ?? named(/^"(\w+)" is unknown/));
  if (header) return include(source, header);
  const type = named(/^There is no type named "(\w+)"/);
  if (type) {
    const other = FOREIGN.get(type.toLowerCase()) ?? closest(type, ['int', 'long', 'float', 'double', 'bool', 'byte', 'char', 'String', 'void', 'unsigned', ...HOMES.keys()]);
    return other ? instead(other) : undefined;
  }
  if (/brackets are missing/.test(says)) {
    // `delay[100]`: the wrong kind of brackets.
    const square = /^\s*\[([^[\]\n]*)\]/.exec(source.slice(end));
    return square ? fix(make('( )'), { from: end + square[0].indexOf('['), to: end + square[0].length, insert: `(${square[1]})` }) : insert(end, '()');
  }
  // `pinMode(13 OUTPUT)`
  if (/^Values are separated by commas/.test(says)) return insert(at, ',');
  // `count = 0;` where nothing of that name was made before.
  if (/^"\w+" is unknown\. A variable has to be declared/.test(says) && /^\s*(?:for\s*\(\s*)?$/.test(source.slice(startOfLine(source, at), at)) && /^\s*=(?!=)/.test(source.slice(end))) return insert(at, 'int ', words('Başına int ekle', 'Add int in front'));
  if (/is declared here already/.test(says)) {
    const from = startOfLine(source, at);
    const type = /^(\s*)((?:[A-Za-z_][\w:]*\s+)+)$/.exec(source.slice(from, at));
    return type && /^\s*=/.test(source.slice(end)) ? fix(drop(type[2]!.trim()), { from: from + type[1]!.length, to: at, insert: '' }) : undefined;
  }
  if (/^There is no "then"/.test(says)) return fix(drop('then'), { from: at, to: end + (/^\s/.test(source.slice(end)) ? 1 : 0), insert: '' });
  if (/^A single "="/.test(says)) return instead('==', '=');
  if (/^"==" compares/.test(says)) return instead('=', '==');
  if (/^This semicolon ends/.test(says)) return fix(drop(';'), { from: at, to: at + 1, insert: '' });
  if (/^With whole numbers/.test(says)) {
    const number = /\d\s*$/.exec(source.slice(0, at));
    return number ? insert(number.index + 1, '.0') : undefined;
  }
  if (/^This does not add a number to the end of the text|^Two texts cannot be added/.test(says)) {
    const text = /"(?:\\.|[^"\\\n])*"\s*$/.exec(source.slice(startOfLine(source, at), at))?.[0];
    if (!text) return undefined;
    const from = at - text.length;
    return fix(make(`String(${text.trim()})`), { from, to: from, insert: 'String(' }, { from: from + text.trimEnd().length, to: from + text.trimEnd().length, insert: ')' });
  }
  const lost = named(/^The program has no "(void \w+\(\))"/);
  if (lost) return insert(source.length, `${source.endsWith('\n') || !source ? '' : '\n'}\n${lost} {\n}\n`, put(lost));
  if (/^The closing bracket "\)" is missing/.test(says)) return insert(at, ')');
  if (/^This "[([]" is never closed/.test(says)) {
    // `if (a == 1 {`: what follows is no part of it.
    const block = marked === '(' && /\b(?:if|for|while|switch)\s*$/.test(source.slice(startOfLine(source, at), at)) ? source.slice(at, endOfLine(source, at)).indexOf('{') : -1;
    const [stop, partner] = [block > 0 ? at + source.slice(at, at + block).trimEnd().length : tailOf(source, at), marked === '[' ? ']' : ')'];
    // A line that breaks off lacks both.
    const alone = /^[ \t]*(?!if\b|for\b|while\b|switch\b|else\b)[\w.]+\s*$/.test(source.slice(startOfLine(source, at), at)) && /^\s*$/.test(source.slice(stop, endOfLine(source, at)));
    return insert(stop, alone ? `${partner};` : partner);
  }
  if (/^This "\{" is never closed/.test(says)) return /[=,{]\s*$/.test(source.slice(0, at)) ? insert(tailOf(source, at), '}') : closeBlock(source, at);
  if (/^The text has no " at its end/.test(says)) return insert(textEnd(source, at), '"');
  if (/^There is one ".*" too many/.test(says)) return fix(drop(marked), { from: at, to: end, insert: '' });
  return undefined;
};

/** In front of `;` or at the end of the line, without what is only a comment. */
function tailOf(source: string, at: number): number {
  const rest = source.slice(at, endOfLine(source, at)).replace(/\/\/.*$/, '');
  return at + rest.replace(/[\s;{]+$/, '').length;
}

/** A text that is not closed ends in front of the brackets and signs at the end of its line. */
function textEnd(source: string, at: number): number {
  const rest = source.slice(at, endOfLine(source, at));
  const bare = rest.replace(/[\s;)\]},:]+$/, '');
  return at + (bare.length > 1 ? bare.length : rest.length);
}

/** The next function begins at the start of a line: the bracket belongs in front of it. Otherwise at the end. */
function closeBlock(source: string, at: number): Fix {
  let from = endOfLine(source, at);
  while (from < source.length) {
    const line = source.slice(from + 1, endOfLine(source, from + 1));
    if (/^[A-Za-z_][\w<>:*& ]*\([^;]*\)\s*\{?/.test(line) && /^[A-Za-z_][\w<>:*&]*\s+[\w*&]/.test(line)) break;
    from = endOfLine(source, from + 1);
  }
  const place = from - (/\s*$/.exec(source.slice(0, from))![0].length);
  return fix(put('}'), { from: place, to: place, insert: '\n}' });
}

/** The header that brings a class or an object. */
const HOMES = new Map(
  Object.entries(LIBRARIES)
    .filter(([name]) => name && !name.includes('/'))
    .flatMap(([name, lib]) => [...Object.keys(lib.classes ?? {}), ...Object.keys(lib.objects ?? {})].map((own): [string, string] => [own, name]))
    .toReversed(),
);
const homeOf = (name: string | undefined): string | undefined => (name === undefined ? undefined : HOMES.get(name));

function include(source: string, header: string): Fix {
  const line = `#include <${header}>`;
  const last = [...source.matchAll(/^[ \t]*#[ \t]*include[^\n]*\n?/gm)].at(-1);
  // Behind what says at the top what the program is for.
  const top = last ? last.index + last[0].length : /^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)[ \t]*\n)*/.exec(source)![0].length;
  return fix(put(line), { from: top, to: top, insert: last && !last[0].endsWith('\n') ? `\n${line}` : `${line}\n` });
}

const repairPython: Repair = (source, says, at, end, marked, named, instead) => {
  const insert = (from: number, text: string, label = put(text.trim())) => fix(label, { from, to: from, insert: text });
  const line = /This line is missing at the top of the program: ((?:from [\w.]+ )?import (?:\w+|\*))/.exec(says)?.[1];
  if (line) return bring(source, line);
  const other = named(/Python writes it like this: (True|False|None|Pin\.\w+|[01])$/) ?? (source[end] === '(' ? named(/Python writes it like this: (time\.\w+)\(/) : undefined);
  if (other) return instead(other);
  if (/^The name \S+ is not known\. A variable needs/.test(says) && /\bprint\([ \t]*$/.test(source.slice(startOfLine(source, at), at)) && /^[ \t]*[),]/.test(source.slice(end))) return instead(`"${marked}"`);
  if (/^The colon \(:\) at the end/.test(says)) return insert(at, ':');
  if (/^After the name of a function come brackets/.test(says)) return insert(at, '()');
  const from = startOfLine(source, at);
  const lead = /^[ \t]*/.exec(source.slice(from))![0];
  if (/have to start further in/.test(says)) {
    const stop = endOfLine(source, at);
    // Nothing follows below the line with the colon.
    if (/:\s*(?:#.*)?$/.test(source.slice(from, stop)) && !source.slice(stop).trim()) return insert(stop, `\n${lead}    pass`);
    // The lines that stand together with this one most likely belong there too.
    const changes: Change[] = [];
    for (let i = from; i < source.length; i = endOfLine(source, i) + 1) {
      const line = source.slice(i, endOfLine(source, i));
      if (!line.trim() || !line.startsWith(lead)) break;
      changes.push({ from: i, to: i, insert: '    ' });
    }
    return fix(words('4 boşluk içeri al', 'Move it 4 spaces in'), ...changes);
  }
  if (/^This line starts too far in|^The space at the start of this line fits none/.test(says)) {
    const above = source.slice(0, Math.max(0, from - 1)).split('\n').findLast((l) => l.trim());
    if (above === undefined) return undefined;
    return fix(words('Üstteki satırla aynı hizaya al', 'Line it up with the line above'), { from, to: from + lead.length, insert: /^[ \t]*/.exec(above)![0] });
  }
  if (/ belongs to no "/.test(says)) {
    const indent = indentOfPartner(source.slice(0, from), source.slice(from, endOfLine(source, from)));
    return indent === undefined ? undefined : fix(words('Kendi bloğuyla aynı hizaya al', 'Line it up with its own block'), { from, to: from + lead.length, insert: indent });
  }
  if (/^Python does not write the kind of a variable/.test(says)) return fix(drop(marked), { from: at, to: end + /^[ \t]*/.exec(source.slice(end))![0].length, insert: '' });
  if (/^This bracket is too much/.test(says)) return fix(drop(marked), { from: at, to: end, insert: '' });
  if (/^Python writes functions with def/.test(says)) return instead('def');
  if (/^Spaces and tabs are mixed/.test(says)) {
    const changes = [...source.matchAll(/^[ \t]*\t[ \t]*/gm)].map((m) => ({ from: m.index, to: m.index + m[0].length, insert: m[0].replace(/ *\t/g, '    ') }));
    return changes.length ? fix(words('Sekmeleri boşluk yap', 'Turn tabs into spaces'), ...changes) : undefined;
  }
  if (/^A single = gives a value\. To compare/.test(says)) return instead('==', '=');
  if (/^== compares two values and does nothing/.test(says)) return instead('=', '==');
  if (/ needs brackets: (?:print|input)\(/.test(says)) {
    const stop = tailOfPython(source, at);
    const word = /(?:print|input)([ \t]*)$/.exec(source.slice(0, at));
    return word ? fix(words('Parantez ekle', 'Add the brackets'), { from: at - word[1]!.length, to: at, insert: '(' }, { from: stop, to: stop, insert: ')' }) : undefined;
  }
  const partner = named(/^This bracket was never closed: a (.) is missing/);
  if (partner) {
    const stop = tailOfPython(source, at);
    // `if f(1:` needs it in front of the colon.
    return insert(source[stop - 1] === ':' ? stop - 1 : stop, partner);
  }
  const quote = named(/^This text was never closed: a (\S+) is missing/);
  if (quote) return insert(textEnd(source, at), quote);
  const word = named(/^Python writes "(\w+)" instead of/);
  if (word) return fix(make(word), { from: at, to: end, insert: word === 'not' ? 'not ' : word });
  if (/^In Python notes start with #/.test(says)) return instead('#', '//');
  if (/^Python has no (?:\+\+|--)/.test(says)) {
    const from = source.lastIndexOf(marked[0]!, at - 1) === at - 1 ? at - 1 : at;
    return fix(make(`${marked[0]}= 1`), { from, to: from + 2, insert: ` ${marked[0]}= 1` });
  }
  if (/^\w+\(\.\.\.\) does not run on its own\. Write await/.test(says)) return insert(at, 'await ');
  if (/needs brackets to be called: /.test(says)) return insert(end, '()');
  const small = named(/^The words of Python are written with small letters: not "\w+" but "(\w+)"/);
  if (small) return instead(small);
  if (/^Not equal is written !=/.test(says)) return instead('!=');
  if (/^Multiplication is written with \*/.test(says)) return instead('*');
  if (/^This is a long dash/.test(says)) return instead('-');
  const split = /^(\S+)\s+=/.exec(source.slice(at, endOfLine(source, at)));
  if (/ without a space: /.test(says) && split) return fix(make(`${split[1]}=`), { from: at, to: at + split[0].length, insert: `${split[1]}=` });
  return undefined;
};

/** The end of a line of Python without its comment. */
const tailOfPython = (source: string, at: number): number => {
  const rest = source.slice(at, endOfLine(source, at));
  return at + rest.replace(/#[^"']*$/, '').trimEnd().length;
};

/** Puts `import time` or `from machine import Pin` at the top, and into the line that is there already. */
function bring(source: string, line: string): Fix {
  const [, module, name] = /^from ([\w.]+) import (\w+)$/.exec(line) ?? [];
  const same = module && new RegExp(`^from[ \\t]+${module.replace(/\./g, '\\.')}[ \\t]+import[ \\t]+(?!\\*)[\\w, \\t]*\\w`, 'm').exec(source);
  if (same) return fix(put(name!), { from: same.index + same[0].length, to: same.index + same[0].length, insert: `, ${name}` });
  const last = [...source.matchAll(/^(?:from|import)[ \t][^\n]*\n?/gm)].at(-1);
  const top = last ? last.index + last[0].length : /^(?:\s*(?:#[^\n]*|"""[\s\S]*?""")[ \t]*\n)*/.exec(source)![0].length;
  return fix(put(line), { from: top, to: top, insert: last && !last[0].endsWith('\n') ? `\n${line}` : `${line}\n` });
}

/** Names behind a dot, and names of an import, that this library does not have. Python itself only notices when it gets there. `main`: the program itself when `source` is another file of it. */
export function strangers(source: string, item: Item, more?: More, main = ''): (Guess & Required<Pick<Guess, 'says' | 'range'>>)[] {
  const out: ReturnType<typeof strangers> = [];
  const bare = bareOf(source, true);
  const { members, inside, loose } = wordsForPython(source, item, more);
  /** What one file of a program puts into a module, another one may read: `state.count = 0`. */
  const put = new Set([source, main, ...(more?.files ?? []).filter((f) => f.name.endsWith('.py')).map((f) => f.text)].flatMap((t) => [...bareOf(t, true).matchAll(/\.([\p{L}_][\p{L}\p{N}_]*)[ \t]*=(?!=)/gu)].map((m) => m[1]!)));
  const own = new Set([...bare.matchAll(/^[ \t]*import[ \t]+([\w, \t]+)/gm)].flatMap((m) => m[1]!.split(/[, \t]+/)));
  const look = (owner: string, name: string, at: number, known: ReadonlyMap<string, unknown> | undefined, sure: boolean): void => {
    if (!known?.size || known.has(name) || name.startsWith('_') || loose?.has(owner) || (sure && put.has(name))) return;
    const near = closest(name, known.keys());
    if (!near && !sure) return;
    const range: [number, number] = [at, at + name.length];
    out.push({
      range,
      says: words(`"${owner}" içinde "${name}" ${near ? `yok. "${near}" mi demek istedin?` : 'burada yok.'}`, `"${owner}" has no "${name}" here.${near ? ` Did you mean "${near}"?` : ''}`),
      fix: near ? fix(make(near), { from: at, to: at + name.length, insert: near }) : undefined,
    });
  };
  // What the program puts there itself is known to it: `led.count = 5`.
  for (const m of bare.matchAll(/(?<![\p{L}\p{N}_.)\]])([\p{L}_][\p{L}\p{N}_]*)\.([\p{L}_][\p{L}\p{N}_]*)(?![\p{L}\p{N}_]|[ \t]*=(?!=))/gu)) look(m[1]!, m[2]!, m.index + m[1]!.length + 1, members.get(m[1]!), own.has(m[1]!));
  for (const m of bare.matchAll(/^[ \t]*from[ \t]+(\w+)[ \t]+import[ \t]+/gm)) {
    const known = inside?.(m[1]!);
    const line = bare.slice(m.index + m[0].length, endOfLine(bare, m.index));
    for (const n of line.matchAll(/(?<=^|,[ \t]*)[\p{L}_][\p{L}\p{N}_]*/gu)) look(m[1]!, n[0], m.index + m[0].length + n.index, known, true);
  }
  // `x = 3,14` is allowed and makes a list of two numbers, which nobody wants.
  for (const m of bare.matchAll(/^([ \t]*[\p{L}_][\p{L}\p{N}_]*[ \t]*=[ \t]*)(\d+),(\d+)[ \t]*$/gmu)) {
    const at = m.index + m[1]!.length;
    out.push({ range: [at, at + m[2]!.length + 1 + m[3]!.length], says: words('Ondalık sayı virgülle değil noktayla yazılır.', 'A number with decimals has a point and no comma.'), fix: fix(make(`${m[2]}.${m[3]}`), { from: at + m[2]!.length, to: at + m[2]!.length + 1, insert: '.' }) });
  }
  return out;
}
