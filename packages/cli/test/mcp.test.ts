import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { toFolder } from '@coff/project';
import { answerer } from '../src/mcp.ts';
import { open } from '../src/open.ts';
import { Shelf } from '../src/shelf.ts';
import { toolsOf } from '../src/tools.ts';

const outer = mkdtempSync(join(tmpdir(), 'coff-mcp-'));
const folder = mkdtempSync(join(outer, 'in-'));
afterAll(() => rmSync(outer, { recursive: true, force: true }));
const tools = toolsOf(new Shelf(), folder, 'en');
const answer = answerer(tools, '1.2.3');

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
type Reply = { id?: unknown; result?: Record<string, any>; error?: { code: number; message: string; data?: any } };
const ask = (method: string, params: object = {}, meta: object | null = META): Reply => answer({ jsonrpc: '2.0', id: 7, method, params: { ...params, ...(meta && { _meta: meta }) } }) as Reply;
const use = (name: string, given: object): { bad: boolean; text: string; pictures: number } => {
  const { content, isError } = ask('tools/call', { name, arguments: given }).result!;
  return { bad: isError, text: content.map((c: { text?: string }) => c.text ?? '').join('\n'), pictures: content.filter((c: { type: string }) => c.type === 'image').length };
};

describe('the protocol', () => {
  it('speaks the version without a greeting', () => {
    expect(ask('server/discover').result).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining(['2026-07-28']), capabilities: { tools: {} }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'coff', version: '1.2.3' } } });
    expect(ask('tools/list').result).toMatchObject({ resultType: 'complete', cacheScope: 'public', tools: expect.any(Array) });
    expect(ask('tools/list', {}, { ...META, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' }).error).toMatchObject({ code: -32022, data: { requested: '1900-01-01' } });
    expect(ask('tools/list', {}, { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' }).error!.code).toBe(-32602);
    expect(ask('server/discover', {}, null).error!.code).toBe(-32602);
    // This one is only for those that began with a greeting.
    expect(ask('ping').error!.code).toBe(-32601);
  });

  it('speaks the older versions with one', () => {
    expect(ask('initialize', { protocolVersion: '2025-06-18', capabilities: {} }, null).result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'coff' } });
    expect(ask('initialize', { protocolVersion: '2999-01-01' }, null).result!.protocolVersion).toBe('2025-11-25');
    expect(answer({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
    expect(ask('ping', {}, null).result).toEqual({});
    expect(ask('tools/list', {}, null).result!.tools).toHaveLength(tools.length);
  });

  it('refuses what is no request', () => {
    for (const odd of [null, [], 'x', { id: 1 }, { jsonrpc: '2.0', id: null, method: 'ping' }]) expect((answer(odd) as Reply).error!.code).toBe(-32600);
    expect(ask('tools/call', { name: 'dance' }).error!.code).toBe(-32602);
    expect(ask('dance').error!.code).toBe(-32601);
  });
});

// A search reads the whole catalogue, and a busy computer takes its time for that.
describe('the tools of an assistant', { timeout: 60_000 }, () => {
  it('build a circuit, run it and find the mistake in it', () => {
    expect(use('find_parts', { words: 'light sensor', limit: 5 }).text).toContain('generic/ldr-5mm');
    expect(use('find_parts', { words: 'ultrasnic sensor' }).text).toMatch(/Results for "ultrasonic sensor"[\s\S]*generic\/hc-sr04/);
    expect(use('find_examples', { words: 'dorbell' }).text).toContain('example:doorbell-melody');
    expect(use('describe_part', { id: 'generic/ldr-5mm' }).text).toContain('## Pins');
    const program = 'void setup() { pinMode(9, OUTPUT); Serial.begin(9600); }\nvoid loop() { int v = analogRead(A0); Serial.println(v); digitalWrite(9, v < 300); delay(100); }';
    const made = use('write_circuit', {
      file: 'night/lamp.coff',
      parts: { uno: { part: 'arduino/uno-r3', program }, ldr: 'generic/ldr-5mm', r1: { part: 'generic/resistor', props: { ohms: 10_000 } }, led: 'generic/led-5mm' },
      wires: [['uno.5V', 'ldr.1'], ['ldr.2', 'uno.A0'], ['uno.A0', 'r1.1'], ['r1.2', 'uno.GND'], ['uno.9', 'led.A'], ['led.K', 'uno.GND']],
    });
    expect(made).toMatchObject({ bad: false, text: expect.stringMatching(/Danger: .*resistor/i) });
    expect(use('write_circuit', { file: 'night/lamp.coff', parts: { r2: { part: 'generic/resistor', props: { ohms: 220 } } }, cut: [['uno.9', 'led.A']], wires: [['uno.9', 'r2.1'], ['r2.2', 'led.A']] }).text).toContain('found no problem');
    const run = use('run_circuit', { file: 'night/lamp.coff', steps: [{ name: 'bright', hold: { ldr: 1 }, run: 0.5, lit: { led: false } }, { name: 'dark', hold: { ldr: 0 }, run: 0.5, lit: { led: true } }], measure: ['uno.9'] });
    expect(run.text).toMatch(/✓ bright\n✓ dark/);
    expect(run.text).toContain('All right');
    expect(use('read_circuit', { file: 'night/lamp.coff' }).text).toContain('- uno.D9 – r2.1');
  });

  it('writes programs of several files, also into the folder of a project', () => {
    const uno = { part: 'arduino/uno-r3', program: '#include "Lamp.h"\nvoid setup() { Serial.begin(9600); Serial.println(twice(21)); }\nvoid loop() {}', files: { 'Lamp.h': 'int twice(int n);', 'Lamp.cpp': '#include "Lamp.h"\nint twice(int n) { return n * 2; }' } };
    expect(use('write_circuit', { file: 'two/two.coff', parts: { uno } }).bad).toBe(false);
    expect(use('run_circuit', { file: 'two/two.coff', seconds: 0.2 }).text).toContain('42');
    expect(use('write_circuit', { file: 'two/two.coff', parts: { uno: { files: { '../x.h': '' } } } })).toMatchObject({ bad: true, text: expect.stringContaining('../x.h') });

    const project = join(folder, 'robot');
    for (const [name, text] of toFolder(open(join(folder, 'two/two.coff'), new Shelf(), 'en').project)) (mkdirSync(dirname(join(project, name)), { recursive: true }), writeFileSync(join(project, name), text));
    const all = () => readdirSync(join(project, 'uno-r3')).sort();
    expect(all()).toEqual(['Lamp.cpp', 'Lamp.h', 'uno-r3.ino']);
    writeFileSync(join(project, 'uno-r3/mine.txt'), 'notes of the person');
    use('write_circuit', { file: 'robot/circuit.coff', parts: { uno: { program: 'void setup() { Serial.begin(9600); Serial.println("alone"); }\nvoid loop() {}', files: { 'Lamp.h': null, 'Lamp.cpp': null } } } });
    // What was saved here before and is gone goes, what somebody else put there stays.
    expect(all()).toEqual(['mine.txt', 'uno-r3.ino']);
    expect(readFileSync(join(project, 'circuit.coff'), 'utf8')).not.toContain('alone');
    expect(use('run_circuit', { file: 'robot/circuit.coff', seconds: 0.2 }).text).toContain('alone');
  });

  it('shows displays as pictures and opens examples', () => {
    expect(use('run_circuit', { file: 'example:lcd-uptime', seconds: 1.2 })).toMatchObject({ bad: false, pictures: 1, text: expect.stringContaining('Hello!') });
    expect(use('find_examples', { words: 'doorbell' }).text).toContain('example:doorbell-melody');
    expect(use('explain_error', { message: 'fatal error: Foo.h: No such file or directory' }).text).toContain('Library not found');
    expect(use('list_libraries', {}).text).toContain('Servo.h');
    expect(use('list_libraries', { words: 'load cell' }).text).toMatch(/^HX711  HX711\.h/m);
  });

  it('stay in their folder and write only their own kinds of files', () => {
    symlinkSync(outer, join(folder, 'way-out'), 'junction');
    for (const file of ['../out.coff', join(outer, 'out.coff'), 'way-out/out.coff', 'way-out/new/out.coff']) expect(use('write_circuit', { file, name: 'x' })).toMatchObject({ bad: true, text: expect.stringContaining('outside') });
    expect(existsSync(join(outer, 'out.coff'))).toBe(false);
    expect(use('write_circuit', { file: 'start.bat' }).bad).toBe(true);
    expect(use('draw_circuit', { file: 'example:alarm', to: 'page.js' }).bad).toBe(true);
    expect(use('read_circuit', { file: '../../etc/passwd' }).bad).toBe(true);
    expect(use('describe_part', { id: '../../package' }).bad).toBe(true);
    expect(use('draw_circuit', { file: 'example:alarm', to: 'alarm.html' }).bad).toBe(false);
  });

  /** A link to a file. Windows only lets some people make one. */
  const link = (target: string, path: string): boolean => {
    try {
      symlinkSync(target, path, 'file');
      return true;
    } catch {
      return false;
    }
  };

  it('take no example and no second text of a file for a way out', () => {
    writeFileSync(join(outer, 'secret.coff'), JSON.stringify({ format: 1, name: 'secret', items: [], wires: [] }));
    for (const file of ['example:a/../../secret.coff', 'example:a/../secret.coff', `example:${join(outer, 'secret.coff')}`]) expect(use('read_circuit', { file }), file).toMatchObject({ bad: true, text: expect.stringContaining('there is no example') });
    expect(use('read_circuit', { file: 'a\0.coff' })).toMatchObject({ bad: true, text: expect.stringContaining('no name') });
    if (process.platform !== 'win32') return;
    expect(use('draw_circuit', { file: 'example:alarm', to: 'start.bat:x.html' }).bad).toBe(true);
    expect(use('write_circuit', { file: 'start.bat:x.coff', name: 'x' }).bad).toBe(true);
    expect(existsSync(join(folder, 'start.bat'))).toBe(false);
  });

  it('delete nothing that was never a part of the project', () => {
    const project = join(folder, 'foreign');
    mkdirSync(join(project, 'src'), { recursive: true });
    writeFileSync(join(project, 'src/mine.c'), 'int mine;');
    writeFileSync(join(project, 'circuit.coff'), JSON.stringify({ format: 1, name: 'x', items: [{ uid: 'uno', item: 'arduino/uno-r3', at: [0, 0], rot: 0, folder: 'uno' }], wires: [], saved: ['src/mine.c', 'uno/uno.ino'] }));
    expect(use('write_circuit', { file: 'foreign/circuit.coff', parts: { uno: { program: 'void setup() {}\nvoid loop() {}' } } }).bad).toBe(false);
    expect(readFileSync(join(project, 'src/mine.c'), 'utf8')).toBe('int mine;');
  });

  it('do not follow a link that leads to nothing yet', () => {
    // To a folder that is not there any more, which everybody may make.
    symlinkSync(join(outer, 'gone'), join(folder, 'to-gone'), 'junction');
    expect(use('write_circuit', { file: 'to-gone/new.coff', name: 'x' })).toMatchObject({ bad: true, text: expect.stringContaining('outside') });
    if (link(join(outer, 'planted.coff'), join(folder, 'plant.coff'))) expect(use('write_circuit', { file: 'plant.coff', name: 'x' })).toMatchObject({ bad: true, text: expect.stringContaining('outside') });
    expect(existsSync(join(outer, 'gone'))).toBe(false);
    expect(existsSync(join(outer, 'planted.coff'))).toBe(false);
  });

  it('answer at once when the path is on another drive or another computer', () => {
    // Nobody has a drive with this letter. The names behind the slashes would be asked for in the network.
    for (const file of ['B:/x.coff', '//192.0.2.1/share/x.coff', '\\\\192.0.2.1\\share\\x.coff', '//?/C:/x.coff', '\\\\.\\pipe\\x.coff']) {
      const at = performance.now();
      const { bad, text } = use('read_circuit', { file });
      expect([bad, text], file).toEqual([true, expect.stringMatching(process.platform === 'win32' ? /outside/ : /outside|cannot read/)]);
      expect(performance.now() - at, file).toBeLessThan(5000);
    }
  });

  it('do not hand out a file that a folder from somebody else only links to', () => {
    const from = join(folder, 'from-somebody');
    mkdirSync(from);
    writeFileSync(join(from, 'diagram.json'), JSON.stringify({ version: 1, parts: [{ type: 'wokwi-arduino-uno', id: 'uno', top: 0, left: 0 }], connections: [] }));
    writeFileSync(join(outer, 'private.txt'), 'void private() {}');
    const planted = link(join(outer, 'private.txt'), join(from, 'a.ino'));
    writeFileSync(join(from, 'b.ino'), 'void setup() {}\nvoid loop() {}\n');
    const { text } = use('read_circuit', { file: 'from-somebody/diagram.json' });
    expect(text).toContain('void setup()');
    if (planted) expect(text).not.toContain('private');
    // The circuit itself can be such a link.
    for (const name of ['diagram.json', 'circuit.coff']) {
      const to = mkdtempSync(join(folder, 'linked-'));
      writeFileSync(join(outer, name), name === 'circuit.coff' ? JSON.stringify({ format: 1, name: 'private', items: [], wires: [] }) : readFileSync(join(from, 'diagram.json')));
      if (link(join(outer, name), join(to, name))) expect(use('read_circuit', { file: basename(to) }), name).toMatchObject({ bad: true, text: expect.stringContaining('outside') });
    }
  });

  it('never write a file that cannot be read again', () => {
    for (const odd of [{ name: 5 }, { name: ['x'] }, { parts: { uno: { part: 'arduino/uno-r3', program: 5 } } }, { parts: { uno: { part: 'arduino/uno-r3', name: {} } } }, { parts: { uno: { part: 'arduino/uno-r3', at: ['1', '2'] } } }, { parts: { uno: null } }, { parts: [] }, { wires: 'x' }, { wires: [null] }, { cut: [['a']] }, { remove: [1] }])
      expect(use('write_circuit', { file: 'odd.coff', ...odd }), JSON.stringify(odd)).toMatchObject({ bad: true, text: expect.stringContaining('has to') });
    expect(existsSync(join(folder, 'odd.coff'))).toBe(false);
    for (const given of [5, 'x', []]) expect(ask('tools/call', { name: 'list_libraries', arguments: given }).result!.isError).toBe(true);
    const at = performance.now();
    expect(use('write_circuit', { file: 'odd.coff', parts: Object.fromEntries(Array.from({ length: 10_000 }, (_, i) => [`r${i}`, 'generic/resistor'])) }).text).toContain('200 parts');
    expect(performance.now() - at).toBeLessThan(5000);
  });

  it('draw a page in which the names of a project stay words', () => {
    const evil = '</script><script>alert(1)</script><img src=x onerror=alert(1)>"\' onload=alert(1)';
    writeFileSync(join(folder, 'evil.coff'), JSON.stringify({ format: 1, name: evil, items: [{ uid: `u${evil}`, item: 'arduino/uno-r3', at: [0, 0], rot: 0, name: evil, code: `// ${evil}` }, { uid: 'l', item: 'generic/led-5mm', at: [90, 0], rot: 0, name: evil, props: { color: evil } }], wires: [{ id: evil, from: ['l', 'A'], to: [`u${evil}`, 'D13'], color: evil }] }));
    for (const to of ['evil.html', 'evil.svg']) {
      expect(use('draw_circuit', { file: 'evil.coff', to })).toMatchObject({ bad: false });
      const page = readFileSync(join(folder, to), 'utf8');
      expect(page, to).not.toMatch(/<img|<script>alert|"\s*onload/);
      expect(page.match(/<script/g)?.length ?? 0, to).toBe(to === 'evil.svg' ? 0 : 3);
    }
  });

  it('use a board as a phone does, over Bluetooth LE', () => {
    const lamp = (step: object) => use('run_circuit', { file: 'example:bluetooth-lamp', steps: [{ run: 0.3, bluetooth: { connect: 'Lamp', write: { '2a56': 1 } } }, { run: 0.2, ...step }] });
    expect(lamp({ lit: { lamp: true }, values: { '2a56': [1, 1] } })).toMatchObject({ bad: false, text: expect.not.stringContaining('✗') });
    expect(lamp({ values: { '2a56': [0, 0] } }).text).toContain('the Bluetooth value 2a56 is 1, not from 0 to 0');
    expect(lamp({ bluetooth: { conect: 'Lamp' } })).toMatchObject({ bad: true, text: expect.stringContaining('"connect"') });
    expect(lamp({ values: { battery: [0, 1] } }).bad).toBe(true);
  });

  it('say what is wrong with a wish, so that it can be put right', () => {
    expect(use('run_circuit', { file: 'example:alarm', secconds: 1 }).text).toContain('Known are: file, seconds');
    expect(use('run_circuit', { file: 'example:alarm', seconds: 1e9 }).bad).toBe(true);
    expect(use('run_circuit', { file: 'example:alarm', steps: [{ run: 1, looks: { x: '/etc/x.png' } }] }).bad).toBe(true);
    expect(use('describe_part', { id: 'generic/hcsr04' }).bad).toBe(true);
    expect(use('read_circuit', {}).text).toContain('"file"');
  });
});
