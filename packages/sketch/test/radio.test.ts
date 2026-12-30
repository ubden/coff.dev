import type { Item } from '@coff/catalog';
import { Bench, type Hands } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/index.ts';

type Parts = Parameters<typeof desk>[0];
const UNO = 'arduino/uno-r3';
const ESP32 = 'espressif/esp32-devkitc-v4';
const PICO = 'raspberry-pi/pico';

/** Several boards on one desk, each with its program. */
class Room {
  readonly rig: Rig;
  constructor(programs: Record<string, string>, parts: Parts, wires: string[]) {
    const { project, items } = desk(parts, wires);
    const built = Object.entries(programs).map(([uid, source]) => {
      const { program, problem } = build(source, items.get(project.items.find((p) => p.uid === uid)!.item) as Item);
      if (problem) throw new Error(`${uid} ${problem.line}: ${problem.text.en}`);
      return [uid, program!] as const;
    });
    this.rig = new Rig(new Bench(project, items), new Map(built));
  }
  run(seconds: number): this {
    this.rig.run(seconds);
    for (const c of this.rig.controllers) if (c.problem) throw new Error(`${c.uid} ${c.problem.line}: ${c.problem.text.en}`);
    return this;
  }
  of = (uid: string) => this.rig.controllers.find((c) => c.uid === uid)!;
  text = (uid: string): string => this.of(uid).text.trimEnd();
  lines = (uid: string): string[] => this.text(uid).split('\n');
  notes = (uid: string): string[] => [...this.of(uid).notes.values()].map((n) => n.text.en);
  /** The notes of all boards. */
  get said(): string[] {
    return this.rig.controllers.flatMap((c) => this.notes(c.uid));
  }
  hold(hands: Record<string, Hands>): this {
    this.rig.bench.setHands(new Map(Object.entries(hands)));
    return this;
  }
}

const NRF = 'generic/nrf24l01-module';
/** The wires of an nRF24L01 `r` to a board `b`, by the kind of the board: CE and CSN as RF24 radio(CE, CSN). */
const nrfUno = (b: string, r: string, ce = 'D9', csn = 'D10'): string[] => [`${b}:3V3 ${r}:VCC`, `${b}:GND1 ${r}:GND`, `${b}:${ce} ${r}:CE`, `${b}:${csn} ${r}:CSN`, `${b}:D13 ${r}:SCK`, `${b}:D11 ${r}:MOSI`, `${b}:D12 ${r}:MISO`];
const nrfEsp = (b: string, r: string): string[] => [`${b}:3V3 ${r}:VCC`, `${b}:GND1 ${r}:GND`, `${b}:GPIO4 ${r}:CE`, `${b}:GPIO5 ${r}:CSN`, `${b}:GPIO18 ${r}:SCK`, `${b}:GPIO23 ${r}:MOSI`, `${b}:GPIO19 ${r}:MISO`];

const HELLO_SENDER = `#include <SPI.h>
#include <nRF24L01.h>
#include <RF24.h>
RF24 radio(9, 10); // CE, CSN
const byte address[6] = "00001";
void setup() {
  Serial.begin(9600);
  radio.begin();
  radio.openWritingPipe(address);
  radio.setPALevel(RF24_PA_MIN);
  radio.stopListening();
}
void loop() {
  const char text[] = "Hello World";
  bool ok = radio.write(&text, sizeof(text));
  Serial.println(ok ? "sent" : "lost");
  delay(100);
}`;
const HELLO_RECEIVER = `#include <SPI.h>
#include <nRF24L01.h>
#include <RF24.h>
RF24 radio(9, 10); // CE, CSN
const byte address[6] = "00001";
void setup() {
  Serial.begin(9600);
  radio.begin();
  radio.openReadingPipe(0, address);
  radio.setPALevel(RF24_PA_MIN);
  radio.startListening();
}
void loop() {
  if (radio.available()) {
    char text[32] = "";
    radio.read(&text, sizeof(text));
    Serial.println(text);
  }
}`;
const twoUnos = (sender: string, receiver: string, wires = [...nrfUno('a', 'r1'), ...nrfUno('b', 'r2')]) => new Room({ a: sender, b: receiver }, { a: UNO, b: UNO, r1: NRF, r2: NRF }, wires);

