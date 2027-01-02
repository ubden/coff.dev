import { t } from './texts.ts';
import type { BoardState } from './boards-alone.ts';

/** Words about one board by itself, while the others go on. */
export const B = {
  boards: t('Kartlar', 'Boards'),
  alone: t('Yalnız bu kart', 'This board alone'),
  states: {
    on: t('Çalışıyor', 'Running'),
    paused: t('Duraklatıldı', 'Paused'),
    stopped: t('Durduruldu', 'Stopped'),
    over: t('Program bitti', 'The program has ended'),
    wrong: t('Programda hata var', 'The program has a mistake'),
    empty: t('Program yok', 'No program'),
    dark: t('Elektrik almıyor', 'Has no power'),
    unplugged: t('USB kablosu çekili', 'USB cable pulled out'),
  } satisfies Record<BoardState, ReturnType<typeof t>>,
  stop: t('Programı durdur', 'Stop the program'),
  go: t('Programı çalıştır', 'Run the program'),
  pause: t('Duraklat', 'Pause'),
  goOn: t('Sürdür', 'Go on'),
  again: t('Baştan başlat', 'Start again'),
  pull: t('USB kablosunu çek', 'Pull the USB cable out'),
  plug: t('USB kablosunu tak', 'Plug the USB cable in'),
  all: t('Tümünü çalıştır', 'Run all'),
  note: t('Durdurulan kartın pinleri bırakılır, ama kart elektrikte kalır. Öteki kartlar çalışmaya devam eder.', 'A board that is stopped lets go of its pins but keeps its power. The other boards go on.'),
  out: t('USB kablosunu sen çektin. Takınca program baştan başlar.', 'You pulled the USB cable out. The program starts again when it is back in.'),
} as const;
