import type { Functions } from '../library.ts';
import type { Machine } from '../machine.ts';

/** So many pauses between drawing fit into no single picture, even when slow sensors are read in between. */
const PAUSES = 8;

/** Remembers that something was drawn but never sent to the display: the line for that is easy to forget. */
export class Draft {
  private readonly line: string;
  private last: number | undefined;
  private pauses = 0;
  private sent = false;

  constructor(line: string) {
    this.line = line;
  }

  done(): void {
    this.sent = true;
  }

  drawn(m: Machine): void {
    if (this.sent) return;
    if (this.last !== undefined && m.time - this.last > 50_000) this.pauses++;
    this.last = m.time;
    if (this.pauses >= PAUSES)
      m.world.note('draft', `Ekranda bir şey değişmiyor, çünkü çizilenler yalnız kartın belleğinde duruyor. Çizim satırlarından sonra ${this.line}; yaz.`, `Nothing changes on the display because what was drawn only stands in the memory of the board. Write ${this.line}; after the lines that draw.`);
  }
}

/** The functions that draw, each one with a look at whether the picture was ever sent. */
export const drafts = <T>(draftOf: (self: T) => Draft, functions: Functions): Functions =>
  Object.fromEntries(
    Object.entries(functions).map(([signature, run]) => [
      signature,
      !/\b(print|write|draw|fill)\w*\(/.test(signature)
        ? run
        : (m: Machine, self: never, ...values: never[]) => {
            draftOf(self).drawn(m);
            return run(m, self, ...values);
          },
    ]),
  );
