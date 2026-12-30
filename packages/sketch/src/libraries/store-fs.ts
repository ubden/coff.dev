import { after, printing, takes } from '../core.ts';
import { SdCard } from '../devices/store-card.ts';
import { Disk, flashOf, isShort, type Entry, type Shape } from '../devices/store-files.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { outputs, shift, Spi, SPI_OBJECT } from './spi.ts';

type Kind = 'sd' | 'spiffs' | 'littlefs';
const NAMES: Record<Kind, string> = { sd: 'SD', spiffs: 'SPIFFS', littlefs: 'LittleFS' };

/** Ways to open a file as numbers. The boards with an ESP32 have words for them, and there `FILE_WRITE` empties the file. */
const [READ, WRITE, APPEND, CREATE, EMPTY] = [1, 2, 4, 0x10, 0x40] as const;
const FILE_WRITE = READ | WRITE | APPEND | CREATE;
const FILE_APPEND = 0x100 | WRITE | APPEND | CREATE;
const WORDS: Record<string, number> = { r: READ, w: WRITE | CREATE | EMPTY, a: WRITE | APPEND | CREATE, 'r+': READ | WRITE, 'w+': READ | WRITE | CREATE | EMPTY, 'a+': READ | WRITE | APPEND | CREATE };

const family = (m: Machine): string => m.world.chip.family;
/** The library of the small boards: names of eight letters, and a file that nobody closes stays open for ever. */
export const small = (m: Machine): boolean => !['esp32', 'esp8266', 'rp2040'].includes(family(m));

/** Some functions belong to other boards or to another place for files. There the program would not even be built. */
function only(m: Machine, here: boolean, name: string, tr: string, en: string): void {
  if (!here) m.stop(`Burada ${name}() yok. ${tr}`, `There is no ${name}() here. ${en}`);
}

/** A name as the old kind of text, as programs hand it on to functions that take `const char *`. */
const chars = (m: Machine, text: string): Ref => new Ref([...Array.from(text, (c) => (small(m) ? (c.charCodeAt(0) << 24) >> 24 : c.charCodeAt(0))), 0], 0);
const letters = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return text;
};

/** An open file or folder. Variables that hold it share it. */
export class OpenFile {
  readonly fs: FileSystem | undefined;
  readonly path: string;
  readonly mode: number;
  /** Undefined: closed, or it never opened. */
  entry: Entry | undefined;
  /** The machine that opened it. */
  readonly by: Machine | undefined;
  private place = 0;
  /** The rest of the file as a list, for functions that take bytes from any source. What is gone from it counts as read. */
  private lent: { box: number[]; from: number } | undefined;
  /** How long the file is, with everything that this program has written. */
  end: number;
  /** Something is written that the list of files does not know yet. */
  loose = false;
  /** Milliseconds that the small boards wait for more letters at the end. */
  timeout: number;
  private rest: Entry[] | undefined;

  constructor(m?: Machine, fs?: FileSystem, path = '', entry?: Entry, mode: number = READ) {
    this.by = m;
    this.fs = fs;
    this.path = path;
    this.entry = entry;
    this.mode = mode;
    this.end = entry?.size ?? 0;
    this.timeout = m && !small(m) ? 0 : 1000;
    if (mode & APPEND) this.at = this.end;
  }

  /** The place of the next byte. */
  get at(): number {
    return this.lent ? this.lent.from - this.lent.box.length : this.place;
  }
  set at(to: number) {
    this.lent = undefined;
    this.place = to;
  }
  inbox(m: Machine): number[] {
    if (this.lent?.from !== this.end) {
      const { at } = this;
      const box = Array.from(this.read(m, this.left));
      this.at = at;
      this.lent = { box, from: at + box.length };
    }
    return this.lent!.box;
  }

  truth = (): boolean => this.entry !== undefined;
  get folder(): boolean {
    return this.entry?.inside !== undefined;
  }
  get left(): number {
    return this.entry && !this.folder ? Math.max(0, this.end - this.at) : 0;
  }
  name(m: Machine): string {
    if (!this.entry) return '';
    if (small(m)) return this.fs!.disk(m)?.short(this.entry, this.path) ?? '';
    return this.path === '/' ? '/' : this.path.slice(this.path.lastIndexOf('/') + 1);
  }

  /** The next bytes, fewer at the end of the file. */
  read(m: Machine, count: number): Uint8Array {
    const { entry } = this;
    if (!entry || this.folder || !this.fs!.disk(m)) return new Uint8Array(0);
    if (!(this.mode & READ)) {
      m.world.note(`read ${this.path}`, `${this.path} yalnız yazmak için açıldı. Okumak için kapat ve FILE_READ ile yeniden aç.`, `${this.path} was opened only for writing. Close it and open it again with FILE_READ to read it.`);
      return new Uint8Array(0);
    }
    const bytes = entry.bytes.slice(this.at, Math.min(this.end, this.at + count));
    this.fs!.blocks(m, Math.ceil((this.at + bytes.length) / 512) - Math.ceil(this.at / 512));
    this.at += bytes.length;
    takes(m, 3 + bytes.length, 0.2 + bytes.length * 0.01);
    return bytes;
  }

