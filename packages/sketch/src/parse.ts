import type { Lexed, Token } from './lex.ts';
import { fail, type Problem } from './problem.ts';
import { BOOL, basicTypes, isChars, isNum, isWhole, sizeOf, typeName, VOID, type Decl, type Expr, type Fn, type Lib, type Num, type Param, type Sizes, type Stmt, type Struct, type Type } from './types.ts';

export interface Program {
  functions: Fn[];
  structs: Struct[];
  /** Variables outside of the functions, in order. */
  globals: Decl[];
  /** Names of enums with their numbers. */
  names: Map<string, { value: number; type: Num }>;
  types: Map<string, Type>;
  warnings: Problem[];
}

/** Words that change nothing here. */
const IGNORED = new Set(['volatile', 'inline', 'register', 'mutable', 'PROGMEM', 'U8X8_PROGMEM', 'IRAM_ATTR', 'ICACHE_RAM_ATTR', 'DRAM_ATTR', 'ARDUINO_ISR_ATTR', 'RTC_DATA_ATTR', 'RTC_NOINIT_ATTR', 'RTC_FAST_ATTR', 'RTC_SLOW_ATTR', 'ISR_ATTR', 'explicit', 'noexcept', 'override', 'final']);
const NOT_YET = new Set(['template', 'namespace', 'virtual', 'operator', 'union', 'friend', 'try', 'throw', 'goto', 'asm', 'dynamic_cast', 'typename', 'concept', 'co_await']);
const WORDS = new Set(['if', 'else', 'while', 'do', 'for', 'switch', 'case', 'default', 'break', 'continue', 'return', 'struct', 'class', 'enum', 'typedef', 'using', 'sizeof', 'new', 'delete', 'this', 'true', 'false', 'nullptr', 'NULL', 'const', 'constexpr', 'static', 'extern', 'unsigned', 'signed', 'public', 'private', 'protected', ...NOT_YET]);
const RANK: Record<string, number> = { '||': 3, '&&': 4, '|': 5, '^': 6, '&': 7, '==': 8, '!=': 8, '<': 9, '>': 9, '<=': 9, '>=': 9, '<<': 10, '>>': 10, '+': 11, '-': 11, '*': 12, '/': 12, '%': 12 };
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
/** Functions of libraries that take values between < and >. */
const POINTED = new Set(['addLeds']);
/** Functions of libraries that take a type between < and >: `doc["a"].is<int>()` is `is_int()` here, `as<int>()` a change of type. */
const TYPED = new Set(['as', 'is', 'to', 'add', 'createNestedArray']);
/** What `std::` only puts another name on. */
const STANDARD = new Set(['min', 'max', 'abs', 'fabs', 'round', 'floor', 'ceil', 'trunc', 'pow', 'sqrt', 'exp', 'log', 'log10', 'sin', 'cos', 'tan', 'atan', 'atan2', 'fmod', 'isnan', 'isinf', 'move', 'strlen', 'strcmp', 'memcpy', 'memset']);

/** The square brackets of a lambda: what it takes along from the function around it. */
export interface Taking {
  /** `&`: everything it uses, as it is. `=`: a copy of everything it uses. */
  all?: '&' | '=';
  /** By name. True: the variable itself, false: a copy. */
  names: Map<string, boolean>;
  /** The object whose method it stands in. */
  self: boolean;
  /** Its copies may change. */
  mutable: boolean;
}
export const takings = new WeakMap<Fn, Taking>();

