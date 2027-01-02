import { mode, SerialLine, takes, write } from '../core.ts';
import { crcA } from '../devices/tools-card.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { outputs, SPI_OBJECT } from './spi.ts';
import { later } from './tools-help.ts';

// Registers of the chip, as its data sheet names them
const COMMAND = 0x01;
const IRQ = 0x04;
const ERROR = 0x06;
const STATUS2 = 0x08;
const FIFO = 0x09;
const LEVEL = 0x0a;
const CONTROL = 0x0c;
const FRAMING = 0x0d;
const COLLISION = 0x0e;
const MODE = 0x11;
const ANTENNA = 0x14;
const MODULATION = 0x15;
const GAIN = 0x26;
const TIMER = 0x2a;
const VERSION = 0x37;

// Commands of the chip
const [IDLE, TRANSCEIVE, AUTHENT, SOFT_RESET] = [0x00, 0x0c, 0x0e, 0x0f];

/** How a talk with a card ended. */
const [OK, FAILED, , TIMEOUT, NO_ROOM, , INVALID, CRC_WRONG] = [0, 1, 2, 3, 4, 5, 6, 7];
const REFUSED = 0xff;
const ENDINGS: Record<number, string> = {
  0: 'Success.', 1: 'Error in communication.', 2: 'Collision detected.', 3: 'Timeout in communication.', 4: 'A buffer is not big enough.',
  5: 'Internal error in the code. Should not happen.', 6: 'Invalid argument.', 7: 'The CRC_A does not match.', 255: 'A MIFARE PICC responded with NAK.',
};

/** Versions of the chip by the number that it gives. */
const VERSIONS: Record<number, string> = { 0x88: '(clone)', 0x90: 'v0.0', 0x91: 'v1.0', 0x92: 'v2.0', 0x12: 'counterfeit chip' };
const FAKE = 0x12;

/** Kinds of cards by the byte that a card gives back when it is chosen. */
const KINDS: Record<number, number> = { 0x04: 255, 0x09: 3, 0x08: 4, 0x18: 5, 0x00: 6, 0x10: 7, 0x11: 7, 0x01: 9, 0x20: 1, 0x40: 2 };
const KIND_NAMES: Record<number, string> = {
  1: 'PICC compliant with ISO/IEC 14443-4', 2: 'PICC compliant with ISO/IEC 18092 (NFC)', 3: 'MIFARE Mini, 320 bytes', 4: 'MIFARE 1KB', 5: 'MIFARE 4KB',
  6: 'MIFARE Ultralight or Ultralight C', 7: 'MIFARE Plus', 8: 'MIFARE DESFire', 9: 'MIFARE TNP3XXX', 255: 'SAK indicates UID is not complete.',
};

/** The number of a card, and the byte that tells its kind. */
class Uid {
  size = 0;
  bytes = new Array<number>(10).fill(0);
  kind = 0;
  get used(): number[] {
    return this.bytes.slice(0, this.size);
  }
}

interface Reply {
  status: number;
  bytes: number[];
  /** Bits of the last byte that count, 0 for all. */
  bits: number;
}

/** The library talks to the chip over SPI, and the chip talks to the card. */
class Reader {
  select: number;
  resetPin: number;
  private begun = false;
  readonly uid = new Uid();

  constructor(select: number, resetPin: number) {
    this.select = select;
    this.resetPin = resetPin;
  }

  private swap = (m: Machine, bytes: number[]): number[] => (SPI_OBJECT.speed(m, 4e6), SPI_OBJECT.swap(m, bytes, this.select));
  set = (m: Machine, place: number, ...bytes: number[]): void => void this.swap(m, [place << 1, ...bytes]);
  get = (m: Machine, place: number): number => this.swap(m, [0x80 | (place << 1), 0])[1]!;
  private change = (m: Machine, place: number, mask: number, bits: number): void => this.set(m, place, (this.get(m, place) & ~mask) | bits);

