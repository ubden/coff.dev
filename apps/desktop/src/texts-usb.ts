import { t } from './texts.ts';

/** Words around the computer that a board writes to as a keyboard or a mouse. */
export const USB = {
  tab: t('Bilgisayar', 'Computer'),
  hint: t('Kartın klavye ve fare olarak bilgisayara yaptıkları', 'What the board does to the computer as a keyboard and mouse'),
  page: t('Kartın bilgisayara yazdıkları', 'What the board writes on the computer'),
  empty: t('Kart henüz bir tuşa basmadı. Gerçek bilgisayarda yazı, o an açık olan pencereye gider.', 'The board has not pressed a key yet. On a real computer the text goes to the window that is open at that moment.'),
  screen: t('Ekran ve fare oku', 'Screen and mouse pointer'),
  at: t('Ok {0}, {1} noktasında.', 'The pointer is at {0}, {1}.'),
  clicks: t('Sol tık: {0}, sağ tık: {1}', 'Left clicks: {0}, right clicks: {1}'),
  wheel: t('Tekerlek: {}', 'Wheel: {}'),
  strokes: t('Kısayollar ve özel tuşlar', 'Shortcuts and special keys'),
  sound: t('Ses', 'Sound'),
  muted: t('kapalı', 'off'),
  playing: t('Müzik çalıyor', 'Music is playing'),
  stopped: t('Müzik duruyor', 'Music has stopped'),
  layout: t('Klavye düzeni', 'Keyboard layout'),
  us: t('İngilizce (ABD)', 'English (US)'),
  tr: t('Türkçe Q', 'Turkish Q'),
  layoutHint: t('Kart harf değil, tuş numarası gönderir. Hangi harfin çıkacağına bilgisayarın klavye düzeni karar verir.', 'The board sends numbers of keys, not letters. The keyboard layout of the computer decides which letter comes out.'),
  clear: t('Sayfayı temizle', 'Clear the page'),
};
