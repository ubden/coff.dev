import type { Text } from '@coff/catalog';
import { t } from './texts.ts';

/** A sentence with a number in it. Only English has another form for one. */
export const counted = (n: number, [one, many]: readonly [Text, Text]): Text => {
  const words = n === 1 ? one : many;
  return t(words.tr.replace('{}', String(n)), words.en.replace('{}', String(n)));
};
export const forms = (tr: string, one: string, many: string): readonly [Text, Text] => [t(tr, one), t(tr, many)];

/** Words for projects that come in from other places and go out to them. */
export const SHARE = {
  // From an address
  fromAddress: t('Adresten aç', 'Open from an address'),
  addressTitle: t('Bir adresteki projeyi aç', 'Open a project from an address'),
  asked: t('Tıkladığın bağlantı burada bir proje açmak istiyor.', 'The link that you clicked wants to open a project here.'),
  address: t('Projenin adresi', 'Address of the project'),
  addressHint: t('.coff, .json ya da .zip dosyasının adresi. GitHub ve Gist sayfalarının adresleri de olur.', 'The address of a .coff, .json or .zip file. Addresses of pages on GitHub and Gist work too.'),
  look: t('Projeye bak', 'Look at the project'),
  looking: t('Getiriliyor', 'Loading'),
  stop: t('Dur', 'Stop'),
  comesFrom: t('Geldiği yer', 'Comes from'),
  safe: t('Programlar yalnız buradaki benzetimde çalışır, bilgisayarındaki dosyalara ulaşamaz.', 'Its programs run only in the simulation here. They cannot reach the files on your computer.'),
  openIt: t('Masada aç', 'Open on the desk'),
  leave: t('Vazgeç', 'Cancel'),
  partsIn: forms('{} parça', '{} part', '{} parts'),
  wiresIn: forms('{} kablo', '{} wire', '{} wires'),
  programsIn: forms('{} program', '{} program', '{} programs'),
  noAddress: t('Bu bir adres değil. Örnek: https://github.com/…/lamba.coff', 'This is no address. An example: https://github.com/…/lamp.coff'),
  onlyHttps: t('Yalnız https ile başlayan adresler açılır.', 'Only addresses that begin with https can be opened.'),
  notPublic: t('Bu adres internette değil, bir ev ya da okul ağının içinde. Dosyayı indirip "Dosya aç" ile açabilirsin.', 'This address is not on the internet but inside of a network at home or at school. Save the file and open it with "Open a file".'),
  noPassword: t('Adresin içinde kullanıcı adı ya da parola var. Onlar olmadan yaz.', 'There is a user name or a password in this address. Write it without them.'),
  noFile: t('Bu adres bir dosyaya gitmiyor. GitHub sayfasında .coff, diagram.json ya da .zip dosyasını aç ve onun adresini kopyala.', 'This address does not lead to a file. On the page of GitHub open the .coff, diagram.json or .zip file and copy its address.'),
  wokwiPage: t('Wokwi sayfasındaki proje buradan alınamıyor. Orada projeyi .zip olarak indir, sonra "Dosya aç" ile aç.', 'A project on the page of Wokwi cannot be taken from here. Download it there as a .zip file, then open it with "Open a file".'),
  noAnswer: t('Bu adresten dosya alınamadı. İnternet bağlantına bak. Bazı siteler dosyalarını başka sayfalara vermez: o zaman dosyayı indirip "Dosya aç" ile aç.', 'The file could not be taken from this address. Check your internet connection. Some sites do not give their files to other pages: then save the file and open it with "Open a file".'),
  notThere: t('Bu adreste dosya yok. Adres yanlış ya da dosya herkese açık değil.', 'There is no file at this address. It is wrong, or the file is not public.'),
  refused: t('Site dosyayı şimdi vermiyor. Biraz sonra yeniden dene ya da dosyayı indirip aç.', 'The site does not give the file out right now. Try again later, or save the file and open it.'),
  tooSlow: t('Dosya 20 saniyede gelmedi, beklemeyi bıraktım.', 'The file did not arrive within 20 seconds, so the waiting is over.'),
  empty: t('Bu Wokwi projesinde hiç parça yok. Önce Wokwi sayfasında parça ekle, sonra yeniden aç.', 'There are no parts in this Wokwi project. Add some at Wokwi first, then open it again.'),
  tooBig: t('Bu proje çok büyük. En çok 24 MB olabilir, içindeki her dosya 8 MB, devre de 10.000 parça.', 'This project is too big. It can have up to 24 MB, each file in it up to 8 MB, and the circuit up to 10,000 parts.'),
  noProject: t('Bu adresteki dosya bir Coff.dev ya da Wokwi projesi değil ya da bozuk.', 'The file at this address is no project of Coff.dev or Wokwi, or it is damaged.'),
  apart: t('Bu devrenin programları kendi dosyalarında duruyor ve gelmedi. Bütün klasörü .zip yapıp aç.', 'The programs of this circuit are in files of their own and did not come along. Pack the whole folder into a .zip file and open that.'),

  // What came along from Wokwi
  broughtTitle: t('Wokwi projesi açıldı', 'The Wokwi project is open'),
  opened: t('Wokwi devresi açıldı, her şey geldi.', 'The Wokwi circuit is open, and all of it came along.'),
  unknown: t('Burada olmayan parçalar', 'Parts that do not exist here'),
  /** When every part is there, and only a pin is not. */
  leftOut: t('Bağlanamayan kablolar', 'Wires that were left out'),
  lostPin: forms('{} kablonun ucundaki pin burada yok, o yüzden bağlanamadı.', '{} wire goes to a pin that does not exist here.', '{} wires go to pins that do not exist here.'),
  lost: forms('{} kablo bağlanamadı, çünkü bir ucu böyle bir parçada ya da pinde.', '{} wire was left out, because one end is on such a part or pin.', '{} wires were left out, because one end is on such a part or pin.'),
  know: t('Bilmen gerekenler', 'Good to know'),
  programs: t('Programlar', 'Programs'),
  libraries: t('Kütüphaneler', 'Libraries'),
  built: t('burada hazır', 'built in here'),
  own: t('projeyle geldi', 'came with the project'),
  missing: t('burada yok', 'not here'),
  silent: t('dahil edilir ama iş yapmaz', 'can be included but does nothing'),
  tests: t('Denemeler', 'Tests'),
  testsText: t('Wokwi senaryoları burada bir denemeye dönüştü.', 'The scenarios of Wokwi became tests here.'),
  tryIt: t('Dene', 'Try it'),
  trying: t('Deneniyor', 'Trying'),
  passed: t('geçti', 'passed'),
  failed: t('geçmedi', 'failed'),
  late: t('Bu deneme bir dakikada bitmedi, durduruldu.', 'This test did not end within a minute and was stopped.'),
  saveTests: t('Klasör ve denemeler', 'Folder with tests'),
  goOn: t('Devreye geç', 'Go to the circuit'),

  // Going out
  saveZip: t('.zip olarak kaydet', 'Save as .zip'),
  folderText: t('Git için bir klasör: devre, programlar kendi dosyalarında, bir deneme ve her değişiklikte onu çalıştıran GitHub iş akışı.', 'A folder for git: the circuit, the programs in files of their own, a test, and a workflow for GitHub that runs it after every change.'),
  toWokwi: t('Wokwi projesi', 'Wokwi project'),
  toWokwiText: t('diagram.json, program ve kütüphane listesi.', 'diagram.json, the program and the list of libraries.'),
  allGoes: t('Bu devredeki her şey orada da var.', 'Everything in this circuit exists there too.'),
  staysBehind: t('Wokwi için bilmen gerekenler', 'Good to know for Wokwi'),
};
