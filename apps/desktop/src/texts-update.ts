import { t } from './texts.ts';

/** Words for new versions of the installed program. `{}` is the version, or a part of a hundred. */
export const UPDATE = {
  title: t('Güncellemeler', 'Updates'),
  waiting: t('Güncelle', 'Update'),
  browser: t('Bu sayfa tarayıcıda açık. Kurulan program kendini günceller.', 'This page runs in a browser. The installed program updates itself.'),
  store: t('Bu programı Microsoft Store günceller.', 'The Microsoft Store updates this program.'),
  check: t('Güncellemeleri denetle', 'Check for updates'),
  checking: t('Denetleniyor...', 'Checking...'),
  newest: t('En yeni sürümü kullanıyorsun.', 'You have the newest version.'),
  found: t('{} sürümü çıktı.', 'Version {} is out.'),
  fetch: t('İndir', 'Download'),
  fetching: t('{} sürümü iniyor...', 'Version {} is on its way...'),
  ready: t('{} sürümü indi. Program kapanıp yeniden açılır, projen olduğu gibi geri gelir.', 'Version {} is here. The program closes and opens again, and your project comes back as it was.'),
  install: t('Güncelle ve yeniden aç', 'Update and reopen'),
  installing: t('{} sürümü kuruluyor. Program birazdan yeniden açılacak.', 'Installing version {}. The program opens again in a moment.'),
  again: t('Yeniden dene', 'Try again'),
  'no-answer': t('Yeni sürüm sorulamadı. İnternet bağlantını denetle; program internetsiz de çalışır.', 'Could not ask for a new version. Check your connection to the internet; the program works without it too.'),
  'no-file': t('{} sürümü indirilemedi. İnternet bağlantını denetle.', 'Version {} did not arrive. Check your connection to the internet.'),
  'not-installed': t('{} sürümü kurulamadı. Eski sürüm çalışmaya devam ediyor. Yine olursa coff.dev adresinden indir.', 'Version {} was not installed. The old version goes on working. If it happens again, download it from coff.dev.'),
  auto: t('Yeni sürümleri kendiliğinden indir', 'Download new versions by itself'),
  autoText: t('GitHub’a yalnız yeni sürüm olup olmadığı sorulur. Kurmadan önce de sana sorulur.', 'It only asks GitHub whether there is a new version. It asks you before it installs.'),
  preview: t('Önizleme sürümlerini de al', 'Take previews too'),
  previewText: t('Yenilikler erken gelir, hataları da olabilir.', 'New things come early, and may still have faults.'),
  news: t('Yenilikler', 'What is new'),
  updated: t('Coff.dev artık {} sürümünde.', 'Coff.dev is now at version {}.'),
};
