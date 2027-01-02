import { mode as pinMode, write } from '../core.ts';
import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import { Cable } from '../libraries/tft-cable.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { crew } from '../tasks.ts';
import { ERRORS, fields, givesOut, handle, held, log, naps, play, refuse, thingOf, VOID_PTR, type Work } from './help.ts';
import { i2cAsk, i2cDevice, i2cSend, type Device as I2cPart } from './i2c.ts';
import { spiDevice, spiDone, spiGive, spiLater, spiNow, spiRemove, spiTake, SpiDevice, transaction } from './spi.ts';

/**
 * esp_lcd: a display has an "io" that carries commands and colors over SPI or I2C, and a "panel" that knows the
 * commands of its chip. Everything really goes over the wires, so a wrong setting shows here as it does on the desk.
 */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_NOT_SUPPORTED: CANNOT } = ERRORS;
const [TAG, IO] = ['lcd_panel', 'lcd_panel.io'];
/** SPI_TRANS_CS_KEEP_ACTIVE */
const KEEP = 256;

// ---- The way to the display

type Bytes = number[];

abstract class PanelIo {
  readonly m: Machine;
  readonly handle = handle(this);
  /** Called when the last byte of a picture has gone. */
  done: unknown;
  context: unknown;
  gone = false;
  constructor(m: Machine, done: unknown, context: unknown) {
    [this.m, this.done, this.context] = [m, done, context];
  }
  abstract param(command: number, bytes: Bytes): Work;
  abstract color(command: number, bytes: Bytes): Work;
  abstract read(command: number, count: number, take: (bytes: Bytes) => void): Work;
  abstract close(): Work;
  /** Looks for wires on other pins and for the driver of another chip. */
  abstract check(kind: string, reset: number): void;
  protected tell(): void {
    if (this.done instanceof FnRef) this.m.serve(this.done, [this.handle, new Ref([[0]], 0), this.context], () => undefined);
  }
}

/** The functions that make a panel for a chip, and where they come from. */
const MAKERS: Record<string, string> = { st7789: 'esp_lcd_new_panel_st7789 (esp_lcd_panel_st7789.h)', ssd1306: 'esp_lcd_new_panel_ssd1306 (esp_lcd_panel_ssd1306.h)', ili9341: 'esp_lcd_new_panel_ili9341 (esp_lcd_ili9341.h)', gc9a01: 'esp_lcd_new_panel_gc9a01 (esp_lcd_gc9a01.h)', sh1107: 'esp_lcd_new_panel_sh1107 (esp_lcd_sh1107.h)' };

class SpiIo extends PanelIo {
  private readonly d: SpiDevice;
  private readonly dc: number;
  /** What the D/C pin says with a command, with its values and with colors. */
  private readonly says: readonly [number, number, number];
  private readonly wide: number;
  private readonly depth: number;
  private flying = 0;
  /** What the pin has to be for a transaction, and whether it is the last one of a picture. */
  private readonly kinds = new Map<Ref, readonly [level: number, last: boolean]>();
  constructor(m: Machine, d: SpiDevice, c: readonly unknown[]) {
    super(m, c[5], c[6]);
    const [high, lowData, lowParam] = c[11] as number[];
    [this.d, this.dc, this.wide, this.depth] = [d, c[1] as number, (c[7] as number) || 8, c[4] as number];
    this.says = [high ? 1 : 0, lowParam ? 0 : 1, lowData ? 0 : 1];
    d.before = (ref) => {
      const level = this.kinds.get(ref)?.[0];
      if (this.dc >= 0 && level !== undefined) write(m, this.dc, level);
    };
    d.after = (ref) => {
      if (this.kinds.get(ref)?.[1]) this.tell();
      this.kinds.delete(ref);
    };
  }
  private *now(kind: 0 | 1 | 2, bytes: Bytes, more: boolean): Work {
    const ref = transaction(more ? KEEP : 0, bytes.length * 8, new Ref(bytes, 0));
    this.kinds.set(ref, [this.says[kind], false]);
    return yield* spiNow(this.d, ref);
  }
  private order(command: number): Bytes {
    return Array.from({ length: this.wide >> 3 }, (_, i, n = this.wide >> 3) => (command >>> (8 * (n - 1 - i))) & 255);
  }
  *param(command: number, bytes: Bytes): Work {
    yield* spiTake(this.d);
    yield* this.land();
    if (command >= 0) yield* this.now(0, this.order(command), bytes.length > 0);
    if (bytes.length) yield* this.now(1, bytes, false);
    spiGive(this.d);
    return OK;
  }
  *read(command: number, count: number, take: (bytes: Bytes) => void): Work {
    yield* spiTake(this.d);
    yield* this.land();
    if (command >= 0) yield* this.now(0, this.order(command), true);
    if (count) {
      const to = new Array<number>(count).fill(0);
      const ref = transaction(0, count * 8, 0, new Ref(to, 0));
      this.kinds.set(ref, [this.says[1], false]);
      yield* spiNow(this.d, ref);
      take(to);
    }
    spiGive(this.d);
    return OK;
  }
  *color(command: number, bytes: Bytes): Work {
    yield* spiTake(this.d);
    if (command >= 0) {
      yield* this.land();
      yield* this.now(0, this.order(command), bytes.length > 0);
    }
    // A picture that is too large for the bus goes in pieces.
    const { most } = this.d.bus;
    for (let at = 0; at < bytes.length || !at; at += most) {
      const last = bytes.length - at <= most;
      const piece = last && !at ? bytes : bytes.slice(at, at + most);
      const ref = transaction(last ? 0 : KEEP, piece.length * 8, new Ref(piece, 0));
      this.kinds.set(ref, [this.says[2], last]);
      if (this.flying >= this.depth) {
        yield [() => (this.d.bus.step(), this.d.done.length > 0), () => this.d.bus.next];
        this.d.done.shift();
        this.flying--;
      }
      yield* spiLater(this.d, ref);
      this.flying++;
    }
    spiGive(this.d);
    return OK;
  }
  /** The pictures before this one have to be through. */
  private *land(): Work {
    if (this.flying) yield* spiDone(this.d);
    this.flying = 0;
    return OK;
  }
  *close(): Work {
    yield* this.land();
    spiRemove(this.d);
    return OK;
  }
  check(kind: string, reset: number): void {
    const { m, d, dc } = this;
    const { clock, mosi, miso } = d.bus.pins;
    new Cable({ clock, out: mosi, in: miso < 0 ? undefined : miso }, { cs: d.select, dc, rst: reset }, d.hertz).check(m, kind, MAKERS);
  }
}

