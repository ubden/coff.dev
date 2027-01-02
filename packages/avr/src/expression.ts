/** Something the assembler cannot read. `at` counts the letters from the start of the text. */
export class Fault extends Error {
  readonly tr: string;
  readonly en: string;
  at: number;
  /** A name that nobody has given a value yet. */
  readonly unknown: string | undefined;
  constructor(tr: string, en: string, at = 0, unknown?: string) {
    super(en);
    this.tr = tr;
    this.en = en;
    this.at = at;
    this.unknown = unknown;
  }
}

/** Where an expression finds its names. */
export interface Scope {
  /** The rules of avr-as, not those of AVRASM2. */
  gnu: boolean;
  /** The place of the program that `.` or PC mean. */
  here: number;
  value(name: string): bigint | number | undefined;
  /** A label that is a number, before or after this place. */
  near(n: number, forward: boolean): number | undefined;
  defined(name: string): boolean;
}

type Bin = (a: bigint, b: bigint) => bigint;
const yes = (b: boolean): bigint => (b ? 1n : 0n);
const WORK: Readonly<Record<string, Bin>> = {
  '*': (a, b) => a * b, '/': (a, b) => a / b, '%': (a, b) => a % b, '+': (a, b) => a + b, '-': (a, b) => a - b,
  '<<': (a, b) => (b > 64n || b < 0n ? 0n : a << b), '>>': (a, b) => (b > 64n || b < 0n ? 0n : a >> b),
  '<': (a, b) => yes(a < b), '<=': (a, b) => yes(a <= b), '>': (a, b) => yes(a > b), '>=': (a, b) => yes(a >= b), '==': (a, b) => yes(a === b), '!=': (a, b) => yes(a !== b), '<>': (a, b) => yes(a !== b),
  '&': (a, b) => a & b, '^': (a, b) => a ^ b, '|': (a, b) => a | b, '&&': (a, b) => yes(!!a && !!b), '||': (a, b) => yes(!!a || !!b),
};
/** In avr-as a comparison that is true gives -1. AVRASM2 and #if have 1, as C does. */
const COMPARES: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '==', '!=', '<>']);
/** What binds first. AVRASM2 follows C; avr-as has an order of its own. */
const ORDER = (groups: string): Readonly<Record<string, number>> => Object.fromEntries(groups.split('|||').reverse().flatMap((g, i) => g.trim().split(' ').map((op) => [op, i + 1] as const)));
const LIKE_C = ORDER('* / %|||+ -|||<< >>|||< <= > >=|||== !=|||&|||^||| | |||&&||| ||');
const LIKE_AS = ORDER('* / % << >>||| | & ^|||+ - == != <> < <= > >=|||&&||| ||');
const NUMBER = /^(?:0[xX][\da-fA-F_]+|\$[\da-fA-F_]+|0[bB][01_]+|\d[\d_]*)/;
const NAME = /^[A-Za-z_.][\w.]*/;
const ESCAPES: Readonly<Record<string, number>> = { n: 10, r: 13, a: 7, b: 8, f: 12, t: 9, v: 11, '\\': 92, "'": 39, '"': 34, 0: 0 };

/** The letters of a text between quotes, with \n and the like. Gives them as bytes. */
export function letters(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c !== '\\') out.push(...new TextEncoder().encode(text.codePointAt(i)! > 0xffff ? text.slice(i, ++i + 1) : c));
    else {
      const rest = text.slice(i + 1);
      const number = /^(?:[0-7]{1,3}|x[\da-fA-F]{1,2})/.exec(rest)?.[0];
      if (number) out.push(number[0] === 'x' ? parseInt(number.slice(1), 16) : parseInt(number, 8) & 255);
      else out.push(ESCAPES[rest[0] ?? ''] ?? rest.charCodeAt(0));
      i += number?.length ?? 1;
    }
  }
  return out;
}

