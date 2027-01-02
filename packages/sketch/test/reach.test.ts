import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import uno from '../../../boards/arduino/uno-r3/board.json' with { type: 'json' };
import esp from '../../../boards/espressif/esp32-devkitc-v4/board.json' with { type: 'json' };
import { wordsFor } from '../src/words.ts';

const HEAD = `#include <vector>
#include <map>
#include <memory>
#include <functional>
struct Time { int hour; int minute; };
struct Lamp {
  int pin; bool on = false; Time since;
  Lamp(int p) : pin(p) {}
  void light(bool x) { on = x; }
  Lamp *next;
  std::vector<Time> times;
};
class Room {
 public:
  Lamp lamps[3];
  Lamp &first() { return lamps[0]; }
  String name;
  void go();
 private:
  int count_;
  Time begun;
};
class Hall : public Room { public: int doors; };
using Lamps = std::vector<Lamp>;
Lamps all;
std::map<String, Lamp> byName;
std::function<Lamp(int)> maker;
Room room;
Hall hall;
Lamp row[4];
auto picked = all[0];
Lamp *pick(int i) { return &all[i]; }
`;
/** What the list offers behind the last sign of a line in `setup`. Nothing: nobody knows what stands there. */
const behind = (line: string, head = HEAD, board: unknown = uno): string[] | undefined => {
  const before = `${head}void setup() {\n${line}`;
  const list = wordsFor(board as Item, `${before}x();\n}\nvoid loop() {}`).behind!(before);
  return list && [...list.keys()];
};
const LAMP = ['pin', 'on', 'since', 'next', 'times', 'light'];
const TIME = ['hour', 'minute'];

describe('what stands in front of a dot', () => {
  it.each([
    'all[0].', 'all.front().', 'all.begin()->', 'all.at(1).', 'row[2].', 'room.lamps[1].', 'room.first().', 'hall.first().', 'pick(3)->', 'picked.', '(room.first()).', '(*pick(1)).',
    'byName["a"].', 'byName.find("a")->second.', 'maker(3).', 'Serial.println(all[0].', 'if (row[1].', 'return all[0].', 'x = 3 + all[0].', 'all[row[2].pin].',
    '((Lamp *)arg)->', 'static_cast<Lamp *>(arg)->',
  ])('is a lamp in %s', (line) => expect(behind(line)).toEqual(LAMP));

  it.each([
    'auto l = new Lamp(3);\nl->', 'auto l = pick(2);\nl->', 'auto it = all.begin();\n(*it).', 'auto it = byName.find("x");\nit->second.', 'auto l = true ? row[0] : row[1];\nl.',
    'for (auto &l : all) {\nl.', 'for (Lamp &l : row) {\nl.', 'for (auto l : row) {\nl.', 'for (auto &p : byName) { p.second.', 'for (auto &[name, l] : byName) { l.',
    'Lamp a(1), b(2);\nb.', 'Lamp *p = nullptr;\np->', 'Lamp &l = room.first();\nl.', 'const auto &l = all.back();\nl.', 'std::vector<Lamp>::iterator i = all.begin();\ni->',
    'auto u = std::make_unique<Lamp>(2);\nu->', 'std::shared_ptr<Lamp> u;\n(*u).', 'auto f = [](Lamp &q) {\nq.',
  ])('is a lamp in %j', (line) => expect(behind(line)).toEqual(LAMP));

  it('goes on through fields and containers', () => {
    expect(behind('all[0].times[1].')).toEqual(TIME);
    expect(behind('pick(3)->since.')).toEqual(TIME);
    expect(behind('auto t = Time{1, 2};\nt.')).toEqual(TIME);
    expect(behind('all.')).toEqual(expect.arrayContaining(['size', 'push_back', 'front']));
    expect(behind('all.')).not.toContain('vector');
    expect(behind('byName.')).toContain('find');
    expect(behind('auto u = std::make_unique<Lamp>(2);\nu.')).toEqual(['get', 'release', 'reset', 'swap']);
  });

  it('is the class itself behind this, with what only it may use', () => {
    const inside = (line: string) => [...wordsFor(uno as unknown as Item, `${HEAD}void Room::go() { ${line}x(); }`).behind!(`${HEAD}void Room::go() { ${line}`)!.keys()];
    expect(inside('this->')).toEqual(['lamps', 'name', 'count_', 'begun', 'first', 'go']);
    expect(inside('begun.')).toEqual(TIME);
    expect(inside('auto &l = lamps[0]; l.')).toEqual(LAMP);
    expect(behind('room.')).toEqual(['lamps', 'name', 'first', 'go']);
    expect(behind('hall.')).toEqual(['doors', 'lamps', 'name', 'first', 'go']);
  });

  it('is a number with nothing behind it, and the nearest of two with the same name', () => {
    expect(behind('int all = 3;\nall.')).toEqual([]);
    expect(behind('all[0].pin.')).toEqual([]);
    expect(behind('3.')).toBeUndefined();
    expect(behind('nobody[2].')).toBeUndefined();
  });

  it('knows what the functions of the libraries give back', () => {
    const net = '#include <WiFi.h>\n#include <WebServer.h>\n#include <ArduinoJson.h>\n#include <Adafruit_BME280.h>\n#include <BLEDevice.h>\nWebServer server(80);\nJsonDocument doc;\nAdafruit_BME280 bme;\n';
    const of = (line: string) => behind(line, net, esp);
    expect(of('WiFi.localIP().')).toEqual(['toString', 'fromString']);
    expect(of('server.client().')).toEqual(expect.arrayContaining(['remoteIP', 'available']));
    expect(of('String s; s.substring(1).')).toEqual(expect.arrayContaining(['length', 'toInt']));
    expect(of('auto j = doc["a"];\nj.')).toEqual(expect.arrayContaining(['as<JsonObject>', 'is<String>', 'size']));
    expect(of('sensors_event_t e;\ne.')).toEqual(expect.arrayContaining(['temperature', 'acceleration']));
    expect(of('bme.getTemperatureSensor()->')).toContain('getEvent');
    expect(of('auto s = BLEDevice::createServer();\ns->')).toContain('createService');
    expect(of('Serial.')).not.toContain('truth');
  });
});
