import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LineError, Link } from '../src/link.ts';
import { listPorts, portName, PortTransport, usualPort, type Port } from '../src/ports.ts';
import { ask, dressWindow, installed } from '../src/shell.ts';
import { newsIn, Updates } from '../src/update.ts';

/** Plays `src-tauri`: the test says what each command answers. */
class Shell {
  calls: { command: string; args: Record<string, unknown> }[] = [];
  answers: Record<string, (args: Record<string, unknown>) => unknown> = {};
  constructor() {
    vi.stubGlobal('__TAURI__', {
      core: {
        Channel: class {
          onmessage = (_: unknown) => undefined;
        },
        invoke: async (command: string, args: Record<string, unknown> = {}) => {
          this.calls.push({ command, args });
          return this.answers[command]?.(args);
        },
      },
    });
  }
  asked = (command: string) => this.calls.filter((c) => c.command === command);
}
type Line = { onmessage: (message: unknown) => void };

let shell: Shell;
const storage = new Map<string, string>();
beforeEach(() => {
  storage.clear();
  vi.useFakeTimers();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) });
  shell = new Shell();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a page in a browser', () => {
  it('has no shell, and never looks for updates', async () => {
    vi.stubGlobal('__TAURI__', undefined);
    expect(installed()).toBe(false);
    await expect(ask('about')).rejects.toThrow('browser');
    const updates = new Updates();
    await updates.start(() => undefined);
    await vi.advanceTimersByTimeAsync(9 * 3_600_000);
    expect(updates.state.about).toBeUndefined();
  });
});