class I2cIo extends PanelIo {
  private readonly d: I2cPart;
  private readonly wide: number;
  /** The byte in front that says whether commands or a picture follow. Undefined: the program sends it itself. */
  private readonly control: readonly [command: number, data: number] | undefined;
  constructor(m: Machine, d: I2cPart, c: readonly unknown[]) {
    super(m, c[1], c[2]);
    const [low, off] = c[7] as number[];
    const bit = 1 << (c[4] as number);
    [this.d, this.wide] = [d, (c[5] as number) || 0];
    this.control = off ? undefined : low ? [bit, 0] : [0, bit];
  }
  private *send(command: number, bytes: Bytes, kind: 0 | 1): Work {
    const all = this.control ? [this.control[kind]] : [];
    if (command >= 0) for (let i = this.wide - 8; i >= 0; i -= 8) all.push((command >>> i) & 255);
    for (const b of bytes) all.push(b);
    const code = i2cSend(this.m, this.d, all);
    yield 0;
    return code ? refuse(this.m, `${IO}.i2c`, 'panel_io_i2c_tx_buffer(193)', 'i2c transaction failed', code) : OK;
  }
  param(command: number, bytes: Bytes): Work {
    return this.send(command, bytes, 0);
  }
  *color(command: number, bytes: Bytes): Work {
    const code = yield* this.send(command, bytes, 1);
    if (!code) this.tell();
    return code;
  }
  *read(command: number, count: number, take: (bytes: Bytes) => void): Work {
    const code = command >= 0 ? yield* this.send(command, [], 0) : OK;
    if (!code) take(i2cAsk(this.m, this.d, count));
    return code;
  }
  *close(): Work {
    return OK;
  }
  check(kind: string): void {
    const { m, d } = this;
    const { scl } = d.wire.of(m);
    for (const { device } of scl === undefined ? [] : m.world.bus.at(scl)) {
      const as = device.site.item.works?.as;
      if (!as || as === kind || !/^(ssd1306|sh110[67])$/.test(as)) continue;
      const right = MAKERS[as];
      m.world.note(`lcd chip ${as}`, `Bu ekranın çipi ${as.toUpperCase()}, program ise ${kind.toUpperCase()} sürücüsünü kullanıyor. ${right ? `${right} ile dene.` : 'ESP-IDF içinde onun sürücüsü yok: SSD1306 ya da SH1107 çipli bir ekran seç.'}`, `The chip of this display is the ${as.toUpperCase()}, but the program uses the driver for the ${kind.toUpperCase()}. ${right ? `Try it with ${right}.` : 'ESP-IDF has no driver for it: choose a display with an SSD1306 or an SH1107.'}`);
    }
  }
}

const ioOf = (m: Machine, h: unknown, where: string): PanelIo | undefined => {
  if (!h) return refuse(m, IO, where, 'invalid panel io handle', WRONG), undefined;
  return held(m, h, PanelIo, 'esp_lcd_new_panel_io_spi');
};

