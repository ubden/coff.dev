import { describe, expect, it } from 'vitest';
import { SENSES } from '@coff/catalog';
import { keepStored, storedIn } from '../src/devices/store-files.ts';
import { TAGS } from '../src/devices/tag.ts';
import { Rig } from '../src/rig.ts';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const wires = ['u:3V3 r:3.3V', 'u:GND1 r:GND', 'u:D9 r:RST', 'u:D10 r:SDA', 'u:D11 r:MOSI', 'u:D12 r:MISO', 'u:D13 r:SCK'];
const head = `#include <SPI.h>
#include <MFRC522.h>
MFRC522 reader(10, 9);
MFRC522::MIFARE_Key key;
byte data[18];
byte size = sizeof(data);
void setup() {
  Serial.begin(9600);
  SPI.begin();
  reader.PCD_Init();
  for (byte i = 0; i < 6; i++) key.keyByte[i] = 0xFF;
}
bool found() { return reader.PICC_IsNewCardPresent() && reader.PICC_ReadCardSerial(); }
void away() { reader.PICC_HaltA(); reader.PCD_StopCrypto1(); }
bool open(byte block) { return reader.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_A, block, &key, &(reader.uid)) == MFRC522::STATUS_OK; }
`;
const start = (loop: string): Trial => new Trial({ u: UNO, r: 'generic/rfid-rc522' }, wires, `${head}void loop() {\n  if (!found()) return;\n${loop}\n  away();\n}`);
const lay = (t: Trial, card: number): Trial => t.sense('r', { card: 0 }).run(0.1).sense('r', { card }).run(0.4);

describe('cards on a reader', () => {
  it('has a button for each card', () => {
    expect(SENSES.card.buttons).toHaveLength(TAGS.length);
    expect(SENSES.card.max).toBe(TAGS.length);
  });

  it('gives each card its own number, also one of seven bytes', () => {
    const t = start('for (byte i = 0; i < reader.uid.size; i++) { Serial.print(reader.uid.uidByte[i], HEX); Serial.print(" "); }\n  Serial.println(reader.PICC_GetTypeName(reader.PICC_GetType(reader.uid.sak)));');
    for (let card = 1; card <= 4; card++) lay(t, card);
    expect(t.text.split('\n')).toEqual(['DE AD BE EF MIFARE 1KB', '3A 7F 21 C4 MIFARE 1KB', 'B1 6 5E 92 MIFARE 1KB', '4 5B 62 F2 A1 3C 80 MIFARE 1KB']);
    expect(t.notes).toEqual([]);
  });

  it('works on the black reader with its other order of pins too', () => {
    const t = new Trial({ u: UNO, r: 'joy-it/sbc-rfid-rc522' }, wires.map((w) => w.replace('r:3.3V', 'r:VCC').replace('r:SDA', 'r:NSS')), `${head}void loop() {\n  if (!found()) return;\n  Serial.println(reader.uid.uidByte[0], HEX);\n  away();\n}`);
    for (const card of [2, 3]) lay(t, card);
    expect(t.text.split('\n')).toEqual(['3A', 'B1']);
  });

  it('keeps on each card what was written there', () => {
    const t = start(`  if (!open(4)) { Serial.println("closed"); return; }
  size = sizeof(data);
  reader.MIFARE_Read(4, data, &size);
  Serial.println(data[0]);
  byte next[16] = {};
  next[0] = data[0] + 1;
  Serial.println(reader.GetStatusCodeName(reader.MIFARE_Write(4, next, 16)));`);
    for (const card of [1, 1, 2, 4, 1, 4]) lay(t, card);
    expect(t.text.split('\n').filter((l) => l !== 'Success.')).toEqual(['0', '1', '0', '0', '2', '1']);
    expect(t.text.split('\n').filter((l) => l === 'Success.')).toHaveLength(6);
  });

  it('counts money on a card up and down', () => {
    const t = start(`  if (!open(5)) return;
  int32_t money = -1;
  Serial.println(reader.MIFARE_Decrement(5, 1) == MFRC522::STATUS_MIFARE_NACK);
  // A card that said no wants to be chosen again.
  reader.PCD_StopCrypto1();
  while (!found()) {}
  if (!open(5)) return;
  reader.MIFARE_SetValue(5, 100);
  reader.MIFARE_Decrement(5, 30);
  reader.MIFARE_Transfer(5);
  reader.MIFARE_Increment(5, 5);
  reader.MIFARE_Transfer(6);
  reader.MIFARE_GetValue(5, &money);
  Serial.println(money);
  reader.MIFARE_GetValue(6, &money);
  Serial.println(money);`);
    expect(lay(t, 2).text.split('\n')).toEqual(['1', '70', '75']);
    expect(t.notes[0]).toContain('holds no number');
  });

  it('follows the rights that stand in the last block of a sector', () => {
    // Only reading for everybody, and nobody changes that back: the bits 0 1 0 for the data, 1 1 1 for the block of the keys.
    const t = start(`  if (!open(8)) { Serial.println("closed"); return; }
  byte rights[16] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x07, 0x87, 0x8F, 0, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};
  Serial.print(reader.MIFARE_Write(11, rights, 16));
  Serial.print(" ");
  size = sizeof(data);
  Serial.print(reader.MIFARE_Read(8, data, &size));
  Serial.print(" ");
  Serial.println(reader.MIFARE_Write(8, rights, 16));`);
    // After the refusal the card begins again, and from then on nobody changes its rights.
    expect(lay(t, 3).text.split('\n').slice(0, 2)).toEqual(['0 0 255', '255 3 3']);
  });

  it('says so when the bits of a sector are broken, which nobody can repair', () => {
    const t = start(`  if (!open(4)) return;
  byte words[16] = "secret";
  reader.MIFARE_Write(7, words, 16);
  size = sizeof(data);
  Serial.println(reader.MIFARE_Read(4, data, &size) == MFRC522::STATUS_OK ? "open" : "lost");`);
    expect(lay(t, 1).text).toBe('lost');
    expect(t.notes.join()).toContain('Sector 1 of the card cannot be opened any more');
    lay(t, 2);
    expect(t.text.split('\n')[1]).toBe('lost');
  });

  it('warns about the second key, which is no secret on a new card', () => {
    const t = start('  Serial.println(reader.PCD_Authenticate(MFRC522::PICC_CMD_MF_AUTH_KEY_B, 4, &key, &(reader.uid)) == MFRC522::STATUS_OK);');
    expect(lay(t, 1).text).toBe('1');
    expect(t.notes.join()).toContain('PICC_CMD_MF_AUTH_KEY_A');
  });

  it('notices that another card came in the place of the first one', () => {
    const t = start('  Serial.println(reader.uid.uidByte[0], HEX);');
    t.sense('r', { card: 1 }).run(0.3).sense('r', { card: 2 }).run(0.3).sense('r', { card: 1 }).run(0.3);
    expect(t.text.split('\n')).toEqual(['DE', '3A', 'DE']);
  });

  it('keeps the cards when the power goes off', () => {
    const t = start('  byte words[16] = "hello";\n  if (open(4)) Serial.println(reader.MIFARE_Write(4, words, 16));');
    expect(lay(t, 2).text).toBe('0');
    const later = new Rig(t.rig.bench);
    keepStored(t.rig, later);
    const cells = storedIn(later.wiring.device('r')!)!.cells!;
    expect(String.fromCharCode(...cells.slice(64, 69))).toBe('hello');
  });
});