  init(m: Machine): number {
    outputs(m, this.select);
    this.begun = true;
    if (this.resetPin === 255 || !m.world.chip.pins.has(this.resetPin)) return this.reset(m, () => this.prepare(m));
    mode(m, this.resetPin, 'out');
    write(m, this.resetPin, 0);
    m.time += 10;
    write(m, this.resetPin, 1);
    // The chip needs a while until its clock runs.
    return later(m, 50_000, () => this.prepare(m));
  }
  private prepare(m: Machine): number {
    // The timer starts after each question: 40 kHz, and 25 ms until the program gives up.
    this.set(m, TIMER, 0x80);
    this.set(m, TIMER + 1, 0xa9);
    this.set(m, TIMER + 2, 0x03);
    this.set(m, TIMER + 3, 0xe8);
    // Cards of type A want the field fully off in the gaps, and checksums that begin with 0x6363.
    this.set(m, MODULATION, 0x40);
    this.set(m, MODE, 0x3d);
    this.antenna(m, true);
    return 0;
  }
  reset(m: Machine, then: () => unknown = () => 0): number {
    this.set(m, COMMAND, SOFT_RESET);
    return later(m, 50_000, then);
  }
  antenna(m: Machine, on: boolean): void {
    this.change(m, ANTENNA, 3, on ? 3 : 0);
  }

  /** Runs a command of the chip with these bytes and waits until it is over. */
  private run(m: Machine, command: number, bytes: number[], last = 0): number {
    if (!this.begun) {
      m.world.note('mfrc init', 'mfrc522.PCD_Init(); yazılmadığı için kart okuyucu çalışmıyor.', 'The card reader does not work because mfrc522.PCD_Init(); is missing.');
      return TIMEOUT;
    }
    this.set(m, COMMAND, IDLE);
    this.set(m, IRQ, 0x7f);
    this.set(m, LEVEL, 0x80);
    this.set(m, FIFO, ...bytes);
    this.set(m, FRAMING, last);
    this.set(m, COMMAND, command);
    if (command === TRANSCEIVE) this.set(m, FRAMING, 0x80 | last);
    const end = m.time + 36_000;
    const done = command === TRANSCEIVE ? 0x30 : 0x10;
    while (m.time < end) {
      const irq = this.get(m, IRQ);
      if (irq & done) return this.get(m, ERROR) & 0x13 ? FAILED : OK;
      if (irq & 1) return TIMEOUT;
      m.time += 50;
    }
    return TIMEOUT;
  }

  /** Sends bytes to the card and gives back its answer. `checked`: both sides add a checksum. */
  talk(m: Machine, bytes: number[], last = 0, checked = false): Reply {
    const status = this.run(m, TRANSCEIVE, checked ? [...bytes, ...crcA(bytes)] : bytes, last);
    if (status !== OK) return { status, bytes: [], bits: 0 };
    const count = this.get(m, LEVEL);
    const back = this.swap(m, [...new Array<number>(count).fill(0x80 | (FIFO << 1)), 0]).slice(1);
    const bits = this.get(m, CONTROL) & 7;
    if (!checked) return { status, bytes: back, bits };
    if (back.length === 1 && bits === 4) return { status: back[0] === 0x0a ? OK : REFUSED, bytes: back, bits };
    const body = back.slice(0, -2);
    const right = back.length > 2 && crcA(body).every((b, i) => b === back[body.length + i]);
    return { status: right ? OK : CRC_WRONG, bytes: body, bits };
  }

  /** Asks whether a card is there. Only seven bits are sent, so that no other message looks like it. */
  call(m: Machine, command: number): Reply {
    this.change(m, COLLISION, 0x80, 0);
    const reply = this.talk(m, [command], 7);
    return reply.status === OK && (reply.bytes.length !== 2 || reply.bits) ? { ...reply, status: FAILED } : reply;
  }
  present(m: Machine): boolean {
    this.set(m, 0x12, 0);
    this.set(m, 0x13, 0);
    this.set(m, 0x24, 0x26);
    return this.call(m, 0x26).status === OK;
  }

  /** Asks the card for its number and chooses it with that number. A long number comes in two parts, and the first one begins with 0x88. */
  choose(m: Machine): number {
    this.change(m, COLLISION, 0x80, 0);
    const all: number[] = [];
    for (const step of [0x93, 0x95, 0x97]) {
      const { status, bytes } = this.talk(m, [step, 0x20]);
      if (status !== OK) return status;
      if (bytes.length !== 5 || bytes.reduce((sum, b) => sum ^ b, 0)) return FAILED;
      const chosen = this.talk(m, [step, 0x70, ...bytes], 0, true);
      if (chosen.status !== OK) return chosen.status;
      const more = (chosen.bytes[0]! & 4) !== 0;
      all.push(...bytes.slice(more ? 1 : 0, 4));
      if (more) continue;
      this.uid.size = all.length;
      all.forEach((b, i) => (this.uid.bytes[i] = b));
      this.uid.kind = chosen.bytes[0]!;
      return OK;
    }
    return FAILED;
  }

