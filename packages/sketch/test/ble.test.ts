import type { Item } from '@coff/catalog';
import { Bench, validateLesson, type Check, type Lesson } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { AD, Advert, Air, bytesUuid, CAN, char, desc, piece, read, readUuid, service, short, uuidBytes, wide, type Report } from '../src/ble.ts';
import { build, bytesOf, Handset, hexOf, numberOf, Rig, textOf, Trial, wordsFor } from '../src/index.ts';

type Parts = Parameters<typeof desk>[0];
const ESP32 = 'espressif/esp32-devkitc-v4';
const S3 = 'espressif/esp32-s3-devkitc-1';
const R4 = 'arduino/uno-r4-wifi';
const NANO = 'arduino/nano-33-ble';

/** Several boards on one desk, each with its program, and a phone. */
class Room {
  readonly rig: Rig;
  readonly phone: Handset;
  constructor(programs: Record<string, string>, parts: Parts, wires: string[] = []) {
    const { project, items } = desk(parts, wires);
    const built = Object.entries(programs).map(([uid, source]) => {
      const { program, problem } = build(source, items.get(project.items.find((p) => p.uid === uid)!.item) as Item);
      if (problem) throw new Error(`${uid} ${problem.line}: ${problem.text.en}`);
      return [uid, program!] as const;
    });
    this.rig = new Rig(new Bench(project, items), new Map(built));
    this.phone = new Handset(this.rig.net.air, () => this.rig.bench.time);
  }
  run(seconds: number): this {
    this.rig.run(seconds);
    for (const c of this.rig.controllers) if (c.problem) throw new Error(`${c.uid} ${c.problem.line}: ${c.problem.text.en}`);
    return this;
  }
  of = (uid: string) => this.rig.controllers.find((c) => c.uid === uid)!;
  lines = (uid: string): string[] => this.of(uid).text.trimEnd().split('\n').map((l) => l.trimEnd());
  notes = (uid: string): string[] => [...this.of(uid).notes.values()].map((n) => n.text.en);
  /** The phone finds a device and connects to it. */
  join(name: string): this {
    this.phone.search(true);
    this.run(0.6);
    this.phone.connect(this.phone.list.find((n) => n.name === name)!.mac);
    this.run(1.5);
    expect(this.phone.state).toBe('joined');
    return this;
  }
}
const mistake = (source: string, board: string): string | undefined => build(source, desk({ b: board }, []).items.get(board) as Item).problem?.text.en;

const BOX = '7a5c0001-3d4e-4b6f-9a21-c0ff0de51170';
const WORD = '7a5c0002-3d4e-4b6f-9a21-c0ff0de51170';

