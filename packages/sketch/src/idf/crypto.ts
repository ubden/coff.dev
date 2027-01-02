import { takes } from '../core.ts';
import { md5, sha1, sha256 } from '../hash.ts';
import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import { chars } from '../libraries/net-base.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { handleOf, put, thingOf } from './kit.ts';

/** The checksums and codes that come with the ESP32: mbedtls/…, esp_crc.h, esp_rom_crc.h, and base64.h of the Arduino core. */

type Any = [place: unknown, type: Type];
const read = (m: Machine, [v, t]: Any, count: number): Uint8Array => Uint8Array.from(count > 0 && v instanceof Ref ? bytesOf(m, v, t, count) : []);
const write = (m: Machine, to: unknown, t: Type, bytes: Uint8Array): void => bytesInto(m, to, t, Array.from(bytes));

// Base64

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const encode = (d: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < d.length; i += 3) {
    const three = (d[i]! << 16) | ((d[i + 1] ?? 0) << 8) | (d[i + 2] ?? 0);
    for (let k = 0; k < 4; k++) out += i + k > d.length ? '=' : LETTERS[(three >> (18 - 6 * k)) & 63];
  }
  return out;
};
/** Undefined: a letter that does not belong there. Lines may be broken. */
function decode(text: string): Uint8Array | undefined {
  const bare = text.replace(/ *\r?\n/g, '').replace(/ +$/, '');
  const words = bare.replace(/={1,2}$/, '');
  if (/[^A-Za-z0-9+/]/.test(words) || words.length % 4 === 1 || (bare.length !== words.length && bare.length % 4)) return undefined;
  const out = new Uint8Array(Math.floor((words.length * 3) / 4));
  let [box, bits, at] = [0, 0, 0];
  for (const c of words) {
    box = ((box << 6) | LETTERS.indexOf(c)) & 0xffffff;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    out[at++] = (box >> bits) & 255;
  }
  return out;
}
const [SMALL, ODD] = [-0x2a, -0x2c];
export const BASE64_C: Library = {
  functions: {
    'int mbedtls_base64_encode(any to, size_t room, size_t* count, any from, size_t length)': (m: Machine, to: unknown, t: Type, room: number, count: unknown, from: unknown, f: Type, length: number) => {
      takes(m, length * 20 + 200, length * 2 + 40);
      const text = encode(read(m, [from, f], length));
      if (!length) return put(count, 0), 0;
      if (!(to instanceof Ref) || room < text.length + 1) return put(count, text.length + 1), SMALL;
      bytesInto(m, to, t, Array.from(`${text}\0`, (c) => c.charCodeAt(0)));
      put(count, text.length);
      return 0;
    },
    'int mbedtls_base64_decode(any to, size_t room, size_t* count, any from, size_t length)': (m: Machine, to: unknown, t: Type, room: number, count: unknown, from: unknown, f: Type, length: number) => {
      takes(m, length * 20 + 200, length * 2 + 40);
      const bytes = decode(String.fromCharCode(...read(m, [from, f], length)));
      if (!bytes) return ODD;
      put(count, bytes.length);
      if (!bytes.length) return 0;
      if (!(to instanceof Ref) || room < bytes.length) return SMALL;
      write(m, to, t, bytes);
      return 0;
    },
  },
  constants: { MBEDTLS_ERR_BASE64_BUFFER_TOO_SMALL: SMALL, MBEDTLS_ERR_BASE64_INVALID_CHARACTER: ODD },
};
/** base64.h of the Arduino core for the ESP32. */
export const BASE64_ARDUINO: Library = {
  functions: {
    'String __base64_in(any from, size_t length)': (m: Machine, from: unknown, t: Type, length: number) => encode(read(m, [from, t], length)),
    'String __base64_in(String text)': (_m: Machine, text: string) => encode(Uint8Array.from(text, (c) => c.charCodeAt(0))),
    'String __base64_out(String text)': (_m: Machine, text: string) => String.fromCharCode(...(decode(text) ?? [])),
    'String __base64_out(any from, size_t length)': (m: Machine, from: unknown, t: Type, length: number) => String.fromCharCode(...(decode(String.fromCharCode(...read(m, [from, t], length))) ?? [])),
  },
  code: `class base64 {
public:
  static String encode(const uint8_t *data, size_t length) { return __base64_in(data, length); }
  static String encode(const String &text) { return __base64_in(text); }
  static String decode(const char *data, size_t length) { return __base64_out(data, length); }
  static String decode(const String &text) { return __base64_out(text); }
};`,
};

// Checksums of a whole