  write(m: Machine, text: string): number {
    const { entry } = this;
    if (!entry || !this.fs) {
      m.world.note('file closed', 'Program açık olmayan bir dosyaya yazıyor. Önce if (dosya) ile açıldığına bak, close() sonrasında da yeniden aç.', 'The program writes to a file that is not open. Check with if (file) that it opened, and open it again after close().');
      return 0;
    }
    const disk = this.fs.disk(m);
    if (!disk || this.folder) return 0;
    if (!(this.mode & WRITE)) {
      m.world.note(`write ${this.path}`, `${this.path} yalnız okumak için açıldı, bu yüzden yazılmıyor. FILE_WRITE ile aç.`, `${this.path} was opened only for reading, so nothing is written. Open it with FILE_WRITE.`);
      return 0;
    }
    // On the large boards everything goes to the end of a file that was opened with "a".
    if (this.mode & APPEND && !small(m)) this.at = this.end;
    const count = disk.put(entry, this.at, Array.from(text, (c) => c.charCodeAt(0) & 255), this.end);
    if (count < text.length) m.world.note(`full ${this.fs.kind}`, `${this.fs.where.tr} yer kalmadı.`, `There is no room left ${this.fs.where.en}.`);
    this.fs.blocks(m, Math.floor((this.at + count) / 512) - Math.floor(this.at / 512));
    this.at += count;
    this.end = Math.max(this.end, this.at);
    if (count) this.loose = true;
    takes(m, 6 + 2 * count, 0.5 + 0.02 * count);
    return count;
  }

  /** Puts everything on the card. The block with the bytes, then the one with the list of files. */
  flush(m: Machine): void {
    if (!this.entry || !this.loose) return;
    const disk = this.fs!.disk(m);
    if (!disk) return;
    this.fs!.blocks(m, 3);
    this.save(disk);
  }
  save(disk: Disk): void {
    this.loose = false;
    disk.save(this.entry!, this.end);
  }
  close(m: Machine): void {
    this.flush(m);
    this.entry = undefined;
  }

  seek(m: Machine, to: number): number {
    takes(m, 10, 1);
    if (!this.entry || to < 0 || to > this.end) return 0;
    this.at = to;
    return 1;
  }

  next(m: Machine, mode: number): OpenFile {
    const disk = this.fs?.disk(m);
    if (!disk || !this.entry?.inside) return new OpenFile();
    this.fs!.blocks(m, 1);
    this.rest ??= disk.inside(this.entry);
    const entry = this.rest.shift();
    if (!entry) return new OpenFile();
    return new OpenFile(m, this.fs, `${this.path === '/' ? '' : this.path}/${small(m) ? disk.short(entry, `${this.path}/${entry.name}`) : entry.name}`, entry, mode);
  }
  rewind(): void {
    this.rest = undefined;
  }
}

/** Is this object still in a variable of the program? The large boards close a file as soon as nobody holds it. */
function held(file: OpenFile): boolean {
  const { globals, stack, sp } = file.by as unknown as { globals: unknown[]; stack: unknown[]; sp: number };
  const holds = (v: unknown): boolean => v === file || (Array.isArray(v) && v.length < 100 && v.some(holds));
  return globals.some(holds) || stack.slice(0, sp).some(holds);
}

/** Files that programs have written to and not closed yet. */
const writers = new WeakMap<Disk, Set<OpenFile>>();

/** Looks after files that nobody closed. `now`: the machine that runs; a file of an earlier one has lost what was not saved. */
function sweep(disk: Disk, now?: Machine): void {
  for (const file of writers.get(disk) ?? []) {
    const gone = now !== undefined && file.by !== now;
    if (file.entry && file.loose) {
      if (!small(file.by!) && !held(file)) file.save(disk);
      else if (gone) now.world.note(`lost ${file.path}`, `Program yeniden başlamadan önce ${file.path} kapatılmadı, bu yüzden son yazılanlar kayboldu. Yazdıktan sonra close(); ya da flush(); yaz.`, `${file.path} was not closed before the program started again, so what was written last is lost. Write close(); or flush(); after writing.`);
      else continue;
    } else if (file.entry && !gone) continue;
    writers.get(disk)!.delete(file);
  }
}

/**
 * The part of the flash that is meant for files, as the libraries tell its size: on an ESP32 with 4 MB, on an
 * ESP8266 with 2 MB for files, and on a Pico for which 1 MB was chosen. SPIFFS keeps a part for itself.
 */
