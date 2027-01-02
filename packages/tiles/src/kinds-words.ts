import { any, more, never, number, pick, table, words } from './kind.ts';
import type { Blank, Kind } from './types.ts';

/** Further work with numbers, bits and texts, and the types that a program makes itself. */

const text = words('Merhaba', 'Hello');
/** Words between quotes cannot be asked anything, a String can. */
const asked: Blank = { is: 'value', of: 'text', first: { tr: 'String("Merhaba")', en: 'String("Hello")' } };
const digits: Blank = { is: 'value', of: 'text', first: 'String("42")' };
/** A text that the block changes. */
const written: Blank = { is: 'name', of: ['variable', 'object'], like: /^String$/, first: { tr: 'soz', en: 'words' }, changes: true, make: { arduino: 'String $name = "";' } };
const counted: Blank = { is: 'name', of: ['variable', 'object'], holds: 'number', first: { tr: 'bitler', en: 'bits' }, changes: true, make: { arduino: 'byte $name = 0;' } };
/** Bits are only in whole numbers. */
const bits: Blank = { ...counted, like: /^(?!float|double)/ };
/** Of a name that only a library knows the type is not known either. */
const letters: Blank = { is: 'name', of: ['list', 'variable', 'object'], like: /^(?:char\b.*)?$/, first: { tr: 'satir', en: 'line' }, make: { arduino: 'char $name[32];' } };
const items: Blank = { is: 'values' };
const own = (tr: string, en: string): Blank => ({ is: 'new', first: { tr, en } });

/** Stands in front of the block that compares anything. */
export const SAME: readonly Kind[] = table('text', [
  ['letters-same', ['strcmp($a, $b) $how 0', { code: '!strcmp($a, $b)', with: { how: '==' } }], '{a} ile {b} {how}', '{a} {how} {b}', { a: text, b: text, how: pick('==: aynı | is the same as', '!=: farklı | is not the same as') }, { gives: 'truth', ...never }],
]);