  /** The card that has been sent to sleep says nothing, and that is the right answer. */
  halt(m: Machine): number {
    const { status } = this.talk(m, [0x50, 0], 0, true);
    return status === TIMEOUT ? OK : status === OK ? FAILED : status;
  }

  unlock(m: Machine, command: number, block: number, key: number[], uid: Uid): number {
    const status = this.run(m, AUTHENT, [command, block, ...key, ...(uid.size ? uid.used : uid.bytes.slice(0, 4)).slice(-4)]);
    return status === OK && !(this.get(m, STATUS2) & 8) ? FAILED : status;
  }
  /** Leaves the secret language that `unlock` began. Without it the reader finds no other card. */
  plain(m: Machine): void {
    this.change(m, STATUS2, 8, 0);
  }
  read(m: Machine, block: number): Reply {
    const reply = this.talk(m, [0x30, block], 0, true);
    if (reply.status !== OK) this.explain(m, block);
    return reply;
  }
  writeBlock(m: Machine, block: number, bytes: number[]): number {
    const first = this.talk(m, [0xa0, block], 0, true).status;
    if (first !== OK) {
      this.explain(m, block);
      return first;
    }
    // The card needs a moment to store the bytes.
    const { status } = this.talk(m, bytes, 0, true);
    m.time += 3000;
    return status;
  }
  /** Counts the number in a block up or down, or picks it up as it is. The card holds the result until `transfer` stores it. */
  count(m: Machine, order: number, block: number, by: number): number {
    const first = this.talk(m, [order, block], 0, true).status;
    if (first !== OK) {
      m.world.note('mfrc value', `Kartın ${block}. bloğunda sayı yok ya da blok açılmadı. Önce PCD_Authenticate ile sektörü aç, sonra sayıyı MIFARE_SetValue ile yaz.`, `Block ${block} of the card holds no number, or it is locked. First open its sector with PCD_Authenticate, then write the number with MIFARE_SetValue.`);
      return first;
    }
    // To this half the card says nothing when all is well.
    const { status } = this.talk(m, [by, by >> 8, by >> 16, by >> 24].map((b) => b & 255), 0, true);
    return status === TIMEOUT ? OK : status;
  }
  transfer(m: Machine, block: number): number {
    const { status } = this.talk(m, [0xb0, block], 0, true);
    m.time += 3000;
    return status;
  }
  private explain(m: Machine, block: number): void {
    m.world.note('mfrc auth', `Kartın ${block}. bloğu açılmadı. Önce PCD_Authenticate ile o bloğun sektörünü aç (her sektör 4 bloktur).`, `Block ${block} of the card is locked. First open its sector with PCD_Authenticate (each sector has 4 blocks).`);
  }
}

const hex = (n: number): string => n.toString(16).toUpperCase().padStart(2, '0');
const spaced = (bytes: number[]): string => bytes.map((b) => ` ${hex(b)}`).join('');
const kindOf = (kind: number): number => KINDS[kind & 0x7f] ?? 0;
const kindName = (kind: number): string => KIND_NAMES[kind] ?? 'Unknown type';

/** Text on the serial line that programs call Serial. */
function say(m: Machine, text: string): void {
  const line = m.code.consts.find((c) => c instanceof SerialLine) as SerialLine | undefined;
  line?.write(m, text);
}

function describe(m: Machine, { used, kind }: Uid): void {
  say(m, `Card UID:${spaced(used)}\r\nCard SAK: ${hex(kind)}\r\nPICC type: ${kindName(kindOf(kind))}\r\n`);
}

