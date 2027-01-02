import type { Item } from '@coff/catalog';
import { boardOf, clockOf, planOf, portOf } from '@coff/sketch';

/** First programs in assembly. They assemble in the Arduino IDE as well, as a .S file next to an empty sketch. */

const both = (write: (say: (tr: string, en: string) => string) => string) => ({ tr: write((tr) => tr), en: write((_, en) => en) });
const head = (say: (tr: string, en: string) => string): string => `; ${say('PORTB gibi adlar in, out ve sbi ile de çalışsın diye:', 'So that names such as PORTB work with in, out and sbi:')}
#define __SFR_OFFSET 0
#include <avr/io.h>

.global main
main:
`;

export const STARTER_ASSEMBLY = both(
  (say) => `${head(say)}    ; ${say('Buradaki komutlar bir kez çalışır.', 'These instructions run once.')}

loop:
    ; ${say('Buradakiler durmadan tekrarlanır.', 'These run again and again.')}
    rjmp loop
`,
);

/** Blinks the light on the board itself. Undefined for a board without one. */
export function blinkAssembly(item: Item): { tr: string; en: string } | undefined {
  const board = boardOf(item);
  const light = board?.names['LED_BUILTIN'];
  const plan = board && planOf(board.chip.model);
  const port = board && light !== undefined ? portOf(board, light) : undefined;
  const [letter, bit] = [port?.[1], port?.[2]];
  // Only the first registers can be changed bit by bit.
  if (!plan || !letter || !plan.registers.some((r) => r.name === `PORT${letter}` && r.at < 0x40)) return undefined;
  // Each turn of the small loop takes 5 cycles.
  const turns = Math.round(clockOf(board) / 2 / 5);
  return both(
    (say) => `${head(say)}    sbi DDR${letter}, ${bit}          ; ${say('ışığın pini çıkış olsun', 'the pin of the light is an output')}

loop:
    sbi PIN${letter}, ${bit}          ; ${say('yanıksa söner, sönükse yanar', 'on becomes off, off becomes on')}
    rcall pause
    rjmp loop

pause:                   ; ${say('yarım saniye bekler', 'waits for half a second')}
    ldi r18, lo8(${turns})
    ldi r19, hi8(${turns})
    ldi r20, hh8(${turns})
wait:
    subi r18, 1          ; ${say('üç yazmaç birlikte tek bir sayıdır', 'the three registers together are one number')}
    sbci r19, 0
    sbci r20, 0
    brne wait            ; ${say('bir tur 5 saat vuruşu sürer', 'one turn takes 5 clock cycles')}
    ret
`,
  );
}
