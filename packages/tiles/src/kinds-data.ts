import { GIVES } from './kinds-control.ts';
import type { Blank, Choice, Kind, Sort } from './types.ts';

/** Numbers, texts and names, and what fits nearly everything. */

const number = (first: string): Blank => ({ is: 'value', of: 'number', first });
const text = (tr: string, en: string): Blank => ({ is: 'value', of: 'text', first: { tr: `"${tr}"`, en: `"${en}"` } });
const any = (first: string): Blank => ({ is: 'value', of: 'any', first });
const code: Blank = { is: 'typed', as: 'code', first: '' };

const TYPES: readonly Choice[] = [
  ...GIVES,
  { code: 'unsigned long', say: { tr: 'büyük sayı (süreler için)', en: 'large number (for times)' } },
  { code: 'long', say: { tr: 'büyük tam sayı', en: 'large whole number' } },
  { code: 'byte', say: { tr: 'küçük sayı (0-255)', en: 'small number (0 to 255)' } },
  { code: 'char', say: { tr: 'harf', en: 'letter' } },
  { code: 'double', say: { tr: 'ince ondalıklı sayı', en: 'fine number with a point' } },
];
const type: Blank = { is: 'choice', of: TYPES, open: true };
/** Without `open`, so that an object such as `Servo arm;` is no variable. */
const plain: Blank = { is: 'choice', of: [...TYPES, ...['unsigned int', 'boolean', 'uint8_t', 'uint16_t', 'uint32_t', 'int8_t', 'int16_t', 'int32_t', 'size_t', 'char*'].map((t) => ({ code: t, say: { tr: t, en: t } }))] };
const made = { is: 'new', first: { tr: 'sayac', en: 'count' } } as const satisfies Blank;
/** A variable that is there. A new block takes one with a number, and makes one when there is none. */
const variable: Blank = { is: 'name', of: ['variable'], holds: 'number', first: made.first, changes: true, make: { arduino: 'int $name = 0;', python: '$name = 0' } };
const list = { is: 'name', of: ['list', 'variable', 'object', 'constant'], first: { tr: 'liste', en: 'list' }, make: { arduino: 'int $name[] = {1, 2, 3};', python: '$name = [1, 2, 3]' } } as const satisfies Blank;
const own: Blank = { ...list, changes: true };
const EVERY: readonly Sort[] = ['variable', 'constant', 'list', 'object', 'function', 'interrupt'];

const MATH: readonly Choice[] = [
  { code: 'abs', say: { tr: 'eksi işaretsiz hali', en: 'positive value' } },
  { code: 'fabs', say: { tr: 'eksi işaretsiz hali', en: 'positive value' } },
  { code: 'round', say: { tr: 'yuvarlanmış hali', en: 'rounded value' } },
  { code: 'lround', say: { tr: 'tam sayıya yuvarlanmış hali', en: 'value rounded to a whole number' } },
  { code: 'floor', say: { tr: 'aşağı yuvarlanmış hali', en: 'rounded down value' } },
  { code: 'ceil', say: { tr: 'yukarı yuvarlanmış hali', en: 'rounded up value' } },
  { code: 'trunc', say: { tr: 'tam kısmı', en: 'whole part' } },
  { code: 'sqrt', say: { tr: 'karekökü', en: 'square root' } },
  { code: 'sq', say: { tr: 'karesi', en: 'square' } },
  { code: 'sin', say: { tr: 'sinüsü', en: 'sine' } },
  { code: 'cos', say: { tr: 'kosinüsü', en: 'cosine' } },
  { code: 'tan', say: { tr: 'tanjantı', en: 'tangent' } },
  { code: 'asin', say: { tr: 'ters sinüsü', en: 'inverse sine' } },
  { code: 'acos', say: { tr: 'ters kosinüsü', en: 'inverse cosine' } },
  { code: 'atan', say: { tr: 'ters tanjantı', en: 'inverse tangent' } },
  { code: 'radians', say: { tr: 'radyan karşılığı', en: 'value in radians' } },
  { code: 'degrees', say: { tr: 'derece karşılığı', en: 'value in degrees' } },
  { code: 'log', say: { tr: 'doğal logaritması', en: 'natural logarithm' } },
  { code: 'log10', say: { tr: '10 tabanında logaritması', en: 'logarithm to base 10' } },
  { code: 'log2', say: { tr: '2 tabanında logaritması', en: 'logarithm to base 2' } },
  { code: 'toupper', say: { tr: 'büyük harf hali', en: 'large letter' } },
  { code: 'tolower', say: { tr: 'küçük harf hali', en: 'small letter' } },
];

