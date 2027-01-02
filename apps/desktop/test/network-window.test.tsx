import type { Item } from '@coff/catalog';
import type { Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { load } from '../../../packages/project/test/desk.ts';
import { Network, NetworkToggle } from '../src/parts/Network.tsx';
import { Run } from '../src/run.ts';
import { N } from '../src/texts-network.ts';
import { far, hitch, openNetwork, shutWays, type NetTab } from '../src/ways.ts';

// Nothing changes while a page is written down as text, so looking once is enough.
vi.mock('react', async (real) => ({ ...(await real<typeof import('react')>()), useSyncExternalStore: <T,>(_: unknown, now: () => T): T => now() }));
// The real one looks into the window as soon as it is loaded.
const lang = vi.hoisted(() => ({ now: 'en' as 'en' | 'tr' }));
vi.mock('../src/store.ts', () => ({ useApp: (select: (s: { lang: string }) => unknown) => select({ lang: lang.now }), useText: () => (t: Record<'en' | 'tr', string>) => t[lang.now] }));

const { project, code } = JSON.parse(readFileSync(new URL('../../../content/lessons/inside-a-request.json', import.meta.url), 'utf8')) as { project: Project; code: { en: string } };
const items = new Map<string, Item>(project.items.map((p) => [p.item, load(p.item)]));
const ready: Project = { ...project, items: project.items.map((p) => (p.uid === 'esp' ? { ...p, code: code.en } : p)) };

let next: ((at: number) => void) | undefined;
beforeEach(() => {
  lang.now = 'en';
  vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
  vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
});
afterEach(() => (shutWays(), vi.unstubAllGlobals()));
function running(seconds: number, of = ready): Run {
  const run = new Run(of, items, new Map(), () => undefined);
  hitch(run);
  let clock = performance.now();
  for (let i = 0; i < 4000 && next && run.time < seconds; i++) {
    const f = next;
    next = undefined;
    f((clock += 16));
  }
  expect(run.time).toBeGreaterThanOrEqual(seconds);
  return run;
}
const shown = (run: Run | null, tab: NetTab, of = ready) => {
  openNetwork(true, tab);
  return renderToStaticMarkup(<Network project={of} items={items} run={run} onPower={() => undefined} onTake={() => undefined} />);
};

describe('the window of the network', () => {
  it('has a name, and its parts are buttons that say which one is chosen', () => {
    const page = shown(null, 'who');
    expect(page).toMatch(/^<section class="network" aria-label="Network">/);
    expect([...page.matchAll(/aria-pressed="(\w+)">([^<]+)/g)].map((m) => [m[2], m[1]])).toEqual([['Who is here', 'true'], ['Packets', 'false'], ['Internet', 'false'], ['In the browser', 'false'], ['My device', 'false']]);
    expect(page).toContain(N.noPower.en);
    expect(renderToStaticMarkup(<NetworkToggle />)).toContain('aria-pressed="true"');
    openNetwork(false);
    expect(renderToStaticMarkup(<NetworkToggle />)).toMatch(/aria-pressed="false" title="[^"]+">.*Network/);
  });

  it('shows who is in which network, with address and signal', () => {
    const run = running(3);
    const page = shown(run, 'who');
    expect(page).toContain('Coff-Home');
    expect(page).toMatch(/<th scope="row">ESP32[^<]*<\/th><td>192\.168\.1\.10\d<\/td><td class="">\w+ \(-\d+ dBm\)<\/td><td>(?:[\dA-F]{2}:){5}[\dA-F]{2}/);
    // The password of a network is not written here.
    expect(page).not.toContain('sunflower');
    expect(page).not.toContain(N.putRouter.en);
  });

  it('offers a router when there is none, and tells the name and the password of the ready network', () => {
    const bare = { ...ready, items: ready.items.filter((p) => !p.item.includes('router')) };
    const page = shown(running(1, bare), 'who', bare);
    expect(page).toContain(N.putRouter.en);
    expect(page).toContain('&quot;Coff-WiFi&quot;');
  });

  it('lists the packets in both languages', () => {
    const run = running(3);
    run.net.watch!.joined(run.net.phone, run.net.routers[0]!, '192.168.1.102', run.time);
    const en = shown(run, 'packets');
    expect(en).toContain('<b>DHCP</b>');
    expect(en).toContain('is yours');
    expect([...en.matchAll(/<li><button type="button" aria-pressed="false"/g)].length).toBeGreaterThan(10);
    // The phone has a name in the language of the page.
    expect(en).toMatch(/<span class="who" title="Phone → Coff-Home">/);
    expect(en).not.toContain('telefon');
    // The Tab key stops at one row only, and all times have the same number of places.
    expect([...en.matchAll(/<button type="button" aria-pressed="false" tabindex="0">/g)]).toHaveLength(1);
    expect([...en.matchAll(/<time>([^<]*)/g)].every((m) => /^\d+\.\d{3} s$/.test(m[1]!))).toBe(true);
    lang.now = 'tr';
    expect(shown(run, 'packets')).toContain('senin olabilir');
  });

  it('opens the internet only with a button that stands beside what it means', () => {
    const page = shown(null, 'internet');
    expect(far.on).toBe(false);
    expect(page).toContain(`<strong role="status">${N.isShut.en}</strong> ${N.means.en}`);
    expect(page).toContain(N.openIt.en);
    far.on = true;
    expect(shown(null, 'internet')).toContain(N.isOpen.en);
    expect(shown(null, 'internet')).toContain(N.cors.en);
  });

  it('says what only the installed program can do', () => {
    expect(shown(running(1), 'page')).toContain(N.pageShell.en);
    expect(shown(null, 'device').replaceAll('&quot;', '"')).toContain(N.devShell.en);
    vi.stubGlobal('__TAURI__', { core: {} });
    const page = shown(null, 'device');
    expect(page).not.toContain('<p class="quiet">A web page cannot');
    // Every field has words of its own.
    expect([...page.matchAll(/<label>([^<]+)</g)].map((m) => m[1])).toEqual(['Device', 'Its address', 'Its password']);
    expect(page).toContain('type="password"');
    expect(page).toContain(N.devNothing.en);
  });
});
