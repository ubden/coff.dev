import { chipLibraries } from './api.ts';

/** A name that the program of a chip can use, for suggestions and help. */
export interface ChipWord {
  name: string;
  kind: 'function' | 'constant' | 'type' | 'field';
  /** How it is written: `float pin_adc_read(pin_t pin)`. */
  way?: string;
}

let made: ReadonlyMap<string, ChipWord> | undefined;

/** Everything that the interface for chips and the language C bring along. */
export function chipWords(): ReadonlyMap<string, ChipWord> {
  if (made) return made;
  const all = new Map<string, ChipWord>();
  for (const library of Object.values(chipLibraries())) {
    for (const text of Object.keys(library.functions ?? {})) {
      const name = /(\w+)\s*\(/.exec(text)?.[1];
      // The names with _P are for the memory of an AVR.
      if (!name || all.has(name) || name.endsWith('_P')) continue;
      const way = name === 'abs' ? 'int abs(int value)' : text.replace(/\btext text\b/g, 'text words').replace(/\b(char\*) text\b/g, '$1 words').replace(/\btext\b/g, 'const char*').replace(/\bany\b/g, 'void*');
      all.set(name, { name, kind: 'function', way });
    }
    for (const name of Object.keys(library.constants ?? {})) all.set(name, { name, kind: 'constant' });
    for (const [, type, name] of (library.code ?? '').matchAll(/^typedef (\w+) (\w+);/gm)) all.set(name!, { name: name!, kind: 'type', way: `typedef ${type} ${name}` });
    for (const [, name, inside] of (library.code ?? '').matchAll(/^struct (\w+) \{(.*)\};$/gm)) {
      all.set(name!, { name: name!, kind: 'type' });
      for (const field of inside!.split(/;\s*(?![^(]*\))/)) {
        const id = /\(\*(\w+)\)/.exec(field)?.[1] ?? /(\w+)(?:\[\d+\])?\s*$/.exec(field)?.[1];
        if (id && id !== 'reserved') all.set(`.${id}`, { name: id, kind: 'field', way: field.trim() });
      }
    }
  }
  return (made = all);
}
