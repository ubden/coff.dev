import { Device, type Glow } from './device.ts';

/**
 * Lights in rows and columns on a board, such as the 12x8 of the Arduino UNO R4 WiFi. The chip of the board lights one
 * after the other, a hundred times a second all of them, so an eye sees a picture that stands still.
 */
export class BoardMatrix extends Device {
  /** The lights from the top left corner on, row after row. */
  private lit: readonly number[] = [];
  private readonly columns = (this.site.item.drawing.find((s) => s.use === 'light-field') as { cols?: number } | undefined)?.cols ?? 1;
  /** Changes the picture when its time has come. */
  private film: (() => void) | undefined;

  override start(): void {
    this.show([]);
    this.film = undefined;
  }

  show(lit: readonly number[]): void {
    this.lit = lit;
    this.version++;
  }

  /** The library on the board takes the lights, and is asked again and again whether the next picture is due. */
  play(film: () => void): void {
    this.film = film;
  }

  override act(): void {
    this.film?.();
  }

  /** The library holds the pins low. They are let go when the board starts again: then nothing is lit until the program says so. */
  override edge(_pin: string, high: boolean): void {
    if (high) this.start();
  }

  override light(name: string): Glow | undefined {
    const at = /^(\d+),(\d+)$/.exec(name);
    return at ? { level: this.lit[Number(at[1]) * this.columns + Number(at[2])] ? 1 : 0 } : undefined;
  }
}
