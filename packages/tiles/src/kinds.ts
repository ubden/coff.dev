import { CHIP } from './kinds-chip.ts';
import { CONTROL } from './kinds-control.ts';
import { DATA, GENERAL } from './kinds-data.ts';
import { NET } from './kinds-net.ts';
import { OBJECTS } from './kinds-objects.ts';
import { PINS } from './kinds-pins.ts';
import { SCREENS } from './kinds-screens.ts';
import { STORE } from './kinds-store.ts';
import { MAKING } from './kinds-things.ts';
import { SAME, WORDS } from './kinds-words.ts';
import { onPi, PYTHON_FIRST, PYTHON_LAST, PYTHON_PRINTS } from './python/kinds.ts';
import type { Group, Kind, Speech } from './types.ts';
import type { Text } from '@coff/catalog';

/** The blocks of the language itself. Where several fit, the first one is taken, so what fits everything stands at the end. */
export const KINDS: readonly Kind[] = [...PYTHON_FIRST, ...PINS, ...CHIP, ...NET, ...STORE, ...SCREENS, ...OBJECTS, ...MAKING, ...SAME, ...CONTROL, ...DATA, ...WORDS, ...PYTHON_PRINTS, ...GENERAL, ...PYTHON_LAST];

const PI = KINDS.map(onPi);
/** With the sentences of this language. */
export const kindsOf = (speech: Speech): readonly Kind[] => (speech === 'pi' ? PI : KINDS);

/** The drawers of blocks, in the order a person finds them. `parts` is filled by the desk. */
export const GROUPS: readonly { id: Group; say: Text }[] = [
  { id: 'parts', say: { tr: 'Parçaların', en: 'Your parts' } },
  { id: 'events', say: { tr: 'Başlangıç', en: 'Start' } },
  { id: 'control', say: { tr: 'Akış', en: 'Flow' } },
  { id: 'time', say: { tr: 'Zaman', en: 'Time' } },
  { id: 'pins', say: { tr: 'Pinler', en: 'Pins' } },
  { id: 'logic', say: { tr: 'Mantık', en: 'Logic' } },
  { id: 'math', say: { tr: 'Hesap', en: 'Numbers' } },
  { id: 'data', say: { tr: 'Değişkenler', en: 'Variables' } },
  { id: 'text', say: { tr: 'Yazı', en: 'Text' } },
  { id: 'serial', say: { tr: 'Seri ekran', en: 'Serial monitor' } },
  { id: 'net', say: { tr: 'WiFi ve internet', en: 'WiFi and internet' } },
  { id: 'store', say: { tr: 'Saklama', en: 'Keeping' } },
  { id: 'functions', say: { tr: 'Fonksiyonlar', en: 'Functions' } },
  { id: 'more', say: { tr: 'Diğer', en: 'Other' } },
];
