import type { Text } from '@coff/catalog';

export const REPORT = {
  title: { tr: 'Bir şey yanlış mı?', en: 'Something wrong?' },
  text: {
    tr: 'GitHub’da bize yaz. Sürümün, sistemin ve son hatalar sayfaya yazılı gelir; göndermeden önce hepsini görürsün. GitHub hesabın yoksa e-posta da olur.',
    en: 'Write to us on GitHub. Your version, your system and the last errors are filled in, and you see all of it before you send it. Without a GitHub account an e-mail is fine too.',
  },
  circuit: {
    tr: 'Devreni de eklersen sorunu biz de görürüz. Dosyayı kaydet, sonra o sayfaya sürükle. Parola gibi görünen yazılar dosyada *** olur, yine de bir göz at.',
    en: 'With your circuit we can see the problem ourselves. Save the file, then drag it onto that page. What looks like a password becomes *** in the file, but have a look yourself too.',
  },
  open: { tr: 'Sorunu yaz', en: 'Write a report' },
  save: { tr: 'Devreyi kaydet', en: 'Save the circuit' },
} satisfies Record<string, Text>;
