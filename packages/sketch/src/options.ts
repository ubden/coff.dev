import { limitOf, type Item, type Text } from '@coff/catalog';
import type { Options, ProgramFile } from '@coff/project';
import { boardOf, serials, type Board } from './board.ts';
import type { Language } from './engine.ts';
import { SPEEDS, usualSpeed } from './esp.ts';
import type { Chip, Machine, Settings } from './machine.ts';
import { PARTITIONS_FILE, reachOf, readPartitions, SCHEMES } from './partitions.ts';
import { SketchError } from './problem.ts';

// What people choose under "Tools" in the Arduino program before they upload. Only what the core of a board really offers, and of that only
// what makes a difference here. The names and values are those of boards.txt of each core.

export interface BoardOption {
  id: string;
  label: Text;
  /** What it is called under "Tools" in the Arduino program. */
  tool: string;
  /** What it changes, in one sentence. */
  hint: Text;
  choices: { value: string; label: Text }[];
  /** What counts when nobody has chosen. */
  usual: string;
}

const both = (tr: string, en = tr): Text => ({ tr, en });
const MB = 1024 * 1024;
const plain = (values: readonly number[], unit: string): BoardOption['choices'] => values.map((n) => ({ value: String(n), label: both(`${n} ${unit}`) }));

/** Megahertz for the chips of Raspberry Pi, without those that only some of them stand. */
const PICO_SPEEDS = [200, 150, 133, 125, 100, 50];
const TEENSY_SPEEDS = [600, 528, 450, 396, 150, 24];

/** Megabytes of extra memory where neither the page of the board nor the name of the chip says it. */
const EXTRA: Record<string, number> = {
  'espressif/esp32-s2-devkitm-1': 2,
  'espressif/esp32-s2-saola-1': 2,
  'espressif/esp32-s3-devkitc-1': 8,
  'seeed/xiao-esp32c5': 8,
};
/** Megabytes of PSRAM on a board. A plain ESP32 reaches 4 of them, also where the chip has more. */
function extraOf(item: Item): number {
  const chip = item.chip ?? '';
  const kilobytes = limitOf(item, 'psramKilobytes')?.value;
  const all = kilobytes ? kilobytes / 1024 : (EXTRA[item.id] ?? (/WROVER/.test(chip) ? 4 : /PICO-V3-02/.test(chip) ? 2 : Number(/R(\d)$/.exec(chip)?.[1] ?? 0)));
  return boardOf(item)?.chip.model === 'esp32' ? Math.min(4, all) : all;
}

const SCHEME_NAMES: Record<string, Text> = {
  default: both('Varsayılan 4 MB: 1,2 MB program, 1,4 MB dosya', 'Default 4 MB: 1.2 MB program, 1.4 MB files'),
  minimal: both('En küçük: 1,2 MB program, 640 KB dosya', 'Minimal: 1.2 MB program, 640 KB files'),
  no_ota: both('Tek program: 2 MB program, 1,9 MB dosya', 'No OTA: 2 MB program, 1.9 MB files'),
  noota_3g: both('Çok dosya: 1 MB program, 2,9 MB dosya', 'No OTA: 1 MB program, 2.9 MB files'),
  huge_app: both('Büyük program: 3 MB program, 896 KB dosya', 'Huge app: 3 MB program, 896 KB files'),
  min_spiffs: both('Az dosya: 1,9 MB program, 128 KB dosya', 'Minimal SPIFFS: 1.9 MB program, 128 KB files'),
  no_fs: both('Dosyasız: 1,9 MB program, dosya yeri yok', 'No FS: 1.9 MB program, no room for files'),
  default_8MB: both('8 MB: 3,2 MB program, 1,5 MB dosya', '8 MB: 3.2 MB program, 1.5 MB files'),
  default_16MB: both('16 MB: 6,2 MB program, 3,4 MB dosya', '16 MB: 6.2 MB program, 3.4 MB files'),
  tinyuf2_noota: both('TinyUF2: 2,7 MB program, FAT dosya alanı', 'TinyUF2: 2.7 MB program, files in FAT'),
  tinyuf2_8MB: both('TinyUF2 8 MB: 2 MB program, FAT dosya alanı', 'TinyUF2 8 MB: 2 MB program, files in FAT'),
  tinyuf2_16MB: both('TinyUF2 16 MB: 2 MB program, FAT dosya alanı', 'TinyUF2 16 MB: 2 MB program, files in FAT'),
  fatflash: both('16 MB: 2 MB program, FAT dosya alanı', '16 MB: 2 MB program, files in FAT'),
  app3M_fat9M_16MB: both('16 MB: 3 MB program, FAT dosya alanı', '16 MB: 3 MB program, files in FAT'),
  app3M_fat9M_fact512k_16MB: both('16 MB: 3 MB program, FAT dosya alanı', '16 MB: 3 MB program, files in FAT'),
};
/** Tables without room for LittleFS and SPIFFS. Only the board that comes with one offers it. */
const FAT = Object.keys(SCHEMES).filter((s) => SCHEMES[s]!.some((part) => part.sub === 'fat'));