function shapeOf(m: Machine, kind: Kind): Shape {
  const esp32 = family(m) === 'esp32';
  if (kind === 'spiffs') return { room: esp32 ? 1_318_001 : 1_953_282, block: 251, taken: 0, flat: true, longest: 30 };
  const [room, block] = esp32 ? [1_441_792, 4096] : family(m) === 'esp8266' ? [2_072_576, 8192] : [1_048_576, 4096];
  return { room, block, taken: 2, longest: esp32 ? 63 : 31 };
}

interface Mounted {
  /** The files, as long as the program can reach them. */
  disk(): Disk | undefined;
  /** Bits in a second on the wires to a card. */
  hertz?: number;
}

/** What programs call SD, LittleFS or SPIFFS. */
export class FileSystem {
  readonly kind: Kind;
  /** The program has only written #include <FS.h>. */
  readonly bare: boolean;
  private readonly states = new WeakMap<Machine, Mounted | false>();

  constructor(kind: Kind, bare = false) {
    this.kind = kind;
    this.bare = bare;
  }

  get where(): { tr: string; en: string } {
    return this.kind === 'sd' ? { tr: 'SD kartta', en: 'on the SD card' } : { tr: `${NAMES[this.kind]} alanında`, en: `in the area of ${NAMES[this.kind]}` };
  }

  /** The files, or undefined with a word about why there are none. */
  disk(m: Machine): Disk | undefined {
    const state = this.states.get(m);
    const name = NAMES[this.kind];
    const begin = this.kind === 'sd' ? 'SD.begin(CS pini)' : `${name}.begin(${family(m) === 'esp32' ? 'true' : ''})`;
    if (state) return state.disk();
    if (state === undefined) m.world.note(`${name} begin`, `${begin}; yazılmadığı için dosyalara ulaşılamıyor.`, `The program cannot reach any files because ${begin.replace('CS pini', 'CS pin')}; is missing.`);
    else m.world.note(`${name} failed`, `${name}.begin başarısız oldu, bu yüzden dosyalara ulaşılamıyor. Program sonucuna bakmalı: if (!${begin}) { ... }`, `${name}.begin failed, so the program cannot reach any files. It should look at the result: if (!${begin.replace('CS pini', 'CS pin')}) { ... }`);
    return undefined;
  }

  /** The time that blocks of 512 bytes need on the wires, with a start sign, two bytes to check them and an answer. */
  blocks(m: Machine, count: number): void {
    const state = this.states.get(m);
    if (state && state.hertz && count > 0) m.time += (count * 516 * 8e6) / state.hertz;
  }

  private mount(m: Machine, state: Mounted | undefined): number {
    this.states.set(m, state ?? false);
    const disk = state?.disk();
    if (!disk) return 0;
    disk.tidy = () => sweep(disk);
    sweep(disk, m);
    return 1;
  }

  /** Looks for a card on the SPI wires. */
  beginCard(m: Machine, select: number, spi: Spi = SPI_OBJECT, hertz = 4e6): number {
    const cs = select >= 0 ? select : (m.world.chip.lines.ss ?? 10);
    if (!spi.of(m).begun) spi.begin(m);
    const { begun, pins } = spi.of(m);
    if (!begun) return this.mount(m, undefined);
    outputs(m, cs);
    // The first command to a card, slowly as every card understands it. A card says 1, which means that it waits.
    const answer = shift(m, { clock: pins.sck!, out: pins.mosi, in: pins.miso, select: cs }, [0x40, 0, 0, 0, 0, 0x95, 255, 255], 400e3);
    const at = (pin: number | undefined, job: 'hears' | 'speaks' | 'select'): SdCard | undefined =>
      pin === undefined ? undefined : (m.world.bus.at(pin).find(({ device, pin: id }) => device instanceof SdCard && device.ports[0]?.[job] === id)?.device as SdCard | undefined);
    const card = at(cs, 'select');
    if (card && answer.includes(1)) return this.mount(m, { hertz, disk: () => (at(cs, 'select') === card ? card.files : (m.world.note('sd gone', 'SD kart artık cevap vermiyor. Kablolarına bak.', 'The SD card does not answer any more. Look at its wires.'), undefined)) });
    // The wires themselves have a word for most mistakes, but one of two data wires alone does not strike them.
    const [name, pin] = card && !at(pins.miso, 'speaks') ? ['MISO', pins.miso] : ['MOSI', pins.mosi];
    if (card) m.world.note('sd card', `SD kart cevap vermiyor: ${name} ucu ${pin} numaralı pine bağlı olmalı.`, `The SD card does not answer: its ${name} belongs to pin ${pin}.`);
    else if (![cs, pins.sck!, pins.mosi!, pins.miso ?? cs].some((n) => m.world.bus.wired(n))) {
      const wires = `CS ${cs}, SCK ${pins.sck}, MOSI ${pins.mosi}, MISO ${pins.miso}`;
      m.world.note('sd card', `SD kart bulunamadı. Kart modülünün uçları şu pinlere bağlı olmalı: ${wires}.`, `No SD card was found. The card module belongs to these pins: ${wires}.`);
    }
    return this.mount(m, undefined);
  }