describe('RF24', () => {
  it('sends hello world from one Uno to another', () => {
    const room = twoUnos(HELLO_SENDER, HELLO_RECEIVER).run(1);
    expect(room.lines('a').slice(-5)).toEqual(['sent', 'sent', 'sent', 'sent', 'sent']);
    expect(room.lines('b').slice(0, 3)).toEqual(['Hello World', 'Hello World', 'Hello World']);
    expect(room.lines('b').length).toBeGreaterThanOrEqual(8);
    expect([...room.notes('a'), ...room.notes('b')]).toEqual([]);
  });

  it('takes about as long as the real one', () => {
    const program = (bytes: number) => HELLO_SENDER.replace('radio.stopListening();', `radio.setPayloadSize(${bytes});\n  radio.stopListening();`)
      .replace(/void loop[^]*/, `void loop() {
  char data[32] = "x";
  unsigned long start = micros();
  bool ok = radio.write(data, ${bytes});
  Serial.println(ok ? micros() - start : 0);
  delay(100);
}`);
    // 130 + 8 × (1 + 5 + 32 + 2) + 9 + 130 + 8 × (1 + 5 + 2) + 9 = 662 microseconds are in the air at 1 Mbit/s.
    const long = twoUnos(program(32), HELLO_RECEIVER).run(0.6).lines('a').map(Number);
    const short = twoUnos(program(4), HELLO_RECEIVER.replace('radio.startListening();', 'radio.setPayloadSize(4);\n  radio.startListening();')).run(0.6).lines('a').map(Number);
    expect(Math.min(...long.slice(1))).toBeGreaterThan(662);
    expect(Math.max(...long.slice(1))).toBeLessThan(1100);
    expect(long.at(-1)! - short.at(-1)!).toBeGreaterThan(220);
    expect(long.at(-1)! - short.at(-1)!).toBeLessThan(330);
  });

  it('carries a joystick to another kind of board as a struct', () => {
    const data = 'struct Control { float volts; int16_t x; int16_t y; bool pressed; char name[7]; };\nControl data;';
    const sender = `#include <SPI.h>
#include <RF24.h>
RF24 radio(9, 10);
const uint64_t pipe = 0xE8E8F0F0E1LL;
${data}
void setup() {
  Serial.begin(9600);
  pinMode(2, INPUT_PULLUP);
  radio.begin();
  radio.setDataRate(RF24_250KBPS);
  radio.openWritingPipe(pipe);
}
void loop() {
  data.x = analogRead(A0);
  data.y = analogRead(A1);
  data.pressed = digitalRead(2) == LOW;
  data.volts = data.x * 5.0 / 1023.0;
  strcpy(data.name, "stick");
  radio.write(&data, sizeof(data));
  delay(20);
}`;
    const receiver = `#include <SPI.h>
#include <RF24.h>
RF24 radio(4, 5);
const uint64_t pipe = 0xE8E8F0F0E1LL;
${data}
void setup() {
  Serial.begin(115200);
  radio.begin();
  radio.setDataRate(RF24_250KBPS);
  radio.openReadingPipe(1, pipe);
  radio.startListening();
}
void loop() {
  if (radio.available()) {
    radio.read(&data, sizeof(data));
    Serial.printf("%d %d %d %.2f %s\\n", data.x, data.y, data.pressed, data.volts, data.name);
  }
}`;
    const room = new Room({ a: sender, b: receiver }, { a: UNO, b: ESP32, r1: NRF, r2: NRF, j: 'generic/joystick-ky-023' }, [...nrfUno('a', 'r1'), ...nrfEsp('b', 'r2'), 'a:5V j:5V', 'a:GND2 j:GND', 'a:A0 j:VRx', 'a:A1 j:VRy', 'a:D2 j:SW']);
    expect(room.run(0.3).lines('b').at(-1)).toBe('511 511 0 2.50 stick');
    room.hold({ j: { sense: { across: 100, along: -100 }, closed: [0] } });
    expect(room.run(0.3).lines('b').at(-1)).toBe('1023 0 1 5.00 stick');
    expect(room.said).toEqual([]);
  });

  it('gets an answer back together with the confirmation', () => {
    const sender = `#include <SPI.h>
#include <RF24.h>
RF24 radio(9, 10);
byte address[6] = "1Node";
byte counter = 1;
void setup() {
  Serial.begin(115200);
  radio.begin();
  radio.enableAckPayload();
  radio.enableDynamicPayloads();
  radio.openWritingPipe(address);
  radio.stopListening();
}
void loop() {
  int back;
  if (radio.write(&counter, sizeof(counter))) {
    if (!radio.available()) Serial.println("empty");
    while (radio.available()) {
      byte size = radio.getDynamicPayloadSize();
      radio.read(&back, sizeof(back));
      Serial.print(counter); Serial.print(" -> "); Serial.print(back); Serial.print(" "); Serial.println(size);
    }
    counter++;
  } else Serial.println("lost");
  delay(50);
}`;
    const receiver = `#include <SPI.h>
#include <RF24.h>
RF24 radio(9, 10);
byte address[6] = "1Node";
int answer = 100;
void setup() {
  Serial.begin(115200);
  radio.begin();
  radio.enableAckPayload();
  radio.enableDynamicPayloads();
  radio.openReadingPipe(1, address);
  radio.writeAckPayload(1, &answer, sizeof(answer));
  radio.startListening();
}
void loop() {
  byte pipe;
  while (radio.available(&pipe)) {
    byte got;
    radio.read(&got, sizeof(got));
    Serial.print(pipe); Serial.print(" "); Serial.println(got);
    answer = 100 + got;
    radio.writeAckPayload(1, &answer, sizeof(answer));
  }
}`;
    const room = twoUnos(sender, receiver).run(0.5);
    // An int of an Uno has two bytes. Each answer lay ready before the packet that it answers came.
    expect(room.lines('a').filter((l) => l !== 'lost').slice(0, 4)).toEqual(['1 -> 100 2', '2 -> 101 2', '3 -> 102 2', '4 -> 103 2']);
    expect(room.lines('b').slice(0, 4)).toEqual(['1 1', '1 2', '1 3', '1 4']);
    expect(room.said).toEqual([]);
  });

  it('says why nothing arrives', () => {
    /** What the program of the sender hears when nothing arrives. */
    const why = (sender: string, receiver: string, wires?: string[]): string => {
      const room = twoUnos(sender, receiver, wires).run(0.6);
      expect(room.text('b')).toBe('');
      expect(new Set(room.lines('a'))).toEqual(new Set(['lost']));
      expect(room.notes('a')).toHaveLength(1);
      return room.notes('a')[0]!;
    };
    const other = (line: string) => HELLO_RECEIVER.replace('radio.begin();', `radio.begin();\n  ${line}`);
    expect(why(HELLO_SENDER, other('radio.setChannel(100);'))).toBe('radio.write gets no confirmation: this radio sends on channel 76, the other one listens on channel 100. Both programs need the same radio.setChannel.');
    expect(why(HELLO_SENDER.replace('"00001"', '"00002"'), HELLO_RECEIVER)).toContain('sends to the address "00002", the other one listens at "00001"');
    expect(why(HELLO_SENDER, other('radio.setDataRate(RF24_250KBPS);'))).toContain('RF24_1MBPS, that of the other one RF24_250KBPS');
    expect(why(HELLO_SENDER, other('radio.setPayloadSize(8);'))).toContain('sends 32 bytes, the other one expects 8 bytes');
    expect(why(HELLO_SENDER, HELLO_RECEIVER.replace('radio.startListening();', ''))).toContain('radio.startListening();');
    expect(why(HELLO_SENDER.replace('radio.begin();', ''), HELLO_RECEIVER)).toBe('The radio does not work because radio.begin(); is missing.');
  });

  it('says which wire is missing', () => {
    const without = (pin: string): string[] => [...nrfUno('a', 'r1').filter((w) => !w.includes(`r1:${pin}`)), ...nrfUno('b', 'r2')];
    const look = (wires: string[]): [text: string, notes: string[]] => {
      const room = twoUnos(HELLO_SENDER, HELLO_RECEIVER, wires).run(0.6);
      expect(room.text('b')).toBe('');
      return [room.lines('a')[0]!, room.notes('a')];
    };
    expect(look(without('CE'))).toEqual(['lost', ['CE of the radio never becomes HIGH, so the radio neither sends nor listens. Connect its CE to pin 9 of the board.']]);
    expect(look(without('MOSI'))).toEqual(['lost', ['The radio cannot talk to the board: its MOSI belongs to pin D11 of the board.']]);
    // Without MISO the board reads nothing but ones, which look like a confirmation. The real library is fooled as well.
    expect(look(without('MISO'))).toEqual(['sent', ['The radio cannot talk to the board: its MISO belongs to pin D12 of the board.']]);
    expect(look([...nrfUno('a', 'r1', 'D10', 'D9'), ...nrfUno('b', 'r2')])[1][0]).toContain('its CSN is connected to D9, but the program uses pin D10');
    expect(look(without('VCC'))[1][0]).toContain('has no power');
  });

  it('can be driven through its registers alone, and calls the program with IRQ', () => {
    const helpers = `#include <SPI.h>
const int CE = 9, CSN = 10, IRQ = 2;
byte command(byte first, byte *data, int count) {
  digitalWrite(CSN, LOW);
  byte status = SPI.transfer(first);
  for (int i = 0; i < count; i++) data[i] = SPI.transfer(data[i]);
  digitalWrite(CSN, HIGH);
  return status;
}
void setRegister(byte place, byte value) { command(0x20 | place, &value, 1); }
byte getRegister(byte place) { byte value = 0; command(place, &value, 1); return value; }
void start() {
  pinMode(CE, OUTPUT);
  pinMode(CSN, OUTPUT);
  digitalWrite(CSN, HIGH);
  SPI.begin();
  Serial.begin(115200);
}`;
    const sender = `${helpers}
void setup() {
  start();
  const byte places[] = {0x00, 0x03, 0x05, 0x06, 0x07, 0x17};
  for (byte place : places) { Serial.print(getRegister(place), HEX); Serial.print(' '); }
  Serial.println();
  setRegister(0x00, 0x0A);
  delay(2);
}
void loop() {
  byte data[4] = {1, 2, 3, 4};
  command(0xA0, data, 4);
  digitalWrite(CE, HIGH);
  delayMicroseconds(15);
  digitalWrite(CE, LOW);
  delay(1);
  Serial.println(getRegister(0x07), HEX);
  setRegister(0x07, 0x70);
  delay(50);
}`;
    const receiver = `${helpers}
volatile int calls = 0;
void arrived() { calls++; }
void setup() {
  start();
  setRegister(0x00, 0x3B);  // only RX_DR reaches the pin
  setRegister(0x11, 4);
  delay(2);
  digitalWrite(CE, HIGH);
  attachInterrupt(digitalPinToInterrupt(IRQ), arrived, FALLING);
}
void loop() {
  static int seen = 0;
  if (calls != seen) {
    seen = calls;
    byte data[4] = {0};
    command(0x61, data, 4);
    setRegister(0x07, 0x40);
    Serial.print(calls); Serial.print(':');
    for (byte b : data) Serial.print(b);
    Serial.print(' ');
    Serial.println(digitalRead(IRQ));
  }
}`;
    const room = twoUnos(sender, receiver, [...nrfUno('a', 'r1'), ...nrfUno('b', 'r2'), 'b:D2 r2:IRQ']).run(0.3);
    // The values after switching on, as the register map of the data sheet gives them.
    expect(room.lines('a')[0]).toBe('8 3 2 E E 11 ');
    // TX_DS as soon as somebody listens and confirms.
    expect(room.lines('a').slice(2)).toEqual(room.lines('a').slice(2).map(() => '2E'));
    expect(room.lines('b').slice(0, 3)).toEqual(['1:1234 1', '2:1234 1', '3:1234 1']);
    expect(room.said).toEqual([]);
  });

  it('hears several senders and knows them by their pipes', () => {
    const sender = (n: number) => `#include <SPI.h>
#include <RF24.h>
RF24 radio(9, 10);
byte addresses[][6] = {"1Node", "2Node"};
void setup() {
  Serial.begin(115200);
  if (!radio.begin()) Serial.println("no radio");
  radio.openWritingPipe(addresses[${n - 1}]);
}
void loop() {
  int value = ${n}00 + analogRead(A0) / 100;
  if (!radio.write(&value, sizeof(value))) Serial.println("lost");
  delay(${20 + n * 7});
}`;
    const receiver = `#include <SPI.h>
#include <RF24.h>
RF24 radio(9, 10);
byte addresses[][6] = {"1Node", "2Node"};
int counts[6];
void setup() {
  Serial.begin(115200);
  radio.begin();
  radio.openReadingPipe(1, addresses[0]);
  radio.openReadingPipe(2, addresses[1]);
  radio.startListening();
}
void loop() {
  uint8_t pipe;
  if (radio.available(&pipe)) {
    int value;
    radio.read(&value, sizeof(value));
    if (value / 100 == pipe) counts[pipe]++;
    Serial.print(counts[1]); Serial.print(' '); Serial.println(counts[2]);
  }
}`;
    const room = new Room({ a: sender(1), b: receiver, c: sender(2) }, { a: UNO, b: UNO, c: UNO, r1: NRF, r2: NRF, r3: NRF }, [...nrfUno('a', 'r1'), ...nrfUno('b', 'r2'), ...nrfUno('c', 'r3'), 'a:GND2 a:A0', 'c:GND2 c:A0']).run(1);
    const [one, two] = room.lines('b').at(-1)!.split(' ').map(Number);
    expect(one).toBeGreaterThan(30);
    expect(two).toBeGreaterThan(24);
    expect([room.text('a'), room.text('c'), ...room.said]).toEqual(['', '']);
  });

  it('sends a stream, texts of any length, and prints its settings', () => {
    const sender = `#include <SPI.h>
#include "printf.h"
#include <RF24.h>
RF24 radio(9, 10);
void setup() {
  Serial.begin(115200);
  printf_begin();
  radio.begin();
  radio.setChannel(90);
  radio.setDataRate(RF24_2MBPS);
  radio.openWritingPipe((const uint8_t *)"abcde");
  radio.printDetails();
  char data[32] = "stream";
  unsigned long begin = millis();
  for (int i = 0; i < 100; i++) radio.writeFast(data, 32);
  bool done = radio.txStandBy();
  Serial.print(done); Serial.print(' '); Serial.println(millis() - begin);
  radio.enableDynamicPayloads();
  radio.write("hi", 2);
  String longer = "a longer text";
  radio.write(longer.c_str(), longer.length() + 1);
  Serial.println(radio.getARC());
}
void loop() {}`;
    const receiver = `#include <SPI.h>
#include <RF24.h>
RF24 radio(4, 5);
int count = 0;
void setup() {
  Serial.begin(115200);
  radio.begin();
  radio.setChannel(90);
  radio.setDataRate(RF24_2MBPS);
  radio.openReadingPipe(1, (const uint8_t *)"abcde");
  radio.startListening();
}
void loop() {
  if (!radio.available()) return;
  char data[33] = "";
  if (count < 100) radio.read(data, 32);
  else {
    uint8_t size = radio.getDynamicPayloadSize();
    radio.read(data, size);
    data[size] = 0;
    Serial.printf("%d %s\\n", size, data);
  }
  if (++count == 100) { Serial.println(data); radio.enableDynamicPayloads(); }
}`;
    const room = new Room({ a: sender, b: receiver }, { a: UNO, b: ESP32, r1: NRF, r2: NRF }, [...nrfUno('a', 'r1'), ...nrfEsp('b', 'r2')]).run(0.5);
    const text = room.text('a');
    expect(text).toMatch(/RF_CH\t+= 0x5a/);
    expect(text).toMatch(/Data Rate\t= 2 MBPS/);
    expect(text).toMatch(/TX_ADDR\t+= 0x6564636261/);
    // 100 packets of 32 bytes at 2 Mbit/s: 130 + 164.5 + 130 + 36.5 microseconds each, and the work of the program.
    const [done, took] = room.lines('a').at(-2)!.split(' ').map(Number);
    expect(done).toBe(1);
    expect(took).toBeGreaterThan(45);
    expect(took).toBeLessThan(60);
    expect(room.lines('b')).toEqual(['stream', '2 hi', '14 a longer text']);
    expect(room.said).toEqual([]);
  });
});

