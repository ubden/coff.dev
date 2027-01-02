import type { Text } from '@coff/catalog';
import type { Level, Topic } from '@coff/project';
import type { Brain, Facet, LANGUAGES, Sort, Span } from './find-lessons.ts';
import { t } from './texts.ts';

/** The list of examples and its filters. */
export const EX = {
  filter: t('Filtrele', 'Filter'),
  filters: t('Filtreler', 'Filters'),
  /** Below the filters of a narrow window, where they stand before the list. */
  show: t('{0} örneği göster', 'Show {0} examples'),
  showOne: t('1 örneği göster', 'Show 1 example'),
  clear: t('Hepsini temizle', 'Clear all'),
  /** Read out for the button that takes one filter away. */
  without: t('Filtreyi kaldır', 'Remove the filter'),
  count: t('{0} örnek', '{0} examples'),
  one: t('1 örnek', '1 example'),
  nothing: t('Bu filtrelerin hepsine uyan bir örnek yok.', 'No example fits all of these filters.'),
  nothingTip: t('Birini kaldır ya da hepsini temizle.', 'Take one away or clear them all.'),
  /** When something is typed, too. */
  notFound: t('Aramana uyan bir örnek yok.', 'No example fits your search.'),
  notFoundTip: t('Başka bir kelime dene ya da hepsini temizle.', 'Try another word or clear everything.'),
  sort: t('Sıralama', 'Sort by'),
  per: t('Sayfada', 'Per page'),
  pages: t('Sayfalar', 'Pages'),
  page: t('Sayfa {0}', 'Page {0}'),
  first: t('İlk sayfa', 'First page'),
  previous: t('Önceki sayfa', 'Previous page'),
  next: t('Sonraki sayfa', 'Next page'),
  last: t('Son sayfa', 'Last page'),
  findPart: t('Parça ya da kart yaz', 'Type a part or a board'),
  noPart: t('Örneklerde böyle bir parça yok.', 'No example uses such a part.'),
  /** On the page of a part. */
  usedIn: t('Bu parçayla {0} örnek var', '{0} examples use this part'),
  usedInOne: t('Bu parçayla 1 örnek var', '1 example uses this part'),
};

export const FACET: Record<Facet, Text> = {
  topic: t('Konu', 'Subject'),
  level: t('Düzey', 'Level'),
  board: t('Kart', 'Board'),
  language: t('Program dili', 'Program language'),
  time: t('Süre', 'Time'),
  robot: t('3D', '3D'),
  part: t('Parça', 'Part'),
};

export const TOPIC: Record<Topic, Text> = {
  light: t('Işık', 'Light'),
  sound: t('Ses', 'Sound'),
  displays: t('Ekranlar', 'Displays'),
  sensors: t('Sensörler', 'Sensors'),
  motors: t('Motorlar ve makineler', 'Motors and machines'),
  robots: t('Robotlar', 'Robots'),
  wireless: t('WiFi ve radyo', 'WiFi and radio'),
  power: t('Güç, programsız devre', 'Power, no program'),
};

export const LEVEL: Record<Level, Text> = {
  first: t('İlk adımlar', 'First steps'),
  middle: t('Orta', 'Middle'),
  advanced: t('İleri', 'Advanced'),
};

export const BRAIN: Record<Brain, Text> = {
  none: t('Kartsız', 'No board'),
  avr: t('Arduino Uno ve Nano', 'Arduino Uno and Nano'),
  esp: t('ESP32', 'ESP32'),
  pico: t('Raspberry Pi Pico', 'Raspberry Pi Pico'),
  pi: t('Raspberry Pi (Linux)', 'Raspberry Pi (Linux)'),
  other: t('Öbür kartlar', 'Other boards'),
};

export const LANGUAGE: Record<(typeof LANGUAGES)[number], Text> = {
  arduino: t('Arduino (C++)', 'Arduino (C++)'),
  python: t('Python', 'Python'),
  assembly: t('Assembly', 'Assembly'),
};

export const SPAN: Record<Span, Text> = {
  short: t('En çok yarım saat', 'Up to half an hour'),
  hour: t('Yarım saatten bir saate', 'Half an hour to an hour'),
  long: t('Bir saatten uzun', 'More than an hour'),
};

export const MOVES = { yes: t('3D robotu var', 'Has a 3D robot') };

/** The names of all choices. A part has its name from the catalogue. */
export const CHOICE = { topic: TOPIC, level: LEVEL, board: BRAIN, language: LANGUAGE, time: SPAN, robot: MOVES } satisfies Partial<Record<Facet, Record<string, Text>>>;

export const SORT: Record<Sort, Text> = {
  order: t('Önerilen sıra', 'Suggested order'),
  new: t('En yeni', 'Newest first'),
  short: t('En kısa', 'Shortest first'),
  name: t('Ada göre', 'By name'),
};
