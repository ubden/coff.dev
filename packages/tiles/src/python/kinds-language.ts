import { any, choices, more, never, number, pick, pickOr, words } from '../kind.ts';
import type { Blank, Kind } from '../types.ts';
import { arms, code, events, lines, own, several, text, truth, values } from './kind.ts';

/** What Python says in its own way. Where a shared block means the same, the sentence is the same. */

const made = own('sayac', 'count');
const item = own('oge', 'item');
const i: Blank = { is: 'new', first: 'i' };
const list: Blank = { is: 'name', of: ['list', 'variable', 'object', 'constant'], first: { tr: 'liste', en: 'list' }, make: { python: '$name = [1, 2, 3]' } };
const ERROR = pickOr('OSError: bağlantı ya da okuma | reading or connecting', 'ValueError: yanlış değer | wrong value', 'KeyboardInterrupt: durdurma | stopped by a person', 'Exception: herhangi bir | any');
const ORDERS = ['<', '<=', '>', '>=', '=='];
const SIGN: Blank = { is: 'choice', of: ORDERS.map((s, n) => ({ code: s, say: { tr: '<≤>≥=≠'[n]!, en: '<≤>≥=≠'[n]! } })) };

/** `0 <= x < 10`, with a way for each pair of signs. */
const BETWEEN = ORDERS.flatMap((p) => ORDERS.map((q) => ({ code: `$a ${p} $x ${q} $b`, with: { p, q } })));

