import { emptyProject, readProject, record, startHistory, undo, writeProject, type Project } from '@coff/project';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canFollow, chooseFile, chooseNew, Follower, pageFile, plain, whoWins, type Followed, type Table } from '../src/assistant/follow.ts';

describe('who wins', () => {
  it('follows from what both were before', () => {
    expect(whoWins('a', 'a', 'a')).toBe('rest');
    expect(whoWins('a', 'b', 'a')).toBe('write');
    expect(whoWins('a', 'a', 'b')).toBe('take');
    expect(whoWins('a', 'b', 'b')).toBe('agree');
    expect(whoWins('a', 'b', 'c')).toBe('ask');
    for (const desk of ['a', 'b']) expect(whoWins('a', desk, undefined)).toBe('wait');
  });
});

const named = (name: string): Project => ({ ...emptyProject(name), items: [{ uid: 'uno', item: 'arduino/uno-r3', at: [0, 0], rot: 0 }] });
const words = (name: string): string => writeProject(named(name));

/** A file that a test writes into as another program would. */
class Disk implements Followed {
  name = 'lamp.coff';
  text: string | undefined;
  private told: string | undefined;
  written: string[] = [];
  constructor(text: string) {
    this.text = text;
  }
  read = async () => {
    if (this.text === undefined) throw new Error('gone');
    if (this.text === this.told) return undefined;
    return (this.told = this.text);
  };
  write = async (text: string) => {
    this.written.push(text);
    this.text = text;
  };
}

class Desk implements Table {
  history = startHistory(emptyProject('something else'));
  number = 0;
  id = () => String(this.number);
  project = () => this.history.now;
  load = async (text: string) => readProject(text);
  open = async (project: Project) => {
    this.number++;
    this.history = startHistory(project);
  };
  put = (project: Project) => void (this.history = record(this.history, project));
  undo = () => void (this.history = undo(this.history));
}

