import { mode, printing, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';

/** A second serial line on two usual pins. The program itself times every bit, so it does nothing else meanwhile. */
class SoftwareSerial {
  private readonly receive: number;
  private readonly send: number;
  private baud = 0;

  constructor(receive: number, send: number) {
    this.receive = receive;
    this.send = send;
  }

  begin(m: Machine, baud: number): void {
    mode(m, this.receive, 'up');
    // The line rests at 1.
    mode(m, this.send, 'up');
    mode(m, this.send, 'out');
    this.baud = baud;
    if (m.world.chip.family === 'avr' && baud > 57600) m.world.note(`software serial ${this.send}`, `SoftwareSerial ${baud} hızında güvenilir çalışmaz. 9600 ya da 38400 kullan.`, `SoftwareSerial is not reliable at ${baud} baud. Use 9600 or 38400.`);
  }

  write(m: Machine, bytes: string): number {
    if (!this.baud) {
      m.world.note(`software serial begin ${this.send}`, 'SoftwareSerial için begin(9600); yazılmadığı için hiçbir şey gönderilmiyor.', 'Nothing is sent because begin(9600); is missing for SoftwareSerial.');
      return 0;
    }
    // Ten bits for each byte. Nobody listens to them here.
    m.time += (bytes.length * 1e7) / this.baud;
    return bytes.length;
  }
  end(): void {
    this.baud = 0;
  }
}

export const SOFTWARE_SERIAL: Library = {
  classes: {
    SoftwareSerial: {
      make: { '(uint8_t receivePin, uint8_t sendPin, bool inverse = false)': (_m: Machine, receive: number, send: number) => new SoftwareSerial(receive, send) },
      methods: {
        ...printing<SoftwareSerial>((m, s, bytes) => s.write(m, bytes)),
        'void begin(long baud)': (m: Machine, s: SoftwareSerial, baud: number) => s.begin(m, baud),
        'void end()': (_m: Machine, s: SoftwareSerial) => s.end(),
        'bool listen()': () => 1,
        'bool isListening()': () => 1,
        'bool stopListening()': () => 1,
        'bool overflow()': () => 0,
        'int available()': (m: Machine) => (takes(m, 1.5), 0),
        'int read()': (m: Machine) => (takes(m, 1.5), -1),
        'int peek()': () => -1,
        'String readString()': (m: Machine) => {
          // It waits a second for the first letter.
          m.wait = { until: m.time + 1e6, late: '' };
          return '';
        },
        'String readStringUntil(char end)': (m: Machine) => {
          m.wait = { until: m.time + 1e6, late: '' };
          return '';
        },
        'void setTimeout(unsigned long ms)': () => 0,
        'void flush()': () => 0,
      },
    },
  },
};