  /** Opens the part of the flash that is meant for files. `make`: prepares it if nobody has done so yet. */
  beginFlash(m: Machine, make: boolean): number {
    const flash = flashOf(m.world);
    const { kind } = this as { kind: 'spiffs' | 'littlefs' };
    const name = NAMES[kind];
    if (this.bare && family(m) === 'esp32') m.stop('Programın başına #include <SPIFFS.h> yaz.', 'Write #include <SPIFFS.h> at the top of the program.');
    if (family(m) === 'rp2040') m.world.note('flash size', 'Gerçek kartta Arduino IDE içinde Tools > Flash Size altından FS olan bir seçenek seç, yoksa dosyalar için yer olmaz.', 'On a real board choose an option with FS under Tools > Flash Size in the Arduino IDE, or there is no room for files.');
    if (flash.format !== kind || !flash.disk) {
      if (!make && family(m) === 'esp32') {
        m.world.note(`${name} format`, `Kartın dosya alanı henüz hazır değil. ${name}.begin(true); yaz: alan ilk seferde hazırlanır.`, `The area for files on the board is not ready yet. Write ${name}.begin(true); and it is prepared the first time.`);
        return this.mount(m, undefined);
      }
      if (flash.format && flash.disk?.list().length) m.world.note('format', `Dosya alanı ${name} için yeniden hazırlandı, içindeki eski dosyalar silindi. SPIFFS ve LittleFS aynı alanı kullanır.`, `The area for files was prepared for ${name} and the old files in it are gone. SPIFFS and LittleFS use the same area.`);
      flash.disk = new Disk(shapeOf(m, kind));
      flash.format = kind;
    }
    // The files of another language went away when this program was put on the board.
    flash.other = undefined;
    const { disk } = flash;
    return this.mount(m, { disk: () => disk });
  }
  format(m: Machine): number {
    const flash = flashOf(m.world);
    if (!flash.disk || flash.format !== this.kind) {
      flash.disk = new Disk(shapeOf(m, this.kind));
      flash.format = this.kind as 'spiffs' | 'littlefs';
    } else flash.disk.clear();
    return 1;
  }
  end(m: Machine): void {
    const disk = this.states.get(m) ? this.disk(m) : undefined;
    if (disk) for (const file of writers.get(disk) ?? []) if (file.by === m) file.close(m);
    this.states.delete(m);
  }

  /** Is this a path that works on the board? */
  private path(m: Machine, path: string): boolean {
    if (small(m)) {
      const bad = path.split('/').filter(Boolean).find((name) => !isShort(name));
      if (bad) m.world.note(`name ${path}`, `"${bad}" adı SD kütüphanesine uzun geliyor ya da kullanılamayan bir işaret içeriyor. Nokta öncesi en çok 8, sonrası en çok 3 harf olur: ornek.csv gibi.`, `The name "${bad}" is too long for the SD library or has a sign that does not work. There is room for 8 letters before the dot and 3 behind it, for example data.csv.`);
      return !bad;
    }
    if (family(m) === 'esp32' && !path.startsWith('/')) {
      m.world.note(`path ${path}`, `Bu kartta yol "/" ile başlar: "/${path}" yaz.`, `On this board a path starts with "/": write "/${path}".`);
      return false;
    }
    return true;
  }

