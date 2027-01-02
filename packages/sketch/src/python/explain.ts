import type { Text } from '@coff/catalog';
import { closest } from '../problem.ts';
import { names } from './builtins.ts';
import { Disk } from './disk.ts';
import { arduino, forgotten, leftOut, missing } from './known.ts';
import { explain3 } from './linux/explain.ts';
import { nameAtSchool, noPicture } from './microbit/known.ts';
import { libraries } from './native.ts';
import type { Runner } from './runner.ts';
import { errorName, excText, repr } from './show.ts';
import { elsewhere } from './ports.ts';
import * as V from './value.ts';
import { builtins, Class, era, Instance, Module, type Exc, type Place } from './value.ts';

/** What a kind of value is called: `a list`. */
const KINDS: Record<string, [tr: string, en: string]> = {
  int: ['bir tam sayı', 'a whole number'], float: ['bir ondalıklı sayı', 'a number with a point'], str: ['bir metin', 'a text'], list: ['bir liste', 'a list'], tuple: ['bir demet', 'a tuple'], dict: ['bir sözlük', 'a dictionary'], set: ['bir küme', 'a set'], bool: ['True ya da False', 'True or False'], NoneType: ['None', 'None'], function: ['bir fonksiyon', 'a function'], bound_method: ['bir metot', 'a method'], module: ['bir modül', 'a module'], bytes: ['bytes', 'bytes'], bytearray: ['bytearray', 'a bytearray'], range: ['bir range', 'a range'], generator: ['bir üreteç', 'a generator'], type: ['bir sınıf', 'a class'],
};
const kindOf = (name: string): [tr: string, en: string] => KINDS[name] ?? [`bir ${name} nesnesi`, `an object of the class ${name}`];

/** "Did you mean ...?" */
export const meant = (name: string, known: Iterable<string>): Text => {
  const near = closest(name, known);
  return near ? { tr: ` Şunu mu demek istedin: ${near}?`, en: ` Did you mean ${near}?` } : { tr: '', en: '' };
};

/** What is wrong with a name that nobody knows. */
export function unknown(name: string, known: Iterable<string>): Text {
  if (name === 'self') return { tr: 'self adı bilinmiyor. Bir sınıfın içindeki her fonksiyonun ilk parametresi self olmalı: def yak(self):', en: 'The name self is not known. It has to be the first parameter of every function inside a class: def light(self):' };
  const foreign = arduino(name) ?? (era.school ? nameAtSchool(name) : undefined);
  if (foreign) return foreign;
  const line = forgotten(name);
  if (line) return { tr: `${name} bilinmiyor. Programın başında şu satır eksik: ${line}`, en: `${name} is not known. This line is missing at the top of the program: ${line}` };
  const near = meant(name, known);
  if (near.tr) return { tr: `${name} adı bilinmiyor.${near.tr}`, en: `The name ${name} is not known.${near.en}` };
  return { tr: `${name} adı bilinmiyor. Bir değişkense önce ona bir değer verilmeli, bir metinse tırnak içinde yazılmalı.`, en: `The name ${name} is not known. A variable needs a value first, and a text has to stand in quotes.` };
}

const OS: Record<string, Text> = {
  ENOENT: { tr: 'Bu adda bir dosya ya da klasör yok.', en: 'There is no file or folder with this name.' },
  EEXIST: { tr: 'Bu adda bir şey zaten var.', en: 'Something with this name is there already.' },
  EISDIR: { tr: 'Bu bir klasör, dosya değil.', en: 'This is a folder, not a file.' },
  ENOSPC: { tr: 'Kartın dosya alanı doldu.', en: 'There is no room left for files on the board.' },
  EPERM: { tr: 'Bu dosyayla bu iş yapılamaz: okumak için "r", yazmak için "w" ya da "a" ile açılmalı.', en: 'This cannot be done with the file: open it with "r" to read, with "w" or "a" to write.' },
  EIO: { tr: 'Parça yanıt vermedi. Kablolarını ve adresini denetle.', en: 'The part did not answer. Check its wires and its address.' },
  ENODEV: { tr: 'Bu adreste bir parça bulunamadı. Kablolarını ve adresini denetle.', en: 'No part was found at this address. Check its wires and its address.' },
  ETIMEDOUT: { tr: 'Parça zamanında yanıt vermedi. Kablolarını denetle.', en: 'The part did not answer in time. Check its wires.' },
};