describe('the air', () => {
  it('knows the names of things in every length', () => {
    expect([wide('180F'.toLowerCase()), short('0000180f-0000-1000-8000-00805f9b34fb'), short(BOX), readUuid('0x2A19'), readUuid('nope')]).toEqual(['0000180f-0000-1000-8000-00805f9b34fb', '180f', BOX, '2a19', undefined]);
    expect(bytesUuid(uuidBytes(BOX))).toBe(BOX);
    expect(uuidBytes('180f')).toEqual([0x0f, 0x18]);
  });

  it('reads an advertisement', () => {
    const seen = read([...piece(AD.flags, [6]), ...piece(AD.all16, [0x0f, 0x18]), ...piece(AD.maker, [0x4c, 0, 1])], [...piece(AD.name, [72, 105]), ...piece(AD.power, [0xfd])]);
    expect(seen).toMatchObject({ flags: 6, services: ['180f'], maker: [[0x4c, 0, 1]], name: 'Hi', power: -3 });
  });

  it('lets two radios meet, and tells how near they are', () => {
    const air = new Air();
    const world = (uid: string) => ({ uid, net: { host: () => ({ mac: '00:00:00:00:00:01' }) } }) as unknown as Parameters<Air['start']>[0];
    const one = air.start(world('a'), { name: 'One', mac: '00:00:00:00:00:0A' });
    const seen: Report[] = [];
    air.where = (uid) => (uid === 'a' ? [0, 0] : [1000, 0]);
    const two = air.start(world('b'), { name: 'Two', mac: '00:00:00:00:00:0b' });
    one.say(new Advert(piece(AD.name, [79]), piece(AD.power, [0]), true, 0.1, 0));
    two.listen({ active: true, every: 0.1, window: 0.1, since: 0, until: 1, heard: (r) => void seen.push(r) });
    for (let t = 0; t < 1.05; t += 0.01) two.tend(t);
    // Every 105 ms on average, each time with the answer.
    expect(seen.length).toBeGreaterThanOrEqual(16);
    expect(seen.length).toBeLessThanOrEqual(20);
    expect(seen.map((r) => r.kind).slice(0, 2)).toEqual([0, 4]);
    // A metre away: -59 dBm, give or take two.
    for (const r of seen) expect(Math.abs(r.rssi + 59)).toBeLessThanOrEqual(2);
    expect(two.scan).toBeUndefined();
    air.where = (uid) => (uid === 'a' ? [0, 0] : [4000, 0]);
    expect(Math.abs(air.rssi(one, two, 3) + 71)).toBeLessThanOrEqual(2);
  });

  it('asks, answers, tells of changes and says no', () => {
    const air = new Air();
    const world = { uid: 'a', net: { host: () => ({ mac: '00:00:00:00:00:01' }) } } as unknown as Parameters<Air['start']>[0];
    const board = air.start(world, { name: 'Box', mtu: 185 });
    const level = char('2a19', CAN.read | CAN.notify, [87], 1, [desc('2902', [0, 0], CAN.read | CAN.write, 2)]);
    const word = char(WORD, CAN.write, [], 512);
    board.offer([service('180f', [level]), service(BOX, [word])]);
    board.say(new Advert(piece(AD.name, [66, 111, 120]), [], true, 0.1, 0));
    let now = 0;
    const phone = new Handset(air, () => now);
    const pass = (s: number) => {
      for (const end = now + s; now < end; now += 0.001) (board.tend(now), air.phone.tend(now));
    };
    phone.search(true);
    pass(0.3);
    expect(phone.list.map((n) => [n.name, n.open])).toEqual([['Box', true]]);
    phone.connect(phone.list[0]!.mac);
    pass(1.5);
    // The two services that every device has stand before those of the program.
    expect(phone.services.map((s) => short(s.uuid))).toEqual(['1800', '1801', '180f', BOX]);
    expect(phone.link!.mtu).toBe(185);
    phone.read(level);
    pass(0.1);
    expect(phone.known.get(level)?.bytes).toEqual([87]);
    phone.read(word);
    pass(0.1);
    expect(phone.fault).toEqual({ why: 'read', what: word });
    board.links[0]!.tell(board, now, level, [86], false);
    pass(0.1);
    expect(phone.known.get(level)?.bytes).toEqual([87]);
    phone.hear(level, true);
    pass(0.1);
    board.links[0]!.tell(board, now, level, [86], false);
    pass(0.1);
    expect(phone.known.get(level)).toMatchObject({ bytes: [86], times: 2 });
    phone.hear(word, true);
    expect(phone.fault).toEqual({ why: 'asking', what: word });
    board.links[0]!.end(board, now);
    pass(0.1);
    expect([phone.state, phone.fault?.why]).toEqual(['free', 'left']);
  });

  it('reads and writes bytes the way people do', () => {
    expect([bytesOf('Aç', 'text'), bytesOf('300', 'number'), bytesOf('-2', 'number'), bytesOf('255', 'number'), bytesOf('0x01 ff', 'hex')]).toEqual([[65, 0xc3, 0xa7], [44, 1], [254], [255], [1, 255]]);
    expect([bytesOf('4.5', 'number'), bytesOf('abc', 'hex'), bytesOf('', 'number')]).toEqual([undefined, undefined, undefined]);
    expect([textOf([0xc3, 0xa7, 0]), textOf([1, 2]), textOf([0]), textOf([]), numberOf([44, 1]), numberOf([254], true), numberOf([1, 2, 3, 4, 5]), hexOf([1, 255])]).toEqual(['ç', undefined, undefined, '', 300, -2, undefined, '01 FF']);
  });
});

const SERVER = `#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
BLECharacteristic *saying;
bool there = false;
class Visits : public BLEServerCallbacks {
  void onConnect(BLEServer *s) override { there = true; Serial.printf("hello %d\\n", s->getConnectedCount()); }
  void onDisconnect(BLEServer *s) override { there = false; Serial.println("bye"); BLEDevice::startAdvertising(); }
};
class Words : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override { String v = c->getValue(); Serial.println("got " + v); }
  void onRead(BLECharacteristic *c) override { c->setValue(String("at ") + millis() / 1000); }
};
void setup() {
  Serial.begin(115200);
  BLEDevice::init("Box");
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new Visits());
  BLEService *box = server->createService("${BOX}");
  saying = box->createCharacteristic("${WORD}", BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_NOTIFY);
  saying->addDescriptor(new BLE2902());
  saying->setCallbacks(new Words());
  box->start();
  BLEAdvertising *ad = BLEDevice::getAdvertising();
  ad->addServiceUUID("${BOX}");
  ad->setScanResponse(true);
  BLEDevice::startAdvertising();
}
int n = 0;
void loop() {
  if (there) { n++; saying->setValue(String("n") + n); saying->notify(); }
  delay(200);
}`;

