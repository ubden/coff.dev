import type { Signals, Usb } from '@coff/board-link';
import { LineError, type Transport } from './link.ts';
import { ask, channel } from './shell.ts';

/** A port of this computer, as the installed program lists it. */
export interface Port {
  path: string;
  name: string;
  usb: boolean;
  vid: number;
  pid: number;
}

export const listPorts = (): Promise<Port[]> => ask<Port[]>('serial_list');

/** Who made the USB side, for ports that do not say it themselves. */
const MAKERS: Readonly<Record<number, string>> = {
  0x0403: 'FTDI',
  0x0483: 'STMicroelectronics',
  0x10c4: 'CP210x',
  0x1a86: 'CH340',
  0x2341: 'Arduino',
  0x239a: 'Adafruit',
  0x2a03: 'Arduino',
  0x2e8a: 'Raspberry Pi',
  0x303a: 'Espressif',
};

/** The maker behind the numbers of a port, as far as they tell one. */
export const makerOf = ({ vid }: Usb): string => MAKERS[vid] ?? '';

/** `Arduino Uno (COM5)`. Windows puts the port into the name itself. */
export function portName({ path, name, vid }: Port): string {
  const short = path.replace(/^\/dev\//, '');
  const said = name.replace(`(${short})`, '').trim() || MAKERS[vid] || '';
  return said ? `${said} (${short})` : short;
}

/** The port that is meant when nobody chose one: the one from before, or the first board on USB. */
export const usualPort = (ports: readonly Port[], chosen: string): string => (ports.find((p) => p.path === chosen) ?? ports.find((p) => p.usb))?.path ?? '';

/** The same work as `UsbTransport`, done by the installed program. */
export class PortTransport implements Transport {
  private readonly path: string;
  private heard: (bytes: Uint8Array) => void = () => undefined;
  private gone: () => void = () => undefined;
  /** Counts how often the line was opened. An older one has nothing to say any more. */
  private turn = 0;

  constructor(path: string) {
    this.path = path;
  }

  async open(heard: (bytes: Uint8Array) => void, gone: () => void, speed: number): Promise<void> {
    [this.heard, this.gone] = [heard, gone];
    await this.begin(speed);
  }

  setSpeed(speed: number): Promise<void> {
    return this.begin(speed);
  }

  private async begin(speed: number): Promise<void> {
    const turn = ++this.turn;
    const line = channel<ArrayBuffer | number[]>((piece) => {
      if (turn !== this.turn) return;
      const bytes = new Uint8Array(piece);
      if (bytes.length) this.heard(bytes);
      else this.gone();
    });
    try {
      await ask('serial_open', { path: this.path, speed, heard: line });
    } catch (e) {
      throw new LineError(e === 'rights' ? 'rights' : 'busy');
    }
  }

  send(words: string): Promise<void> {
    return ask('serial_send', { words });
  }
  write(bytes: Uint8Array): Promise<void> {
    return ask('serial_write', { bytes: Array.from(bytes) });
  }
  setSignals({ dtr, rts }: Signals): Promise<void> {
    return ask('serial_signals', { dtr, rts });
  }

  async close(): Promise<void> {
    this.turn++;
    await ask('serial_close').catch(() => undefined);
  }
}