const RA02 = 'generic/ra-02-breakout';
const loraUno = (b: string, r: string): string[] => [`${b}:3V3 ${r}:3V3`, `${b}:GND1 ${r}:GND`, `${b}:D10 ${r}:NSS`, `${b}:D9 ${r}:RST`, `${b}:D2 ${r}:DIO0`, `${b}:D13 ${r}:SCK`, `${b}:D11 ${r}:MOSI`, `${b}:D12 ${r}:MISO`];
const loraEsp = (b: string, r: string): string[] => [`${b}:3V3 ${r}:3V3`, `${b}:GND1 ${r}:GND`, `${b}:GPIO5 ${r}:NSS`, `${b}:GPIO14 ${r}:RST`, `${b}:GPIO26 ${r}:DIO0`, `${b}:GPIO18 ${r}:SCK`, `${b}:GPIO23 ${r}:MOSI`, `${b}:GPIO19 ${r}:MISO`];

const LORA_SENDER = `#include <SPI.h>
#include <LoRa.h>
int counter = 0;
void setup() {
  Serial.begin(9600);
  while (!Serial);
  Serial.println("LoRa Sender");
  if (!LoRa.begin(433E6)) {
    Serial.println("Starting LoRa failed!");
    while (1);
  }
}
void loop() {
  Serial.print("Sending packet: ");
  Serial.println(counter);
  LoRa.beginPacket();
  LoRa.print("hello ");
  LoRa.print(counter);
  LoRa.endPacket();
  counter++;
  delay(200);
}`;
const LORA_RECEIVER = `#include <SPI.h>
#include <LoRa.h>
void setup() {
  Serial.begin(9600);
  while (!Serial);
  Serial.println("LoRa Receiver");
  if (!LoRa.begin(433E6)) {
    Serial.println("Starting LoRa failed!");
    while (1);
  }
}
void loop() {
  int packetSize = LoRa.parsePacket();
  if (packetSize) {
    Serial.print("Received packet '");
    while (LoRa.available()) {
      Serial.print((char)LoRa.read());
    }
    Serial.print("' with RSSI ");
    Serial.println(LoRa.packetRssi());
  }
}`;
const twoLoras = (sender: string, receiver: string, wires = [...loraUno('a', 'r1'), ...loraUno('b', 'r2')]) => new Room({ a: sender, b: receiver }, { a: UNO, b: UNO, r1: RA02, r2: RA02 }, wires);