describe('BLEDevice.h, the library of the ESP32', () => {
  it('offers a value that the phone reads, writes and hears', () => {
    const room = new Room({ b: SERVER }, { b: ESP32 }).join('Box');
    const { phone } = room;
    expect(room.lines('b')).toEqual(['hello 0']);
    expect(phone.link!.mtu).toBe(517);
    const word = phone.find(WORD)!;
    phone.read(word);
    room.run(0.2);
    expect(textOf(phone.known.get(word)!.bytes)).toMatch(/^at \d$/);
    phone.write(word, bytesOf('red', 'text')!);
    room.run(0.2);
    expect(room.lines('b').at(-1)).toBe('got red');
    phone.hear(word, true);
    room.run(1);
    expect(phone.known.get(word)!.times).toBeGreaterThanOrEqual(5);
    expect(textOf(phone.known.get(word)!.bytes)).toMatch(/^n\d+$/);
    phone.leave();
    room.run(0.5);
    expect(room.lines('b').at(-1)).toBe('bye');
    phone.search(true);
    room.run(0.5);
    expect(phone.list.map((n) => n.name)).toEqual(['Box']);
  });

  it('is a client as well, on another board', () => {
    const client = `#include <BLEDevice.h>
BLEAdvertisedDevice *box = nullptr;
BLERemoteCharacteristic *saying = nullptr;
class Finds : public BLEAdvertisedDeviceCallbacks {
  void onResult(BLEAdvertisedDevice d) override {
    if (d.haveName() && d.getName() == "Box" && d.isAdvertisingService(BLEUUID("${BOX}"))) { box = new BLEAdvertisedDevice(d); BLEDevice::getScan()->stop(); }
  }
};
void heard(BLERemoteCharacteristic *c, uint8_t *data, size_t length, bool notify) { Serial.print(notify ? "heard " : "asked "); Serial.println(String((char *)data, length)); }
void setup() {
  Serial.begin(115200);
  BLEDevice::init("");
  BLEScan *scan = BLEDevice::getScan();
  scan->setAdvertisedDeviceCallbacks(new Finds());
  scan->setActiveScan(true);
  scan->start(3, false);
  if (!box) { Serial.println("nothing"); return; }
  BLEClient *client = BLEDevice::createClient();
  Serial.println(client->connect(box));
  BLERemoteService *service = client->getService("${BOX}");
  Serial.println(client->getService("180f") == nullptr);
  saying = service->getCharacteristic("${WORD}");
  Serial.println(saying->canRead() && saying->canWrite() && saying->canNotify() && !saying->canIndicate());
  saying->registerForNotify(heard);
  saying->writeValue("from far");
  Serial.println(saying->readValue().substring(0, 2));
}
void loop() { delay(10); }`;
    const room = new Room({ b: SERVER, c: client }, { b: ESP32, c: S3 }).run(3);
    const lines = room.lines('c');
    expect(lines.filter((l) => !l.startsWith('heard'))).toEqual(['1', '1', '1', 'at']);
    expect(lines.filter((l) => /^heard n\d+$/.test(l)).length).toBeGreaterThan(3);
    expect(room.lines('b')).toContain('got from far');
    expect([...room.notes('b'), ...room.notes('c')]).toEqual([]);
  });

  it('tells of a wait for ever: a call of Bluetooth that waits for Bluetooth', () => {
    const source = SERVER.replace('there = true;', 'there = true; BLEDevice::getScan()->start(1);');
    const room = new Room({ b: source }, { b: ESP32 });
    room.phone.search(true);
    room.run(0.6);
    room.phone.connect(room.phone.list[0]!.mac);
    room.run(1);
    expect(room.notes('b')[0]).toMatch(/waits here for ever/);
  });

  it('finds a beacon by the bytes of its message', () => {
    const beacon = `#include <BLEDevice.h>
#include <BLEBeacon.h>
void setup() {
  BLEDevice::init("");
  BLEBeacon b;
  b.setManufacturerId(0x4c00); b.setMajor(5); b.setMinor(88); b.setSignalPower(-59);
  BLEAdvertisementData data;
  data.setFlags(0x06);
  data.setManufacturerData(b.getData());
  BLEDevice::getAdvertising()->setAdvertisementData(data);
  BLEDevice::startAdvertising();
}
void loop() { delay(1000); }`;
    const room = new Room({ b: beacon }, { b: ESP32 });
    room.phone.search(true);
    room.run(1);
    const [near] = room.phone.list;
    expect(near!.seen.maker[0]).toEqual([0x4c, 0, 2, 0x15, ...Array(16).fill(0), 0, 5, 0, 88, 256 - 59]);
    // Half a metre away, with +3 dBm.
    expect(near!.rssi).toBeGreaterThanOrEqual(-52);
    expect(near!.rssi).toBeLessThanOrEqual(-48);
  });
});