/** Boards that stand in the list of the Arduino program under their own name come with settings of their own. `fixed`: there is no choice for the extra memory, it is always on. */
interface Own {
  flash?: number;
  table?: string;
  psram?: 'on' | 'qspi' | 'opi';
  fixed?: true;
}
const EIGHT: Own = { flash: 8, table: 'default_8MB' };
const SIXTEEN: Own = { flash: 16, table: 'default_16MB' };
const OWN: Record<string, Own> = {
  'adafruit/feather-esp32-s2': { table: 'tinyuf2_noota', psram: 'on' },
  'adafruit/feather-esp32-s3': { table: 'tinyuf2_noota', psram: 'qspi' },
  'adafruit/feather-esp32-s3-tft': { table: 'tinyuf2_noota', psram: 'qspi' },
  'adafruit/feather-esp32-s3-reverse-tft': { table: 'tinyuf2_noota', psram: 'qspi' },
  'adafruit/feather-esp32-v2': { ...EIGHT, psram: 'on' },
  'adafruit/itsybitsy-esp32': { ...EIGHT, psram: 'on' },
  'adafruit/metro-esp32-s3': { flash: 16, table: 'tinyuf2_16MB', psram: 'opi' },
  'adafruit/qt-py-esp32-pico': { ...EIGHT, psram: 'on' },
  'adafruit/qt-py-esp32-s3': { flash: 8, table: 'tinyuf2_8MB' },
  'ai-thinker/esp32-cam': { table: 'huge_app', psram: 'on', fixed: true },
  'arduino/nano-esp32': { flash: 16, table: 'app3M_fat9M_fact512k_16MB', psram: 'opi', fixed: true },
  'deneyap/deneyap-kart-1a': { psram: 'on' },
  'deneyap/deneyap-kart-1a-v2': { psram: 'opi' },
  'deneyap/deneyap-mini-v2': { psram: 'on' },
  'dfrobot/firebeetle-2-esp32-s3': { ...SIXTEEN, psram: 'opi', fixed: true },
  'dfrobot/romeo-esp32-s3': { flash: 16, table: 'app3M_fat9M_16MB', psram: 'opi', fixed: true },
  'heltec/wifi-lora-32-v3': EIGHT,
  'heltec/wireless-stick-lite-v3': EIGHT,
  'lilygo/t-display-s3': { flash: 16, table: 'app3M_fat9M_16MB' },
  'm5stack/atom-lite': { table: 'huge_app' },
  'm5stack/atoms3': { flash: 8 },
  'm5stack/atoms3-lite': { flash: 8 },
  'm5stack/stickc-plus2': { ...EIGHT, psram: 'on' },
  'seeed/xiao-esp32c5': EIGHT,
  'seeed/xiao-esp32s3': EIGHT,
  'seeed/xiao-esp32s3-sense': EIGHT,
  'sparkfun/thing-plus-esp32-s3': { psram: 'qspi' },
  'unexpected-maker/feathers3': { ...SIXTEEN, psram: 'qspi' },
  'unexpected-maker/pros3': { ...SIXTEEN, psram: 'qspi' },
  'unexpected-maker/tinys3': { ...EIGHT, psram: 'qspi' },
  'waveshare/esp32-s3-lcd-147': { flash: 16, table: 'app3M_fat9M_16MB', psram: 'opi' },
  'wemos/s2-pico': { psram: 'on', fixed: true },
  'wemos/s3': { flash: 16, table: 'fatflash', psram: 'opi', fixed: true },
  'wemos/s3-mini': { psram: 'qspi', fixed: true },
  'wemos/s3-pro': { flash: 16, table: 'fatflash', psram: 'opi', fixed: true },
};
/** Large extra memories of the S3 that talk over four wires all the same. */
const QUAD = ['unexpected-maker/feathers3', 'unexpected-maker/pros3', 'unexpected-maker/tinys3'];