const WAYS: Functions = {
  'esp_err_t esp_lcd_new_panel_io_spi(int bus, const esp_lcd_panel_io_spi_config_t* config, esp_lcd_panel_io_handle_t* to)': (m: Machine, host: number, config: Ref, to: Ref) => {
    const c = fields<unknown[]>(config);
    const [cs, dc, mode, hertz, depth, , , , , pre, post, flags] = c as [number, number, number, number, number, unknown, unknown, number, number, number, number, number[]];
    const [, , , eight, four, sio, lsb, high] = flags;
    if (!host) return refuse(m, `${IO}.spi`, 'esp_lcd_new_panel_io_spi(75)', 'invalid argument', WRONG);
    if (eight || four) return m.stop('Ekran burada tek veri hattıyla (MOSI) çalışır: quad_mode ve octal_mode 0 olmalı.', 'A display works with a single data line (MOSI) here: leave quad_mode and octal_mode at 0.');
    const device = new Ref([0], 0);
    const code = spiDevice(m, host, [0, 0, 0, mode, 0, 0, pre, post, hertz, 0, 0, cs, 16 | (lsb ? 1 : 0) | (sio ? 4 : 0) | (high ? 8 : 0), depth, 0, 0], device);
    if (code) return refuse(m, `${IO}.spi`, 'esp_lcd_new_panel_io_spi(94)', 'adding spi device to bus failed', code);
    if (dc >= 0) {
      if (!givesOut(m, dc)) return WRONG;
      pinMode(m, dc, 'out');
      write(m, dc, 0);
    } else m.world.note('lcd dc', 'dc_gpio_num verilmemiş. Dört telli SPI ekranlarda D/C ucu komutla rengi ayırır: onun bağlı olduğu pini yaz.', 'dc_gpio_num is missing. On SPI displays with four wires the D/C pin tells commands from colors: write the pin it is connected to.');
    to.at[to.i] = new SpiIo(m, thingOf(device.at[0], SpiDevice)!, c).handle;
    return OK;
  },
  'esp_err_t esp_lcd_new_panel_io_i2c(any bus, const esp_lcd_panel_io_i2c_config_t* config, esp_lcd_panel_io_handle_t* to)': (m: Machine, bus: unknown, _t: unknown, config: Ref, to: Ref) => {
    const c = fields<unknown[]>(config);
    const [address, , , bytes, bit, , , , hertz] = c as [number, unknown, unknown, number, number, number, number, number[], number];
    if (bytes * 8 <= bit) return refuse(m, `${IO}.i2c`, 'esp_lcd_new_panel_io_i2c_v2(60)', 'D/C bit exceeds control bytes', WRONG, 'control_phase_bytes 1 olmalı: her iletinin başında bir bayt, komut mu resim mi geldiğini söyler.', 'control_phase_bytes has to be 1: a byte in front of each message says whether commands or a picture follow.');
    if (typeof bus !== 'number' && !hertz) return refuse(m, `${IO}.i2c`, 'esp_lcd_new_panel_io_i2c_v2(70)', 'i2c add device fail', WRONG, 'scl_speed_hz yok: 400 * 1000 yaz.', 'There is no scl_speed_hz: write 400 * 1000.');
    const d = i2cDevice(m, bus, address, hertz);
    if (!d) return WRONG;
    to.at[to.i] = new I2cIo(m, d, c).handle;
    return OK;
  },
  'esp_err_t esp_lcd_panel_io_rx_param(esp_lcd_panel_io_handle_t io, int command, void* to, size_t count)': (m: Machine, h: unknown, command: number, to: unknown, count: number) => {
    const io = ioOf(m, h, 'esp_lcd_panel_io_rx_param(15)');
    return io ? play(m, io.read(command, count, (bytes) => bytesInto(m, to, VOID_PTR, bytes))) : WRONG;
  },
  'esp_err_t esp_lcd_panel_io_tx_param(esp_lcd_panel_io_handle_t io, int command, const void* from, size_t count)': (m: Machine, h: unknown, command: number, from: unknown, count: number) => {
    const io = ioOf(m, h, 'esp_lcd_panel_io_tx_param(22)');
    return io ? play(m, io.param(command, from ? bytesOf(m, from, VOID_PTR, count) : [])) : WRONG;
  },
  'esp_err_t esp_lcd_panel_io_tx_color(esp_lcd_panel_io_handle_t io, int command, const void* from, size_t count)': (m: Machine, h: unknown, command: number, from: unknown, count: number) => {
    const io = ioOf(m, h, 'esp_lcd_panel_io_tx_color(28)');
    return io ? play(m, io.color(command, from ? bytesOf(m, from, VOID_PTR, count) : [])) : WRONG;
  },
  'esp_err_t esp_lcd_panel_io_del(esp_lcd_panel_io_handle_t io)': (m: Machine, h: unknown) => {
    const io = ioOf(m, h, 'esp_lcd_panel_io_del(34)');
    return io ? play(m, io.close()) : WRONG;
  },
  'esp_err_t esp_lcd_panel_io_register_event_callbacks(esp_lcd_panel_io_handle_t io, const esp_lcd_panel_io_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    const io = ioOf(m, h, 'esp_lcd_panel_io_register_event_callbacks(40)');
    if (!io || !calls) return WRONG;
    if (io.done) log(m, 2, `${IO}.${io instanceof SpiIo ? 'spi' : 'i2c'}`, 'Callback on_color_trans_done was already set and now it was overwritten!');
    [io.done, io.context] = [fields<unknown[]>(calls)[0], context];
    return OK;
  },
};

// ---- The chips

type Ask = 'reset' | 'init' | 'draw' | 'mirror' | 'swap' | 'invert' | 'power' | 'sleep';
interface Chosen {
  io: PanelIo;
  reset: number;
  /** The reset pin is active when it is high. */
  high: number;
  bgr: boolean;
  little: boolean;
  bits: number;
  vendor: unknown;
}

