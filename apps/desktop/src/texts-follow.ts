import type { Text } from '@coff/catalog';
import { t } from './texts.ts';

export const fill = (text: Text, word: string): Text => ({ tr: text.tr.replace('{}', () => word), en: text.en.replace('{}', () => word) });

/** The few words around the assistant that stand on other pages. They come with the first page, and all the others only with the page of the assistant. */
export const F = {
  title: t('Yapay zekâ', 'AI assistant'),
  openPage: t('Ayarla', 'Settings'),
  on: t('Açık', 'On'),
  off: t('Kapalı', 'Off'),
  locked: t('Kilitli', 'Locked'),
  unlock: t('Kilidi aç', 'Unlock'),
  privacy: t('Yapay zekâ açık: ona bir şey sorunca yazdıkların ve masandaki devre seçtiğin yere gider.', 'The assistant is on: when you ask it something, what you write and the circuit on your desk go to the place you chose.'),

  // The followed file in the head of the desk
  unfollowNamed: t('{} dosyasını bırak', 'Let the file {} go'),
  mark: t('Masa bu dosyaya bağlı: {}', 'The desk is tied to this file: {}'),
  renewed: t('Dosya değişti, masa yenilendi.', 'The file changed, the desk was renewed.'),
  both: t('Hem masa hem dosya değişti. Hangisi kalsın?', 'Both the desk and the file changed. Which one should stay?'),
  bothText: t('Öteki de kaybolmaz: bir kez geri alınca gelir.', 'The other one is not lost: one undo brings it back.'),
  takeFile: t('Dosyadaki kalsın', 'Keep the file'),
  keepDesk: t('Masadaki kalsın', 'Keep the desk'),
  broken: t('Dosyada şu anda okunabilen bir devre yok. Düzelince masa yenilenir; o zamana kadar dosyaya yazılmaz.', 'There is no readable circuit in the file right now. The desk is renewed when there is one again; until then nothing is written into the file.'),
  gone: t('Dosyaya ulaşılamıyor. Geri gelince izleme sürer. Masandaki devre duruyor.', 'The file cannot be reached. It goes on when the file is back. The circuit on your desk is still there.'),
  unwritten: t('Dosyaya yazılamıyor. Yeniden denenecek. Masandaki devre duruyor.', 'The file cannot be written. It is tried again. The circuit on your desk is still there.'),
};
