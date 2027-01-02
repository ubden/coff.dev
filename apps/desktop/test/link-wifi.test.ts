import { spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as path } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { Link, matches, pinsBehind, sureMatch } from '../src/link.ts';
import { AirError, fitsPassword, proof, WifiTransport, type AirTrouble } from '../src/link-wifi.ts';
import { build as desk } from '../../../packages/project/test/desk.ts';
import { LabWires } from './wires-lab.ts';
import { NodeWires } from './wires-node.ts';

/** The library as it goes onto real boards. Its text stands in the program, because the lab has a small one of its own under this name. */
const LIBRARY = readFileSync(new URL('../../../firmware/coff-link/src/CoffLinkWiFi.h', import.meta.url), 'utf8');
const program = (wifi: string, setup = '', loop = '', password = 'sekiz-isaret') => `${LIBRARY}
void setup() {
  Serial.begin(115200);
  ${wifi}
  ${setup}
  CoffLinkWiFi.begin("${password}");
}
void loop() {
  CoffLinkWiFi.update();
  ${loop}
}`;
const JOIN = 'WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50);';

const closing: (() => void)[] = [];
afterEach(() => closing.splice(0).forEach((f) => f()));
const lab = (...all: ConstructorParameters<typeof LabWires>) => {
  const l = new LabWires(...all);
  closing.push(() => l.stop());
  return l;
};
const why = async (what: Promise<unknown>): Promise<AirTrouble | 'fine'> => what.then(() => 'fine' as const, (e: unknown) => (e instanceof AirError ? e.why : 'failed'));
const until = async (what: () => boolean, ms = 8000) => {
  for (const end = Date.now() + ms; !what(); await new Promise((go) => setTimeout(go, 10))) if (Date.now() > end) throw new Error('it never came');
};
const ipOf = (l: LabWires) => l.rig.net.boards[0]!.link!.ip;

describe('the proof of the password', () => {
  it('is HMAC-SHA256 over who speaks and both numbers', () => {
    const [a, b] = ['0'.repeat(32), 'f'.repeat(32)];
    expect(proof('güneşli gün', 'board', a, b)).toBe(createHmac('sha256', 'güneşli gün').update(`board ${a} ${b}`).digest('hex'));
    expect(proof('güneşli gün', 'board', a, b)).not.toBe(proof('güneşli gün', 'computer', a, b));
    // The example in PROTOCOL.md.
    expect(readFileSync(new URL('../../../firmware/coff-link/PROTOCOL.md', import.meta.url), 'utf8')).toContain(proof('coffcoff', 'computer', '00112233445566778899aabbccddeeff', 'ffeeddccbbaa99887766554433221100'));
  });
  it('needs 8 to 64 bytes', () => {
    expect(['1234567', '12345678', 'x'.repeat(64), 'x'.repeat(65), 'ş'.repeat(33)].map(fitsPassword)).toEqual([false, true, true, false, false]);
  });
});

describe.each([
  ['espressif/esp32-devkitc-v4', JOIN, 'GPIO2', 2],
  ['nodemcu/devkit-v1', JOIN, 'D1', 5],
  ['raspberry-pi/pico-w', JOIN, 'GP15', 15],
] as const)('the library for boards with WiFi on %s', (board, join, pin, n) => {
  it('lets in who knows the password, and its pins come alive', async () => {
    const l = lab(board, program(join, `pinMode(${n}, OUTPUT); digitalWrite(${n}, HIGH);`));
    await until(() => l.text.includes('CoffLink: '));
    expect(l.text).toContain(`CoffLink: ${ipOf(l)}\n`);
    const line = await WifiTransport.call(l, ipOf(l), 2633, 'sekiz-isaret');
    const link = new Link();
    await link.connect(line);
    closing.push(() => void link.disconnect());
    await until(() => !!link.board.hello && [...link.board.pins].some((p) => p.n === n));
    expect(link.board.hello!.board).toBe(board);
    expect([...link.board.pins].find((p) => p.n === n)!.letter).toBe('O');
    expect([link.air, link.board.frames.broken, link.board.text]).toEqual([true, 0, '']);
    // The signs of life keep the line open.
    l.turn(7);
    expect(l.rig.controllers[0]!.hands.get(pin)).toBe('high');
  }, 40_000);
});

