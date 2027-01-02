import { able, one } from './classes.ts';
import { any, more, never, number, pick, pickOr, table, words } from './kind.ts';
import type { Blank, Kind } from './types.ts';

/** What a program keeps when the power is off: in the chip, and in files. */

const ESP = ['esp32', 'esp8266', 'rp2040'];
const memory = one(['EEPROMClass']);
const box = one(['Preferences']);
const disk = one(able('open', 'exists', 'mkdir'));
const file = one(['File']);
const name = words('ayarlar', 'settings');
const key = words('sayac', 'count');
const path = words('/kayit.txt', '/log.txt');
const variable: Blank = { is: 'name', of: ['variable', 'object', 'list'], first: { tr: 'sayac', en: 'count' }, make: { arduino: 'int $name = 0;' } };
const SORTS = ['Int: tam sayı | whole number', 'UInt: eksi olmayan sayı | number without a minus', 'Long: büyük tam sayı | large whole number', 'ULong: büyük sayı | large number', 'Float: ondalıklı sayı | number with a point', 'Bool: doğru ya da yanlış | true or false', 'String: yazı | text', 'UChar: küçük sayı | small number', 'UShort: orta boy sayı | middle number'];
const sorts = (how: string): Blank => pick(...SORTS.map((s) => how + s));

export const STORE: readonly Kind[] = table('store', [
  ['eeprom-open', '$memory.begin($size);', '{memory}: {size} baytlık yer aç', '{memory}: open {size} bytes', { memory, size: number('64') }, { chips: ESP }],
  ['eeprom-read', ['$memory.read($at)', '$memory[$at]'], '{memory}: {at}. yerdeki bayt', '{memory}: byte at place {at}', { memory, at: number('0') }, { gives: 'number' }],
  ['eeprom-write', ['$memory.update($at, $value);', '$memory.write($at, $value);', '$memory[$at] = $value;'], '{memory}: {at}. yere {value} sakla', '{memory}: keep {value} at place {at}', { memory, at: number('0'), value: any('0') }],
  ['eeprom-get', '$memory.get($at, $name);', '{memory}: {at}. yerden başlayarak {name} değerini geri al', '{memory}: take {name} back from place {at}', { memory, at: number('0'), name: { ...variable, changes: true } }, more],
  ['eeprom-put', '$memory.put($at, $name);', '{memory}: {at}. yerden başlayarak {name} değerini sakla', '{memory}: keep {name} from place {at} on', { memory, at: number('0'), name: any('0') }, more],
  ['eeprom-commit', '$memory.commit();', '{memory}: saklananları kaydet', '{memory}: save what was kept', { memory }, { chips: ESP }],

  ['box-open', ['$box.begin($name, $locked);', { code: '$box.begin($name);', with: { locked: 'false' } }], '{box}: {name} kutusunu aç, {locked}', '{box}: open the box {name}, {locked}', { box, name, locked: pick('false: yazmak için | to write', 'true: yalnız okumak için | only to read') }],
  ['box-get', ['$box.$how($key, $usual)'], '{box}: {key} adıyla saklanan {how} (yoksa {usual})', '{box}: {how} kept as {key} (or {usual})', { box, how: sorts('get'), key, usual: any('0') }],
  ['box-get-plain', ['$box.$how($key)'], '{box}: {key} adıyla saklanan {how}', '{box}: {how} kept as {key}', { box, how: sorts('get'), key }, never],
  ['box-put', ['$box.$how($key, $value);'], '{box}: {value} değerini {key} adıyla sakla ({how})', '{box}: keep {value} as {key} ({how})', { box, how: sorts('put'), key, value: any('0') }],
  ['box-has', '$box.isKey($key)', '{box}: {key} adında bir şey var', '{box}: there is something called {key}', { box, key }, { gives: 'truth', ...more }],
  ['box-remove', '$box.remove($key);', '{box}: {key} adıyla saklananı sil', '{box}: remove what is kept as {key}', { box, key }, more],
  ['box-clear', '$box.clear();', '{box}: saklanan her şeyi sil', '{box}: remove all that is kept', { box }, more],
  ['box-close', '$box.end();', '{box}: kutuyu kapat', '{box}: close the box', { box }, more],

  ['disk-open', '$disk.begin($pin);', '{disk}: kartı hazırla, seçme pini {pin}', '{disk}: get the card ready, select pin {pin}', { disk, pin: any('10') }, more],
  ['disk-opened', '$disk.begin($pin)', '{disk}: kart hazır, seçme pini {pin}', '{disk}: the card is ready, select pin {pin}', { disk, pin: any('10') }, { gives: 'truth', ...more }],
  ['disk-ready', '$disk.begin()', '{disk} hazır', '{disk} is ready', { disk }, { gives: 'truth', ...more }],
  ['file-new', 'File $name = $disk.open($path, $mode);', '{name}: {disk} içindeki {path} dosyasını aç, {mode}', '{name}: open the file {path} on {disk}, {mode}', { name: { is: 'new', first: { tr: 'dosya', en: 'file' } }, disk, path, mode: pickOr('FILE_READ: okumak için | to read', 'FILE_WRITE: yazmak için | to write', 'FILE_APPEND: sonuna eklemek için | to add at its end', '"r": okumak için | to read', '"w": baştan yazmak için | to write it anew', '"a": sonuna eklemek için | to add at its end') }, more],
  ['file-new-read', 'File $name = $disk.open($path);', '{name}: {disk} içindeki {path} dosyasını okumak için aç', '{name}: open the file {path} on {disk} to read it', { name: { is: 'new', first: { tr: 'dosya', en: 'file' } }, disk, path }, more],
  ['file-there', '$disk.exists($path)', '{disk}: {path} dosyası var', '{disk}: there is a file {path}', { disk, path }, { gives: 'truth', ...more }],
  ['file-remove', '$disk.remove($path);', '{disk}: {path} dosyasını sil', '{disk}: remove the file {path}', { disk, path }, more],
  ['file-close', '$file.close();', '{file}: dosyayı kapat', '{file}: close the file', { file }, more],
  ['file-size', '$file.size()', '{file}: kaç bayt', '{file}: how many bytes', { file }, { gives: 'number', ...more }],
]);