/** Works out a sum such as `(1 << CS10) | 3`. */
export function evaluate(text: string, scope: Scope, likeC = !scope.gnu): bigint {
  let i = 0;
  let depth = 0;
  const order = likeC ? LIKE_C : LIKE_AS;
  const skip = () => {
    while (text[i] === ' ' || text[i] === '\t') i++;
  };
  const fail = (tr: string, en: string): never => {
    throw new Fault(tr, en, i);
  };
  const close = () => {
    skip();
    if (text[i] !== ')') fail('Bir ")" eksik.', 'A ")" is missing.');
    i++;
  };

  const call = (name: string): bigint => {
    const lower = name.toLowerCase();
    if (lower === 'defined') {
      skip();
      const inside = text[i] === '(';
      if (inside) i++;
      skip();
      const what = NAME.exec(text.slice(i))?.[0] ?? fail('defined arkasına bir ad gelir.', 'After defined comes a name.');
      i += what.length;
      if (inside) close();
      return yes(scope.defined(what));
    }
    i++;
    const v = sum();
    close();
    const byte = (n: bigint) => (v >> (8n * n)) & 255n;
    switch (lower) {
      case 'low': case 'lo8': return byte(0n);
      case 'high': case 'hi8': case 'byte2': return byte(1n);
      case 'byte3': case 'hh8': case 'hlo8': return byte(2n);
      case 'byte4': case 'hhi8': return byte(3n);
      case 'lwrd': return v & 0xffffn;
      case 'hwrd': return (v >> 16n) & 0xffffn;
      case 'page': return (v >> 16n) & 0x3fn;
      case 'pm': case 'gs': return v >> 1n;
      case 'pm_lo8': return (v >> 1n) & 255n;
      case 'pm_hi8': return (v >> 9n) & 255n;
      case 'pm_hh8': return (v >> 17n) & 255n;
      case 'exp2': return v >= 0n && v < 64n ? 1n << v : 0n;
      case 'log2': return v > 0n ? BigInt(v.toString(2).length - 1) : 0n;
      case 'abs': return v < 0n ? -v : v;
      case 'int': return v;
      case '_bv': return v >= 0n && v < 64n ? 1n << v : 0n;
    }
    if (['frac', 'q7', 'q15', 'strlen'].includes(lower)) return fail(`${name}(...) burada yapılmadı. Sonucu kendin hesaplayıp sayı olarak yaz.`, `${name}(...) is not built here. Work out the result and write it as a number.`);
    return fail(`${name}(...) diye bir fonksiyon yok. Sayının alt ve üst baytı için lo8(...) ve hi8(...) ya da LOW(...) ve HIGH(...) kullan.`, `There is no function ${name}(...). For the low and the high byte of a number use lo8(...) and hi8(...), or LOW(...) and HIGH(...).`);
  };

  const single = (): bigint => {
    if (++depth > 100) fail('Bu hesap çok derin iç içe.', 'This sum is nested too deeply.');
    try {
      skip();
      const c = text[i];
      if (c === undefined) return fail('Burada bir sayı ya da ad eksik.', 'A number or a name is missing here.');
      if (c === '(') {
        i++;
        const v = sum();
        close();
        return v;
      }
      if (c === '-' || c === '+' || c === '~' || c === '!') {
        i++;
        const v = single();
        return c === '-' ? -v : c === '+' ? v : c === '~' ? ~v : yes(!v);
      }
      if (c === "'") {
        const m = /^'(\\(?:[0-7]{1,3}|x[\da-fA-F]{1,2}|.)|[^\\])'?/.exec(text.slice(i));
        if (!m) return fail("Tek tırnak içine tek bir harf gelir: 'A' gibi.", "Single quotes hold one letter, as in 'A'.");
        const bytes = letters(m[1]!);
        if (bytes.length !== 1) return fail(`${m[1]} tek bir bayta sığmaz. Yalnız İngiliz alfabesindeki harfleri kullan.`, `${m[1]} does not fit into one byte. Use only letters of the English alphabet.`);
        i += m[0].length;
        return BigInt(bytes[0]!);
      }
      const near = scope.gnu ? /^(\d+)([bf])(?![\da-zA-Z_])/.exec(text.slice(i)) : null;
      if (near) {
        const at = scope.near(Number(near[1]), near[2] === 'f');
        if (at === undefined) return fail(near[2] === 'f' ? `Bundan sonra "${near[1]}:" diye bir etiket yok.` : `Bundan önce "${near[1]}:" diye bir etiket yok.`, near[2] === 'f' ? `There is no label "${near[1]}:" after this.` : `There is no label "${near[1]}:" before this.`);
        i += near[0].length;
        return BigInt(at);
      }
      const number = NUMBER.exec(text.slice(i))?.[0];
      if (number) {
        if (number[0] === '$' && scope.gnu) return fail(`Bu yazımda onaltılık sayılar 0x ile başlar: 0x${number.slice(1)}`, `In this notation hexadecimal numbers begin with 0x: 0x${number.slice(1)}`);
        const plain = number.replaceAll('_', '');
        i += number.length;
        if (/^\.\d/.test(text.slice(i))) return fail('Kesirli sayı kullanılamaz. Tam sayı yaz.', 'Numbers with a fraction cannot be used. Write a whole number.');
        if (scope.gnu) i += /^[uUlL]{1,3}(?!\w)/.exec(text.slice(i))?.[0].length ?? 0;
        if (/^\w/.test(text.slice(i))) return fail(`"${/^\w+/.exec(number + text.slice(i))?.[0]}" bir sayı değil. Onaltılık sayılar 0x, ikilik sayılar 0b ile başlar.`, `"${/^\w+/.exec(number + text.slice(i))?.[0]}" is not a number. Hexadecimal numbers begin with 0x, binary ones with 0b.`);
        if (plain[0] === '$') return BigInt(`0x${plain.slice(1)}`);
        // A zero in front means eights, as in C.
        if (/^0\d/.test(plain)) return /[89]/.test(plain) ? fail(`Başında 0 olan sayılar sekizlik sayılır, içinde 8 ve 9 olmaz. Baştaki 0'ı sil.`, 'A number with a 0 in front counts in eights and cannot have an 8 or 9. Remove the 0 in front.') : BigInt(`0o${plain.slice(1)}`);
        return BigInt(plain);
      }
      const name = NAME.exec(text.slice(i))?.[0];
      if (!name) return fail(`Burada "${c}" işareti beklenmiyordu.`, `The sign "${c}" does not belong here.`);
      const start = i;
      i += name.length;
      const rest = /^\s*\(/.exec(text.slice(i));
      if (rest || name.toLowerCase() === 'defined') {
        if (name.toLowerCase() !== 'defined') i += rest![0].length - 1;
        return call(name);
      }
      if (name === '.' || (!scope.gnu && name.toLowerCase() === 'pc')) return BigInt(scope.here);
      const v = scope.value(name);
      if (v === undefined) throw new Fault(`"${name}" diye bir ad yok.`, `There is no name "${name}".`, start, name);
      return BigInt(v);
    } finally {
      depth--;
    }
  };
  const operator = (): string | undefined => {
    skip();
    const two = text.slice(i, i + 2);
    if (order[two]) return two;
    const one = text[i] ?? '';
    return order[one] ? one : undefined;
  };
  const chain = (least: number): bigint => {
    let a = single();
    for (let op = operator(); op && order[op]! >= least; op = operator()) {
      const at = i;
      i += op.length;
      const b = chain(order[op]! + 1);
      if ((op === '/' || op === '%') && b === 0n) {
        i = at;
        return fail('Sıfıra bölünemez.', 'Nothing can be divided by zero.');
      }
      a = BigInt.asIntN(64, WORK[op]!(a, b));
      if (!likeC && COMPARES.has(op)) a = -a;
    }
    return a;
  };
  const sum = (): bigint => {
    const a = chain(1);
    skip();
    if (text[i] !== '?') return a;
    i++;
    const b = sum();
    skip();
    if (text[i] !== ':') return fail('Burada ":" eksik.', 'A ":" is missing here.');
    i++;
    const c = sum();
    return a ? b : c;
  };
  const v = sum();
  skip();
  if (i < text.length) fail(`Burada "${text.slice(i, i + 20)}" beklenmiyordu. Araya virgül mü gerekiyor?`, `"${text.slice(i, i + 20)}" does not belong here. Is a comma missing?`);
  return v;
}