/** In front of the shared kinds, which would take some of these for theirs. */
export const FIRST: readonly Kind[] = [
  // ---- Again and again
  ...lines('control', 'all', [
    ['forever-always', ['while True:\n  ...', 'while 1:\n  ...'], 'sonsuza dek tekrarla', 'repeat forever'],
    ['count-range', 'for $i in range($from, $to):\n  ...', '{i} ile {from} sayısından {to} sayısına kadar say ({to} hariç)', 'count {i} from {from} up to {to} (without {to})', { i, from: number('1'), to: number('11') }],
    ['count-back', [{ code: 'for $i in range($from, $to, -1):\n  ...', with: { by: '1' } }, 'for $i in range($from, $to, -$by):\n  ...'], '{i} ile {from} sayısından {to} sayısına kadar geri say ({to} hariç), her adımda {by} azalt', 'count {i} down from {from} to {to} (without {to}), in steps of {by}', { i, from: number('10'), to: number('0'), by: number('1') }, more],
    ['count-steps', 'for $i in range($from, $to, $by):\n  ...', '{i} ile {from} sayısından {to} sayısına kadar say ({to} hariç), her adımda {by} artır', 'count {i} from {from} up to {to} (without {to}), in steps of {by}', { i, from: number('0'), to: number('100'), by: number('10') }, more],
    ['each-counted', 'for $i, $item in enumerate($list):\n  ...', '{list} içindeki her {item} için ({i} sayar)', 'for each {item} in {list} ({i} counts)', { i, item, list }, more],
    ['try', 'try:\n  ...\nexcept OSError:\n  pass', 'dene', 'try', undefined, more],
    ['while-not', 'while not $test:\n  ...', '{test} olana kadar tekrarla', 'repeat until {test}', { test: truth }],
  ]),
  ...lines('more', 'all', [['idle', 'pass', 'hiçbir şey yapma', 'do nothing', undefined, more]]),
  ...arms('control', 'all', [
    ['except-named', 'except $type as $name:\n  ...', 'hata olursa ({type}), adı {name}', 'if it fails ({type}), called {name}', { type: ERROR, name: own('hata', 'error') }, more],
    ['except-type', 'except $type:\n  ...', 'hata olursa ({type})', 'if it fails ({type})', { type: ERROR }, more],
    ['except', 'except:\n  ...', 'hata olursa', 'if it fails', undefined, more],
    ['finally', 'finally:\n  ...', 'her durumda en sonda', 'at the end in any case', undefined, more],
  ]),

  // ---- Functions
  ...events('functions', 'all', [
    ['function-beside', 'async def $name($$takes):\n  ...', '{name} fonksiyonu ({takes}), beklerken öteki işler sürer', 'function {name} ({takes}), other jobs go on while it waits', { name: own('yeniIs', 'newJob'), takes: several() }, more],
    ['class', ['class $name:\n  ...', 'class $name():\n  ...'], '{name} diye yeni bir tür, içinde:', 'a new type {name}, with:', { name: own('Tur', 'Kind') }, never],
    ['class-from', 'class $name($$like):\n  ...', '{like} gibi yeni bir tür, adı {name}, içinde:', 'a new type {name} like {like}, with:', { name: own('Tur', 'Kind'), like: several() }, never],
  ]),
  ...lines('functions', 'all', [
    ['global', 'global $$names', 'programın şu değişkenlerine yaz: {names}', 'write into these variables of the program: {names}', { names: several() }, never],
    ['job-wait', ['await asyncio.sleep_ms($ms)', 'await uasyncio.sleep_ms($ms)'], '{ms} ms bekle, öteki işler sürsün', 'wait {ms} ms, the other jobs go on', { ms: number('500') }, { ...more, from: 'asyncio' }],
    ['job-wait-seconds', ['await asyncio.sleep($s)', 'await uasyncio.sleep($s)'], '{s} saniye bekle, öteki işler sürsün', 'wait {s} seconds, the other jobs go on', { s: number('1') }, { ...more, from: 'asyncio' }],
    ['job-all', 'await asyncio.gather($$jobs)', 'şu işleri birlikte yap ve hepsini bekle: {jobs}', 'do these jobs together and wait for all: {jobs}', { jobs: several() }, never],
    ['job-start', ['asyncio.create_task($job)', 'uasyncio.create_task($job)'], '{job} işini ötekilerin yanında başlat', 'start the job {job} beside the others', { job: code }, never],
    ['jobs-run', ['asyncio.run($job)', 'uasyncio.run($job)'], 'işleri {job} ile başlat', 'start the jobs with {job}', { job: code }, never],
    ['job-end', 'await $job', '{job} bitene kadar bekle', 'wait until {job} is done', { job: code }, never],
    ['hand-over', 'yield', 'burada ara ver, sonra buradan sürdür', 'stop here for now, and go on here later', undefined, never],
    ['hand-out', 'yield $value', '{value} değerini ver, sonra buradan sürdür', 'give {value}, and go on here later', { value: any('0') }, never],
  ]),
  ...values('functions', 'all', [
    ['job-new', ['asyncio.create_task($job)', 'uasyncio.create_task($job)'], 'ötekilerin yanında başlayan {job} işi', 'the job {job}, started beside the others', { job: code }, never],
    ['job-result', 'await $job', '{job} bitince gelen değer', 'what comes when {job} is done', { job: code }, never],
    ['short-function', 'lambda: $value', '{value} veren kısa fonksiyon', 'short function that gives {value}', { value: any('0') }, never],
    ['short-function-with', 'lambda $$takes: $value', '{takes} alıp {value} veren kısa fonksiyon', 'short function that takes {takes} and gives {value}', { takes: several(), value: any('0') }, never],
  ]),

  // ---- Variables and lists
  ...lines('data', 'all', [
    ['list-make', '$name = [$$items]', '{name} adında liste: {items}', 'new list {name}: {items}', { name: own('liste', 'list'), items: several('1, 2, 3') }],
    ['constant-make', '$name = $value', '{name} hep {value} olsun', '{name} always stands for {value}', { name: { is: 'new', first: { tr: 'SABIT', en: 'FIXED' }, of: ['constant'] }, value: any('0') }],
    ['variable-make', '$name = $value', '{name} adında değişken, değeri {value}', 'new variable {name} with the value {value}', { name: { is: 'new', first: { tr: 'sayac', en: 'count' }, of: ['variable', 'list'] }, value: any('0') }],
    ['set-several', '$$names = $$values', '{names} sırayla {values} olsun', 'set {names} to {values} in turn', { names: several(), values: several() }, never],
    ['set-unpack', '$$names = $value', '{names}, {value} içindekiler olsun', 'set {names} to what is in {value}', { names: several(), value: any('0') }, never],
    ['variable-told', '$name: $type', '{name} ({type})', '{name} ({type})', { name: made, type: code }, never],
    ['variable-typed', '$name: $type = $value', '{name} adında değişken ({type}), değeri {value}', 'new variable {name} ({type}) with the value {value}', { name: made, type: code, value: any('0') }, never],
    ['list-add', '$list.append($value)', '{list} listesinin sonuna {value} ekle', 'add {value} at the end of {list}', { list, value: any('0') }],
    ['list-put', '$list.insert($at, $value)', '{list} listesinin {at}. yerine {value} sok (ilk yer 0)', 'put {value} in front of place {at} of {list} (the first is 0)', { list, at: number('0'), value: any('0') }, more],
    ['list-drop', '$list.pop($at)', '{list} listesinin {at}. yerindekini at (ilk yer 0)', 'take place {at} out of {list} (the first is 0)', { list, at: number('0') }, more],
    ['list-drop-last', '$list.pop()', '{list} listesinin sonuncusunu at', 'take the last one out of {list}', { list }, more],
    ['list-clear', '$list.clear()', '{list} listesini boşalt', 'empty {list}', { list: { is: 'name', of: ['list'], first: { tr: 'liste', en: 'list' } } }, never],
    ['list-sort', '$list.sort()', '{list} listesini sırala', 'sort {list}', { list }, more],
    ['delete', 'del $what', '{what} sil', 'delete {what}', { what: code }, never],
  ]),
  ...values('data', 'all', [
    ['list-last', '$list[-1]', '{list} listesinin sonuncusu', 'the last one of {list}', { list }, more],
    ['list-part', '$list[$from:$to]', '{list} içinden {from}. yerden {to}. yere kadarı (ilk yer 0)', 'part of {list} from place {from} up to {to} (the first is 0)', { list: any('list'), from: number('0'), to: number('3') }, never],
    ['list-rest', '$list[$from:]', '{list} içinden {from}. yerden sonrası (ilk yer 0)', 'part of {list} from place {from} on (the first is 0)', { list: any('list'), from: number('1') }, never],
    ['list-begin', '$list[:$to]', '{list} içinden ilk {to} tane', 'the first {to} of {list}', { list: any('list'), to: number('3') }, never],
    ['list-taken', '$list.pop($at)', '{list} listesinden çekilen {at}. yer (ilk yer 0)', 'place {at}, taken out of {list} (the first is 0)', { list, at: number('0') }, more],
    ['list-times', '[$value] * $times', '{times} tane {value} olan liste', 'list with {times} times {value}', { value: any('0'), times: number('10') }, more],
    ['list-each', '[$value for $item in $list]', '{list} içindeki her {item} için {value} olan liste', 'list with {value} for each {item} in {list}', { value: code, item, list: any('range(10)') }, never],
    ['list-each-if', '[$value for $item in $list if $test]', '{list} içindeki her {item} için, {test} ise, {value} olan liste', 'list with {value} for each {item} in {list} if {test}', { value: code, item, list: any('range(10)'), test: truth }, never],
    ['found-at', '$list.index($value)', '{value} {list} içinde kaçıncı yerde (ilk yer 0)', 'place of {value} in {list} (the first is 0)', { list, value: any('0') }, { gives: 'number', ...more }],
    ['nothing', 'None', 'yok', 'nothing', undefined, more],
    ['list', '[$$items]', 'liste: {items}', 'list: {items}', { items: several('1, 2, 3') }, more],
  ]),

  // ---- Logic
  ...values('logic', 'all', [
    ['is-nothing', '$x is None', '{x} yok', '{x} is nothing', { x: code }, { gives: 'truth', ...never }],
    ['is-something', '$x is not None', '{x} var', '{x} is something', { x: code }, { gives: 'truth', ...never }],
    ['is-in', '$x $how $list', '{x}, {list} {how}', '{x} is {how} {list}', { x: any('1'), how: pick('in: içinde | in', 'not in: içinde değil | not in'), list: any('[1, 2, 3]') }, { gives: 'truth', ...more }],
    ['is-same', '$a $is $b', '{a} {is} {b}', '{a} {is} {b}', { a: any('0'), is: pick('is: = (aynı şey) | = (the very same)', 'is not: ≠ (aynı şey değil) | ≠ (not the very same)'), b: any('0') }, { gives: 'truth', ...never }],
    ['between', BETWEEN, '{a} {p} {x} {q} {b}', '{a} {p} {x} {q} {b}', { a: number('0'), p: SIGN, x: number('5'), q: SIGN, b: number('10') }, { gives: 'truth', ...more }],
  ]),

  // ---- Numbers
  ...values('math', 'all', [
    ['divide-whole', '$a // $b', '{a} ÷ {b}, tam kısmı', 'whole part of {a} ÷ {b}', { a: any('7'), b: any('2') }, { gives: 'number', ...more }],
    ['random-both', ['randint($from, $to)', 'random.randint($from, $to)'], '{from} ile {to} arasında rastgele sayı (ikisi de dahil)', 'random number from {from} to {to} (both can come)', { from: number('1'), to: number('6') }, { gives: 'number', from: 'random.randint' }],
    ['random-one', ['choice($list)', 'random.choice($list)'], '{list} içinden rastgele biri', 'a random one of {list}', { list: any('[1, 2, 3]') }, { ...more, from: 'random.choice' }],
    ['round-to', 'round($x, $digits)', '{x}, virgülden sonra {digits} hane', '{x} with {digits} digits after the point', { x: number('3.14159'), digits: number('1') }, { gives: 'number', ...more }],
    ['number-of', '$what($x)', '{x}, {what}', '{x}, {what}', { x: number('0'), what: pick('round: yuvarlanmış hali | rounded', 'abs: eksi işaretsiz hali | without its minus sign') }, { gives: 'number', ...more }],
    ['as-number', '$how($x)', '{x}, tür: {how}', '{x} as {how}', { x: any('0'), how: pick('int: tam sayı | whole number', 'float: ondalıklı sayı | number with a point', 'bool: doğru ya da yanlış | true or false') }, more],
    ['number-by', ['math.$what($x)', '$what($x)'], '{x}, {what}', '{x}, {what}', { x: number('0'), what: pick('sqrt: karekökü | its square root', 'floor: aşağı yuvarlanmış hali | rounded down', 'ceil: yukarı yuvarlanmış hali | rounded up', 'sin: sin | sin', 'cos: cos | cos', 'tan: tan | tan', 'radians: derece yerine radyan | degrees as radians', 'degrees: radyan yerine derece | radians as degrees', 'log: ln | ln', 'log10: log | log', 'exp: e üssü | e to the power of it', 'atan: atan | atan', 'asin: asin | asin', 'acos: acos | acos') }, { gives: 'number', ...more, from: 'math' }],
    ['angle', ['math.atan2($y, $x)', 'atan2($y, $x)'], '{y} ve {x} değerlerinin açısı (radyan)', 'angle of {y} and {x} (in radians)', { y: number('1'), x: number('1') }, { gives: 'number', ...more, from: 'math' }],
    ['pi', ['math.pi', 'pi'], 'pi sayısı', 'the number pi', undefined, { gives: 'number', ...more, from: 'math' }],
    ['sum', 'sum($list)', '{list} içindekilerin toplamı', 'sum of {list}', { list: any('[1, 2, 3]') }, { gives: 'number', ...more }],
    ['end-of', '$which($list)', '{list} içindekilerin {which}', '{which} of {list}', { list: any('[1, 2, 3]'), which: pick('max: en büyüğü | the largest', 'min: en küçüğü | the smallest') }, { gives: 'number', ...more }],
  ]),
  // A micro:bit has a word of its own for it.
  ...values('math', 'large', [['map-range', '($x - $a) * ($d - $c) // ($b - $a) + $c', '{x} değerini {a}-{b} aralığından {c}-{d} aralığına çevir', 'turn {x} from {a} to {b} into {c} to {d}', { x: number('0'), a: number('0'), b: number('1023'), c: number('0'), d: number('255') }, { gives: 'number' }]]),

  // ---- Text
  ...values('text', 'all', [
    ['text-filled', 'f$text', '“{text}”, süslü parantez içleri hesaplansın', '“{text}” with what the braces give', { text }, never],
    ['text-into', '$text.format($$with)', '{text}, süslü parantezlerin yerine {with}', '{text} with {with} in place of the braces', { text: words('Değer: {}', 'Value: {}'), with: several('0') }, more],
    ['text-percent', '$text % ($$with)', '“{text}”, % işaretlerinin yerine {with}', '“{text}” with {with} in place of the % signs', { text, with: several('0') }, never],
    ['text-percent-one', '$text % $with', '“{text}”, % işaretinin yerine {with}', '“{text}” with {with} in place of the % sign', { text, with: any('0') }, never],
    ['text-how', '$text.$how()', '{text}, {how}', '{text}, {how}', { text: words(' Merhaba ', ' Hello '), how: pick('upper: büyük harflerle | in large letters', 'lower: küçük harflerle | in small letters', 'strip: iki ucundaki boşluklar olmadan | without the spaces at its ends') }, { gives: 'text', ...more }],
    ['text-pieces', '$text.split($by)', '{text}, her {by} yerinden bölünmüş', '{text}, cut at every {by}', { text: words('1,2,3', '1,2,3'), by: words(',', ',') }, more],
    ['text-words', '$text.split()', '{text}, kelimelere bölünmüş', '{text}, cut into words', { text: words('bir iki', 'one two') }, more],
    ['text-glued', '$by.join($list)', '{list}, aralarına {by} konmuş', '{list}, glued with {by}', { by: words(', ', ', '), list: any('["a", "b"]') }, { gives: 'text', ...more }],
    ['text-begins', '$text.$how($other)', '{text} yazısı {other} {how}', '{text} {how} {other}', { text: words('Merhaba', 'Hello'), how: pick('startswith: ile başlıyor | begins with', 'endswith: ile bitiyor | ends with'), other: words('Mer', 'Hel') }, { gives: 'truth', ...more }],
    ['text-swap', '$text.replace($a, $b)', '{text}, her {a} yerine {b}', '{text} with {b} for every {a}', { text: words('Merhaba', 'Hello'), a: words('a', 'l'), b: words('e', 'L') }, { gives: 'text', ...more }],
    ['ask', 'input($text)', '{text} diye sor, gelen yanıt', 'ask {text}, and what is answered', { text: words('Adın ne? ', 'Your name? ') }, { gives: 'text', ...more }],
    ['ask-line', 'input()', 'yazılıp Enter ile yollanan satır', 'line that somebody types and sends with Enter', undefined, { gives: 'text', ...more }],
  ]),

  // ---- Libraries
  ...lines('more', 'all', [
    ['use-all', 'from $lib import *', '{lib} kütüphanesinin hepsini kullan', 'use everything from the library {lib}', { lib: code }, never],
    ['use-from', 'from $lib import $$names', '{lib} kütüphanesinden {names} kullan', 'use {names} from the library {lib}', { lib: code, names: several() }, never],
    ['use-as', 'import $lib as $name', '{lib} kütüphanesini {name} adıyla kullan', 'use the library {lib} as {name}', { lib: code, name: own('kitap', 'book') }, never],
    ['use', 'import $lib', '{lib} kütüphanesini kullan', 'use the library {lib}', { lib: code }, never],
    ['use-several', 'import $$libs', 'şu kütüphaneleri kullan: {libs}', 'use these libraries: {libs}', { libs: several() }, never],
    ['explanation', ['"""$words"""', "'''$words'''"], 'açıklama: {words}', 'explanation: {words}', { words: code }, never],
    ['fail', 'raise $error', '{error} hatası ver', 'fail with {error}', { error: code }, never],
    ['fail-again', 'raise', 'hatayı yukarı bildir', 'hand the error on', undefined, never],
    ['must-say', 'assert $test, $words', '{test} olmalı, değilse şu hatayı ver: {words}', '{test} must be true, else fail with {words}', { test: code, words: any('""') }, never],
    ['must', 'assert $test', '{test} olmalı, değilse hata ver', '{test} must be true, else fail', { test: code }, never],
  ]),
];

