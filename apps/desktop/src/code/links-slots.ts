import { ACTS } from '../texts-links-code.ts';
import { SCHOOL } from '../texts-links-microbit.ts';
import { HELLO } from './links-chips.ts';
import type { Spot } from './links-desk.ts';
import type { Act, Maker, Names, Part } from './links-kit.ts';

/** What sits on a board and is neither a display nor a chip with a library that fits everywhere: the slot for a memory card, the microphones, the lights and the motion chip of the micro:bit. */

const leg = (part: Part, name: string): Spot | undefined => part.on.find((x) => x.hang.pin.id === name)?.spot;

/** The library of the card, and how it finds the slot of this board. */
function card(part: Part, names: Names): { file: string; of: string; name: string; setup: string; begins?: true } | undefined {
  const { chip, macros } = names.read.desk.board;
  const [sck, mosi, miso, cs] = ['SCK', 'MOSI', 'MISO', 'CS'].map((l) => leg(part, l)) as [Spot, Spot, Spot, Spot | undefined];
  if (chip.family === 'esp32') {
    // The pins that the ESP32 itself has for a card. A slot without CS speaks no SPI at all.
    const own = sck.n === 14 && mosi.n === 15 && miso.n === 2;
    if (own || !cs) return { file: 'SD_MMC.h', of: 'SDMMCFS', name: 'SD_MMC', setup: `${own ? '' : `SD_MMC.setPins(${sck.word}, ${mosi.word}, ${miso.word});\n`}SD_MMC.begin("/sdcard", true);` };
  }
  // The lines that a chip of ST has for a card. This library starts at the beginning of a file, where the others go to its end.
  if (chip.sdio?.first[0] === sck.n) return { file: 'STM32SD.h', of: 'SDClass', name: 'SD', setup: 'SD.begin();', begins: true };
  if (!cs) return undefined;
  const sd = (setup: string) => ({ file: 'SD.h', of: 'SDClass', name: 'SD', setup });
  const ready = Object.keys(macros).find((m) => /^(?:BUILTIN_SDCARD|SDCARD_SS_PIN)$/.test(m));
  if (ready) return sd(`SD.begin(${ready});`);
  const pin = names.pin(cs, 'CARD_PIN');
  const usual = sck.n === chip.lines.sck && mosi.n === chip.lines.mosi && miso.n === chip.lines.miso;
  if (usual) return sd(`SD.begin(${pin});`);
  if (chip.family === 'esp32') return sd(`SPI.begin(${sck.word}, ${miso.word}, ${mosi.word});\nSD.begin(${pin});`);
  // Eight pins in a row belong to the same of the two lines.
  const bus = (sck.n >> 3) % 2 ? 'SPI1' : 'SPI';
  return sd(`${bus}.setSCK(${sck.word});\n${bus}.setTX(${mosi.word});\n${bus}.setRX(${miso.word});\nSD.begin(${pin}${bus === 'SPI' ? '' : `, ${bus}`});`);
}

const slot: Maker = (part, names) => {
  const how = card(part, names);
  if (!how) return undefined;
  const { file, of, name, setup, begins } = how;
  const page = names.local('file');
  return {
    include: [...(file === 'SD.h' ? ['SPI.h'] : []), file], object: { name, of, there: true }, setup,
    acts: [
      { say: ACTS.writeFile, code: `File ${page} = ${name}.open("/log.txt", FILE_WRITE);\n${begins ? `${page}.seek(${page}.size());\n` : ''}${page}.println("${HELLO[names.lang]}");\n${page}.close();` },
      { say: ACTS.readFile, code: `File ${page} = ${name}.open("/log.txt");\nwhile (${page}.available()) {\n  Serial.write(${page}.read());\n}\n${page}.close();` },
    ],
  };
};

/** The largest of these numbers, without its sign. */
const loudest = (loud: string, sound: string, count: string): string => `int ${loud} = 0;\nfor (int i = 0; i < ${count}; i++) {\n  ${loud} = max(${loud}, abs(${sound}[i]));\n}`;

