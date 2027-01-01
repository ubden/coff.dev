import { Device } from './device.ts';
import { Disk } from './store-files.ts';

/** Bytes of a memory card of 8 GB as makers count them, which is the size of the example in this module. */
export const CARD_BYTES = 8_000_000_000;

/** A module with a memory card. The SD library works with its files, not with its raw blocks. */
export class SdCard extends Device {
  /** FAT32 with blocks of 4096 bytes, as computers format a card of this size. */
  files = new Disk({ room: CARD_BYTES, block: 4096, taken: 1, caseless: true, longest: 255 });
  /** Somebody took the card out of its slot. The files stay on it. */
  get out(): boolean {
    return this.site.sense('cardOut') > 0;
  }
  private command: number[] = [];
  private answer: number[] = [];
  /** It has just got power and waits until a program wakes it up. */
  private idle = true;
  /** The command before said that the next one is of the second list (CMD55). */
  private second = false;

  override start(): void {
    this.idle = true;
    this.rest();
  }
  private rest(): void {
    this.command = [];
    this.answer = [];
  }
  override edge(pin: string, high: boolean): void {
    if (pin === this.job('select') && high) this.rest();
  }

  /**
   * What programs ask a card before they use its files: is it there, which kind is it, how large is it. The blocks with
   * the files themselves are not in here, the libraries take the files as they are.
   */
  override swap(byte: number): number {
    if (this.out) return 255;
    if (this.command.length || (byte & 0xc0) === 0x40) {
      this.command.push(byte);
      if (this.command.length === 6) {
        // An answer comes after one byte of waiting.
        this.answer = [255, ...this.reply(this.command[0]! & 0x3f, this.command[4]!)];
        this.command = [];
      }
      return 255;
    }
    return this.answer.shift() ?? 255;
  }

  /** The numbers are those of the SD Physical Layer Simplified Specification, chapter 7.3. */
  private reply(command: number, low: number): number[] {
    const second = this.second;
    this.second = false;
    if (command === 0) this.idle = true;
    if (second && command === 41) this.idle = false;
    const state = this.idle ? 1 : 0;
    if (second) return command === 41 ? [state] : [state | 4];
    switch (command) {
      case 55:
        this.second = true;
        return [state];
      case 0: case 16: case 59:
        return [state];
      case 12:
        return [255, state];
      case 13:
        return [state, 0];
      // The voltage that fits, and the last byte back.
      case 8:
        return [state, 0, 0, 1, low];
      // Awake, and a card that counts in blocks.
      case 58:
        return [state, this.idle ? 0x40 : 0xc0, 0xff, 0x80, 0];
      // How large it is: blocks of 512 bytes, in thousands (1024).
      case 9: {
        const size = Math.floor(CARD_BYTES / 512 / 1024) - 1;
        return [state, 255, 0xfe, 0x40, 0x0e, 0, 0x32, 0x5b, 0x59, 0, (size >> 16) & 0x3f, (size >> 8) & 255, size & 255, 0x7f, 0x80, 0x0a, 0x40, 0, 1, 255, 255];
      }
      case 10:
        return [state, 255, 0xfe, ...Array.from('\x00CFCOFF \x10\x00\x00\x00\x01\x01\xb1\x01', (c) => c.charCodeAt(0)), 255, 255];
      default:
        this.advice = { tr: 'Bu hafıza kartının blokları tek tek okunmaz, yalnız dosyaları okunur. Arduino\'da #include <SD.h>, MicroPython\'da os.mount(sd, "/sd") yaz.', en: 'The single blocks of this memory card cannot be read here, only its files. Write #include <SD.h> in Arduino, or os.mount(sd, "/sd") in MicroPython.' };
        return [state | 4];
    }
  }

  /** The leg for a line of SD_MMC, which the legs for SPI are at the same time: CMD is MOSI, the first data line is MISO and the last one is CS. */
  lane(line: 'clock' | 'command' | 0 | 1 | 2 | 3): string | undefined {
    const spi = this.ports[0];
    if (line === 1 || line === 2) return this.site.item.pins.find((p) => p.functions?.includes(`SDIO D${line}`) || p.id === `D${line}`)?.id;
    return line === 'clock' ? spi?.clock : line === 'command' ? spi?.hears : line === 0 ? spi?.speaks : spi?.select;
  }
}
