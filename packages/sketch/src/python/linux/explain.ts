import type { Text } from '@coff/catalog';
import { excText } from '../show.ts';
import { IMPORT_ERROR, Module, TYPE_ERROR, type Exc } from '../value.ts';
import { HATS, placeOf } from './known.ts';

/** Says in simple words what is behind a mistake whose words only Python 3 has. The others are in explain.ts. */
export function explain3(exc: Exc): Text | undefined {
  const words = excText(exc);
  if (exc.cls === IMPORT_ERROR && exc.about) {
    const line = placeOf(exc.about);
    if (line) return { tr: `${exc.about} başka bir modülde: ${line}`, en: `${exc.about} is in another module: ${line}` };
  }
  if (/^'(ImageDraw|FreeTypeFont)' object has no attribute '(textsize|multiline_textsize|getsize|getsize_multiline)'/.test(words)) return { tr: 'Bu fonksiyon Pillow 10 ile kalktı. Yazının yeri ve boyu şöyle bulunur: sol, ust, sag, alt = draw.textbbox((0, 0), yazi, font=font)', en: 'Pillow 10 took this function away. The place and size of a text come from: left, top, right, bottom = draw.textbbox((0, 0), text, font=font)' };
  if (/^module 'board' has no attribute 'A\d+'/.test(words)) return { tr: "Raspberry Pi'nin gerilim ölçen pini yoktur, A0 diye bir pini de yok. SPI pinlerine bir MCP3008 bağla ve onu oku.", en: 'A Raspberry Pi has no pin that measures volts, and no pin called A0. Connect an MCP3008 to the SPI pins and read that.' };
  if (/^a coroutine was expected/.test(words)) return { tr: 'Burada async def ile yazılmış bir fonksiyon parantezleriyle çağrılmalı: asyncio.run(main())', en: 'A function written with async def has to be called here, with its brackets: asyncio.run(main())' };
  if (exc.about && exc.of instanceof Module && exc.of.name === 'gpiozero' && HATS.has(exc.about)) return { tr: `Coff'taki gpiozero'da ${exc.about} yok. Gerçeğinde var, hazır bir ek kart ya da özel bir iş içindir. Aynı parçalar tek tek de yazılır: LED(17), Button(2), Motor(5, 6)`, en: `The gpiozero in Coff has no ${exc.about}. The real one does, for a ready-made add-on board or a special job. The same parts can be written one by one: LED(17), Button(2), Motor(5, 6)` };
  if (exc.about && exc.of instanceof Module && exc.of.name === 'adafruit_motor') return { tr: `Coff'taki adafruit_motor'da yalnız servo var. DC motor için: from gpiozero import Motor`, en: 'The adafruit_motor in Coff has only servo. For a DC motor: from gpiozero import Motor' };
  if (exc.cls !== TYPE_ERROR) return undefined;
  let m = /^(.*)\(\) takes (?:from (\d+) to )?(\d+) positional arguments? but (\d+) w/.exec(words);
  if (m) {
    const [, fn, least, most, given] = m as unknown as [string, string, string | undefined, string, string];
    // Nobody writes the object itself between the brackets of its method.
    const own = /\./.test(fn) ? 1 : 0;
    const [takes, gave] = [Number(most) - own, Number(given) - own];
    const name = fn.split('.').at(-1)!;
    if (own && Number(most) === 0) return { tr: `Bir sınıfın içindeki fonksiyonun ilk parametresi self olmalı: def ${name}(self):`, en: `A function inside of a class needs self as its first parameter: def ${name}(self):` };
    return { tr: `${name} ${least ? 'en çok ' : ''}${takes ? `${takes} değer alıyor` : 'değer almıyor'} ama ${gave} değer verildi.`, en: `${name} takes ${takes || 'no'} ${takes === 1 ? 'value' : 'values'}${least ? ' at most' : ''}, but ${gave} ${gave === 1 ? 'was' : 'were'} given.` };
  }
  m = /^(.*)\(\) missing (\d+) required (?:positional|keyword-only) arguments?: (.*)$/.exec(words);
  if (m) {
    const name = m[1] === 'function' ? '' : m[1]!.replace(/\.__init__$/, '').split('.').at(-1)!;
    const [tr, en] = [m[3]!.replace(/,? and /, ' ve ').replaceAll("'", ''), m[3]!.replaceAll("'", '')];
    return { tr: `${name ? `${name} için gereken` : 'Fonksiyona verilmesi gereken'} ${Number(m[2]) > 1 ? 'değerler' : 'değer'} eksik: ${tr}.`, en: `${name || 'The function'} needs ${Number(m[2]) > 1 ? 'values that were' : 'a value that was'} not given: ${en}.` };
  }
  m = /^(.*)\(\) got an unexpected keyword argument '(.*)'$/.exec(words);
  if (m) return { tr: `${m[1]!.replace(/\.__init__$/, '').split('.').at(-1)} fonksiyonunun ${m[2]} adında bir değeri yok.`, en: `${m[1]!.replace(/\.__init__$/, '').split('.').at(-1)} has no value called ${m[2]}.` };
  m = /^(.*)\(\) got multiple values for argument '(.*)'$/.exec(words);
  if (m) return { tr: `${m[2]} değeri iki kez verildi.`, en: `The value ${m[2]} was given twice.` };
  m = /^Can't instantiate abstract class (\S+) without an implementation for abstract methods? (.*)$/.exec(words);
  if (m) return { tr: `${m[1]} sınıfından nesne yapılamaz: ${m[2]!.replaceAll("'", '')} için bir fonksiyon yazılmamış.`, en: `No object can be made of the class ${m[1]}: a function for ${m[2]!.replaceAll("'", '')} is missing.` };
  return undefined;
}