const SIGNS: readonly (Choice & { code: string })[] = [
  { code: '+', say: { tr: '+', en: '+' } },
  { code: '-', say: { tr: '−', en: '−' } },
  { code: '*', say: { tr: '×', en: '×' } },
  { code: '/', say: { tr: '÷', en: '÷' } },
  { code: '%', say: { tr: '% (kalan)', en: '% (remainder)' } },
];

export const DATA: readonly Kind[] = [
  // In front of +, ÷ and the change of a type, which would take them for theirs.
  { id: 'list-length', group: 'data', shape: 'value', gives: 'number', say: { tr: '{list} listesinin uzunluğu', en: 'length of {list}' }, blanks: { list }, code: { arduino: ['sizeof($list) / sizeof($list[0])', 'sizeof($list) / sizeof(*$list)'], python: 'len($list)' }, offer: 'more' },
  { id: 'text-join', group: 'text', shape: 'value', gives: 'text', say: { tr: '{a} ve ardından {b}', en: '{a} followed by {b}' }, blanks: { a: text('Değer: ', 'Value: '), b: any('0') }, code: { arduino: 'String($a) + $b', python: '$a + str($b)' } },
  { id: 'text-of', group: 'text', shape: 'value', gives: 'text', say: { tr: 'yazı olarak {x}', en: '{x} as a text' }, blanks: { x: any('0') }, code: { arduino: 'String($x)', python: 'str($x)' } },

  // ---- Numbers
  // Arduino drops the rest when both sides are whole numbers: 7 / 2 is 3. Python has a sign of its own for that.
  {
    id: 'math-whole',
    group: 'math',
    shape: 'value',
    gives: 'number',
    say: { tr: '{a} {op} {b}', en: '{a} {op} {b}' },
    blanks: {
      a: { is: 'value', of: 'any', first: '7', whole: true },
      op: { is: 'choice', of: [{ code: '/', say: { tr: '÷ (tam kısmı)', en: '÷ (whole part)' } }, ...SIGNS.filter((s) => s.code !== '/').map((s) => ({ ...s, other: true as const }))] },
      b: { is: 'value', of: 'any', first: '2', whole: true },
    },
    code: { arduino: '$a $op $b' },
    offer: 'never',
  },
  {
    id: 'math',
    group: 'math',
    shape: 'value',
    gives: 'number',
    say: { tr: '{a} {op} {b}', en: '{a} {op} {b}' },
    blanks: {
      a: any('1'),
      op: { is: 'choice', of: SIGNS },
      b: any('1'),
    },
    code: { arduino: '$a $op $b', python: '$a $op $b' },
  },
  { id: 'random', group: 'math', shape: 'value', gives: 'number', say: { tr: '{from} ile {to} arasında rastgele sayı ({to} hariç)', en: 'random number from {from} up to {to} (without {to})' }, blanks: { from: number('1'), to: number('7') }, code: { arduino: 'random($from, $to)', python: ['randrange($from, $to)', 'random.randrange($from, $to)'] }, needs: { python: { include: ['random.randrange', 'random'] } } },
  { id: 'random-below', group: 'math', shape: 'value', gives: 'number', say: { tr: '0 ile {to} arasında rastgele sayı ({to} hariç)', en: 'random number from 0 up to {to} (without {to})' }, blanks: { to: number('10') }, code: { arduino: 'random($to)', python: ['randrange($to)', 'random.randrange($to)'] }, needs: { python: { include: ['random.randrange', 'random'] } }, offer: 'more' },
  { id: 'random-seed', group: 'math', shape: 'line', say: { tr: 'rastgele sayıları {seed} ile karıştır', en: 'shuffle the random numbers with {seed}' }, blanks: { seed: any('analogRead(A0)') }, code: { arduino: 'randomSeed($seed);' }, chips: ['avr', 'esp8266', 'rp2040', 'other'], offer: 'more' }, // An ESP32 takes real chance, until somebody gives it a beginning.
  {
    id: 'map',
    group: 'math',
    shape: 'value',
    gives: 'number',
    say: { tr: '{x} değerini {a}-{b} aralığından {c}-{d} aralığına çevir', en: 'turn {x} from {a} to {b} into {c} to {d}' },
    blanks: { x: number('0'), a: number('0'), b: number('1023'), c: number('0'), d: number('255') },
    code: { arduino: 'map($x, $a, $b, $c, $d)', microbit: 'scale($x, from_=($a, $b), to=($c, $d))' },
    needs: { microbit: { include: ['microbit.*'] } },
  },
  { id: 'constrain', group: 'math', shape: 'value', gives: 'number', say: { tr: '{x}, en az {low}, en çok {high}', en: '{x}, at least {low}, at most {high}' }, blanks: { x: number('0'), low: number('0'), high: number('255') }, code: { arduino: 'constrain($x, $low, $high)', python: ['max($low, min($high, $x))', 'max($low, min($x, $high))', 'min($high, max($low, $x))', 'min($high, max($x, $low))', 'max(min($x, $high), $low)', 'min(max($x, $low), $high)'] } },
  {
    id: 'min-max',
    group: 'math',
    shape: 'value',
    gives: 'number',
    say: { tr: '{a} ile {b} sayılarının {which}', en: '{which} of {a} and {b}' },
    blanks: {
      which: {
        is: 'choice',
        of: [
          { code: 'min', say: { tr: 'küçüğü', en: 'the smaller' } },
          { code: 'max', say: { tr: 'büyüğü', en: 'the larger' } },
        ],
      },
      a: number('0'),
      b: number('1'),
    },
    code: { arduino: '$which($a, $b)', python: '$which($a, $b)' },
    offer: 'more',
  },
  { id: 'power', group: 'math', shape: 'value', gives: 'number', say: { tr: '{a} üssü {b}', en: '{a} to the power of {b}' }, blanks: { a: number('2'), b: number('3') }, code: { arduino: 'pow($a, $b)', python: ['$a ** $b', 'pow($a, $b)'] }, offer: 'more' },
  { id: 'math-of', group: 'math', shape: 'value', gives: 'number', say: { tr: '{x} değerinin {what}', en: '{what} of {x}' }, blanks: { x: number('0'), what: { is: 'choice', of: MATH } }, code: { arduino: '$what($x)' }, offer: 'more' },
  {
    id: 'bits',
    group: 'math',
    shape: 'value',
    gives: 'number',
    say: { tr: '{a} {op} {b}', en: '{a} {op} {b}' },
    blanks: { a: number('1'), op: { is: 'choice', of: ['&', '|', '^', '<<', '>>'].map((s) => ({ code: s, say: { tr: s, en: s } })) }, b: number('1') },
    code: { arduino: '$a $op $b', python: '$a $op $b' },
    offer: 'never',
  },
  { id: 'bits-not', group: 'math', shape: 'value', gives: 'number', say: { tr: 'bitleri ters {a}', en: 'bits of {a} turned over' }, blanks: { a: number('0') }, code: { arduino: '~$a', python: '~$a' }, offer: 'never' },
  { id: 'minus', group: 'math', shape: 'value', gives: 'number', say: { tr: 'eksi {a}', en: 'minus {a}' }, blanks: { a: number('1') }, code: { arduino: '-$a', python: '-$a' }, offer: 'never' },
  {
    id: 'as-type',
    group: 'math',
    shape: 'value',
    say: { tr: '{x}, tür: {type}', en: '{x} as {type}' },
    blanks: { type: plain, x: any('0') },
    code: { arduino: ['($type)$x', '$type($x)', 'static_cast<$type>($x)'] },
    offer: 'more',
  },

  // ---- Variables
  {
    id: 'variable-new',
    group: 'data',
    shape: 'line',
    say: { tr: '{name} adında değişken ({type}), değeri {value}', en: 'new variable {name} ({type}) with the value {value}' },
    blanks: { type, name: made, value: any('0') },
    code: { arduino: '$type $name = $value;' },
  },
  {
    id: 'variable-empty',
    group: 'data',
    shape: 'line',
    say: { tr: '{name} adında değişken ({type})', en: 'new variable {name} ({type})' },
    blanks: { type: plain, name: made },
    code: { arduino: '$type $name;' },
    offer: 'more',
  },
  {
    id: 'constant',
    group: 'data',
    shape: 'line',
    say: { tr: '{name} hep {value} olsun ({type})', en: '{name} always stands for {value} ({type})' },
    blanks: { type, name: { is: 'new', first: { tr: 'SABIT', en: 'FIXED' } }, value: any('0') },
    code: { arduino: ['const $type $name = $value;', 'constexpr $type $name = $value;', 'static const $type $name = $value;'] },
  },
  { id: 'define', group: 'data', shape: 'line', say: { tr: '{name} yazan yere {value} gelsin', en: 'write {value} wherever {name} stands' }, blanks: { name: { is: 'new', first: { tr: 'SABIT', en: 'FIXED' } }, value: any('0') }, code: { arduino: '#define $name $value' }, offer: 'never' },
  {
    id: 'variable-kept',
    group: 'data',
    shape: 'line',
    say: { tr: '{name} adında unutulmayan değişken ({type}), ilk değeri {value}', en: 'new variable {name} ({type}) that is not forgotten, {value} at first' },
    blanks: { type, name: made, value: any('0') },
    code: { arduino: 'static $type $name = $value;' },
    offer: 'more',
  },
  // A text grows at its end, a number gets larger.
  { id: 'text-add', group: 'text', shape: 'line', say: { tr: '{name} sonuna {what} ekle', en: 'add {what} to the end of {name}' }, blanks: { name: { is: 'name', of: ['variable', 'object'], like: /^String$/, first: { tr: 'soz', en: 'words' }, changes: true, make: { arduino: 'String $name = "";' } }, what: any('"!"') }, code: { arduino: '$name += $what;' } },
  { id: 'change', group: 'data', shape: 'line', say: { tr: '{name} değerini {by} artır', en: 'change {name} by {by}' }, blanks: { name: variable, by: any('1') }, code: { arduino: ['$name += $by;', { code: '$name++;', with: { by: '1' } }, { code: '++$name;', with: { by: '1' } }, '$name = $name + $by;'], python: ['$name += $by', '$name = $name + $by'] } },
  { id: 'change-down', group: 'data', shape: 'line', say: { tr: '{name} değerini {by} azalt', en: 'take {by} away from {name}' }, blanks: { name: variable, by: any('1') }, code: { arduino: ['$name -= $by;', { code: '$name--;', with: { by: '1' } }, { code: '--$name;', with: { by: '1' } }, '$name = $name - $by;'], python: ['$name -= $by', '$name = $name - $by'] } },
  { id: 'change-times', group: 'data', shape: 'line', say: { tr: '{name} değerini {by} ile çarp', en: 'multiply {name} by {by}' }, blanks: { name: variable, by: any('2') }, code: { arduino: ['$name *= $by;', '$name = $name * $by;'], python: ['$name *= $by', '$name = $name * $by'] }, offer: 'more' },
  { id: 'change-part', group: 'data', shape: 'line', say: { tr: '{name} değerini {by} sayısına böl', en: 'divide {name} by {by}' }, blanks: { name: variable, by: any('2') }, code: { arduino: ['$name /= $by;', '$name = $name / $by;'], python: ['$name /= $by', '$name = $name / $by'] }, offer: 'more' },
  { id: 'turn-over', group: 'data', shape: 'line', say: { tr: '{name} doğruysa yanlış, yanlışsa doğru yap', en: 'turn {name} over: true to false, false to true' }, blanks: { name: { is: 'name', of: ['variable'], holds: 'truth', first: { tr: 'acik', en: 'isOn' }, make: { arduino: 'bool $name = false;', python: '$name = False' } } }, code: { arduino: '$name = !$name;', python: '$name = not $name' }, offer: 'more' },
  { id: 'set', group: 'data', shape: 'line', say: { tr: '{name} değerini {value} yap', en: 'set {name} to {value}' }, blanks: { name: variable, value: any('0') }, code: { arduino: '$name = $value;', python: '$name = $value' } },

  // ---- Lists
  { id: 'list-new', group: 'data', shape: 'line', say: { tr: '{name} adında liste ({type}): {items}', en: 'new list {name} ({type}): {items}' }, blanks: { type, name: { is: 'new', first: { tr: 'liste', en: 'list' } }, items: { is: 'values', first: '1, 2, 3' } }, code: { arduino: '$type $name[] = {$$items};' }, offer: 'more' },
  { id: 'list-fixed', group: 'data', shape: 'line', say: { tr: '{name} adında hiç değişmeyen liste ({type}): {items}', en: 'list {name} that never changes ({type}): {items}' }, blanks: { type, name: { is: 'new', first: { tr: 'liste', en: 'list' } }, items: { is: 'values' } }, code: { arduino: ['const $type $name[] = {$$items};', 'static const $type $name[] = {$$items};'] }, offer: 'never' },
  { id: 'list-sized', group: 'data', shape: 'line', say: { tr: '{name} adında {size} yerli liste ({type}): {items}', en: 'new list {name} with {size} places ({type}): {items}' }, blanks: { type, name: { is: 'new', first: { tr: 'liste', en: 'list' } }, size: number('3'), items: { is: 'values' } }, code: { arduino: ['$type $name[$size] = {$$items};', 'const $type $name[$size] = {$$items};'] }, offer: 'never' },
  { id: 'list-empty', group: 'data', shape: 'line', say: { tr: '{name} adında {size} yerli boş liste ({type})', en: 'new empty list {name} with {size} places ({type})' }, blanks: { type, name: { is: 'new', first: { tr: 'liste', en: 'list' } }, size: number('10') }, code: { arduino: '$type $name[$size];' }, offer: 'more' },
  { id: 'list-text', group: 'data', shape: 'line', say: { tr: '{name} adında harf listesi: {value}', en: 'new list of letters {name}: {value}' }, blanks: { type, name: { is: 'new', first: { tr: 'harfler', en: 'letters' } }, value: text('Merhaba', 'Hello') }, code: { arduino: ['$type $name[] = $value;', 'const $type $name[] = $value;', 'static const $type $name[] = $value;'] }, offer: 'never' },
  { id: 'variables-new', group: 'data', shape: 'line', say: { tr: 'değişkenler ({type}): {all}', en: 'new variables ({type}): {all}' }, blanks: { type, all: { is: 'values' } }, code: { arduino: '$type $$all;' }, offer: 'never' },
  { id: 'constants', group: 'data', shape: 'line', say: { tr: 'hep aynı kalanlar ({type}): {all}', en: 'these always stay the same ({type}): {all}' }, blanks: { type, all: { is: 'values' } }, code: { arduino: ['const $type $$all;', 'static const $type $$all;'] }, offer: 'never' },
  { id: 'list-set', group: 'data', shape: 'line', say: { tr: '{list} listesinin {at}. yerine {value} koy (ilk yer 0)', en: 'put {value} in place {at} of {list} (the first is 0)' }, blanks: { list: own, at: number('0'), value: any('0') }, code: { arduino: '$list[$at] = $value;', python: '$list[$at] = $value' }, offer: 'more' },
  { id: 'list-item', group: 'data', shape: 'value', say: { tr: '{list} listesinin {at}. yeri (ilk yer 0)', en: 'place {at} of {list} (the first is 0)' }, blanks: { list, at: number('0') }, code: { arduino: '$list[$at]', python: '$list[$at]' }, offer: 'more' },
  { id: 'list-item-2', group: 'data', shape: 'value', say: { tr: '{list} tablosunun {row}. satırında {at}. yer (ilk yer 0)', en: 'row {row}, place {at} of {list} (the first is 0)' }, blanks: { list, row: number('0'), at: number('0') }, code: { arduino: '$list[$row][$at]', python: '$list[$row][$at]' }, offer: 'never' },

  // ---- Text
  { id: 'text-of-digits', group: 'text', shape: 'value', gives: 'text', say: { tr: 'yazı olarak {x}, virgülden sonra {digits} hane', en: '{x} as a text with {digits} digits after the point' }, blanks: { x: number('3.14159'), digits: number('1') }, code: { arduino: 'String($x, $digits)' }, offer: 'more' },
  { id: 'text-length', group: 'text', shape: 'value', gives: 'number', say: { tr: '{text} yazısının uzunluğu', en: 'length of {text}' }, blanks: { text: { is: 'typed', as: 'code', first: 'String("")' } }, code: { arduino: '$text.length()' }, offer: 'never' },
  {
    id: 'letter',
    group: 'text',
    shape: 'value',
    gives: 'number',
    say: { tr: '{letter} harfi', en: 'the letter {letter}' },
    blanks: { letter: { is: 'typed', as: 'letter', first: "'a'" } },
    code: { arduino: '$letter' },
    offer: 'more',
  },
  { id: 'text', group: 'text', shape: 'value', gives: 'text', say: { tr: '“{text}”', en: '“{text}”' }, blanks: { text: { is: 'typed', as: 'text', first: { tr: '"Merhaba"', en: '"Hello"' } } }, code: { arduino: '$text', python: '$text' } },
  { id: 'number', group: 'math', shape: 'value', gives: 'number', say: { tr: '{number}', en: '{number}' }, blanks: { number: { is: 'typed', as: 'number', first: '0' } }, code: { arduino: '$number', python: '$number' } },
];