describe('LoRa', () => {
  it('counts from one board to another', () => {
    const room = twoLoras(LORA_SENDER, LORA_RECEIVER).run(1);
    expect(room.lines('a').slice(0, 3)).toEqual(['LoRa Sender', 'Sending packet: 0', 'Sending packet: 1']);
    expect(room.lines('b').slice(0, 4)).toEqual(['LoRa Receiver', ...[0, 1, 2].map((n) => `Received packet 'hello ${n}' with RSSI -33`)]);
    expect(room.said).toEqual([]);
  });

  it('calls the program and takes as long as the formula of the data sheet says', () => {
    const sender = `#include <SPI.h>
#include <LoRa.h>
void setup() {
  Serial.begin(115200);
  LoRa.setPins(5, 14, 26);
  if (!LoRa.begin(433E6)) { Serial.println("failed"); while (1); }
  LoRa.setSpreadingFactor(9);
  LoRa.setSignalBandwidth(250E3);
  LoRa.setCodingRate4(6);
  LoRa.enableCrc();
  LoRa.setTxPower(10);
}
void loop() {
  unsigned long start = micros();
  LoRa.beginPacket();
  LoRa.print("0123456789");
  LoRa.endPacket();
  Serial.println(micros() - start);
  delay(100);
}`;
    const receiver = `#include <SPI.h>
#include <LoRa.h>
volatile int size = 0;
void onReceive(int packetSize) {
  if (packetSize == 0) return;
  String text = "";
  while (LoRa.available()) text += (char)LoRa.read();
  Serial.println(text);
  Serial.print(LoRa.packetRssi()); Serial.print(' '); Serial.println(LoRa.packetSnr());
  size = packetSize;
}
void setup() {
  Serial.begin(9600);
  if (!LoRa.begin(433E6)) { Serial.println("failed"); while (1); }
  LoRa.setSpreadingFactor(9);
  LoRa.setSignalBandwidth(250E3);
  LoRa.onReceive(onReceive);
  LoRa.receive();
}
void loop() {}`;
    const room = new Room({ a: sender, b: receiver }, { a: ESP32, b: UNO, r1: RA02, r2: RA02 }, [...loraEsp('a', 'r1'), ...loraUno('b', 'r2')]).run(1);
    // A symbol takes 2^9 / 250000 s. 12.25 symbols come before 8 + ceil((80 - 36 + 28 + 16) / 36) × 6 = 26 with the data.
    const air = ((12.25 + 26) * 512) / 0.25;
    for (const took of room.lines('a').map(Number)) {
      expect(took).toBeGreaterThan(air);
      expect(took).toBeLessThan(air + 400);
    }
    expect(room.lines('b').slice(0, 2)).toEqual(['0123456789', '-40 9.50']);
    expect(room.said).toEqual([]);
  });

  it('talks both ways between a Pico and an Uno', () => {
    const program = (pins: string, name: string, first: boolean) => `#include <SPI.h>
#include <LoRa.h>
const byte FROM = ${first ? 1 : 2}, TO = ${first ? 2 : 1};
int count = ${first ? 0 : 100};
void send() {
  LoRa.beginPacket();
  LoRa.write(TO);
  LoRa.write(FROM);
  LoRa.print("${name} ");
  LoRa.print(count++);
  LoRa.endPacket();
}
void setup() {
  Serial.begin(115200);
  ${pins}
  if (!LoRa.begin(434500000)) { Serial.println("failed"); while (true); }
  LoRa.setSyncWord(0x34);
  LoRa.enableCrc();
  ${first ? 'delay(20);\n  send();' : ''}
}
void loop() {
  if (LoRa.parsePacket() == 0) return;
  int to = LoRa.read();
  int from = LoRa.read();
  if (to != FROM) return;
  String text = "";
  while (LoRa.available()) text += (char)LoRa.read();
  Serial.print(from); Serial.print(": "); Serial.println(text);
  delay(10);
  send();
}`;
    const pico = ['p:3V3 r1:3V3', 'p:GND1 r1:GND', 'p:GP17 r1:NSS', 'p:GP20 r1:RST', 'p:GP21 r1:DIO0', 'p:GP18 r1:SCK', 'p:GP19 r1:MOSI', 'p:GP16 r1:MISO'];
    const room = new Room({ p: program('LoRa.setPins(17, 20, 21);', 'pico', true), u: program('', 'uno', false) }, { p: PICO, u: UNO, r1: RA02, r2: RA02 }, [...pico, ...loraUno('u', 'r2')]).run(1);
    expect(room.lines('u').slice(0, 3)).toEqual(['1: pico 0', '1: pico 1', '1: pico 2']);
    expect(room.lines('p').slice(0, 3)).toEqual(['2: uno 100', '2: uno 101', '2: uno 102']);
    expect(room.said).toEqual([]);
  });

  it('says why the modules do not hear each other', () => {
    /** What the program of the receiver hears when `change` is in it. */
    const why = (change: string): string[] => {
      const room = twoLoras(LORA_SENDER, LORA_RECEIVER.replace(/while \(1\);\n  }/, `$&\n  ${change}`)).run(1);
      expect(room.lines('b')).toEqual(['LoRa Receiver']);
      return room.notes('b');
    };
    expect(why('LoRa.setSyncWord(0xF3);')).toEqual(['The two LoRa modules do not hear each other: setSyncWord is 0xf3 here and 0x12 in the other program. Both need the same.']);
    expect(why('LoRa.setSpreadingFactor(10);')[0]).toContain('setSpreadingFactor is 10 here and 7 in the other program');
    expect(why('LoRa.setSignalBandwidth(62.5E3);')[0]).toContain('setSignalBandwidth is 62.5E3 here and 125E3 in the other program');
    expect(why('LoRa.setFrequency(434E6);')[0]).toContain('LoRa.begin is 434E6 here and 433E6 in the other program');
    expect(why('LoRa.setFrequency(868E6);')[0]).toContain('the SX1278 is made for 410 to 525 MHz');
  });

  it('says which wire is missing', () => {
    const look = (pin: string): string => {
      const room = twoLoras(LORA_SENDER, LORA_RECEIVER, [...loraUno('a', 'r1'), ...loraUno('b', 'r2').filter((w) => !w.includes(pin))]).run(0.3);
      expect(room.lines('b')).toEqual(['LoRa Receiver', 'Starting LoRa failed!']);
      return room.notes('b').join();
    };
    expect(look('NSS')).toContain('its NSS belongs to pin D10 of the board');
    expect(look('MISO')).toContain('its MISO belongs to pin D12 of the board');
    expect(look('3V3')).toContain('has no power');
  });
});


