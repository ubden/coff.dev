import { t } from './texts.ts';

/** What a line does, in the list behind @ of a program for ESP-IDF, where texts-links-code.ts has no words for it. */
export const IDF_ACTS = {
  measure: t('gerilimi ölç: 0 ile 4095 arası', 'measure the voltage: 0 to 4095'),
  turned: t('ne kadar döndüğünü oku', 'read how far it was turned'),
  zero: t('saymaya sıfırdan başla', 'start counting at zero again'),
  allBlue: t('hepsini mavi yak', 'make all of them blue'),
  bar: t('bir çubuk çiz', 'draw a bar'),
  box: t('kırmızı bir kutu çiz', 'draw a red box'),
  readRegister: t('0x00 adresinden iki bayt oku', 'read two bytes from register 0x00'),
  writeRegister: t('0x00 adresine bir bayt yaz', 'write one byte to register 0x00'),
};
