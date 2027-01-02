import type { Text } from '@coff/catalog';
import type { SpiceKind } from '@coff/project';
import { t } from './texts.ts';

/** Words around models that makers publish. */
export const MODELS = {
  make: t('Üretici modeli aç', "Open a maker's model"),
  makeText: t('Üreticiler diyot, transistör ve MOSFET gibi parçaların nasıl davrandığını SPICE modeli denen bir yazıyla yayınlar. Yazıyı buraya yapıştır ya da dosyasını aç. Parça, devrende o yazıya göre çalışır.', 'Makers publish how their diodes, transistors and MOSFETs behave in a text that is called a SPICE model. Paste that text here or open its file. In your circuit the part then works as the text says.'),
  edit: t('Modeli düzenle', 'Edit the model'),
  fromFile: t('Dosyadan aç', 'Open a file'),
  fromFileHint: t('.lib, .mod, .cir, .sub ya da .txt dosyası', 'A .lib, .mod, .cir, .sub or .txt file'),
  example: t('Örnek koy', 'Put in an example'),
  text: t('Modelin yazısı', 'Text of the model'),
  hint: t('.model ya da .subckt ile başlayan satırlar', 'Lines that begin with .model or .subckt'),
  found: t('Bu yazıda {} model var. Birini seç.', 'There are {} models in this text. Choose one.'),
  search: t('Model ara', 'Search the models'),
  more: t('{} model daha var. Aramaya adının bir kısmını yaz.', 'There are {} more. Write a part of its name into the search.'),
  none: t('Bu adda bir model yok.', 'There is no model with this name.'),
  legs: t('Bacakların adları', 'Names of the legs'),
  legsText: t('Devrede bu adları görürsün. Yazıdaki adlar bir şey anlatmıyorsa veri sayfasındakileri yaz.', 'You see these names in the circuit. If those of the text say nothing, write the ones from the data sheet.'),
  leg: t('{}. bacak', 'Leg {}'),
  line: t('Satır {}', 'Line {}'),
  wrong: t('Bu model hesaplanamaz', 'This model cannot be calculated'),
  wrongText: t('Aşağıdaki yerler bilinmiyor ya da yanlış. Yarım anlaşılan bir model yanlış sonuç verirdi, bu yüzden hiç hesaplanmaz.', 'The places below are not known or wrong. A model that is only half understood would give wrong results, so nothing is calculated.'),
  hints: t('Bilmende yarar var', 'Good to know'),
  ready: t('Model hazır', 'The model is ready'),
  readyText: t('Bütün satırlar anlaşıldı.', 'Every line was understood.'),
  put: t('Devreye koy', 'Put into the circuit'),
  save: t('Değişikliği kullan', 'Use the change'),
  cameOff: t('Yeni modelde olmayan bacaklara giden kablolar çıktı: {}. "Geri al" eski hale döndürür.', 'Wires to legs that the new model does not have came off: {}. "Undo" brings them back.'),
  tooBig: t('Bu dosya çok büyük. En çok 5 MB olabilir.', 'This file is too big. 5 MB is the most.'),
  tooLong: t('Bu model tek başına 400 bin harften uzun, bu yüzden bir projeye sığmaz.', 'This model alone is longer than 400 thousand letters, so it does not fit into a project.'),
  noText: t('Bu dosya bir yazı değil. Üreticinin SPICE modelini aç.', 'This file is no text. Open the SPICE model of the maker.'),
  noRoom: t('Bir projede en çok 50 çip ve model olabilir.', 'A project can hold 50 chips and models at most.'),
};

/** What the legs of the known kinds are, in the order of a model. */
export const LEG_JOBS: Partial<Record<SpiceKind, Text[]>> = {
  diode: [t('anot', 'anode'), t('katot', 'cathode')],
  npn: [t('kolektör', 'collector'), t('beyz (base)', 'base'), t('emiter', 'emitter')],
  pnp: [t('kolektör', 'collector'), t('beyz (base)', 'base'), t('emiter', 'emitter')],
  nmos: [t('savak (drain)', 'drain'), t('kapı (gate)', 'gate'), t('kaynak (source)', 'source')],
  pmos: [t('savak (drain)', 'drain'), t('kapı (gate)', 'gate'), t('kaynak (source)', 'source')],
};

/** Values like those in the data sheet of a small fast diode. */
export const EXAMPLE = '* A small fast diode\n.model MYDIODE D(IS=2.5n N=1.75 RS=0.6 BV=100 IBV=5u)\n';
