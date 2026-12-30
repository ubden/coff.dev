import { t } from './texts.ts';

/** Words of the phone that talks over Bluetooth. */
export const TALK = {
  title: t('Telefon: Bluetooth', 'Phone: Bluetooth'),
  connect: t('Bağlan', 'Connect'),
  leave: t('Bağlantıyı kes', 'Disconnect'),
  said: t('Telefonla konuşma', 'Words to and from the phone'),
  nothing: t('Henüz bir şey yazılmadı. Aşağıdan bir harf gönder.', 'Nothing was written yet. Send a letter below.'),
  mine: t('Telefon:', 'Phone:'),
  words: t('Telefondan yaz', 'Write on the phone'),
  send: t('Gönder', 'Send'),
  end: t('Yazının sonuna ekle', 'Add to the end'),
  endNone: t('hiçbir şey', 'nothing'),
  endLine: t('yeni satır (\\n)', 'new line (\\n)'),
  endBoth: t('satır başı ve yeni satır (\\r\\n)', 'carriage return and new line (\\r\\n)'),
  quick: t('Hızlı düğmeler', 'Quick buttons'),
  change: t('Düğmeleri değiştir', 'Change the buttons'),
  done: t('Tamam', 'Done'),
  button: t('Düğme', 'Button'),
  hint: t('Her düğme bir harf ya da kelime gönderir. Boş bıraktığın düğme görünmez.', 'Each button sends one letter or word. A button that you leave empty is hidden.'),
};