abstract class LcdPanel {
  readonly m: Machine;
  readonly io: PanelIo;
  protected readonly set: Chosen;
  readonly gap: [number, number] = [0, 0];
  constructor(m: Machine, set: Chosen) {
    [this.m, this.io, this.set] = [m, set.io, set];
  }
  /** What ESP-IDF calls the chip, in the log and in names of functions. */
  abstract readonly kind: string;
  /** Without a reset pin: a command that does the same, or nothing. */
  protected abstract again(): Work;
  abstract init(): Work;
  abstract draw(x0: number, y0: number, x1: number, y1: number, colors: unknown): Work;
  abstract mirror(x: boolean, y: boolean): Work;
  abstract swap(yes: boolean): Work;
  abstract invert(yes: boolean): Work;
  abstract power(on: boolean): Work;
  sleep?(yes: boolean): Work;

  *reset(): Work {
    const { m, set } = this;
    if (set.reset < 0) return yield* this.again();
    write(m, set.reset, set.high);
    yield naps(m, 10);
    write(m, set.reset, 1 - set.high);
    yield naps(m, 10);
    return OK;
  }
  protected bytes(colors: unknown, count: number): Bytes {
    return colors instanceof Ref ? bytesOf(this.m, colors, VOID_PTR, count) : this.m.stop('Çizilecek renklerin adresi NULL. Bellek yetmemiş olabilir: malloc ve heap_caps_malloc sonucuna bak.', 'The address of the colors to draw is NULL. Perhaps there was not enough memory: look at what malloc or heap_caps_malloc gave.');
  }
}

/** Bits of the command 0x36. */
const [MY, MX, MV, BGR] = [0x80, 0x40, 0x20, 0x08];
/** Color displays: a window of columns and rows, then the colors. */
class ColorPanel extends LcdPanel {
  readonly kind: string;
  private walk: number;
  private pixel: number;
  private readonly more: readonly (readonly [command: number, bytes: Bytes, ms: number])[];
  constructor(m: Machine, set: Chosen, kind: string, more: ColorPanel['more']) {
    super(m, set);
    [this.kind, this.walk, this.pixel, this.more] = [kind, set.bgr ? BGR : 0, set.bits === 16 ? 0x55 : 0x66, more];
  }
  protected *again(): Work {
    const code = yield* this.io.param(0x01, []);
    yield naps(this.m, 20);
    return code;
  }
  *init(): Work {
    this.io.check(this.kind, this.set.reset);
    yield* this.io.param(0x11, []);
    yield naps(this.m, 100);
    yield* this.io.param(0x36, [this.walk]);
    yield* this.io.param(0x3a, [this.pixel]);
    for (const [command, bytes, ms] of this.more) {
      if (command === 0x36 || command === 0x3a) {
        log(this.m, 2, this.kind, `The ${command.toString(16).toUpperCase()}h command has been used and will be overwritten by external initialization sequence`);
        if (command === 0x36) this.walk = bytes[0] ?? 0;
        else this.pixel = bytes[0] ?? 0;
      }
      yield* this.io.param(command, [...bytes]);
      if (ms) yield naps(this.m, ms);
    }
    return OK;
  }
  *draw(x0: number, y0: number, x1: number, y1: number, colors: unknown): Work {
    const [dx, dy] = this.gap;
    const pair = (a: number, b: number) => [(a >> 8) & 255, a & 255, ((b - 1) >> 8) & 255, (b - 1) & 255];
    const bytes = this.bytes(colors, ((x1 - x0) * (y1 - y0) * (this.set.bits === 16 ? 16 : 24)) / 8);
    yield* this.io.param(0x2a, pair(x0 + dx, x1 + dx));
    yield* this.io.param(0x2b, pair(y0 + dy, y1 + dy));
    return yield* this.io.color(0x2c, bytes);
  }
  private turn(bit: number, yes: boolean): void {
    this.walk = yes ? this.walk | bit : this.walk & ~bit;
  }
  mirror(x: boolean, y: boolean): Work {
    this.turn(MX, x);
    this.turn(MY, y);
    return this.io.param(0x36, [this.walk]);
  }
  swap(yes: boolean): Work {
    this.turn(MV, yes);
    return this.io.param(0x36, [this.walk]);
  }
  invert(yes: boolean): Work {
    return this.io.param(yes ? 0x21 : 0x20, []);
  }
  power(on: boolean): Work {
    return this.io.param(on ? 0x29 : 0x28, []);
  }
  override *sleep(yes: boolean): Work {
    const code = yield* this.io.param(yes ? 0x10 : 0x11, []);
    yield naps(this.m, 100);
    return code;
  }
}

