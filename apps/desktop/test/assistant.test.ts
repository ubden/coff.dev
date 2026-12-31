import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keys, type Sealed, type Vault } from '../src/assistant/keys.ts';
import { fits, hashOf, isOpen, Lock } from '../src/assistant/lock.ts';
import { cleanAddress, inCloud, isHere, leaves, readSettings, Settings, settings, USUAL, waySettings, type Service } from '../src/assistant/settings.ts';

const storage = new Map<string, string>();
const shelf = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', shelf);
  settings.change(USUAL);
  storage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe('the settings', () => {
  it('are off until somebody switches them on, and stay as they were left', () => {
    const first = new Settings();
    expect(first.now).toEqual(USUAL);
    expect(first.now.on).toBe(false);
    first.change({ on: true, service: 'local' });
    first.set('model', 'local', 'small');
    expect(new Settings().now).toMatchObject({ on: true, service: 'local', model: { local: 'small', claude: '' } });
  });

  it('work without any storage', () => {
    const fail = () => {
      throw new Error('off');
    };
    vi.stubGlobal('localStorage', { getItem: fail, setItem: fail, removeItem: fail });
    const now = new Settings();
    now.change({ role: 'teach' });
    expect(now.now.role).toBe('teach');
  });

  it('become the usual ones where something strange is stored', () => {
    expect(readSettings('x')).toEqual(USUAL);
    expect(readSettings({ on: 'yes', service: 'mine', effort: 7, role: null, model: { claude: 3 }, address: { local: 'javascript:alert(1)', claude: 'https://somewhere.example' } })).toEqual(USUAL);
  });

  it('take an address the way people write it', () => {
    expect(cleanAddress('localhost:11434')).toBe('http://localhost:11434/v1');
    expect(cleanAddress(' http://192.168.1.20:1234/v1/ ')).toBe('http://192.168.1.20:1234/v1');
    expect(cleanAddress('192.168.1.20:1234')).toBe('http://192.168.1.20:1234/v1');
    expect(cleanAddress('models.example.org/openai/v1/chat/completions')).toBe('https://models.example.org/openai/v1');
    expect(cleanAddress('https://models.example.org/v1/models')).toBe('https://models.example.org/v1');
    for (const wrong of ['', '  ', 'on my computer', 'ftp://a.example', 'https://me:secret@a.example', 'http://']) expect(cleanAddress(wrong), wrong).toBeUndefined();
  });

  it('keep a service that fits to the way', () => {
    const picked = (way: 'key' | 'local' | 'program', service: Service) => ({ ...USUAL, service, ...waySettings(way, { ...USUAL, service }) });
    expect(picked('local', 'claude').service).toBe('local');
    expect(picked('local', 'other').service).toBe('other');
    expect(picked('key', 'openai').service).toBe('openai');
    expect(picked('key', 'other').service).toBe('claude');
    expect(picked('program', 'openai')).toMatchObject({ way: 'program', service: 'openai' });
  });

  it('know when something goes to another computer', () => {
    expect(leaves(USUAL)).toBe(true);
    expect(leaves({ ...USUAL, way: 'program' })).toBe(false);
    const local = { ...USUAL, way: 'local', service: 'local' } as const;
    expect(leaves(local)).toBe(false);
    expect(leaves({ ...local, address: { ...USUAL.address, local: 'http://192.168.1.20:1234/v1' } })).toBe(true);
    // Ollama answers at the same address for models that run on its own servers.
    expect(leaves({ ...local, model: { ...USUAL.model, local: 'gemma4:cloud' } })).toBe(true);
    for (const model of ['kimi-k2.7-code:cloud', 'gpt-oss:120b-cloud']) expect(inCloud(model), model).toBe(true);
    for (const model of ['', 'gemma4:8b', 'cloud-model:8b', 'my-cloudy']) expect(inCloud(model), model).toBe(false);
    for (const far of ['http://localhost.example.org/v1', 'https://127.0.0.1.example.org/v1', 'https://localhost@example.org/v1']) expect(isHere(far), far).toBe(false);
    for (const near of ['http://localhost', 'http://localhost:1234/v1', 'http://127.0.0.1:5303/v1', 'http://[::1]:8080/v1']) expect(isHere(near), near).toBe(true);
  });
});

