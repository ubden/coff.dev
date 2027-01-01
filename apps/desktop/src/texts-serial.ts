import { t } from './texts.ts';

/** Words of the serial monitor about lines, their speed and their end. */
export const S = {
  line: t('Hangi seri hat?', 'Which serial line?'),
  usb: t('USB', 'USB'),
  /** On a Raspberry Pi. */
  terminal: t('Terminal', 'Terminal'),
  break: t('Programı durdurur, klavyedeki Ctrl+C gibi', 'Stops the program, like Ctrl+C on a keyboard'),
  silent: t('Bu hatta henüz bir şey gönderilmedi.', 'Nothing was sent over this line yet.'),
  between: t('{pin} pininden {to} kartına, {baud} baud hızıyla giden baytlar. Yalnız izlersin; bu hatta kart yazar.', 'The bytes that go from pin {pin} to {to} at {baud} baud. You only watch; the board writes on this line.'),
  end: t('Gönderdiğin satırın sonuna eklenen', 'Added to the end of a line that you send'),
  none: t('Ek yok', 'No end'),
  speed: t('Seri ekranın hızı. İlk seçenek programdaki hızdır.', 'Speed of the serial monitor. The first choice is the one of the program.'),
  follow: t('{} baud', '{} baud'),
  apart: t('Program {program} baud ile konuşuyor, seri ekran {window} baud ile dinliyor. Bu yüzden harfler bozuk. İkisini aynı yap.', 'The program talks at {program} baud, the serial monitor listens at {window} baud. That is why the letters are wrong. Make both the same.'),
} as const;