  open(m: Machine, path: string, mode: number, make = false): OpenFile {
    const disk = this.disk(m);
    if (!disk || !this.path(m, path)) return new OpenFile();
    sweep(disk, m);
    this.blocks(m, 1 + path.split('/').filter(Boolean).length);
    takes(m, 100, 20);
    let entry = disk.find(path);
    const clean = path.startsWith('/') ? path : `/${path}`;
    // A folder in SPIFFS is only a part of the names, so "/" is the only one that opens.
    if (entry?.inside) return new OpenFile(m, this, clean.length > 1 ? clean.replace(/\/+$/, '') : '/', entry, READ);
    if (!entry && mode & CREATE) {
      const folder = clean.slice(0, clean.lastIndexOf('/'));
      if ((make || this.tidies(m)) && folder) this.makeFolder(m, folder, true);
      entry = disk.make(path);
      if (!entry) this.explainMake(m, disk, clean);
    } else if (!entry) {
      const near = disk.list().find((f) => f.path.toLowerCase() === clean.toLowerCase());
      if (near) m.world.note(`case ${path}`, `"${clean}" bulunamadı, ama "${near.path}" var. Büyük ve küçük harfler burada farklıdır.`, `"${clean}" was not found, but there is "${near.path}". Capital and small letters are different here.`);
    }
    if (!entry) return new OpenFile();
    if (!(mode & WRITE) && entry.loose) m.world.note(`open ${path}`, `${clean} hâlâ yazmak için açık, bu yüzden okurken son yazılanlar görünmez. Önce close(); yaz.`, `${clean} is still open for writing, so what was written last is not there when it is read. Write close(); first.`);
    if (mode & EMPTY) disk.save(entry, 0);
    const file = new OpenFile(m, this, clean, entry, mode);
    if (mode & WRITE) {
      let all = writers.get(disk);
      if (!all) writers.set(disk, (all = new Set()));
      all.add(file);
    }
    return file;
  }
  /** LittleFS of the ESP8266 and the Pico makes the folders of a new file itself, and takes them away with the last file. */
  private tidies = (m: Machine): boolean => this.kind === 'littlefs' && family(m) !== 'esp32';
  private explainMake(m: Machine, disk: Disk, path: string): void {
    const folder = path.slice(0, path.lastIndexOf('/'));
    if (folder && !disk.shape.flat && !disk.find(folder)?.inside) m.world.note(`folder ${folder}`, `${path} açılamadı, çünkü ${folder} klasörü yok. Önce ${NAMES[this.kind]}.mkdir("${folder}"); yaz.`, `${path} could not be opened because there is no folder ${folder}. Write ${NAMES[this.kind]}.mkdir("${folder}"); first.`);
    else m.world.note(`long ${path}`, `"${path}" adı çok uzun. Burada en çok ${disk.shape.longest} harf olur.`, `The name "${path}" is too long. There is room for ${disk.shape.longest} letters here.`);
  }

  exists(m: Machine, path: string): number {
    const disk = this.disk(m);
    if (!disk || !this.path(m, path)) return 0;
    this.blocks(m, 1);
    takes(m, 100, 20);
    return Number(disk.find(path) !== undefined);
  }
  remove(m: Machine, path: string, folder: boolean): number {
    const disk = this.disk(m);
    if (!disk || !this.path(m, path)) return 0;
    this.blocks(m, 2);
    takes(m, 100, 20);
    const entry = disk.find(path);
    if (!entry || !!entry.inside !== folder) return 0;
    if (entry.inside?.size) m.world.note(`rmdir ${path}`, `${path} klasörü silinmedi, çünkü boş değil. Önce içindekileri sil.`, `The folder ${path} was not deleted because it is not empty. Delete what is in it first.`);
    const done = disk.drop(path);
    if (done && !folder && this.tidies(m)) for (let up = path; (up = up.slice(0, up.lastIndexOf('/'))) && disk.drop(up); );
    return Number(done);
  }
  makeFolder(m: Machine, path: string, all: boolean): number {
    const disk = this.disk(m);
    if (!disk || !this.path(m, path)) return 0;
    if (disk.shape.flat) {
      m.world.note('spiffs folder', 'SPIFFS klasör bilmez, "/" yalnız dosya adının bir harfidir. Klasör için LittleFS kullan.', 'SPIFFS knows no folders, "/" is only a letter in the name of a file. Use LittleFS for folders.');
      return 0;
    }
    this.blocks(m, 2);
    takes(m, 100, 20);
    const words = path.split('/').filter(Boolean);
    if (all) for (let i = 1; i < words.length; i++) disk.make(words.slice(0, i).join('/'), true);
    return Number(disk.make(path, true) !== undefined || (all && disk.find(path)?.inside !== undefined));
  }
  rename(m: Machine, from: string, to: string): number {
    only(m, !small(m), 'rename', 'SD kütüphanesi dosya adını değiştiremez: yeni dosyaya kopyala ve eskisini sil.', 'The SD library cannot rename a file: copy it into a new one and delete the old one.');
    const disk = this.disk(m);
    return Number(!!disk && this.path(m, from) && this.path(m, to) && disk.rename(from, to));
  }
  /** Bytes that are taken and bytes that there are. */
  space(m: Machine): { used: number; room: number } {
    const disk = this.disk(m);
    if (disk) sweep(disk, m);
    return { used: disk?.used ?? 0, room: disk?.room ?? 0 };
  }
}

/** The number for a way to open that a program has written as a word. */
function modeOf(m: Machine, word: string): number {
  const mode = WORDS[word.replace('b', '')];
  if (mode !== undefined) return mode;
  m.world.note(`mode ${word}`, `Dosya "${word}" ile açılamaz. "r" okur, "w" boş dosyaya yazar, "a" sonuna ekler.`, `A file cannot be opened with "${word}". "r" reads, "w" writes an empty file, "a" adds to the end.`);
  return 0;
}
/** The number for one of the names FILE_READ, FILE_WRITE and FILE_APPEND, which mean something else on each board. */
function modeFor(m: Machine, mode: number): number {
  if (family(m) !== 'esp32') {
    if (mode === FILE_APPEND) m.stop('Bu kartta FILE_APPEND yok: FILE_WRITE zaten dosyanın sonuna ekler.', 'This board has no FILE_APPEND: FILE_WRITE already adds to the end of the file.');
    return mode;
  }
  return mode === FILE_WRITE ? WORDS['w']! : mode === FILE_APPEND ? WORDS['a']! : mode;
}
const openWith = (m: Machine, fs: FileSystem, path: string, mode: number, make = false): OpenFile => (mode ? fs.open(m, path, mode, make) : new OpenFile());