describe('a board that is called over WiFi', () => {
  it('sends a wrong password away, and waits before the next try', async () => {
    const l = lab('espressif/esp32-devkitc-v4', program(JOIN));
    await until(() => l.text.includes('CoffLink: '));
    expect(await why(WifiTransport.call(l, ipOf(l), 2633, 'sekiz-isareT'))).toBe('password');
    expect(await why(WifiTransport.call(l, ipOf(l), 2633, 'sekiz-isaret'))).toBe('failed');
    l.turn(1.1);
    const line = await WifiTransport.call(l, ipOf(l), 2633, 'sekiz-isaret');
    // Only one at a time.
    expect(await why(WifiTransport.call(l, ipOf(l), 2633, 'sekiz-isaret'))).toBe('taken');
    await line.close();
    l.turn(0.3);
    await (await WifiTransport.call(l, ipOf(l), 2633, 'sekiz-isaret')).close();
  }, 40_000);

  it('hangs up when nobody speaks any more', async () => {
    const l = lab('espressif/esp32-devkitc-v4', program(JOIN));
    await until(() => l.text.includes('CoffLink: '));
    const said: string[] = [];
    let over = 0;
    const wire = await l.open(ipOf(l), 2633, true, (b) => said.push(b), () => over++);
    l.turn(0.5);
    const board = /^CoffLink 1 ([\da-f]{32})\n$/.exec(said.join(''))![1]!;
    l.turn(3);
    expect(over).toBe(0);
    l.turn(2);
    expect(over).toBe(1);
    // Two calls never get the same number.
    said.length = 0;
    const second = await l.open(ipOf(l), 2633, true, (b) => said.push(b), () => over++);
    l.turn(0.5);
    const next = /^CoffLink 1 ([\da-f]{32})\n$/.exec(said.join(''))![1]!;
    expect(next).not.toBe(board);
    second.send(`${'a'.repeat(32)} ${proof('sekiz-isaret', 'computer', next, 'a'.repeat(32))}\n`);
    l.turn(0.5);
    expect(said.join('')).toContain(`ok ${proof('sekiz-isaret', 'board', next, 'a'.repeat(32))}\n`);
    l.turn(5);
    expect(over).toBe(2);
    wire.close();
  }, 40_000);

  it('does not open with a short password', async () => {
    const l = lab('espressif/esp32-devkitc-v4', program(JOIN, '', '', 'kisa'));
    await until(() => l.text.includes('needs 8 to 64'));
    expect(await why(WifiTransport.call(l, ipOf(l), 2633, 'kisa'))).toBe('failed');
  }, 40_000);

  it('works in the network of the board itself', async () => {
    const l = lab('espressif/esp32-devkitc-v4', program('WiFi.softAP("Kartim", "coffcoff");'));
    await until(() => l.text.includes('CoffLink: '));
    expect(l.text).toContain('CoffLink: 192.168.4.1\n');
  }, 40_000);
});

const python = ['python3', 'python'].find((p) => /^Python 3\.(?:[89]|\d\d)/.test(spawnSync(p, ['--version'], { encoding: 'utf8' }).stdout ?? ''));
/** Starts the file of the Raspberry Pi. What its program "pinctrl" says stands in a file of the test. */
const DRIVER = `
import sys, types
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv.pop(1))
said = sys.argv.pop(1)
import coff_link as c
def run(command, **how):
    if command[0] != 'pinctrl' or command[1:] != ['get', '2-27']:
        raise OSError('only this is asked')
    return types.SimpleNamespace(stdout=open(said, encoding='utf-8').read())
c.subprocess.run = run
c.board = lambda: ('raspberry-pi/5', 'BCM2712')
c.main()
`;