/** Says in simple words why a program stopped. */
export function explain(exc: Exc, m: Runner): Text {
  if (exc.hint) return exc.hint;
  const words = excText(exc);
  const { cls } = exc;
  // Python 3 has more exceptions and other words. Behind most of them stand the same mistakes.
  const own = ownFile(exc, m) ?? (era.three ? (explain3(exc) ?? cls.order.map((c) => findFor(c, exc.words ?? words, exc, m)).find((t) => t)) : findFor(cls, exc.words ?? words, exc, m));
  if (own) return own;
  const end = words ? `: ${words}` : '.';
  return { tr: `Program bir hata yüzünden durdu. ${cls.name}${end}`, en: `An error stopped the program. ${cls.name}${end}` };
}

/** A name that a file of the person does not have, when the reason is not its spelling. */
function ownFile({ about, of }: Exc, m: Runner): Text | undefined {
  if (!about || !(of instanceof Module)) return undefined;
  const path = of.get('__file__');
  if (typeof path !== 'string' || !m.disk.read(Disk.path(path))) return undefined;
  const file = path.replace(/^\/(home\/pi\/)?/, '');
  const library = m.libraries.get(of.name);
  if (library && (!library.families || library.families.includes(m.world.chip.family))) return { tr: `import ${of.name} senin ${file} dosyanı açtı, asıl ${of.name} modülünü değil. Senin dosyanda ${about} yok. Asıl modül gerekiyorsa kendi dosyana başka bir ad ver.`, en: `import ${of.name} opened your own file ${file} and not the real module ${of.name}. Your file has no ${about}. If you need the real one, give your file another name.` };
  return of.busy ? { tr: `${file} henüz sonuna kadar okunmadı ve ${about} satırına gelinmedi, çünkü dosyalar birbirini import ediyor. İkisinin de kullandığı şeyleri üçüncü bir dosyaya koy.`, en: `${file} has not been read to its end, so there is no ${about} yet: the files import each other. Put what both of them use into a third file.` } : undefined;
}

function findFor(cls: Class, words: string, exc: Exc, m: Runner): Text | undefined {
  const first = exc.args[0];
  switch (cls) {
    case V.NAME_ERROR: return nameError(words, exc, m);
    case V.ATTRIBUTE_ERROR: return exc.about === undefined ? undefined : attributeError(exc.about, exc, m);
    case V.IMPORT_ERROR: return importError(words, exc, m);
    case V.TYPE_ERROR: return typeError(words, exc.about);
    case V.VALUE_ERROR: return valueError(words);
    case V.INDEX_ERROR:
      if (/^(list|tuple|str|bytes|bytearray|array) index out of range|^(string|bytes) index/.test(words)) return { tr: 'Bu sırada bir öğe yok. Sıralar 0\'dan başlar: 3 öğelik bir listenin son sırası 2\'dir.', en: 'There is no item at this place. Places are counted from 0: the last place of a list with 3 items is 2.' };
      return /empty/.test(words) ? { tr: 'Boş bir listeden öğe alınamaz.', en: 'Nothing can be taken out of an empty list.' } : undefined;
    case V.KEY_ERROR: return first === undefined ? undefined : { tr: `Sözlükte ${repr(first)} anahtarı yok. Olmayabilecek bir anahtar .get(...) ile sorulur.`, en: `The dictionary has no key ${repr(first)}. Ask for a key that may be missing with .get(...).` };
    case V.ZERO_DIVISION_ERROR: return { tr: 'Bir sayı sıfıra bölünemez.', en: 'A number cannot be divided by zero.' };
    case V.MEMORY_ERROR: return { tr: `Kartın belleği doldu (${Math.round(m.chip.heap / 1024)} KB). Büyüyüp duran bir liste ya da metin olabilir.`, en: `The memory of the board is full (${Math.round(m.chip.heap / 1024)} KB). A list or a text may be growing without end.` };
    case V.RUNTIME_ERROR: return /recursion/.test(words) ? { tr: 'Fonksiyonlar birbirini çok fazla iç içe çağırdı. Kendini çağıran bir fonksiyonun durma koşulu eksik olabilir.', en: 'Functions called each other too many levels deep. A function that calls itself may lack the condition to stop.' } : undefined;
    case V.ASSERTION_ERROR: return { tr: `assert satırındaki koşul doğru çıkmadı${words ? `: ${words}` : '.'}`, en: `The condition of the assert line was not true${words ? `: ${words}` : '.'}` };
    case V.OS_ERROR: {
      const name = errorName(first, m.world.chip.family);
      return name && OS[name] ? { tr: `${OS[name].tr} (${name})`, en: `${OS[name].en} (${name})` } : undefined;
    }
    case V.UNICODE_ERROR: return { tr: 'Bu baytlar bir metin değil.', en: 'These bytes are not a text.' };
    case V.STOP_ITERATION: return { tr: 'next(...) çağrıldı ama başka öğe kalmamıştı.', en: 'next(...) was called, but there was nothing left.' };
    case V.NOT_IMPLEMENTED_ERROR:
      return /step=1/.test(words) ? { tr: 'MicroPython metinleri yalnız adım vermeden dilimler: s[1:4]. s[::-1] yerine "".join(reversed(s)) yazılabilir.', en: 'MicroPython slices a text only without a step: s[1:4]. Instead of s[::-1] write "".join(reversed(s)).' } : undefined;
  }
  return undefined;
}