describe('programs as people write them for the ESP32', () => {
  // A board that sends a packed struct with a sign and a letter above 127, and changes its advertisement while it runs.
  const SENDER = `
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
typedef struct __attribute__((packed)) { int16_t heat; uint8_t wet; float volt; } Pack;
BLECharacteristic* c;
class Server : public BLEServerCallbacks { void onDisconnect(BLEServer* s) { Serial.println("gone"); BLEDevice::startAdvertising(); } };
void setup() {
  Serial.begin(115200);
  BLEDevice::init("Box");
  BLEServer* s = BLEDevice::createServer();
  s->setCallbacks(new Server());
  BLEService* v = s->createService("${BOX}");
  c = v->createCharacteristic("${WORD}", BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  c->addDescriptor(new BLE2902());
  v->start();
  Pack p = { -250, 200, 3.5 };
  c->setValue((uint8_t*)&p, sizeof(p));
  BLEDevice::getAdvertising()->addServiceUUID("0x180F");
  BLEDevice::startAdvertising();
}
int n = 0;
void loop() {
  delay(1000);
  BLEAdvertisementData d;
  d.setName("Box " + String(++n));
  BLEDevice::getAdvertising()->setAdvertisementData(d);
  c->notify();
}`;

  it('sends a packed struct, and every byte of it arrives', () => {
    // The same struct, packed in the other way that people use.
    const reader = `
#include <BLEDevice.h>
#pragma pack(push, 1)
typedef struct { int16_t heat; uint8_t wet; float volt; } Pack;
#pragma pack(pop)
struct Loose { uint8_t wet; float volt; };
void setup() {
  Serial.begin(115200);
  BLEDevice::init("");
  BLEScan* scan = BLEDevice::getScan();
  scan->setActiveScan(true);
  BLEScanResults* found = scan->start(1, false);
  Serial.println(sizeof(Pack) + sizeof(Loose));
  BLEAdvertisedDevice box = found->getDevice(0);
  BLEClient* k = BLEDevice::createClient();
  k->connect(&box);
  BLERemoteCharacteristic* c = k->getService("${BOX}")->getCharacteristic("${WORD}");
  String v = c->readValue();
  Serial.println(v.length());
  Serial.println((uint8_t)v[2]);
  Serial.println(v[2] == 200);
  Pack p;
  memcpy(&p, v.c_str(), sizeof(p));
  Serial.printf("%d %u %.2f\\n", p.heat, p.wet, p.volt);
  c->registerForNotify([](BLERemoteCharacteristic* c, uint8_t* data, size_t length, bool isNotify) { Serial.printf("%u %d\\n", length, isNotify); });
  delay(1500);
  k->disconnect();
  delay(500);
}
void loop() {}`;
    const room = new Room({ a: SENDER, b: reader }, { a: ESP32, b: S3 }).run(6);
    expect(room.lines('b').slice(0, 6)).toEqual(['15', '7', '200', '1', '-250 200 3.50', '7 1']);
    expect(room.lines('a')).toEqual(['gone']);
  });

  it('changes what a running advertisement says', () => {
    // The ESP32 itself has another Bluetooth stack, which goes on giving the old name in its answer.
    const room = new Room({ a: SENDER }, { a: S3 });
    room.phone.search(true);
    room.run(0.8);
    const names = () => room.phone.list.map((n) => n.name);
    expect(names()).toEqual(['Box']);
    // The library takes 180F and drops 0x180F without a word that anybody sees.
    expect(room.phone.list[0]!.seen.services).toEqual([]);
    expect(room.notes('a')).toEqual([expect.stringMatching(/180F/)]);
    room.run(1);
    expect(names()).toEqual(['Box 1']);
    room.run(1);
    expect(names()).toEqual(['Box 2']);
  });
});