describe.skipIf(!python)('the file for a Raspberry Pi', () => {
  const start = async (pins: string) => {
    const dir = mkdtempSync(path(tmpdir(), 'coff-pi-'));
    const said = path(dir, 'pins.txt');
    writeFileSync(said, pins);
    const pi = spawn(python!, ['-I', '-c', DRIVER, fileURLToPath(new URL('../../../firmware/coff-link-pi', import.meta.url)), said, '--host', '127.0.0.1', '--port', '0'], { env: { ...process.env, COFF_LINK_PASSWORD: 'kırmızı ışık' } });
    let out = '';
    let bad = '';
    pi.stdout.on('data', (d) => (out += String(d)));
    pi.stderr.on('data', (d) => (bad += String(d)));
    closing.push(() => (pi.kill(), pi.once('exit', () => rmSync(dir, { recursive: true, force: true }))));
    await until(() => /CoffLink: 127\.0\.0\.1:\d+/.test(out) || !!bad, 15_000);
    expect(bad).toBe('');
    const wires = new NodeWires();
    wires.world.set('pi:2633', Number(/127\.0\.0\.1:(\d+)/.exec(out)![1]));
    return { wires, change: (words: string) => writeFileSync(said, words) };
  };

  it('tells what pinctrl says, and nothing to somebody without the password', async () => {
    // As its makers print it: number, function, drive, pull, level, name.
    const { wires, change } = await start(' 2: a3    pu | hi // GPIO2 = SDA1\n 4: no    pu | -- // GPIO4 = none\n17: op dh pd | hi // GPIO17 = output\n22: ip    pu | lo // GPIO22 = input\n23: ip    pd | lo // GPIO23 = input\n');
    expect(await why(WifiTransport.call(wires, 'pi', 2633, 'kirmizi isik'))).toBe('password');
    const line = await WifiTransport.call(wires, 'pi', 2633, 'kırmızı ışık');
    const link = new Link();
    await link.connect(line);
    closing.push(() => void link.disconnect());
    await until(() => [...link.board.pins].length === 4);
    const now = () => Object.fromEntries([...link.board.pins].map((p) => [p.n, p.letter]));
    expect(now()).toEqual({ 2: 'X', 17: 'O', 22: 'u', 23: 'i' });
    expect(link.board.hello).toMatchObject({ numbers: 'g', volts: 3.3, board: 'raspberry-pi/5' });
    change('17: op dl pd | lo // GPIO17 = output\n22: ip    pu | hi // GPIO22 = input\n');
    await until(() => now()[17] === 'o');
    expect(now()).toEqual({ 17: 'o', 22: 'U' });
    expect([link.board.frames.broken, link.board.frames.lost]).toEqual([0, 0]);
    // The board on the desk is found, and its pins by their GPIO numbers.
    const { project, items } = desk({ pi: 'raspberry-pi/5' }, []);
    const match = sureMatch(matches(link.board.hello!, project, items));
    expect(match).toMatchObject({ uid: 'pi', by: 'name' });
    expect(pinsBehind(match!.item, 'g')(17).length).toBeGreaterThan(0);
  }, 40_000);

  it('reads the older program as well', () => {
    const got = spawnSync(python!, ['-I', '-c', `import sys; sys.dont_write_bytecode = True; sys.path.insert(0, sys.argv[1]); import coff_link as c
for line in ['GPIO 17: level=1 func=OUTPUT pull=DOWN', 'GPIO 4: level=0 fsel=0 func=INPUT pull=UP', 'GPIO 2: level=1 alt=0 func=SDA1 pull=UP', 'BANK0 (GPIO 0 to 27):', ' 4: no    pu | -- // GPIO4 = none']: print(c.read_line(line))
print(c.checksum('123456789'), c.at_home('192.168.1.5'), c.at_home('8.8.8.8'), c.at_home('fe80::1%eth0'))`, fileURLToPath(new URL('../../../firmware/coff-link-pi', import.meta.url))], { encoding: 'utf8' });
    expect(got.stderr).toBe('');
    expect(got.stdout.trim().split(/\r?\n/)).toEqual(["(17, 'O')", "(4, 'u')", "(2, 'X')", 'None', 'None', '29B1 True False True']);
  }, 20_000);
});
