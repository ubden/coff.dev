import { readFileSync } from 'node:fs';
import type { Item } from '@coff/catalog';
import type { Project } from '@coff/project';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { load } from '../../../packages/project/test/desk.ts';
import { PhoneWeb } from '../src/parts/PhoneWeb.tsx';
import { Run } from '../src/run.ts';

// The real one looks into the window as soon as it is loaded.
vi.mock('../src/store.ts', () => ({ useApp: (select: (s: { lang: string }) => unknown) => select({ lang: 'en' }), useText: () => (t: { en: string }) => t.en }));

const { project, code } = JSON.parse(readFileSync(new URL('../../../content/lessons/phone-lamp.json', import.meta.url), 'utf8')) as { project: Project; code: { en: string } };
const items = new Map<string, Item>(project.items.map((p) => [p.item, load(p.item)]));
const withCode = (source: string): Project => ({ ...project, items: project.items.map((p) => (p.uid === 'esp' ? { ...p, code: source } : p)) });

describe('the phone in the panel', () => {
  let next: ((at: number) => void) | undefined;
  let clock = 0;
  beforeEach(() => {
    clock = performance.now();
    vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
    vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
  });
  afterEach(() => vi.unstubAllGlobals());
  const until = (run: Run, seconds: number) => {
    for (let i = 0; i < 3000 && next && run.time < seconds; i++) {
      const f = next;
      next = undefined;
      f((clock += 16));
    }
    expect(run.time).toBeGreaterThanOrEqual(seconds);
  };
  const shown = (run: Run, uid?: string) => renderToStaticMarkup(<PhoneWeb run={run} {...(uid ? { uid } : {})} />);

  it('is there only for boards that have something for it', () => {
    const run = new Run(withCode('void setup() {} void loop() { delay(10); }'), items, new Map(), () => undefined);
    until(run, 0.2);
    expect(shown(run)).toBe('');
  });

  it('shows the networks on the desk and asks for a password', () => {
    const run = new Run(withCode(code.en), items, new Map(), () => undefined);
    until(run, 0.3);
    // The first look brings the phone to the desk. It goes into the network at home.
    expect(shown(run)).toContain('Coff-WiFi');
    until(run, 1.6);
    const text = shown(run);
    expect(text).toContain('192.168.1.50');
    expect(text).toContain('Coff-Lamp');
    expect(text).toContain('ESP32 DEVKIT V1');
    expect(text).not.toContain('iframe');
    // The password is not written anywhere before somebody asks for it.
    expect(text).not.toContain('your-password');
    expect([shown(run, 'esp') !== '', shown(run, 'led')]).toEqual([true, '']);
  });

  it('shows names with Turkish letters', () => {
    const run = new Run(withCode('#include <WiFi.h>\nvoid setup() { WiFi.softAP("Evdeki ağ", "şifre1234"); }\nvoid loop() { delay(10); }'), items, new Map(), () => undefined);
    until(run, 0.3);
    shown(run);
    // There is no page at home, so the list of the networks opens by itself.
    until(run, 1.8);
    expect(shown(run)).toContain('Evdeki ağ');
  });

  it('shows what goes through the broker', () => {
    const source = `#include <WiFi.h>\n#include <PubSubClient.h>\nWiFiClient net; PubSubClient mqtt(net);
void setup() { WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); mqtt.setServer("broker.hivemq.com", 1883); mqtt.connect("board"); mqtt.publish("home/temperature", "21.5", true); }
void loop() { mqtt.loop(); delay(10); }`;
    const run = new Run(withCode(source), items, new Map(), () => undefined);
    until(run, 4);
    const text = shown(run);
    expect(text).toContain('Phone: MQTT');
    expect(text).toMatch(/home\/temperature<\/span><strong>21\.5<\/strong><em>ESP32 DEVKIT V1 · messages: 1 · kept/);
  });
});