describe('NimBLE-Arduino', () => {
  // Version 2 no longer advertises the name by itself, and that is the first thing people fall over.
  it('says why the phone sees no name, and shows the one that is given', () => {
    const lamp = (line: string) => `
#include <NimBLEDevice.h>
void setup() {
  NimBLEDevice::init("Lamp");
  NimBLEDevice::createServer()->createService("180F");
  NimBLEAdvertising* a = NimBLEDevice::getAdvertising();
  a->addServiceUUID("180F");
  ${line}
  a->start();
}
void loop() {}`;
    const seen = (line: string) => {
      const room = new Room({ a: lamp(line) }, { a: ESP32 });
      room.phone.search(true);
      room.run(1);
      return [room.phone.list.map((n) => n.name), room.notes('a').length];
    };
    expect(seen('')).toEqual([[undefined], 1]);
    expect(seen('a->setName("Lamp");')).toEqual([['Lamp'], 0]);
  });

  it('calls as a beacon and is found by somebody who goes through the list', () => {
    const beacon = `
#include <NimBLEDevice.h>
#include <NimBLEBeacon.h>
void setup() {
  NimBLEDevice::init("");
  NimBLEBeacon b;
  b.setManufacturerId(0x4C00);
  b.setProximityUUID(NimBLEUUID("${BOX}"));
  b.setMajor(5);
  b.setMinor(88);
  b.setSignalPower(-59);
  NimBLEAdvertisementData d;
  d.setFlags(0x04);
  d.setManufacturerData(b.getData());
  NimBLEAdvertising* a = NimBLEDevice::getAdvertising();
  a->setAdvertisementData(d);
  a->setConnectableMode(BLE_GAP_CONN_MODE_NON);
  a->start();
}
void loop() {}`;
    const ear = `
#include <NimBLEDevice.h>
void setup() {
  Serial.begin(115200);
  NimBLEDevice::init("");
  NimBLEScanResults found = NimBLEDevice::getScan()->getResults(2000, false);
  for (auto* d : found) {
    std::string m = d->getManufacturerData();
    Serial.printf("%d %02X%02X %d %d %d\\n", m.length(), (uint8_t)m[0], (uint8_t)m[1], (uint8_t)m[21], (uint8_t)m[23], (int8_t)m[24]);
    Serial.println(d->isConnectable());
  }
}
void loop() {}`;
    expect(new Room({ a: beacon, b: ear }, { a: ESP32, b: S3 }).run(4).lines('b')).toEqual(['25 4C00 5 88 -59', '0']);
  });

  it('offers and finds, with its own names for things', () => {
    const server = `#include <NimBLEDevice.h>
class Visits : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer *s, NimBLEConnInfo &info) override { Serial.printf("hello %d\\n", s->getConnectedCount()); }
  void onDisconnect(NimBLEServer *s, NimBLEConnInfo &info, int reason) override { Serial.printf("bye %d\\n", reason); }
} visits;
class Words : public NimBLECharacteristicCallbacks {
  void onWrite(NimBLECharacteristic *c, NimBLEConnInfo &info) override { std::string v = c->getValue(); Serial.printf("got %s\\n", v.c_str()); c->notify(); }
  void onSubscribe(NimBLECharacteristic *c, NimBLEConnInfo &info, uint16_t how) override { Serial.printf("asked %d\\n", how); }
} words;
void setup() {
  Serial.begin(115200);
  NimBLEDevice::init("Box");
  NimBLEServer *server = NimBLEDevice::createServer();
  server->setCallbacks(&visits);
  NimBLEService *box = server->createService("${BOX}");
  NimBLECharacteristic *saying = box->createCharacteristic("${WORD}", NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::NOTIFY);
  saying->setCallbacks(&words);
  saying->setValue("first");
  NimBLEAdvertising *ad = NimBLEDevice::getAdvertising();
  ad->setName("Box");
  ad->addServiceUUID(box->getUUID());
  ad->enableScanResponse(true);
  ad->start();
}
void loop() { delay(100); }`;
    const client = `#include <NimBLEDevice.h>
const NimBLEAdvertisedDevice *box = nullptr;
class Finds : public NimBLEScanCallbacks {
  void onResult(const NimBLEAdvertisedDevice *d) override { if (d->isAdvertisingService(NimBLEUUID("${BOX}"))) { box = d; NimBLEDevice::getScan()->stop(); } }
} finds;
void setup() {
  Serial.begin(115200);
  NimBLEDevice::init("");
  NimBLEScan *scan = NimBLEDevice::getScan();
  scan->setScanCallbacks(&finds);
  scan->setActiveScan(true);
  scan->start(3000);
}
void loop() {
  delay(10);
  if (!box) return;
  NimBLEClient *client = NimBLEDevice::createClient();
  Serial.println(client->connect(box));
  box = nullptr;
  NimBLERemoteCharacteristic *saying = client->getService("${BOX}")->getCharacteristic("${WORD}");
  Serial.println(saying->readValue().c_str());
  saying->subscribe(true, [](NimBLERemoteCharacteristic *c, uint8_t *data, size_t length, bool notify) { Serial.printf("heard %d\\n", length); });
  Serial.println(saying->writeValue("second"));
  delay(200);
  client->disconnect();
}`;
    const room = new Room({ b: server, c: client }, { b: ESP32, c: S3 }).run(3);
    expect(room.lines('c')).toEqual(['1', 'first', '1', 'heard 6']);
    expect(room.lines('b')).toEqual(['hello 1', 'asked 1', 'got second', expect.stringMatching(/^bye \d+$/)]);
  });
});