const flashOf = (item: Item): number => ((limitOf(item, 'flashKilobytes')?.value ?? 4096) * 1024) / MB;
const splits = (flash: number): number[] => [0, 64, 128, 256, 512, 1024, 2048, 3072].filter((kb) => kb <= (flash - 1) * 1024);
const sizeText = (kb: number): string => (kb < 1024 ? `${kb} KB` : `${kb / 1024} MB`);

const fast = (values: readonly number[], usual: number, what: Text): BoardOption => ({
  id: 'cpu',
  label: both('İşlemci hızı', 'Processor speed'),
  tool: 'CPU Frequency',
  hint: what,
  choices: values.map((n) => ({ value: String(n), label: n < 80 ? both(`${n} MHz, kablosuz çalışmaz`, `${n} MHz, no WiFi`) : both(`${n} MHz`) })),
  usual: String(usual),
});

const hasUsb = (model: string): boolean => /^esp32-[sch]/.test(model);

/** What can be set at this board. Empty: its core offers nothing that makes a difference here. */
export function optionsOf(item: Item, language: Language = 'arduino'): BoardOption[] {
  const board = boardOf(item);
  // MicroPython is one finished program for each board. What it can change, a program changes itself: machine.freq().
  if (!board || language !== 'arduino') return [];
  const { family, model, uarts } = board.chip;
  const flash = flashOf(item);
  const own = OWN[item.id] ?? {};
  const out: BoardOption[] = [];
  if (family === 'esp32') {
    const speeds = SPEEDS[model];
    if (speeds) out.push(fast(speeds, usualSpeed(board.chip), both('Programın hesap hızını ve getCpuFrequencyMhz() değerini değiştirir.', 'Changes how fast the program calculates and what getCpuFrequencyMhz() says.')));
    out.push({
      id: 'flash',
      label: both('Flash bellek', 'Flash memory'),
      tool: 'Flash Size',
      hint: both('Belleğin ne kadarının paylaşılacağını belirler: büyük bir paylaşım ancak bununla sığar. Karttakinden fazlası seçilirse kart açılmaz.', 'Says how much of the memory is shared out: a large partition table only fits with it. With more than the board has, it does not start.'),
      choices: plain([2, 4, 8, 16, ...(model === 'esp32-s3' ? [32] : [])], 'MB'),
      usual: String(own.flash ?? 4),
    });
    out.push({
      id: 'partitions',
      label: both('Belleğin paylaşımı', 'Partition table'),
      tool: 'Partition Scheme',
      hint: both(`LittleFS ve SPIFFS için ne kadar yer olduğunu belirler. Programın yanında ${PARTITIONS_FILE} dosyası varsa o geçerlidir.`, `Says how much room there is for LittleFS and SPIFFS. A file ${PARTITIONS_FILE} next to the program comes first.`),
      choices: Object.keys(SCHEMES).flatMap((value) => (FAT.includes(value) && value !== own.table ? [] : [{ value, label: SCHEME_NAMES[value]! }])),
      usual: own.table ?? 'default',
    });
    if (/^esp32(-s[23]|-c5|-p4)?$/.test(model) && !own.fixed)
      out.push({
        id: 'psram',
        label: both('Ek bellek (PSRAM)', 'Extra memory (PSRAM)'),
        tool: 'PSRAM',
        hint: extraOf(item) ? both(`Karttaki ${extraOf(item)} MB ek belleği açar: psramFound(), ps_malloc() ve ESP.getPsramSize() onu görür.`, `Switches the ${extraOf(item)} MB of extra memory on: psramFound(), ps_malloc() and ESP.getPsramSize() see it.`) : both('Bu kartta ek bellek yok: açsan da psramFound() 0 verir.', 'This board has no extra memory: psramFound() gives 0 even when it is on.'),
        choices: [{ value: 'off', label: both('Kapalı', 'Off') }, ...(model === 'esp32-s3' ? [{ value: 'qspi', label: both('QSPI') }, { value: 'opi', label: both('OPI') }] : [{ value: 'on', label: both('Açık', 'On') }])],
        usual: own.psram ?? 'off',
      });
    if (hasUsb(model) && (uarts[0] || zeroOf(board)))
      out.push({
        id: 'cdc',
        label: both('Açılışta USB seri hattı', 'USB CDC on boot'),
        tool: 'USB CDC On Boot',
        hint: both("Açıkken Serial çipin kendi USB'sine gider, TX ve RX pinleri Serial0 olur. Kapalıyken Serial o pinlere gider.", 'On: Serial goes to the USB port of the chip itself, and the pins TX and RX are Serial0. Off: Serial goes to those pins.'),
        choices: [{ value: 'off', label: both('Kapalı', 'Off') }, { value: 'on', label: both('Açık', 'On') }],
        usual: uarts[0] ? 'off' : 'on',
      });
    if (['esp32', 'esp32-s3'].includes(model))
      out.push({
        id: 'core',
        label: both('loop() çekirdeği', 'Core of loop()'),
        tool: 'Arduino Runs On',
        hint: both('setup() ve loop() bu çekirdekte çalışır. 0 seçilirse radyo ile aynı çekirdeği paylaşır.', 'setup() and loop() run on this core. Core 0 is shared with the radio.'),
        choices: [{ value: '1', label: both('Çekirdek 1', 'Core 1') }, { value: '0', label: both('Çekirdek 0', 'Core 0') }],
        usual: '1',
      });
  } else if (family === 'esp8266' && flash === 4) {
    out.push(fast([80, 160], 80, both('Programın hesap hızını ve ESP.getCpuFreqMHz() değerini değiştirir.', 'Changes how fast the program calculates and what ESP.getCpuFreqMHz() says.')));
    out.push({
      id: 'files',
      label: both('Dosyalar için yer', 'Room for files'),
      tool: 'Flash Size',
      hint: both('4 MB belleğin ne kadarının LittleFS dosyalarına ayrıldığını belirler.', 'Says how much of the 4 MB is kept for the files of LittleFS.'),
      choices: [0, 1, 2, 3].map((n) => ({ value: String(n * 1024), label: n ? both(`${n} MB`) : both('Yok', 'None') })),
      usual: '2048',
    });
  } else if (family === 'rp2040') {
    out.push({ ...fast(PICO_SPEEDS, usualSpeed(board.chip), both('Programın, PIO ve PWM saatinin hızını değiştirir.', 'Changes the speed of the program, and the clock of the PIO and the PWM.')), tool: 'CPU Speed', choices: plain(PICO_SPEEDS, 'MHz') });
    out.push({
      id: 'files',
      label: both('Dosyalar için yer', 'Room for files'),
      tool: 'Flash Size',
      hint: both('Flash belleğin ne kadarının LittleFS dosyalarına ayrıldığını belirler. Gerisi programa kalır.', 'Says how much of the flash is kept for the files of LittleFS. The rest is for the program.'),
      choices: splits(flash).map((kb) => ({ value: String(kb), label: kb ? both(sizeText(kb)) : both('Yok', 'None') })),
      usual: '1024',
    });
  } else if (model === 'imxrt1062') {
    out.push({ ...fast(TEENSY_SPEEDS, 600, both('Programın hesap hızını ve F_CPU değerini değiştirir.', 'Changes how fast the program calculates and the value of F_CPU.')), tool: 'CPU Speed', choices: plain(TEENSY_SPEEDS, 'MHz') });
  } else if (/^stm32/.test(model)) {
    if (uarts[0])
      out.push({
        id: 'usb',
        label: both('USB desteği', 'USB support'),
        tool: 'USB support',
        hint: both("CDC seçilirse Serial kartın kendi USB'sine gider, TX ve RX pinlerine gitmez.", 'With CDC, Serial goes to the USB port of the board itself and not to the pins TX and RX.'),
        choices: [{ value: 'none', label: both('Yok', 'None') }, { value: 'cdc', label: both('CDC (Serial)') }],
        usual: 'none',
      });
    out.push({
      id: 'rtlib',
      label: both('C kütüphanesi', 'C library'),
      tool: 'C Runtime Library',
      hint: both('"%f" ile sayı yazdırmak için "Float Printf" gerekir. Küçük olan onun yerine hiçbir şey yazmaz.', 'Printing numbers with "%f" needs "Float Printf". The small one writes nothing in its place.'),
      choices: [{ value: 'nano', label: both('Newlib Nano (küçük)', 'Newlib Nano (small)') }, { value: 'nanofp', label: both('Newlib Nano + Float Printf') }],
      usual: 'nano',
    });
  }
  return out;
}

