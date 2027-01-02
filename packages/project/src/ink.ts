/** What a piece of a program is, for its colour. */
export type Ink = 'note' | 'text' | 'number' | 'word' | 'type' | 'command' | 'fixed' | 'head' | 'own';
export type Piece = [words: string, ink?: Ink];

const set = (words: string) => new Set(words.split(' '));

// `(?![\s\S])` is the end of the program: `$` would be the end of a line here.

const CPP = {
  parts: /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|(?![\s\S])))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[^\n]*)|(\b(?:0[xX][\da-fA-F]+|0[bB][01]+|B[01]{8}|\d+\.?\d*(?:[eE][+-]?\d+)?)[uUlLfF]*\b)|([A-Za-z_]\w*)/gm,
  word: set('if else for while do switch case default break continue return struct class enum public private protected new delete sizeof this using namespace template typename operator true false nullptr NULL'),
  type: set('void int long short char bool boolean byte float double unsigned signed const static volatile constexpr auto word size_t uint8_t uint16_t uint32_t uint64_t int8_t int16_t int32_t int64_t String'),
  fixed: set('HIGH LOW INPUT OUTPUT INPUT_PULLUP INPUT_PULLDOWN LED_BUILTIN CHANGE RISING FALLING MSBFIRST LSBFIRST DEC HEX OCT BIN PI HALF_PI TWO_PI'),
};
const PYTHON = {
  // A line that begins with @ says something about the function below it.
  parts: /(#[^\n]*)|((?:\b[bfruBFRU]{1,2})?(?:"""[\s\S]*?(?:"""|(?![\s\S]))|'''[\s\S]*?(?:'''|(?![\s\S]))|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))|(^[ \t]*@[^\n#(]*)|(\b(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*\.?\d*(?:[eE][+-]?\d+)?)\b)|([\p{L}_][\p{L}\p{N}_]*)/gmu,
  word: set('if elif else for while in not and or is break continue return def class import from as with try except finally raise pass lambda global nonlocal yield async await assert del True False None'),
  type: set('int float str bool list dict tuple set bytes bytearray range len print input self'),
  fixed: set('Pin PWM ADC I2C SoftI2C SPI SoftSPI UART Timer RTC WDT IN OUT OPEN_DRAIN PULL_UP PULL_DOWN IRQ_RISING IRQ_FALLING'),
};
/** For an AVR chip. A number can begin with $ there, and a comment with ; as well. */
const ASSEMBLY = /(;[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|(?![\s\S])))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])'?)|(^[ \t]*#[^\n;]*|\.[A-Za-z]\w*)|(\$[\da-fA-F]+\b|\b(?:0[xX][\da-fA-F]+|0[bB][01]+|\d+[bf]?)\b)|([A-Za-z_]\w*)/gm;
/** The color of a word by where it stands: a name for a place, an instruction, a register of the chip's own, or one for its pins and timers. */
function inAssembly(w: string, before: string, after: string): Ink | undefined {
  if (/^[ \t]*:/.test(after)) return 'command';
  if (/(?:^|\n)[ \t]*(?:\w+[ \t]*:[ \t]*)*$/.test(before)) return 'word';
  if (/^(?:r\d\d?|[XYZ])$/i.test(w)) return 'type';
  return /^[A-Z][A-Z\d]+$/.test(w) ? 'fixed' : undefined;
}
const INKS: Ink[] = ['note', 'text', 'head', 'number'];

/** Cuts a program into pieces with a colour. Unfinished lines are fine. */
export function highlight(source: string, written: boolean | 'python' | 'assembly' = false): Piece[] {
  const assembly = written === 'assembly';
  const set = written && !assembly ? PYTHON : CPP;
  const out: Piece[] = [];
  let done = 0;
  for (const m of source.matchAll(assembly ? ASSEMBLY : set.parts)) {
    if (m.index > done) out.push([source.slice(done, m.index)]);
    done = m.index + m[0].length;
    const kind = m.slice(1, 5).findIndex((g) => g !== undefined);
    if (kind >= 0) out.push([m[0], INKS[kind]!]);
    else {
      const w = m[0];
      const called = /^\s*\(/.test(source.slice(done, done + 4));
      const ink: Ink | undefined = assembly ? inAssembly(w, source.slice(Math.max(0, m.index - 80), m.index), source.slice(done, done + 4)) : set.word.has(w) ? 'word' : set.type.has(w) ? 'type' : set.fixed.has(w) ? 'fixed' : called ? 'command' : undefined;
      out.push(ink ? [w, ink] : [w]);
    }
  }
  if (done < source.length) out.push([source.slice(done)]);
  return out;
}
