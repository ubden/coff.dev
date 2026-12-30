import { t } from './texts.ts';

/** Words of the ohmmeter, of the frequencies in a recording and of its files. */
export const O = {
  ohms: t('Direnç', 'Resistance'),
  hint: t('İki pin arasında kaç ohm var, akım geçer mi?', 'How many ohms lie between two pins, and does a current get through?'),
  empty: t('Çizimde bir pine tıkla, kırmızı uç oraya takılsın. Sonra siyah uca ve ikinci pine tıkla.', 'Click a pin in the drawing to put the red lead on it. Then click the black lead and the second pin.'),
  second: t('Bu devrede GND yok. Siyah uca, sonra ikinci pine tıkla.', 'This circuit has no GND. Click the black lead, then the second pin.'),
  joined: t('Bağlı: arada bir tel gibi yol var.', 'Connected: the way between them is like a wire.'),
  resists: t('Akım bu dirençten geçer.', 'A current goes through this resistance.'),
  open: t('Yol yok', 'No way'),
  openText: t('Arada akımın geçebileceği bir yol yok.', 'Nothing between them lets a current through.'),
  opens: t("{} V'ta açılır", 'Opens at {} V'),
  opensText: t('Diyot ve LED gibi: akım yalnız bu yönde, bu gerilimden sonra geçer.', 'Like a diode or an LED: a current only gets through in this direction, from this voltage on.'),
  note: t('Elektrik kapalıymış gibi ölçülür. Gerçek ölçü aletinde de önce elektriği kes, yoksa sonuç yanlış çıkar ve alet bozulabilir. Çiplerin içi sayılmaz.', 'Measured as if the power were off. With a real meter switch it off first too, or the number is wrong and the meter may break. The inside of chips does not count.'),
  rms: t('etkin {} V', '{} V RMS'),
  spectrum: t('Tayf', 'Spectrum'),
  spectrumHint: t('Bu sinyal hangi frekanslardan oluşuyor?', 'Which frequencies is this signal made of?'),
  spectrumChart: t('Sinyaldeki frekanslar', 'The frequencies in the signal'),
  distortion: t('Bozulma (THD) {}', 'Distortion (THD) {}'),
  distortionHint: t('Dalganın ne kadarı düzgün bir sinüs değil? Sinüste %0, kare dalgada %48.', 'How much of the wave is not a pure sine? A sine has 0%, a square wave 48%.'),
  steady: t('Sabit gerilim, frekansı yok', 'Steady, without a frequency'),
  csv: t('Ekrandakini tablo olarak indir (CSV)', 'Save what is on the screen as a table (CSV)'),
  vcd: t('Ekrandakini kayıt dosyası olarak indir (VCD; PulseView ve GTKWave açar)', 'Save what is on the screen as a recording (VCD, for PulseView and GTKWave)'),
} as const;