/** `x *= 2` and the other short ways to change something. */
const SIGNS = choices('*=: × | ×', '/=: ÷ | ÷', '//=: ÷ (tam kısmı) | ÷ (whole part)', '%=: % (kalan) | % (remainder)', '**=: üssü | to the power of', '&=: & | &', '|=: | | |', '^=: ^ | ^', '<<=: << | <<', '>>=: >> | >>');
const BY = SIGNS.map(({ code }) => ({ code: `$what ${code as string} $by`, with: { how: code as string } }));

/** Behind all others: what fits nearly everything, so that few lines stay grey. */
/** Behind the shared ones that print a single value, and in front of the block that runs any function. */
export const PRINTS: readonly Kind[] = lines('serial', 'all', [
  ['serial-end', 'print($what, end=$end)', 'seri ekrana {what} yaz, sonuna {end} koy', 'print {what} with {end} at the end', { what: any('0'), end: words(' ', ' ') }, never],
  ['serial-all', 'print($$all)', 'seri ekrana {all} yan yana yaz, alt satıra geç', 'print {all} side by side and start a new line', { all: { is: 'values', first: { tr: '"Sonuç:", 0', en: '"Result:", 0' }, plain: true } }, more],
  ['serial-how', 'print($$all)', 'seri ekrana şöyle yaz: {all}', 'print like this: {all}', { all: several() }, never],
]);