const D1 = 'nodemcu/devkit-v1';
const macOf = (uid: string): string => {
  const room = new Room({ [uid]: '#include <WiFi.h>\nvoid setup() { Serial.begin(115200); WiFi.mode(WIFI_STA); Serial.println(WiFi.macAddress()); }\nvoid loop() {}' }, { [uid]: ESP32 }, []);
  return room.run(0.5).text(uid);
};
const macList = (uid: string): string => macOf(uid).split(':').map((b) => `0x${b}`).join(', ');

const NOW_SENDER = `#include <esp_now.h>
#include <WiFi.h>
uint8_t broadcastAddress[] = {MAC};
typedef struct struct_message {
  char a[32];
  int b;
  float c;
  bool d;
} struct_message;
struct_message myData;
esp_now_peer_info_t peerInfo;
void OnDataSent(const uint8_t *mac_addr, esp_now_send_status_t status) {
  Serial.print("Last Packet Send Status: ");
  Serial.println(status == ESP_NOW_SEND_SUCCESS ? "Delivery Success" : "Delivery Fail");
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != ESP_OK) {
    Serial.println("Error initializing ESP-NOW");
    return;
  }
  esp_now_register_send_cb(OnDataSent);
  memcpy(peerInfo.peer_addr, broadcastAddress, 6);
  peerInfo.channel = 0;
  peerInfo.encrypt = false;
  if (esp_now_add_peer(&peerInfo) != ESP_OK) {
    Serial.println("Failed to add peer");
    return;
  }
}
void loop() {
  strcpy(myData.a, "THIS IS A CHAR");
  myData.b = 7;
  myData.c = 1.2;
  myData.d = false;
  esp_err_t result = esp_now_send(broadcastAddress, (uint8_t *) &myData, sizeof(myData));
  Serial.println(result == ESP_OK ? "Sent with success" : "Error sending the data");
  delay(200);
}`;
const NOW_RECEIVER = `#include <esp_now.h>
#include <WiFi.h>
typedef struct struct_message {
  char a[32];
  int b;
  float c;
  bool d;
} struct_message;
struct_message myData;
void OnDataRecv(const uint8_t * mac, const uint8_t *incomingData, int len) {
  memcpy(&myData, incomingData, sizeof(myData));
  Serial.print("Bytes received: ");
  Serial.println(len);
  Serial.print("Char: ");
  Serial.println(myData.a);
  Serial.print("Int: ");
  Serial.println(myData.b);
  Serial.print("Float: ");
  Serial.println(myData.c);
  Serial.print("Bool: ");
  Serial.println(myData.d);
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != ESP_OK) {
    Serial.println("Error initializing ESP-NOW");
    return;
  }
  esp_now_register_recv_cb(esp_now_recv_cb_t(OnDataRecv));
}
void loop() {}`;

