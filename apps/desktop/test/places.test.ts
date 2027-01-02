import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { around, choosePlace, meantPlace, webPlace, type Place } from '../src/board/places.ts';
import type { SerialPortLike } from '../src/link.ts';
import { LOAD } from '../src/texts-load.ts';

type Heard = { onmessage: (message: unknown) => void };
/** What the installed program was asked, in this order. */
let asked: [string, Record<string, unknown>][];
let answers: Record<string, (args: Record<string, unknown>) => unknown>;

beforeEach(() => {
  [asked, answers] = [[], {}];
});
afterEach(() => void vi.unstubAllGlobals());

describe('the ways to a board in the installed program', () => {
  beforeEach(() => {
    vi.stubGlobal('__TAURI__', {
      core: {
        Channel: class {
          onmessage = (_: unknown) => undefined;
        },
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          asked.push([command, args]);
          return answers[command]?.(args);
        },
      },
    });
  });

  it('are the ports of the computer, and the line stays open at another speed', async () => {
    answers['serial_list'] = () => [
      { path: 'COM1', name: '', usb: false, vid: 0, pid: 0 },
      { path: 'COM5', name: 'Arduino Uno (COM5)', usb: true, vid: 0x2341, pid: 0x43 },
    ];
    const places = (await around().ports!()) as [Place, Place];
    expect(places.map((p) => [p.key, p.name, p.usb])).toEqual([['COM1', 'COM1', undefined], ['COM5', 'Arduino Uno (COM5)', { vid: 0x2341, pid: 0x43 }]]);
    const cable = places[1].cable();
    const got: number[] = [];
    let gone = 0;
    await cable.open((b) => void got.push(...b), () => void gone++, 115200);
    const { path, heard } = asked.at(-1)![1] as { path: string; heard: Heard };
    expect(path).toBe('COM5');
    asked = [];
    await cable.write(Uint8Array.of(0, 0x30, 0xff));
    await cable.setSignals({ dtr: false });
    await cable.setSpeed(57600);
    expect(asked).toEqual([['serial_write', { bytes: [0, 0x30, 0xff] }], ['serial_signals', { dtr: false, rts: undefined }], ['serial_speed', { speed: 57600 }]]);
    heard.onmessage(Uint8Array.of(0x14, 0x10).buffer);
    expect(got).toEqual([0x14, 0x10]);
    // An empty piece is how the line says that the cable is out.
    heard.onmessage([]);
    expect(gone).toBe(1);
  });

  it('are also the drives of boards, and a file goes only where the program found one', async () => {
    answers['board_drives'] = () => [{ path: 'E:\\', info: 'Board-ID: RPI-RP2' }];
    answers['board_copy'] = () => false;
    const { drives, copy } = around();
    expect(await drives!()).toEqual([{ path: 'E:\\', info: 'Board-ID: RPI-RP2' }]);
    expect(await copy!('E:\\', Uint8Array.of(85, 70, 50))).toBe(false);
    expect(asked.at(-1)).toEqual(['board_copy', { path: 'E:\\', bytes: [85, 70, 50] }]);
  });
});

