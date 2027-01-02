import { describe, expect, it } from 'vitest';
import { ESP32, ESP8266, Lab, PICO_W } from './net-lab.ts';

/** Messages between boards without a network, and the modules hashlib and cryptolib, in MicroPython. */

const RADIO = `
import network, espnow, time
sta = network.WLAN(network.STA_IF)
sta.active(True)
e = espnow.ESPNow()
e.active(True)
`;
const LISTEN = `${RADIO}
print('ME', sta.config('mac').hex())
while True:
    host, msg = e.recv()
    if msg:
        print(host.hex(), msg)
`;
const python = (source: string, item = ESP32) => ({ item, source, language: 'python' as const });
/** The address of a board on this desk, as a program writes it. */
const macOf = (uid: string): string => {
  const lab = new Lab({ [uid]: python(LISTEN) });
  lab.run(1);
  return `bytes.fromhex('${/ME (\w+)/.exec(lab.lines(uid).join('\n'))![1]!}')`;
};

describe('espnow in MicroPython', () => {
  const B = macOf('b');

  it('brings a message to one board and says whether it arrived', () => {
    const lab = new Lab({ a: python(`${RADIO}
time.sleep(0.5)
e.add_peer(${B})
print('sent', e.send(${B}, 'hello'))
print('sent', e.send(${B}, b'two', False))
time.sleep(0.1)
print(e.stats(), e.peer_count())
print(e.get_peer(${B})[2:])
`), b: python(LISTEN) });
    lab.run(2);
    expect(lab.lines('a').join('\n')).toContain('sent True\nsent True\n(2, 2, 0, 0, 0) (1, 0)\n(0, 0, False)');
    expect(lab.lines('b').join('\n')).toMatch(/\w{12} b'hello'\n\w{12} b'two'/);
    expect(lab.notes('a')).toBe('');
  });

  it('says why nobody got it', () => {
    const lab = new Lab({ a: python(`${RADIO}
e.add_peer(${B})
print('sent', e.send(${B}, 'hello'))
`), b: python('import network\nsta = network.WLAN(network.STA_IF)\nwhile True: pass') });
    lab.run(1);
    expect(lab.lines('a').join('\n')).toContain('sent False');
    expect(lab.notes('a')).toMatch(/sta\.active\(True\)/);
  });

  it('raises the errors of the board', () => {
    const lab = new Lab({ a: python(`${RADIO}
def attempt(f):
    try:
        f()
    except (OSError, ValueError) as x:
        print(x.args)
attempt(lambda: e.send(${B}, 'x'))
attempt(lambda: e.add_peer(b'123'))
e.add_peer(${B}, channel=7)
attempt(lambda: e.send(${B}, 'x'))
attempt(lambda: e.add_peer(${B}))
sta.active(False)
attempt(lambda: e.send(${B}, 'x'))
e.active(False)
attempt(lambda: e.recv(0))
`) });
    lab.run(2);
    expect(lab.lines('a')).toEqual([
      "(-12393, 'ESP_ERR_ESPNOW_NOT_FOUND')", "('invalid buffer length',)", "(-12397, 'ESP_ERR_ESPNOW_CHAN')", "(-12395, 'ESP_ERR_ESPNOW_EXIST')", "(-12396, 'ESP_ERR_ESPNOW_IF')", "(-12389, 'ESP_ERR_ESPNOW_NOT_INIT')",
    ]);
  });

  it('reaches everybody, and boards with a program for Arduino', () => {
    const arduino = `
#include <WiFi.h>
#include <esp_now.h>
void heard(const esp_now_recv_info_t *info, const uint8_t *data, int n) {
  Serial.printf("%d %.*s\\n", n, n, (const char *)data);
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  esp_now_init();
  esp_now_register_recv_cb(heard);
}
void loop() {}`;
    const lab = new Lab({ a: python(`${RADIO}
time.sleep(0.5)
all = b'\\xff' * 6
e.add_peer(all)
print(e.send(all, 'good morning'))
`), b: python(LISTEN, ESP8266), c: { item: ESP32, source: arduino } });
    lab.run(2);
    expect(lab.lines('a').join('\n')).toContain('True');
    expect(lab.lines('b').join('\n')).toContain("b'good morning'");
    expect(lab.lines('c').join('\n')).toContain('12 good morning');
  });

  it('calls a function, goes through a loop and gives up after a time', () => {
    const lab = new Lab({ a: python(`${RADIO}
time.sleep(0.5)
e.add_peer(${B})
for i in range(3):
    e.send(${B}, str(i))
`), b: python(`${RADIO}
got = []
def news(x):
    while x.any():
        got.append(x.irecv(0)[1].decode())
e.irq(news)
time.sleep(1)
print(got, [len(k) for k in e.peers_table], [v[0] for v in e.peers_table.values()])
e.irq(None)
e.config(timeout_ms=200)
start = time.ticks_ms()
for host, msg in e:
    if host is None:
        break
print(time.ticks_diff(time.ticks_ms(), start) // 10, e.config('timeout_ms'))
`) });
    lab.run(3);
    expect(lab.lines('b').join('\n')).toContain("['0', '1', '2'] [6] [-30]\n20 200");
  });

  it('throws away what does not fit', () => {
    const lab = new Lab({ a: python(`${RADIO}
time.sleep(0.5)
e.add_peer(${B})
for i in range(4):
    print(e.send(${B}, bytes(250)))
`), b: python(`${RADIO}
time.sleep(1)
print(e.stats())
`) });
    lab.run(2);
    expect(lab.lines('a').join('\n')).toContain('True\nTrue\nTrue\nTrue');
    expect(lab.lines('b').join('\n')).toContain('(0, 0, 0, 2, 2)');
    expect(lab.notes('b')).toContain('rxbuf');
  });

  it('works with asyncio', () => {
    const lab = new Lab({ a: python(`
import network, asyncio, aioespnow
network.WLAN(network.STA_IF).active(True)
e = aioespnow.AIOESPNow()
e.active(True)
e.add_peer(${B})
async def main():
    await asyncio.sleep(0.5)
    for i in range(3):
        print(await e.asend(${B}, 'n%d' % i))
        await asyncio.sleep_ms(100)
asyncio.run(main())
`), b: python(`
import network, asyncio, aioespnow
network.WLAN(network.STA_IF).active(True)
e = aioespnow.AIOESPNow()
e.active(True)
async def main():
    async for host, msg in e:
        print(msg)
asyncio.run(main())
`) });
    lab.run(2);
    expect(lab.lines('a').join('\n')).toContain('True\nTrue\nTrue');
    expect(lab.lines('b').join('\n')).toContain("bytearray(b'n0')\nbytearray(b'n1')\nbytearray(b'n2')");
  });

  it('is not there on a Pico W', () => {
    const lab = new Lab({ a: python('try:\n    import espnow\nexcept ImportError as x:\n    print(x)', PICO_W) });
    lab.run(1);
    expect(lab.lines('a').join('\n')).toContain("no module named 'espnow'");
  });
});