describe('ESP-NOW', () => {
  it('carries a struct from one ESP32 to another', () => {
    const room = new Room({ a: NOW_SENDER.replace('MAC', macList('b')), b: NOW_RECEIVER }, { a: ESP32, b: ESP32 }, []).run(0.7);
    expect(room.lines('a').slice(0, 2)).toEqual(['Sent with success', 'Last Packet Send Status: Delivery Success']);
    // 32 + 4 + 4 + 1 bytes, and three that nobody uses, because an ESP32 fills a struct up to whole fours.
    expect(room.lines('b').slice(0, 5)).toEqual(['Bytes received: 44', 'Char: THIS IS A CHAR', 'Int: 7', 'Float: 1.20', 'Bool: 0']);
    expect(room.said).toEqual([]);
  });

  const words = (more = '') => `#include <esp_now.h>
#include <WiFi.h>
uint8_t peer[] = {MAC};
void sent(const wifi_tx_info_t *info, esp_now_send_status_t status) { Serial.println(status == ESP_NOW_SEND_SUCCESS ? "arrived" : "lost"); }
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  Serial.println(esp_err_to_name(esp_now_init()));
  esp_now_register_send_cb(sent);
  esp_now_peer_info_t info = {};
  memcpy(info.peer_addr, peer, 6);
  ${more}
  Serial.println(esp_err_to_name(esp_now_add_peer(&info)));
}
void loop() {
  static int count = 0;
  char text[20];
  sprintf(text, "message %d", count++);
  esp_err_t e = esp_now_send(peer, (uint8_t *)text, strlen(text) + 1);
  if (e != ESP_OK) Serial.println(esp_err_to_name(e));
  delay(100);
}`;
  const listener = `#include <esp_now.h>
#include <WiFi.h>
void arrived(const esp_now_recv_info_t *info, const uint8_t *data, int length) {
  char from[18];
  snprintf(from, sizeof(from), "%02X:%02X:%02X:%02X:%02X:%02X", info->src_addr[0], info->src_addr[1], info->src_addr[2], info->src_addr[3], info->src_addr[4], info->src_addr[5]);
  Serial.printf("%s %d %d %s\\n", from, info->rx_ctrl->rssi, length, (const char *)data);
}
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  esp_now_init();
  esp_now_register_recv_cb(arrived);
}
void loop() {}`;

  it('takes functions as version 3 of the core has them, and reaches everybody at once', () => {
    const room = new Room({ a: words().replace('MAC', '0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF'), b: listener, c: listener }, { a: ESP32, b: ESP32, c: ESP32 }, []).run(0.35);
    const from = macOf('a');
    expect(room.lines('a')).toEqual(['ESP_OK', 'ESP_OK', 'arrived', 'arrived', 'arrived', 'arrived']);
    for (const uid of ['b', 'c']) expect(room.lines(uid)).toEqual([0, 1, 2, 3].map((n) => `${from} -30 10 message ${n}`));
    expect(room.said).toEqual([]);
  });

  it('says why a message is lost', () => {
    const look = (sender: string): [lines: string[], notes: string[]] => {
      const room = new Room({ a: sender, b: listener }, { a: ESP32, b: ESP32 }, []).run(0.35);
      expect(room.text('b')).toBe('');
      return [room.lines('a'), room.notes('a')];
    };
    const good = words().replace('MAC', macList('b'));
    expect(look(words().replace('MAC', '0x24, 0x6F, 0x28, 1, 2, 3'))).toEqual([
      ['ESP_OK', 'ESP_OK', 'lost', 'lost', 'lost', 'lost'],
      [`Nobody got the message: no board on the desk has the address 24:6F:28:01:02:03. The other boards have: ${macOf('b')}. Write this address into the program.`],
    ]);
    const [lines, notes] = look(words('info.channel = 5;').replace('MAC', macList('b')));
    expect(lines.slice(1, 3)).toEqual(['ESP_OK', 'ESP_ERR_ESPNOW_CHAN']);
    expect(notes[0]).toContain('peerInfo.channel is 5, but the radio of the board is on channel 1');
    expect(look(good.replace('WiFi.mode(WIFI_STA);', '$& esp_wifi_set_channel(3, WIFI_SECOND_CHAN_NONE);').replace('#include <WiFi.h>', '$&\n#include <esp_wifi.h>'))[1][0]).toContain('the radio of this board is on channel 3, that of the other one on channel 1');
    expect(look(good.replace('WiFi.mode(WIFI_STA);', ''))[1][0]).toContain('WiFi.mode(WIFI_STA); before esp_now_init');
    expect(look(good.replace('Serial.println(esp_err_to_name(esp_now_add_peer(&info)));', ''))[1][0]).toContain('was not added with esp_now_add_peer');
  });

  it('works between an ESP8266 and an ESP32', () => {
    const small = `#include <ESP8266WiFi.h>
#include <espnow.h>
uint8_t peer[] = {MAC};
void sent(uint8_t *mac, uint8_t status) { Serial.println(status == 0 ? "arrived" : "lost"); }
void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  if (esp_now_init() != 0) { Serial.println("failed"); return; }
  esp_now_set_self_role(ESP_NOW_ROLE_CONTROLLER);
  esp_now_register_send_cb(sent);
  esp_now_add_peer(peer, ESP_NOW_ROLE_SLAVE, 1, NULL, 0);
}
void loop() {
  char text[] = "from the small one";
  esp_now_send(peer, (uint8_t *)text, sizeof(text));
  delay(100);
}`;
    const room = new Room({ a: small.replace('MAC', macList('b')), b: listener }, { a: D1, b: ESP32 }, []).run(0.35);
    expect(room.lines('a').slice(0, 3)).toEqual(['arrived', 'arrived', 'arrived']);
    expect(room.lines('b').slice(0, 3)).toEqual(Array(3).fill(`${macOf('a')} -30 19 from the small one`));
    expect(room.said).toEqual([]);
  });
});

