import { settings, type Service } from './settings.ts';

/** What may be shown of a key. */
export interface KeyMark {
  /** Its last four letters, fewer of a short one. */
  tail: string;
  /** Encrypted on this computer. Otherwise it is forgotten when the page or the program closes. */
  kept: boolean;
}

/** A key as it lies on the disk. */
export interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
  tail: string;
  /** The computer that it was given for. */
  at: string;
}

/** Where sealed keys lie, and the key that opens them. */
export interface Vault {
  all(): Promise<Map<Service, Sealed>>;
  put(service: Service, sealed: Sealed): Promise<void>;
  /** The opener goes too when nothing is left to open. */
  remove(service: Service): Promise<void>;
  opener(): Promise<CryptoKey | undefined>;
  setOpener(key: CryptoKey): Promise<void>;
}

/** Never more than about a quarter. A key that somebody made up for a server at home can be short. */
const tailOf = (key: string): string => key.slice(key.length - Math.min(4, Math.round(key.length / 4)));

/** The computer behind an address. A key belongs to it, and not to whatever stands in the settings later. */
const computerOf = (address: string): string => {
  try {
    return new URL(address).origin;
  } catch {
    return '';
  }
};

/**
 * The keys of the services, one for each. A key is in memory, or encrypted on this computer when the person wants it.
 * It never goes into localStorage, into a project or onto the screen, and only to the computer that it was given for.
 */
export class Keys {
  now: Readonly<Partial<Record<Service, KeyMark>>> = {};
  private readonly held = new Map<Service, { key: string; at: string }>();
  private readonly vault: Vault | undefined;
  /** Where a service is reached now. */
  private readonly address: (service: Service) => string;
  private readonly listeners = new Set<() => void>();
  private looks = 0;
  /** The kept keys are known. */
  readonly ready: Promise<void>;

  constructor(vault: Vault | undefined, address: (service: Service) => string = () => '') {
    this.vault = vault;
    this.address = address;
    this.ready = this.look();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  /** Can a key be kept here at all? */
  get canKeep(): boolean {
    return this.vault !== undefined;
  }

  /** Reads again what is kept. Another window may have changed it, or the address that a key was for. */
  async look(): Promise<void> {
    const turn = ++this.looks;
    const kept = await this.vault?.all().catch(() => undefined);
    // Somebody looked again meanwhile, and saw what is newer.
    if (turn !== this.looks) return;
    const now: Partial<Record<Service, KeyMark>> = {};
    for (const [service, { tail, at }] of kept ?? []) if (at === this.computer(service)) now[service] = { tail, kept: true };
    for (const [service, { key, at }] of this.held) if (at === this.computer(service)) now[service] = { tail: tailOf(key), kept: false };
    this.now = now;
    for (const l of this.listeners) l();
  }

  private readonly computer = (service: Service): string => computerOf(this.address(service));

  /** The key itself, for a request to this address of its service and for nothing else. Undefined also when it was given for another computer. */
  async get(service: Service, address = this.address(service)): Promise<string | undefined> {
    const at = computerOf(address);
    const held = this.held.get(service);
    if (held?.at === at) return held.key;
    try {
      const [sealed, opener] = [(await this.vault?.all())?.get(service), await this.vault?.opener()];
      if (!sealed || !opener) return undefined;
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv, additionalData: nameOf(service, at) }, opener, sealed.data));
    } catch {
      return undefined;
    }
  }

  /** Takes a new key in place of the old one. Says whether it is as the person wanted: `false` means it is only in memory. */
  async set(service: Service, key: string, keep: boolean): Promise<boolean> {
    const at = this.computer(service);
    await this.remove(service);
    const kept = keep && (await this.seal(service, key, at).catch(() => false));
    if (!kept) this.held.set(service, { key, at });
    await this.look();
    return kept === keep;
  }

  private async seal(service: Service, key: string, at: string): Promise<boolean> {
    if (!this.vault) return false;
    let opener = await this.vault.opener();
    if (!opener) {
      // Nobody can read this one out, not even this page. It can only be used here.
      opener = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await this.vault.setOpener(opener);
    }
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: nameOf(service, at) }, opener, new TextEncoder().encode(key));
    await this.vault.put(service, { iv, data, tail: tailOf(key), at });
    return true;
  }

  /** `false`: it is out of the memory, but the disk did not let go of it. */
  async remove(service: Service): Promise<boolean> {
    this.held.delete(service);
    const done = await (this.vault?.remove(service) ?? Promise.resolve()).then(
      () => true,
      () => false,
    );
    await this.look();
    return done;
  }
}

/** A sealed key only opens under the name of its own service and its own computer. */
const nameOf = (service: Service, at: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`coff ${service} ${at}`);

const [KEYS, OPENER] = ['keys', 'opener'];

/** The database of the browser. The opener is stored as an object that gives its bytes to nobody. */
export function browserVault(name = 'coff-assistant'): Vault | undefined {
  // Both are missing on a page that did not come over https.
  if (!globalThis.indexedDB || !globalThis.crypto?.subtle) return undefined;
  const open = (): Promise<IDBDatabase> =>
    new Promise((done, fail) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(KEYS);
        request.result.createObjectStore(OPENER);
      };
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
  /** Does something in one step: all of it happens, or nothing. */
  const within = async <T>(mode: IDBTransactionMode, act: (step: IDBTransaction) => () => T): Promise<T> => {
    const base = await open();
    try {
      return await new Promise<T>((done, fail) => {
        const step = base.transaction([KEYS, OPENER], mode);
        const result = act(step);
        step.oncomplete = () => done(result());
        step.onerror = step.onabort = () => fail(step.error);
      });
    } finally {
      base.close();
    }
  };
  return {
    all: () =>
      within('readonly', (step) => {
        const [names, values] = [step.objectStore(KEYS).getAllKeys(), step.objectStore(KEYS).getAll()];
        return () => new Map(names.result.map((name, i) => [name as Service, values.result[i] as Sealed]));
      }),
    put: (service, sealed) => within('readwrite', (step) => (step.objectStore(KEYS).put(sealed, service), () => undefined)),
    remove: (service) =>
      within('readwrite', (step) => {
        const keys = step.objectStore(KEYS);
        keys.delete(service);
        const left = keys.count();
        left.onsuccess = () => {
          if (!left.result) step.objectStore(OPENER).clear();
        };
        return () => undefined;
      }),
    opener: () =>
      within('readonly', (step) => {
        const key = step.objectStore(OPENER).get(OPENER);
        return () => key.result as CryptoKey | undefined;
      }),
    setOpener: (key) => within('readwrite', (step) => (step.objectStore(OPENER).put(key, OPENER), () => undefined)),
  };
}

export const keys = new Keys(browserVault(), (service) => settings.now.address[service]);
settings.subscribe(() => void keys.look());
// It may have been deleted in another window meanwhile.
globalThis.document?.addEventListener('visibilitychange', () => void (document.hidden || keys.look()));
