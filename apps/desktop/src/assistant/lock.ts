import { ask, installed } from '../shell.ts';
import { settings, type AssistantSettings } from './settings.ts';

/**
 * Who locked the assistant. `password`: a teacher, in this program. `address`: somebody opened this page with
 * "?assistant=off". `computer`: an administrator put a file on this computer, see docs/assistant.md.
 * `asking`: the installed program does not know yet.
 */
export type Locked = 'password' | 'address' | 'computer' | 'asking' | null;

/** What is kept of a password. It cannot be read back out of this. */
export interface Hash {
  salt: string;
  rounds: number;
  hash: string;
}

/** As many as OWASP advises for PBKDF2 with SHA-256. One try takes some tenths of a second. */
const ROUNDS = 600_000;
/** Shorter ones are guessed by hand. */
export const SHORTEST = 6;

const KEY = { password: 'coff.assistant.lock', address: 'coff.assistant.off' };

const toText = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const toBytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, rounds: number): Promise<Uint8Array> {
  // The same letters can be written in two ways, and two keyboards may do it differently.
  const words = new TextEncoder().encode(password.normalize('NFC'));
  const key = await crypto.subtle.importKey('raw', words, 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256));
}

export async function hashOf(password: string, rounds = ROUNDS): Promise<Hash> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: toText(salt), rounds, hash: toText(await derive(password, salt, rounds)) };
}

export async function fits(password: string, { salt, rounds, hash }: Hash): Promise<boolean> {
  return toText(await derive(password, toBytes(salt), rounds)) === hash;
}

/** A damaged lock stays a lock: `null` only when there is none. */
function readHash(text: string | null): Hash | null {
  if (text === null) return null;
  try {
    const { salt, rounds, hash } = JSON.parse(text) as Hash;
    if (typeof salt === 'string' && typeof hash === 'string' && Number.isInteger(rounds) && rounds > 0) return { salt, rounds, hash };
  } catch {
    // Nobody knows its password any more.
  }
  return { salt: '', rounds: 1, hash: '' };
}

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** Keeps the assistant away. A page follows it with `useLock` of use.ts. */
export class Lock {
  now: Locked;
  /** The file of an administrator. Undefined: not asked yet. */
  private computer: boolean | undefined = installed() ? undefined : false;
  /** This page was opened with "?assistant=off". Holds also where nothing can be stored. */
  private address = false;
  private readonly listeners = new Set<() => void>();

  constructor() {
    this.takeAddress();
    this.now = this.read();
    globalThis.window?.addEventListener('storage', (e) => {
      if (e.key === KEY.password || e.key === KEY.address || e.key === null) this.look();
    });
    // The way back in a browser can bring a page as it was before somebody locked it.
    globalThis.window?.addEventListener('pageshow', (e) => {
      if (e.persisted) this.look();
    });
    if (installed())
      void ask<boolean>('assistant_locked')
        .catch(() => false)
        .then((locked) => {
          this.computer = locked;
          this.look();
        });
  }

  /** The wish in the address is kept, and the address is clean again. There is no wish that takes it back. */
  private takeAddress(): void {
    // Typed by hand on many computers, so "Off" counts as well.
    const wishes = [...new URLSearchParams(globalThis.location?.search ?? '')];
    const isWish = (name: string) => name.trim().toLowerCase() === 'assistant';
    if (!wishes.some(([name, value]) => isWish(name) && value.trim().toLowerCase() === 'off')) return;
    this.address = true;
    try {
      localStorage.setItem(KEY.address, '1');
    } catch {
      // It holds until the page is closed.
    }
    const rest = new URLSearchParams(wishes.filter(([name]) => !isWish(name)));
    window.history.replaceState(null, '', location.pathname + (rest.size ? `?${rest}` : '') + location.hash);
  }

  private read(): Locked {
    if (this.computer) return 'computer';
    if (this.address || stored(KEY.address) !== null) return 'address';
    if (stored(KEY.password) !== null) return 'password';
    return this.computer === undefined ? 'asking' : null;
  }

  /** Looks again whether somebody locked it. The chat does so before every question. */
  look(): void {
    const next = this.read();
    if (next === this.now) return;
    this.now = next;
    for (const l of this.listeners) l();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  /** Switches the assistant off and locks it. `false`: this computer cannot keep the lock. */
  async close(password: string): Promise<boolean> {
    const hash = await hashOf(password);
    try {
      localStorage.setItem(KEY.password, JSON.stringify(hash));
    } catch {
      return false;
    }
    settings.change({ on: false });
    this.look();
    return true;
  }

  /** Opens a lock with a password. The assistant stays off until somebody switches it on. */
  async open(password: string): Promise<boolean> {
    const hash = readHash(stored(KEY.password));
    if (hash && !(await fits(password, hash))) return false;
    try {
      localStorage.removeItem(KEY.password);
    } catch {
      return false;
    }
    this.look();
    return true;
  }
}

export const lock = new Lock();

/** Whether the assistant is there at all. Everything that belongs to it asks this first. */
export const isOpen = (now: AssistantSettings = settings.now, locked: Locked = lock.now): boolean => now.on && locked === null;
