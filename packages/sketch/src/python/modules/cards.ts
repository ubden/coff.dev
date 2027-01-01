import { mode, write } from '../../core.ts';
import { CARD_BYTES } from '../../devices/store-card.ts';
import type { Disk as Files } from '../../devices/store-files.ts';
import { cardOnLanes, cardOverSpi, CLASSIC } from '../../libraries/store-fs.ts';
import type { Mount } from '../disk.ts';
import { field, int, kind, register, room, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Class, hinted, Instance, NOT_IMPLEMENTED_ERROR, OS_ERROR, raise, Tuple, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { core, given } from './board.ts';
import { Pin, pinOf } from './pins.ts';
import { Spi, spiOf } from './spi.ts';

/** Memory cards: `sdcard.SDCard`, `machine.SDCard` and what hangs them into a folder, `os.mount`. */

/** What FatFs says when a card does not answer. MicroPython has no name for it. */
const EBUSY = 16;
const EPERM = 1;
const EIO = 5;
const EINVAL = 22;
const SECTOR = 512;

/** A card as a program holds it. Its files are found when it is first needed. */
class Card extends Instance {
  /** Bits in a second on the wires. */
  readonly hertz: number;
  private readonly seek: (m: Runner) => (() => Files | undefined) | undefined;
  private files: (() => Files | undefined) | undefined;
  constructor(cls: Class, hertz: number, seek: Card['seek']) {
    super(cls);
    this.hertz = hertz;
    this.seek = seek;
  }
  found(m: Runner): boolean {
    return !!(this.files ??= this.seek(m));
  }
  reach(): Files {
    return this.files?.() ?? raise(OS_ERROR, EIO);
  }
}

const onlyFiles = (): never => hinted(NOT_IMPLEMENTED_ERROR, "Coff'ta hafıza kartının blokları tek tek okunmaz. Dosyaları için os.mount(sd, \"/sd\") yaz.", 'Coff does not read single blocks of a memory card. Write os.mount(sd, "/sd") for its files.');
const SECTORS = Math.floor(CARD_BYTES / SECTOR / 1024) * 1024;
const blocks: Table = {
  'readblocks(block_num, buf, /)': (_: Runner, _self: Card, _n: Value, buf: Value) => (room(buf), onlyFiles()),
  'writeblocks(block_num, buf, /)': onlyFiles,
  'ioctl(op, arg, /)': (_: Runner, _self: Card, op: Value) => (op === 4 ? SECTORS : op === 5 ? SECTOR : null),
};

/** Looks for a card with the wires of this SPI and this CS. */
const overSpi = (spi: Spi, cs: Pin) => (m: Runner) => cardOverSpi(core(m), { sck: spi.sck.n, mosi: spi.mosi?.n, miso: spi.miso?.n }, cs.n);
const HOW = 'SDCard(SPI(0, sck=Pin(18), mosi=Pin(19), miso=Pin(16)), Pin(17))';

register('sdcard', {
  SDCard: kind('SDCard(spi, cs, baudrate=1320000)', (m: Runner, cls: Class, bus: Value, select: Value, baud: Value) => {
    const spi = spiOf(bus, HOW);
    const cs = pinOf(m, select);
    cs.way = 'OUT';
    cs.out = 1;
    mode(core(m), cs.n, 'out');
    write(core(m), cs.n, 1);
    const card = new Card(cls, int(baud), overSpi(spi, cs));
    spi.hertz = int(baud);
    // It asks five times.
    if (!card.found(m)) hinted(OS_ERROR, 'Hafıza kartı cevap vermiyor. Kart yuvasında mı, kablolar doğru pinlerde mi, bak.', 'The memory card does not answer. Is it in its slot, and are the wires on the right pins?', 'no SD card');
    return card;
  }, { ...blocks, sectors: field(() => SECTORS) }),
});

/** Pins of the slots of `machine.SDCard` that talk over SPI: SCK, MOSI, MISO and CS (machine_sdcard.c). */
function usual(model: string, slot: number): readonly number[] | undefined {
  if (slot === 3) return [14, 15, 2, 13];
  return model === 'esp32' ? [18, 23, 19, 5] : model === 'esp32-s3' ? [37, 35, 36, 34] : undefined;
}

/** `machine.SDCard` of the ESP32. Nothing is asked of the card before it is used. */
export const SD_CARD = kind(
  'SDCard(slot=..., width=1, cd=None, wp=None, sck=None, miso=None, mosi=None, cs=None, cmd=None, data=None, ldo=None, freq=20000000)',
  (m: Runner, cls: Class, slotAt: Value, width: Value, _cd: Value, _wp: Value, sck: Value, miso: Value, mosi: Value, cs: Value, cmd: Value, lines: Value, _ldo: Value, freq: Value) => {
    const { model, sdmmc } = m.world.chip;
    const host = /^esp32(-s3|-p4)?$/.test(model);
    const slot = given(slotAt) ? int(slotAt) : host ? 1 : 2;
    const last = /-(c|h)\d/.test(model) ? 2 : 3;
    const first = !host ? 2 : model === 'esp32' ? 1 : 0;
    if (slot < first || slot > last) hinted(VALUE_ERROR, `Bu çipte ${slot} numaralı yuva yok. slot=${first} ile slot=${last} arası yaz.`, `This chip has no slot ${slot}. Write slot=${first} to slot=${last}.`, 'invalid slot number');
    const numbers = (values: readonly Value[], base: readonly (number | undefined)[]): number[] => values.map((v, i) => (v === null ? (base[i] ?? -1) : pinOf(m, v).n));
    if (slot > 1) {
      if (cmd !== null || lines !== null) raise(VALUE_ERROR, 'invalid config: SPI slot with SDMMC pin arguments');
      const pins = numbers([sck, mosi, miso, cs], usual(model, slot) ?? []);
      if (pins.includes(-1)) hinted(VALUE_ERROR, 'Bu çipte kartın pinleri yazılmalı: SDCard(slot=2, sck=..., mosi=..., miso=..., cs=...)', 'This chip needs the pins of the card: SDCard(slot=2, sck=..., mosi=..., miso=..., cs=...)', 'SPI pin values required');
      return new Card(cls, int(freq), (r) => cardOverSpi(core(r), { sck: pins[0], mosi: pins[1], miso: pins[2] }, pins[3]!));
    }
    if (miso !== null || mosi !== null || cs !== null) raise(VALUE_ERROR, 'invalid config: SDMMC slot with SPI pin arguments');
    const wide = int(width);
    if (wide !== 1 && wide !== 4) raise(VALUE_ERROR, 'width must be 1 or 4 (or 8 on slot 0)');
    const several = bare(lines);
    const data = lines === null ? [] : several instanceof Tuple ? several.items : Array.isArray(several) ? (several as Value[]) : [lines];
    if (lines !== null && data.length !== wide) raise(VALUE_ERROR, `data argument length must match width ${wide}`);
    const base = sdmmc ?? CLASSIC;
    const pins = [...numbers([sck, cmd], base), ...(data.length ? numbers(data, []) : base.slice(2, 2 + wide))];
    return new Card(cls, int(freq) * wide, (r) => cardOnLanes(core(r), pins, { who: 'machine.SDCard', one: 'machine.SDCard(slot=1, width=1)' }));
  },
  {
    ...blocks,
    'info()': (m: Runner, self: Card) => (self.found(m) ? new Tuple([SECTORS * SECTOR, SECTOR]) : raise(OS_ERROR, EIO)),
    'deinit()': () => null,
  },
);

/** The card behind what a program hands to `mount`: one of ours, or the driver `sdcard.py` of the person, which keeps its SPI and its CS. */
function cardOf(v: Value): Card {
  const o = bare(v);
  if (o instanceof Card) return o;
  if (o instanceof Fat) return o.card;
  if (o instanceof Instance) {
    const [spi, cs] = [bare(o.attrs.get('spi') ?? null), bare(o.attrs.get('cs') ?? null)];
    if (spi instanceof Spi && cs instanceof Pin) return new Card(o.cls, spi.hertz, overSpi(spi, cs));
  }
  return hinted(TYPE_ERROR, 'Burada bir hafıza kartı gerekiyor. Örnek: os.mount(sdcard.SDCard(spi, cs), "/sd")', 'A memory card is needed here. Example: os.mount(sdcard.SDCard(spi, cs), "/sd")');
}
/** The card with an answer, or the error that FatFs gives. */
function awake(m: Runner, v: Value): Card {
  const card = cardOf(v);
  if (!card.found(m)) hinted(OS_ERROR, 'Hafıza kartı cevap vermiyor. Kart yuvasında mı, kablolar doğru pinlerde mi, bak.', 'The memory card does not answer. Is it in its slot, and are the wires on the right pins?', EBUSY);
  card.reach();
  return card;
}

class Fat extends Instance {
  readonly card: Card;
  constructor(cls: Class, card: Card) {
    super(cls);
    this.card = card;
  }
}
const FAT = kind('VfsFat(block_dev, /)', (m: Runner, cls: Class, v: Value) => new Fat(cls, awake(m, v)));
/** `os.VfsFat.mkfs(sd)` belongs to the class, without an object. */
FAT.attrs.set('mkfs', kind('mkfs(block_dev, /)', (m: Runner, _: Class, v: Value) => {
  const card = awake(m, v);
  m.sleep(2e6);
  card.reach().clear();
  return null;
}));

/** The folder of `"/sd"`. */
const point = (v: Value): string => text(v).replace(/^\/+|\/+$/g, '');

export const MOUNTING: Table = {
  VfsFat: FAT,
  'mount(fsobj, mount_point, /, *, readonly=False, mkfs=False)': (m: Runner, v: Value, at: Value, readonly: Value) => {
    const card = awake(m, v);
    const name = point(at);
    if (!name) hinted(OS_ERROR, '"/" kartın kendi belleğidir. Hafıza kartına başka bir ad ver: os.mount(sd, "/sd")', '"/" is the memory of the board itself. Give the card another name: os.mount(sd, "/sd")', EPERM);
    if (m.disk.mounts.has(name)) hinted(OS_ERROR, `"/${name}" zaten bağlı. Yeniden bağlamadan önce os.umount("/${name}") yaz.`, `"/${name}" is mounted already. Write os.umount("/${name}") before you mount it again.`, EPERM);
    const mount: Mount = { files: () => card.reach(), hertz: card.hertz, by: bare(v), ...(m.truth(readonly) && { readonly: true }) };
    m.disk.mounts.set(name, mount);
    return null;
  },
  'umount(mount_point, /)': (m: Runner, v: Value) => {
    const o = bare(v);
    for (const [name, mount] of m.disk.mounts) if (typeof o === 'string' ? point(o) === name : mount.by === o) return void m.disk.mounts.delete(name);
    return raise(OS_ERROR, EINVAL);
  },
};
register('vfs', MOUNTING);
