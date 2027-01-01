import type { Item } from '@coff/catalog';
import { Bench } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, bytesOf, Handset, Rig, textOf } from '../src/index.ts';

const PICO_W = 'raspberry-pi/pico-w';
const ESP32 = 'espressif/esp32-devkitc-v4';
const BOX = '7a5c0001-3d4e-4b6f-9a21-c0ff0de51170';
const WORD = '7a5c0002-3d4e-4b6f-9a21-c0ff0de51170';

/** Boards with a program in MicroPython, and a phone. */
class Room {
  readonly rig: Rig;
  readonly phone: Handset;
  constructor(...boards: [item: string, source: string][]) {
    const { project, items } = desk(Object.fromEntries(boards.map(([item], i) => [`b${i}`, item])), []);
    this.rig = new Rig(new Bench(project, items), new Map(boards.map(([item, source], i) => [`b${i}`, build(source, items.get(item) as Item, 'python').program!])));
    this.phone = new Handset(this.rig.net.air, () => this.rig.bench.time);
  }
  run(seconds: number): this {
    this.rig.run(seconds);
    return this;
  }
  at = (i: number) => this.rig.controllers[i]!;
  /** What it printed, without the prompt that comes after the last line of a program. */
  lines(i: number): string[] {
    expect(this.at(i).problem?.text.en).toBeUndefined();
    return this.at(i).text.replaceAll('>>> ', '').trimEnd().split('\n').map((l) => l.trimEnd());
  }
  notes = (i: number): string[] => [...this.at(i).notes.values()].map((n) => n.text.en);
  join(name: string): this {
    this.phone.search(true);
    this.run(0.8);
    this.phone.connect(this.phone.list.find((n) => n.name === name)!.mac);
    this.run(1.5);
    expect(this.phone.state).toBe('joined');
    return this;
  }
}

const SERVER = `import bluetooth
BOX = bluetooth.UUID("${BOX}")
WORD = (bluetooth.UUID("${WORD}"), bluetooth.FLAG_READ | bluetooth.FLAG_WRITE | bluetooth.FLAG_NOTIFY)
ble = bluetooth.BLE()
ble.active(True)

def shout():
    ble.gap_advertise(100000, b"\\x02\\x01\\x06\\x04\\x09Box", resp_data=b"\\x11\\x07" + bytes(BOX))

def irq(event, data):
    if event == 1:
        print("hello", data[0], len(bytes(data[2])))
    elif event == 2:
        print("bye")
        shout()
    elif event == 3:
        conn, handle = data
        words = ble.gatts_read(handle)
        print("got", words)
        ble.gatts_notify(conn, handle, b"thanks for " + words)

ble.irq(irq)
((word,),) = ble.gatts_register_services(((BOX, (WORD,)),))
ble.gatts_write(word, "first")
shout()
`;