describe('updates', () => {
  const about = (version: string, store = false) => () => ({ version, os: 'windows', store });
  const begin = async (version = '0.2.0', store = false) => {
    shell.answers.about = about(version, store);
    const updates = new Updates();
    const updated = vi.fn();
    await updates.start(updated);
    return { updates, updated };
  };

  it('come by themselves and wait for the person', async () => {
    shell.answers.update_check = () => ({ version: '0.3.0', notes: 'More boards' });
    shell.answers.update_fetch = ({ progress }) => (progress as Line).onmessage({ done: 5, total: 10 });
    const { updates } = await begin();
    expect(shell.asked('update_check')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shell.asked('update_check')[0]!.args).toEqual({ preview: true });
    expect(updates.state).toMatchObject({ step: 'ready', version: '0.3.0', notes: 'More boards' });
    expect(updates.waiting).toBe(true);
    expect(shell.asked('update_install')).toHaveLength(0);
    // It is here. Asking again would throw it away.
    await vi.advanceTimersByTimeAsync(9 * 3_600_000);
    expect(shell.asked('update_check')).toHaveLength(1);
  });

  it('put the work away before they install', async () => {
    const order: string[] = [];
    shell.answers.update_check = () => ({ version: '0.3.0', notes: '' });
    shell.answers.update_install = () => void order.push('install');
    const { updates } = await begin();
    await updates.check();
    await updates.install(() => void order.push('keep'), () => void order.push('forget'));
    expect(order).toEqual(['keep', 'install']);
  });

  it('look again every few hours', async () => {
    shell.answers.update_check = () => null;
    const { updates } = await begin();
    await vi.advanceTimersByTimeAsync(9 * 3_600_000);
    expect(shell.asked('update_check')).toHaveLength(3);
    expect(updates.state.step).toBe('newest');
    expect(updates.waiting).toBe(false);
  });

  it('say nothing without the internet, unless somebody asked', async () => {
    shell.answers.update_check = () => Promise.reject('offline');
    const { updates } = await begin();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(updates.state.step).toBe('idle');
    await updates.check();
    expect(updates.state.step).toBe('no-answer');
  });

  it('are only shown when the person does not want them to come by themselves', async () => {
    shell.answers.update_check = () => ({ version: '0.3.0', notes: '' });
    const { updates } = await begin();
    updates.wish({ auto: false });
    await vi.advanceTimersByTimeAsync(9 * 3_600_000);
    expect(shell.asked('update_check')).toHaveLength(0);
    await updates.check();
    expect(updates.state.step).toBe('found');
    expect(shell.asked('update_fetch')).toHaveLength(0);
    // Only the choice of the person is kept. Previews end by themselves with 1.0.0.
    expect(JSON.parse(storage.get('coff.update')!)).toEqual({ auto: false });
    await updates.fetch();
    expect(updates.state.step).toBe('ready');
  });

  it('can be tried again after a download that stopped', async () => {
    shell.answers.update_check = () => ({ version: '0.3.0', notes: '' });
    shell.answers.update_fetch = () => Promise.reject('line');
    const { updates } = await begin();
    await updates.check();
    expect(updates.state.step).toBe('no-file');
    shell.answers.update_fetch = () => undefined;
    await updates.check();
    expect(updates.state.step).toBe('ready');
    shell.answers.update_install = () => Promise.reject('disk');
    const forget = vi.fn();
    await updates.install(() => undefined, forget);
    expect(updates.state.step).toBe('not-installed');
    expect(forget).toHaveBeenCalledOnce();
    expect(updates.waiting).toBe(true);
  });

  it('do not install while the open project could not be put away', async () => {
    shell.answers.update_check = () => ({ version: '0.3.0', notes: '' });
    const { updates } = await begin();
    await updates.check();
    const full = () => {
      throw new Error('full');
    };
    await updates.install(full, () => undefined);
    expect(updates.state.step).toBe('not-kept');
    expect(shell.asked('update_install')).toHaveLength(0);
    // The installer is still here.
    await updates.install(() => undefined, () => undefined);
    expect(shell.asked('update_install')).toHaveLength(1);
    expect(shell.asked('update_check')).toHaveLength(1);
  });

  it('come from the other channel when the person changes it during a download', async () => {
    let arrived = () => undefined as void;
    shell.answers.update_check = ({ preview }) => (preview ? { version: '0.3.0-preview.1', notes: '' } : null);
    shell.answers.update_fetch = () => new Promise<void>((done) => (arrived = done));
    const { updates } = await begin();
    const all = updates.check();
    await vi.advanceTimersByTimeAsync(10);
    expect(updates.state.step).toBe('fetching');
    updates.wish({ preview: false });
    arrived();
    await all;
    expect(updates.state).toMatchObject({ step: 'newest', version: '' });
    expect(updates.waiting).toBe(false);
  });

  it('keep an installer that is here when only the switch for downloads moves', async () => {
    shell.answers.update_check = () => ({ version: '0.3.0', notes: '' });
    const { updates } = await begin();
    await updates.check();
    updates.wish({ auto: false });
    updates.wish({ auto: true });
    await vi.advanceTimersByTimeAsync(10);
    expect(updates.state.step).toBe('ready');
    expect(shell.asked('update_fetch')).toHaveLength(1);
  });

  it('say when the channel has no version', async () => {
    shell.answers.update_check = () => Promise.reject('empty');
    const { updates } = await begin();
    await updates.check();
    expect(updates.state.step).toBe('empty');
  });

  it('leave previews out for whoever has a finished version', async () => {
    const { updates } = await begin('1.0.0');
    expect(updates.state.wishes).toEqual({ auto: true, preview: false });
    expect((await begin('1.1.0-preview.2')).updates.state.wishes.preview).toBe(true);
  });

  it('are left to the Microsoft Store in its own version', async () => {
    const { updates } = await begin('0.2.0', true);
    await vi.advanceTimersByTimeAsync(9 * 3_600_000);
    await updates.check();
    expect(shell.asked('update_check')).toHaveLength(0);
  });

  it('are announced once', async () => {
    expect((await begin('0.2.0')).updated).not.toHaveBeenCalled();
    expect((await begin('0.3.0')).updated).toHaveBeenCalledWith('0.3.0');
    expect((await begin('0.3.0')).updated).not.toHaveBeenCalled();
  });
});