/** At the end of a file the library of the small boards waits a second for more letters. */
function finish<T>(m: Machine, f: OpenFile, value: T): T {
  if (!small(m) || f.left) return value;
  after(m, f.timeout * 1000, () => value);
  return value;
}
/** The letters up to a sign, which is taken too but not given. */
function until(m: Machine, f: OpenFile, sign: number, most = Infinity): { text: string; found: boolean } {
  const { entry, at } = f;
  const end = entry ? entry.bytes.subarray(0, f.end).indexOf(sign & 255, at) : -1;
  const found = end >= 0 && end - at < most;
  const bytes = letters(f.read(m, found ? end - at + 1 : Math.min(most, f.left)));
  return { text: found ? bytes.slice(0, -1) : bytes, found };
}
/** Skips everything up to a number and reads it. */
function parse(m: Machine, f: OpenFile, pattern: RegExp): number {
  const { at } = f;
  const found = pattern.exec(letters(f.read(m, f.left)));
  const value = found ? Number(found[0]) || 0 : 0;
  if (found) f.at = at + found.index + found[0].length;
  return finish(m, f, value);
}
/** Puts letters into a list of the program. */
function fill(m: Machine, to: Ref, bytes: ArrayLike<number>): number {
  if (to.i + bytes.length > to.at.length) m.stop(`Listede ${to.at.length - to.i} yer var, buraya ${bytes.length} bayt sığmaz.`, `The list has ${to.at.length - to.i} places, ${bytes.length} bytes do not fit.`);
  for (let i = 0; i < bytes.length; i++) to.at[to.i + i] = bytes[i];
  return bytes.length;
}

const file: Functions = {
  'bool truth()': (_m: Machine, f: OpenFile) => Number(f.truth()),
  ...printing<OpenFile>((m, f, text) => f.write(m, text)),
  'int read()': (m: Machine, f: OpenFile) => f.read(m, 1)[0] ?? -1,
  'int read(uint8_t* to, size_t count)': (m: Machine, f: OpenFile, to: Ref, count: number) => fill(m, to, f.read(m, count)),
  'size_t readBytes(uint8_t* to, size_t count)': (m: Machine, f: OpenFile, to: Ref, count: number) => fill(m, to, f.read(m, count)),
  'int peek()': (_m: Machine, f: OpenFile) => (f.left ? f.entry!.bytes[f.at] : -1),
  // The library of the small boards never says more than this.
  'int available()': (m: Machine, f: OpenFile) => (takes(m, 2, 0.1), small(m) ? Math.min(f.left, 0x7fff) : f.left),
  'String readString()': (m: Machine, f: OpenFile) => finish(m, f, letters(f.read(m, f.left))),
  'String readStringUntil(char end)': (m: Machine, f: OpenFile, end: number) => {
    const { text, found } = until(m, f, end);
    return found ? text : finish(m, f, text);
  },
  'size_t readBytesUntil(char end, uint8_t* to, size_t count)': (m: Machine, f: OpenFile, end: number, to: Ref, count: number) => fill(m, to, Array.from(until(m, f, end, count).text, (c) => c.charCodeAt(0))),
  'long parseInt()': (m: Machine, f: OpenFile) => parse(m, f, /-?\d+/),
  'float parseFloat()': (m: Machine, f: OpenFile) => parse(m, f, /-?(?:\d+\.?\d*|\.\d+)/),
  'bool find(text what)': (m: Machine, f: OpenFile, what: string) => {
    const { at } = f;
    const place = letters(f.read(m, f.left)).indexOf(what);
    if (place >= 0) f.at = at + place + what.length;
    return finish(m, f, Number(place >= 0));
  },
  'void setTimeout(unsigned long ms)': (_m: Machine, f: OpenFile, ms: number) => void (f.timeout = ms),
  'bool seek(uint32_t to)': (m: Machine, f: OpenFile, to: number) => f.seek(m, to),
  'bool seek(uint32_t to, int from)': (m: Machine, f: OpenFile, to: number, from: number) => f.seek(m, (to | 0) + (from === 1 ? f.at : from === 2 ? f.end : 0)),
  'uint32_t position()': (_m: Machine, f: OpenFile) => (f.entry ? f.at : 0xffffffff),
  'uint32_t size()': (_m: Machine, f: OpenFile) => (f.entry && !f.folder ? f.end : 0),
  'void flush()': (m: Machine, f: OpenFile) => f.flush(m),
  'void close()': (m: Machine, f: OpenFile) => f.close(m),
  'const char* name()': (m: Machine, f: OpenFile) => chars(m, f.name(m)),
  'const char* path()': (m: Machine, f: OpenFile) => (only(m, family(m) === 'esp32', 'path', small(m) ? 'Dosyanın adı için name() yaz.' : 'Yerine fullName() yaz.', small(m) ? 'Write name() for the name of the file.' : 'Write fullName() instead.'), chars(m, f.path)),
  'const char* fullName()': (m: Machine, f: OpenFile) => (only(m, ['esp8266', 'rp2040'].includes(family(m)), 'fullName', 'Yerine name() yaz.', 'Write name() instead.'), chars(m, f.path.slice(1))),
  'bool isDirectory()': (_m: Machine, f: OpenFile) => Number(f.folder),
  'bool isFile()': (_m: Machine, f: OpenFile) => Number(f.truth() && !f.folder),
  'File openNextFile()': (m: Machine, f: OpenFile) => f.next(m, READ),
  'File openNextFile(int mode)': (m: Machine, f: OpenFile, mode: number) => f.next(m, modeFor(m, mode)),
  'File openNextFile(text mode)': (m: Machine, f: OpenFile, mode: string) => f.next(m, modeOf(m, mode)),
  'void rewindDirectory()': (_m: Machine, f: OpenFile) => f.rewind(),
};

