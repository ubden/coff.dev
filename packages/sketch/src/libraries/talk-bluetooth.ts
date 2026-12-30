import { SERIAL_METHODS, SerialLine, takes } from '../core.ts';
import type { Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { Talk } from '../talk.ts';
import { background, forget } from './tools-help.ts';

/** Bytes that wait for the program at most. */
const ROOM = 512;
/** Numbers under which a program gets to know what happened. */
const EVENTS = { INIT: 0, OPEN: 26, CLOSE: 27, START: 28, DATA_IND: 30, WRITE: 33, SRV_OPEN: 34, SRV_STOP: 35 };

/** A serial line through the air that is built into the ESP32. A phone finds it by its name. */
class BluetoothLine extends SerialLine {
  private talk: Talk | undefined;
  private readonly box: number[] = [];
  private title = 'ESP32';
  private events: FnRef | undefined;
  private data: FnRef | undefined;
  private looks: number | undefined;
  private was = false;

  constructor() {
    super(-1);
  }

  open(m: Machine, name: string, calls: boolean): number {
    const { chip } = m.world;
    if (chip.family !== 'esp32') m.stop('BluetoothSerial yalnız ESP32 içindir. Bu kartta HC-05 modülünü ve SoftwareSerial kütüphanesini kullan.', 'BluetoothSerial is only for the ESP32. Use an HC-05 module and the library SoftwareSerial on this board.');
    if (chip.model !== 'esp32') m.stop(`Bu karttaki ${chip.model.toUpperCase()} çipinde klasik Bluetooth yok, yalnız Bluetooth LE var ya da hiç yok. BluetoothSerial yalnız ilk ESP32'de çalışır.`, `The chip ${chip.model.toUpperCase()} on this board has no classic Bluetooth, only Bluetooth LE or none at all. BluetoothSerial only works on the first ESP32.`);
    if (calls) m.world.note('bluetooth master', 'Burada ESP32 başka bir cihazı arayamaz, yalnız telefonun bağlanmasını bekler.', 'Here the ESP32 cannot call another device, it only waits for a phone.');
    takes(m, 0, 2e5);
    if (this.talk) this.shut(m);
    this.title = name || 'ESP32';
    this.talk = new Talk(
      () => this.title,
      (bytes) => {
        for (const c of bytes) if (this.box.length < ROOM) this.box.push(c.charCodeAt(0));
      },
    );
    m.world.talks.push(this.talk);
    this.baud = 115200;
    this.watch(m);
    // Looking for events may end this step with a wait. The program still gets to know that all went well.
    if (m.wait) m.wait.late = 1;
    return 1;
  }

  shut(m: Machine): void {
    const i = m.world.talks.indexOf(this.talk!);
    if (i >= 0) m.world.talks.splice(i, 1);
    this.talk = undefined;
    this.baud = 0;
    forget(m, this.looks);
    this.looks = undefined;
  }

  get joined(): boolean {
    return !!this.talk?.on;
  }
  hangUp = (): void => this.talk?.connect(false);

  /** Functions of the program that want to know when somebody comes or goes, or when data is there. */
  tellEvents(m: Machine, run: FnRef): number {
    this.events = run;
    this.watch(m);
    return 0;
  }
  tellData(m: Machine, run: FnRef): void {
    this.data = run;
    this.watch(m);
  }
  private watch(m: Machine): void {
    if (!this.talk || (!this.events && !this.data) || this.looks !== undefined) return;
    this.was = false;
    this.looks = background(m, () => this.look(m));
  }
  private look(m: Machine): void {
    if (this.joined !== this.was) {
      this.was = this.joined;
      if (this.events) m.call(this.events, this.was ? EVENTS.SRV_OPEN : EVENTS.CLOSE, 0);
    }
    if (this.data && this.box.length) {
      const bytes = this.box.splice(0);
      m.call(this.data, new Ref(bytes, 0), bytes.length);
    }
  }

  override write(m: Machine, bytes: string): number {
    takes(m, 0, 20);
    if (!this.talk) {
      m.world.note('bluetooth begin', 'Bluetooth başlatılmadı: setup() içine SerialBT.begin("ESP32"); yaz.', 'Bluetooth was never started: write SerialBT.begin("ESP32"); into setup().');
      return 0;
    }
    if (!this.joined) return 0;
    this.talk.tell(bytes);
    return bytes.length;
  }
  override inbox(): number[] {
    return this.box;
  }
  override flush(): void {}
}

/** `BluetoothSerial`: classic Bluetooth of the ESP32. */
export const BLUETOOTH: Library = {
  constants: Object.fromEntries(Object.entries(EVENTS).map(([name, n]) => [`ESP_SPP_${name}_EVT`, n])),
  // What comes with an event is left out, so a program can only use its number.
  code: 'typedef int esp_spp_cb_event_t;\nstruct esp_spp_cb_param_t { int status; };',
  classes: {
    BluetoothSerial: {
      make: { '()': () => new BluetoothLine() },
      methods: {
        ...SERIAL_METHODS,
        'bool begin()': (m: Machine, s: BluetoothLine) => s.open(m, '', false),
        'bool begin(text name, bool isMaster = false, bool disableBLE = false)': (m: Machine, s: BluetoothLine, name: string, master: number) => s.open(m, name, !!master),
        'void end()': (m: Machine, s: BluetoothLine) => s.shut(m),
        'bool hasClient()': (_m: Machine, s: BluetoothLine) => Number(s.joined),
        'bool connected(int timeout = 0)': (_m: Machine, s: BluetoothLine) => Number(s.joined),
        'bool isReady(bool checkMaster = false, int timeout = 0)': (_m: Machine, s: BluetoothLine) => Number(s.baud > 0),
        'bool disconnect()': (_m: Machine, s: BluetoothLine) => (s.hangUp(), 1),
        'int register_callback(function run)': (m: Machine, s: BluetoothLine, run: FnRef) => s.tellEvents(m, run),
        'void onData(function run)': (m: Machine, s: BluetoothLine, run: FnRef) => s.tellData(m, run),
        // The phone on this desk does not ask for a number, and there is nothing to forget.
        'bool setPin(text pin)': () => 1,
        'bool setPin(text pin, uint8_t length)': () => 1,
        'void enableSSP()': () => 0,
        'void enableSSP(bool input, bool output)': () => 0,
        'void disableSSP()': () => 0,
        'void deleteAllBondedDevices()': () => 0,
      },
    },
  },
};
