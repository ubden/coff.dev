import { memory, mode, SERIAL_METHODS, SerialLine } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';

/** A second serial line on two usual pins. The program itself times every bit, so it does nothing else meanwhile. */
export class SoftwareSerial extends SerialLine {
  private readonly receive: number;
  private readonly send: number;

  constructor(receive: number, send: number) {
    super(-1, { rx: receive, tx: send });
    this.receive = receive;
    this.send = send;
  }

  protected override get name(): string {
    return 'SoftwareSerial';
  }

  override begin(m: Machine, baud: number): void {
    mode(m, this.receive, 'up');
    // The line rests at 1.
    mode(m, this.send, 'up');
    mode(m, this.send, 'out');
    super.begin(m, baud);
    this.listen(m);
    if (m.world.chip.family === 'avr' && baud > 57600) m.world.note(`software serial ${this.send}`, `SoftwareSerial ${baud} hızında güvenilir çalışmaz. 9600 ya da 38400 kullan.`, `SoftwareSerial is not reliable at ${baud} baud. Use 9600 or 38400.`);
  }

  /** Only one of them can listen at a time. */
  listen(m: Machine): number {
    const k = memory(m);
    const before = k.listening;
    if (before === this || !this.baud) return 0;
    if (before instanceof SoftwareSerial) before.deaf(m);
    k.listening = this;
    this.ear ??= m.world.bus.listen(this.receive, this.baud, this.room());
    return 1;
  }
  isListening(m: Machine): boolean {
    return memory(m).listening === this;
  }
  deaf(m: Machine): number {
    if (!this.isListening(m)) return 0;
    memory(m).listening = undefined;
    m.world.bus.leave(this.receive);
    this.ear = undefined;
    return 1;
  }

  override end(m: Machine): void {
    this.deaf(m);
    super.end(m);
  }

  protected override room(): number {
    return 64;
  }
  protected override ahead(): number {
    return 0;
  }

  /** Bytes came for which there was no room. */
  overflow(): boolean {
    const lost = !!this.ear?.lost;
    if (this.ear) this.ear.lost = 0;
    return lost;
  }
}

export const SOFTWARE_SERIAL: Library = {
  classes: {
    SoftwareSerial: {
      make: { '(uint8_t receivePin, uint8_t sendPin, bool inverse = false)': (_m: Machine, receive: number, send: number) => new SoftwareSerial(receive, send) },
      methods: {
        ...SERIAL_METHODS,
        'void begin(long baud)': (m: Machine, s: SoftwareSerial, baud: number) => s.begin(m, baud),
        'void end()': (m: Machine, s: SoftwareSerial) => s.end(m),
        'bool listen()': (m: Machine, s: SoftwareSerial) => s.listen(m),
        'bool isListening()': (m: Machine, s: SoftwareSerial) => Number(s.isListening(m)),
        'bool stopListening()': (m: Machine, s: SoftwareSerial) => s.deaf(m),
        'bool overflow()': (_m: Machine, s: SoftwareSerial) => Number(s.overflow()),
      },
    },
  },
};