/** What fits nearly everything. */
export const GENERAL: readonly Kind[] = [
  { id: 'include', group: 'more', shape: 'line', say: { tr: '{lib} kütüphanesini kullan', en: 'use the library {lib}' }, blanks: { lib: { is: 'typed', as: 'code', first: 'Servo.h' } }, code: { arduino: '#include <$lib>' }, offer: 'never' },
  { id: 'object-new', group: 'data', shape: 'line', say: { tr: '{name} adında {type}', en: 'new {type} called {name}' }, blanks: { type: code, name: made }, code: { arduino: '$type $name;', python: '$name = $type()' }, offer: 'never' },
  { id: 'object-with', group: 'data', shape: 'line', say: { tr: '{name} adında {type}, ayarı {with}', en: 'new {type} called {name}, made with {with}' }, blanks: { type: code, name: made, with: { is: 'values' } }, code: { arduino: '$type $name($$with);', python: '$name = $type($$with)' }, offer: 'never' },
  { id: 'item-set', group: 'data', shape: 'line', say: { tr: '{what} değerini {value} yap', en: 'set {what} to {value}' }, blanks: { what: code, value: any('0') }, code: { arduino: '$what = $value;', python: '$what = $value' }, offer: 'never' },
  { id: 'item-change', group: 'data', shape: 'line', say: { tr: '{what} değerini {by} artır', en: 'change {what} by {by}' }, blanks: { what: code, by: any('1') }, code: { arduino: ['$what += $by;', { code: '$what++;', with: { by: '1' } }], python: '$what += $by' }, offer: 'never' },
  { id: 'item-change-down', group: 'data', shape: 'line', say: { tr: '{what} değerini {by} azalt', en: 'take {by} away from {what}' }, blanks: { what: code, by: any('1') }, code: { arduino: ['$what -= $by;', { code: '$what--;', with: { by: '1' } }], python: '$what -= $by' }, offer: 'never' },
  { id: 'call', group: 'functions', shape: 'line', say: { tr: '{name} fonksiyonunu çalıştır {with}', en: 'run {name} {with}' }, blanks: { name: { is: 'name', of: ['function', 'interrupt'], first: { tr: 'yeniIs', en: 'newJob' }, make: { arduino: 'void $name() {\n}', python: 'def $name():\n  pass' } }, with: { is: 'values' } }, code: { arduino: '$name($$with);', python: '$name($$with)' } },
  { id: 'call-value', group: 'functions', shape: 'value', say: { tr: '{name} fonksiyonunun verdiği {with}', en: 'what {name} gives {with}' }, blanks: { name: { is: 'name', of: ['function', 'interrupt'], first: { tr: 'hesapla', en: 'workOut' }, make: { arduino: 'int $name() {\n  return 0;\n}', python: 'def $name():\n  return 0' } }, with: { is: 'values' } }, code: { arduino: '$name($$with)', python: '$name($$with)' }, offer: 'more' },
  { id: 'call-on', group: 'functions', shape: 'line', say: { tr: '{object} için {name} {with}', en: 'with {object}: {name} {with}' }, blanks: { object: code, name: code, with: { is: 'values' } }, code: { arduino: '$object.$name($$with);', python: '$object.$name($$with)' }, offer: 'never' },
  { id: 'call-on-value', group: 'functions', shape: 'value', say: { tr: '{object} için {name} {with}', en: '{name} of {object} {with}' }, blanks: { object: code, name: code, with: { is: 'values' } }, code: { arduino: '$object.$name($$with)', python: '$object.$name($$with)' }, offer: 'never' },
  { id: 'member', group: 'data', shape: 'value', say: { tr: '{object} içindeki {name}', en: '{name} of {object}' }, blanks: { object: code, name: code }, code: { arduino: '$object.$name', python: '$object.$name' }, offer: 'never' },
  { id: 'item-of', group: 'data', shape: 'value', say: { tr: '{what} içinden {at}', en: '{at} of {what}' }, blanks: { what: code, at: any('0') }, code: { arduino: '$what[$at]', python: '$what[$at]' }, offer: 'never' },
  { id: 'name', group: 'data', shape: 'value', say: { tr: '{name}', en: '{name}' }, blanks: { name: { is: 'name', of: EVERY, first: made.first, make: { arduino: 'int $name = 0;', python: '$name = 0' } } }, code: { arduino: '$name', python: '$name' } },

  // ---- Comments, and what nobody understands
  { id: 'note', group: 'more', shape: 'line', say: { tr: 'not: {words}', en: 'note: {words}' }, blanks: { words: { is: 'typed', as: 'note', first: { tr: 'Buraya notunu yaz', en: 'Write your note here' } } }, code: {} },
  { id: 'raw', group: 'more', shape: 'line', say: { tr: '{code}', en: '{code}' }, blanks: { code }, code: {}, offer: 'never' },
  // Brackets with nothing in front of them. No words at all would be a block that nobody can name.
  { id: 'bare-mouth', group: 'more', shape: 'mouth', say: { tr: 'bunlar bir arada', en: 'these belong together' }, blanks: {}, code: {}, offer: 'never' },
  { id: 'raw-mouth', group: 'more', shape: 'mouth', say: { tr: '{code}', en: '{code}' }, blanks: { code }, code: {}, offer: 'never' },
  { id: 'raw-value', group: 'more', shape: 'value', say: { tr: '{code}', en: '{code}' }, blanks: { code }, code: {}, offer: 'never' },
];