/** Displays with one bit for a dot: each byte holds eight dots that stand on top of each other. */
abstract class DotPanel extends LcdPanel {
  protected flipped = false;
  protected *again(): Work {
    return OK;
  }
  /** Sends commands one after the other. At the first one that fails the log says where. */
  protected *all(list: readonly (readonly [where: string, text: string, command: number, bytes?: Bytes])[]): Work {
    for (const [where, text, command, bytes = []] of list) {
      const code = yield* this.io.param(command, bytes);
      if (code) return refuse(this.m, this.tag, `panel_${this.kind}_${where}`, `io tx param ${text} failed`, code);
    }
    return OK;
  }
  protected abstract readonly tag: string;
  protected turned(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
    const [dx, dy] = this.gap;
    const at: [number, number, number, number] = [x0 + dx, y0 + dy, x1 + dx, y1 + dy];
    return this.flipped ? [at[1], at[0], at[3], at[2]] : at;
  }
  /** Only the order of the numbers changes, as the real driver does it. */
  *swap(yes: boolean): Work {
    this.flipped = yes;
    return OK;
  }
}

class Ssd1306Panel extends DotPanel {
  readonly kind = 'ssd1306';
  protected readonly tag = 'lcd_panel.ssd1306';
  private get tall(): number {
    return this.set.vendor instanceof Ref ? fields(this.set.vendor)[0]! : 64;
  }
  *init(): Work {
    const { tall } = this;
    this.io.check(this.kind, this.set.reset);
    return yield* this.all([
      ['init(153)', 'SSD1306_CMD_SET_MULTIPLEX', 0xa8, [(tall - 1) & 255]],
      ['init(156)', 'SSD1306_CMD_SET_COMPINS', 0xda, [tall === 64 ? 0x12 : 0x02]],
      ['init(158)', 'SSD1306_CMD_DISP_OFF', 0xae],
      ['init(161)', 'SSD1306_CMD_SET_MEMORY_ADDR_MODE', 0x20, [0]],
      ['init(164)', 'SSD1306_CMD_SET_CHARGE_PUMP', 0x8d, [0x14]],
      ['init(166)', 'SSD1306_CMD_MIRROR_X_OFF', 0xa0],
      ['init(168)', 'SSD1306_CMD_MIRROR_Y_OFF', 0xc0],
    ]);
  }
  *draw(...area: [number, number, number, number, unknown]): Work {
    const [x0, y0, x1, y1] = this.turned(area[0], area[1], area[2], area[3]);
    if ((y0 | y1) & 7) this.m.world.note('lcd rows', 'SSD1306 ekranda bir bayt üst üste duran 8 noktadır: y_start ve y_end 8 ile bölünebilmeli.', 'On an SSD1306 one byte holds 8 dots that stand on top of each other: y_start and y_end have to be multiples of 8.');
    const bytes = this.bytes(area[4], ((y1 - y0) * (x1 - x0)) >> 3);
    const code = yield* this.all([
      ['draw_bitmap(199)', 'SSD1306_CMD_SET_COLUMN_RANGE', 0x21, [x0 & 0x7f, (x1 - 1) & 0x7f]],
      ['draw_bitmap(203)', 'SSD1306_CMD_SET_PAGE_RANGE', 0x22, [(y0 >> 3) & 7, ((y1 - 1) >> 3) & 7]],
    ]);
    if (code) return code;
    const last = yield* this.io.color(-1, bytes);
    return last ? refuse(this.m, this.tag, 'panel_ssd1306_draw_bitmap(206)', 'io tx color failed', last) : OK;
  }
  invert(yes: boolean): Work {
    return this.all([['invert_color(222)', 'SSD1306_CMD_INVERT_ON/OFF', yes ? 0xa7 : 0xa6]]);
  }
  mirror(x: boolean, y: boolean): Work {
    return this.all([['mirror(238)', 'SSD1306_CMD_MIRROR_X_ON/OFF', x ? 0xa1 : 0xa0], ['mirror(245)', 'SSD1306_CMD_MIRROR_Y_ON/OFF', y ? 0xc8 : 0xc0]]);
  }
  *power(on: boolean): Work {
    const code = yield* this.all([['disp_on_off(276)', 'SSD1306_CMD_DISP_ON/OFF', on ? 0xaf : 0xae]]);
    if (!code) yield naps(this.m, 100);
    return code;
  }
}