describe('the ways to a board in a browser', () => {
  /** Plays a port of the browser. */
  class Port implements SerialPortLike {
    readable: ReadableStream<Uint8Array> | null = null;
    writable: WritableStream<Uint8Array> | null = null;
    did: unknown[] = [];
    /** The board does not take what is sent to it. */
    full = false;
    numbers: { usbVendorId?: number; usbProductId?: number };
    constructor(numbers: { usbVendorId?: number; usbProductId?: number } = {}) {
      this.numbers = numbers;
    }
    getInfo() {
      return this.numbers;
    }
    async open({ baudRate }: { baudRate: number }) {
      this.did.push(baudRate);
      this.readable = new ReadableStream();
      // The browser gives up a write only when the stream is aborted.
      const write = (b: Uint8Array, { signal }: WritableStreamDefaultController) => (this.full ? new Promise<void>((_, fail) => signal.addEventListener('abort', () => fail(new Error('aborted')))) : void this.did.push([...b]));
      this.writable = new WritableStream({ write });
    }
    async setSignals(signals: object) {
      this.did.push(signals);
    }
    async close() {
      if (this.readable?.locked || this.writable?.locked) throw new Error('still in use');
      this.did.push('closed');
    }
  }

  it('have no list and no drives, because a page does not see them', () => {
    const { ports, drives, copy } = around();
    expect([ports, drives, copy]).toEqual([undefined, undefined, undefined]);
  });

  it('are what the person chose, and the same port keeps its name', async () => {
    const port = new Port({ usbVendorId: 0x2e8a, usbProductId: 5 });
    vi.stubGlobal('navigator', { serial: { requestPort: async () => port } });
    const [one, two] = [await choosePlace(), await choosePlace()];
    expect(one).toMatchObject({ key: two!.key, usb: { vid: 0x2e8a, pid: 5 } });
    expect(webPlace({ requestPort: async () => port }, new Port())).toMatchObject({ name: 'USB', usb: undefined });
    vi.stubGlobal('navigator', { serial: { requestPort: () => Promise.reject(new DOMException('', 'NotFoundError')) } });
    await expect(choosePlace()).rejects.toMatchObject({ why: 'cancelled' });
    vi.stubGlobal('navigator', {});
    expect(await choosePlace()).toBeUndefined();
  });

  it('are opened again for another speed, and a board gets its bytes unchanged', async () => {
    const port = new Port();
    const cable = webPlace({ requestPort: () => Promise.reject(new Error('it was chosen already')) }, port).cable();
    await cable.open(() => undefined, () => undefined, 115200);
    await cable.setSignals({ dtr: false, rts: true });
    await cable.write(Uint8Array.of(0xc0, 0, 0xc0));
    await cable.setSpeed(460800);
    await cable.close();
    // After a line was let go, the same port can be opened once more.
    await cable.open(() => undefined, () => undefined, 9600);
    await cable.close();
    expect(port.did.filter((d) => typeof d !== 'object' || Array.isArray(d))).toEqual([115200, [0xc0, 0, 0xc0], 'closed', 460800, 'closed', 9600, 'closed']);
    expect(port.did).toContainEqual({ dataTerminalReady: false, requestToSend: true });
  });

  it('are free again when the board did not take what was sent', async () => {
    const port = new Port();
    port.full = true;
    const cable = webPlace({ requestPort: async () => port }, port).cable();
    await cable.open(() => undefined, () => undefined, 115200);
    const sent = cable.write(Uint8Array.of(1)).then(() => 'sent', () => 'given up');
    await cable.close();
    expect([await sent, port.did.at(-1)]).toEqual(['given up', 'closed']);
  });
});

describe('which port is meant', () => {
  const port = (key: string, vid?: number): Place => ({ key, name: key, usb: vid === undefined ? undefined : { vid, pid: 1 }, cable: () => undefined as never });
  const [old, clone, uno, other] = [port('COM1'), port('COM5', 0x1a86), port('COM7', 0x2341), port('COM9', 0x2341)] as const;
  const sure = (p: Place) => p.usb?.vid === 0x2341;
  const meant = (ports: Place[], before: string[], now: Place | undefined, settled: boolean) => meantPlace(ports, before, now, settled, sure)?.key;

  it('is the one that says it is the board, or else the first on USB', () => {
    expect(meant([old, clone, uno], [], undefined, false)).toBe('COM7');
    expect(meant([old, clone], [], undefined, false)).toBe('COM5');
    expect(meant([old], [], undefined, false)).toBeUndefined();
    // Now the person says which board it is, or plugs it in.
    expect(meant([old, clone, uno], ['COM1', 'COM5'], clone, false)).toBe('COM7');
  });
  it('is never another board that was there all the time', () => {
    expect(meant([old, clone, uno, other], [], clone, true)).toBe('COM5');
    expect(meant([uno], ['COM7', 'COM9'], other, true)).toBeUndefined();
    // The cable is in again, or the board came back with another number.
    expect(meant([uno, other], ['COM7'], undefined, true)).toBe('COM9');
    expect(meant([uno, port('COM12', 0x2341)], ['COM7'], undefined, true)).toBe('COM12');
  });
});

it('every sentence of the window is there in both languages, and no two of them are mixed up', () => {
  const look = (words: unknown, path: string): void => {
    if (typeof words !== 'object' || words === null) return;
    const { tr, en } = words as { tr?: unknown; en?: unknown };
    if (typeof tr === 'string' || typeof en === 'string') {
      expect([typeof tr, typeof en], path).toEqual(['string', 'string']);
      expect(`${String(tr)}${String(en)}`, path).not.toMatch(/[—!]/);
      // What is put in has the same places in both.
      expect(String(tr).split('{}').length, path).toBe(String(en).split('{}').length);
      expect(String(en), path).not.toMatch(/[çğışöüİ]/);
    } else for (const [key, value] of Object.entries(words)) look(value, `${path}.${key}`);
  };
  look(LOAD, 'LOAD');
});