/** Collects what has to be summed up. */
class Sum {
  bytes: number[] = [];
  /** HMAC: the key as a block of 64 bytes. */
  key: Uint8Array | undefined;
}
/** The context of a program is a struct with one field, which holds our side of it. */
const sumOf = (ctx: unknown): Sum | undefined => (ctx instanceof Ref ? thingOf((ctx.at[ctx.i] as unknown[] | undefined)?.[0], Sum) : undefined);
const fresh = (ctx: unknown): number => {
  if (ctx instanceof Ref) (ctx.at[ctx.i] as unknown[])[0] = handleOf(new Sum());
  return 0;
};
/** Nothing has begun yet: without …_starts the numbers of a real chip are nonsense. */
const begun = (m: Machine, ctx: unknown, name: string): Sum => sumOf(ctx) ?? m.stop(`Önce ${name}_init(&ctx); ve ${name}_starts(&ctx…); çalışmalı.`, `${name}_init(&ctx); and ${name}_starts(&ctx…); have to run first.`);
const LIMIT = 4 * 1024 * 1024;
function feed(m: Machine, sum: Sum, from: Any, length: number): number {
  takes(m, length * 200 + 500, length + 20);
  if (sum.bytes.length + length > LIMIT) m.stop('Toplama en çok 4 MB veri girebilir.', 'At most 4 MB fit into one checksum here.');
  for (const b of read(m, from, length)) sum.bytes.push(b);
  return 0;
}
const SUMS = { md5, sha1, sha256 } as const;
type SumName = keyof typeof SUMS;
/** The seven functions that every kind has. `extra`: a last number, as `is224` of SHA-256. */
function kindOf(name: SumName, { extra = '', whole = name as string, type = `mbedtls_${name}_context` } = {}): Functions {
  const all = `mbedtls_${name}`;
  const wrong = (m: Machine, other: number | undefined): number => {
    if (!other) return 0;
    m.world.note('sha224', 'Son sayı 1 olunca SHA-224 istenir, burada o yok. SHA-256 için 0 yaz.', 'A 1 at the end asks for SHA-224, which is not here. Write 0 for SHA-256.');
    return -0x74;
  };
  return {
    [`void ${all}_init(${type}* ctx)`]: (_m: Machine, ctx: unknown) => void fresh(ctx),
    [`void ${all}_free(${type}* ctx)`]: () => undefined,
    [`void ${all}_clone(${type}* to, const ${type}* from)`]: (m: Machine, to: unknown, from: unknown) => {
      fresh(to);
      sumOf(to)!.bytes = [...begun(m, from, all).bytes];
    },
    [`int ${all}_starts(${type}* ctx${extra})`]: (m: Machine, ctx: unknown, other?: number) => wrong(m, other) || fresh(ctx),
    [`int ${all}_update(${type}* ctx, any from, size_t length)`]: (m: Machine, ctx: unknown, from: unknown, t: Type, length: number) => feed(m, begun(m, ctx, all), [from, t], length),
    [`int ${all}_finish(${type}* ctx, any to)`]: (m: Machine, ctx: unknown, to: unknown, t: Type) => {
      write(m, to, t, SUMS[name](Uint8Array.from(begun(m, ctx, all).bytes)));
      return 0;
    },
    [`int mbedtls_${whole}(any from, size_t length, any to${extra})`]: (m: Machine, from: unknown, f: Type, length: number, to: unknown, t: Type, other?: number) => {
      takes(m, length * 200 + 500, length + 20);
      const bad = wrong(m, other);
      if (!bad) write(m, to, t, SUMS[name](read(m, [from, f], length)));
      return bad;
    },
  };
}
const context = (name: string): string => `struct ${name} { void *__sum; };`;
export const SHA256_C: Library = { code: context('mbedtls_sha256_context'), functions: kindOf('sha256', { extra: ', int is224' }), constants: { MBEDTLS_ERR_SHA256_BAD_INPUT_DATA: -0x74 } };
export const SHA1_C: Library = { code: context('mbedtls_sha1_context'), functions: kindOf('sha1') };
export const MD5_C: Library = { code: context('mbedtls_md5_context'), functions: kindOf('md5') };
export const ROM_MD5: Library = {
  code: context('md5_context_t'),
  functions: {
    'void esp_rom_md5_init(md5_context_t* ctx)': (_m: Machine, ctx: unknown) => void fresh(ctx),
    'void esp_rom_md5_update(md5_context_t* ctx, any from, uint32_t length)': (m: Machine, ctx: unknown, from: unknown, t: Type, length: number) => void feed(m, begun(m, ctx, 'esp_rom_md5'), [from, t], length),
    'void esp_rom_md5_final(any to, md5_context_t* ctx)': (m: Machine, to: unknown, t: Type, ctx: unknown) => void write(m, to, t, md5(Uint8Array.from(begun(m, ctx, 'esp_rom_md5').bytes))),
  },
};

// mbedtls/md.h: the same with the kind as a value, and with a key

