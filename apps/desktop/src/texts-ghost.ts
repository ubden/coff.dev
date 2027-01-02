import { t } from './texts.ts';

/** Words about the grey text that a model writes behind the cursor. */
export const GHOST = {
  title: t('Program yazarken öneri', 'Suggestions while you write a program'),
  text: t('Model, programın devamını imlecin yanına gri yazar. Tab hepsini, {}Sağ ok bir sözcüğü alır, Esc kapatır. Almadığın öneri programa girmez.', 'The model writes on in grey next to the cursor. Tab takes all of it, {}Right one word, Esc closes it. What you do not take never becomes part of the program.'),
  off: t('Kapalı', 'Off'),
  key: t('Alt+Enter ile', 'With Alt+Enter'),
  pause: t('Kendiliğinden', 'By itself'),
  goes: t('Her öneride programın ve devren {} tarafına gider.', 'Each suggestion sends your program and your circuit to {}.'),
  goesPaid: t('Her öneride programın ve devren {} tarafına gider ve ücreti senin hesabından alınır. "Kendiliğinden" seçersen yazmayı her bırakışında gider.', 'Each suggestion sends your program and your circuit to {}, and your account pays for it. With "By itself" that happens each time you stop writing.'),
  stays: t('Model bu bilgisayarda çalışıyor, hiçbir şey dışarı gitmez.', 'The model runs on this computer, nothing leaves it.'),
  there: t('Öneri, Tab ile al', 'Suggestion, take it with Tab'),
  take: t('Tab ya da tıklama ile al, Esc ile kapat', 'Take it with Tab or a click, close it with Esc'),
  failed: t('Model yanıt vermedi.', 'The model did not answer.'),
  nothing: t('Burada eksik bir şey yok.', 'Nothing is missing here.'),
  menu: t('Buradan devam et', 'Write on from here'),
  needs: t('Önce Coff.dev içinde yanıt veren bir yapay zekâ yardımcısı aç.', 'First switch on an AI assistant that answers inside Coff.dev.'),
  isOff: t('Öneriler kapalı. Yapay zekâ yardımcısının sayfasından açabilirsin.', 'Suggestions are off. You can switch them on at the page of the AI assistant.'),
} as const;
