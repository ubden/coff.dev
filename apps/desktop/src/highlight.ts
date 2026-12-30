/** What a piece of a program is, for its colour. */
export type Ink = 'note' | 'text' | 'number' | 'word' | 'type' | 'command' | 'fixed' | 'head' | 'own';
export type Piece = [words: string, ink?: Ink];

const set = (words: string) => new Set(words.split(' '));

const CPP = {
  parts: /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[^\n]*)|(\b(?:0[xX][\da-fA-F]+|0[bB][01]+|B[01]{8}|\d+\.?\d*(?:[eE][+-]?\d+)?)[uUlLfF]*\b)|([A-Za-z_]\w*)/gm,
  word: set('if else for while do switch case default break continue return struct class enum public private protected new delete sizeof this using namespace template typename operator true false nullptr NULL'),
  type: set('void int long short char bool boolean byte float double unsigned signed const static volatile constexpr auto word size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t String'),
  fixed: set('HIGH LOW INPUT OUTPUT INPUT_PULLUP INPUT_PULLDOWN LED_BUILTIN CHANGE RISING FALLING MSBFIRST LSBFIRST DEC HEX OCT BIN PI HALF_PI TWO_PI'),
};
const PYTHON = {
  parts: /(#[^\n]*)|("""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(\0)|(\b(?:0[xX][\da-fA-F]+|0[bB][01]+|\d+\.?\d*)\b)|([A-Za-z_]\w*)/gm,
  word: set('if elif else for while in not and or is break continue return def class import from as with try except finally raise pass lambda global yield async await True False None'),
  type: set('int float str bool list dict tuple bytes bytearray range len print'),
  fixed: set('Pin PWM ADC I2C SPI Timer'),
};
const INKS: Ink[] = ['note', 'text', 'head', 'number'];

/** Cuts a program into pieces with a colour. Unfinished lines are fine. */
export function highlight(source: string, python = false): Piece[] {
  const set = python ? PYTHON : CPP;
  const out: Piece[] = [];
  let done = 0;
  for (const m of source.matchAll(set.parts)) {
    if (m.index > done) out.push([source.slice(done, m.index)]);
    done = m.index + m[0].length;
    const kind = m.slice(1, 5).findIndex((g) => g !== undefined);
    if (kind >= 0) out.push([m[0], INKS[kind]!]);
    else {
      const w = m[0];
      const called = /^\s*\(/.test(source.slice(done, done + 4));
      const ink: Ink | undefined = set.word.has(w) ? 'word' : set.type.has(w) ? 'type' : set.fixed.has(w) ? 'fixed' : called ? 'command' : undefined;
      out.push(ink ? [w, ink] : [w]);
    }
  }
  if (done < source.length) out.push([source.slice(done)]);
  return out;
}

/** `int analogRead(uint8_t pin)` as a person needs it: `analogRead(pin)`. */
export const plainWay = (way: string): string => way.replace(/^(?:const )?[\w ]+?[ *&]+(?=\w+\()/, '').replace(/([(,]\s*)(?:const )?[\w ]+?[ *&]+(?=\w+\s*[,)=])/g, '$1').replace(/\s*=\s*[^,)]+/g, '');
