import type { Cable, Drive, Usb } from '@coff/board-link';
import { browserSerial, choosePort, link, UsbTransport, type SerialLike, type SerialPortLike } from '../link.ts';
import { listPorts, makerOf, portName, PortTransport, type Port } from '../ports.ts';
import { ask, installed } from '../shell.ts';

/** A port that a board can be behind. */
export interface Place {
  /** The same port has the same key. */
  key: string;
  name: string;
  usb: Usb | undefined;
  cable(): Cable;
}

/** The line to a board in the installed program. Another speed does not start the board again. */
export class PortCable extends PortTransport implements Cable {
  override setSpeed(speed: number): Promise<void> {
    return ask('serial_speed', { speed });
  }
}

const portPlace = (port: Port): Place => ({ key: port.path, name: portName(port), usb: port.usb ? { vid: port.vid, pid: port.pid } : undefined, cable: () => new PortCable(port.path) });

/** Browsers do not number their ports. */
const numbers = new WeakMap<SerialPortLike, number>();
let count = 0;
export function webPlace(serial: SerialLike, port: SerialPortLike): Place {
  if (!numbers.has(port)) numbers.set(port, ++count);
  const { usbVendorId, usbProductId } = port.getInfo?.() ?? {};
  const usb = usbVendorId === undefined ? undefined : { vid: usbVendorId, pid: usbProductId ?? 0 };
  return { key: `web ${numbers.get(port)}`, name: (usb && makerOf(usb)) || 'USB', usb, cable: () => new UsbTransport(serial, port) };
}

/** What this computer lets the program do with boards. */
export interface Around {
  /** Its ports. Undefined: a browser keeps the list to itself and lets the person choose. */
  ports?: () => Promise<Place[]>;
  /** Boards that show themselves as a drive. */
  drives?: () => Promise<Drive[]>;
  /** False: the board left before the computer was done with the file. */
  copy?: (path: string, data: Uint8Array) => Promise<boolean>;
  /** Lets go of a port that another part of the program uses. */
  free: () => Promise<void>;
  /** All waiting times are multiplied by this. */
  pace: number;
}

export const around = (): Around => ({
  ...(installed() && {
    ports: async () => (await listPorts()).map(portPlace),
    drives: () => ask<Drive[]>('board_drives'),
    copy: (path: string, data: Uint8Array) => ask<boolean>('board_copy', { path, bytes: Array.from(data) }),
  }),
  free: () => link.disconnect(),
  pace: 1,
});

/**
 * Which port is meant after the list has changed. Nobody has to choose, as long as it is clear.
 * `settled`: the person chose a port, or there has been an answer. Then no other board takes its place:
 * only what is new in the list can be the same board, because it came back or has another number now.
 */
export function meantPlace(ports: readonly Place[], before: readonly string[], now: Place | undefined, settled: boolean, sure: (place: Place) => boolean): Place | undefined {
  const there = now && ports.some((p) => p.key === now.key);
  if (there && (settled || sure(now))) return now;
  const from = ports.filter((p) => p.usb && (there || !settled || !before.includes(p.key)));
  return from.find(sure) ?? (there ? now : from[0]);
}

/** Lets the person choose a port in the list of the browser. */
export async function choosePlace(): Promise<Place | undefined> {
  const serial = browserSerial();
  return serial && webPlace(serial, await choosePort(serial));
}