describe('the module bluetooth', () => {
  it('offers values to the phone, on a Pico W and on an ESP32', () => {
    for (const board of [PICO_W, ESP32]) {
      const room = new Room([board, SERVER]).join('Box');
      const { phone } = room;
      const word = phone.find(WORD)!;
      phone.read(word);
      room.run(0.2);
      expect(textOf(phone.known.get(word)!.bytes)).toBe('first');
      phone.hear(word, true);
      room.run(0.2);
      phone.write(word, bytesOf('tea', 'text')!);
      room.run(0.3);
      expect(textOf(phone.known.get(word)!.bytes)).toBe('thanks for tea');
      phone.leave();
      room.run(0.3);
      expect(room.lines(0)).toEqual([board === PICO_W ? 'hello 64 6' : 'hello 0 6', "got b'tea'", 'bye']);
    }
  });

  it('keeps 20 bytes of a value, until the program asks for more', () => {
    const long = 'x'.repeat(30);
    const got = (source: string): string => {
      const room = new Room([PICO_W, source]).join('Box');
      room.phone.write(room.phone.find(WORD)!, bytesOf(long, 'text')!);
      return room.run(0.3).lines(0)[1]!;
    };
    expect(got(SERVER)).toBe(`got b'${'x'.repeat(20)}'`);
    expect(got(SERVER.replace('ble.gatts_write(word, "first")', 'ble.gatts_set_buffer(word, 50)'))).toBe(`got b'${long}'`);
  });

  it('gives names and errors as the real one', () => {
    const room = new Room([PICO_W, `import bluetooth
u = bluetooth.UUID(0x180F)
print(u, bytes(u), u == bluetooth.UUID(b"\\x0f\\x18"), u in [bluetooth.UUID(0x180F)])
for bad in (lambda: bluetooth.UUID("12"), lambda: bluetooth.BLE().gap_scan(10), lambda: bluetooth.BLE().config("colour"), lambda: bluetooth.BLE().irq(5)):
    try:
        bad()
    except Exception as e:
        print(type(e).__name__, e)
ble = bluetooth.BLE()
print(ble is bluetooth.BLE(), ble.active(), ble.active(True))
print(ble.config("gap_name"), [n for n in dir(bluetooth) if n.startswith("FLAG")] == sorted(["FLAG_INDICATE", "FLAG_NOTIFY", "FLAG_READ", "FLAG_WRITE", "FLAG_WRITE_NO_RESPONSE"]))
`]).run(0.6);
    expect(room.lines(0)).toEqual(["UUID(0x180f) b'\\x0f\\x18' True True", 'ValueError UUID too short', 'OSError [Errno 19] ENODEV', 'ValueError unknown config param', 'ValueError invalid handler', 'True False True', expect.stringMatching(/^b'MPY BTSTACK' (True|False)$/)]);
  });

  it('explains the comma that is missing', () => {
    const room = new Room([PICO_W, SERVER.replace('((BOX, (WORD,)),)', '((BOX, (WORD,)))')]).run(0.5);
    expect(room.at(0).problem?.text.en).toMatch(/put a comma behind it/);
  });

  // MicroPython adds a text to bytes, and the helpers that everybody uses for advertisements need that.
  const HELPER = `import bluetooth, struct, time
def payload(name, services):
    out = bytearray()
    def add(kind, value):
        nonlocal out
        out += struct.pack("BB", len(value) + 1, kind) + value
    add(1, b"\\x06")
    add(9, name)
    for u in services:
        add(3 if len(bytes(u)) == 2 else 7, bytes(u))
    return out
def field(data, kind):
    i, out = 0, []
    while i + 1 < len(data):
        if data[i + 1] == kind:
            out.append(data[i + 2 : i + data[i] + 1])
        i += 1 + data[i]
    return out
ble = bluetooth.BLE()
ble.active(True)
`;

  it('puts a name into an advertisement and reads it out of one', () => {
    const near = `${HELPER}ble.gap_advertise(100000, payload("Room", [bluetooth.UUID(0x181A)]))`;
    const far = `${HELPER}
def irq(event, data):
    if event == 5:
        name = field(data[4], 9)
        print(str(name[0], "utf-8"), bluetooth.UUID(field(data[4], 3)[0]), "Room" in bytes(data[4]), data[2])
        ble.gap_scan(None)
        ble.gap_connect(data[0], bytes(data[1]))
    elif event == 6:
        print("done")
    elif event == 7:
        print("joined", data[0])
        ble.gattc_discover_services(data[0])
    elif event == 9:
        print(data[3])
    elif event == 10:
        ble.gap_disconnect(data[0])
    elif event == 8:
        print("left", data[0])
ble.irq(irq)
ble.gap_scan(2000, 30000, 30000)`;
    expect(new Room([PICO_W, near], [ESP32, far]).run(2).lines(1)).toEqual(['Room UUID(0x181a) True 0', 'done', 'joined 0', 'UUID(0x1800)', 'UUID(0x1801)', 'left 0']);
    expect(new Room([ESP32, near], [PICO_W, far]).run(2).lines(1)).toEqual(['Room UUID(0x181a) True 0', 'done', 'joined 64', 'UUID(0x1800)', 'UUID(0x1801)', 'left 64']);
  });

  it('says that ş has two bytes and that a name is too long', () => {
    const shout = (name: string) => `${HELPER}ble.gap_advertise(100000, payload("${name}", [bluetooth.UUID("${BOX}")]))`;
    const room = new Room([PICO_W, shout('Işık')]).run(1);
    expect(room.notes(0)).toEqual([expect.stringMatching(/name\.encode\(\)/)]);
    // The Pico W sends nothing and says nothing, the ESP32 stops the program.
    const long = new Room([PICO_W, shout('a name that is long')]).run(1);
    long.phone.search(true);
    long.run(0.5);
    expect(long.phone.list.map((n) => n.name)).toEqual([undefined]);
    expect(long.notes(0)).toEqual([expect.stringMatching(/only holds 31 bytes/)]);
    expect(new Room([ESP32, shout('a name that is long')]).run(1).at(0).problem?.text.en).toMatch(/only holds 31 bytes/);
  });

  it('takes the time between two advertisements in microseconds', () => {
    const shout = (us: number) => `import bluetooth\nble = bluetooth.BLE()\nble.active(True)\nble.gap_advertise(${us}, b"\\x02\\x01\\x06")`;
    expect(new Room([ESP32, shout(1000)]).run(0.5).at(0).problem?.text.en).toMatch(/in microseconds and at least 20000/);
    for (const board of [ESP32, PICO_W]) expect(new Room([board, shout(100)]).run(0.5).notes(0)).toEqual([expect.stringMatching(/Write 100000 for ten in a second/)]);
  });

  it('does not call a function again that has failed', () => {
    const room = new Room([ESP32, SERVER.replace('print("hello", data[0], len(bytes(data[2])))', 'print("hello", data[9])')]).join('Box');
    room.phone.leave();
    room.run(0.4);
    expect(room.lines(0).filter((l) => /hello|bye|Unhandled/.test(l))).toEqual(['Unhandled exception in IRQ callback handler']);
    expect(room.notes(0)).toEqual([expect.stringMatching(/does not call it again/)]);
  });

  it('lets a program that sends all the time live when the phone goes', () => {
    const source = `import bluetooth, time
ble = bluetooth.BLE()
ble.active(True)
joined = set()
def irq(event, data):
    if event == 1:
        joined.add(data[0])
    elif event == 2:
        joined.remove(data[0])
        print("left")
ble.irq(irq)
((h,),) = ble.gatts_register_services(((bluetooth.UUID("${BOX}"), ((bluetooth.UUID("${WORD}"), bluetooth.FLAG_NOTIFY),)),))
ble.gap_advertise(100000, b"\\x02\\x01\\x06\\x04\\x09" + "Box")
while True:
    for c in joined:
        ble.gatts_notify(c, h, "tick")
    time.sleep_ms(5)
`;
    for (const board of [PICO_W, ESP32]) {
      const room = new Room([board, source]).join('Box');
      room.phone.hear(room.phone.find(WORD)!, true);
      room.run(0.5);
      room.phone.leave();
      expect(room.run(0.5).lines(0)).toEqual(['left']);
      expect(room.notes(0)).toEqual([]);
    }
  });

  it('is not there without a radio', () => {
    for (const board of ['raspberry-pi/pico', 'wemos/d1-mini', 'wemos/s2-mini']) expect(new Room([board, 'import bluetooth']).run(0.2).at(0).problem?.text.en).toMatch(/^This board has no Bluetooth/);
    expect(new Room(['raspberry-pi/pico', 'import aioble']).run(0.2).at(0).problem?.text.en).toMatch(/^This board has no Bluetooth/);
  });
});

