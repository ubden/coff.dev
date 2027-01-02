import { LIBRARIES } from '@coff/sketch';
import type { Blank } from './types.ts';

/** Which classes can do what. The table of the libraries says it already, so a display that is new there has its blocks at once. */
const METHODS = new Map<string, Map<string, readonly [least: number, most: number]>>();
/** Objects that are there without a line in the program: Wire, SPI, WiFi. */
const THERE = new Map<string, string>([['Serial1', 'HardwareSerial'], ['Serial2', 'HardwareSerial'], ['Serial3', 'HardwareSerial']]);
/** The header that brings such an object. */
const HOME = new Map<string, string>();
for (const [header, lib] of Object.entries(LIBRARIES)) {
  for (const [name, { methods }] of Object.entries(lib.classes ?? {})) {
    let all = METHODS.get(name);
    if (!all) METHODS.set(name, (all = new Map()));
    for (const signature in methods) {
      const open = signature.indexOf('(');
      const method = signature.slice(signature.lastIndexOf(' ', open) + 1, open).replace(/^\*/, '');
      const takes = signature.slice(open + 1, signature.lastIndexOf(')')).split(',').filter((t) => t.trim());
      const [least, most] = all.get(method) ?? [99, 0];
      all.set(method, [Math.min(least, takes.filter((t) => !/=|\.\.\./.test(t)).length), signature.includes('...') ? 99 : Math.max(most, takes.length)]);
    }
  }
  for (const [name, [cls]] of Object.entries(lib.objects ?? {})) {
    // `undefined` is a word of Arduino_JSON and no thing to work with.
    if (name === 'Serial' || name === 'undefined') continue;
    THERE.set(name, cls);
    // FS.h has SPIFFS too, but SPIFFS.h is the one that people know.
    if (!HOME.has(name) || header === `${name}.h`) HOME.set(name, header);
  }
  // `BLEDevice::init()` is asked of the class itself, and that class is at home in BLEDevice.h.
  const own = header.slice(0, -2);
  if (/^\w+$/.test(own) && !HOME.has(own) && new RegExp(`\\bclass ${own}\\b`).test(lib.code ?? '')) HOME.set(own, header);
}

/** Classes that have all of these methods. */
export const able = (...methods: string[]): string[] => [...METHODS].filter(([, all]) => methods.every((m) => all.has(m))).map(([name]) => name);

/** What everything that can be printed to knows. */
const PRINTS = new Set(['print', 'println', 'printf', 'write']);
/** Does this class have this method, and does it take so many values? Of a class that is in no table nobody knows it. */
export function can(type: string, method: string, count?: number): boolean {
  const all = METHODS.get(type);
  if (!all) return true;
  if (PRINTS.has(method)) return all.has(method) || all.has('print');
  const takes = all.get(method);
  return !!takes && (count === undefined || (count >= takes[0] && count <= takes[1]));
}

/** What this code calls of the object in the blank `name`, and with how many values: `setCursor` and 2 for `$screen.setCursor($x, $y);`. */
export function callOf(code: string, name: string): [method: string, count?: number] | undefined {
  const [, method, rest] = new RegExp(`\\$${name}(?:\\.|->)(\\$?\\w+)(\\(.*)$`, 's').exec(code) ?? [];
  const count = rest && given(rest);
  return method === undefined ? undefined : typeof count === 'number' ? [method, count] : [method];
}
/** How many values stand in the bracket that this begins with. */
function given(code: string): number | undefined {
  if (code.startsWith('()')) return 0;
  if (code.includes('$$')) return undefined;
  let [depth, count] = [0, 1];
  for (const c of code.replace(/"[^"]*"|'[^']*'/g, '_')) {
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) break;
    else if (c === ',' && depth === 1) count++;
  }
  return count;
}

type Blanks = Readonly<Record<string, Blank>>;
/** Can an object of this class stand in the blank `name` of this code? For `$part.$what()` one of the choices is enough. */
export function fits(type: string, code: string, name: string, blanks: Blanks): boolean {
  const [method, count] = callOf(code, name) ?? [];
  if (method === undefined) return true;
  if (!method.startsWith('$')) return can(type, method, count);
  const choice = blanks[method.slice(1)];
  return choice?.is !== 'choice' || choice.of.some((c) => typeof c.code === 'string' && can(type, c.code, count));
}
/** Blanks that only take objects which can do what one of these ways asks for: a display with letters alone has no size of letters. */
export const fitting = (blanks: Blanks, codes: readonly string[]): Blanks =>
  Object.fromEntries(
    Object.entries(blanks).map(([name, b]) => {
      if (b.is !== 'name' || !b.types) return [name, b];
      const types = b.types.filter((t) => codes.some((c) => fits(t, c, name, blanks)));
      const { ready: all, ...rest } = b;
      const ready = all?.filter((n) => types.includes(THERE.get(n)!));
      return [name, { ...rest, types, ...(ready?.length && { ready }) }];
    }),
  );

/** Does this blank take nothing but an object that is made already? */
export const isObject = (b: Blank): b is Blank & { is: 'name' } => b.is === 'name' && (!!b.types || (b.of.length === 1 && b.of[0] === 'object'));

/** An object of one of these classes. */
export const one = (types: readonly string[]): Blank => {
  const ready = [...THERE].filter(([, cls]) => types.includes(cls)).map(([name]) => name);
  return { is: 'name', of: ['object'], types, ...(ready.length && { ready }) };
};

/** The class of an object that is simply there. */
export const classOfReady = (name: string): string | undefined => THERE.get(name);
/** The header for an object that no line of the program makes: `Wire` comes with Wire.h. */
export const headerOf = (name: string): string | undefined => HOME.get(name);