/** The component esp_lcd_sh1107. It writes the byte that tells commands from dots itself. */
class Sh1107Panel extends DotPanel {
  readonly kind = 'sh1107';
  protected readonly tag = 'sh1107';
  private one(where: string, text: string, ...bytes: Bytes): readonly [string, string, number, Bytes] {
    return [where, text, 0x00, bytes];
  }
  *init(): Work {
    this.io.check(this.kind, this.set.reset);
    const [contrast, offset] = this.set.vendor instanceof Ref ? fields(this.set.vendor) : [0, 0x60];
    const code = yield* this.all([
      // Off, the first line, contrast, rows one after the other, not turned, 128 lines, clock, charge, voltage, not inverted
      this.one('init(177)', 'init commands', 0xae, 0xdc, 0x00, 0x81, 0x2f, 0x20, 0xa0, 0xc7, 0xa8, 0x7f, 0xd5, 0x51, 0xd9, 0x22, 0xdb, 0x35, 0xa4, 0xa6),
      this.one('init(182)', 'contrast control', 0x81, contrast || 128),
      this.one('init(187)', 'offset control', 0xd3, offset!),
    ]);
    if (!code) yield naps(this.m, 200);
    return code;
  }
  *draw(...area: [number, number, number, number, unknown]): Work {
    const [x0, y0, x1, y1] = this.turned(area[0], area[1], area[2], area[3]);
    // The real driver takes the bytes of a page from where they would lie in a picture of the whole display.
    const bytes = this.bytes(area[4], (y1 >> 3) * x1);
    for (let page = y0 >> 3; page < y1 >> 3; page++) {
      const code = yield* this.all([this.one('draw_bitmap(234)', 'column set', 0x10 | ((x0 >> 4) & 15)), this.one('draw_bitmap(237)', 'column set', x0 & 15), this.one('draw_bitmap(241)', 'page set', 0xb0 | page)]);
      if (code) return code;
      const last = yield* this.io.color(0x40, bytes.slice(page * x1, page * x1 + x1 - x0));
      if (last) return refuse(this.m, this.tag, 'panel_sh1107_draw_bitmap(244)', 'io tx color failed', last);
    }
    return OK;
  }
  invert(yes: boolean): Work {
    // The component has the two commands the other way round.
    return this.all([this.one('invert_color(258)', 'LCD_SH1107_PARAM_INVERT_COLOR', yes ? 0xa6 : 0xa7)]);
  }
  mirror(x: boolean, y: boolean): Work {
    return this.all([this.one('mirror(283)', 'mirror', x ? 0xa1 : 0xa0), this.one('mirror(286)', 'mirror', y ? 0xc8 : 0xc7)]);
  }
  power(on: boolean): Work {
    return this.all([this.one('disp_on_off(325)', 'disp on/off', on ? 0xaf : 0xae)]);
  }
}

/** Reads the settings of a panel, as all the drivers do it. */
function choose(m: Machine, kind: string, h: unknown, config: Ref, dots: boolean): Chosen | number {
  const [tag, where] = [/st77|ssd/.test(kind) ? `lcd_panel.${kind}` : kind, `esp_lcd_new_panel_${kind}`];
  if (!h || !config) return refuse(m, tag, `${where}(69)`, 'invalid argument', WRONG, 'Önce esp_lcd_new_panel_io_… ile ekrana giden yolu kur.', 'First set up the way to the display with esp_lcd_new_panel_io_….');
  const io = held(m, h, PanelIo, 'esp_lcd_new_panel_io_spi');
  const [reset, [order], endian, bits, [high], vendor] = fields<[number, number[], number, number, number[], unknown]>(config) as [number, [number], number, number, [number], unknown];
  if (dots ? bits !== 1 : bits !== 16 && bits !== 18) return refuse(m, tag, `${where}(${dots ? 75 : 107})`, dots ? 'bpp must be 1' : 'unsupported pixel width', dots ? WRONG : CANNOT, `bits_per_pixel ${dots ? 1 : 16} olmalı.`, `bits_per_pixel has to be ${dots ? 1 : 16}.`);
  if (!dots && order > 1) return refuse(m, tag, `${where}(91)`, 'unsupported RGB element order', CANNOT, 'rgb_ele_order LCD_RGB_ELEMENT_ORDER_RGB ya da LCD_RGB_ELEMENT_ORDER_BGR olur.', 'rgb_ele_order is LCD_RGB_ELEMENT_ORDER_RGB or LCD_RGB_ELEMENT_ORDER_BGR.');
  if (reset >= 0) {
    if (!givesOut(m, reset)) return WRONG;
    pinMode(m, reset, 'out');
  }
  return { io, reset, high: high ? 1 : 0, bgr: order === 1, little: endian === 1, bits, vendor };
}
const maker =
  (kind: string, dots: boolean, make: (m: Machine, set: Chosen) => LcdPanel) =>
  (m: Machine, io: unknown, config: Ref, to: Ref): number => {
    const set = choose(m, kind, io, config, dots);
    if (typeof set === 'number') return set;
    to.at[to.i] = handle(make(m, set));
    return OK;
  };
/** The commands that a maker of a module gave its customers, if the program has its own list: number, bytes, count, milliseconds. */
function ownList(m: Machine, vendor: unknown): ColorPanel['more'] | undefined {
  const [list, count] = vendor instanceof Ref ? fields<[unknown, number]>(vendor) : [0, 0];
  if (!(list instanceof Ref)) return undefined;
  return Array.from({ length: count }, (_, i) => {
    const [command, data, size, ms] = list.at[list.i + i] as unknown as [number, unknown, number, number];
    return [command, size && data instanceof Ref ? bytesOf(m, data, VOID_PTR, size) : [], ms] as const;
  });
}
const params = (kind: string): string => `esp_err_t esp_lcd_new_panel_${kind}(esp_lcd_panel_io_handle_t io, const esp_lcd_panel_dev_config_t* config, esp_lcd_panel_handle_t* to)`;

const ask =
  (name: string, line: number, what: Ask, work: (p: LcdPanel, ...values: never[]) => Work | undefined) =>
  (m: Machine, h: unknown, ...values: unknown[]): number => {
    const where = `esp_lcd_panel_${name}`;
    if (!h) return refuse(m, TAG, `${where}(${line})`, 'invalid panel handle', WRONG, 'Ekran daha kurulmadı: önce esp_lcd_new_panel_…(…) yaz ve sonucuna bak.', 'The panel is not there yet: write esp_lcd_new_panel_…(…) first and look at its result.');
    crew(m);
    const it = work(held(m, h, LcdPanel, 'esp_lcd_new_panel_st7789'), ...(values as never[]));
    return it ? play(m, it) : refuse(m, TAG, `${where}(${line + 1})`, `${what} is not supported by this panel`, CANNOT);
  };

