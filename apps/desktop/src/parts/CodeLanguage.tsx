import type { Item } from '@coff/catalog';
import type { Language } from '@coff/sketch';
import { STARTER_IDF, takesIdf } from '../code/start-idf.ts';
import { keepIn, keptIn, languagesOf, type Written } from '../code/written.ts';
import { useApp, useText } from '../store.ts';
import { MACHINE } from '../texts-machine.ts';
import { T } from '../texts.ts';

interface Props {
  item: Item;
  language: Language;
  /** The program begins with app_main(). */
  idf?: boolean;
  /** Under this name the programs in the other languages are kept. */
  name: string;
  /** The program as it stands now. */
  code: () => string;
  /** What a program begins with. */
  starter: (language: Language) => string;
  onChange: (language: Language, code: string) => void;
}

/** In which language the program of a board is written. Nothing where there is no choice. */
export function CodeLanguage({ item, language, idf, name, code, starter, onChange }: Props) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const all: Written[] = languagesOf(item, language, keptIn(name, 'compiled') !== undefined);
  if (idf || (all.includes('arduino') && takesIdf(item))) all.splice(1, 0, 'idf');
  const now: Written = idf ? 'idf' : language;
  if (all.length < 2) return null;
  return (
    <select
      className="code-language"
      aria-label={text(T.programLanguage)}
      value={now}
      onChange={(e) => {
        const wanted = e.target.value as Written;
        keepIn(name, now, code());
        if (wanted === 'idf') onChange('arduino', keptIn(name, 'idf') ?? STARTER_IDF[lang]);
        else onChange(wanted, keptIn(name, wanted) ?? starter(wanted));
      }}
    >
      {all.map((l) => (
        <option key={l} value={l}>
          {l === 'arduino' ? 'Arduino' : l === 'idf' ? 'ESP-IDF' : l === 'python' ? 'MicroPython' : text(MACHINE[l])}
        </option>
      ))}
    </select>
  );
}
