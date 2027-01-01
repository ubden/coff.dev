import type { Fault } from '@coff/sketch';
import { t } from './texts.ts';

/** Words of the phone that uses Bluetooth LE. {…} is put in by the app. */
export const BLE = {
  title: t('Telefon: Bluetooth LE', 'Phone: Bluetooth LE'),
  near: t('Yakındaki cihazlar', 'Devices nearby'),
  looking: t('aranıyor…', 'looking…'),
  noName: t('adı yok', 'no name'),
  nobody: t('Telefon hiçbir cihaz duymuyor. Program yayını başlatınca kart burada görünür.', 'The phone hears no device. A board appears here once its program calls out.'),
  only: t('yalnız yayın', 'only calls out'),
  beacon: t('iBeacon {major} / {minor}', 'iBeacon {major} / {minor}'),
  strength: t('Sinyal {dbm} dBm', 'Signal {dbm} dBm'),
  connect: t('Bağlan: {name}', 'Connect to {name}'),
  calling: t('{name} cihazına bağlanıyor…', 'Connecting to {name}…'),
  asking: t('Servisler soruluyor…', 'Asking for the services…'),
  cancel: t('Vazgeç', 'Cancel'),
  connected: t('bağlı', 'connected'),
  leave: t('Bağlantıyı kes', 'Disconnect'),

  terminal: t('Terminal', 'Terminal'),
  values: t('Değerler', 'Values'),
  view: t('Görünüm', 'View'),
  always: t('Her cihazda olanlar', 'What every device has'),
  service: t('Servis', 'Service'),
  value: t('Değer', 'Value'),
  read: t('Oku', 'Read'),
  hear: t('Dinle', 'Listen'),
  write: t('Yaz', 'Write'),
  empty: t('boş', 'empty'),
  times: t('{n} kez geldi', 'came {n} times'),
  how: t('Nasıl yazılacak', 'How to write it'),
  text: t('metin', 'text'),
  number: t('sayı', 'number'),
  hex: t('hex', 'hex'),
  goes: t('Giden baytlar: {hex}', 'Bytes that go: {hex}'),
  asText: t('Metin olarak gider: {hex}. Sayı göndermek için "sayı" seç.', 'It goes as text: {hex}. Choose "number" to send a number.'),
  orElse: t('ya da {what}', 'or {what}'),
  badNumber: t('Buraya tam sayı yaz, örneğin 1 ya da 255.', 'Write a whole number here, for example 1 or 255.'),
  badHex: t('Buraya iki haneli baytlar yaz, örneğin 01 FF.', 'Write bytes with two digits each here, for example 01 FF.'),

  said: t('Kartla konuşma', 'Words to and from the board'),
  nothing: t('Henüz bir şey yazılmadı. Aşağıdan bir yazı gönder.', 'Nothing was written yet. Send some words below.'),
  mine: t('Telefon:', 'Phone:'),
  words: t('Telefondan yaz', 'Write on the phone'),
  send: t('Gönder', 'Send'),
  end: t('Sonuna yeni satır (\\n) ekle', 'Add a new line (\\n) to the end'),

  away: t('Telefonun uzaklığı', 'Distance of the phone'),
  calls: t('Telefon da yayın yapsın (adı: Phone)', 'The phone calls out too (its name: Phone)'),
  paused: t('Devrenin zamanı duruyor. Telefon bekliyor.', 'The time of the circuit stands still. The phone is waiting.'),
};

/** What went wrong, and what helps. */
export const BLE_FAULTS: Record<Fault, ReturnType<typeof t>> = {
  missing: t('Cihaz cevap vermedi. Yayını durmuş ya da başka biri ona bağlanmış olabilir.', 'The device did not answer. It may have stopped calling out, or somebody else is connected to it.'),
  left: t('Kart bağlantıyı kesti.', 'The board ended the connection.'),
  vanished: t('Bağlantı koptu: karttan ses gelmiyor. Program yeniden başlamış ya da güç kesilmiş olabilir.', 'The connection broke: nothing comes from the board any more. Its program may have started again, or its power is gone.'),
  unanswered: t('Kart 30 saniye cevap vermedi, bağlantı kapandı.', 'The board gave no answer for 30 seconds, so the connection was closed.'),
  read: t('Bu değer okunamaz. Programda okuma izni (READ) yok.', 'This value cannot be read. The program gives no right to read it (READ).'),
  write: t('Bu değere yazılamaz. Programda yazma izni (WRITE) yok.', 'Nothing can be written there. The program gives no right to write (WRITE).'),
  long: t('Yazı bu değere sığmıyor.', 'This is too long for the value.'),
  asking: t('Telefon bu değeri dinleyemez, çünkü 2902 tanımlayıcısı yok. Programa şunu ekle: addDescriptor(new BLE2902());', 'The phone cannot listen to this value because it has no descriptor 2902. Add this to the program: addDescriptor(new BLE2902());'),
  full: t('Çok hızlı yazdın, bir değer kayboldu. Biraz bekle.', 'That was too fast and one value got lost. Wait a moment.'),
  other: t('Kart bunu kabul etmedi.', 'The board did not accept this.'),
};