function nameError(words: string, exc: Exc, m: Runner): Text | undefined {
  if (words.startsWith('local variable')) {
    const { about } = exc;
    if (!about) return undefined;
    return m.main.get(about) !== undefined && !(m.main.get(about) instanceof Module)
      ? { tr: `Bu fonksiyon ${about} için kendi değişkenini kullanıyor, onun da henüz değeri yok. Dışarıdaki ${about} isteniyorsa fonksiyonun ilk satırına şunu yaz: global ${about}`, en: `This function uses a variable ${about} of its own, which has no value yet. To use the one outside, write this as the first line of the function: global ${about}` }
      : { tr: `${about} değişkeninin burada henüz bir değeri yok.`, en: `The variable ${about} has no value here yet.` };
  }
  const name = /^name '(.*)' isn't defined$/.exec(words)?.[1];
  if (name === undefined) return undefined;
  const [place] = exc.trace;
  if (isOfSelf(name, place, m)) return { tr: `${name} adında bir değişken yok ama nesnede var. Başına self yaz: self.${name}`, en: `There is no variable ${name}, but the object has one. Write self in front of it: self.${name}` };
  return unknown(name, nearby(place, m));
}
/** The names that a line of the program can use. Every file has its own. */
export const nearby = (place: Place | undefined, m: Runner): string[] => [...(place?.locals ?? []), ...[...(place?.module ?? m.here).cells].filter(([, c]) => c.v !== undefined).map(([k]) => k), ...builtins()];
export const isOfSelf = (name: string, place: Place | undefined, m: Runner): boolean => place?.self instanceof Instance && m.look(place.self, name) !== undefined;

/** What other languages call it. */
const OTHERS: Record<string, string> = { push: 'x.append(5)', length: 'len(x)', size: 'len(x)', toString: 'str(x)', charAt: 'x[0]', indexOf: 'x.index("a")', contains: '"a" in x', toUpperCase: 'x.upper()', toLowerCase: 'x.lower()', trim: 'x.strip()', substring: 'x[1:3]' };

function attributeError(name: string, exc: Exc, m: Runner): Text {
  const o = exc.of;
  if (o === null) return { tr: `Burada bir nesne beklenirken None var, ondan .${name} istenemez. Değer bir fonksiyondan geldiyse o fonksiyon return ile bir şey vermiyor olabilir.`, en: `There is None where an object is needed, and None has no .${name}. If the value came from a function, that function may not return anything.` };
  const port = elsewhere(o instanceof Module || o instanceof Class ? o.name : V.typeOf(o).name, name, m.world.chip.family);
  if (port) return port;
  const other = Object.hasOwn(OTHERS, name) && V.typeOf(o).native ? OTHERS[name] : undefined;
  const near = other ? { tr: ` Python'da şöyle yazılır: ${other}`, en: ` Python writes it like this: ${other}` } : meant(name, names(m, o));
  if (era.school && !near.tr && o instanceof Class && o.name === 'MicroBitImage') return noPicture(name);
  const who = o instanceof Module ? [`${o.name} modülünde`, `The module ${o.name} has no`] : o instanceof Class ? [`${o.name} sınıfında`, `The class ${o.name} has no`] : ((k) => [`Değer ${k[0]}, onda`, `The value is ${k[1]} and has no`])(kindOf(V.typeOf(o).name));
  const own = V.typeOf(o) === V.STR || V.isInt(o) || o instanceof Module ? leftOut(name) : undefined;
  if (own && !near.tr) return own;
  return { tr: `${who[0]} ${name} diye bir şey yok.${near.tr}`, en: `${who[1]} ${name}.${near.en}` };
}