describe('the lock', () => {
  it('opens only with its password, and keeps no word of it', async () => {
    settings.change({ on: true });
    const lock = new Lock();
    expect(isOpen(settings.now, lock.now)).toBe(true);
    expect(await lock.close('öğretmen 12')).toBe(true);
    expect(lock.now).toBe('password');
    expect(settings.now.on).toBe(false);
    settings.change({ on: true });
    expect(isOpen(settings.now, lock.now)).toBe(false);
    expect([...storage.values()].join()).not.toMatch(/ö?ğretmen/);

    // The next start knows it too.
    const later = new Lock();
    expect(later.now).toBe('password');
    expect(await later.open('ogretmen 12')).toBe(false);
    expect(later.now).toBe('password');
    // The same letters, put together out of parts as a Mac may write them.
    expect(await later.open('öğretmen 12'.normalize('NFD'))).toBe(true);
    expect(later.now).toBeNull();
    expect(new Lock().now).toBeNull();
  });

  it('has another salt each time', async () => {
    const [a, b] = [await hashOf('same words', 1000), await hashOf('same words', 1000)];
    expect(a.hash).not.toBe(b.hash);
    expect(await fits('same words', a)).toBe(true);
    expect(await fits('same word', a)).toBe(false);
  });

  it('stays closed when its text is damaged', async () => {
    storage.set('coff.assistant.lock', '{"salt":');
    const lock = new Lock();
    expect(lock.now).toBe('password');
    expect(await lock.open('')).toBe(false);
    expect(await lock.open('anything')).toBe(false);
  });

  it('says so when it cannot be kept', async () => {
    vi.stubGlobal('localStorage', { ...shelf, setItem: () => { throw new Error('full'); } });
    const lock = new Lock();
    expect(await lock.close('something')).toBe(false);
    expect(lock.now).toBeNull();
  });

  it('comes with an address and stays, whatever a later address says', async () => {
    const window = { addEventListener: () => undefined, history: { replaceState: vi.fn() } };
    vi.stubGlobal('window', window);
    vi.stubGlobal('location', { search: '?assistant=off&lang=tr', pathname: '/lab/', hash: '#/desk' });
    expect(new Lock().now).toBe('address');
    expect(window.history.replaceState).toHaveBeenCalledWith(null, '', '/lab/?lang=tr#/desk');
    vi.stubGlobal('location', { search: '?assistant=on', pathname: '/', hash: '' });
    const later = new Lock();
    expect(later.now).toBe('address');
    // A password does not open what was closed from outside.
    await later.open('');
    expect(later.now).toBe('address');
  });

  it('comes with every way to write the address, and says nothing to other words', () => {
    const window = { addEventListener: () => undefined, history: { replaceState: vi.fn() } };
    vi.stubGlobal('window', window);
    for (const search of ['?assistant=off', '?assistant=OFF', '?Assistant=Off', '?assistant=%20off', '?assistant=on&assistant=off', '?lang=tr&assistant=off']) {
      storage.clear();
      vi.stubGlobal('location', { search, pathname: '/', hash: '' });
      expect(new Lock().now, search).toBe('address');
      expect(window.history.replaceState).toHaveBeenLastCalledWith(null, '', search.includes('lang') ? '/?lang=tr' : '/');
      vi.stubGlobal('location', { search: '', pathname: '/', hash: '' });
      expect(new Lock().now, search).toBe('address');
    }
    storage.clear();
    for (const search of ['', '?assistant=on', '?assistant=', '?off=assistant', '?assistant=office']) {
      vi.stubGlobal('location', { search, pathname: '/', hash: '' });
      expect(new Lock().now, search).toBeNull();
    }
    expect(storage.size).toBe(0);
  });

  it('reaches a window that is open already, and a page that the way back brings as it was', async () => {
    const heard = new Map<string, ((e: object) => void)[]>();
    vi.stubGlobal('window', { addEventListener: (name: string, f: (e: object) => void) => void heard.set(name, [...(heard.get(name) ?? []), f]) });
    const say = (name: string, e: object) => heard.get(name)!.forEach((f) => f(e));
    const [mine, open] = [new Settings(), new Lock()];
    mine.change({ on: true });
    const told = vi.fn();
    open.subscribe(told);
    // Another window locks it: it writes into the same storage.
    await new Lock().close('a teacher');
    expect(isOpen(mine.now, open.now)).toBe(true);
    say('storage', { key: 'coff.assistant.lock' });
    expect(open.now).toBe('password');
    expect(told).toHaveBeenCalledOnce();
    storage.delete('coff.assistant.lock');
    say('storage', { key: null });
    expect(open.now).toBeNull();
    mine.change({ on: true });

    // A page that slept hears nothing. It looks when it wakes up, and the chat looks before every question.
    storage.set('coff.assistant.off', '1');
    storage.set('coff.assistant', JSON.stringify({ on: false }));
    say('pageshow', { persisted: false });
    expect(isOpen(mine.now, open.now)).toBe(true);
    say('pageshow', { persisted: true });
    expect([mine.now.on, open.now]).toEqual([false, 'address']);
    storage.delete('coff.assistant.off');
    open.look();
    expect(open.now).toBeNull();
  });

  it('asks the installed program before anything is shown', async () => {
    const answers = { assistant_locked: true };
    vi.stubGlobal('__TAURI__', { core: { invoke: async (c: 'assistant_locked') => answers[c] } });
    settings.change({ on: true });
    const lock = new Lock();
    expect(lock.now).toBe('asking');
    expect(isOpen(settings.now, lock.now)).toBe(false);
    await vi.waitFor(() => expect(lock.now).toBe('computer'));
    answers.assistant_locked = false;
    const free = new Lock();
    await vi.waitFor(() => expect(free.now).toBeNull());
    expect(isOpen(settings.now, free.now)).toBe(true);
  });
});