const LAMP = `import asyncio, aioble, bluetooth
lamp = aioble.Service(bluetooth.UUID("${BOX}"))
word = aioble.Characteristic(lamp, bluetooth.UUID("${WORD}"), read=True, write=True, notify=True, capture=True)
aioble.register_services(lamp)

async def listen():
    while True:
        connection, data = await word.written()
        print("got", data)
        word.write(b"now " + data, send_update=True)

async def meet():
    while True:
        async with await aioble.advertise(100_000, name="Lamp", services=[bluetooth.UUID("${BOX}")]) as connection:
            print("hello", connection.is_connected())
            await connection.disconnected(timeout_ms=None)
            print("bye")

async def main():
    await asyncio.gather(listen(), meet())

asyncio.run(main())
`;

describe('aioble', () => {
  it('connects while it is still searching, and tells of a try that failed', () => {
    const remote = `import asyncio, aioble, bluetooth, time
async def main():
    async with aioble.scan(3000, interval_us=30000, window_us=30000, active=True) as scanner:
        async for result in scanner:
            if result.name() == "Lamp":
                connection = await result.device.connect()
                print("in", connection.is_connected())
                async for s in connection.services():
                    break
                try:
                    await connection.service(bluetooth.UUID("${BOX}"))
                except ValueError as e:
                    print(e)
                await connection.disconnect()
    nobody = aioble.Device(aioble.ADDR_PUBLIC, "aa:bb:cc:dd:ee:ff")
    start = time.ticks_ms()
    try:
        await nobody.connect(timeout_ms=3000)
    except asyncio.TimeoutError:
        print("nobody", time.ticks_diff(time.ticks_ms(), start) // 100)
    print((await nobody.connect()).is_connected())
asyncio.run(main())
`;
    const room = new Room([PICO_W, LAMP], [ESP32, remote]).run(6);
    expect(room.lines(1)).toEqual(['in True', 'Discovery in progress', 'nobody 30', 'False']);
    expect(room.notes(1)).toEqual([expect.stringMatching(/left with break/), expect.stringMatching(/without trying/)]);
  });

  it('packs an advertisement as the library does', () => {
    const shout = (what: string) => `import asyncio, aioble, bluetooth\nasyncio.run(aioble.advertise(100_000, ${what}))`;
    // The library leaves the last of the 31 bytes free, so 28 letters go in and 29 do not.
    expect(new Room([ESP32, shout(`name="${'x'.repeat(29)}"`)]).run(0.5).at(0).text).toMatch(/ValueError: Advertising payload too long/);
    const room = new Room([ESP32, shout(`name="${'x'.repeat(28)}", services=[bluetooth.UUID(0x180F), bluetooth.UUID(0x180A)], appearance=768`)]).run(0.5);
    room.phone.search(true);
    room.run(0.5);
    expect(room.phone.list.map((n) => [n.name, n.seen.services, n.seen.look])).toEqual([['x'.repeat(28), ['180f', '180a'], 768]]);
  });

  it('waits for the phone', () => {
    const room = new Room([PICO_W, LAMP]).join('Lamp');
    const { phone } = room;
    const word = phone.find(WORD)!;
    phone.hear(word, true);
    room.run(0.2);
    phone.write(word, bytesOf('on', 'text')!);
    room.run(0.3);
    expect(textOf(phone.known.get(word)!.bytes)).toBe('now on');
    phone.leave();
    room.run(0.3);
    expect(room.lines(0)).toEqual(['hello True', "got b'on'", 'bye']);
    phone.search(true);
    room.run(0.5);
    expect(phone.list.map((n) => n.name)).toEqual(['Lamp']);
  });

  it('finds another board and talks to it', () => {
    const remote = `import asyncio, aioble, bluetooth
BOX = bluetooth.UUID("${BOX}")

async def find():
    async with aioble.scan(5000, interval_us=30000, window_us=30000, active=True) as scanner:
        async for result in scanner:
            if result.name() == "Lamp" and BOX in result.services():
                return result.device

async def main():
    device = await find()
    connection = await device.connect()
    async with connection:
        service = await connection.service(BOX)
        word = await service.characteristic(bluetooth.UUID("${WORD}"))
        print(await connection.service(bluetooth.UUID(0x180F)))
        await word.subscribe(notify=True)
        await word.write(b"off")
        print(await word.notified(timeout_ms=1000), await word.read())
        try:
            await word.notified(timeout_ms=100)
        except asyncio.TimeoutError:
            print("quiet")
    print(connection.is_connected())
    try:
        await word.read()
    except TypeError as e:
        print("gone:", e)

asyncio.run(main())
`;
    const room = new Room([PICO_W, LAMP], [ESP32, remote]).run(3);
    expect(room.lines(1)).toEqual(['None', "b'now off' b'now off'", 'quiet', 'False', "gone: can't convert NoneType to int"]);
    expect(room.lines(0)).toEqual(['hello True', "got b'off'", 'bye']);
  });
});