const KINDS: Record<number, SumName> = { 3: 'md5', 5: 'sha1', 9: 'sha256' };
const LONG: Record<SumName, number> = { md5: 16, sha1: 20, sha256: 32 };
class Kind {
  readonly name: SumName;
  readonly number: number;
  readonly handle = handleOf(this);
  constructor(number: number) {
    [this.number, this.name] = [number, KINDS[number]!];
  }
}
const kinds = Object.fromEntries(Object.keys(KINDS).map((n) => [n, new Kind(Number(n))]));
const BAD_INPUT = -0x5100;
/** The two fields of mbedtls_md_context_t: the kind, and our side of it. */
const ctxOf = (ctx: unknown): unknown[] => (ctx as Ref).at[(ctx as Ref).i] as unknown[];
const mdOf = (ctx: unknown): [Kind, Sum] | undefined => {
  if (!(ctx instanceof Ref)) return undefined;
  const [kind, sum] = ctxOf(ctx);
  const [k, s] = [thingOf(kind, Kind), thingOf(sum, Sum)];
  return k && s ? [k, s] : undefined;
};
const keyBlock = (name: SumName, key: Uint8Array): Uint8Array => {
  const block = new Uint8Array(64);
  block.set(key.length > 64 ? SUMS[name](key) : key);
  return block;
};
const hmac = (name: SumName, block: Uint8Array, message: Uint8Array): Uint8Array => SUMS[name](Uint8Array.from([...block.map((b) => b ^ 0x5c), ...SUMS[name](Uint8Array.from([...block.map((b) => b ^ 0x36), ...message]))]));
const finish = (keyed: boolean) => (m: Machine, ctx: unknown, to: unknown, t: Type): number => {
  const md = mdOf(ctx);
  if (!md || (keyed && !md[1].key)) return BAD_INPUT;
  const bytes = Uint8Array.from(md[1].bytes);
  write(m, to, t, keyed ? hmac(md[0].name, md[1].key!, bytes) : SUMS[md[0].name](bytes));
  return 0;
};
const update = (m: Machine, ctx: unknown, from: unknown, t: Type, length: number): number => {
  const md = mdOf(ctx);
  return md ? feed(m, md[1], [from, t], length) : BAD_INPUT;
};
const info = (m: Machine, number: number): unknown => {
  const kind = kinds[number];
  if (!kind) m.world.note('md kind', 'Burada MBEDTLS_MD_MD5, MBEDTLS_MD_SHA1 ve MBEDTLS_MD_SHA256 var, öteki türler yok.', 'MBEDTLS_MD_MD5, MBEDTLS_MD_SHA1 and MBEDTLS_MD_SHA256 are here, the other kinds are not.');
  return kind?.handle ?? 0;
};
export const MD_C: Library = {
  code: `typedef int mbedtls_md_type_t;
struct mbedtls_md_info_t { int kind; };
struct mbedtls_md_context_t { const mbedtls_md_info_t *__kind; void *__sum; };`,
  constants: { MBEDTLS_MD_NONE: 0, MBEDTLS_MD_MD5: 3, MBEDTLS_MD_RIPEMD160: 4, MBEDTLS_MD_SHA1: 5, MBEDTLS_MD_SHA224: 8, MBEDTLS_MD_SHA256: 9, MBEDTLS_MD_SHA384: 0xa, MBEDTLS_MD_SHA512: 0xb, MBEDTLS_MD_MAX_SIZE: 64, MBEDTLS_ERR_MD_BAD_INPUT_DATA: BAD_INPUT, MBEDTLS_ERR_MD_FEATURE_UNAVAILABLE: -0x5080 },
  functions: {
    'const mbedtls_md_info_t* mbedtls_md_info_from_type(mbedtls_md_type_t kind)': info,
    'unsigned char mbedtls_md_get_size(const mbedtls_md_info_t* kind)': (_m: Machine, h: unknown) => LONG[thingOf(h, Kind)?.name ?? 'md5'] * Number(!!thingOf(h, Kind)),
    'mbedtls_md_type_t mbedtls_md_get_type(const mbedtls_md_info_t* kind)': (_m: Machine, h: unknown) => thingOf(h, Kind)?.number ?? 0,
    'void mbedtls_md_init(mbedtls_md_context_t* ctx)': (_m: Machine, ctx: Ref) => void ctxOf(ctx).splice(0, 2, 0, 0),
    'void mbedtls_md_free(mbedtls_md_context_t* ctx)': (_m: Machine, ctx: Ref) => void ctxOf(ctx).splice(0, 2, 0, 0),
    'int mbedtls_md_setup(mbedtls_md_context_t* ctx, const mbedtls_md_info_t* kind, int keyed)': (_m: Machine, ctx: Ref, h: unknown) => {
      if (!thingOf(h, Kind)) return BAD_INPUT;
      ctxOf(ctx).splice(0, 2, h, handleOf(new Sum()));
      return 0;
    },
    'int mbedtls_md_starts(mbedtls_md_context_t* ctx)': (_m: Machine, ctx: unknown) => {
      const md = mdOf(ctx);
      if (md) md[1].bytes = [];
      return md ? 0 : BAD_INPUT;
    },
    'int mbedtls_md_update(mbedtls_md_context_t* ctx, any from, size_t length)': update,
    'int mbedtls_md_finish(mbedtls_md_context_t* ctx, any to)': finish(false),
    'int mbedtls_md(const mbedtls_md_info_t* kind, any from, size_t length, any to)': (m: Machine, h: unknown, from: unknown, f: Type, length: number, to: unknown, t: Type) => {
      const kind = thingOf(h, Kind);
      if (!kind) return BAD_INPUT;
      takes(m, length * 200 + 500, length + 20);
      write(m, to, t, SUMS[kind.name](read(m, [from, f], length)));
      return 0;
    },
    'int mbedtls_md_hmac_starts(mbedtls_md_context_t* ctx, any key, size_t length)': (m: Machine, ctx: unknown, key: unknown, t: Type, length: number) => {
      const md = mdOf(ctx);
      if (!md) return BAD_INPUT;
      md[1].key = keyBlock(md[0].name, read(m, [key, t], length));
      md[1].bytes = [];
      return 0;
    },
    'int mbedtls_md_hmac_update(mbedtls_md_context_t* ctx, any from, size_t length)': update,
    'int mbedtls_md_hmac_finish(mbedtls_md_context_t* ctx, any to)': finish(true),
    'int mbedtls_md_hmac_reset(mbedtls_md_context_t* ctx)': (_m: Machine, ctx: unknown) => {
      const md = mdOf(ctx);
      if (md) md[1].bytes = [];
      return md ? 0 : BAD_INPUT;
    },
    'int mbedtls_md_hmac(const mbedtls_md_info_t* kind, any key, size_t keys, any from, size_t length, any to)': (m: Machine, h: unknown, key: unknown, k: Type, keys: number, from: unknown, f: Type, length: number, to: unknown, t: Type) => {
      const kind = thingOf(h, Kind);
      if (!kind) return BAD_INPUT;
      takes(m, length * 200 + 1500, length + 60);
      write(m, to, t, hmac(kind.name, keyBlock(kind.name, read(m, [key, k], keys)), read(m, [from, f], length)));
      return 0;
    },
  },
};