function importError(words: string, exc: Exc, m: Runner): Text | undefined {
  const name = /^no module named '([^']*)'/.exec(words)?.[1];
  if (/relative import/.test(words)) return { tr: 'Başı nokta olan import yalnız bir paketin içindeki dosyalarda çalışır. Burada noktasız yaz: from robot import Wheel', en: 'An import that starts with a point only works in the files of a package. Write it without the point here: from robot import Wheel' };
  if (name === undefined) return exc.about && exc.of instanceof Module ? attributeError(exc.about, exc, m) : undefined;
  const why = missing(name.split('.')[0]!, m.world.chip.family);
  if (why) return why;
  const near = meant(name, [...libraries(m.world.chip.family).keys(), ...m.disk.list().map((f) => f.name.replace(m.disk.home, '')).flatMap((file) => (/^(lib\/)?[^/]+\.py$/.test(file) ? [file.replace(/^lib\/|\.py$/g, '')] : []))]);
  return { tr: `${name} adında bir modül yok.${near.tr}`, en: `There is no module called ${name}.${near.en}` };
}

function typeError(words: string, how: string | undefined): Text | undefined {
  // Functions of the libraries say how they are called.
  const so = how === undefined ? { tr: '', en: '' } : { tr: ` Şöyle yazılır: ${how}`, en: ` It is written like this: ${how}` };
  let m = /^unsupported types for __(.*)__: '(.*)', '(.*)'$/.exec(words) ?? undefined;
  const kinds = (a: string, b: string): Text => ({ tr: `${kindOf(a)[0]} ile ${kindOf(b)[0]}`, en: `${kindOf(a)[1]} and ${kindOf(b)[1]}` });
  // `if knob.read_u16 > 100:`
  if (/^unsupported types for .*'(bound_method|function)'/.test(words)) return { tr: 'Burada bir fonksiyonun sonucu yerine fonksiyonun kendisi var. Adının sonuna parantez yaz: value() gibi.', en: 'There is a function here instead of its result. Write brackets behind its name, as in value().' };
  const cap = (t: Text): Text => ({ tr: t.tr[0]!.toLocaleUpperCase('tr') + t.tr.slice(1), en: t.en[0]!.toUpperCase() + t.en.slice(1) });
  if (m) {
    const [, op, a, b] = m as unknown as [string, string, string, string];
    const both = kinds(a, b);
    const other = a === 'str' ? b : b === 'str' ? a : '';
    if (/^(int|float|bool)$/.test(other) && /add/.test(op)) return { tr: 'Bir metin ile bir sayı + ile birleştirilemez. Sayı str(...) ile metne, metin int(...) ile sayıya çevrilir.', en: 'A text and a number cannot be joined with +. str(...) turns a number into a text, int(...) turns a text into a number.' };
    return cap({ tr: `${both.tr} arasında bu işlem yapılamaz.`, en: `${both.en} do not go together with this operator.` });
  }
  m = /^can't convert '(.*)' object to str implicitly$/.exec(words) ?? undefined;
  if (m && /^(int|float)$/.test(m[1]!)) return { tr: 'Bir metin ile bir sayı böyle birlikte kullanılamaz. Sayı str(...) ile metne, metin int(...) ile sayıya çevrilir.', en: 'A text and a number cannot be used together like this. str(...) turns a number into a text, int(...) turns a text into a number.' };
  if (m) return { tr: `Burada bir metin gerekiyor ama ${kindOf(m[1]!)[0]} var. str(...) onu metne çevirir.`, en: `A text is needed here, but there is ${kindOf(m[1]!)[1]}. str(...) turns it into a text.` };
  m = /^can't convert (.*) to (int|float)$/.exec(words) ?? undefined;
  if (m) return { tr: `Burada ${m[2] === 'int' ? 'bir tam sayı' : 'bir sayı'} gerekiyor ama ${kindOf(m[1]!)[0]} var.${m[1] === 'float' ? ' int(...) onu tam sayıya çevirir.' : m[1] === 'str' ? ` ${m[2]}(...) metni sayıya çevirir.` : ''}`, en: `${m[2] === 'int' ? 'A whole number' : 'A number'} is needed here, but there is ${kindOf(m[1]!)[1]}.${m[1] === 'float' ? ' int(...) turns it into a whole number.' : m[1] === 'str' ? ` ${m[2]}(...) turns the text into a number.` : ''}` };
  m = /^'(.*)' object isn't callable$/.exec(words) ?? undefined;
  if (m) return { tr: `Parantezle çağrılan şey bir fonksiyon değil, ${kindOf(m[1]!)[0]}. Aynı addaki bir değişken fonksiyonun yerini almış olabilir.`, en: `What is called with brackets is not a function but ${kindOf(m[1]!)[1]}. A variable with the same name may have replaced the function.` };
  m = /^'(.*)' object isn't iterable$/.exec(words) ?? undefined;
  if (m) return { tr: `for ile dolaşılacak bir liste gerekiyor ama burada ${kindOf(m[1]!)[0]} var.${m[1] === 'int' ? ' Sayarak dönmek için range(...) kullanılır.' : ''}`, en: `A list or something like it is needed to go through, but there is ${kindOf(m[1]!)[1]}.${m[1] === 'int' ? ' Use range(...) to count.' : ''}` };
  m = /^'(.*)' object isn't subscriptable$/.exec(words) ?? undefined;
  if (m) return { tr: `Köşeli parantez liste, metin ve sözlük içindir ama burada ${kindOf(m[1]!)[0]} var.`, en: `Square brackets are for lists, texts and dictionaries, but there is ${kindOf(m[1]!)[1]}.` };
  m = /^'(.*)' object doesn't support item (assignment|deletion)$/.exec(words) ?? undefined;
  if (m) return { tr: `Değer ${kindOf(m[1]!)[0]}, içindeki tek bir öğe değiştirilemez. Liste kullanılabilir ya da yeni bir değer yapılabilir.`, en: `The value is ${kindOf(m[1]!)[1]}, and a single item of it cannot be changed. Use a list, or make a new value.` };
  m = /^object of type '(.*)' has no len\(\)$/.exec(words) ?? undefined;
  if (m) return { tr: `len(...) öğeleri sayar ama burada ${kindOf(m[1]!)[0]} var.`, en: `len(...) counts items, but there is ${kindOf(m[1]!)[1]}.` };
  m = /^(.*) indices must be integers, not (.*)$/.exec(words) ?? undefined;
  if (m) return { tr: `Köşeli parantezin içinde bir tam sayı olmalı ama ${kindOf(m[2]!)[0]} var.`, en: `There has to be a whole number in the square brackets, but there is ${kindOf(m[2]!)[1]}.` };
  m = /^function (?:takes|expected at most) (\d+) (?:positional )?arguments(?: but|, got) (\d+)/.exec(words) ?? undefined;
  if (m) {
    // Nobody writes the object itself between the brackets of its method.
    const own = how?.startsWith('.') ? 1 : 0;
    const [takes, given] = [Number(m[1]) - own, Number(m[2]) - own];
    const most = /at most/.test(words);
    // `def on():` inside of a class
    const self = given === takes + 1;
    const name = given > takes ? /[(,] ?\*, (\w+(?:=[^,)]+)?)/.exec(how ?? '')?.[1] : undefined;
    const named = name ? { tr: `. * işaretinden sonrakiler adıyla verilir, örneğin ${name}.`, en: `. What stands behind the * needs its name, for example ${name}.` } : { tr: '', en: '' };
    return {
      tr: `Bu fonksiyon ${most ? 'en çok ' : ''}${takes ? `${takes} değer` : 'değer'} ${takes ? 'alıyor' : 'almıyor'} ama ${given ? `${given} değer verildi` : 'hiç değer verilmedi'}.${so.tr || (self ? ' Bir sınıfın içindeki fonksiyonun ilk parametresi self olmalı.' : '')}${named.tr}`,
      en: `This function takes ${takes || 'no'} ${takes === 1 ? 'value' : 'values'}${most ? ' at most' : ''}, but ${given || 'none'} ${given < 2 ? 'was' : 'were'} given.${so.en || (self ? ' A function inside of a class needs self as its first parameter.' : '')}${named.en}`,
    };
  }
  if (/^function missing/.test(words) || /^'.*' argument required$/.test(words)) return { tr: `Fonksiyona verilmesi gereken bir değer eksik.${so.tr}`, en: `A value that the function needs is missing.${so.en}` };
  m = /^unexpected keyword argument '(.*)'$/.exec(words) ?? undefined;
  if (m) return { tr: `Bu fonksiyon ${m[1]} adında bir değer bilmiyor.${so.tr}`, en: `This function does not know a value called ${m[1]}.${so.en}` };
  if (words === 'object with buffer protocol required') return { tr: 'Burada bytes ya da bytearray gerekiyor, tek bir sayı ya da liste olmaz. 5 yerine bytes([5]), [5, 10] yerine bytes([5, 10]) yaz.', en: 'This place needs bytes or a bytearray, not a single number or a list. Write bytes([5]) instead of 5 and bytes([5, 10]) instead of [5, 10].' };
  m = /^function got multiple values for argument '(.*)'$/.exec(words) ?? undefined;
  if (m) return { tr: `${m[1]} değeri iki kez verildi.${so.tr}`, en: `The value ${m[1]} was given twice.${so.en}` };
  m = /^unsupported type for __hash__: '(.*)'$/.exec(words) ?? undefined;
  if (m) return { tr: `Sözlükte anahtar ya da kümede öğe olarak ${kindOf(m[1]!)[0]} kullanılamaz.`, en: `A dictionary key or an item of a set cannot be ${kindOf(m[1]!)[1]}.` };
  if (words === 'function doesn\'t take keyword arguments') return { tr: 'Bu fonksiyona değerler adla (ad=değer) verilemez, yalnız sırayla verilir.', en: 'This function takes its values only by their order, not by name (name=value).' };
  if (words === 'coroutine expected') return { tr: 'Burada async def ile yazılmış bir fonksiyon parantezleriyle çağrılmalı: asyncio.run(main())', en: 'A function written with async def has to be called here, with its brackets: asyncio.run(main())' };
  return undefined;
}