/** A table of everything on the card, the last block first. */
function dump(m: Machine, r: Reader, uid: Uid): void {
  describe(m, uid);
  say(m, 'Sector Block   0  1  2  3   4  5  6  7   8  9 10 11  12 13 14 15  AccessBits\r\n');
  for (let sector = 15; sector >= 0; sector--) {
    const open = r.unlock(m, 0x60, sector * 4, [255, 255, 255, 255, 255, 255], uid);
    if (open !== OK) {
      say(m, `PCD_Authenticate() failed: ${ENDINGS[open]}\r\n`);
      break;
    }
    let rights = [0, 0, 0];
    for (let i = 3; i >= 0; i--) {
      const block = sector * 4 + i;
      const { bytes } = r.read(m, block);
      if (i === 3) rights = [bytes[7]! >> 4, bytes[8]! & 15, bytes[8]! >> 4];
      const groups = [0, 4, 8, 12].map((at) => ` ${spaced(bytes.slice(at, at + 4))}`).join('');
      say(m, `${i === 3 ? String(sector).padStart(4) : '    '}   ${String(block).padStart(4)}${groups}  [${rights.map((bits) => ` ${(bits >> i) & 1}`).join('')} ] \r\n`);
    }
  }
  r.halt(m);
  r.plain(m);
  say(m, '\r\n');
}

/** Registers with the names of the library, from address 1 on. A dot stands for one that nobody uses. */
const PLACES = `CommandReg ComIEnReg DivIEnReg ComIrqReg DivIrqReg ErrorReg Status1Reg Status2Reg FIFODataReg FIFOLevelReg WaterLevelReg ControlReg BitFramingReg CollReg . .
ModeReg TxModeReg RxModeReg TxControlReg TxASKReg TxSelReg RxSelReg RxThresholdReg DemodReg . . MfTxReg MfRxReg . SerialSpeedReg . CRCResultRegH CRCResultRegL . ModWidthReg . RFCfgReg
GsNReg CWGsPReg ModGsPReg TModeReg TPrescalerReg TReloadRegH TReloadRegL TCounterValueRegH TCounterValueRegL . TestSel1Reg TestSel2Reg TestPinEnReg TestPinValueReg TestBusReg AutoTestReg
VersionReg AnalogTestReg TestDAC1Reg TestDAC2Reg TestADCReg`.split(/\s+/);
/** What the library calls its numbers. */
const NAMES: Record<string, Record<string, number>> = {
  StatusCode: { STATUS_OK: 0, STATUS_ERROR: 1, STATUS_COLLISION: 2, STATUS_TIMEOUT: 3, STATUS_NO_ROOM: 4, STATUS_INTERNAL_ERROR: 5, STATUS_INVALID: 6, STATUS_CRC_WRONG: 7, STATUS_MIFARE_NACK: REFUSED },
  PICC_Type: {
    PICC_TYPE_UNKNOWN: 0, PICC_TYPE_ISO_14443_4: 1, PICC_TYPE_ISO_18092: 2, PICC_TYPE_MIFARE_MINI: 3, PICC_TYPE_MIFARE_1K: 4, PICC_TYPE_MIFARE_4K: 5, PICC_TYPE_MIFARE_UL: 6,
    PICC_TYPE_MIFARE_PLUS: 7, PICC_TYPE_MIFARE_DESFIRE: 8, PICC_TYPE_TNP3XXX: 9, PICC_TYPE_NOT_COMPLETE: 255,
  },
  PICC_Command: { PICC_CMD_REQA: 0x26, PICC_CMD_WUPA: 0x52, PICC_CMD_HLTA: 0x50, PICC_CMD_MF_AUTH_KEY_A: 0x60, PICC_CMD_MF_AUTH_KEY_B: 0x61, PICC_CMD_MF_READ: 0x30, PICC_CMD_MF_WRITE: 0xa0, PICC_CMD_MF_DECREMENT: 0xc0, PICC_CMD_MF_INCREMENT: 0xc1, PICC_CMD_MF_RESTORE: 0xc2, PICC_CMD_MF_TRANSFER: 0xb0 },
  MIFARE_Misc: { MF_ACK: 0xa, MF_KEY_SIZE: 6 },
  PCD_RxGain: { RxGain_18dB: 0, RxGain_23dB: 0x10, RxGain_33dB: 0x40, RxGain_38dB: 0x50, RxGain_43dB: 0x60, RxGain_48dB: 0x70, RxGain_min: 0, RxGain_avg: 0x40, RxGain_max: 0x70 },
  // An address stands one place higher, as it goes over the wires.
  PCD_Register: Object.fromEntries(PLACES.flatMap((word, i) => (word === '.' ? [] : [[word, (i + 1) << 1]]))),
};