/** A microphone that sends one bit after another: each kind of chip has a library of its own for it. */
const ear: Maker = (part, names) => {
  const { family } = names.read.desk.board.chip;
  const loud = names.local('loud');
  if (family === 'esp32') {
    const it = names.object('I2SClass', 'ear', [leg(part, 'CLK')!]);
    const sound = names.local('sound');
    return {
      include: ['ESP_I2S.h'], object: it, top: `I2SClass ${it.name};`, setup: `${it.name}.setPinsPdmRx(${leg(part, 'CLK')!.word}, ${leg(part, 'DATA')!.word});\n${it.name}.begin(I2S_MODE_PDM_RX, 16000, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);`,
      acts: [{ say: ACTS.loud, code: `int16_t ${sound}[256];\n${it.name}.readBytes((char *)${sound}, sizeof(${sound}));\n${loudest(loud, sound, '256')}` }],
    };
  }
  // The library calls a function of the program whenever a handful of numbers has arrived.
  const [, old] = /\bPDM\s*\.\s*read\s*\(\s*(\w+)/.exec(names.read.source) ?? [];
  const [, size] = new RegExp(`\\b${old}\\s*\\[\\s*(\\w+)\\s*\\]`).exec(names.read.source) ?? [];
  if (old && size) return { acts: [{ say: ACTS.loud, code: loudest(loud, old, size) }] };
  const [sound, hear] = [names.fresh('sound'), names.fresh('hear')];
  return {
    include: ['PDM.h'], top: `short ${sound}[256];`, setup: `PDM.onReceive(${hear});\nPDM.begin(1, 16000);`, below: `void ${hear}() {\n  PDM.read(${sound}, min(PDM.available(), (int)sizeof(${sound})));\n}`,
    acts: [{ say: ACTS.loud, code: loudest(loud, sound, '256') }],
  };
};

/** The microphone of the micro:bit gives a voltage. It is switched on with a pin. */
const voltage: Maker = (part, names) => {
  const [power, out] = [leg(part, 'RUN'), leg(part, 'OUT')];
  if (!power || !out) return undefined;
  const [on, pin] = [names.pin(power, 'MIC_POWER_PIN'), names.pin(out, 'MIC_PIN')];
  const [low, high, value, loud] = ['low', 'high', 'value', 'loud'].map((n) => names.local(n));
  return { setup: `pinMode(${on}, OUTPUT);\ndigitalWrite(${on}, HIGH);`, acts: [{ say: ACTS.loud, code: `int ${low} = 1023, ${high} = 0;\nfor (int i = 0; i < 200; i++) {\n  int ${value} = analogRead(${pin});\n  ${low} = min(${low}, ${value});\n  ${high} = max(${high}, ${value});\n}\nint ${loud} = ${high} - ${low};` }] };
};

/** A light or temperature sensor that only makes a voltage on a pin inside the board. */
const plain: Maker = (part, names) => {
  const out = leg(part, 'OUT');
  if (!out) return undefined;
  return { acts: [{ say: part.chip?.works.gives?.['OUT']?.of === 'celsius' ? ACTS.temperature : ACTS.light, value: `analogRead(${out.word})`, into: ['int', names.local('value')] }] };
};

/** The lights of the micro:bit. */
const grid: Maker = (_part, names) => {
  const it = names.object('Adafruit_Microbit_Matrix', 'microbit');
  const acts: Act[] = [
    { say: SCHOOL.picture, code: `${it.name}.show(${it.name}.HEART);` },
    { say: SCHOOL.scroll, code: `${it.name}.print("${HELLO[names.lang]}");` },
    { say: SCHOOL.dot, code: `${it.name}.drawPixel(2, 2, LED_ON);` },
    { say: ACTS.clear, code: `${it.name}.clear();` },
  ];
  return { include: ['Adafruit_Microbit.h'], object: it, top: `Adafruit_Microbit_Matrix ${it.name};`, setup: `${it.name}.begin();`, acts };
};

/** The motion chip of the micro:bit hangs on wires that no pin of the edge has. */
const motion: Maker = (_part, names) => {
  const it = names.object('LSM303AGR_ACC_Sensor', 'motion');
  const axes = names.local('axes');
  return { include: ['Wire.h', 'LSM303AGR_ACC_Sensor.h'], object: it, top: `LSM303AGR_ACC_Sensor ${it.name}(&Wire1);`, setup: `Wire1.begin();\n${it.name}.begin();\n${it.name}.Enable();`, acts: [{ say: ACTS.motion, code: `int32_t ${axes}[3];\n${it.name}.GetAxes(${axes});` }] };
};

export const SLOTS: Record<string, Maker> = { 'sd-card': slot, 'i2s-mic': ear, 'pin-microphone': voltage, 'pin-sensor': plain, 'light-grid': grid, lsm303agr: motion };
