import { SerialLine, takes } from '../core.ts';
import { DfPlayer, messageBytes, readMessage, SAYS } from '../devices/talk-player.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine, SerialPins } from '../machine.ts';

/** Kinds of news from the player, by the numbers of the library. */
const [TIME_OUT, WRONG, CARD_IN, CARD_OUT, CARD_ONLINE, FINISHED, ERROR, USB_IN, USB_OUT, USB_ONLINE, BOTH_ONLINE, ANSWER] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const SPEED = 9600;
/** Microseconds: how long it waits for the player after a new start, and the pause after that. */
const [STARTS, SETTLES] = [2e6, 2e5];
/** Microseconds between two commands when the player does not say that it got them. */
const PAUSE = 1e4;

/** Keeps the program here until `look` gives a value. */
function hold(m: Machine, look: () => unknown): unknown {
  const found = look();
  if (found !== undefined) return found;
  m.wait = { until: Infinity, each: 1000, test: look };
  return 0;
}

/** The player as a program sees it. */
class Player {
  private line: SerialLine | undefined;
  /** The player says when it got a command. */
  private acks = true;
  /** Moment up to which the program waits for that word. */
  private pending = 0;
  private timeout = 5e5;
  private type = TIME_OUT;
  private value = 0;
  private news = false;

  begin(m: Machine, line: SerialLine, acks: number, reset: number): unknown {
    Object.assign(this, { line, acks: !!acks, pending: 0, news: false });
    if (!reset) {
      this.type = CARD_ONLINE;
      return 1;
    }
    this.post(m, 0x0c, 0);
    const until = m.time + STARTS;
    let ready: number | undefined;
    return hold(m, () => {
      if (ready === undefined) {
        const came = this.available(m);
        if (!came && m.time < until) return undefined;
        if (!came) this.type = TIME_OUT;
        ready = m.time + SETTLES;
      }
      if (m.time < ready) return undefined;
      const online = [CARD_ONLINE, USB_ONLINE, BOTH_ONLINE].includes(this.type);
      this.news = false;
      if (!online) this.explain(m, line);
      return Number(online || !acks);
    });
  }

  /** Why nobody answers. */
  private explain(m: Machine, line: SerialLine): void {
    const note = (tr: string, en: string) => m.world.note('dfplayer', tr, en);
    if (!line.baud) return note('DFPlayer ile konuşulmuyor, çünkü seri hat başlatılmadı. myDFPlayer.begin satırından önce hattı 9600 ile başlat.', 'Nobody talks to the DFPlayer because the serial line was never started. Start it with 9600 before the line with myDFPlayer.begin.');
    if (Math.abs(line.baud / SPEED - 1) > 0.045) return note(`DFPlayer yalnız 9600 hızında konuşur, hat ise ${line.baud} hızında başlatıldı.`, `The DFPlayer only talks at 9600 baud, but the line was started with ${line.baud}.`);
    // The line keeps its pins to itself, but the person has to know which ones are meant.
    const { pins } = line as unknown as { pins?: SerialPins };
    if (!pins) return;
    const at = (pin: number, want: (d: DfPlayer) => string): boolean => m.world.bus.at(pin).some(({ device, pin: id }) => device instanceof DfPlayer && want(device) === id);
    const [sends, hears] = [at(pins.tx, (d) => d.rx), at(pins.rx, (d) => d.tx)];
    if (at(pins.tx, (d) => d.tx) || at(pins.rx, (d) => d.rx)) return note(`DFPlayer cevap vermiyor, çünkü RX ile TX yer değiştirmiş. Modülün TX pini kartın ${pins.rx} numaralı pinine, RX pini ${pins.tx} numaralı pinine gider.`, `The DFPlayer does not answer because RX and TX are swapped. Its TX goes to pin ${pins.rx} of the board, its RX to pin ${pins.tx}.`);
    if (!sends && !hears) return note(`Bu pinlerde elektriği olan bir DFPlayer yok. TX pini kartın ${pins.rx} numaralı pinine, RX pini ${pins.tx} numaralı pinine, VCC 5 V'a gider.`, `There is no DFPlayer with power at these pins. Its TX goes to pin ${pins.rx} of the board, its RX to pin ${pins.tx} and VCC to 5 V.`);
    if (!hears) return note(`DFPlayer'ın cevabı gelmiyor: TX pini kartın ${pins.rx} numaralı pinine bağlı olmalı.`, `The answer of the DFPlayer does not arrive: its TX belongs to pin ${pins.rx} of the board.`);
    if (!sends) return note(`DFPlayer komutları duymuyor: RX pini kartın ${pins.tx} numaralı pinine bağlı olmalı.`, `The DFPlayer does not hear the commands: its RX belongs to pin ${pins.tx} of the board.`);
  }

