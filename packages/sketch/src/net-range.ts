/** What an address is, before anything goes there. The list is that of IANA for special addresses. */
export type Range = 'public' | 'own' | 'local' | 'special';

const V4: readonly [from: string, bits: number, range: Range][] = [
  ['0.0.0.0', 8, 'own'],
  ['127.0.0.0', 8, 'own'],
  ['10.0.0.0', 8, 'local'],
  ['100.64.0.0', 10, 'local'],
  ['169.254.0.0', 16, 'local'],
  ['172.16.0.0', 12, 'local'],
  ['192.168.0.0', 16, 'local'],
  ['192.0.0.0', 24, 'special'],
  ['192.0.2.0', 24, 'special'],
  ['192.88.99.0', 24, 'special'],
  ['198.18.0.0', 15, 'special'],
  ['198.51.100.0', 24, 'special'],
  ['203.0.113.0', 24, 'special'],
  // Groups, what is kept for later, and everybody at once.
  ['224.0.0.0', 3, 'special'],
];
const number = (ip: string): number => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0);

/** An address of six groups and more. Only what belongs to the open internet counts as public. */
function range6(ip: string): Range {
  const [head = '', tail] = ip.toLowerCase().split('::');
  const words = (s: string) => (s ? s.split(':').map((w) => parseInt(w, 16)) : []);
  const [a, b] = [words(head), words(tail ?? '')];
  const all = tail === undefined ? a : [...a, ...new Array<number>(Math.max(0, 8 - a.length - b.length)).fill(0), ...b];
  if (all.length !== 8 || all.some((w) => !(w >= 0 && w <= 0xffff))) return 'special';
  if (all.slice(0, 7).every((w) => !w) && all[7]! <= 1) return 'own';
  const first = all[0]!;
  if ((first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80) return 'local';
  // Outside of 2000::/3 nothing is public, and inside of it some parts carry an older address or are only examples.
  if ((first & 0xe000) !== 0x2000 || first === 0x2002 || (first === 0x2001 && (all[1]! < 0x200 || all[1] === 0xdb8)) || (first === 0x3fff && all[1]! < 0x1000)) return 'special';
  return 'public';
}

/** The range of an address in numbers, or undefined when this is a name. */
export function rangeOf(host: string): Range | undefined {
  const bare = host.replace(/^\[|\]$/g, '');
  if (bare.includes(':')) return range6(bare.replace(/%.*$/, ''));
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare) || bare.split('.').some((p) => Number(p) > 255)) return undefined;
  const n = number(bare);
  return V4.find(([from, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(number(from) / 2 ** (32 - bits)))?.[2] ?? 'public';
}

/** Endings that only mean something inside of a house or an office. */
const INSIDE = /(?:^|\.)(?:local|localhost|localdomain|internal|intranet|lan|home|corp|private|home\.arpa|test|invalid|example|onion)$/;
/** Names on the internet that exist to lead back to this computer or into its network. */
const BACK = /(?:^|\.)(?:nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me|vcap\.me|lacolhost\.com)$/;

/**
 * Writes a host the way a browser does, so that other spellings of an address such as 0x7f.1 or 2130706433 are seen for what
 * they are. Undefined when this is no host at all.
 */
export function plainHost(host: string): string | undefined {
  if (!host || host.length > 253 || /[\s/\\@?#%]/.test(host)) return undefined;
  try {
    return new URL(`http://${host}/`).hostname.replace(/\.$/, '') || undefined;
  } catch {
    return undefined;
  }
}

/** What stands behind a host, as far as its name says. Where a name really leads only a look at its address tells. */
export function rangeOfHost(host: string): Range | undefined {
  const plain = plainHost(host);
  if (!plain) return undefined;
  const numbers = rangeOf(plain);
  if (numbers) return numbers;
  if (/(?:^|\.)localhost$/.test(plain)) return 'own';
  if (!plain.includes('.') || INSIDE.test(plain) || BACK.test(plain)) return 'local';
  // Some services give out names with an address of a home network in them.
  for (const m of plain.matchAll(/(?<!\d)(\d{1,3})[.-](\d{1,3})[.-](\d{1,3})[.-](\d{1,3})(?!\d)/g)) {
    const inner = rangeOf(m.slice(1, 5).join('.'));
    if (inner && inner !== 'public') return 'local';
  }
  return 'public';
}
