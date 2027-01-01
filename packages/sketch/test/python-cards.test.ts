import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { storedIn } from '../src/devices/store-files.ts';
import { build } from '../src/index.ts';
import { Trial } from './show.ts';

const PICO = 'raspberry-pi/pico';
const CARD = 'generic/microsd-module';
const WIRES = ['u:VBUS c:VCC', 'u:GND1 c:GND', 'u:GP18 c:SCK', 'u:GP19 c:MOSI', 'u:GP16 c:MISO', 'u:GP17 c:CS'];
const HEAD = `import os, sdcard
from machine import Pin, SPI
spi = SPI(0, baudrate=1000000, sck=Pin(18), mosi=Pin(19), miso=Pin(16))
cs = Pin(17, Pin.OUT)
`;
const on = (source: string, wires = WIRES): Trial => new Trial({ u: PICO, c: CARD }, wires, source, 'python');
/** What the program prints, also when it stops with an error. */
const say = (t: Trial, seconds = 1): string[] => {
  t.rig.run(seconds);
  return t.text.replace(/\n>>>$/, '').split('\n').map((l) => l.trimEnd());
};

describe('memory cards in MicroPython', () => {
  it('are hung into a folder and hold files', () => {
    const t = on(`${HEAD}
sd = sdcard.SDCard(spi, cs)
vfs = os.VfsFat(sd)
os.mount(vfs, "/sd")
with open("/sd/log.txt", "w") as f:
    f.write("hello\\n")
with open("/sd/log.txt", "a") as f:
    f.write("again\\n")
os.mkdir("/sd/data")
with open("/sd/data/çay.csv", "w") as f:
    f.write("1,2")
print(open("/sd/log.txt").read())
print(os.listdir("/"), os.listdir("/sd"), os.listdir("/sd/data"))
print(os.stat("/sd/log.txt")[6], os.stat("/sd/data")[0], sd.sectors, sd.ioctl(5, 0))
s = os.statvfs("/sd")
print(s[0] * s[2] // 1000000000, s[3] < s[2])
os.rename("/sd/log.txt", "/sd/old.txt")
os.remove("/sd/data/çay.csv")
os.rmdir("/sd/data")
print(os.listdir("/sd"))
os.chdir("/sd")
print(os.getcwd(), os.listdir(), open("old.txt").readline())
os.chdir("/")
os.umount("/sd")
print(os.listdir("/"))
`);
    expect(say(t)).toEqual(['hello', 'again', '', "['main.py', 'sd'] ['log.txt', 'data'] ['çay.csv']", '12 16384 15624192 512', '8 True', "['old.txt']", "/sd ['old.txt'] hello", '', "['main.py']"]);
    expect(t.notes).toEqual([]);
    expect(storedIn(t.rig.wiring.device('c')!)!.files!.list()).toEqual([{ path: '/old.txt', size: 12 }]);
  });

  it('tell what went wrong', () => {
    const last = (source: string, wires = WIRES): string => say(on(HEAD + source, wires)).at(-1)!;
    expect(last('sd = sdcard.SDCard(spi, cs)', WIRES.slice(0, 5))).toBe('OSError: no SD card');
    expect(last('sd = sdcard.SDCard(spi, cs)\nos.mount(sd, "/sd")\nos.mount(sd, "/sd")')).toBe('OSError: [Errno 1] EPERM');
    expect(last('sd = sdcard.SDCard(spi, cs)\nos.mount(sd, "/")')).toBe('OSError: [Errno 1] EPERM');
    expect(last('os.umount("/sd")')).toBe('OSError: [Errno 22] EINVAL');
    expect(last('sd = sdcard.SDCard(spi, cs)\nos.mount(sd, "/sd", readonly=True)\nopen("/sd/a.txt", "w")')).toBe('OSError: 30');
    expect(last('sd = sdcard.SDCard(spi, cs)\nos.mount(sd, "/sd")\nopen("/a.txt", "w").close()\nos.rename("/a.txt", "/sd/a.txt")')).toBe('OSError: [Errno 1] EPERM');
  });

  it('can be taken out while the program runs', () => {
    const t = on(`${HEAD}import time
os.mount(sdcard.SDCard(spi, cs), "/sd")
while True:
    try:
        with open("/sd/a.txt", "a") as f:
            f.write("x")
        print("ok")
    except OSError as e:
        print("gone", e.errno)
    time.sleep(1)
`);
    t.run(0.5);
    t.sense('c', { cardOut: 1 });
    t.run(1);
    t.sense('c', { cardOut: 0 });
    expect(say(t)).toEqual(['ok', 'gone 5', 'ok']);
    expect(t.notes).toEqual([expect.stringContaining('The SD card does not answer any more')]);
  });

  it('work with the slot of a board and with machine.SDCard', () => {
    const run = (board: string, source: string): string[] => {
      const t = new Trial({ u: board }, [], source, 'python');
      return [...say(t), ...t.notes];
    };
    const use = 'os.mount(sd, "/sd")\nopen("/sd/a.txt", "w").close()\nprint(os.listdir("/sd"))';
    expect(run('ai-thinker/esp32-cam', `import os, machine\nsd = machine.SDCard()\n${use}\nprint(sd.info())`)).toEqual(["['a.txt']", '(7999586304, 512)']);
    expect(run('ai-thinker/esp32-cam', `import os, machine\nsd = machine.SDCard(slot=1, width=4)\n${use}`)).toEqual(["['a.txt']", expect.stringContaining('bright lamp')]);
    expect(run('seeed/xiao-esp32s3-sense', `import os, machine\nsd = machine.SDCard(slot=2, sck=7, miso=8, mosi=9, cs=21)\n${use}`)).toEqual(["['a.txt']"]);
    expect(run('sparkfun/thing-plus-esp32-s3', `import vfs as os, machine\nsd = machine.SDCard(slot=1, width=4, sck=38, cmd=34, data=(39, 40, 47, 33))\nos.mount(sd, "/sd")\nprint("ok")`)).toEqual(['ok']);
    expect(run('sparkfun/thing-plus-esp32-c6', 'import machine\nmachine.SDCard(slot=1)').at(-1)).toBe('ValueError: invalid slot number');
    expect(run('sparkfun/thing-plus-esp32-c6', 'import machine\nmachine.SDCard()').at(-1)).toBe('ValueError: SPI pin values required');
    expect(run('espressif/esp32-devkitc-v4', 'import os, machine\nos.mount(machine.SDCard(), "/sd")').find((l) => l.startsWith('OSError'))).toBe('OSError: 16');
  });

  it('answer a driver that the person brings along', () => {
    // Our own words for what such drivers ask: wake the card up, find out its kind and its size.
    const driver = `
from micropython import const
class SDCard:
    def __init__(self, spi, cs, baudrate=1320000):
        self.spi = spi
        self.cs = cs
        self.cs.init(self.cs.OUT, value=1)
        self.spi.init(baudrate=100000, phase=0, polarity=0)
        self.spi.write(b"\\xff" * 16)
        if self.ask(0, 0, 0x95) != 1:
            raise OSError("no SD card")
        if self.ask(8, 0x1AA, 0x87) != 1:
            raise OSError("old card")
        while True:
            self.ask(55, 0, 0)
            if self.ask(41, 0x40000000, 0) == 0:
                break
        self.ask(9, 0, 0, False)
        while self.spi.read(1, 0xFF)[0] != 0xFE:
            pass
        csd = self.spi.read(16, 0xFF)
        self.cs(1)
        self.sectors = ((csd[7] << 16 | csd[8] << 8 | csd[9]) + 1) * 1024
    def ask(self, command, value, crc, end=True):
        self.cs(0)
        self.spi.write(bytes([0x40 | command, value >> 24, value >> 16 & 255, value >> 8 & 255, value & 255, crc]))
        for _ in range(100):
            got = self.spi.read(1, 0xFF)[0]
            if not got & 0x80:
                break
        if end:
            self.cs(1)
            self.spi.write(b"\\xff")
        return got
    def readblocks(self, n, buf):
        pass
`;
    const t = on('');
    t.rig.load('u', build(`${HEAD}sd = sdcard.SDCard(spi, cs)
print(sd.sectors)
os.mount(sd, "/sd")
with open("/sd/a.txt", "w") as f:
    f.write("x")
print(os.listdir("/sd"))
`, load(PICO), 'python', { files: [{ name: 'sdcard.py', text: driver }] }).program!);
    expect(say(t)).toEqual(['15624192', "['a.txt']"]);
  });
});