  private post(m: Machine, command: number, value: number): void {
    takes(m, 60, 2);
    this.line!.write(m, messageBytes({ command, asks: this.acks, value }));
    this.pending = this.acks ? m.time + this.timeout : 0;
  }

  /** Takes one message out of the line. False when there is none. */
  private take(m: Machine): boolean {
    const got = this.line && readMessage(this.line.inbox(m));
    if (!got) return false;
    if ('wrong' in got) return this.tell(WRONG, 0);
    const { command, value } = got;
    if (command === SAYS.got) this.pending = 0;
    else if (command === SAYS.error) {
      this.pending = 0;
      this.tell(ERROR, value);
    } else if (command === SAYS.finished || command === SAYS.finished - 1) this.tell(FINISHED, value);
    else if (command === SAYS.online) this.tell(value === 1 ? USB_ONLINE : value === 3 ? BOTH_ONLINE : CARD_ONLINE, value);
    else if (command === SAYS.cardIn) this.tell(value === 1 ? USB_IN : CARD_IN, value);
    else if (command === SAYS.cardOut) this.tell(value === 1 ? USB_OUT : CARD_OUT, value);
    else this.tell(ANSWER, value);
    return true;
  }
  private tell(type: number, value: number): true {
    Object.assign(this, { type, value, news: true });
    return true;
  }

  available(m: Machine): boolean {
    takes(m, 3, 1.5);
    while (!this.news && this.take(m));
    return this.news;
  }

  /** The program can send the next command. */
  private free(m: Machine): boolean {
    while (this.pending && this.take(m));
    if (m.time >= this.pending) this.pending = 0;
    return !this.pending;
  }

  command(m: Machine, command: number, value = 0): unknown {
    if (!this.line) return this.forgotten(m);
    let until: number | undefined;
    return hold(m, () => {
      if (until === undefined) {
        if (!this.free(m)) return undefined;
        this.post(m, command, value);
        until = m.time + (this.acks ? 0 : PAUSE);
      }
      return m.time >= until ? 0 : undefined;
    });
  }

  /** Asks for a number. -1 when no answer comes. */
  ask(m: Machine, command: number, value = 0): unknown {
    if (!this.line) return this.forgotten(m);
    let until: number | undefined;
    return hold(m, () => {
      if (until === undefined) {
        if (!this.free(m)) return undefined;
        this.news = false;
        this.post(m, command, value);
        until = m.time + this.timeout;
      }
      if (!this.available(m)) return m.time >= until ? -1 : undefined;
      this.news = false;
      return this.type === ANSWER ? this.value : -1;
    });
  }

  private forgotten(m: Machine): number {
    m.world.note('dfplayer begin', 'DFPlayer başlatılmadı: setup() içine myDFPlayer.begin(seri hattın adı); yaz.', 'The DFPlayer was never started: write myDFPlayer.begin(name of the serial line); into setup().');
    return -1;
  }

  kind(): number {
    this.news = false;
    return this.type;
  }
  number(): number {
    this.news = false;
    return this.value;
  }
  patience(ms: number): void {
    this.timeout = ms * 1000;
  }
}