describe('hashlib and cryptolib in MicroPython', () => {
  const run = (source: string, item = PICO_W): string => {
    const lab = new Lab({ a: python(source, item) });
    lab.run(2);
    return lab.lines('a').join('\n').trim();
  };
  it('works out the sums', () => {
    // The values for "abc" stand in FIPS 180 and in RFC 1321.
    expect(run(`
import hashlib, binascii
h = hashlib.sha256(b'a')
h.update('bc')
print(binascii.hexlify(h.digest()))
print(hashlib.sha1(b'abc').digest().hex())
print(hashlib.md5(b'abc').digest().hex())
try:
    h.digest()
except ValueError as x:
    print(x)
print(hasattr(h, 'hexdigest'))
`)).toBe(`b'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
a9993e364706816aba3e25717850c26c9cd0d89d
900150983cd24fb0d6963f7d28e17f72
hash is final
False`);
    expect(run("import hashlib\nprint(hasattr(hashlib, 'sha1'), hasattr(hashlib, 'md5'))", ESP8266)).toBe('True False');
  });
  it('encrypts and decrypts', () => {
    // From FIPS 197, appendix C, and the first blocks of NIST SP 800-38A, F.2.1.
    expect(run(`
from cryptolib import aes
text = bytes.fromhex('00112233445566778899aabbccddeeff')
for n in (16, 32):
    key = bytes(range(n))
    secret = aes(key, 1).encrypt(text)
    print(secret.hex(), aes(key, 1).decrypt(secret) == text)
key = bytes.fromhex('2b7e151628aed2a6abf7158809cf4f3c')
iv = bytes(range(16))
two = bytes.fromhex('6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51')
c = aes(key, 2, iv)
room = bytearray(32)
c.encrypt(two, room)
print(room.hex())
print(aes(key, 2, iv).decrypt(room) == two)
for go in (lambda: c.decrypt(two), lambda: c.encrypt(b'short'), lambda: aes(b'x', 1), lambda: aes(key, 2)):
    try:
        go()
    except ValueError as x:
        print(x)
`)).toBe(`69c4e0d86a7b0430d8cdb78070b4c55a True
8ea2b7ca516745bfeafc49904b496089 True
7649abac8119b246cee98e9b12e9197d5086cb9b507219ee95db113a917678b2
True
can't encrypt & decrypt
blksize % 16
key
IV`);
  });
});