/** Reads the words of a program. `libs` are the classes that its libraries bring, `before` is what they bring in C++. */
export function parse(lexed: Lexed, sizes: Sizes, libs: Iterable<string>, before?: Lexed): Program {
  const tokens = before ? [...before.tokens.slice(0, -1).map((t) => ({ ...t, line: 0 })), ...lexed.tokens] : lexed.tokens;
  const types = basicTypes(sizes);
  for (const name of libs) types.set(name, { k: 'lib', name } satisfies Lib);
  const INT = types.get('int') as Num;
  const program: Program = { functions: [], structs: [], globals: [], names: new Map(), types, warnings: [] };
  /** What is known about the variables so far, for sizes of lists. */
  /** `room`: the length of a list whose length is only known when the program is there. */
  const scopes: Map<string, { type: Type; value?: number; room?: Expr }>[] = [new Map()];
  /** While a variable inside of a function is read: its list may be as long as the program works out. */
  let open: { room?: Expr } | undefined;
  let i = 0;
  let inside: Fn | undefined;
  let nameless = 0;

  const cur = () => tokens[i]!;
  const peek = (n = 1) => tokens[Math.min(i + n, tokens.length - 1)]!;
  const is = (text: string, n = 0) => {
    const t = peek(n);
    return t.text === text && t.kind !== 'text' && t.kind !== 'char';
  };
  const take = () => tokens[i++]!;
  const eat = (text: string): boolean => is(text) && !!take();
  const warn = (at: Token, tr: string, en: string) => program.warnings.push({ line: at.line, col: at.col, length: at.length, text: { tr, en } });
  const shown = (t: Token) => (t.kind === 'end' ? '' : t.kind === 'text' ? '"…"' : t.text);

  const want = (text: string): Token => {
    if (is(text)) return take();
    const t = cur();
    if (text === ';') return semicolon();
    return fail(t, t.kind === 'end' ? `Program burada bitiyor ama "${text}" gerekiyor.` : `Burada "${text}" gerekiyor, "${shown(t)}" yazıyor.`, t.kind === 'end' ? `The program ends here, but a "${text}" is needed.` : `A "${text}" is needed here, not "${shown(t)}".`);
  };
  const semicolon = (): Token => {
    if (is(';')) return take();
    const t = cur();
    const last = tokens[i - 1]!;
    if (t.line === last.line && t.kind === 'op' && !'})'.includes(t.text)) fail(t, `Burada "${t.text}" olmaz. Bir işaret eksik ya da fazla.`, `"${t.text}" cannot stand here. A sign is missing or there is one too many.`);
    return fail(t.after!, 'Buranın sonunda noktalı virgül (;) eksik.', 'A semicolon (;) is missing here.');
  };
  const notYet = (t: Token): never => fail(t, `"${t.text}" gerçek kartta çalışır ama burada henüz çalışmıyor.`, `"${t.text}" works on a real board but not here yet.`);

  // Constants

  const known = (name: string) => {
    for (let s = scopes.length - 1; s >= 0; s--) if (scopes[s]!.has(name)) return scopes[s]!.get(name);
    return undefined;
  };
  const typeOf = (e: Expr): Type | undefined => {
    if (e.k === 'name') return known(e.name)?.type;
    if (e.k === 'index') {
      const t = typeOf(e.of);
      return t?.k === 'array' ? t.of : t?.k === 'ptr' ? t.to : undefined;
    }
    if (e.k === 'unary' && e.op === '*') {
      const t = typeOf(e.of);
      return t?.k === 'array' ? t.of : t?.k === 'ptr' ? t.to : undefined;
    }
    return undefined;
  };
  /** The number an expression always has, if it is known before the program runs. */
  const fold = (e: Expr): number | undefined => {
    if (e.k === 'num') return e.value;
    if (e.k === 'name') return program.names.get(e.name)?.value ?? known(e.name)?.value;
    if (e.k === 'size') {
      const t = e.type ?? (e.of && typeOf(e.of));
      return t && sizeOf(t, sizes);
    }
    if (e.k === 'unary') {
      const v = fold(e.of);
      if (v === undefined) return undefined;
      return e.op === '-' ? -v : e.op === '+' ? v : e.op === '~' ? ~v : e.op === '!' ? Number(!v) : undefined;
    }
    if (e.k === 'cast' && e.args.length === 1 && isNum(e.to)) {
      const v = fold(e.args[0]!);
      return v === undefined || e.to.float ? v : Math.trunc(v);
    }
    if (e.k === 'choose') {
      const v = fold(e.test);
      return v === undefined ? undefined : fold(v ? e.yes : e.no);
    }
    if (e.k !== 'binary') return undefined;
    const [a, b] = [fold(e.a), fold(e.b)];
    if (a === undefined || b === undefined) return undefined;
    const real = (x: Expr): boolean => (x.k === 'num' ? !!x.type.float : x.k === 'binary' ? real(x.a) || real(x.b) : x.k === 'unary' ? real(x.of) : false);
    switch (e.op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '/': return b === 0 ? undefined : real(e) ? a / b : Math.trunc(a / b);
      case '%': return b === 0 ? undefined : a % b;
      case '<<': return a << b;
      case '>>': return a >> b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '==': return Number(a === b);
      case '!=': return Number(a !== b);
      case '<': return Number(a < b);
      case '>': return Number(a > b);
      case '<=': return Number(a <= b);
      case '>=': return Number(a >= b);
      case '&&': return Number(a && b ? 1 : 0);
      case '||': return Number(a || b ? 1 : 0);
    }
    return undefined;
  };

  // Types

  /** `MFRC522::MIFARE_Key`: the name before `::` only says where the type comes from. `Robot::Robot(` is no type. */
  const scoped = (n = 0): boolean => peek(n).kind === 'name' && is('::', n + 1) && types.has(peek(n + 2).text) && !is('(', n + 3);

  const typeStart = (n = 0): boolean => {
    const t = peek(n);
    if (t.kind !== 'name') return false;
    if (scoped(n)) return typeStart(n + 2);
    if (t.text === 'std') return is('::', n + 1) && is('function', n + 2) && is('<', n + 3);
    if (['const', 'constexpr', 'static', 'unsigned', 'signed', 'struct', 'enum', 'class', 'extern', 'union'].includes(t.text) || IGNORED.has(t.text)) return true;
    if (!types.has(t.text)) return false;
    // `void (*done)(int)`
    if (is('(', n + 1) && is('*', n + 2)) return (peek(n + 3).kind === 'name' && (is(')', n + 4) || is('[', n + 4))) || is(')', n + 3);
    // `int(x)` is a value, `Servo::` belongs to a name.
    return !is('(', n + 1) && !is('::', n + 1) && !is('.', n + 1);
  };

  /** What stands before the names: `const unsigned long`. */
  /** `uint8_t final;`: a word that means nothing here can still be the name of something. */
  const named = (): boolean => [';', ',', '=', '['].some((s) => is(s, 1));

  const base = (): { type: Type; isStatic: boolean; isConst: boolean; isExtern: boolean } => {
    let [isStatic, isConst, isExtern, sign] = [false, false, false, undefined as Token | undefined];
    let type: Type | undefined;
    const words: string[] = [];
    for (;;) {
      const t = cur();
      if (t.kind !== 'name') break;
      if (NOT_YET.has(t.text)) notYet(t);
      if (t.text === '__attribute__') {
        take();
        skipBrackets();
      } else if (IGNORED.has(t.text) && !(type && named())) take();
      else if (t.text === 'const' || t.text === 'constexpr') isConst = !!take();
      else if (t.text === 'static') isStatic = !!take();
      else if (t.text === 'extern') isExtern = !!take();
      else if (t.text === 'unsigned' || t.text === 'signed') sign = take();
      else if (t.text === 'struct' || t.text === 'class') {
        if (type) break;
        type = struct();
      } else if (t.text === 'enum') {
        if (type) break;
        type = enumeration();
      } else if (!type && ['short', 'long', 'int', 'char', 'double'].includes(t.text) && !(words.includes('int') && t.text === 'int')) words.push(take().text);
      else if (!type && !words.length && !sign && scoped()) {
        take();
        take();
      } else if (!type && !words.length && !sign && t.text === 'std' && typeStart()) {
        // `std::function<void(int)>` holds a function like `void (*)(int)`.
        i += 4;
        const ret = stars(base().type);
        type = { k: 'fn', ret, params: params().map((p) => p.type) };
        want('>');
      } else if (!type && !words.length && !sign && types.has(t.text)) {
        type = types.get(take().text)!;
        // `StaticJsonDocument<200>`: the size does not matter here.
        if (type.k === 'lib' && is('<')) for (let depth = 0; ; ) {
          const s = take();
          if (s.text === '<') depth++;
          if (s.text === '>' && --depth === 0) break;
          if (s.kind === 'end') fail(t, `"${t.text}<" kapanmıyor: ">" eksik.`, `"${t.text}<" is never closed: a ">" is missing.`);
        }
      } else break;
    }
    if (words.length || sign) {
      const long = words.filter((w) => w === 'long').length;
      const name = words.includes('char') ? 'char' : words.includes('short') ? 'short' : words.includes('double') ? 'double' : long > 1 ? 'long long' : long ? 'long' : 'int';
      type = types.get(sign ? (sign.text === 'unsigned' ? `unsigned ${name}` : name === 'char' ? 'signed char' : name) : name)!;
    }
    if (!type) {
      const t = cur();
      return fail(t, `Burada bir tür adı gerekiyor (int, float, bool…), "${shown(t)}" yazıyor.`, `The name of a type is needed here (int, float, bool…), not "${shown(t)}".`);
    }
    return { type, isStatic, isConst, isExtern };
  };

  const stars = (type: Type): Type => {
    for (;;) {
      if (eat('*')) type = { k: 'ptr', to: type };
      else if (eat('&') || eat('&&')) type = { k: 'ref', to: type };
      else if (is('const') || (IGNORED.has(cur().text) && !named())) take();
      else return type;
    }
  };

  const skipBrackets = (): void => {
    for (let depth = 0; ; ) {
      const t = take();
      if (t.kind === 'end') return;
      if (t.text === '(') depth++;
      if (t.text === ')' && --depth === 0) return;
    }
  };

  const nameToken = (what: [string, string]): Token => {
    const t = cur();
    if (t.kind === 'name' && !WORDS.has(t.text) && !(types.has(t.text) && !/^[A-Z]/.test(t.text))) return take();
    if (t.kind === 'name') return fail(t, `"${t.text}" dilin kendi sözcüğü, ${what[0]} adı olamaz.`, `"${t.text}" is a word of the language and cannot name a ${what[1]}.`);
    return fail(t, `Burada ${what[0]} adı gerekiyor, "${shown(t)}" yazıyor.`, `The name of a ${what[1]} is needed here, not "${shown(t)}".`);
  };

  const dimension = (type: Type, list?: () => number | undefined): Type => {
    if (!is('[')) return type;
    const at = take();
    let n: number | undefined;
    if (is(']')) n = -1;
    else {
      const e = expression();
      n = fold(e);
      if (n === undefined && open && !open.room) {
        open.room = e;
        n = 0;
      }
      if (n === undefined) fail(e.at, 'Listenin boyu önceden belli olmalı: bir sayı ya da "const int" ile verilen bir ad yaz.', 'The length of a list has to be known in advance: write a number or a name declared with "const int".');
      if (n < 0 || !Number.isInteger(n)) fail(e.at, 'Listenin boyu artı bir tam sayı olmalı.', 'The length of a list has to be a positive whole number.');
    }
    want(']');
    const of = dimension(type, list);
    if (of.k === 'void') fail(at, '"void" türünden liste olmaz.', 'There are no lists of type "void".');
    return { k: 'array', of, n };
  };

  /** Fills in the length of `int a[] = {1, 2, 3}`. */
  const sized = (type: Type, init: Expr | undefined, at: Token): Type => {
    if (type.k !== 'array' || type.n >= 0) return type;
    if (init?.k === 'list') return { ...type, n: init.items.length };
    if (init?.k === 'text') return { ...type, n: init.bytes.length + 1 };
    return fail(at, `"${at.text}" listesinin boyu belli değil. Köşeli parantezin içine kaç öğe olacağını yaz.`, `The length of the list "${at.text}" is unknown. Write the number of items between the square brackets.`);
  };

  const params = (): Param[] => {
    want('(');
    const list: Param[] = [];
    if (is('void') && is(')', 1)) take();
    while (!is(')')) {
      if (list.length) want(',');
      if (!typeStart()) {
        const t = cur();
        if (t.kind === 'name' && peek().kind === 'name') unknownType(t);
        fail(t, `Her değişkenin önüne türü yazılır: (int ${t.kind === 'name' ? t.text : 'sayi'})`, `Every variable needs its type in front: (int ${t.kind === 'name' ? t.text : 'number'})`);
      }
      const { type } = base();
      list.push(param(stars(type)));
    }
    want(')');
    return list;
  };
  const param = (type: Type): Param => {
    let at = cur();
    // `void (*done)(int)`
    if (is('(') && is('*', 1)) {
      take();
      take();
      at = cur();
      const name = cur().kind === 'name' ? take().text : '';
      want(')');
      return { name, type: { k: 'fn', ret: type, params: params().map((p) => p.type) }, at };
    }
    const name = cur().kind === 'name' ? nameToken(['bir değişken', 'variable']).text : '';
    let t = dimension(type);
    if (t.k === 'array') t = { k: 'ptr', to: t.of };
    const init = eat('=') ? single() : undefined;
    return { name, type: t, at, ...(init && { init }) };
  };

  const unknownType = (t: Token): never => {
    const near = [...types.keys()].find((k) => k.toLowerCase() === t.text.toLowerCase());
    if (near) return fail(t, `"${t.text}" bilinmiyor. "${near}" mi demek istedin?`, `"${t.text}" is unknown. Did you mean "${near}"?`);
    return fail(t, `"${t.text}" adında bir tür bilinmiyor. Kütüphanesi en üste #include ile eklenmemiş olabilir.`, `There is no type named "${t.text}". Its library may be missing: add it at the top with #include.`);
  };

  const enumeration = (): Type => {
    take();
    const strict = eat('class') || eat('struct');
    const name = cur().kind === 'name' ? take().text : `enum ${++nameless}`;
    if (eat(':')) base();
    if (!is('{')) {
      const old = types.get(name);
      return old ?? unknownType(tokens[i - 1]!);
    }
    take();
    const type: Num = { ...INT, own: name };
    if (!name.includes(' ')) types.set(name, type);
    let next = 0;
    while (!is('}')) {
      const t = nameToken(['bir değer', 'value']);
      if (eat('=')) {
        const e = single();
        const v = fold(e);
        if (v === undefined) fail(e.at, 'Buraya bir sayı yazılmalı.', 'A number is needed here.');
        next = v;
      }
      const full = strict ? `${name}::${t.text}` : t.text;
      program.names.set(full, { value: next, type });
      if (!strict) program.names.set(`${name}::${t.text}`, { value: next, type });
      next++;
      if (!is('}')) want(',');
    }
    take();
    return type;
  };

  const struct = (): Type => {
    take();
    // `struct __attribute__((packed)) Data`: every field takes the place it needs here anyway.
    while (cur().text === '__attribute__') {
      take();
      skipBrackets();
    }
    const named = cur().kind === 'name';
    const at = cur();
    const name = named ? take().text : `struct ${++nameless}`;
    if (is(':')) fail(cur(), 'Bir sınıfı başka bir sınıftan türetmek burada henüz çalışmıyor.', 'Building a class on top of another one does not work here yet.');
    if (!is('{')) {
      const old = types.get(name);
      if (old) return old;
      if (is(';')) {
        // Announced now, described later.
        const early: Struct = { k: 'struct', name, fields: [], methods: [], makers: [] };
        types.set(name, early);
        return early;
      }
      return unknownType(at);
    }
    const old = types.get(name);
    const me: Struct = old?.k === 'struct' && !old.fields.length ? old : { k: 'struct', name, fields: [], methods: [], makers: [] };
    types.set(name, me);
    if (!program.structs.includes(me)) program.structs.push(me);
    take();
    // Fixed numbers of the class count for the lengths of its lists.
    scopes.push(new Map());
    while (!is('}')) {
      if (eat(';')) continue;
      if ((is('public') || is('private') || is('protected')) && is(':', 1)) {
        i += 2;
        continue;
      }
      if (is('~')) fail(cur(), 'Sınıfların "~" ile başlayan bölümü burada henüz çalışmıyor.', 'The part of a class that starts with "~" does not work here yet.');
      while (IGNORED.has(cur().text)) take();
      if (is(name) && is('(', 1)) {
        const t = take();
        me.makers.push(functionRest(name, t, VOID, me));
        continue;
      }
      const { type, isStatic, isConst } = base();
      if (eat(';')) continue;
      let isMethod = false;
      do {
        const full = stars(type);
        if (is('operator')) notYet(cur());
        const d = declarator(full);
        if (is('(') && !d.isFn) {
          if (isStatic) {
            const fn = functionRest(`${name}::${d.at.text}`, d.at, full);
            fn.within = me;
            program.functions.push(fn);
          } else me.methods.push(functionRest(d.at.text, d.at, full, me));
          isMethod = true;
          break;
        }
        let init: Expr | undefined;
        if (eat('=')) init = value();
        else if (is('{')) init = list();
        const t = sized(d.type, init, d.at);
        if (isStatic) {
          const shared: Decl = { name: d.at.text, type: t, at: d.at, ...(init && { init }), isStatic: false, isConst };
          note(shared);
          program.globals.push({ ...shared, name: `${name}::${d.at.text}` });
          continue;
        }
        if (t.k === 'ref') fail(d.at, 'Sınıfın içinde "&" ile tutulan alanlar burada henüz çalışmıyor.', 'Fields with "&" do not work here yet.');
        me.fields.push({ name: d.at.text, type: t, ...(init && { init }) });
      } while (eat(','));
      if (!isMethod) semicolon();
    }
    take();
    scopes.pop();
    for (const g of program.globals) if (g.name.startsWith(`${name}::`)) note(g);
    return me;
  };

  /** A name with what belongs to it: `pins[4]`, `(*done)(int)`. */
  const declarator = (type: Type): { at: Token; type: Type; isFn?: boolean } => {
    if (is('(') && is('*', 1)) {
      i += 2;
      const at = nameToken(['bir değişken', 'variable']);
      const outer = dimension(INT);
      want(')');
      const fn: Type = { k: 'fn', ret: type, params: params().map((p) => p.type) };
      const wrap = (t: Type): Type => (t.k === 'array' ? { ...t, of: wrap(t.of) } : fn);
      return { at, type: wrap(outer), isFn: true };
    }
    const at = nameToken(['bir değişken', 'variable']);
    const whole = dimension(type);
    // `const byte heart[] PROGMEM = { … }`
    while (IGNORED.has(cur().text)) take();
    return { at, type: whole };
  };

  /** From the bracket of the parameters to the end of a function. */
  const functionRest = (name: string, at: Token, ret: Type, of?: Struct): Fn => {
    const fn: Fn = { name, at, ret, params: params(), ...(of && { of }) };
    while (is('const') || IGNORED.has(cur().text)) take();
    if (eat(':')) {
      fn.starts = [];
      do {
        const t = nameToken(['bir alan', 'field']);
        const round = is('(');
        if (!round && !is('{')) want('(');
        take();
        const args: Expr[] = [];
        while (!is(round ? ')' : '}')) {
          if (args.length) want(',');
          args.push(value());
        }
        take();
        fn.starts.push({ name: t.text, args, at: t });
      } while (eat(','));
    }
    if (is('=') && (peek().text === 'default' || peek().text === '0')) notYet(peek());
    if (!is('{')) {
      if (!fn.starts) {
        semicolon();
        return fn;
      }
      want('{');
    }
    const outer = inside;
    inside = fn;
    scopes.push(new Map(fn.params.map((p) => [p.name, { type: p.type }])));
    fn.body = block();
    scopes.pop();
    inside = outer;
    return fn;
  };

  // Expressions

  const list = (): Expr => {
    const at = want('{');
    const items: Expr[] = [];
    while (!is('}')) {
      if (items.length) want(',');
      if (is('}')) break;
      // `.x = 5`: the names are taken as they stand, in order.
      if (is('.') && peek().kind === 'name' && is('=', 2)) i += 3;
      items.push(value());
    }
    take();
    return { k: 'list', items, at };
  };
  const value = (): Expr => (is('{') ? list() : single());

  /** Everything, including commas. */
  const expression = (): Expr => {
    let a = single();
    while (is(',')) {
      const at = take();
      a = { k: 'binary', op: ',', a, b: single(), at };
    }
    return a;
  };

  /** Everything up to a comma. */
  const single = (): Expr => {
    const a = choose();
    const t = cur();
    if (t.kind !== 'op' || !ASSIGN.has(t.text)) return a;
    take();
    return { k: 'assign', op: t.text.slice(0, -1), to: a, from: value(), at: t };
  };

  const choose = (): Expr => {
    const test = binary(0);
    if (!is('?')) return test;
    const at = take();
    const yes = single();
    want(':');
    return { k: 'choose', test, yes, no: single(), at };
  };

  const binary = (least: number): Expr => {
    let a = unary();
    for (;;) {
      const t = cur();
      const rank = t.kind === 'op' ? RANK[t.text] : undefined;
      if (!rank || rank <= least) return a;
      take();
      const b = binary(rank);
      a = { k: 'binary', op: t.text, a, b, at: t };
    }
  };

  const unary = (): Expr => {
    const t = cur();
    if (t.kind === 'op') {
      if (['-', '+', '!', '~', '*', '&', '++', '--'].includes(t.text)) {
        take();
        const of = unary();
        if (t.text === '-' && of.k === 'num' && of.value !== 0) return { ...of, value: -of.value, at: t };
        return { k: 'unary', op: t.text, of, at: t };
      }
      if (t.text === '(' && castAhead()) {
        take();
        const type = stars(base().type);
        want(')');
        return { k: 'cast', to: type, args: [unary()], at: t };
      }
    }
    if (t.text === 'sizeof' && t.kind === 'name') {
      take();
      if (is('(') && typeAhead(1)) {
        take();
        const type = dimension(stars(base().type));
        want(')');
        return { k: 'size', type, at: t };
      }
      const of = unary();
      const room = of.k === 'name' ? known(of.name)?.room : undefined;
      if (room) return { k: 'binary', op: '*', a: room, b: { k: 'size', of: { k: 'unary', op: '*', of, at: t }, at: t }, at: t };
      return { k: 'size', of, at: t };
    }
    if (t.text === 'new' && t.kind === 'name') {
      take();
      const type = stars(base().type);
      if (eat('[')) {
        const n = expression();
        want(']');
        if (eat('(')) want(')');
        return { k: 'make', type, n, args: [], at: t };
      }
      return { k: 'make', type, args: is('(') ? callArgs() : [], at: t };
    }
    if (t.text === 'delete' && t.kind === 'name') {
      // What nobody uses any more goes by itself here.
      take();
      if (eat('[')) want(']');
      return { k: 'cast', to: VOID, args: [unary()], at: t };
    }
    return postfix(primary());
  };

  /** A type stands here, and nothing but a type up to the bracket. */
  const typeAhead = (n: number): boolean => {
    const t = peek(n);
    if (t.kind !== 'name' || !(types.has(t.text) || ['const', 'unsigned', 'signed', 'struct'].includes(t.text))) return false;
    for (let k = n; ; k++) {
      const u = peek(k);
      if (u.kind === 'name' && (types.has(u.text) || ['const', 'unsigned', 'signed', 'struct', 'volatile'].includes(u.text))) continue;
      if (u.text === '*' || u.text === '&') continue;
      return u.text === ')' || (u.text === '[' && k > n);
    }
  };
  const castAhead = () => typeAhead(1);

  const callArgs = (): Expr[] => {
    want('(');
    const args: Expr[] = [];
    while (!is(')')) {
      if (args.length && !eat(',')) {
        const t = cur();
        fail(t.kind === 'op' && t.text !== ';' ? t : t.after!, t.text === ';' || t.kind === 'end' ? 'Kapatan parantez ")" eksik.' : 'Değerlerin arasına virgül (,) konur. Virgül ya da kapatan parantez eksik.', t.text === ';' || t.kind === 'end' ? 'The closing bracket ")" is missing.' : 'Values are separated by commas (,). A comma or a closing bracket is missing.');
      }
      args.push(value());
    }
    take();
    return args;
  };

  const postfix = (e: Expr): Expr => {
    for (;;) {
      const t = cur();
      if (t.kind !== 'op') return e;
      if (t.text === '(') e = { k: 'call', of: e, args: callArgs(), at: e.k === 'member' ? e.at : e.at };
      else if (t.text === '[') {
        take();
        const at = expression();
        want(']');
        e = { k: 'index', of: e, i: at, at: t };
      } else if (t.text === '.' || t.text === '->') {
        take();
        const name = cur();
        if (name.kind !== 'name') fail(name, `"${t.text}" işaretinden sonra bir ad gelir.`, `A name follows after "${t.text}".`);
        take();
        e = { k: 'member', of: e, name: name.text, arrow: t.text === '->', at: name };
        if (POINTED.has(name.text) && is('<')) {
          take();
          const extra: Expr[] = [];
          while (!is('>')) {
            if (extra.length) want(',');
            extra.push(binary(RANK['>']!));
          }
          take();
          e = { k: 'call', of: e, args: [...extra, ...callArgs()], at: name };
        } else if (TYPED.has(name.text) && is('<') && typeStart(1)) {
          take();
          const type = stars(base().type);
          want('>');
          const args = callArgs();
          if (name.text === 'as' && type.k !== 'string') e = { k: 'cast', to: type, args: [e.of], at: name };
          else e = { k: 'call', of: { ...e, name: `${name.text}_${plainName(type)}` }, args, at: name };
        }
      } else if (t.text === '++' || t.text === '--') {
        take();
        e = { k: 'post', op: t.text, of: e, at: t };
      } else return e;
    }
  };

  const primary = (): Expr => {
    const t = cur();
    if (t.kind === 'number') {
      take();
      const [value, s] = [t.value!, t.suffix ?? ''];
      if (t.float || (s === 'f' && !/^0x/i.test(t.text))) return { k: 'num', value: s.includes('f') || sizes.double === 4 ? Math.fround(value) : value, type: types.get(s.includes('f') ? 'float' : 'double') as Num, at: t };
      const name = numberType(value, s, /^0[xXbB]?\d/.test(t.text) && t.text.length > 1);
      return { k: 'num', value, type: types.get(name) as Num, at: t };
    }
    if (t.kind === 'char') {
      take();
      const type = types.get('char') as Num;
      return { k: 'num', value: type.signed && t.value! > 127 ? t.value! - 256 : t.value!, type, at: t };
    }
    if (t.kind === 'text') {
      let bytes = '';
      while (cur().kind === 'text') bytes += take().bytes!;
      return { k: 'text', bytes, at: t };
    }
    if (t.text === '(') {
      take();
      const e = expression();
      if (!is(')')) fail(cur().after!, 'Kapatan parantez ")" eksik.', 'The closing bracket ")" is missing.');
      take();
      return e;
    }
    if (t.text === '[') return lambda();
    if (t.text === '{') return list();
    if (t.kind === 'name') {
      if (NOT_YET.has(t.text)) notYet(t);
      if (t.text === 'true' || t.text === 'false') {
        take();
        return { k: 'num', value: t.text === 'true' ? 1 : 0, type: BOOL, at: t };
      }
      if (t.text === 'nullptr' || t.text === 'NULL') {
        take();
        return { k: 'null', at: t };
      }
      if (t.text === 'this') {
        take();
        return { k: 'this', at: t };
      }
      if (/^(static|reinterpret|const)_cast$/.test(t.text)) {
        take();
        want('<');
        const type = stars(base().type);
        want('>');
        want('(');
        const e = expression();
        want(')');
        return { k: 'cast', to: type, args: [e], at: t };
      }
      // `Bounce2::Button()` makes a new one.
      if (is('::', 1) && types.has(peek(2).text) && is('(', 3)) {
        take();
        take();
        return primary();
      }
      if ((types.has(t.text) || t.text === 'unsigned') && (is('(', 1) || is('{', 1) || t.text === 'unsigned')) {
        const type = base().type;
        const args = is('{') ? (list() as Extract<Expr, { k: 'list' }>).items : callArgs();
        return { k: 'cast', to: type, args, at: t };
      }
      // B00001111 is a number with its bits written out.
      if (/^B[01]{1,8}$/.test(t.text) && !known(t.text)) {
        take();
        return { k: 'num', value: parseInt(t.text.slice(1), 2), type: INT, at: t };
      }
      if (WORDS.has(t.text)) fail(t, `"${t.text}" burada olmaz.`, `"${t.text}" cannot stand here.`);
      take();
      let name = t.text;
      if (name === 'std' && is('::') && STANDARD.has(peek().text)) {
        take();
        name = take().text;
        // `std::move(x)` only says that nobody needs x any more.
        if (name === 'move' && is('(')) return primary();
      }
      while (is('::') && peek().kind === 'name') {
        if (name === 'std') notYet(t);
        take();
        name += `::${take().text}`;
      }
      return { k: 'name', name, at: t };
    }
    const last = tokens[i - 1];
    const what = last && last.line === t.line ? ` ("${shown(last)}" işaretinden sonra)` : '';
    return fail(t, t.kind === 'end' ? 'Program burada yarım kalıyor.' : `Burada bir değer gerekiyor${what}, "${shown(t)}" yazıyor.`, t.kind === 'end' ? 'The program breaks off here.' : `A value is needed here, not "${shown(t)}".`);
  };

  /** The kind of a type in one word, for functions that take a type between < and >. */
  const plainName = (t: Type): string => (isNum(t) ? (t.name === 'bool' ? 'bool' : t.float ? 'float' : 'int') : t.k === 'string' || isChars(t) ? 'text' : typeName(t).replace(/\W/g, ''));

  /** The smallest type that a written number fits in. */
  const numberType = (value: number, suffix: string, coded: boolean): string => {
    const u = suffix.includes('u');
    const l = suffix.split('l').length - 1;
    const wide = 2 ** (sizes.int * 8);
    if (!l && value < wide / 2 && !u) return 'int';
    if (!l && value < wide && (u || coded)) return 'unsigned int';
    if (l < 2 && value < 2 ** 31 && !u) return 'long';
    if (l < 2 && value < 2 ** 32 && (u || coded)) return 'unsigned long';
    return u ? 'unsigned long long' : 'long long';
  };

  const lambda = (): Expr => {
    const at = take();
    const taking: Taking = { names: new Map(), self: false, mutable: false };
    for (let first = true; !is(']'); first = false) {
      if (!first) want(',');
      const t = cur();
      if (first && (is('&') || is('=')) && (is(']', 1) || is(',', 1))) taking.all = take().text as '&' | '=';
      else if (eat('this')) taking.self = true;
      else {
        const itself = eat('&');
        const name = nameToken(['bir değişken', 'variable']);
        if (is('=')) notYet(cur());
        taking.names.set(name.text, itself);
      }
      if (cur().kind === 'end') fail(t, 'Kapatan köşeli parantez "]" eksik.', 'The closing square bracket "]" is missing.');
    }
    take();
    const list = is('(') ? params() : [];
    while (IGNORED.has(cur().text)) if (take().text === 'mutable') taking.mutable = true;
    const ret = eat('->') ? stars(base().type) : ({ k: 'auto' } as Type);
    const fn: Fn = { name: `[${at.line}]`, at, ret, params: list };
    takings.set(fn, taking);
    const outer = inside;
    inside = fn;
    scopes.push(new Map(list.map((p) => [p.name, { type: p.type }])));
    fn.body = block();
    scopes.pop();
    inside = outer;
    return { k: 'lambda', fn, at };
  };

  // Statements

  const block = (): Stmt & { k: 'block' } => {
    const at = want('{');
    scopes.push(new Map());
    const list: Stmt[] = [];
    while (!is('}')) {
      if (cur().kind === 'end') fail(at, 'Bu "{" kapanmıyor.', 'This "{" is never closed.');
      list.push(statement());
    }
    scopes.pop();
    return { k: 'block', list, at, end: take() };
  };

  /** Notes a variable, so that later sizes can count on it. */
  const note = (d: Decl): void => {
    const value = d.isConst && d.init && isNum(d.type) ? fold(d.init) : undefined;
    scopes.at(-1)!.set(d.name, { type: d.type, ...(value !== undefined && { value: isWhole(d.type) ? Math.trunc(value) : value }) });
  };

  const declaration = (): Decl[] => {
    const first = cur();
    const { type, isStatic, isConst } = base();
    const out: Decl[] = [];
    if (is(';')) return out;
    do {
      const full = stars(type);
      open = isStatic ? undefined : {};
      const { at, type: t } = declarator(full);
      const { room } = open ?? {};
      open = undefined;
      if (room && t.k === 'array') {
        // `char words[length + 1];`: made when the program comes by, and used through its address.
        if (is('=') || is('{')) fail(cur(), 'Boyu program çalışırken belli olan bir liste burada değer alamaz. Değerleri sonra bir döngüyle ver.', 'A list whose length is only known while the program runs cannot get its values here. Set them in a loop.');
        const d: Decl = { name: at.text, type: { k: 'ptr', to: t.of }, at, init: { k: 'make', type: t.of, n: room, args: [], at }, isStatic, isConst: false };
        note(d);
        scopes.at(-1)!.get(d.name)!.room = room;
        out.push(d);
        continue;
      }
      if (is('(') && t === full) {
        // `int add(int a) {` in the middle of a function.
        if (is(')', 1) || typeStart(1)) {
          let k = 0;
          for (let depth = 0; ; k++) {
            if (is('(', k)) depth++;
            if (is(')', k) && --depth === 0) break;
            if (peek(k).kind === 'end') break;
          }
          if (is('{', k + 1)) fail(at, `"${at.text}" bir fonksiyonun içinde başlıyor. Ondan önceki fonksiyonun sonunda "}" eksik olabilir.`, `"${at.text}" starts inside of another function. The function before it may lack its "}".`);
          if (is(')', 1)) fail(cur(), `"${at.text}" bir değişkense parantezleri sil.`, `If "${at.text}" is a variable, remove the brackets.`);
        }
        const d: Decl = { name: at.text, type: t, at, args: callArgs(), isStatic, isConst };
        note(d);
        out.push(d);
        continue;
      }
      let init: Expr | undefined;
      if (eat('=')) init = value();
      else if (is('{')) init = list();
      const d: Decl = { name: at.text, type: sized(t, init, at), at, ...(init && { init }), isStatic, isConst };
      if (d.type.k === 'void') fail(first, `"${at.text}" değişkeninin türü "void" olamaz.`, `The variable "${at.text}" cannot have the type "void".`);
      note(d);
      out.push(d);
    } while (eat(','));
    return out;
  };

  const condition = (what: string): Expr => {
    if (!is('(')) fail(cur(), `"${what}" sözcüğünden sonra parantez gelir: ${what} (…)`, `A bracket follows after "${what}": ${what} (…)`);
    take();
    const e = expression();
    if (!is(')')) fail(cur().after!, 'Kapatan parantez ")" eksik.', 'The closing bracket ")" is missing.');
    take();
    if (e.k === 'assign' && !e.op) warn(e.at, 'Tek "=" değer verir, karşılaştırmaz. Karşılaştırmak için "==" yaz.', 'A single "=" sets a value. Write "==" to compare.');
    return e;
  };
  /** `if (x);` does nothing, which is nearly never wanted. */
  const body = (what: string): Stmt => {
    if (is(';') && what !== 'while' && what !== 'for' && peek().text === '{') warn(cur(), `Bu noktalı virgül "${what}" satırını burada bitiriyor; altındaki bölüm her zaman çalışır.`, `This semicolon ends the "${what}" here; the block below always runs.`);
    scopes.push(new Map());
    const s = statement();
    scopes.pop();
    return s;
  };

  const statement = (): Stmt => {
    const at = cur();
    if (at.kind === 'op') {
      if (at.text === '{') return block();
      if (at.text === ';') return { k: 'empty', at: take() };
    }
    if (at.kind === 'name') {
      switch (at.text) {
        case 'if': {
          take();
          eat('constexpr');
          const test = condition('if');
          if (is('then')) fail(cur(), 'Burada "then" yazılmaz, sil.', 'There is no "then" in this language, remove it.');
          const yes = body('if');
          if (!is('else')) return { k: 'if', test, yes, at };
          take();
          if (is('(')) fail(cur(), '"else" koşul almaz. Koşul için "else if (…)" yaz.', '"else" takes no condition. Write "else if (…)".');
          return { k: 'if', test, yes, no: body('else'), at };
        }
        case 'else':
          return fail(at, 'Bu "else" için bir "if" yok. Araya fazladan ";" ya da "}" girmiş olabilir.', 'This "else" has no "if". There may be a ";" or "}" too many before it.');
        case 'while': {
          take();
          const test = condition('while');
          return { k: 'while', test, body: body('while'), at };
        }
        case 'do': {
          take();
          const inner = body('do');
          if (!is('while')) fail(cur(), '"do { … }" bölümünden sonra "while (…);" gelir.', '"while (…);" follows after "do { … }".');
          take();
          const test = condition('while');
          semicolon();
          return { k: 'do', test, body: inner, at };
        }
        case 'for':
          return loop();
        case 'switch':
          return choice();
        case 'break':
        case 'continue':
          take();
          semicolon();
          return { k: at.text, at } as Stmt;
        case 'return': {
          take();
          if (eat(';')) return { k: 'return', at };
          const e = value();
          semicolon();
          return { k: 'return', e, at };
        }
        case 'case':
        case 'default':
          return fail(at, `"${at.text}" yalnız "switch" bölümünün içinde olur.`, `"${at.text}" only works inside of a "switch".`);
        case 'typedef':
        case 'using':
          alias();
          return { k: 'empty', at };
      }
      if (typeStart()) {
        const list = declaration();
        semicolon();
        return { k: 'decl', list, at };
      }
      // Two names in a row: the first one was meant to be a type.
      if (peek().kind === 'name' && !WORDS.has(at.text) && peek().line === at.line) unknownType(at);
    }
    const e = expression();
    if (e.k === 'binary' && e.op === '==') warn(e.at, '"==" karşılaştırır ve sonucu burada kullanılmıyor. Değer vermek için "=" yaz.', '"==" compares, and nothing uses the result. Write "=" to set a value.');
    semicolon();
    return { k: 'expr', e, at };
  };

  const loop = (): Stmt => {
    const at = take();
    want('(');
    scopes.push(new Map());
    let first: Stmt | undefined;
    const start = cur();
    if (!is(';')) {
      if (typeStart()) {
        const list = declaration();
        if (list.length === 1 && is(':')) {
          take();
          const of = expression();
          want(')');
          const inner = body('for');
          scopes.pop();
          return { k: 'each', item: list[0]!, list: of, body: inner, at };
        }
        first = { k: 'decl', list, at: start };
      } else first = { k: 'expr', e: expression(), at: start };
    }
    if (is(',')) fail(cur(), 'for bölümleri noktalı virgülle ayrılır: for (int i = 0; i < 5; i++)', 'The parts of a for are separated by semicolons: for (int i = 0; i < 5; i++)');
    if (!is(';')) fail(cur().after!, 'for üç bölümlüdür ve noktalı virgülle ayrılır: for (int i = 0; i < 5; i++)', 'A for has three parts with semicolons between them: for (int i = 0; i < 5; i++)');
    take();
    const test = is(';') ? undefined : expression();
    if (!is(';')) fail(cur().after!, 'for üç bölümlüdür ve noktalı virgülle ayrılır: for (int i = 0; i < 5; i++)', 'A for has three parts with semicolons between them: for (int i = 0; i < 5; i++)');
    take();
    const step = is(')') ? undefined : expression();
    want(')');
    if (is(';') && peek().text === '{') warn(cur(), 'Bu noktalı virgül döngüyü burada bitiriyor; altındaki bölüm yalnız bir kez çalışır.', 'This semicolon ends the loop here; the block below runs only once.');
    const inner = body('for');
    scopes.pop();
    return { k: 'for', ...(first && { first }), ...(test && { test }), ...(step && { step }), body: inner, at };
  };

  const choice = (): Stmt => {
    const at = take();
    const of = condition('switch');
    want('{');
    scopes.push(new Map());
    const cases: Extract<Stmt, { k: 'switch' }>['cases'] = [];
    while (!is('}')) {
      const t = cur();
      if (is('case')) {
        take();
        const test = choose();
        if (is('...')) notYet(cur());
        if (!is(':')) fail(cur().after!, '"case" satırı iki noktayla biter: case 1:', 'A "case" line ends with a colon: case 1:');
        take();
        cases.push({ test, at: t, body: [] });
      } else if (is('default')) {
        take();
        want(':');
        cases.push({ at: t, body: [] });
      } else if (!cases.length) fail(t, 'switch bölümü "case" ile başlar.', 'A switch starts with a "case".');
      else cases.at(-1)!.body.push(statement());
    }
    take();
    scopes.pop();
    return { k: 'switch', of, cases, at };
  };

  const alias = (): void => {
    if (take().text === 'using') {
      if (is('namespace')) {
        while (!eat(';')) take();
        return;
      }
      const name = nameToken(['bir tür', 'type']);
      want('=');
      const type = stars(base().type);
      types.set(name.text, is('(') && is('*', 1) ? param(type).type : type);
    } else {
      const { type } = base();
      // `typedef struct Data { … } Data;` only says its name once more.
      if (type.k === 'struct' && cur().text === type.name && is(';', 1)) take();
      else {
        const d = declarator(stars(type));
        types.set(d.at.text, d.type);
        if (type.k === 'struct' && type.name.startsWith('struct ')) type.name = d.at.text;
      }
    }
    semicolon();
  };

  // The program

  while (cur().kind !== 'end') {
    const at = cur();
    if (eat(';')) continue;
    if (at.kind === 'name' && NOT_YET.has(at.text)) notYet(at);
    if (at.kind === 'name' && (at.text === 'typedef' || at.text === 'using')) {
      alias();
      continue;
    }
    // Blinker::Blinker(int p) : pin(p) { … }
    const owner = at.kind === 'name' ? types.get(at.text) : undefined;
    if (owner?.k === 'struct' && is('::', 1) && peek(2).text === at.text && is('(', 3)) {
      i += 3;
      define(owner, owner.makers, functionRest(at.text, at, VOID, owner));
      continue;
    }
    if (!typeStart()) {
      if (at.kind === 'name' && peek().kind === 'name' && peek().line === at.line && !WORDS.has(at.text)) unknownType(at);
      if (at.text === '}') fail(at, 'Fazladan bir "}" var.', 'There is one "}" too many.');
      if (at.kind === 'name' && is('(', 1)) {
        let k = 1;
        for (let depth = 0; peek(k).kind !== 'end'; k++) {
          if (is('(', k)) depth++;
          if (is(')', k) && --depth === 0) break;
        }
        if (is('{', k + 1)) fail(at, `Fonksiyonun önünde türü eksik. Değer vermiyorsa: void ${at.text}(…)`, `The function lacks its type. If it gives nothing back: void ${at.text}(…)`);
      }
      fail(at, 'Bu satır bir fonksiyonun dışında kalmış. Komutlar setup() ya da loop() gibi bir fonksiyonun { } parantezleri arasında durur.', 'This line stands outside of any function. Commands belong between the { } of a function such as setup() or loop().');
    }
    const begin = i;
    const { type, isStatic, isConst, isExtern } = base();
    const stays = tokens.slice(begin, i).some((t) => /^RTC_\w+_ATTR$/.test(t.text));
    if (eat(';')) continue;
    let ended = false;
    do {
      const full = stars(type);
      const own = cur().kind === 'name' ? types.get(cur().text) : undefined;
      if (own?.k === 'struct' && is('::', 1)) {
        i += 2;
        const name = nameToken(['bir fonksiyon', 'function']);
        const long = `${own.name}::${name.text}`;
        // `int Counter::total = 0;`
        const shared = program.globals.find((g) => g.name === long);
        if (shared && !is('(')) {
          const init = eat('=') ? value() : is('{') ? list() : undefined;
          if (init) shared.init = init;
          continue;
        }
        const fixed = program.functions.findIndex((f) => f.name === long);
        if (fixed >= 0) {
          const fn = functionRest(long, name, full);
          program.functions[fixed] = { ...fn, within: own };
          ended = true;
          break;
        }
        define(own, own.methods, functionRest(name.text, name, full, own));
        ended = true;
        break;
      }
      const d = declarator(full);
      if (is('(') && d.type === full && (is(')', 1) || typeStart(1) || (is('void', 1) && is(')', 2)))) {
        const fn = functionRest(d.at.text, d.at, full);
        if (fn.body) {
          const twin = program.functions.find((f) => f.name === fn.name && f.body && f.params.length === fn.params.length && f.params.every((p, n) => typeName(p.type) === typeName(fn.params[n]!.type)));
          if (twin) fail(fn.at, `"${fn.name}" fonksiyonu iki kez yazılmış. İlki ${twin.at.line}. satırda.`, `The function "${fn.name}" is written twice. The first one is in line ${twin.at.line}.`);
          program.functions.push(fn);
        }
        ended = true;
        break;
      }
      if (is('(') && peek(1).kind === 'name' && peek(2).kind === 'name') unknownType(peek(1));
      let decl: Decl;
      if (is('(')) decl = { name: d.at.text, type: d.type, at: d.at, args: callArgs(), isStatic, isConst, stays };
      else {
        let init: Expr | undefined;
        if (eat('=')) init = value();
        else if (is('{')) init = list();
        if (isExtern && !init) continue;
        decl = { name: d.at.text, type: sized(d.type, init, d.at), at: d.at, ...(init && { init }), isStatic, isConst, stays };
      }
      if (decl.type.k === 'void') fail(d.at, `"${d.at.text}" değişkeninin türü "void" olamaz.`, `The variable "${d.at.text}" cannot have the type "void".`);
      const twin = program.globals.find((g) => g.name === decl.name);
      if (twin) fail(d.at, `"${decl.name}" iki kez tanımlanmış. İlki ${twin.at.line}. satırda.`, `"${decl.name}" is declared twice. The first one is in line ${twin.at.line}.`);
      note(decl);
      program.globals.push(decl);
    } while (eat(','));
    if (!ended) semicolon();
  }
  return program;

  /** Puts the body of a method that stands outside of its class into the class. */
  function define(owner: Struct, among: Fn[], fn: Fn): void {
    const n = among.findIndex((f) => !f.body && f.params.length === fn.params.length);
    if (n < 0) fail(fn.at, `"${owner.name}" sınıfında böyle bir "${fn.name}" yok. Sınıfın içine de yazılmalı.`, `The class "${owner.name}" has no such "${fn.name}". It has to be named inside of the class too.`);
    // Default values stand in the class only.
    fn.params.forEach((p, k) => {
      const init = among[n]!.params[k]!.init;
      if (init && !p.init) p.init = init;
    });
    among[n] = fn;
  }
}