/** Commands of the player: how a program writes them, and what goes over the line. */
const does = (command: number, value: (...v: number[]) => number = (v = 0) => v) => (m: Machine, p: Player, ...v: number[]) => p.command(m, command, value(...v));
const asks = (command: number) => (m: Machine, p: Player, v?: number) => p.ask(m, command, v);
const commands: Functions = {
  'void next()': does(0x01),
  'void previous()': does(0x02),
  'void play(int file = 1)': does(0x03),
  'void volumeUp()': does(0x04),
  'void volumeDown()': does(0x05),
  'void volume(uint8_t volume)': does(0x06),
  'void EQ(uint8_t sound)': does(0x07),
  'void loop(int file)': does(0x08),
  'void outputDevice(uint8_t device)': does(0x09),
  'void sleep()': does(0x0a),
  'void reset()': does(0x0c),
  'void start()': does(0x0d),
  'void pause()': does(0x0e),
  'void playFolder(uint8_t folder, uint8_t file)': does(0x0f, (folder = 0, file = 0) => folder * 256 + file),
  'void outputSetting(bool on, uint8_t gain)': does(0x10, (on = 0, gain = 0) => on * 256 + gain),
  'void enableLoopAll()': does(0x11, () => 1),
  'void disableLoopAll()': does(0x11, () => 0),
  'void playMp3Folder(int file)': does(0x12),
  'void advertise(int file)': does(0x13),
  'void playLargeFolder(uint8_t folder, uint16_t file)': does(0x14, (folder = 0, file = 0) => (folder & 15) * 4096 + (file & 0xfff)),
  'void stopAdvertise()': does(0x15),
  'void stop()': does(0x16),
  'void loopFolder(int folder)': does(0x17),
  'void randomAll()': does(0x18),
  'void enableLoop()': does(0x19, () => 0),
  'void disableLoop()': does(0x19, () => 1),
  'void enableDAC()': does(0x1a, () => 0),
  'void disableDAC()': does(0x1a, () => 1),
  'int readState()': asks(0x42),
  'int readVolume()': asks(0x43),
  'int readEQ()': asks(0x44),
  // The numbers after "device" are those of DFPLAYER_DEVICE_…: 1 is a USB stick, 2 a memory card.
  'int readFileCounts(uint8_t device = 2)': (m: Machine, p: Player, device: number) => p.ask(m, device === 1 ? 0x47 : 0x48),
  'int readCurrentFileNumber(uint8_t device = 2)': (m: Machine, p: Player, device: number) => p.ask(m, device === 1 ? 0x4b : 0x4c),
  'int readFileCountsInFolder(int folder)': asks(0x4e),
  'int readFolderCounts()': asks(0x4f),
};

export const PLAYER: Library = {
  constants: {
    ...Object.fromEntries(['TimeOut', 'WrongStack', 'DFPlayerCardInserted', 'DFPlayerCardRemoved', 'DFPlayerCardOnline', 'DFPlayerPlayFinished', 'DFPlayerError', 'DFPlayerUSBInserted', 'DFPlayerUSBRemoved', 'DFPlayerUSBOnline', 'DFPlayerCardUSBOnline', 'DFPlayerFeedBack'].map((name, i) => [name, i])),
    ...Object.fromEntries(['Busy', 'Sleeping', 'SerialWrongStack', 'CheckSumNotMatch', 'FileIndexOut', 'FileMismatch', 'Advertise'].map((name, i) => [name, i + 1])),
    ...Object.fromEntries(['NORMAL', 'POP', 'ROCK', 'JAZZ', 'CLASSIC', 'BASS'].map((name, i) => [`DFPLAYER_EQ_${name}`, i])),
    ...Object.fromEntries(['U_DISK', 'SD', 'AUX', 'SLEEP', 'FLASH'].map((name, i) => [`DFPLAYER_DEVICE_${name}`, i + 1])),
  },
  classes: {
    DFRobotDFPlayerMini: {
      make: { '()': () => new Player() },
      methods: {
        'bool begin(Stream stream, bool isACK = true, bool doReset = true)': (m: Machine, p: Player, line: SerialLine, acks: number, reset: number) => p.begin(m, line, acks, reset),
        'bool available()': (m: Machine, p: Player) => Number(p.available(m)),
        'uint8_t readType()': (_m: Machine, p: Player) => p.kind(),
        'uint16_t read()': (_m: Machine, p: Player) => p.number(),
        'void setTimeOut(unsigned long ms)': (_m: Machine, p: Player, ms: number) => p.patience(ms),
        ...commands,
      },
    },
  },
};