describe('ArduinoBLE', () => {
  const lamp = `#include <ArduinoBLE.h>
BLEService lamp("${BOX}");
BLEByteCharacteristic light("${WORD}", BLERead | BLEWrite | BLENotify);
BLEStringCharacteristic note("2A3D", BLERead, 20);
void setup() {
  Serial.begin(9600);
  pinMode(LED_BUILTIN, OUTPUT);
  if (!BLE.begin()) { Serial.println("no radio"); while (true); }
  BLE.setLocalName("Lamp");
  BLE.setAdvertisedService(lamp);
  lamp.addCharacteristic(light);
  lamp.addCharacteristic(note);
  BLE.addService(lamp);
  light.writeValue(0);
  note.writeValue("lamp 1");
  BLE.advertise();
}
void loop() {
  BLEDevice central = BLE.central();
  if (!central) return;
  Serial.println("hello");
  while (central.connected()) {
    if (light.written()) { Serial.println(light.value()); digitalWrite(LED_BUILTIN, light.value() ? HIGH : LOW); }
  }
  Serial.println("bye");
}`;
  it('makes a lamp out of a board of Arduino', () => {
    const room = new Room({ b: lamp }, { b: R4 }).join('Lamp');
    const { phone } = room;
    const light = phone.find(WORD)!;
    phone.write(light, [1]);
    room.run(0.3);
    expect(room.of('b').hands.get('D13')).toBe('high');
    phone.read(phone.find('2a3d')!);
    room.run(0.3);
    expect(textOf(phone.known.get(phone.find('2a3d')!)!.bytes)).toBe('lamp 1');
    phone.leave();
    room.run(0.3);
    expect(room.lines('b')).toEqual(['hello', '1', 'bye']);
    expect(room.notes('b')).toEqual([]);
  });

  it('gives a value a name in words, which the phone looks up by itself', () => {
    const room = new Room({ uno: `#include <ArduinoBLE.h>
BLEService light("${BOX}");
BLEByteCharacteristic level("${WORD}", BLERead | BLEWrite);
BLEDescriptor label("2901", "Brightness");
void setup() { BLE.begin(); BLE.setLocalName("Light"); level.addDescriptor(label); light.addCharacteristic(level); BLE.addService(light); BLE.advertise(); }
void loop() { BLE.poll(); }` }, { uno: R4 }).join('Light');
    const named = room.phone.find(WORD)!.descs.find((d) => short(d.uuid) === '2901')!;
    expect(textOf(room.phone.known.get(named)!.bytes)).toBe('Brightness');
  });

  it('talks to another board of Arduino', () => {
    const remote = `#include <ArduinoBLE.h>
void setup() { Serial.begin(9600); BLE.begin(); BLE.scanForName("Lamp"); }
void loop() {
  BLEDevice d = BLE.available();
  if (!d) return;
  Serial.println(d.localName());
  BLE.stopScan();
  Serial.println(d.connect());
  Serial.println(d.discoverAttributes());
  BLECharacteristic light = d.characteristic("${WORD}");
  Serial.println(light.subscribe());
  light.writeValue((byte)1);
  delay(300);
  Serial.println(d.characteristic("2A3D").canWrite());
  Serial.println(d.disconnect());
  while (true) BLE.poll();
}`;
    const room = new Room({ b: lamp, c: remote }, { b: R4, c: NANO }).run(3);
    expect(room.lines('c')).toEqual(['Lamp', '1', '1', '1', '0', '1']);
    expect(room.lines('b')).toEqual(['hello', '1', 'bye']);
  });

  it('calls with a message of its own and says which part does not fit', () => {
    const beacon = `
#include <ArduinoBLE.h>
BLEAdvertisingData data, more;
void setup() {
  Serial.begin(9600);
  BLE.begin();
  byte bytes[] = { 1, 2, 0, 0, 200 };
  Serial.println(data.setManufacturerData(0x1234, bytes, sizeof bytes));
  Serial.println(data.setLocalName("a name that has no room in here"));
  BLE.setAdvertisingData(data);
  more.setLocalName("Call");
  BLE.setScanResponseData(more);
  BLE.advertise();
}
void loop() { BLE.poll(); }`;
    const ear = `
#include <ArduinoBLE.h>
void found(BLEDevice p) {
  byte b[16];
  int n = p.manufacturerData(b, sizeof b);
  Serial.print(p.localName());
  for (int i = 0; i < n; i++) { Serial.print(' '); Serial.print(b[i]); }
  Serial.println();
  BLE.stopScan();
}
void setup() { Serial.begin(9600); BLE.begin(); BLE.setEventHandler(BLEDiscovered, found); BLE.scanForName("Call"); }
void loop() { BLE.poll(); }`;
    const room = new Room({ a: beacon, b: ear }, { a: R4, b: NANO }).run(2);
    expect(room.lines('a')).toEqual(['1', '0']);
    expect(room.lines('b')).toEqual(['Call 52 18 1 2 0 0 200']);
  });

  it('answers with nothing, and does not stop, when a thing is not there', () => {
    const giver = `
#include <ArduinoBLE.h>
BLEService room("181A");
BLEIntCharacteristic heat("2A6E", BLERead | BLENotify);
void asked(BLEDevice who, BLECharacteristic c) { Serial.println("asked"); }
void setup() {
  Serial.begin(9600);
  BLE.begin();
  BLE.setLocalName("Room");
  BLE.setAdvertisedService(room);
  room.addCharacteristic(heat);
  BLE.addService(room);
  heat.setEventHandler(BLERead, asked);
  heat.writeValue(-5);
  BLE.advertise();
}
void loop() { BLE.poll(); }`;
    const asker = `
#include <ArduinoBLE.h>
void setup() {
  Serial.begin(9600);
  BLE.begin();
  BLE.scanForUuid("181a");
  BLEDevice p;
  while (!(p = BLE.available())) {}
  BLE.stopScan();
  Serial.println(p.connect());
  BLECharacteristic early = p.characteristic("2a6e");
  Serial.println(early ? "there" : "not yet");
  Serial.println(p.discoverAttributes());
  BLECharacteristic none = p.characteristic("2a19");
  Serial.print(none ? "there" : "none");
  Serial.print(none.canRead());
  Serial.print(none.valueLength());
  Serial.println(none.writeValue((byte)1));
  BLECharacteristic heat = p.characteristic("2a6e");
  Serial.println(strcmp(heat.uuid(), "2a6e"));
  int v = 0;
  heat.readValue(v);
  Serial.println(v);
  p.disconnect();
}
void loop() {}`;
    const room = new Room({ a: giver, b: asker }, { a: R4, b: NANO }).run(4);
    expect(room.lines('b')).toEqual(['1', 'not yet', '1', 'none000', '0', '-5']);
    expect(room.lines('a')).toEqual(['asked']);
  });

  it('says why nobody gets an answer when the program does not look', () => {
    const room = new Room({ b: lamp.replace(/void loop[\s\S]*$/, 'void loop() { delay(5000); }') }, { b: R4 }).run(4);
    expect(room.notes('b')).toEqual([expect.stringMatching(/BLE\.poll\(\)/)]);
  });
});

