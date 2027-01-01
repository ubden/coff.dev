import { COMPUTER } from '../native.ts';
import { ERRNO } from '../show.ts';
import { ATTRIBUTE_ERROR, BUILTINS_3, Class, Exc, EXCEPTION, IMPORT_ERROR, INDEX_ERROR, KEY_ERROR, Module, NAME_ERROR, OS_ERROR, OVERFLOW_ERROR, RUNTIME_ERROR, Tuple, TYPE_ERROR, UNICODE_ERROR, VALUE_ERROR, ZERO_DIVISION_ERROR, type Value } from '../value.ts';

/** The exceptions that only Python 3 has, and its words for mistakes. */

const cls = (name: string, base: Class): Class => {
  const c = new Class(name, [base]);
  BUILTINS_3.set(name, c);
  return c;
};
export const MODULE_NOT_FOUND_ERROR = cls('ModuleNotFoundError', IMPORT_ERROR);
export const UNBOUND_LOCAL_ERROR = cls('UnboundLocalError', NAME_ERROR);
export const RECURSION_ERROR = cls('RecursionError', RUNTIME_ERROR);
export const UNICODE_DECODE_ERROR = cls('UnicodeDecodeError', UNICODE_ERROR);
export const UNICODE_ENCODE_ERROR = cls('UnicodeEncodeError', UNICODE_ERROR);
cls('BufferError', EXCEPTION);
cls('ReferenceError', EXCEPTION);
/** Several at once, such as from a TaskGroup of asyncio: `ExceptionGroup('words', [errors])`. */
export const EXCEPTION_GROUP = cls('ExceptionGroup', EXCEPTION);
cls('SystemError', EXCEPTION);

export const FILE_NOT_FOUND_ERROR = cls('FileNotFoundError', OS_ERROR);
export const FILE_EXISTS_ERROR = cls('FileExistsError', OS_ERROR);
export const PERMISSION_ERROR = cls('PermissionError', OS_ERROR);
export const IS_A_DIRECTORY_ERROR = cls('IsADirectoryError', OS_ERROR);
export const NOT_A_DIRECTORY_ERROR = cls('NotADirectoryError', OS_ERROR);
export const TIMEOUT_ERROR = cls('TimeoutError', OS_ERROR);
export const BLOCKING_IO_ERROR = cls('BlockingIOError', OS_ERROR);
export const CONNECTION_ERROR = cls('ConnectionError', OS_ERROR);
export const CONNECTION_REFUSED_ERROR = cls('ConnectionRefusedError', CONNECTION_ERROR);
export const CONNECTION_RESET_ERROR = cls('ConnectionResetError', CONNECTION_ERROR);
export const CONNECTION_ABORTED_ERROR = cls('ConnectionAbortedError', CONNECTION_ERROR);
export const BROKEN_PIPE_ERROR = cls('BrokenPipeError', CONNECTION_ERROR);
// Two more names for the same thing.
BUILTINS_3.set('IOError', OS_ERROR);
BUILTINS_3.set('EnvironmentError', OS_ERROR);

export const WARNING = cls('Warning', EXCEPTION);
export const USER_WARNING = cls('UserWarning', WARNING);
export const RUNTIME_WARNING = cls('RuntimeWarning', WARNING);
export const DEPRECATION_WARNING = cls('DeprecationWarning', WARNING);
cls('PendingDeprecationWarning', WARNING);
cls('FutureWarning', WARNING);
cls('SyntaxWarning', WARNING);
cls('ImportWarning', WARNING);
cls('ResourceWarning', WARNING);

/** The exceptions inside of an ExceptionGroup. */
export const groupOf = (e: Exc): Exc[] => ((v) => (Array.isArray(v) ? v : v instanceof Tuple ? v.items : []).filter((x): x is Exc => x instanceof Exc))(e.args[1]);

