import { t } from './texts.ts';

/** Words for recordings of a circuit that runs. */
export const FILM = {
  films: t('Kayıtlar', 'Recordings'),
  toggle: t('Kayıt', 'Record'),
  hint: t('Çalışan devreyi kaydet, sonra istediğin anına bak', 'Record the running circuit and look at any moment of it later'),
  start: t('Kayda başla', 'Start recording'),
  end: t('Kaydı bitir', 'Stop recording'),
  now: t('Kaydediliyor', 'Recording'),
  about: t('Işıklar, ekranlar, dönen parçalar, voltajlar ve seri port kaydedilir. Bir kayıt en çok 30 saniye sürer.', 'Lights, displays, moving parts, voltages and the serial port are recorded. A recording takes 30 seconds at most.'),
  kept: t('Kayıtlar bu bilgisayarda kalır, proje başına son 8 tanesi saklanır. Birini "Resim, liste ve yazdırma" penceresinden bir web sayfasına koyabilirsin.', 'Recordings stay on this computer, the last 8 of each project. From the window "Picture, lists and printing" you can put one into a web page.'),
  needsPower: t('Kayda başlayınca güç de açılır.', 'The power comes on when the recording starts.'),
  name: t('Kayıt {}', 'Recording {}'),
  watch: t('İzle', 'Watch'),
  remove: t('Kaydı sil', 'Delete the recording'),
  removed: t('Kayıt silindi.', 'The recording was deleted.'),
  back: t('Bütün kayıtlar', 'All recordings'),
  play: t('Oynat', 'Play'),
  pause: t('Duraklat', 'Pause'),
  moment: t('Kayıttaki an', 'Moment of the recording'),
  values: t('Bu andaki değerler', 'Values at this moment'),
  pickPart: t('Çizimde bir parçaya tıkla, bu andaki değerlerini gör.', 'Click a part in the drawing to see its values at this moment.'),
  noValues: t('Bu parçadan bir değer kaydedilmedi.', 'No value of this part was recorded.'),
  light: t('Işık', 'Light'),
  turned: t('Açı', 'Angle'),
  on: t('açık', 'on'),
  off: t('kapalı', 'off'),
  serial: t('Seri port', 'Serial port'),
  broken: t('Bu kayıt açılamadı.', 'This recording cannot be opened.'),
  seconds: t('sn', 's'),

  // In the window that takes a circuit out
  inPage: t('Sayfaya konacak kayıt', 'Recording for the page'),
  none: t('Kayıt yok', 'No recording'),
  noneYet: t('Devre çalışırken bir kayıt yaparsan sayfada oynatılabilir.', 'Record the running circuit, and the page can play it.'),
};