export const WORDS: readonly Kind[] = [
  ...table('math', [
    ['angle-of', 'atan2($y, $x)', '{y} ve {x} değerlerinin açısı (radyan)', 'angle of {y} and {x} (in radians)', { y: number('1'), x: number('1') }, { gives: 'number', ...more }],
    ['bit-read', 'bitRead($x, $bit)', '{x} sayısının {bit}. biti (ilki 0)', 'bit {bit} of {x} (the first is 0)', { x: number('5'), bit: number('0') }, { gives: 'number', ...more }],
    ['bit-of', 'bit($bit)', '{bit}. bitin değeri', 'value of bit {bit}', { bit: number('3') }, { gives: 'number', ...more }],
    ['byte-of', '$which($x)', '{x} sayısının {which} baytı', 'the {which} byte of {x}', { x: number('1000'), which: pick('highByte: üst | high', 'lowByte: alt | low') }, { gives: 'number', ...more }],
    ['not-number', 'isnan($x)', '{x} bir sayı değil', '{x} is not a number', { x: number('0.0') }, { gives: 'truth', ...more }],
    ['more-after', '$name++', '{name}, sonra bir artır', '{name}, then make it one more', { name: counted }, { gives: 'number', ...never }],
    ['more-before', '++$name', 'bir artırılmış {name}', '{name} after making it one more', { name: counted }, { gives: 'number', ...never }],
    ['less-after', '$name--', '{name}, sonra bir azalt', '{name}, then make it one less', { name: counted }, { gives: 'number', ...never }],
    ['less-before', '--$name', 'bir azaltılmış {name}', '{name} after making it one less', { name: counted }, { gives: 'number', ...never }],
    ['size-of', 'sizeof($x)', '{x} kaç bayt', 'bytes in {x}', { x: any('int(0)') }, { gives: 'number', ...never }],
  ]),
  ...table('data', [
    ['bit-write', 'bitWrite($name, $bit, $value);', '{name} sayısının {bit}. bitini (ilki 0) {value} yap', 'set bit {bit} of {name} (the first is 0) to {value}', { name: bits, bit: number('0'), value: any('1') }, more],
    ['bit-change', '$how($name, $bit);', '{name} sayısının {bit}. bitini (ilki 0) {how}', '{how} bit {bit} of {name} (the first is 0)', { name: bits, bit: number('0'), how: pick('bitSet: 1 yap | set', 'bitClear: 0 yap | clear', 'bitToggle: tersine çevir | turn over') }, more],
    ['bits-change', [{ code: '$name |= $by;', with: { how: '|=' } }, { code: '$name &= $by;', with: { how: '&=' } }, { code: '$name ^= $by;', with: { how: '^=' } }], '{name} sayısının {by} bitlerini {how}', '{how} the bits {by} of {name}', { name: bits, how: pick('|=: aç | switch on', '&=: bırak, ötekileri kapat | keep only', '^=: ters çevir | turn over'), by: number('1') }, never],
    ['bits-move', [{ code: '$name <<= $by;', with: { how: '<<=' } }, { code: '$name >>= $by;', with: { how: '>>=' } }], '{name} bitlerini {by} yer {how} kaydır', 'move the bits of {name} by {by} to the {how}', { name: bits, how: pick('<<=: sola | left', '>>=: sağa | right'), by: number('1') }, never],
    ['table-new', ['$type $name[$rows][$columns] = { $$items };', 'const $type $name[$rows][$columns] = { $$items };'], '{name} adında tablo ({type}), {rows} satır, {columns} sütun: {items}', 'table {name} ({type}) with {rows} rows and {columns} columns: {items}', { type: { is: 'typed', as: 'code', first: 'int' }, name: own('tablo', 'table'), rows: number('2'), columns: number('2'), items }, never],
    ['items-together', '{ $$items }', 'birlikte: {items}', 'together: {items}', { items }, never],
    ['enum', ['enum $name { $$items };', 'enum class $name { $$items };'], '{name} seçenekleri: {items}', 'choices {name}: {items}', { name: own('Durum', 'State'), items }, never],
    ['enum-plain', 'enum { $$items };', 'seçenekler: {items}', 'choices: {items}', { items }, never],
    ['struct', 'struct $name { ... };', '{name} diye yeni bir tür, içinde:', 'a new type {name}, with:', { name: own('Tur', 'Kind') }, never],
    ['address-of', '&$name', '&{name}', '&{name}', { name: { is: 'name', of: ['variable', 'constant', 'list', 'object', 'function', 'interrupt'], first: { tr: 'sayac', en: 'count' } } }, never],
    ['text-place', 'const char* $name;', '{name} adında yazı', 'text called {name}', { name: own('ad', 'title') }, never],
  ]),
  ...table('text', [
    ['text-part', '$text.substring($from, $to)', '{text} yazısının {from}. yerinden {to}. yerine kadarı (ilk yer 0)', 'part of {text} from place {from} up to {to} (the first is 0)', { text: asked, from: number('0'), to: number('3') }, { gives: 'text', ...more }],
    ['text-from', '$text.substring($from)', '{text} yazısının {from}. yerinden sonrası (ilk yer 0)', 'part of {text} from place {from} on (the first is 0)', { text: asked, from: number('1') }, { gives: 'text', ...more }],
    ['text-letter', '$text.charAt($at)', '{text} yazısının {at}. harfi (ilk yer 0)', 'letter {at} of {text} (the first is 0)', { text: asked, at: number('0') }, { gives: 'number', ...more }],
    ['text-find', '$text.indexOf($what)', '{text} içinde {what} kaçıncı yerde (ilk yer 0, yoksa -1)', 'place of {what} in {text} (the first is 0, -1: not there)', { text: asked, what: any("' '") }, { gives: 'number', ...more }],
    ['text-number', ['$text.toInt()', 'atoi($text)'], '{text} yazısındaki sayı', 'number in the text {text}', { text: digits }, { gives: 'number' }],
    ['text-fraction', ['$text.toFloat()', 'atof($text)'], '{text} yazısındaki ondalıklı sayı', 'number with a point in the text {text}', { text: digits }, { gives: 'number', ...more }],
    ['text-is', '$text.$how($other)', '{text} yazısı {other} {how}', '{text} {how} {other}', { text: asked, how: pick('equals: ile aynı | is the same as', 'equalsIgnoreCase: ile aynı, büyük küçük harf fark etmez | is the same in small letters as', 'startsWith: ile başlıyor | begins with', 'endsWith: ile bitiyor | ends with'), other: words('Mer', 'Hel') }, { gives: 'truth', ...more }],
    ['text-empty', '$text.isEmpty()', '{text} yazısı boş', '{text} is empty', { text: asked }, { gives: 'truth', ...more }],
    ['text-letters', '$text.c_str()', '{text} (harf listesi olarak)', '{text} (as a list of letters)', { text: asked }, { gives: 'text', ...never }],
    ['text-kept', 'F($text)', '{text} (sabit bellekten)', '{text} (from flash memory)', { text }, { gives: 'text', ...more }],
    ['text-trim', '$name.trim();', '{name} yazısının iki ucundaki boşlukları sil', 'take the spaces off both ends of {name}', { name: written }, more],
    ['text-case', '$name.$how();', '{name} yazısını {how} harfe çevir', 'turn {name} into {how} letters', { name: written, how: pick('toUpperCase: büyük | large', 'toLowerCase: küçük | small') }, more],
    ['text-replace', '$name.replace($a, $b);', '{name} içindeki her {a} yerine {b} koy', 'put {b} for every {a} in {name}', { name: written, a: words('a', 'a'), b: words('e', 'e') }, more],
    ['letters-form', ['snprintf($name, sizeof($name), $text, $$with);', 'sprintf($name, $text, $$with);'], '{name} içine {text} biçiminde yaz: {with}', 'write into {name} in the form {text}: {with}', { name: letters, text: words('Değer: %d', 'Value: %d'), with: { is: 'values', first: '0' } }, more],
    ['letters-form-sized', 'snprintf($name, $size, $text, $$with);', '{name} içine {text} biçiminde, en çok {size} harf yaz: {with}', 'write into {name} in the form {text}, {size} letters at most: {with}', { name: letters, size: number('32'), text, with: items }, never],
    ['letters-length', 'strlen($text)', '{text} kaç harf', 'number of letters in {text}', { text }, { gives: 'number', ...more }],
    ['letter-is', '$how($letter)', '{letter} {how}', '{letter} {how}', { letter: any("'7'"), how: pick('isDigit: bir rakam | is a digit', 'isAlpha: bir harf | is a letter', 'isAlphaNumeric: bir harf ya da rakam | is a letter or a digit', 'isSpace: bir boşluk | is a space', 'isUpperCase: büyük harf | is a large letter', 'isLowerCase: küçük harf | is a small letter') }, { gives: 'truth', ...more }],
  ]),
];
