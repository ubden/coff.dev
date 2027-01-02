import { t } from './texts.ts';

/** Words for the borders of the panels. */
export const P = {
  info: t('Bilgi paneli', 'Panel with the values'),
  hint: t('Çekerek genişlet. Çift tıklayınca ilk hâline döner.', 'Drag to change the size. A double click puts it back.'),
  border: {
    shelf: t('Parça panelinin genişliği', 'Width of the panel with the parts'),
    info: t('Bilgi panelinin genişliği', 'Width of the panel with the values'),
    low: t('Bilgi panelinin yüksekliği', 'Height of the panel with the values'),
  },
} as const;