describe('a followed file', () => {
  let [desk, disk, follow, at] = [new Desk(), new Disk(''), null as unknown as Follower, 0];
  /** So many looks, half a second apart. */
  const looks = async (n = 1) => {
    for (; n > 0; n--) await follow.look((at += 500));
  };
  beforeEach(async () => {
    vi.useFakeTimers();
    [desk, disk, at] = [new Desk(), new Disk(words('first')), 0];
    follow = new Follower(desk);
    expect(await follow.open(disk)).toBe(true);
  });
  afterEach(() => {
    follow.stop();
    vi.useRealTimers();
  });

  it('is opened, and left alone while nobody changes anything', async () => {
    expect(desk.project().name).toBe('first');
    expect(follow.now).toEqual({ name: 'lamp.coff', state: 'calm', taken: 0 });
    await looks(5);
    expect(disk.written).toEqual([]);
    expect(desk.history.past).toEqual([]);
  });

  it('gets what was changed on the desk, once the hands rest', async () => {
    desk.put(named('mine'));
    await looks();
    expect(disk.written).toEqual([]);
    desk.put(named('mine, longer'));
    await looks();
    expect(disk.written).toEqual([]);
    await looks();
    expect(disk.written).toEqual([words('mine, longer')]);
    await looks(3);
    expect(disk.written).toHaveLength(1);
  });

  it('gets it in between when the hands never rest', async () => {
    for (let i = 0; i < 9; i++) {
      desk.put(named(`word ${i}`));
      await looks();
    }
    expect(disk.written.length).toBeGreaterThan(0);
    expect(desk.project().name).toBe('word 8');
  });

  it('changes the desk in one undo step when another program writes it', async () => {
    disk.text = words('theirs');
    await looks();
    expect(desk.project().name).toBe('theirs');
    expect(follow.now).toMatchObject({ state: 'calm', taken: 1 });
    expect(desk.history.past).toHaveLength(1);
    // Taking it back is a change on the desk like any other.
    desk.undo();
    await looks(2);
    expect(plain(disk.text!)).toBe(words('first'));
  });

  it('does not mind another way to write the same', async () => {
    disk.text = `\uFEFF${JSON.stringify(named('first'))}`;
    await looks(2);
    expect(follow.now).toMatchObject({ state: 'calm', taken: 0 });
    expect(desk.history.past).toEqual([]);
    expect(disk.written).toEqual([]);
  });

  it('waits for a file that is only half written', async () => {
    const whole = words('theirs');
    disk.text = whole.slice(0, 40);
    await looks(2);
    expect(desk.project().name).toBe('first');
    expect(follow.now!.state).toBe('calm');
    // Nothing goes over it meanwhile.
    desk.put(named('mine'));
    await looks(3);
    expect(disk.written).toEqual([]);
    desk.undo();
    disk.text = whole;
    await looks();
    expect(desk.project().name).toBe('theirs');
  });

  it('says so when it stays broken, or away, and goes on when it is back', async () => {
    disk.text = '{';
    await looks(8);
    expect(follow.now!.state).toBe('broken');
    disk.text = undefined;
    await looks(8);
    expect(follow.now!.state).toBe('gone');
    disk.text = words('theirs');
    await looks();
    expect(desk.project().name).toBe('theirs');
    expect(follow.now!.state).toBe('calm');
    expect(disk.written).toEqual([]);
  });

  it('says so when its parts cannot be loaded, touches nothing, and goes on once they can', async () => {
    const load = desk.load;
    desk.load = () => Promise.reject(new TypeError('no such part'));
    disk.text = words('second');
    await looks(2);
    expect(follow.now).toMatchObject({ state: 'broken', taken: 0 });
    expect(desk.project().name).toBe('first');
    expect(disk.written).toEqual([]);
    desk.load = load;
    await looks();
    expect(follow.now).toMatchObject({ state: 'calm', taken: 1 });
    expect(desk.project().name).toBe('second');

    // The same while both have changed.
    desk.put(named('mine'));
    disk.text = words('third');
    await looks();
    expect(follow.now!.state).toBe('both');
    desk.load = () => Promise.reject(new TypeError('no such part'));
    await follow.takeFile();
    await follow.keepDesk();
    expect([desk.project().name, disk.text]).toEqual(['mine', words('third')]);
    desk.load = load;
    await looks();
    expect(follow.now!.state).toBe('both');
    await follow.keepDesk();
    expect(disk.text).toBe(words('mine'));
  });

  it('loses nothing when both changed: the desk stays, and the person takes the file', async () => {
    desk.put(named('mine'));
    disk.text = words('theirs');
    await looks(4);
    expect(follow.now!.state).toBe('both');
    expect(desk.project().name).toBe('mine');
    expect(plain(disk.text)).toBe(words('theirs'));
    // Both go on. It is still for the person to decide.
    desk.put(named('mine 2'));
    disk.text = words('theirs 2');
    await looks(2);
    expect(follow.now!.state).toBe('both');
    await follow.takeFile();
    expect(desk.project().name).toBe('theirs 2');
    expect(follow.now!.state).toBe('calm');
    desk.undo();
    expect(desk.project().name).toBe('mine 2');
  });

  it('loses nothing when both changed: the person keeps the desk', async () => {
    desk.put(named('mine'));
    disk.text = words('theirs');
    await looks();
    await follow.keepDesk();
    expect(plain(disk.text)).toBe(words('mine'));
    expect(desk.project().name).toBe('mine');
    expect(follow.now!.state).toBe('calm');
    desk.undo();
    expect(desk.project().name).toBe('theirs');
  });

  it('asks when the person did something while the parts were on their way', async () => {
    desk.load = async (text) => {
      desk.put(named('mine'));
      return readProject(text);
    };
    disk.text = words('theirs');
    await looks();
    expect(desk.project().name).toBe('mine');
    await looks();
    expect(follow.now!.state).toBe('both');
  });

  it('is left alone when another project comes onto the desk', async () => {
    await desk.open(named('another'));
    await looks(3);
    expect(follow.now).toBeNull();
    expect(plain(disk.text!)).toBe(words('first'));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('says when it cannot be written, and tries again', async () => {
    const { write } = disk;
    disk.write = () => Promise.reject(new Error('locked'));
    desk.put(named('mine'));
    await looks(3);
    expect(follow.now!.state).toBe('unwritten');
    disk.write = write;
    // It does not knock on a closed door twice a second.
    await looks();
    expect(follow.now!.state).toBe('unwritten');
    await looks(12);
    expect(follow.now!.state).toBe('calm');
    expect(plain(disk.text!)).toBe(words('mine'));
  });

  it('is not opened when it is no circuit', async () => {
    const before = desk.project();
    expect(await follow.open(new Disk('hello'))).toBe(false);
    expect(desk.project()).toBe(before);
    expect(follow.now!.name).toBe('lamp.coff');
  });

  it('looks by itself about twice a second', async () => {
    disk.text = words('theirs');
    await vi.advanceTimersByTimeAsync(700);
    expect(desk.project().name).toBe('theirs');
  });
});

describe('where files come from', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is the dialog of the installed program, whose window reads and writes', async () => {
    const files: Record<string, { text: string; stamp: string }> = { '\\\\?\\C:\\work\\lamp.coff': { text: 'one', stamp: '1' } };
    const calls: string[] = [];
    vi.stubGlobal('__TAURI__', {
      core: {
        invoke: async (command: string, { path = '', stamp = '', text = '', name = '' }: Record<string, string> = {}) => {
          calls.push(command);
          if (command === 'follow_open') return '\\\\?\\C:\\work\\lamp.coff';
          if (command === 'follow_new') return name === 'none.coff' ? null : ((files[`/home/me/${name}`] = { text, stamp: 'n' }), `/home/me/${name}`);
          if (command === 'follow_read') return files[path]!.stamp === stamp ? null : files[path];
          files[path] = { text, stamp: `${stamp}+` };
        },
      },
    });
    expect(canFollow()).toBe(true);
    const file = (await chooseFile())!;
    expect(file).toMatchObject({ name: 'lamp.coff', path: 'C:\\work\\lamp.coff' });
    expect(await file.read()).toBe('one');
    expect(await file.read()).toBeUndefined();
    await file.write('two');
    expect(await file.read()).toBe('two');
    expect(await chooseNew('none.coff', 'x')).toBeNull();
    const made = (await chooseNew('new.coff', 'three'))!;
    expect(made.path).toBe('/home/me/new.coff');
    expect(await made.read()).toBe('three');
  });

  it('is the picker of a browser that has one', async () => {
    expect(canFollow()).toBe(false);
    let [text, changed] = ['one', 1];
    const handle = {
      name: 'lamp.coff',
      getFile: async () => ({ lastModified: changed, size: text.length, text: async () => text }),
      createWritable: async () => ({ write: async (t: string) => void ([text, changed] = [t, changed + 1]), close: async () => undefined }),
      requestPermission: vi.fn(async () => 'granted'),
    };
    vi.stubGlobal('showOpenFilePicker', async () => [handle]);
    vi.stubGlobal('showSaveFilePicker', async () => {
      throw Object.assign(new Error('closed'), { name: 'AbortError' });
    });
    expect(canFollow()).toBe(true);
    const file = (await chooseFile())!;
    expect(handle.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
    expect(await file.read()).toBe('one');
    expect(await file.read()).toBeUndefined();
    await file.write('two!');
    expect(await file.read()).toBe('two!');
    expect(await chooseNew('new.coff', 'x')).toBeNull();
    handle.requestPermission.mockResolvedValue('denied');
    expect(await chooseFile()).toBeNull();
    expect(pageFile(handle as unknown as FileSystemFileHandle).path).toBeUndefined();
  });
});