/** What Linux calls its errors, with the exception for each. */
const SYSTEM: Record<number, [words: string, cls?: Class]> = {
  [ERRNO['EPERM']!]: ['Operation not permitted', PERMISSION_ERROR],
  [ERRNO['ENOENT']!]: ['No such file or directory', FILE_NOT_FOUND_ERROR],
  [ERRNO['EIO']!]: ['Input/output error'],
  [ERRNO['EBADF']!]: ['Bad file descriptor'],
  [ERRNO['EAGAIN']!]: ['Resource temporarily unavailable', BLOCKING_IO_ERROR],
  [ERRNO['ENOMEM']!]: ['Cannot allocate memory'],
  [ERRNO['EACCES']!]: ['Permission denied', PERMISSION_ERROR],
  16: ['Device or resource busy'],
  [ERRNO['EEXIST']!]: ['File exists', FILE_EXISTS_ERROR],
  [ERRNO['ENODEV']!]: ['No such device'],
  [ERRNO['ENOTDIR']!]: ['Not a directory', NOT_A_DIRECTORY_ERROR],
  [ERRNO['EISDIR']!]: ['Is a directory', IS_A_DIRECTORY_ERROR],
  [ERRNO['EINVAL']!]: ['Invalid argument'],
  [ERRNO['ENOSPC']!]: ['No space left on device'],
  32: ['Broken pipe', BROKEN_PIPE_ERROR],
  39: ['Directory not empty'],
  [ERRNO['EOPNOTSUPP']!]: ['Operation not supported'],
  [ERRNO['EADDRINUSE']!]: ['Address already in use'],
  [ERRNO['ECONNABORTED']!]: ['Software caused connection abort', CONNECTION_ABORTED_ERROR],
  [ERRNO['ECONNRESET']!]: ['Connection reset by peer', CONNECTION_RESET_ERROR],
  [ERRNO['ENOTCONN']!]: ['Transport endpoint is not connected'],
  [ERRNO['ETIMEDOUT']!]: ['Connection timed out', TIMEOUT_ERROR],
  [ERRNO['ECONNREFUSED']!]: ['Connection refused', CONNECTION_REFUSED_ERROR],
  [ERRNO['EHOSTUNREACH']!]: ['No route to host'],
  121: ['Remote I/O error'],
};
export const strerror = (n: number): string => SYSTEM[n]?.[0] ?? `Unknown error ${n}`;
/** The class that `OSError(2, '...')` really makes. */
export const systemClass = (n: Value): Class => (typeof n === 'number' ? SYSTEM[n]?.[1] : undefined) ?? OS_ERROR;

/** Python 3.13 sees when a file of the person has the name of a module: https://docs.python.org/3.13/whatsnew/3.13.html#improved-error-messages */
function renaming(of: Module): string {
  const file = fileOf(of);
  // Only files beside the program can stand in the way of others.
  if (!/^\/home\/pi\/[^/]+(\/__init__)?\.py$/.test(file) || of.name.includes('.')) return '';
  if (COMPUTER.has(of.name) && !ADDED.test(of.name)) return ` (consider renaming '${file}' since it has the same name as the standard library module named '${of.name}' and prevents importing that standard library module)`;
  return of.busy ? ` (consider renaming '${file}' if it has the same name as a library you intended to import)` : '';
}

const SIGNS: Record<string, string> = { add: '+', sub: '-', mul: '*', truediv: '/', floordiv: '//', mod: '%', pow: '** or pow()', matmul: '@', and: '&', or: '|', xor: '^', lshift: '<<', rshift: '>>', lt: '<', gt: '>', le: '<=', ge: '>=' };
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
/** What MicroPython calls some kinds, and what Python 3 calls them. */
const kind = (name: string): string => ({ bound_method: 'method', dict_view: 'dict_keys', iterator: 'generator' })[name] ?? name;