const OPS: Functions = {
  'esp_err_t esp_lcd_panel_reset(esp_lcd_panel_handle_t panel)': ask('reset', 15, 'reset', (p) => p.reset()),
  'esp_err_t esp_lcd_panel_init(esp_lcd_panel_handle_t panel)': ask('init', 22, 'init', (p) => p.init()),
  'esp_err_t esp_lcd_panel_del(esp_lcd_panel_handle_t panel)': (m: Machine, h: unknown) => (held(m, h, LcdPanel, 'esp_lcd_new_panel_st7789'), OK),
  'esp_err_t esp_lcd_panel_draw_bitmap(esp_lcd_panel_handle_t panel, int x0, int y0, int x1, int y1, const void* colors)': (m: Machine, h: unknown, x0: number, y0: number, x1: number, y1: number, colors: unknown) => {
    if (h && (x0 >= x1 || y0 >= y1)) return refuse(m, TAG, 'esp_lcd_panel_draw_bitmap(35)', 'start position must be smaller than end position', WRONG, 'x_end ve y_end resme dahil değildir, başlangıçtan büyük olmalı: bir satır için y_end = y_start + 1.', 'x_end and y_end do not belong to the picture any more and have to be larger than the start: y_end = y_start + 1 for one line.');
    return ask('draw_bitmap', 34, 'draw', (p) => p.draw(x0, y0, x1, y1, colors))(m, h);
  },
  'esp_err_t esp_lcd_panel_mirror(esp_lcd_panel_handle_t panel, bool x, bool y)': ask('mirror', 42, 'mirror', (p, x: number, y: number) => p.mirror(!!x, !!y)),
  'esp_err_t esp_lcd_panel_swap_xy(esp_lcd_panel_handle_t panel, bool yes)': ask('swap_xy', 49, 'swap', (p, yes: number) => p.swap(!!yes)),
  'esp_err_t esp_lcd_panel_set_gap(esp_lcd_panel_handle_t panel, int x, int y)': (m: Machine, h: unknown, x: number, y: number) => {
    const { gap } = held(m, h, LcdPanel, 'esp_lcd_new_panel_st7789');
    [gap[0], gap[1]] = [x, y];
    return OK;
  },
  'esp_err_t esp_lcd_panel_invert_color(esp_lcd_panel_handle_t panel, bool yes)': ask('invert_color', 63, 'invert', (p, yes: number) => p.invert(!!yes)),
  'esp_err_t esp_lcd_panel_disp_on_off(esp_lcd_panel_handle_t panel, bool on)': ask('disp_on_off', 70, 'power', (p, on: number) => p.power(!!on)),
  'esp_err_t esp_lcd_panel_disp_off(esp_lcd_panel_handle_t panel, bool off)': ask('disp_on_off', 70, 'power', (p, off: number) => p.power(!off)),
  'esp_err_t esp_lcd_panel_disp_sleep(esp_lcd_panel_handle_t panel, bool yes)': ask('disp_sleep', 82, 'sleep', (p, yes: number) => p.sleep?.(!!yes)),
};

const COMMANDS = { NOP: 0, SWRESET: 1, RDDID: 4, RDDST: 9, RDDPM: 10, RDD_MADCTL: 11, RDD_COLMOD: 12, RDDIM: 13, RDDSM: 14, RDDSR: 15, SLPIN: 16, SLPOUT: 17, PTLON: 18, NORON: 19, INVOFF: 32, INVON: 33, GAMSET: 38, DISPOFF: 40, DISPON: 41, CASET: 42, RASET: 43, RAMWR: 44, RAMRD: 46, PTLAR: 48, VSCRDEF: 51, TEOFF: 52, TEON: 53, MADCTL: 54, VSCSAD: 55, IDMOFF: 56, IDMON: 57, COLMOD: 58, RAMWRC: 60, RAMRDC: 62, STE: 68, GDCAN: 69, WRDISBV: 81, RDDISBV: 82, MH_BIT: 4, BGR_BIT: 8, ML_BIT: 16, MV_BIT: 32, MX_BIT: 64, MY_BIT: 128 };

