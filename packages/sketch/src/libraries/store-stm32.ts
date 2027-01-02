import { digital, mode, takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { Listing } from './store-card-info.ts';
import { cardOnLanes, file, FileSystem, LANES, OpenFile, openWith, place } from './store-fs.ts';

/** Ways to open a file, with the numbers of FatFs. */
const [READ, WRITE, NEW, EMPTY, OPEN, END] = [1, 2, 4, 8, 0x10, 0x30] as const;
/** What the files here call the last three. */
const [MAKE, CLEAR] = [0x10, 0x40] as const;
const NONE = 0xffff;
const MEGAHERTZ = 24;
const BLOCK = 512;
const [CMD, CK, DATA] = [1, 0, 2] as const;

/** Memory cards on the lines that some chips of ST have for them. Programs call it SD, like the one over SPI. */
class Card extends FileSystem {
  constructor() {
    super('mmc');
  }
  protected override get called(): string {
    return 'SD';
  }
  protected override opens(): string {
    return 'SD.begin()';
  }
  /** The library writes names as long as a computer does. */
  override brief(): boolean {
    return false;
  }

  private readonly chosen = new WeakMap<Machine, number[]>();
  private readonly begun = new WeakSet<Machine>();
  /** Takes other pins, from this line on. */
  choose(m: Machine, from: number, pins: readonly number[]): void {
    if (this.begun.has(m)) return m.world.note('sd late', 'SD.setDx, SD.setCK ve SD.setCMD satırlarını SD.begin satırından önceye yaz. Şimdi hiçbir etkisi olmadı.', 'Write SD.setDx, SD.setCK and SD.setCMD before SD.begin. Here they have changed nothing.');
    const now = this.chosen.get(m) ?? [...m.world.chip.sdio!.first];
    pins.forEach((n, i) => n !== NONE && (now[from + i] = n));
    this.chosen.set(m, now);
  }

  start(m: Machine, detect = NONE, level = 0): number {
    if (this.begun.has(m)) return 1;
    const lanes = m.world.chip.sdio!;
    const pins = this.chosen.get(m) ?? lanes.first;
    if (!lanes.units.some((unit) => unit.every((can, i) => can.includes(pins[i]!)))) {
      const at = pins.findIndex((n, i) => !lanes.units.some((unit) => unit[i]!.includes(n)));
      const can = (i: number): string => [...new Set(lanes.units.flatMap((unit) => unit[i]!))].map(lanes.name).join(', ');
      const usual = lanes.units[0]!.map((each) => lanes.name(each.at(-1)!));
      const lines = `SD.setDx(${usual.slice(DATA).join(', ')}); SD.setCK(${usual[CK]}); SD.setCMD(${usual[CMD]});`.replace(/D\d+ \((\w+)\)/g, '$1');
      if (at >= 0) m.world.note('sd lanes', `Hafıza kartının ${LANES[at]} hattı ${lanes.name(pins[at]!)} pininde olamaz. Olabileceği pinler: ${can(at)}.`, `The line ${LANES[at]} of a memory card cannot be on pin ${lanes.name(pins[at]!)}. It can be on: ${can(at)}.`);
      else m.world.note('sd lanes', `Seçili pinler çipin iki ayrı kart birimine gidiyor, bu yüzden SD.begin() başarısız oldu. Ondan önce şunu yaz: ${lines}`, `The chosen pins belong to two different card units of the chip, so SD.begin() failed. Write this before it: ${lines}`);
      return this.mount(m, undefined);
    }
    if (detect !== NONE && m.world.chip.pins.has(detect)) {
      mode(m, detect, 'up');
      if (digital(m, detect) !== level) {
        m.world.note('sd detect', 'SD.begin içinde yazılan pin yuvada kart olmadığını söylüyor. Böyle bir pin yoksa yalnız SD.begin(); yaz.', 'The pin named in SD.begin says that there is no card in the slot. If there is no such pin, write only SD.begin();');
        return this.mount(m, undefined);
      }
    }
    const disk = cardOnLanes(m, pins, { who: 'STM32SD', name: lanes.name });
    const done = this.mount(m, disk && { hertz: MEGAHERTZ * 1e6 * 4, disk });
    if (done) this.begun.add(m);
    return done;
  }
  override end(m: Machine): void {
    super.end(m);
    this.begun.delete(m);
  }

  enter(m: Machine, path: string, mode: number): OpenFile {
    const fresh = (mode & NEW) !== 0;
    if (fresh && this.disk(m)?.find(path)) return new OpenFile();
    const makes = mode === WRITE || mode & (NEW | EMPTY | OPEN);
    const opened = openWith(m, this, path, (mode & (READ | WRITE)) | (makes ? MAKE : 0) | (mode & EMPTY ? CLEAR : 0));
    if ((mode & END) === END) opened.at = opened.end;
    else if (mode & WRITE)
      opened.over = (m) =>
        m.world.note(
          `over ${path}`,
          `${path} içinde yazı varken program baştan yazmaya başladı, eski satırlar eziliyor. Bu kitaplıkta FILE_WRITE dosyanın sonuna gitmez. Açtıktan sonra dosya.seek(dosya.size()); yaz.`,
          `The program writes from the start of ${path} although there is something in it, so the old lines are lost. With this library FILE_WRITE does not go to the end of the file. After opening it write file.seek(file.size());`,
        );
    return opened;
  }
}

const ls = (m: Machine, folder: OpenFile, flags: number, indent: number): void => {
  const listing = new Listing();
  listing.folder = folder;
  listing.list(m, flags, indent);
};
const FILE: LibClass = {
  make: { '()': () => new OpenFile() },
  methods: {
    ...file,
    'const char* fullname()': file['const char* name()']!,
    'void ls(uint8_t flags = 0, uint8_t indent = 0)': ls,
  },
};

const card: LibClass = {
  make: { '()': () => new Card() },
  methods: {
    ...Object.fromEntries(['bool exists(text path)', 'bool remove(text path)', 'bool rmdir(text path)'].map((name) => [name, place[name]!])),
    'bool begin(uint32_t detect = 65535, uint32_t level = 0)': (m: Machine, c: Card, detect: number, level: number) => c.start(m, detect, level),
    'bool end()': (m: Machine, c: Card) => (c.end(m), 1),
    'void setDx(uint32_t d0, uint32_t d1 = 65535, uint32_t d2 = 65535, uint32_t d3 = 65535)': (m: Machine, c: Card, ...pins: number[]) => c.choose(m, DATA, pins),
    'void setCK(uint32_t pin)': (m: Machine, c: Card, pin: number) => c.choose(m, CK, [pin]),
    'void setCMD(uint32_t pin)': (m: Machine, c: Card, pin: number) => c.choose(m, CMD, [pin]),
    'File open(text path, uint8_t mode = 1)': (m: Machine, c: Card, path: string, mode: number) => c.enter(m, path, mode),
    'File openRoot()': (m: Machine, c: Card) => c.enter(m, '/', READ),
    'bool mkdir(text path)': (m: Machine, c: Card, path: string) => c.makeFolder(m, path, false) || Number(c.disk(m)?.find(path) !== undefined),
    'uint8_t fatType()': () => 32,
  },
};

/** The two inner classes, which the example CardInfo uses. */
class Volume {
  readonly card = new Card();
}
const volume: LibClass = {
  make: { '()': () => new Volume() },
  methods: {
    'bool init()': (m: Machine, v: Volume) => v.card.start(m),
    'bool deinit()': (m: Machine, v: Volume) => (v.card.end(m), 1),
    'uint8_t fatType()': () => 32,
    'uint32_t blocksPerCluster()': (m: Machine, v: Volume) => (v.card.disk(m)?.shape.block ?? 0) / BLOCK,
    'uint32_t clusterCount()': (m: Machine, v: Volume) => {
      const disk = v.card.disk(m);
      return disk ? Math.floor(disk.room / disk.shape.block) : 0;
    },
  },
};
const inner: LibClass = {
  make: { '()': () => new Card() },
  methods: {
    'bool init(uint32_t detect = 65535, uint32_t level = 0)': (m: Machine, c: Card, detect: number, level: number) => c.start(m, detect, level),
    'bool deinit()': (m: Machine, c: Card) => (c.end(m), 1),
    'uint8_t type()': (m: Machine, c: Card) => (takes(m, 4), c.disk(m) ? 3 : 0),
  },
};

export const STM32_SD: Library = {
  classes: { File: FILE, SDClass: card, Sd2Card: inner, SdFatFs: volume },
  objects: { SD: ['SDClass', () => new Card()] },
  constants: {
    ...{ FILE_READ: READ, FILE_WRITE: WRITE, FA_READ: READ, FA_WRITE: WRITE, FA_CREATE_NEW: NEW, FA_CREATE_ALWAYS: EMPTY, FA_OPEN_ALWAYS: OPEN, FA_OPEN_APPEND: END },
    ...{ SD_DETECT_NONE: NONE, SD_DETECT_LEVEL: 0, LS_DATE: 1, LS_SIZE: 2, LS_R: 4 },
    ...{ SD_CARD_TYPE_UNK: 0, SD_CARD_TYPE_SD1: 1, SD_CARD_TYPE_SD2: 2, SD_CARD_TYPE_SDHC: 3 },
  },
  lacks: (macros) =>
    macros['COFF_HAS_SDIO']
      ? undefined
      : macros['ARDUINO_ARCH_STM32']
        ? { tr: 'Bu kartın paketinde hafıza kartı için ayrı hatlar açık değil. Kartı SPI ile bağla ve <SD.h> kullan.', en: 'The package of this board has no lines of their own for a memory card. Connect it with SPI and use <SD.h>.' }
        : { tr: '"STM32SD.h" yalnız STM32 kartlarında çalışır. Hafıza kartı için <SD.h> kullan.', en: '"STM32SD.h" only works on boards with an STM32. Use <SD.h> for memory cards.' },
};
