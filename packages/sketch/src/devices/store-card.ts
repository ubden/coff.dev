import { Device } from './device.ts';
import { Disk } from './store-files.ts';

/** Bytes of a memory card of 8 GB as makers count them, which is the size of the example in this module. */
export const CARD_BYTES = 8_000_000_000;

/** A module with a memory card. The SD library works with its files, not with its raw blocks. */
export class SdCard extends Device {
  /** FAT32 with blocks of 4096 bytes, as computers format a card of this size. */
  files = new Disk({ room: CARD_BYTES, block: 4096, taken: 1, caseless: true, longest: 255 });
  private command: number[] = [];
  private answer: number[] = [];

  override start(): void {
    this.command = [];
    this.answer = [];
  }
  override edge(pin: string, high: boolean): void {
    if (pin === this.job('select') && high) this.start();
  }

  /** The card says hello to the first command, which every library sends to find it. It does not know the others. */
  override swap(byte: number): number {
    if (this.command.length || (byte & 0xc0) === 0x40) {
      this.command.push(byte);
      if (this.command.length === 6) {
        const hello = this.command[0] === 0x40;
        this.command = [];
        // 1: it waits. 5: it waits and does not know this command.
        this.answer = [255, hello ? 1 : 5];
        if (!hello) this.advice = { tr: 'Bu hafıza kartı burada yalnız SD kütüphanesiyle çalışır: #include <SD.h>. Kendi SPI komutlarınla yalnız gerçek kart çalışır.', en: 'Here this memory card works only with the SD library: #include <SD.h>. SPI commands of your own work only with a real card.' };
      }
      return 255;
    }
    return this.answer.shift() ?? 255;
  }
}