describe('news of a version', () => {
  const notes = '## Türkçe\r\n- **32 yeni kart**\r\n- Dokunmatik ekran\r\n\r\n## English\r\n- **32 new boards**\r\n- Touch screens\r\n';
  it('come in the language of the person', () => {
    expect(newsIn(notes, 'tr')).toEqual(['32 yeni kart', 'Dokunmatik ekran']);
    expect(newsIn(notes, 'en')).toEqual(['32 new boards', 'Touch screens']);
  });
  it('are shown as they are without such parts', () => expect(newsIn('# 0.3.0\n* One\n* Two', 'tr')).toEqual(['0.3.0', 'One', 'Two']));
});

describe('a board on a port of the computer', () => {
  const uno: Port = { path: 'COM5', name: 'Arduino Uno (COM5)', usb: true, vid: 0x2341, pid: 0x43 };
  const old: Port = { path: 'COM1', name: '', usb: false, vid: 0, pid: 0 };

  it('is called what it calls itself', () => {
    expect(portName(uno)).toBe('Arduino Uno (COM5)');
    expect(portName(old)).toBe('COM1');
    expect(portName({ path: '/dev/ttyACM0', name: 'Pico', usb: true, vid: 0x2e8a, pid: 5 })).toBe('Pico (ttyACM0)');
    expect(portName({ path: '/dev/ttyUSB0', name: '', usb: true, vid: 0x1a86, pid: 0x7523 })).toBe('CH340 (ttyUSB0)');
  });

  it('is chosen by itself, and stays chosen', async () => {
    shell.answers.serial_list = () => [old, uno];
    expect(await listPorts()).toEqual([old, uno]);
    expect(usualPort([old, uno], '')).toBe('COM5');
    expect(usualPort([old, uno], 'COM1')).toBe('COM1');
    expect(usualPort([old], '')).toBe('');
  });

  it('is heard, answered and let go', async () => {
    const link = new Link();
    await link.connect(new PortTransport('COM5'), 9600);
    const { path, speed, heard } = shell.asked('serial_open')[0]!.args as { path: string; speed: number; heard: Line };
    expect([path, speed]).toEqual(['COM5', 9600]);
    heard.onmessage(new TextEncoder().encode('Merhaba\r\n').buffer);
    await vi.advanceTimersByTimeAsync(3000);
    expect(link.board.text).toContain('Merhaba');
    link.send('on');
    // Before that, the link asked the board who it is.
    expect(shell.asked('serial_send').at(-1)!.args).toEqual({ words: 'on\n' });

    await link.setSpeed(115200);
    // The line at the old speed is over, and so is what it still says.
    heard.onmessage(new ArrayBuffer(0));
    expect(link.phase).toBe('waiting');
    const next = shell.asked('serial_open')[1]!.args as { speed: number; heard: Line };
    expect(next.speed).toBe(115200);
    next.heard.onmessage([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(link.phase).toBe('off');
    expect(link.trouble).toBe('gone');
  });

  it('says why it did not open', async () => {
    const trouble = async (answer: string) => {
      shell.answers.serial_open = () => Promise.reject(answer);
      return new PortTransport('COM5').open(() => undefined, () => undefined, 9600).catch((e: LineError) => e.why);
    };
    expect(await trouble('busy')).toBe('busy');
    expect(await trouble('rights')).toBe('rights');
  });
});

describe('the bar with the title', () => {
  it('goes along with the look, and a page in a browser has none', () => {
    const setTheme = vi.fn(async () => undefined);
    expect(() => dressWindow('dark')).not.toThrow();
    vi.stubGlobal('__TAURI__', { core: {}, window: { getCurrentWindow: () => ({ setTheme }) } });
    dressWindow('light');
    expect(setTheme).toHaveBeenCalledWith('light');
    vi.unstubAllGlobals();
    expect(() => dressWindow('light')).not.toThrow();
  });
});