/** What is chosen for an option now. Something that the board does not know counts as the usual. */
export const chosen = (option: BoardOption, options: Options | undefined): string => (option.choices.some((c) => c.value === options?.[option.id]) ? options![option.id]! : option.usual);

/** The choices of a project with one of them changed. Undefined: all are as usual, and nothing has to be kept. */
export function choose(option: BoardOption, options: Options | undefined, value: string): Options | undefined {
  const { [option.id]: _, ...rest } = options ?? {};
  const all = value === option.usual ? rest : { ...rest, [option.id]: value };
  return Object.keys(all).length ? all : undefined;
}

/** What a program is built with besides its text. */
export interface Setup {
  options?: Options | undefined;
  files?: readonly ProgramFile[] | undefined;
}

/** Boards whose only socket leads to a USB chip, although the processor has a USB port of its own. */
const BRIDGE = /^(espressif\/esp32-(c3-devkit|s2-).*|heltec\/.*)$/;

const spot = { line: 1, col: 1, length: 1 };

/**
 * The board as it is set for this program. Throws a SketchError when it could not start like this.
 * `counts`: whose numbers the pins have. ESP-IDF counts them as the chip does, and so does MicroPython.
 */
export function setUp(item: Item, language: Language, { options, files }: Setup, counts = language): Board | undefined {
  const board = boardOf(item, counts);
  const offered = language === 'arduino' ? optionsOf(item) : [];
  if (!board || !offered.length) return board;
  const { family, model } = board.chip;
  const value = (id: string): string | undefined => {
    const option = offered.find((o) => o.id === id);
    return option && chosen(option, options);
  };
  const set: Settings = {};
  const macros: Record<string, string> = {};
  let { chip, always } = board;
  // The line behind `Serial` and the one behind `Serial0`.
  const lines = (uarts: Chip['uarts'], zero: number, monitor: number): void => {
    chip = { ...chip, uarts };
    always = [serials(uarts, zero), ...always.slice(1)];
    if (monitor) set.monitor = monitor;
  };

  const mhz = Number(value('cpu') ?? 0);
  if (mhz) {
    set.mhz = mhz;
    macros['F_CPU'] = family === 'rp2040' ? `${mhz * 1e6}` : `${mhz * 1e6}L`;
  }
  const room = value('files');
  // At the end of the flash the ESP8266 keeps 24 KB for its own settings.
  if (room !== undefined) set.files = Math.max(0, Number(room) - (family === 'esp8266' ? 24 : 0)) * 1024;
  if (room !== undefined && options?.['files'] === room) set.chosen = true;
  if (value('rtlib') === 'nano') set.noFloats = true;
  if (value('usb') === 'cdc') {
    lines([undefined], -1, 0);
    Object.assign(macros, { USBCON: '1', USBD_USE_CDC: '1' });
  }
  if (family === 'esp32') {
    const [asked, real] = [Number(value('flash')), flashOf(item)];
    if (asked > real) throw new SketchError(spot, `Kartın ayarlarında ${asked} MB flash seçili, ama bu kartta ${real} MB var. Gerçek kart açılışta durur ve hep yeniden başlar. Ayarı ${real} MB yap.`, `The options of the board say ${asked} MB of flash, but it has ${real} MB. A real board stops at the start and begins again and again. Set it to ${real} MB.`);
    set.flash = real * MB;
    const own = files?.find((f) => f.name === PARTITIONS_FILE);
    const scheme = value('partitions')!;
    const table = own ? readPartitions(own.text, asked * MB) : SCHEMES[scheme]!;
    if (reachOf(table) > asked * MB) throw new SketchError(spot, `Seçili paylaşım (${SCHEME_NAMES[scheme]!.tr}) ${reachOf(table) / MB} MB flash ister, kart ise ${asked} MB ile ayarlı. Kartın ayarlarından daha küçük bir paylaşım ya da daha büyük flash seç.`, `The partition table (${SCHEME_NAMES[scheme]!.en}) needs ${reachOf(table) / MB} MB of flash, but the board is set to ${asked} MB. Choose a smaller table or more flash in the options of the board.`);
    set.table = table;
    const wants = value('psram') ?? OWN[item.id]?.psram ?? 'off';
    if (wants !== 'off') {
      const extra = extraOf(item);
      // Most large memories of the S3 talk over eight wires, the small ones over four. With the other setting the chip does not find them.
      set.psram = model === 'esp32-s3' && (wants === 'opi') !== (extra >= 8 && !QUAD.includes(item.id)) ? 0 : extra * MB;
      macros['BOARD_HAS_PSRAM'] = '1';
    }
    if (value('core') === '0') set.core = 0;
    if (value('core')) macros['ARDUINO_RUNNING_CORE'] = macros['CONFIG_ARDUINO_RUNNING_CORE'] = value('core')!;
    const cdc = value('cdc');
    if (cdc) {
      macros['ARDUINO_USB_CDC_ON_BOOT'] = cdc === 'on' ? '1' : '0';
      const { uarts } = board.chip;
      const [first, ...rest] = uarts;
      // Serial leaves the pins and goes to the USB port of the chip. Where the socket leads to a USB chip, the computer hears Serial0 from now on.
      if (cdc === 'on' && first) lines([undefined, ...rest, first], uarts.length, BRIDGE.test(item.id) ? uarts.length : 0);
      // Serial goes to the pins. Nothing comes out of the USB port.
      else if (cdc === 'off' && !first) {
        const zero = zeroOf(board);
        if (zero) lines([uarts[zero], ...rest.filter((_, i) => i + 1 !== zero)], -1, -1);
      }
    }
  }
  return { ...board, chip: { ...chip, set }, always, macros: Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(board.macros), ...Object.getOwnPropertyDescriptors(macros) }) as Record<string, string> };
}

/** Before the first line of a program: the chip runs as fast as it is set. */
export function settle(m: Machine): void {
  const { chip } = m.world;
  if (chip.set?.mhz) m.pace = chip.set.mhz / usualSpeed(chip);
}

/** The number of the line that this board calls Serial0. */
function zeroOf(board: Board): number | undefined {
  const at = Object.keys(board.always[0]?.objects ?? {}).indexOf('Serial0');
  return at < 0 ? undefined : at + 1;
}