describe('boards without Bluetooth', () => {
  it('say so, and what to do instead', () => {
    const esp = '#include <BLEDevice.h>\nvoid setup() { BLEDevice::init("x"); }\nvoid loop() {}';
    const ard = '#include <ArduinoBLE.h>\nvoid setup() { BLE.begin(); }\nvoid loop() {}';
    for (const source of [esp, ard, esp.replace('BLEDevice.h', 'NimBLEDevice.h')]) {
      expect(mistake(source, 'arduino/uno-r3')).toMatch(/^This board has no Bluetooth\./);
      expect(mistake(source, 'wemos/s2-mini')).toMatch(/ESP32-S2 on this board has no Bluetooth/);
      expect(mistake(source, 'raspberry-pi/pico-w')).toMatch(/MicroPython/);
    }
    expect(mistake(esp, 'wemos/d1-mini')).toMatch(/^This board has no Bluetooth\./);
    expect(mistake(esp, R4)).toMatch(/<ArduinoBLE\.h>/);
    expect(mistake(ard, 'bbc/microbit-v2')).toMatch(/library of its own maker/);
    expect([mistake(ard, R4), mistake(esp, ESP32), mistake(ard, ESP32)]).toEqual([undefined, undefined, undefined]);
  });
});

describe('the names for the editor', () => {
  const words = (board: string, source: string) => wordsFor(desk({ b: board }, []).items.get(board) as Item, source);
  it('come from the classes of the library', () => {
    const { all, members } = words(ESP32, '#include <BLEDevice.h>\nBLEServer *server = BLEDevice::createServer();\nBLE2902 asking;');
    expect(members.get('server')?.get('getConnectedCount')?.ways[0]).toMatch(/^\w+ getConnectedCount\(\)$/);
    expect(members.get('BLEDevice')?.has('startAdvertising')).toBe(true);
    // What it has from the class below it.
    expect([members.get('asking')?.has('setNotifications'), members.get('asking')?.has('getUUID')]).toEqual([true, true]);
    expect([...all.keys()].filter((name) => name.endsWith('_'))).toEqual([]);
    const { members: arduino } = words(R4, '#include <ArduinoBLE.h>\nBLEByteCharacteristic light("2A19", BLERead);');
    expect([arduino.get('BLE')?.has('poll'), arduino.get('light')?.has('writeValue'), arduino.get('light')?.has('bool')]).toEqual([true, true, false]);
  });
});