it('an answer goes back with the confirmation, with the older name of the question too', () => {
  const master = `#include <SPI.h>
#include <nRF24L01.h>
#include <RF24.h>
const byte slaveAddress[5] = {'R','x','A','A','A'};
RF24 radio(9, 10);
char dataToSend[10] = "Message 0";
int ackData[2] = {-1, -1};
void setup() {
  Serial.begin(9600);
  radio.begin();
  radio.setDataRate(RF24_250KBPS);
  radio.enableAckPayload();
  radio.setRetries(5, 5);
  radio.openWritingPipe(slaveAddress);
}
void loop() {
  delay(200);
  if (radio.write(&dataToSend, sizeof(dataToSend))) {
    if (radio.isAckPayloadAvailable()) { radio.read(&ackData, sizeof(ackData)); Serial.print(ackData[0]); Serial.print(' '); Serial.println(ackData[1]); }
  }
  dataToSend[8]++;
}`;
  const slave = `#include <SPI.h>
#include <nRF24L01.h>
#include <RF24.h>
const byte thisSlaveAddress[5] = {'R','x','A','A','A'};
RF24 radio(9, 10);
char dataReceived[10];
int ackData[2] = {109, -4000};
void setup() {
  Serial.begin(9600);
  radio.begin();
  radio.setDataRate(RF24_250KBPS);
  radio.openReadingPipe(1, thisSlaveAddress);
  radio.enableAckPayload();
  radio.startListening();
  radio.writeAckPayload(1, &ackData, sizeof(ackData));
}
void loop() {
  if (radio.available()) {
    radio.read(&dataReceived, sizeof(dataReceived));
    Serial.println(dataReceived);
    ackData[0]--; ackData[1]--;
    radio.writeAckPayload(1, &ackData, sizeof(ackData));
  }
}`;
  const room = new Room({ a: master, b: slave }, { a: UNO, b: UNO, x: NRF, y: NRF }, [...nrfUno('a', 'x'), ...nrfUno('b', 'y')]).run(0.75);
  expect(room.lines('a')).toEqual(['109 -4000', '108 -4001', '107 -4002']);
  expect(room.lines('b')).toEqual(['Message 0', 'Message 1', 'Message 2']);
});
