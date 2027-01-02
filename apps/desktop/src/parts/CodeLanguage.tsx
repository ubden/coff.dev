import type { Item } from '@coff/catalog';
import type { Language } from '@coff/sketch';
import { keepIn, keptIn, languagesOf } from '../code/written.ts';
import { useText } from '../store.ts';
import { MACHINE } from '../texts-machine.ts';
import { T } from '../texts.ts';

interface Props {
  item: Item;
  language: Language;
  /** Under this name the programs in the other languages are kept. */
  name: string;
  /** The program as it stands now. */
  code: () => string;
  /** What a program begins with. */
  starter: (language: Language) => string;
  onChange: (language: Language, code: string) => void;
}

/** In which language the program of a board is written. Nothing where there is no choice. */
export function CodeLanguage({ item, language, name, code, starter, onChange }: Props) {
  const text = useText();
  const all = languagesOf(item, language, keptIn(name, 'compiled') !== undefined);
  if (all.length < 2) return null;
  return (
    <select
      className="code-language"
      aria-label={text(T.programLanguage)}
      value={language}
      onChange={(e) => {
        const wanted = e.target.value as Language;
        keepIn(name, language, code());
        onChange(wanted, keptIn(name, wanted) ?? starter(wanted));
      }}
    >
      {all.map((l) => (
        <option key={l} value={l}>
          {l === 'arduino' ? 'Arduino' : l === 'python' ? 'MicroPython' : text(MACHINE[l])}
        </option>
      ))}
    </select>
  );
}