function valueError(words: string): Text | undefined {
  let m = /^invalid syntax for integer with base (\d+)$/.exec(words) ?? undefined;
  if (m) return { tr: 'int(...) bu metni sayıya çeviremedi. İçinde yalnız rakam olmalı.', en: 'int(...) could not turn this text into a number. It must hold digits only.' };
  if (words === 'invalid syntax for number') return { tr: 'float(...) bu metni sayıya çeviremedi. Ondalık işareti virgül değil noktadır.', en: 'float(...) could not turn this text into a number. The decimal sign is a point, not a comma.' };
  if (words === 'math domain error') return { tr: 'Bu hesabın bir sonucu yok: örneğin eksi bir sayının karekökü.', en: 'This calculation has no result: the square root of a negative number, for example.' };
  if (words === 'syntax error in JSON') return { tr: 'Bu metin düzgün bir JSON değil. Adlar ve metinler çift tırnak içinde durmalı, her parantez kapanmalı.', en: 'This text is not proper JSON. Names and texts have to stand in double quotes, and every bracket has to be closed.' };
  m = /^unknown format code '(.*)' for object of type '(.*)'$/.exec(words) ?? undefined;
  if (m) return { tr: `"${m[1]}" biçimi burada kullanılamaz: değer ${kindOf(m[2]!)[0]}. Örnekler: d tam sayı, .2f ondalıklı sayı, s metin.`, en: `The format "${m[1]}" cannot be used here: the value is ${kindOf(m[2]!)[1]}. Examples: d for whole numbers, .2f for numbers with a point, s for texts.` };
  if (words === 'object not in sequence') return { tr: 'Aranan öğe listede yok.', en: 'The item is not in the list.' };
  if (words === 'substring not found') return { tr: 'Aranan metin bulunamadı. find(...) hata vermek yerine -1 verir.', en: 'The text was not found. find(...) gives -1 instead of an error.' };
  if (words === 'arg is an empty sequence') return { tr: 'Boş bir listenin en küçük ya da en büyük öğesi yoktur.', en: 'An empty list has no smallest or largest item.' };
  m = /^need more than (\d+) values to unpack$/.exec(words) ?? undefined;
  if (m) return { tr: `Eşittir işaretinin solunda daha çok ad var, sağdan ise ${m[1]} değer geldi.`, en: `There are more names to the left of the equals sign than values: only ${m[1]} came.` };
  m = /^too many values to unpack \(expected (\d+)\)$/.exec(words) ?? undefined;
  if (m) return { tr: `Eşittir işaretinin solunda ${m[1]} ad var ama sağdan daha çok değer geldi.`, en: `There are ${m[1]} names to the left of the equals sign, but more values came.` };
  return undefined;
}