export const LAST: readonly Kind[] = [
  ...lines('control', 'all', [
    ['each-of-any', 'for $item in $what:\n  ...', '{what} içindeki her {item} için', 'for each {item} in {what}', { item, what: any('range(10)') }, never],
    ['each-several', 'for $$items in $what:\n  ...', '{what} içindeki her {items} için', 'for each {items} in {what}', { items: several(), what: any('range(10)') }, never],
    ['work-with', 'with $what as $name:\n  ...', '{what} ile çalış, adı {name}', 'work with {what}, called {name}', { what: code, name: own('dosya', 'file') }, never],
    ['work-in', 'with $what:\n  ...', '{what} ile çalış', 'work with {what}', { what: code }, never],
  ]),
  ...lines('data', 'all', [
    ['object-is', '$name = $value', '{name} artık {value}', '{name} is now {value}', { name: code, value: any('0') }, never],
    ['set-both', '$a = $b = $value', '{a} ve {b} değerini {value} yap', 'set {a} and {b} to {value}', { a: code, b: code, value: any('0') }, never],
    ['item-by', BY, '{what} değerini şu yap: {what} {how} {by}', 'set {what} to {what} {how} {by}', { what: code, how: { is: 'choice', of: SIGNS }, by: any('2') }, never],
  ]),
  ...values('data', 'all', [
    ['part-of', '$what[$from:$to]', '{what} içinden {from}. yerden {to}. yere kadarı (ilk yer 0)', 'part of {what} from place {from} up to {to} (the first is 0)', { what: code, from: number('0'), to: number('1') }, never],
    ['in-turn', '$$items', '{items}', '{items}', { items: several() }, never],
    ['together', '($$items)', 'birlikte: {items}', 'together: {items}', { items: several() }, never],
    ['table', '{$$pairs}', 'tablo: {pairs}', 'table: {pairs}', { pairs: several() }, never],
    ['table-empty', '{}', 'boş tablo', 'empty table', undefined, never],
    ['pair', '$key: $value', '{key}: {value}', '{key}: {value}', { key: code, value: any('0') }, never],
    ['called', '$name=$value', '{name}: {value}', '{name}: {value}', { name: code, value: any('0') }, never],
    ['all-of', '*$list', '{list} içindekilerin hepsi', 'all of {list}', { list: code }, never],
    ['each-of', '$value for $item in $list', '{list} içindeki her {item} için {value}', '{value} for each {item} in {list}', { value: code, item, list: any('range(10)') }, never],
  ]),
  ...values('functions', 'all', [['called-value', '$what($$with)', '{what} sonucu {with}', 'what {what} gives {with}', { what: code, with: several() }, never]]),
  ...lines('functions', 'all', [['called-line', '$what($$with)', '{what} çalıştır {with}', 'run {what} {with}', { what: code, with: several() }, never]]),
];