describe('the phone in the check of a lesson', () => {
  const { project, items } = desk({ esp: ESP32 }, []);
  const lesson = (check: Check[], code = { tr: SERVER, en: SERVER }): Lesson => ({ id: 'x', order: 1, title: { tr: 'a', en: 'a' }, summary: { tr: 'a', en: 'a' }, minutes: 5, project, steps: [{ title: { tr: 'a', en: 'a' }, text: { tr: 'a', en: 'a' } }], questions: [], code, check });
  const tried = (...checks: Check[]): string[] => {
    const trial = new Trial(lesson(checks), items);
    checks.forEach((c) => trial.check(c, 'step'));
    return trial.problems;
  };

  it('connects, writes, hears and leaves', () => {
    expect(tried({ run: 0.3, bluetooth: { connect: 'Box' }, values: { [WORD]: 'at' } }, { run: 0.5, bluetooth: { hear: WORD, write: { [WORD]: 'blue' } }, values: { [WORD]: 'n' }, said: 'got blue' }, { run: 0.3, bluetooth: { leave: true }, said: 'bye' })).toEqual([]);
  });

  it('says what is wrong', () => {
    expect(tried({ run: 0.1, bluetooth: { connect: 'Bax' } })).toEqual(['step: the phone found no Bluetooth device named "Bax". It found: Box']);
    expect(tried({ run: 0.1, bluetooth: { connect: 'Box', write: { '2a19': 1 } }, values: { [WORD]: [5, 9] } })).toEqual(['step: "Box" has no value 2a19', expect.stringMatching(/^step: the Bluetooth value 7a5c0002-.* is "at \d", not from 5 to 9$/)]);
    expect(tried({ run: 0.1, values: { '2a19': [5, 9] } })).toEqual(['step: the phone is not connected to any device over Bluetooth']);
  });

  it('takes a name in capital letters, and does not swallow what cannot work', () => {
    const own = `
#include <BLEDevice.h>
#include <BLE2902.h>
void setup() {
  BLEDevice::init("Two");
  BLEService* s = BLEDevice::createServer()->createService("180F");
  uint8_t level = 80;
  BLECharacteristic* c = s->createCharacteristic("2A19", BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  c->addDescriptor(new BLE2902());
  c->setValue(&level, 1);
  s->createCharacteristic("2A56", BLECharacteristic::PROPERTY_WRITE);
  s->start();
  BLEDevice::startAdvertising();
}
void loop() { delay(100); }`;
    const tried = (...checks: Check[]): string[] => {
      const trial = new Trial(lesson(checks, { tr: own, en: own }), items);
      checks.forEach((c) => trial.check(c, 'step'));
      return trial.problems;
    };
    const joined = { run: 0.1, bluetooth: { connect: 'Two' } };
    expect(tried({ ...joined, bluetooth: { connect: 'Two', write: { '2A56': 1 } }, values: { '2A19': [80, 80] } })).toEqual([]);
    expect(tried(joined, { run: 0.1, bluetooth: { write: { '2a19': 5 } }, values: { '2a19': [1, 2], '2a56': [1, 2] } })).toEqual(['step: the Bluetooth value 2a19 cannot be written', 'step: the Bluetooth value 2a19 is 80 ("P"), not from 1 to 2', 'step: the Bluetooth value 2a56 cannot be read']);
    expect(tried(joined, { run: 0.1, bluetooth: { hear: '2a19' }, values: { '2a19': [80, 80] } })).toEqual(['step: the phone was never told of a change of the Bluetooth value 2a19']);
  });

  it('loses a phone that is carried too far away', () => {
    expect(tried({ run: 0.3, bluetooth: { connect: 'Box' } }, { run: 1, bluetooth: { away: 40 }, unsaid: 'bye' }, { run: 7, bluetooth: { away: 300 }, said: 'bye' }, { run: 0.1, bluetooth: { connect: 'Box' } }, { run: 0.3, bluetooth: { away: 1, connect: 'Box' }, values: { [WORD]: 'at' } })).toEqual(['step: the phone found no Bluetooth device named "Box". It found: none']);
  });

  it('wants names that are names', () => {
    expect(validateLesson(lesson([{ run: 1, values: { level: 'x' } }]), items)).toEqual([expect.stringMatching(/names the value "level", which is no UUID/)]);
    expect(validateLesson(lesson([{ run: 1, bluetooth: { connect: 'Box', hear: '2a19' } }]), items)).toEqual([]);
  });
});
