import { t } from './texts.ts';

/** Words for the keys of the keyboard that press buttons in the drawing. */
export const T = {
  title: t('Klavye tuşları', 'Keys of the keyboard'),
  hint: t('Elektrik açıkken bu tuş düğmeye basar.', 'While the power is on, this key presses the button.'),
  button: t('Düğme', 'Button'),
  choose: t('Tuş seç', 'Choose a key'),
  waiting: t('Bir tuşa bas…', 'Press a key…'),
  clear: t('Tuşu kaldır', 'Take the key away'),
  printed: t('Üstünde yazan tuşlar', 'The keys printed on it'),
  printedHint: t('1 tuşu klavyedeki 1 olur, A tuşu klavyedeki A.', 'Key 1 becomes the 1 of the keyboard, key A its A.'),
  key: t('Klavyede {}', '{} on the keyboard'),
  space: t('Boşluk', 'Space'),
} as const;