const onCard = (m: Machine, fs: FileSystem, name: string): void => only(m, fs.kind === 'sd' && family(m) === 'esp32', name, 'Bu fonksiyon ESP32 kartlarında SD.h ile gelir.', 'This function comes with SD.h on boards with an ESP32.');
const inFlash = (m: Machine, fs: FileSystem, name: string): void => only(m, fs.kind !== 'sd', name, 'SD kart burada biçimlendirilemez.', 'An SD card cannot be formatted here.');
const totals = (m: Machine, name: string): void => only(m, family(m) === 'esp32', name, 'Yerine FSInfo bilgi; ve info(bilgi) kullan.', 'Use FSInfo info; and info(info) instead.');

const place: Functions = {
  'bool begin()': (m: Machine, fs: FileSystem) => (fs.kind === 'sd' ? fs.beginCard(m, -1) : fs.beginFlash(m, family(m) !== 'esp32')),
  // For a card the number is the pin CS, in the flash it says whether the area may be prepared.
  'bool begin(int first)': (m: Machine, fs: FileSystem, first: number) => (fs.kind === 'sd' ? fs.beginCard(m, first) : fs.beginFlash(m, first !== 0 || family(m) !== 'esp32')),
  'bool begin(uint32_t first, int second)': (m: Machine, fs: FileSystem, first: number, second: number) => (small(m) ? fs.beginCard(m, second, SPI_OBJECT, Math.min(first, 8e6)) : fs.beginCard(m, first)),
  'bool begin(int select, SPIClass spi, uint32_t hertz = 4000000, text path = "/sd", uint8_t files = 5, bool format = false)': (m: Machine, fs: FileSystem, select: number, spi: Spi, hertz: number) => fs.beginCard(m, select, spi, hertz),
  'bool begin(bool format, text path, uint8_t files = 10, text label = "spiffs")': (m: Machine, fs: FileSystem, format: number) => fs.beginFlash(m, format !== 0),
  'void end()': (m: Machine, fs: FileSystem) => fs.end(m),
  'bool format()': (m: Machine, fs: FileSystem) => (inFlash(m, fs, 'format'), fs.format(m)),
  'File open(text path)': (m: Machine, fs: FileSystem, path: string) => openWith(m, fs, path, READ),
  'File open(text path, int mode)': (m: Machine, fs: FileSystem, path: string, mode: number) => openWith(m, fs, path, modeFor(m, mode)),
  'File open(text path, int mode, bool make)': (m: Machine, fs: FileSystem, path: string, mode: number, make: number) => openWith(m, fs, path, modeFor(m, mode), make !== 0),
  'File open(text path, text mode)': (m: Machine, fs: FileSystem, path: string, mode: string) => openWith(m, fs, path, modeOf(m, mode)),
  'File open(text path, text mode, bool make)': (m: Machine, fs: FileSystem, path: string, mode: string, make: number) => openWith(m, fs, path, modeOf(m, mode), make !== 0),
  'bool exists(text path)': (m: Machine, fs: FileSystem, path: string) => fs.exists(m, path),
  'bool remove(text path)': (m: Machine, fs: FileSystem, path: string) => fs.remove(m, path, false),
  'bool mkdir(text path)': (m: Machine, fs: FileSystem, path: string) => fs.makeFolder(m, path, small(m)),
  'bool rmdir(text path)': (m: Machine, fs: FileSystem, path: string) => fs.remove(m, path, true),
  'bool rename(text from, text to)': (m: Machine, fs: FileSystem, from: string, to: string) => fs.rename(m, from, to),
  'uint8_t cardType()': (m: Machine, fs: FileSystem) => (onCard(m, fs, 'cardType'), fs.space(m).room ? CARD_SDHC : 0),
  'uint64_t cardSize()': (m: Machine, fs: FileSystem) => (onCard(m, fs, 'cardSize'), fs.space(m).room),
  'uint64_t totalBytes()': (m: Machine, fs: FileSystem) => (totals(m, 'totalBytes'), fs.space(m).room),
  'uint64_t usedBytes()': (m: Machine, fs: FileSystem) => (totals(m, 'usedBytes'), fs.space(m).used),
  'bool info(FSInfo& to)': (m: Machine, fs: FileSystem, to: Ref) => {
    only(m, ['esp8266', 'rp2040'].includes(family(m)), 'info', 'Yerine totalBytes() ve usedBytes() yaz.', 'Write totalBytes() and usedBytes() instead.');
    const { used, room } = fs.space(m);
    Object.assign(to.at[to.i] as unknown[], [room, used, family(m) === 'esp8266' ? 8192 : 4096, 256, 5, 32]);
    return Number(room > 0);
  },
  'Dir openDir(text path)': (m: Machine, fs: FileSystem, path: string) => {
    only(m, ['esp8266', 'rp2040'].includes(family(m)), 'openDir', 'Yerine open("/") ve openNextFile() yaz.', 'Write open("/") and openNextFile() instead.');
    return new Folder(fs.open(m, path || '/', READ));
  },
};
const CARD_SDHC = 3;

