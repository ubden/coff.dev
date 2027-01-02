import type { Text } from '@coff/catalog';

export const t = (tr: string, en: string): Text => ({ tr, en });

/** What can go wrong between this computer and a board. */
export type TroubleKind =
  /** The person pressed stop. */
  | 'stopped'
  /** The cable is out, or the board left the computer. */
  | 'gone'
  /** Nothing came back at all. */
  | 'silent'
  /** Something came back, but the part of the board that takes programs did not answer. */
  | 'asleep'
  /** It is not the chip that the program is made for. */
  | 'chip'
  /** The file cannot be used. */
  | 'file'
  /** It does not fit. */
  | 'room'
  /** The board said no. */
  | 'refused'
  /** What lies on the board is not what was sent. */
  | 'differs'
  /** Coff.dev cannot do this with this board. */
  | 'unable'
  /** The program on the board ended with an error. */
  | 'program';

/** Says what went wrong and what one can do about it. */
export class BoardTrouble extends Error {
  readonly kind: TroubleKind;
  readonly text: Text;
  readonly todo: Text | undefined;
  /** What the board said itself, word for word. */
  readonly said: string | undefined;
  /** Something had been written already. The board has no whole program now. */
  half = false;

  constructor(kind: TroubleKind, text: Text, todo?: Text, said?: string) {
    super(text.en);
    this.name = 'BoardTrouble';
    [this.kind, this.text, this.todo, this.said] = [kind, text, todo, said];
  }
}

export const stopped = (): BoardTrouble => new BoardTrouble('stopped', t('Durdurdun.', 'You stopped it.'));

export const gone = (): BoardTrouble =>
  new BoardTrouble('gone', t('Kartla bağlantı koptu.', 'The connection to the board was lost.'), t('Kabloyu yeniden tak. Gevşek bir kablo ya da uç da bunu yapar. Sonra yeniden dene.', 'Plug the cable in again. A loose cable or plug can cause this too. Then try once more.'));

export const silent = (): BoardTrouble =>
  new BoardTrouble(
    'silent',
    t('Kart yanıt vermedi.', 'The board did not answer.'),
    t(
      'Doğru kartı ve bağlantı noktasını seçtiğine bak. Kabloyu da değiştirip dene: bazı kablolar yalnızca şarj eder, bilgi taşımaz. Kartın 0 ve 1 numaralı pinlerine bir şey bağlıysa çıkar.',
      'Look whether you chose the right board and port. Try another cable too: some cables only charge and carry no data. If something is connected to the pins 0 and 1 of the board, take it off.',
    ),
  );

/** A number in a sentence, written for people: `12,5` or `12.5`. */
export const kilobytes = (bytes: number): Text => {
  if (bytes < 100) return { tr: `${bytes} bayt`, en: bytes === 1 ? '1 byte' : `${bytes} bytes` };
  const n = bytes / 1024;
  const words = n >= 100 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1);
  return { tr: `${words.replace('.', ',')} KB`, en: `${words} KB` };
};
