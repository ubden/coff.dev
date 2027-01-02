import { AVR_BOARDS, type AvrBoard } from './avr-chips.ts';
import { ESP_CHIPS } from './esp-chips.ts';

/** How a program gets onto a board. */
export type Way =
  | { kind: 'avr'; board: AvrBoard }
  | { kind: 'esp'; chip: string }
  /** It shows itself as a drive that takes one file. `touch`: a port opened with 1200 brings it there. */
  | { kind: 'drive'; chip: string; takes: '.uf2' | '.hex'; touch: boolean }
  | { kind: 'none' };

/** The way for a board of the catalogue. `chip`: as it stands there, such as `ESP32-S3-WROOM-1`. */
export function wayOf(id: string, chip: string): Way {
  const avr = Object.hasOwn(AVR_BOARDS, id) ? AVR_BOARDS[id] : undefined;
  if (avr) return { kind: 'avr', board: avr };
  // The chip that runs the program is the first one. The R4 WiFi has an ESP32 for the radio only.
  if (/^(ESP32|ESP8266|ESP-WROOM-32)/.test(chip)) {
    const name = ESP_CHIPS.map((c) => c.name).filter((n) => chip.startsWith(n)).sort((a, b) => b.length - a.length)[0];
    // An ESP32-C5 begins like an ESP32 too, but is none.
    const other = /^ESP32-(?:[A-Z]\d+)/.exec(chip)?.[0];
    return other && /^ESP32-[SCHP]\d/.test(other) && name === 'ESP32' ? { kind: 'none' } : { kind: 'esp', chip: name ?? 'ESP32' };
  }
  const pico = /^RP2(?:040|350)/.exec(chip)?.[0];
  if (pico) return { kind: 'drive', chip: pico, takes: '.uf2', touch: true };
  if (/^nRF52833/.test(chip) && id.startsWith('bbc/')) return { kind: 'drive', chip: 'nRF52833', takes: '.hex', touch: false };
  return { kind: 'none' };
}

/** Numbers by which a board on USB says who it is. */
export interface Usb {
  vid: number;
  pid: number;
}

/** Boards of Arduino by the numbers in its boards.txt. */
const ARDUINO: Readonly<Record<number, string>> = {
  0x0001: 'arduino/uno-r3',
  0x0043: 'arduino/uno-r3',
  0x0243: 'arduino/uno-r3',
  0x0010: 'arduino/mega-2560-rev3',
  0x0042: 'arduino/mega-2560-rev3',
  0x0210: 'arduino/mega-2560-rev3',
  0x0242: 'arduino/mega-2560-rev3',
  0x0036: 'arduino/leonardo',
  0x8036: 'arduino/leonardo',
  0x0037: 'arduino/micro',
  0x8037: 'arduino/micro',
  0x0237: 'arduino/micro',
  0x8237: 'arduino/micro',
  0x0058: 'arduino/nano-every',
  0x0070: 'arduino/nano-esp32',
};

/** What a port says for sure about the thing behind it. Converters such as CH340 and CP210x sit on boards of every kind and say nothing. */
export function saidBy({ vid, pid }: Usb): { board?: string; chip?: string; maker?: string } {
  if (vid === 0x2341 || vid === 0x2a03) return { maker: 'Arduino', ...(ARDUINO[pid] && { board: ARDUINO[pid] }) };
  // The port that is part of the chip, and not one that somebody soldered next to it.
  if (vid === 0x303a) return { maker: 'Espressif', chip: 'ESP32' };
  if (vid === 0x2e8a) return { maker: 'Raspberry Pi', chip: 'RP2' };
  if (vid === 0x0d28) return { maker: 'micro:bit', chip: 'nRF5' };
  return {};
}

/** Whether the board on the desk can be the one on this port. Undefined: the port does not say enough. */
export function fitsPort(usb: Usb, id: string, chip: string): boolean | undefined {
  const said = saidBy(usb);
  const way = wayOf(id, chip);
  if (said.board) {
    const there = AVR_BOARDS[said.board];
    // A board that was built after an Uno often says that it is one.
    return said.board === id || (!!there && way.kind === 'avr' && way.board.chip === there.chip) || (said.board === 'arduino/nano-esp32' && way.kind === 'esp' && way.chip === 'ESP32-S3');
  }
  if (said.chip === 'ESP32') return way.kind === 'esp' && !['ESP32', 'ESP8266', 'ESP32-C2'].includes(way.chip);
  if (said.chip === 'RP2') return way.kind === 'drive' && way.chip.startsWith('RP2');
  if (said.chip === 'nRF5') return way.kind === 'drive' && way.takes === '.hex';
  return undefined;
}

/** Whether the chip itself is behind a port, which then starts it again in its own way. */
export const espPort = (usb: Usb | undefined): 'chip' | 'bridge' | 'unknown' => (!usb?.vid ? 'unknown' : usb.vid === 0x303a || (usb.vid === 0x2341 && usb.pid === 0x0070) ? 'chip' : 'bridge');

/** Texts in a program that a person can read: messages, names. Only what stands there, nothing is guessed. */
export function readable(image: Uint8Array, shortest = 6, most = 60): string[] {
  const out: string[] = [];
  let now = '';
  for (let i = 0; i <= image.length && out.length < most; i++) {
    const b = image[i];
    if (b !== undefined && b >= 32 && b < 127) now += String.fromCharCode(b);
    else {
      // A text ends with a zero or a new line. Machine code that only looks like letters does not.
      if (now.length >= shortest && (b === 0 || b === 10 || b === 13) && /[A-Za-z]{3}/.test(now) && !out.includes(now)) out.push(now.trim());
      now = '';
    }
  }
  return out;
}
