import { hexOf } from './bytes.ts';
import { flat, type Piece } from './ihex.ts';
import { BoardTrouble, kilobytes, t } from './trouble.ts';

/** An Arduino board with an AVR chip, as its loader sees it. Numbers from the boards.txt of Arduino, for the signatures from the datasheets. */
export interface AvrBoard {
  /** What the person calls it. */
  name: string;
  chip: 'ATmega328P' | 'ATmega2560' | 'ATmega32U4';
  way: 'stk500v1' | 'stk500v2' | 'avr109';
  /** Speeds of its loader, the usual one first. An old Nano has another one than a new one. */
  speeds: readonly number[];
  /** Room for a program, in bytes. Behind it lies the loader. */
  room: number;
  /** Bytes that are written at once. */
  page: number;
}

const avr = (name: string, chip: AvrBoard['chip'], way: AvrBoard['way'], speeds: readonly number[], room: number): AvrBoard => ({ name, chip, way, speeds, room, page: chip === 'ATmega2560' ? 256 : 128 });

const UNO = (name: string) => avr(name, 'ATmega328P', 'stk500v1', [115200], 32256);
const LEONARDO = (name: string) => avr(name, 'ATmega32U4', 'avr109', [57600], 28672);
const MEGA = (name: string) => avr(name, 'ATmega2560', 'stk500v2', [115200], 253952);

/** By the id in the catalogue. */
export const AVR_BOARDS: Readonly<Record<string, AvrBoard>> = {
  'arduino/uno-r3': UNO('Arduino Uno'),
  'arduino/uno-mini-le': UNO('Arduino Uno Mini'),
  'adafruit/metro-mini-328-v2': UNO('Metro Mini 328'),
  'dfrobot/dfrduino-uno-r3': UNO('DFRduino Uno R3'),
  'dfrobot/bluno-beetle': UNO('Bluno Beetle'),
  'dfrobot/romeo-ble': UNO('Romeo BLE'),
  'sparkfun/redboard': UNO('RedBoard'),
  'sparkfun/redboard-plus': UNO('RedBoard Plus'),
  // The same chip, but more of it is kept for the loader.
  'arduino/nano': avr('Arduino Nano', 'ATmega328P', 'stk500v1', [115200, 57600], 30720),
  'sparkfun/pro-mini-5v': avr('Pro Mini 5 V', 'ATmega328P', 'stk500v1', [57600, 115200], 30720),
  'sparkfun/pro-mini-3v3': avr('Pro Mini 3.3 V', 'ATmega328P', 'stk500v1', [57600], 30720),
  'arduino/mega-2560-rev3': MEGA('Arduino Mega 2560'),
  'dfrobot/dfrduino-mega2560': MEGA('DFRduino Mega 2560'),
  'arduino/leonardo': LEONARDO('Arduino Leonardo'),
  'arduino/micro': LEONARDO('Arduino Micro'),
  'sparkfun/pro-micro-5v': LEONARDO('Pro Micro'),
  'adafruit/feather-32u4-basic-proto': LEONARDO('Feather 32u4'),
  'adafruit/itsybitsy-32u4-5v': LEONARDO('ItsyBitsy 32u4'),
};

/** What chips say about themselves, so that a wrong one can be called by its name. */
const SIGNATURES: Readonly<Record<string, string>> = {
  '1E950F': 'ATmega328P',
  '1E9514': 'ATmega328',
  '1E9516': 'ATmega328PB',
  '1E9406': 'ATmega168',
  '1E940B': 'ATmega168P',
  '1E9801': 'ATmega2560',
  '1E9703': 'ATmega1280',
  '1E9587': 'ATmega32U4',
  '1E9307': 'ATmega8',
  '1E930B': 'ATtiny85',
  '1E9651': 'ATmega4809',
};
/** They run the same programs. */
const TWINS: Readonly<Record<string, readonly string[]>> = { ATmega328P: ['ATmega328P', 'ATmega328', 'ATmega328PB'] };

