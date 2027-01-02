import type { Project } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { forReport, hideSecrets, noteTrouble, reportAddress, systemOf, troublesSoFar } from '../src/report.ts';

describe('a circuit for a report', () => {
  it.each([
    ['const char* password = "hunter2";', 'const char* password = "***";'],
    ['char WIFI_PASS[] = "a \\" b";', 'char WIFI_PASS[] = "***";'],
    ['const char sifre[20] = "gizli"; int x = 3;', 'const char sifre[20] = "***"; int x = 3;'],
    ['String şifre = "gizli";', 'String şifre = "***";'],
    ['#define WIFI_PASSWORD   "gizli"', '#define WIFI_PASSWORD   "***"'],
    ['WiFi.begin("My home", "hunter2");', 'WiFi.begin("My home", "***");'],
    ['WiFi.begin(ssid, "hunter2", 6);', 'WiFi.begin(ssid, "***", 6);'],
    ["wlan.connect('My home', 'hunter2')", 'wlan.connect(\'My home\', "***")'],
    ['multi.addAP("a", "b");\nmulti.addAP("c", "d");', 'multi.addAP("a", "***");\nmulti.addAP("c", "***");'],
    ['wifi_config_t c = { .sta = { .ssid = "Home", .password = "hunter2" } };', 'wifi_config_t c = { .sta = { .ssid = "Home", .password = "***" } };'],
    ['.broker.address.uri = "mqtts://me:hunter2@broker.example:8883",', '.broker.address.uri = "mqtts://***@broker.example:8883",'],
    ["TOKEN = 'abc'\nname = 'lamp'", "TOKEN = \"***\"\nname = 'lamp'"],
  ])('hides what looks like a password in %s', (code, hidden) => expect(hideSecrets(code)).toBe(hidden));

  it.each(['Serial.println("password");', 'lcd.print("a", "b");', 'const char* ssid = "My home";', 'if (key == \'#\') open();', 'Serial.begin(9600);', 'int pass = 3;', 'GET("http://lamp.local/on?by=a@b");'])('leaves %s alone', (code) =>
    expect(hideSecrets(code)).toBe(code));

  it('leaves the circuit on the desk as it is', () => {
    const project = { items: [{ uid: 'a', code: 'String token = "x";' }, { uid: 'b' }] } as unknown as Project;
    expect(forReport(project).items).toEqual([{ uid: 'a', code: 'String token = "***";' }, { uid: 'b' }]);
    expect(project.items[0]!.code).toContain('"x"');
  });

  it('hides them in the other files of a program and in the libraries too', () => {
    const project = {
      items: [{ uid: 'a', code: '#include "secrets.h"', files: [{ name: 'secrets.h', text: '#define WIFI_PASS "x"' }, { name: 'wifi.json', text: '{ "ssid": "Home", "password": "x" }' }] }],
      libraries: [{ name: 'Mine', files: [{ name: 'Mine.h', text: 'const char *token = "x";' }] }],
    } as unknown as Project;
    const { items, libraries } = forReport(project);
    expect(items[0]!.files!.map((f) => f.text)).toEqual(['#define WIFI_PASS "***"', '{ "ssid": "Home", "password": "***" }']);
    expect(libraries![0]!.files[0]!.text).toBe('const char *token = "***";');
    expect(project.items[0]!.files![0]!.text).toContain('"x"');
  });
});

describe('the address of a new report', () => {
  it('names the version and the system, and later the last three troubles', () => {
    expect(reportAddress('0.1.0', 'windows')).toBe('https://github.com/ubden/coff.dev/issues/new?template=1-problem.yml&version=0.1.0%2C+windows');
    for (const n of [1, 2, 3, 4]) noteTrouble(new Error(`trouble ${n}`));
    noteTrouble('only words');
    expect(troublesSoFar()).not.toContain('trouble 2');
    const log = new URL(reportAddress('0.1.0', 'windows')).searchParams.get('log')!;
    expect(log).toMatch(/^Error: trouble 3\n[^]*Error: trouble 4\n[^]*only words$/);
    for (const n of [1, 2, 3]) noteTrouble(`${n}${'x'.repeat(5000)}`);
    expect(reportAddress('0.1.0', 'windows').length).toBeLessThan(4000);
  });
  it('knows the usual browsers', () => {
    const at = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
    expect(systemOf(at)).toBe('Windows, Chrome 130');
    expect(systemOf(`${at} Edg/130.0.0.0`)).toBe('Windows, Edge 130');
    expect(systemOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')).toBe('macOS, Safari 18');
    expect(systemOf('Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0')).toBe('Linux, Firefox 132');
    expect(systemOf(at, 'windows')).toBe('windows');
    expect(systemOf('')).toBe('?, ?');
  });
});
