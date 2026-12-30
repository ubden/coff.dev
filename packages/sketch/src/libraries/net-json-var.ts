import { takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { chars } from './net-base.ts';
import { compared, copyJson, jsonOf, Place, readJson, writeJson, type Json } from './net-json.ts';

/** Numbers of this library are doubles, and up to 15 digits of them are written. */
const exact = (n: number): string => (Number.isFinite(n) ? String(Number(n.toPrecision(15))).replace('e+', 'e') : 'null');

/** A value of any kind. Taken out of another one it is a copy, except where the program writes to it: `a["b"]["c"] = 1`. */
class Var {
  readonly place: Place;
  constructor(place = Place.fresh()) {
    this.place = place;
  }
  static of(v: Json | undefined): Var {
    const one = new Var();
    if (v !== undefined) one.place.put(copyJson(v));
    return one;
  }
  get value(): Json | undefined {
    return this.place.get();
  }
  /** What Serial.println(value) shows: a text has its quotes. */
  toText = (): string => (this.value === undefined ? '' : writeJson(this.value, '', '', exact));
  truth = (): boolean => this.value === true;
  get kind(): string {
    const v = this.value;
    return v === undefined ? 'undefined' : v === null ? 'null' : Array.isArray(v) ? 'array' : v instanceof Map ? 'object' : typeof v;
  }
}

const set = (m: Machine, a: Var, v: unknown, t: Type) => a.place.put(jsonOf(m, v, t));
const compares = Object.fromEntries((['==', '!='] as const).map((sign) => [`bool operator${sign}(any other)`, (m: Machine, a: Var, v: unknown, t: Type) => (compared(m, a.place, v, t) === 0) === (sign === '==')]));
const VAR: LibClass = {
  make: {
    '()': () => new Var(),
    '(any value)': (m: Machine, v: unknown, t: Type) => Var.of(jsonOf(m, v, t)),
  },
  methods: {
    'bool truth()': (_m: Machine, a: Var) => a.truth(),
    'double as_number()': (_m: Machine, a: Var) => (typeof a.value === 'number' ? a.value : typeof a.value === 'boolean' ? Number(a.value) : NaN),
    'bool as_bool()': (_m: Machine, a: Var) => a.truth(),
    'const char* as_chars()': (_m: Machine, a: Var) => (typeof a.value === 'string' ? chars(a.value) : 0),
    'JSONVar as_JSONVar()': (_m: Machine, a: Var) => Var.of(a.value),
    'JSONVar operator[](text name)': (_m: Machine, a: Var, name: string) => new Var(a.place.named(name)),
    'JSONVar operator[](int i)': (_m: Machine, a: Var, i: number) => new Var(a.place.at(i)),
    'JSONVar operator[](JSONVar name)': (_m: Machine, a: Var, { value }: Var) => new Var(typeof value === 'number' ? a.place.at(value) : a.place.named(String(value ?? ''))),
    'void operator=(any value)': set,
    'void operator=(JSONVar value)': (_m: Machine, a: Var, b: Var) => a.place.put(copyJson(b.value ?? null)),
    ...(compares as Functions),
    'bool operator==(JSONVar other)': (_m: Machine, a: Var, b: Var) => a.toText() === b.toText(),
    'bool operator!=(JSONVar other)': (_m: Machine, a: Var, b: Var) => a.toText() !== b.toText(),
    'int length()': (_m: Machine, { value }: Var) => (typeof value === 'string' || Array.isArray(value) ? value.length : value instanceof Map ? value.size : -1),
    'JSONVar keys()': (_m: Machine, { value }: Var) => (value instanceof Map ? Var.of([...value.keys()]) : new Var()),
    'bool hasOwnProperty(text name)': (_m: Machine, { value }: Var, name: string) => value instanceof Map && value.has(name),
  },
};

const read = (m: Machine, _j: unknown, text: string): Var => {
  takes(m, 200 + text.length * 10, 20 + text.length * 0.5);
  const { value, problem } = readJson(text);
  if (!problem) return Var.of(value);
  m.world.note('json invalid', `Bu metin JSON değil ya da yarıda bitiyor: ${text.slice(0, 60)}`, `This text is not JSON or ends too early: ${text.slice(0, 60)}`);
  return new Var();
};
const write = (m: Machine, _j: unknown, a: Var): string => {
  const text = a.toText();
  takes(m, 100 + text.length * 8, 10 + text.length * 0.4);
  return text;
};
const kind = (_m: Machine, _j: unknown, a: Var): string => a.kind;
/** The JSON library of Arduino. Its words are the ones of JavaScript. */
export const ARDUINO_JSON_VAR: Library = {
  classes: { JSONVar: VAR, JSONClass: { make: {}, methods: { 'JSONVar parse(text words)': read, 'String stringify(JSONVar value)': write, 'String typeof(JSONVar value)': kind, 'String typeof_(JSONVar value)': kind } } },
  objects: { JSON: ['JSONClass', () => ({})], undefined: ['JSONVar', () => new Var()] },
  code: 'const char* null = 0;',
};