type Words = string | [cls: Class, words: string];
/** From the words of MicroPython to those of Python 3.13. `how`: what stands in `about`, for example how a function is called. */
const WORDS: readonly [Class, RegExp, (m: RegExpExecArray, how: string | undefined, exc: Exc) => Words][] = [
  [IMPORT_ERROR, /^can't import name (.*)$/, (m, _, { of }) => `cannot import name '${m[1]}' from ${of instanceof Module && of.busy ? 'partially initialized module ' : ''}'${of instanceof Module ? of.name : ''}'${of instanceof Module && of.busy ? ' (most likely due to a circular import)' : ''} (${(of instanceof Module && fileOf(of)) || 'unknown location'})`],
  [ATTRIBUTE_ERROR, /^'module' object has no attribute '(.*)'$/, (m, _, { of }) => `module '${of instanceof Module ? of.name : ''}' has no attribute '${m[1]}'${of instanceof Module ? renaming(of) : ''}`],
  [ATTRIBUTE_ERROR, /^'(bound_method|function)' object has no attribute '(.*)'$/, (m) => `'${kind(m[1]!)}' object has no attribute '${m[2]}'`],
  [ATTRIBUTE_ERROR, /^unreadable attribute$/, () => 'property has no getter'],
  [NAME_ERROR, /^name '(.*)' isn't defined$/, (m) => `name '${m[1]}' is not defined`],
  [NAME_ERROR, /^local variable referenced/, (_, name) => [UNBOUND_LOCAL_ERROR, `cannot access local variable '${name}' where it is not associated with a value`]],
  [IMPORT_ERROR, /^no module named ('.*)$/, (m) => [MODULE_NOT_FOUND_ERROR, `No module named ${m[1]}`]],
  [RUNTIME_ERROR, /^maximum recursion depth exceeded$/, (m) => [RECURSION_ERROR, m[0]]],
  [RUNTIME_ERROR, /^super\(\): can't find self$/, () => 'super(): no arguments'],
  [ZERO_DIVISION_ERROR, /^divide by zero$/, () => 'division by zero'],
  [KEY_ERROR, /^pop from an empty set$|^popitem.*/, (m) => m[0]],
  [OVERFLOW_ERROR, /^can't convert inf to int$/, () => 'cannot convert float infinity to integer'],
  [OVERFLOW_ERROR, /^buffer too small$/, () => 'int too big to convert'],

  [TYPE_ERROR, /^unsupported types for __(i?)(.*)__: '(.*)', '(.*)'$/, (m) => {
    const [, change, op, a, b] = m as unknown as [string, string, string, string, string];
    if (op === 'add' && ['str', 'bytes', 'list', 'tuple'].includes(a) && !(change && a === 'list')) return a === 'bytes' ? `can't concat ${kind(b)} to bytes` : `can only concatenate ${a} (not "${kind(b)}") to ${a}`;
    if (op === 'mul' && [a, b].some((x) => ['str', 'list', 'tuple', 'bytes'].includes(x))) return `can't multiply sequence by non-int of type '${kind(['str', 'list', 'tuple', 'bytes'].includes(a) ? b : a)}'`;
    if (/^(lt|gt|le|ge)$/.test(op)) return `'${SIGNS[op]}' not supported between instances of '${kind(a)}' and '${kind(b)}'`;
    return `unsupported operand type(s) for ${SIGNS[op] ?? op}${change && op !== 'pow' ? '=' : ''}: '${kind(a)}' and '${kind(b)}'`;
  }],
  [TYPE_ERROR, /^unsupported type for __hash__: '(.*)'$/, (m) => `unhashable type: '${m[1]}'`],
  [TYPE_ERROR, /^unsupported type for __abs__: '(.*)'$/, (m) => `bad operand type for abs(): '${kind(m[1]!)}'`],
  [TYPE_ERROR, /^unsupported type for __(neg|pos|invert)__: '(.*)'$/, (m) => `bad operand type for unary ${{ neg: '-', pos: '+', invert: '~' }[m[1] as 'neg']}: '${kind(m[2]!)}'`],
  [TYPE_ERROR, /^can't convert '(.*)' object to str implicitly$/, (m) => `expected str, not ${kind(m[1]!)}`],
  [TYPE_ERROR, /^can't convert (.*) to int$/, (m, how) => how === 'int()' ? `int() argument must be a string, a bytes-like object or a real number, not '${kind(m[1]!)}'` : `'${kind(m[1]!)}' object cannot be interpreted as an integer`],
  [TYPE_ERROR, /^can't convert (.*) to float$/, (m, how) => how === 'float()' ? `float() argument must be a string or a real number, not '${kind(m[1]!)}'` : `must be real number, not ${kind(m[1]!)}`],
  [TYPE_ERROR, /^'(.*)' object isn't (callable|iterable|subscriptable|an iterator|a mapping|reversible)$/, (m) => `'${kind(m[1]!)}' object is not ${m[2]}`],
  [TYPE_ERROR, /^'(.*)' object doesn't support item (assignment|deletion)$/, (m) => `'${kind(m[1]!)}' object does not support item ${m[2]}`],
  [TYPE_ERROR, /^object of type '(.*)' has no len\(\)$/, (m) => `object of type '${kind(m[1]!)}' has no len()`],
  [TYPE_ERROR, /^(str|list|tuple|range|bytes|bytearray|.*) indices must be integers, not (.*)$/, (m) => (m[1] === 'str' ? `string indices must be integers, not '${kind(m[2]!)}'` : m[1] === 'bytes' ? `byte indices must be integers or slices, not ${kind(m[2]!)}` : `${m[1]} indices must be integers or slices, not ${kind(m[2]!)}`)],
  [INDEX_ERROR, /^str index out of range$/, () => 'string index out of range'],
  [INDEX_ERROR, /^range index out of range$/, () => 'range object index out of range'],
  [TYPE_ERROR, /^object with buffer protocol required$/, () => 'a bytes-like object is required'],
  [TYPE_ERROR, /^join expects/, () => 'sequence item: expected str instance'],
  [TYPE_ERROR, /^format string didn't convert/, () => 'not all arguments converted during string formatting'],
  [TYPE_ERROR, /^format string needs more/, () => 'not enough arguments for format string'],
  [TYPE_ERROR, /^format needs a dict$/, () => 'format requires a mapping'],
  [TYPE_ERROR, /^pow\(\) with 3/, () => 'pow() 3rd argument not allowed unless all arguments are integers'],
  [TYPE_ERROR, /^object '(.*)' isn't a tuple or list$/, () => 'can only assign an iterable'],
  [TYPE_ERROR, /^type '(.*)' isn't an acceptable base type$/, (m) => `type '${m[1]}' is not an acceptable base type`],
  [TYPE_ERROR, /^isinstance\(\) arg 2 must/, () => 'isinstance() arg 2 must be a type, a tuple of types, or a union'],
  [TYPE_ERROR, /^issubclass\(\) arg 2 must/, () => 'issubclass() arg 2 must be a class, a tuple of classes, or a union'],
  [TYPE_ERROR, /^multiple bases have/, () => 'multiple bases have instance lay-out conflict'],
  [TYPE_ERROR, /^coroutine expected$/, () => 'a coroutine was expected'],
  // Functions of the libraries. Those of the program name themselves, see `fill` in runner.ts.
  [TYPE_ERROR, /^function doesn't take keyword arguments$/, (_, how) => `${called(how)} takes no keyword arguments`],
  [TYPE_ERROR, /^function got multiple values for argument '(.*)'$/, (m, how) => `${called(how)} got multiple values for argument '${m[1]}'`],
  [TYPE_ERROR, /^unexpected keyword argument '(.*)'$/, (m, how) => `${called(how)} got an unexpected keyword argument '${m[1]}'`],
  [TYPE_ERROR, /^'(.*)' argument required$/, (m, how) => `${called(how)} missing 1 required keyword-only argument: '${m[1]}'`],
  [TYPE_ERROR, /^function takes (\d+) positional arguments but (\d+) were given$/, (m, how) => {
    const [takes, given] = [Number(m[1]), Number(m[2])];
    if (given >= takes) return `${called(how)} takes ${plural(takes, 'positional argument')} but ${given} ${given === 1 ? 'was' : 'were'} given`;
    return missing(called(how), names(how).slice(-(takes - given)));
  }],
  [TYPE_ERROR, /^function expected at most (\d+) arguments, got (\d+)$/, (m, how) => `${called(how)} takes at most ${plural(Number(m[1]), 'argument')} (${m[2]} given)`],
  [TYPE_ERROR, /^function missing (\d+) required positional arguments$/, (m, how) => {
    const needed = names(how).filter((n) => !n.includes('=') && n !== '...');
    return missing(called(how), needed.slice(-Number(m[1])));
  }],

  [VALUE_ERROR, /^invalid syntax for integer with base (\d+)$/, (m, words) => `invalid literal for int() with base ${m[1]}: ${words}`],
  [VALUE_ERROR, /^dict update sequence has wrong length$/, (_, item) => (item?.includes(' ') ? `dictionary update sequence element ${item}` : [TYPE_ERROR, `cannot convert dictionary update sequence element ${item} to a sequence`])],
  [VALUE_ERROR, /^invalid syntax for number$/, (_, words) => `could not convert string to float: ${words}`],
  [VALUE_ERROR, /^need more than (\d+) values to unpack$/, (m, wanted) => `not enough values to unpack (expected ${wanted}, got ${m[1]})`],
  [VALUE_ERROR, /^arg is an empty sequence$/, (_, name) => `${name ?? 'min'}() iterable argument is empty`],
  [VALUE_ERROR, /^can't convert NaN to int$/, () => 'cannot convert float NaN to integer'],
  [VALUE_ERROR, /^slice step can't be zero$/, () => 'slice step cannot be zero'],
  [VALUE_ERROR, /^object not in sequence$/, (_, words) => words ?? 'list.index(x): x not in list'],
  [VALUE_ERROR, /^single '}' encountered/, () => "Single '}' encountered in format string"],
  [VALUE_ERROR, /^unmatched '{' in format$/, () => "expected '}' before end of string"],
  [VALUE_ERROR, /^invalid format specifier$/, () => 'Invalid format specifier'],
  [VALUE_ERROR, /^unknown format code/, (m) => `U${m.input.slice(1)}`],
  [VALUE_ERROR, /^can't switch from (.*)$/, (m) => `cannot switch from ${m[1]}`],
  [VALUE_ERROR, /^I\/O operation on closed file$/, (m) => `${m[0]}.`],
  [VALUE_ERROR, /^bytes value out of range$/, () => 'bytes must be in range(0, 256)'],
  [VALUE_ERROR, /^negative factorial$/, () => 'factorial() not defined for negative values'],
];

/** What pip or apt installs is in another folder than what comes with Python. */
const ADDED = /^(RPi|gpiozero|smbus|spidev|serial|PIL|RPLCD|w1thermsensor|adafruit|board|digitalio|busio|pwmio|microcontroller|neopixel|flask|requests)/;
/** Libraries that are a folder with many files. */
const FOLDERS = /^(RPi\.GPIO|gpiozero|smbus2|serial|PIL|RPLCD|w1thermsensor|adafruit_motor|flask|requests|asyncio|json|logging|urllib|http|collections)$/;
/** Where the file of a library is on Raspberry Pi OS. */
export const libraryFile = (name: string): string => `/usr/lib/${ADDED.test(name) ? 'python3/dist-packages' : 'python3.13'}/${name.replaceAll('.', '/')}${FOLDERS.test(name) ? '/__init__' : ''}.py`;
/** What is in the program python3 itself and has no file. */
const INSIDE = /^(_thread|array|atexit|binascii|builtins|errno|gc|itertools|math|select|sys|time|zlib)$/;
/** Where the file of a module is, or nothing. A program of the person has its whole path. */
export const fileOf = (of: Module): string => ((path) => (path.startsWith('/') ? path : path === 'null' || INSIDE.test(of.name) ? '' : libraryFile(of.name)))(String(of.get('__file__')));

const called = (how: string | undefined): string => `${/^\.?([^(]*)/.exec(how ?? 'function')?.[1] || 'function'}()`;
const names = (how: string | undefined): string[] => /\((.*)\)/s.exec(how ?? '')?.[1]?.split(', ').filter(Boolean) ?? [];
/** `f() missing 2 required positional arguments: 'a' and 'b'` */
export function missing(fn: string, names: readonly string[], sort = 'positional'): string {
  const list = names.map((n) => `'${n}'`);
  const all = list.length < 3 ? list.join(' and ') : `${list.slice(0, -1).join(', ')}, and ${list.at(-1)!}`;
  return `${fn} missing ${plural(names.length, `required ${sort} argument`)}: ${all}`;
}

/** Turns an exception that the language or a library raises into the one of Python 3. */
export function say(exc: Exc): Exc {
  const [first] = exc.args;
  let { cls } = exc;
  let args = exc.args;
  if (cls === OS_ERROR && typeof first === 'number') {
    cls = systemClass(first);
    if (args.length === 1) args = [first, strerror(first)];
  } else if (typeof first === 'string' && args.length === 1) {
    for (const [c, re, words] of WORDS) {
      const m = c === cls ? re.exec(first) : null;
      if (!m) continue;
      const now = words(m, exc.about, exc);
      [cls, args] = typeof now === 'string' ? [cls, [now]] : [now[0], [now[1]]];
      break;
    }
  }
  if (cls === exc.cls && args === exc.args) return exc;
  const { about, of, hint } = exc;
  return Object.assign(new Exc(cls, args), { about, of, hint, words: typeof first === 'string' ? first : undefined });
}
