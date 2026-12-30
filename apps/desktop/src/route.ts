export type Route =
  | { screen: 'home' | 'desk' | 'parts' | 'about' }
  | { screen: 'item'; id: string }
  | { screen: 'faults'; query: string }
  | { screen: 'lessons'; id?: string };

export function parseRoute(hash: string): Route {
  const [path = '', search = ''] = hash.replace(/^#\/?/, '').split('?');
  const [screen, ...rest] = path.split('/').map(decodeURIComponent);
  if (screen === 'parts' && rest.length === 2) return { screen: 'item', id: rest.join('/') };
  if (screen === 'desk' || screen === 'parts' || screen === 'about') return { screen };
  if (screen === 'faults') return { screen, query: new URLSearchParams(search).get('q') ?? '' };
  if (screen === 'lessons') return rest[0] ? { screen, id: rest[0] } : { screen };
  return { screen: 'home' };
}

export function routeHash(r: Route): string {
  if (r.screen === 'home') return '#/';
  if (r.screen === 'item') return `#/parts/${r.id}`;
  if (r.screen === 'faults') return r.query ? `#/faults?q=${encodeURIComponent(r.query)}` : '#/faults';
  if (r.screen === 'lessons' && r.id) return `#/lessons/${r.id}`;
  return `#/${r.screen}`;
}