/** The way in which the ESP8266 goes through a folder. */
class Folder {
  readonly folder: OpenFile;
  file = new OpenFile();
  constructor(folder = new OpenFile()) {
    this.folder = folder;
  }
}

const FILE: LibClass = { make: { '()': () => new OpenFile() }, methods: file };
const DIR: LibClass = {
  make: { '()': () => new Folder() },
  methods: {
    'bool next()': (m: Machine, d: Folder) => Number((d.file = d.folder.next(m, READ)).truth()),
    'bool rewind()': (_m: Machine, d: Folder) => (d.folder.rewind(), 1),
    'String fileName()': (m: Machine, d: Folder) => d.file.name(m),
    'size_t fileSize()': (_m: Machine, d: Folder) => d.file.end,
    'bool isFile()': (_m: Machine, d: Folder) => Number(d.file.truth() && !d.file.folder),
    'bool isDirectory()': (_m: Machine, d: Folder) => Number(d.file.folder),
    'File openFile(text mode)': (m: Machine, d: Folder, mode: string) => (d.file.truth() ? openWith(m, d.file.fs!, d.file.path, modeOf(m, mode)) : new OpenFile()),
  },
};

/** What all places for files share. */
export const FS: Library = {
  classes: { File: FILE, Dir: DIR, FS: { make: { '()': () => new FileSystem('littlefs') }, methods: place } },
  constants: { FILE_READ: READ, FILE_WRITE, FILE_APPEND, SeekSet: 0, SeekCur: 1, SeekEnd: 2 },
  code: 'struct FSInfo { size_t totalBytes; size_t usedBytes; size_t blockSize; size_t pageSize; size_t maxOpenFiles; size_t maxPathLength; };',
  objects: { SPIFFS: ['FS', () => new FileSystem('spiffs', true)] },
  needs: ['SPI.h'],
  instead: { avr: 'SD.h', other: 'SD.h' },
};

const EEPROM_INSTEAD = { avr: 'EEPROM.h', other: 'EEPROM.h' } as const;
export const SPIFFS: Library = { needs: ['FS.h'], objects: { SPIFFS: ['FS', () => new FileSystem('spiffs')] }, instead: { ...EEPROM_INSTEAD, esp8266: 'FS.h', rp2040: 'LittleFS.h' } };
export const LITTLE_FS: Library = { needs: ['FS.h'], objects: { LittleFS: ['FS', () => new FileSystem('littlefs')] }, instead: EEPROM_INSTEAD };
export const SD: Library = {
  needs: ['FS.h'],
  objects: { SD: ['FS', () => new FileSystem('sd')] },
  constants: { O_READ: READ, O_RDONLY: READ, O_WRITE: WRITE, O_WRONLY: WRITE, O_RDWR: READ | WRITE, O_APPEND: APPEND, O_CREAT: CREATE, O_TRUNC: EMPTY, CARD_NONE: 0, CARD_MMC: 1, CARD_SD: 2, CARD_SDHC, CARD_UNKNOWN: 4 },
};