const bytesAt = (r: Ref, count: number): number[] => (r.at.slice(r.i, r.i + count) as number[]).map((b) => b & 255);

export const MFRC522: Library = {
  classes: {
    Uid: {
      make: { '()': () => new Uid() },
      methods: {},
      fields: { 'uint8_t size': (u: Uid) => u.size, 'uint8_t* uidByte': (u: Uid) => new Ref(u.bytes, 0), 'uint8_t sak': (u: Uid) => u.kind },
    },
    MFRC522: {
      make: {
        '()': (m: Machine) => new Reader(m.world.chip.lines.ss ?? 10, 255),
        '(uint8_t select, uint8_t resetPin)': (_m: Machine, select: number, resetPin: number) => new Reader(select, resetPin),
      },
      methods: {
        'void PCD_Init()': (m: Machine, r: Reader) => r.init(m),
        'void PCD_Init(uint8_t select, uint8_t resetPin)': (m: Machine, r: Reader, select: number, resetPin: number) => {
          Object.assign(r, { select, resetPin });
          return r.init(m);
        },
        // The real chip sends 64 known bytes. The one here is never broken, so it only has to answer.
        'bool PCD_PerformSelfTest()': (m: Machine, r: Reader) => {
          const version = r.get(m, VERSION);
          return r.reset(m, () => Number(version in VERSIONS && version !== FAKE));
        },
        'void PCD_Reset()': (m: Machine, r: Reader) => r.reset(m),
        'void PCD_AntennaOn()': (m: Machine, r: Reader) => r.antenna(m, true),
        'void PCD_AntennaOff()': (m: Machine, r: Reader) => r.antenna(m, false),
        'uint8_t PCD_GetAntennaGain()': (m: Machine, r: Reader) => r.get(m, GAIN) & 0x70,
        'void PCD_SetAntennaGain(uint8_t gain)': (m: Machine, r: Reader, gain: number) => r.set(m, GAIN, (r.get(m, GAIN) & 0x8f) | (gain & 0x70)),
        'uint8_t PCD_ReadRegister(uint8_t place)': (m: Machine, r: Reader, place: number) => r.get(m, place >> 1),
        'void PCD_WriteRegister(uint8_t place, uint8_t value)': (m: Machine, r: Reader, place: number, value: number) => r.set(m, place >> 1, value),
        'void PCD_DumpVersionToSerial()': (m: Machine, r: Reader) => {
          const version = r.get(m, VERSION);
          say(m, `Firmware Version: 0x${hex(version)} = ${VERSIONS[version] ?? '(unknown)'}\r\n`);
          if (version === 0 || version === 255) say(m, 'WARNING: Communication failure, is the MFRC522 properly connected?\r\n');
        },
        'bool PICC_IsNewCardPresent()': (m: Machine, r: Reader) => (takes(m, 60, 4), Number(r.present(m))),
        'bool PICC_ReadCardSerial()': (m: Machine, r: Reader) => (takes(m, 200, 8), Number(r.choose(m) === OK)),
        'StatusCode PICC_Select(Uid uid)': (m: Machine, r: Reader, to: Uid) => {
          const status = r.choose(m);
          if (status === OK) Object.assign(to, { size: r.uid.size, bytes: [...r.uid.bytes], kind: r.uid.kind });
          return status;
        },
        ...Object.fromEntries(([['RequestA', 0x26], ['WakeupA', 0x52]] as const).map(([name, command]) => [
          `StatusCode PICC_${name}(uint8_t* answer, uint8_t* size)`,
          (m: Machine, r: Reader, answer: Ref, size: Ref) => {
            if ((size.at[size.i] as number) < 2) return NO_ROOM;
            const { status, bytes } = r.call(m, command);
            if (status === OK) bytes.forEach((b, i) => (answer.at[answer.i + i] = b));
            return status;
          },
        ])),
        'StatusCode PICC_HaltA()': (m: Machine, r: Reader) => r.halt(m),
        'void PCD_StopCrypto1()': (m: Machine, r: Reader) => r.plain(m),
        'StatusCode PCD_Authenticate(uint8_t command, uint8_t block, MIFARE_Key* key, Uid uid)': (m: Machine, r: Reader, command: number, block: number, key: Ref, uid: Uid) => r.unlock(m, command, block, ((key.at[key.i] as unknown[])[0] as number[]).map((b) => b & 255), uid),
        'StatusCode MIFARE_Read(uint8_t block, uint8_t* buffer, uint8_t* size)': (m: Machine, r: Reader, block: number, buffer: Ref, size: Ref) => {
          // Two bytes of checksum come after the sixteen of the block.
          if ((size.at[size.i] as number) < 18) {
            m.world.note('mfrc room', 'MIFARE_Read için dizi en az 18 bayt olmalı: 16 bayt veri ve 2 bayt denetim.', 'MIFARE_Read needs a list of at least 18 bytes: 16 of the block and 2 to check them.');
            return NO_ROOM;
          }
          const { status, bytes } = r.read(m, block);
          if (status !== OK) return status;
          [...bytes, ...crcA(bytes)].forEach((b, i) => (buffer.at[buffer.i + i] = b));
          size.at[size.i] = 18;
          return OK;
        },
        'StatusCode MIFARE_Write(uint8_t block, uint8_t* buffer, uint8_t size)': (m: Machine, r: Reader, block: number, buffer: Ref, size: number) => (size < 16 ? INVALID : r.writeBlock(m, block, bytesAt(buffer, 16))),
        'StatusCode MIFARE_Increment(uint8_t block, int32_t delta)': (m: Machine, r: Reader, block: number, delta: number) => r.count(m, 0xc1, block, delta),
        'StatusCode MIFARE_Decrement(uint8_t block, int32_t delta)': (m: Machine, r: Reader, block: number, delta: number) => r.count(m, 0xc0, block, delta),
        'StatusCode MIFARE_Restore(uint8_t block)': (m: Machine, r: Reader, block: number) => r.count(m, 0xc2, block, 0),
        'StatusCode MIFARE_Transfer(uint8_t block)': (m: Machine, r: Reader, block: number) => r.transfer(m, block),
        'StatusCode MIFARE_GetValue(uint8_t block, int32_t* value)': (m: Machine, r: Reader, block: number, value: Ref) => {
          const { status, bytes } = r.read(m, block);
          if (status === OK) value.at[value.i] = bytes[0]! | (bytes[1]! << 8) | (bytes[2]! << 16) | (bytes[3]! << 24);
          return status;
        },
        'StatusCode MIFARE_SetValue(uint8_t block, int32_t value)': (m: Machine, r: Reader, block: number, value: number) => {
          const four = [value, value >> 8, value >> 16, value >> 24].map((b) => b & 255);
          return r.writeBlock(m, block, [...four, ...four.map((b) => b ^ 255), ...four, block, block ^ 255, block, block ^ 255]);
        },
        'text GetStatusCodeName(int status)': (_m: Machine, _r: Reader, status: number) => ENDINGS[status] ?? 'Unknown error',
        'PICC_Type PICC_GetType(uint8_t kind)': (_m: Machine, _r: Reader, kind: number) => kindOf(kind),
        'text PICC_GetTypeName(int kind)': (_m: Machine, _r: Reader, kind: number) => kindName(kind),
        'void PICC_DumpDetailsToSerial(Uid uid)': (m: Machine, _r: Reader, uid: Uid) => describe(m, uid),
        'void PICC_DumpToSerial(Uid uid)': (m: Machine, r: Reader, uid: Uid) => dump(m, r, uid),
      },
      fields: {
        'Uid uid': (r: Reader) => r.uid,
        // Many programs write mfrc522.STATUS_OK instead of MFRC522::STATUS_OK.
        ...Object.fromEntries(Object.entries(NAMES).flatMap(([name, values]) => Object.entries(values).map(([word, value]) => [`${name} ${word}`, () => value]))),
      },
    },
  },
  code: `struct MIFARE_Key { byte keyByte[6]; };
${Object.entries(NAMES).map(([name, values]) => `enum ${name} { ${Object.entries(values).map(([word, value]) => `${word} = ${value}`).join(', ')} };`).join('\n')}`,
  needs: ['SPI.h'],
};
