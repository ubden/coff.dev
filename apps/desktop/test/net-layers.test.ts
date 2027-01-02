import { Watch, type End, type Seen } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { ESP32, Lab, ROUTER } from '../../../packages/sketch/test/net-lab.ts';
import { dump, layersOf, sift } from '../src/net-layers.ts';

/** A board asks another one for a page. The router has a name with Turkish letters. */
function asked(): readonly Seen[] {
  const join = (name: string) => `WiFi.begin("${name}", "sunflower"); while (WiFi.status() != WL_CONNECTED) delay(20);`;
  const lab = new Lab({
    home: { item: ROUTER, at: [300, 0], props: { name: 'IĞDIR evi', password: 'sunflower' } },
    lamp: { item: ESP32, source: `#include <WiFi.h>\n#include <WebServer.h>\nWebServer web(80);\nvoid setup() { ${join('IĞDIR evi')} web.on("/", []() { web.send(200, "text/plain", "${'light '.repeat(30)}"); }); web.begin(); }\nvoid loop() { web.handleClient(); delay(2); }` },
    u: { item: ESP32, at: [0, 200], source: `#include <WiFi.h>\n#include <HTTPClient.h>\nvoid setup() { ${join('IĞDIR evi')} delay(1500); HTTPClient h; h.begin("http://" + WiFi.gatewayIP().toString().substring(0, 10) + "100/"); h.GET(); h.end(); }\nvoid loop() {}` },
  });
  lab.net.watch = new Watch(lab.net.clock);
  lab.run(5);
  return lab.net.watch.list;
}
const list = asked();
const name = (e: End) => (e.uid === 'lamp' ? 'Lamba' : e.uid === 'u' ? 'ESP32' : e.name);

describe('the envelopes of a packet', () => {
  const of = (kind: string, fits = (_: Seen) => true) => list.find((s) => s.kind === kind && fits(s))!;
  const names = (s: Seen) => layersOf(s.pack()).map((l) => [l.name, l.size]);

  it('are the ones that the standards describe', () => {
    expect(names(of('ARP'))).toEqual([['WiFi', 24], ['LLC', 8], ['ARP', 28]]);
    expect(names(of('DHCP')).slice(0, 4)).toEqual([['WiFi', 24], ['LLC', 8], ['IP', 20], ['UDP', 8]]);
    // The first one of a line carries options and no words.
    expect(names(of('TCP')).map(([n]) => n)).toEqual(['WiFi', 'LLC', 'IP', 'TCP']);
    expect(names(of('HTTP')).map(([n]) => n)).toEqual(['WiFi', 'LLC', 'IP', 'TCP', undefined]);
    // A frame that only the radio needs has no envelopes inside.
    expect(names(of('WiFi')).map(([n]) => n)).toEqual(['WiFi', undefined]);
  });

  it('cover every byte once', () => {
    expect(list.length).toBeGreaterThan(20);
    for (const s of list) {
      let at = 0;
      for (const l of layersOf(s.pack())) {
        expect(l.from).toBe(at);
        at += l.size;
      }
      expect(at).toBe(s.pack().length);
    }
  });

  it('do not break on a frame that is cut off', () => {
    const whole = of('HTTP').pack();
    for (let n = 0; n <= whole.length; n++) expect(layersOf(whole.slice(0, n)).reduce((sum, l) => sum + l.size, 0)).toBe(n);
  });
});

describe('the filter', () => {
  it('knows kinds, names, addresses and words', () => {
    expect(sift(list, null, '  ', name)).toBe(list);
    expect(new Set(sift(list, 'HTTP', '', name).map((s) => s.kind))).toEqual(new Set(['HTTP']));
    const lamp = sift(list, null, 'lamba', name);
    expect(lamp.length).toBeGreaterThan(5);
    expect(lamp.every((s) => s.from.uid === 'lamp' || s.to.uid === 'lamp')).toBe(true);
    expect(sift(list, null, '192.168.1.101', name).length).toBeGreaterThan(5);
    expect(sift(list, 'ARP', 'GET /', name)).toEqual([]);
  });
  it('looks into the packets as well', () => {
    const light = sift(list, null, 'light light', name);
    expect(light.length).toBeGreaterThan(0);
    expect(light.every((s) => s.pack().includes('light light'))).toBe(true);
  });
  it('takes Turkish letters the way people type them', () => {
    const count = sift(list, null, 'IĞDIR evi', name).length;
    expect(count).toBeGreaterThan(3);
    expect(sift(list, null, 'ığdır EVİ', name)).toHaveLength(count);
  });
});

it('shows bytes as numbers and as letters', () => {
  expect(dump('GET /\r\n\xff0123456789', 512)).toEqual([
    { at: '0000', bytes: ['47', '45', '54', '20', '2F', '0D', '0A', 'FF', '30', '31', '32', '33', '34', '35', '36', '37'], letters: 'GET /···01234567' },
    { at: '0010', bytes: ['38', '39'], letters: '89' },
  ]);
  expect(dump('x'.repeat(5000), 40).map((r) => r.bytes.length)).toEqual([16, 16, 8]);
});