export const chipOf = (signature: Uint8Array): string | undefined => SIGNATURES[hexOf(signature)];

/** Says no when another chip sits on the board. */
export function checkSignature(signature: Uint8Array, board: AvrBoard): string {
  const found = chipOf(signature);
  if (found && (TWINS[board.chip] ?? [board.chip]).includes(found)) return found;
  const said = hexOf(signature, ' ');
  throw new BoardTrouble(
    'chip',
    found ? t(`Takılı kartta ${found} çipi var. ${board.name} ise ${board.chip} kullanır. Hiçbir şey yazılmadı.`, `The board that is plugged in has the chip ${found}. ${board.name} uses ${board.chip}. Nothing was written.`) : t(`Takılı karttaki çip tanınmıyor. ${board.name} ${board.chip} kullanır. Hiçbir şey yazılmadı.`, `The chip of the board that is plugged in is not known. ${board.name} uses ${board.chip}. Nothing was written.`),
    t('Masaya takılı olan kartı koy ya da doğru kartı tak.', 'Put the board that is plugged in onto the desk, or plug in the right one.'),
    said,
  );
}

/** How many jumps the table at the beginning of a program has. The compiler makes one for each event that the chip knows. */
function jumps(image: Uint8Array): number {
  let n = 0;
  // 0x940C, low byte first: "jump to".
  while (image[n * 4] === 0x0c && image[n * 4 + 1] === 0x94) n++;
  return n;
}
const TABLES: Readonly<Record<number, AvrBoard['chip']>> = { 26: 'ATmega328P', 43: 'ATmega32U4', 57: 'ATmega2560' };

/** The chip that a program was built for, as far as its table of jumps says it. */
export const madeFor = (image: Uint8Array): AvrBoard['chip'] | undefined => TABLES[jumps(image)];

/** The bytes for the flash of a board, or a trouble that says why this file is not the right one. `name`: as the file is called. */
export function avrImage(pieces: readonly Piece[], board: AvrBoard, name = ''): Uint8Array {
  const end = pieces.reduce((n, p) => Math.max(n, p.at + p.data.length), 0);
  const loader = /\.with_bootloader\.hex$/i.test(name);
  const size = { ATmega328P: 32768, ATmega32U4: 32768, ATmega2560: 262144 }[board.chip];
  if (loader || (end > board.room && end <= size && pieces.some((p) => p.at >= board.room))) {
    const other = name.replace(/\.with_bootloader\.hex$/i, '.hex');
    throw new BoardTrouble(
      'file',
      t('Bu dosyada programın yanında kartın yükleyicisi de var. Yükleyici kendini yenileyemez.', 'This file holds the loader of the board next to the program. The loader cannot write itself.'),
      loader ? t(`Aynı klasördeki "${other}" dosyasını seç: adında "with_bootloader" yazmayan dosya.`, `Choose "${other}" in the same folder: the file without "with_bootloader" in its name.`) : t('Aynı klasörde adında "with_bootloader" yazmayan .hex dosyasını seç.', 'Choose the .hex file in the same folder that has no "with_bootloader" in its name.'),
    );
  }
  if (end > board.room) {
    const [need, room] = [kilobytes(end), kilobytes(board.room)];
    throw new BoardTrouble('room', t(`Program bu karta sığmıyor: ${need.tr} yer istiyor, kartta ${room.tr} var.`, `The program does not fit on this board: it needs ${need.en}, the board has ${room.en}.`), t('Dosyanın bu kart için derlendiğine bak.', 'Look whether the file was built for this board.'));
  }
  const image = flat(pieces);
  const made = madeFor(image);
  if (made && made !== board.chip)
    throw new BoardTrouble('chip', t(`Bu program ${made} çipi için derlenmiş. ${board.name} ise ${board.chip} kullanır.`, `This program was built for the chip ${made}. ${board.name} uses ${board.chip}.`), t(`Arduino IDE'de kart olarak ${board.name} seç ve dosyayı yeniden oluştur.`, `Choose ${board.name} as the board in the Arduino IDE and make the file again.`));
  return image;
}