// Checksums of the ROM

/** `le`: the lowest bit goes first. The functions of the chip turn all bits round at the beginning and at the end. */
const crc = (bits: 8 | 16 | 32, poly: number, le: boolean) => (m: Machine, start: number, from: unknown, t: Type, count: number): number => {
  takes(m, count * 20 + 50, count / 4 + 5);
  const mask = bits === 32 ? 0xffffffff : (1 << bits) - 1;
  const top = bits === 32 ? 0x80000000 : 1 << (bits - 1);
  let c = (~start & mask) >>> 0;
  for (const b of read(m, [from, t], count)) {
    c = (le ? c ^ b : c ^ (b << (bits - 8))) >>> 0;
    for (let i = 0; i < 8; i++) {
      if (le) c = (c & 1 ? (c >>> 1) ^ poly : c >>> 1) >>> 0;
      else c = ((c & top ? (c << 1) ^ poly : c << 1) & mask) >>> 0;
    }
  }
  return (~c & mask) >>> 0;
};
const CRCS = { crc32_le: [32, crc(32, 0xedb88320, true)], crc32_be: [32, crc(32, 0x04c11db7, false)], crc16_le: [16, crc(16, 0x8408, true)], crc16_be: [16, crc(16, 0x1021, false)], crc8_le: [8, crc(8, 0xe0, true)], crc8_be: [8, crc(8, 0x07, false)] } as const;
const checks = (front: string): Library => ({ functions: Object.fromEntries(Object.entries(CRCS).map(([name, [bits, run]]) => [`uint${bits}_t ${front}${name}(uint${bits}_t start, any from, uint32_t count)`, run])) });
export const ROM_CRC: Library = checks('esp_rom_');
export const CRC: Library = checks('esp_');

/** mbedtls/error.h */
export const MBED_ERROR: Library = {
  functions: {
    'void mbedtls_strerror(int error, char* to, size_t room)': (_m: Machine, error: number, to: unknown, room: number) => {
      const words = { [SMALL]: 'BASE64 - Output buffer too small', [ODD]: 'BASE64 - Invalid character in input', [BAD_INPUT]: 'MD - Bad input parameters to function' }[error] ?? `UNKNOWN ERROR CODE (${Math.abs(error).toString(16).toUpperCase().padStart(4, '0')})`;
      if (to instanceof Ref && room) chars(words.slice(0, room - 1)).at.forEach((c, i) => (to.at[to.i + i] = c));
    },
  },
};
