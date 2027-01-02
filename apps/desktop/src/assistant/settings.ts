import type { Effort, Role, Service } from '@coff/assistant';

export type { Effort, Role, Service };
/** With a key of the person's own, with a model on this computer, or in a program that connects to `coff mcp`. */
export type Way = 'key' | 'local' | 'program';

export const SERVICES: readonly Service[] = ['claude', 'openai', 'local', 'other'];
export const EFFORTS: readonly Effort[] = ['low', 'medium', 'high'];
/** In the order in which they are offered. */
export const ROLES: readonly Role[] = ['find', 'build', 'teach', 'load', 'ask'];
export const WAYS: readonly Way[] = ['key', 'local', 'program'];
/** When the model writes on in a program: never, when somebody presses the keys for it, or also by itself after a pause. */
export type Writes = 'off' | 'key' | 'pause';
export const WRITES: readonly Writes[] = ['off', 'key', 'pause'];

export interface AssistantSettings {
  /** Off until somebody switches it on. Ask `isOpen` of lock.ts and not this: a school can lock it. */
  on: boolean;
  /** The way that was picked. A chat in our window only makes sense for the first two. */
  way: Way;
  /** Who answers in our window. It fits to `way` when that is one of the first two. */
  service: Service;
  /** Where each service is reached: what stands before "/models", so with the "/v1". Only `local` and `other` can be changed. */
  address: Readonly<Record<Service, string>>;
  /** The model that was chosen for each service. Empty: none yet. */
  model: Readonly<Record<Service, string>>;
  effort: Effort;
  /** The role a new chat begins with. */
  role: Role;
  /** Grey words behind the cursor, see finish.ts. Off until somebody wants them, because each costs money or time. */
  write: Writes;
}

/** Programs that run a model on this computer, with the address they have when nobody changed it. */
export const PROGRAMS = [
  { name: 'Ollama', address: 'http://localhost:11434/v1' },
  { name: 'LM Studio', address: 'http://localhost:1234/v1' },
] as const;

const FIXED = { claude: 'https://api.anthropic.com/v1', openai: 'https://api.openai.com/v1' } as const;

export const USUAL: AssistantSettings = {
  on: false,
  way: 'key',
  service: 'claude',
  address: { ...FIXED, local: PROGRAMS[0].address, other: '' },
  model: { claude: '', openai: '', local: '', other: '' },
  effort: 'medium',
  role: 'find',
  write: 'off',
};

/** Services that bill the person and need a key. For `other` a key is possible, but not needed. */
export const isPaid = (service: Service): boolean => service === 'claude' || service === 'openai';

/** An address on this computer. The whole name counts: localhost.example.org is somewhere else. */
export const isHere = (address: string): boolean => /^https?:\/\/(localhost|127(\.\d+){3}|\[::1\])(:\d+)?(\/|$)/i.test(address);
/** Ollama also offers models that run on its own servers, at the same address as the others. Their names end like gemma4:cloud. */
export const inCloud = (model: string): boolean => /[:-]cloud$/i.test(model);
/** What a person asks in our window goes to another computer. */
export const leaves = ({ way, service, address, model }: AssistantSettings): boolean => way !== 'program' && !!address[service] && (!isHere(address[service]) || inCloud(model[service]));

/** What changes when somebody picks a way: the service has to be one of that way. */
export const waySettings = (way: Way, { service }: AssistantSettings): Partial<AssistantSettings> =>
  way === 'program' || isPaid(service) === (way === 'key') ? { way } : { way, service: way === 'key' ? 'claude' : 'local' };

/** What somebody typed as an address, the way the clients want it. Undefined: this is none. */
export function cleanAddress(typed: string): string | undefined {
  const words = typed.trim();
  // A sentence is no address, and a browser would make one of it.
  if (!words || /\s/.test(words)) return undefined;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(words) ? words : `${/^(localhost|127\.|10\.|192\.168\.|\[)/i.test(words) ? 'http' : 'https'}://${words}`);
  } catch {
    return undefined;
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return undefined;
  // People copy the address of one question. The part that all of them share is enough.
  const path = url.pathname.replace(/\/+$/, '').replace(/\/(models|chat\/completions|responses|messages)$/, '');
  return `${url.origin}${path || '/v1'}`;
}

const oneOf = <T extends string>(list: readonly T[], value: unknown, usual: T): T => (list.includes(value as T) ? (value as T) : usual);

/** Whatever was stored, as whole settings. A value that makes no sense becomes the usual one. */
export function readSettings(stored: unknown): AssistantSettings {
  const s = (typeof stored === 'object' && stored !== null ? stored : {}) as Partial<Record<keyof AssistantSettings, unknown>>;
  const words = (from: unknown, service: Service): string | undefined => {
    const value = (from as Partial<Record<Service, unknown>> | null | undefined)?.[service];
    return typeof value === 'string' ? value : undefined;
  };
  const address = (service: 'local' | 'other') => cleanAddress(words(s.address, service) ?? '') ?? USUAL.address[service];
  const model = (service: Service) => words(s.model, service) ?? '';
  return {
    on: s.on === true,
    way: oneOf(WAYS, s.way, USUAL.way),
    service: oneOf(SERVICES, s.service, USUAL.service),
    address: { ...FIXED, local: address('local'), other: address('other') },
    model: { claude: model('claude'), openai: model('openai'), local: model('local'), other: model('other') },
    effort: oneOf(EFFORTS, s.effort, USUAL.effort),
    role: oneOf(ROLES, s.role, USUAL.role),
    write: oneOf(WRITES, s.write, USUAL.write),
  };
}

const KEY = 'coff.assistant';

/** The settings of the assistant. A page follows them with `useSettings` of use.ts. */
export class Settings {
  now: AssistantSettings = this.read();
  private readonly listeners = new Set<() => void>();

  constructor() {
    // A second window changed them.
    globalThis.window?.addEventListener('storage', (e) => {
      if (e.key === KEY || e.key === null) this.tell(this.read());
    });
    // The way back in a browser can bring a page as it was, and it heard nothing meanwhile.
    globalThis.window?.addEventListener('pageshow', (e) => {
      if (e.persisted) this.tell(this.read());
    });
  }

  private read(): AssistantSettings {
    try {
      return readSettings(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
    } catch {
      return USUAL;
    }
  }

  private tell(next: AssistantSettings): void {
    this.now = next;
    for (const l of this.listeners) l();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  change(next: Partial<AssistantSettings>): void {
    const settings = readSettings({ ...this.now, ...next });
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      // They hold until the program is closed.
    }
    this.tell(settings);
  }

  /** The address or the model of one service. */
  set(what: 'address' | 'model', service: Service, value: string): void {
    this.change({ [what]: { ...this.now[what], [service]: value } });
  }
}

export const settings = new Settings();
