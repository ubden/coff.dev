import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { SPI_OBJECT } from './spi.ts';
import { FileSystem, small, type OpenFile } from './store-fs.ts';

const BLOCK = 512;
/** What `ls` shows next to the names. */
const [DATE, SIZE, DEEPER] = [1, 2, 4];
/** The day that the library writes into the list of files, because it has no clock. */
const NO_CLOCK = '2000-01-01 01:00:00';
const NAME_WIDTH = 14;
const ROOT = '/';
const READ = 1;

/** The inner classes of the SD library, which its example CardInfo uses to look for mistakes. */
class Card {
  readonly fs = new FileSystem('sd');
  init(m: Machine, speed: number, select: number): number {
    if (!small(m)) m.stop('Sd2Card yalnız Arduino kartlarının SD kütüphanesinde vardır. Burada SD.begin(pin); ve SD.cardType() yaz.', 'Sd2Card only exists in the SD library of the Arduino boards. Write SD.begin(pin); and SD.cardType() here.');
    return this.fs.beginCard(m, select, SPI_OBJECT, 8e6 / 2 ** speed);
  }
}
class Volume {
  card: Card | undefined;
}
export class Listing {
  folder: OpenFile | undefined;

  list(m: Machine, flags: number, indent = 0): void {
    const { folder } = this;
    if (!folder) return;
    folder.rewind();
    for (let file = folder.next(m, READ); file.truth(); file = folder.next(m, READ)) {
      const name = file.name(m) + (file.folder ? '/' : '');
      m.world.print(' '.repeat(indent) + name.padEnd(flags & (DATE | SIZE) ? NAME_WIDTH : 0) + (flags & DATE ? NO_CLOCK : '') + (flags & SIZE && !file.folder ? ` ${file.end}` : '') + '\r\n');
      if (!file.folder || !(flags & DEEPER)) continue;
      const inner = new Listing();
      inner.folder = file;
      inner.list(m, flags, indent + 2);
    }
  }
}

export const CARD_INFO: Library = {
  classes: {
    Sd2Card: {
      make: { '()': () => new Card() },
      methods: {
        'bool init(uint8_t speed = 0, uint8_t select = 10)': (m: Machine, c: Card, speed: number, select: number) => c.init(m, speed, select),
        'uint8_t type()': (m: Machine, c: Card) => (c.fs.disk(m) ? 3 : 0),
        'uint32_t cardSize()': (m: Machine, c: Card) => Math.floor((c.fs.disk(m)?.room ?? 0) / BLOCK),
        'uint8_t errorCode()': () => 0,
      },
    },
    SdVolume: {
      make: { '()': () => new Volume() },
      methods: {
        'bool init(Sd2Card card)': (m: Machine, v: Volume, card: Card) => ((v.card = card), Number(card.fs.disk(m) !== undefined)),
        'uint8_t fatType()': () => 32,
        'uint8_t blocksPerCluster()': (m: Machine, v: Volume) => (v.card?.fs.disk(m)?.shape.block ?? 0) / BLOCK,
        'uint32_t clusterCount()': (m: Machine, v: Volume) => {
          const disk = v.card?.fs.disk(m);
          return disk ? Math.floor(disk.room / disk.shape.block) : 0;
        },
      },
    },
    SdFile: {
      make: { '()': () => new Listing() },
      methods: {
        'bool openRoot(SdVolume volume)': (m: Machine, l: Listing, v: Volume) => Number((l.folder = v.card?.fs.open(m, ROOT, READ))?.truth() ?? false),
        'void ls(uint8_t flags = 0, uint8_t indent = 0)': (m: Machine, l: Listing, flags: number, indent: number) => l.list(m, flags, indent),
        'bool close()': (_m: Machine, l: Listing) => ((l.folder = undefined), 1),
      },
    },
  },
  constants: { SPI_FULL_SPEED: 0, SPI_HALF_SPEED: 1, SPI_QUARTER_SPEED: 2, SD_CARD_TYPE_SD1: 1, SD_CARD_TYPE_SD2: 2, SD_CARD_TYPE_SDHC: 3, LS_DATE: DATE, LS_SIZE: SIZE, LS_R: DEEPER },
};