export const LCD_TYPES: Library = {
  code: `typedef int lcd_rgb_element_order_t; typedef int lcd_color_rgb_endian_t; typedef int esp_lcd_color_space_t; typedef int lcd_rgb_data_endian_t; typedef int lcd_color_space_t;
struct esp_lcd_panel_io_t { int id; }; typedef esp_lcd_panel_io_t *esp_lcd_panel_io_handle_t; struct esp_lcd_panel_t { int id; }; typedef esp_lcd_panel_t *esp_lcd_panel_handle_t;
struct esp_lcd_panel_io_event_data_t { int none_; };
typedef bool (*esp_lcd_panel_io_color_trans_done_cb_t)(esp_lcd_panel_io_handle_t panel_io, esp_lcd_panel_io_event_data_t *edata, void *user_ctx);
struct esp_lcd_panel_io_callbacks_t { esp_lcd_panel_io_color_trans_done_cb_t on_color_trans_done; };`,
  constants: { LCD_RGB_ELEMENT_ORDER_RGB: 0, LCD_RGB_ELEMENT_ORDER_BGR: 1, LCD_RGB_ENDIAN_RGB: 0, LCD_RGB_ENDIAN_BGR: 1, ESP_LCD_COLOR_SPACE_RGB: 0, ESP_LCD_COLOR_SPACE_BGR: 1, ESP_LCD_COLOR_SPACE_MONOCHROME: 2, LCD_RGB_DATA_ENDIAN_BIG: 0, LCD_RGB_DATA_ENDIAN_LITTLE: 1 },
  needs: ['esp_err.h'],
};
export const LCD_IO: Library = {
  functions: WAYS,
  code: `typedef int esp_lcd_spi_bus_handle_t; typedef uint32_t esp_lcd_i2c_bus_handle_t;
struct esp_lcd_spi_flags_ { unsigned int dc_high_on_cmd; unsigned int dc_low_on_data; unsigned int dc_low_on_param; unsigned int octal_mode; unsigned int quad_mode; unsigned int sio_mode; unsigned int lsb_first; unsigned int cs_high_active; };
struct esp_lcd_panel_io_spi_config_t { int cs_gpio_num; int dc_gpio_num; int spi_mode; unsigned int pclk_hz; size_t trans_queue_depth; esp_lcd_panel_io_color_trans_done_cb_t on_color_trans_done; void *user_ctx; int lcd_cmd_bits; int lcd_param_bits; uint8_t cs_ena_pretrans; uint8_t cs_ena_posttrans; esp_lcd_spi_flags_ flags; };
struct esp_lcd_i2c_flags_ { unsigned int dc_low_on_data; unsigned int disable_control_phase; };
struct esp_lcd_panel_io_i2c_config_t { uint32_t dev_addr; esp_lcd_panel_io_color_trans_done_cb_t on_color_trans_done; void *user_ctx; size_t control_phase_bytes; unsigned int dc_bit_offset; int lcd_cmd_bits; int lcd_param_bits; esp_lcd_i2c_flags_ flags; uint32_t scl_speed_hz; };`,
  needs: ['esp_lcd_types.h', 'driver/i2c_master.h'],
};
export const LCD_OPS: Library = { functions: OPS, needs: ['esp_lcd_types.h'] };
export const LCD_COMMANDS: Library = { constants: Object.fromEntries(Object.entries(COMMANDS).map(([name, n]) => [`LCD_CMD_${name}`, n])) };

/** The drivers that ESP-IDF itself has: ST7789 and SSD1306. */
export const LCD_VENDOR: Library = {
  functions: {
    [params('st7789')]: maker('st7789', false, (m, set) => new ColorPanel(m, set, 'st7789', [[0xb0, [0x00, set.little ? 0xf8 : 0xf0], 0]])),
    [params('ssd1306')]: maker('ssd1306', true, (m, set) => new Ssd1306Panel(m, set)),
  },
  code: `struct esp_lcd_dev_flags_ { uint32_t reset_active_high; };
struct esp_lcd_panel_dev_config_t { int reset_gpio_num; union { esp_lcd_color_space_t color_space; lcd_color_rgb_endian_t rgb_endian; lcd_rgb_element_order_t rgb_ele_order; }; lcd_rgb_data_endian_t data_endian; uint32_t bits_per_pixel; esp_lcd_dev_flags_ flags; void *vendor_config; };
struct esp_lcd_panel_ssd1306_config_t { uint8_t height; };`,
  needs: ['esp_lcd_types.h'],
};

/** Components for other chips, from the ESP Component Registry. The settings for power and gamma change only how evenly a real glass shines, so they are not sent here. */
const component = (kind: string, more: ColorPanel['more']): Library => ({
  functions: { [params(kind)]: maker(kind, false, (m, set) => new ColorPanel(m, set, kind, ownList(m, set.vendor) ?? more)) },
  code: `struct ${kind}_lcd_init_cmd_t { int cmd; const void *data; size_t data_bytes; unsigned int delay_ms; };
struct ${kind}_vendor_config_t { const ${kind}_lcd_init_cmd_t *init_cmds; uint16_t init_cmds_size; };`,
  needs: ['esp_lcd_panel_vendor.h'],
});
export const LCD_ILI9341 = component('ili9341', [[0xb6, [0x08, 0x82, 0x27], 0]]);
export const LCD_GC9A01 = component('gc9a01', []);
export const LCD_SH1107: Library = {
  functions: { [params('sh1107')]: maker('sh1107', true, (m, set) => new Sh1107Panel(m, set)) },
  constants: { ESP_LCD_IO_I2C_SH1107_ADDRESS: 0x3c, ESP_LCD_IO_I2C_SH1107_ADDRESS1: 0x3d },
  code: 'struct esp_lcd_panel_sh1107_config_t { uint8_t contrast; uint8_t offset; };',
  needs: ['esp_lcd_panel_vendor.h'],
};
