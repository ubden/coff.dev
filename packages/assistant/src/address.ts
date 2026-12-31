import { Trouble } from './trouble.ts';

/** Who answers. `local` is a program on this computer or in the home network, `other` any address that speaks the protocol of OpenAI. */
export type Service = 'claude' | 'openai' | 'local' | 'other';

/** Where the paid services are. Their keys go nowhere else. */
export const FIXED = { claude: 'https://api.anthropic.com/v1', openai: 'https://api.openai.com/v1' } as const;

/** Names and numbers that only exist on this computer or in the network at home. */
function isNear(host: string): boolean {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (name.includes(':')) return name === '::1' || /^f[cd][0-9a-f]{2}:/.test(name) || /^fe[89ab][0-9a-f]:/.test(name);
  const numbers = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(name)?.slice(1).map(Number);
  if (numbers) {
    const [a, b] = numbers as [number, number];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  return name === 'localhost' || /\.(localhost|local)$/.test(name) || !name.includes('.');
}

/** The address to send to, without a slash at its end. Throws when nothing may be sent there. */
export function safeAddress(service: Service, address: string): string {
  if (service === 'claude' || service === 'openai') {
    if (address && address.replace(/\/+$/, '') !== FIXED[service]) throw new Trouble('address');
    return FIXED[service];
  }
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new Trouble('address');
  }
  const fine = url.protocol === 'https:' || (url.protocol === 'http:' && isNear(url.hostname));
  if (!fine || url.username || url.password || url.search || url.hash) throw new Trouble('address');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}