/** What the browser keeps, in a map. The encryption is the real one. */
class Drawer implements Vault {
  sealed = new Map<Service, Sealed>();
  key: CryptoKey | undefined;
  all = async () => new Map(this.sealed);
  put = async (service: Service, sealed: Sealed) => void this.sealed.set(service, sealed);
  remove = async (service: Service) => {
    this.sealed.delete(service);
    if (!this.sealed.size) this.key = undefined;
  };
  opener = async () => this.key;
  setOpener = async (key: CryptoKey) => void (this.key = key);
}

describe('the keys', () => {
  const KEY = 'test-0000-not-a-key-abcd';

  it('are in memory only, unless the person wants something else', async () => {
    const drawer = new Drawer();
    const keys = new Keys(drawer);
    expect(await keys.set('claude', KEY, false)).toBe(true);
    expect(keys.now.claude).toEqual({ tail: 'abcd', kept: false });
    expect(await keys.get('claude')).toBe(KEY);
    expect(drawer.sealed.size).toBe(0);
    // Another start of the program.
    const later = new Keys(drawer);
    await later.ready;
    expect(later.now.claude).toBeUndefined();
    expect(await later.get('claude')).toBeUndefined();
    expect(storage.size).toBe(0);
  });

  it('are encrypted on the disk, with a key that nobody can take out', async () => {
    const drawer = new Drawer();
    const keys = new Keys(drawer);
    await keys.set('claude', KEY, true);
    expect(keys.now.claude).toEqual({ tail: 'abcd', kept: true });
    const { data, iv } = drawer.sealed.get('claude')!;
    expect(new TextDecoder('latin1').decode(data)).not.toContain('not-a-key');
    expect(iv).toHaveLength(12);
    expect(drawer.key!.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', drawer.key!)).rejects.toThrow();
    expect(await new Keys(drawer).get('claude')).toBe(KEY);
    // Put under the name of another service it does not open: a key never goes to the wrong place.
    drawer.sealed.set('openai', drawer.sealed.get('claude')!);
    expect(await new Keys(drawer).get('openai')).toBeUndefined();
  });

  it('are one for each service, and gone when they are removed', async () => {
    const drawer = new Drawer();
    const keys = new Keys(drawer);
    await keys.set('claude', KEY, true);
    await keys.set('openai', 'test-other-wxyz', true);
    await keys.set('claude', 'test-second-1234', true);
    expect(await keys.get('claude')).toBe('test-second-1234');
    expect(await keys.remove('claude')).toBe(true);
    expect(await keys.get('claude')).toBeUndefined();
    expect(keys.now).toEqual({ openai: { tail: 'wxyz', kept: true } });
    await keys.remove('openai');
    expect(drawer.sealed.size).toBe(0);
    expect(drawer.key).toBeUndefined();
  });

  it.each([true, false])('go only to the computer that they were given for (kept: %s)', async (keep) => {
    const drawer = new Drawer();
    const address = { claude: 'https://api.anthropic.com/v1', openai: '', local: 'http://localhost:11434/v1', other: 'https://models.example.org/v1' };
    const keys = new Keys(drawer, (service) => address[service]);
    await keys.set('other', KEY, keep);
    expect(await keys.get('other')).toBe(KEY);
    // Another folder there is still the same computer.
    expect(await keys.get('other', 'https://models.example.org/openai/v1')).toBe(KEY);
    for (const evil of ['https://evil.example/v1', 'http://models.example.org/v1', 'https://models.example.org:8443/v1', 'https://models.example.org.evil.example/v1', '', 'x']) expect(await keys.get('other', evil), evil).toBeUndefined();
    // A second window changes the address, and this one hears of it. The key is not shown there either.
    address.other = 'https://evil.example/v1';
    await keys.look();
    expect(await keys.get('other')).toBeUndefined();
    expect(keys.now.other).toBeUndefined();
    address.other = 'https://models.example.org/v1';
    await keys.look();
    expect(await keys.get('other')).toBe(KEY);
    if (!keep) return;
    // Whoever writes another computer onto the sealed key cannot open it with that.
    drawer.sealed.set('other', { ...drawer.sealed.get('other')!, at: 'https://evil.example' });
    address.other = 'https://evil.example/v1';
    expect(await new Keys(drawer, (service) => address[service]).get('other')).toBeUndefined();
  });

  it('show only a little of a short one', async () => {
    const keys = new Keys(new Drawer());
    for (const [key, tail] of [['a', ''], ['1234', '4'], ['lm-studio', 'io'], ['test-0000-not-a-key-abcd', 'abcd']] as const) {
      await keys.set('other', key, true);
      expect(keys.now.other).toEqual({ tail, kept: true });
    }
  });

  it('go into the memory when the disk refuses, and the person hears of it', async () => {
    const drawer = new Drawer();
    drawer.put = () => Promise.reject(new Error('full'));
    const keys = new Keys(drawer);
    expect(await keys.set('openai', KEY, true)).toBe(false);
    expect(keys.now.openai).toEqual({ tail: 'abcd', kept: false });
    expect(await new Keys(undefined).set('openai', KEY, true)).toBe(false);
    drawer.remove = () => Promise.reject(new Error('busy'));
    expect(await keys.remove('openai')).toBe(false);
    expect(await keys.get('openai')).toBeUndefined();
  });
});
