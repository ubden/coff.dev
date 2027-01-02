import { Aes } from '../../aes.ts';
import { md5, sha1, sha256 } from '../../hash.ts';
import { data, int, kind, MISSING, register } from '../native.ts';
import type { Runner } from '../runner.ts';
import { Bytes, type Class, hinted, Instance, raise, VALUE_ERROR, type Value } from '../value.ts';
import { given } from './board.ts';

/** hashlib and cryptolib as the small boards have them, with fewer functions than on a computer. */

// ---- hashlib

const HASHES = { sha256, sha1, md5 };
class Hash extends Instance {
  readonly way: keyof typeof HASHES;
  private bytes: number[] = [];
  private final = false;
  constructor(cls: Class, way: keyof typeof HASHES) {
    super(cls);
    this.way = way;
  }
  private open(): void {
    if (this.final) hinted(VALUE_ERROR, "digest() bir kez çağrılır. Sonucu bir değişkende tut ya da yeni bir nesneyle baştan başla.", 'digest() can be called once. Keep the result in a variable, or begin again with a new object.', 'hash is final');
  }
  add(m: Runner, v: Value): void {
    this.open();
    const more = data(v);
    for (const b of more) this.bytes.push(b);
    m.took(20 + more.length * 0.5);
  }
  digest(m: Runner): Bytes {
    this.open();
    this.final = true;
    m.took(60);
    return new Bytes(HASHES[this.way](Uint8Array.from(this.bytes)));
  }
}
const hash = (way: keyof typeof HASHES): Class =>
  kind(
    `${way}(data=..., /)`,
    (m: Runner, cls: Class, v: Value) => {
      const h = new Hash(cls, way);
      if (v !== MISSING) h.add(m, v);
      return h;
    },
    {
      'update(data, /)': (m: Runner, h: Hash, v: Value) => h.add(m, v),
      'digest()': (m: Runner, h: Hash) => h.digest(m),
    },
  );
const SHA = { sha256: hash('sha256'), sha1: hash('sha1') };
const ALL = { ...SHA, md5: hash('md5') };
// The ESP8266 has no room for MD5.
register('hashlib uhashlib', (m) => (m?.world.chip.family === 'esp8266' ? SHA : ALL));

// ---- cryptolib

const MODES = { ecb: 1, cbc: 2 };
class Cipher extends Instance {
  readonly aes: Aes;
  readonly mode: number;
  /** The block before this one, which goes into the next. */
  before: Uint8Array;
  /** One object can only go one way. */
  way: 'lock' | 'open' | undefined;
  constructor(cls: Class, key: Uint8Array, mode: number, start: Uint8Array) {
    super(cls);
    this.aes = new Aes(key);
    this.mode = mode;
    this.before = start;
  }
  run(m: Runner, way: 'lock' | 'open', input: Value, to: Value): Value {
    const from = data(input);
    if (from.length % 16) hinted(VALUE_ERROR, `AES 16 baytlık bloklarla çalışır, burada ${from.length} bayt var. Sonuna boşluk ekle: veri + b" " * (-len(veri) % 16)`, `AES works with blocks of 16 bytes, but there are ${from.length}. Add spaces at the end: data + b" " * (-len(data) % 16)`, 'blksize % 16');
    const given = to !== MISSING;
    const out = given ? data(to) : new Uint8Array(from.length);
    if (given && !(to instanceof Bytes && !to.fixed && out.length >= from.length)) raise(VALUE_ERROR, 'output too small');
    if (this.way && this.way !== way) hinted(VALUE_ERROR, 'Aynı nesne hem şifreleyip hem çözemez. Çözmek için aynı anahtarla ikinci bir aes(...) yap.', 'One object cannot do both, encrypt and decrypt. Make a second aes(...) with the same key for the other way.', "can't encrypt & decrypt");
    this.way = way;
    const chain = this.mode === MODES.cbc;
    for (let i = 0; i < from.length; i += 16) {
      const block = from.slice(i, i + 16);
      const mixed = (b: Uint8Array) => (chain ? b.map((v, k) => v ^ this.before[k]!) : b);
      const done = way === 'lock' ? this.aes.lock(mixed(block)) : mixed(this.aes.open(block));
      if (chain) this.before = way === 'lock' ? done : block;
      out.set(done, i);
    }
    m.took(10 + from.length * 0.6);
    return given ? to : new Bytes(out);
  }
}
register(
  'cryptolib ucryptolib',
  {
    aes: kind(
      'aes(key, mode, IV=None, /)',
      (_: Runner, cls: Class, key: Value, mode: Value, start: Value) => {
        const n = int(mode);
        if (n !== MODES.ecb && n !== MODES.cbc) hinted(VALUE_ERROR, 'mode 1 (ECB) ya da 2 (CBC) olur.', 'mode is 1 (ECB) or 2 (CBC).', 'mode');
        const k = data(key);
        if (k.length !== 16 && k.length !== 32) hinted(VALUE_ERROR, `Anahtar 16 ya da 32 bayt olmalı, bu ${k.length} bayt.`, `The key needs 16 or 32 bytes, this one has ${k.length}.`, 'key');
        const iv = given(start) ? data(start) : undefined;
        if (n === MODES.cbc ? iv?.length !== 16 : iv && iv.length !== 16) hinted(VALUE_ERROR, 'CBC için 16 baytlık bir başlangıç değeri (IV) gerekir: aes(anahtar, 2, iv)', 'CBC needs 16 bytes to begin with (the IV): aes(key, 2, iv)', 'IV');
        return new Cipher(cls, k.slice(), n, iv?.slice() ?? new Uint8Array(16));
      },
      {
        'encrypt(data, to=..., /)': (m: Runner, c: Cipher, v: Value, to: Value) => c.run(m, 'lock', v, to),
        'decrypt(data, to=..., /)': (m: Runner, c: Cipher, v: Value, to: Value) => c.run(m, 'open', v, to),
      },
    ),
  },
  ['rp2040', 'esp32'],
);
