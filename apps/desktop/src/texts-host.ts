import { t } from './texts.ts';

/** Words of a window inside of a code editor. */
export const HOST = {
  noCircuit: t('Bu dosyada okunabilen bir devre yok. Düzelince masaya gelir; o zamana kadar burada çizilen dosyaya yazılmaz.', 'There is no readable circuit in this file. It comes onto the desk when there is one; until then nothing that you draw here goes into the file.'),
  lost: t('Devrenin aradığı program yerinde değil ya da okunamıyor: {}. Dosya gelene kadar hiçbir şey yazılmaz.', 'A program of the circuit is not in its place or cannot be read: {}. Nothing is written until the file is there.'),
  astray: t('Bu devre {} dosyasında değil.', 'This circuit is not the one in {}.'),
  into: t('Dosyaya koy', 'Put it into the file'),
  back: t('Dosyadakine dön', 'Back to the file'),
};
