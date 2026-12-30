export type Route =
  | { screen: 'home' | 'desk' | 'parts' | 'about' }
  | { screen: 'item'; id: string }
  | { screen: 'compare'; ids: string[] }
  | { screen: 'faults'; query: string }
  /** A lesson that runs without the frame of the program. */
  | { screen: 'live'; id: string }
  | { screen: 'lessons' | 'kits' | 'tools'; id?: string };

export function parseRoute(hash: string): Route {
  const [path = '', search = ''] = hash.replace(/^#\/?/, '').split('?');
  let parts: string[];
  try {
    parts = path.split('/').map(decodeURIComponent);
  } catch {
    // Somebody typed a "%" that stands for nothing.
    return { screen: 'home' };
  }
  const [screen, ...rest] = parts;
  if (screen === 'parts' && rest.length === 2) return { screen: 'item', id: rest.join('/') };
  if (screen === 'desk' || screen === 'parts' || screen === 'about') return { screen };
  if (screen === 'compare') return { screen, ids: [...new Set((new URLSearchParams(search).get('with') ?? '').split(',').filter((id) => /^[a-z0-9-]+\/[a-z0-9.-]+$/.test(id)))].slice(0, 4) };
  if (screen === 'faults') return { screen, query: new URLSearchParams(search).get('q') ?? '' };
  if (screen === 'live' && rest[0]) return { screen, id: rest[0] };
  if (screen === 'lessons' || screen === 'kits' || screen === 'tools') return rest[0] ? { screen, id: rest[0] } : { screen };
  return { screen: 'home' };
}

export function routeHash(r: Route): string {
  if (r.screen === 'home') return '#/';
  if (r.screen === 'item') return `#/parts/${r.id}`;
  if (r.screen === 'compare') return r.ids.length ? `#/compare?with=${r.ids.join(',')}` : '#/compare';
  if (r.screen === 'faults') return r.query ? `#/faults?q=${encodeURIComponent(r.query.replace(/[\ud800-\udfff]/gu, ''))}` : '#/faults';
  if (r.screen === 'live') return `#/live/${r.id}`;
  if ((r.screen === 'lessons' || r.screen === 'kits' || r.screen === 'tools') && r.id) return `#/${r.screen}/${r.id}`;
  return `#/${r.screen}`;
}
