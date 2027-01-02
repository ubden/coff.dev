import { t } from './texts.ts';

/** Words of the serial monitor about lines, their speed and their end. */
export const S = {
  line: t('Hangi seri hat?', 'Which serial line?'),
  usb: t('USB', 'USB'),
  /** On a Raspberry Pi. */
  terminal: t('Terminal', 'Terminal'),
  break: t('Programı durdurur, klavyedeki Ctrl+C gibi', 'Stops the program, like Ctrl+C on a keyboard'),
  breakPython: t('Programı durdurur ve kart senden Python satırı bekler. Ctrl+D programı baştan başlatır.', 'Stops the program, and the board waits for a line of Python. Ctrl+D starts the program again.'),
  prompt: t('Python satırı yaz, Enter ile çalıştır, Tab ile tamamla', 'Write a line of Python, run it with Enter, complete it with Tab'),
  silent: t('Bu hatta henüz bir şey gönderilmedi.', 'Nothing was sent over this line yet.'),
  between: t('{pin} pininden çıkanlar, {baud} baud. Dinleyen: {to}.', 'What leaves pin {pin} at {baud} baud. {to} listens.'),
  alone: t('{pin} pininden çıkanlar, {baud} baud. Dinleyen yok.', 'What leaves pin {pin} at {baud} baud. Nobody listens.'),
  watch: t('Buradan yalnız izlersin.', 'You can only watch here.'),
  /** Nobody else sends to the board on this line. */
  into: t('Yazdığın satır {into} pinine girer.', 'What you write goes into pin {into}.'),
  end: t('Gönderdiğin satırın sonuna eklenen', 'Added to the end of a line that you send'),
  none: t('Ek yok', 'No end'),
  speed: t('Seri ekranın hızı. İlk seçenek programdaki hızdır.', 'Speed of the serial monitor. The first choice is the one of the program.'),
  follow: t('{} baud', '{} baud'),
  apart: t('Program {program} baud ile konuşuyor, seri ekran {window} baud ile dinliyor. Bu yüzden harfler bozuk. İkisini aynı yap.', 'The program talks at {program} baud, the serial monitor listens at {window} baud. That is why the letters are wrong. Make both the same.'),
} as const;
