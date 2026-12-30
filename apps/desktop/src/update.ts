import type { Lang } from '@coff/catalog';
import { ask, channel, installed, type About } from './shell.ts';

/** Where the program is on its way to the next version. */
export type Step =
  /** Nothing was asked yet. */
  | 'idle'
  | 'checking'
  /** This is the newest one. */
  | 'newest'
  /** There is a new one, and it is not here yet. */
  | 'found'
  | 'fetching'
  /** The installer is here. */
  | 'ready'
  | 'installing'
  | 'no-answer'
  /** GitHub has no version in this channel, or gave no useful answer. */
  | 'empty'
  | 'no-file'
  | 'not-installed'
  /** The open project could not be put away, so nothing was installed. */
  | 'not-kept';

export interface Wishes {
  /** Looks for a new version now and then and brings it. */
  auto: boolean;
  /** Takes previews too. */
  preview: boolean;
}

interface State {
  step: Step;
  about: About | undefined;
  /** The new version. */
  version: string;
  notes: string;
  /** Part of the installer that is here, 0 to 1. Undefined where the server does not say how big it is. */
  share: number | undefined;
  wishes: Wishes;
}

/** After the start, so that the first screen comes first. */
const FIRST = 8_000;
const AGAIN = 4 * 3_600_000;

const KEY = { wishes: 'coff.update', last: 'coff.version' };

/** Whoever has a preview gets the next one too, until they say otherwise. */
const usual = (version: string): Wishes => ({ auto: true, preview: version.startsWith('0.') || version.includes('-') });

/** Follows new versions of the installed program. */
export class Updates {
  state: State = { step: 'idle', about: undefined, version: '', notes: '', share: undefined, wishes: usual('') };
  private readonly listeners = new Set<() => void>();
  private busy = false;
  /** The person changed the channel while something was on its way: what comes is from the wrong one. */
  private stale = false;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private set(next: Partial<State>): void {
    this.state = { ...this.state, ...next };
    for (const l of this.listeners) l();
  }

  /** Something the person should see without looking for it. */
  get waiting(): boolean {
    const { step, wishes } = this.state;
    return step === 'ready' || step === 'installing' || step === 'not-installed' || step === 'not-kept' || (step === 'found' && !wishes.auto);
  }

  /** `updated` is told once after an update. */
  async start(updated: (version: string) => void): Promise<void> {
    if (!installed()) return;
    const about = await ask<About>('about');
    let wishes = usual(about.version);
    try {
      wishes = { ...wishes, ...(JSON.parse(localStorage.getItem(KEY.wishes) ?? '{}') as Partial<Wishes>) };
      const last = localStorage.getItem(KEY.last);
      localStorage.setItem(KEY.last, about.version);
      if (last && last !== about.version) updated(about.version);
    } catch {
      // Without storage it goes on with the usual wishes.
    }
    this.set({ about, wishes });
    if (about.store) return;
    const look = () => {
      if (this.state.wishes.auto && this.state.step !== 'ready' && this.state.step !== 'not-kept') void this.check(true);
    };
    setTimeout(look, FIRST);
    setInterval(look, AGAIN);
  }

  wish(next: Partial<Wishes>): void {
    const { wishes: before, step } = this.state;
    const wishes = { ...before, ...next };
    try {
      // Only what the person chose. The rest stays as usual for the version, which changes with 1.0.0.
      localStorage.setItem(KEY.wishes, JSON.stringify({ ...(JSON.parse(localStorage.getItem(KEY.wishes) ?? '{}') as Partial<Wishes>), ...next }));
    } catch {
      // It holds until the program is closed.
    }
    this.set({ wishes });
    if (wishes.preview !== before.preview && step !== 'installing') {
      if (this.busy) this.stale = true;
      else {
        this.set({ step: 'idle', version: '', notes: '' });
        void this.check(true);
      }
    } else if (next.auto && step === 'found') void this.fetch();
    else if (next.auto && step !== 'ready' && step !== 'not-kept') void this.check(true);
  }

  /** `quiet`: nobody asked for it, so a failure is not worth a word. */
  async check(quiet = false): Promise<void> {
    if (this.busy || !this.state.about || this.state.about.store) return;
    this.busy = true;
    const before = this.state.step;
    if (!quiet) this.set({ step: 'checking' });
    try {
      const { preview } = this.state.wishes;
      const news = await ask<{ version: string; notes: string } | null>('update_check', { preview });
      if (news) this.set({ step: 'found', version: news.version, notes: news.notes });
      else this.set({ step: 'newest', version: '', notes: '' });
    } catch (e) {
      this.set({ step: quiet ? before : e === 'empty' ? 'empty' : 'no-answer' });
    } finally {
      this.busy = false;
    }
    if (this.stale) return this.again();
    if (this.state.step === 'found' && this.state.wishes.auto) await this.fetch();
  }

  private again(): Promise<void> {
    this.stale = false;
    this.set({ step: 'idle', version: '', notes: '' });
    return this.check(true);
  }

  async fetch(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.set({ step: 'fetching', share: undefined });
    const progress = channel<{ done: number; total: number | null }>(({ done, total }) => {
      const share = total ? Math.min(1, done / total) : undefined;
      // The bar has a hundred steps, the line sends thousands of pieces.
      if (this.state.step === 'fetching' && Math.floor((share ?? 0) * 100) !== Math.floor((this.state.share ?? 0) * 100)) this.set({ share });
    });
    try {
      await ask('update_fetch', { progress });
      this.set({ step: 'ready', share: 1 });
    } catch {
      this.set({ step: 'no-file' });
    } finally {
      this.busy = false;
    }
    if (this.stale) await this.again();
  }

  /**
   * Closes the program, installs and opens it again. `keep` comes first, puts the work of the person away and throws
   * when it cannot. `forget` takes that copy away again when the program stays open.
   */
  async install(keep: () => void, forget: () => void): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.set({ step: 'installing' });
    try {
      try {
        keep();
      } catch {
        this.set({ step: 'not-kept' });
        return;
      }
      await ask('update_install');
    } catch {
      forget();
      this.set({ step: 'not-installed' });
    } finally {
      this.busy = false;
    }
  }
}

export const updates = new Updates();

const HEADS: Record<Lang, RegExp> = { tr: /^türkçe$/i, en: /^english$/i };

/** The part of the notes in one language. Notes without such parts are for everybody. Marks of the text file are left out. */
export function newsIn(notes: string, lang: Lang): string[] {
  const parts = notes.replace(/\r/g, '').split(/^#+[ \t]+/m);
  const mine = parts.find((p) => HEADS[lang].test(p.split('\n')[0]!.trim()));
  return (mine ? mine.split('\n').slice(1) : notes.replace(/\r/g, '').split('\n'))
    .map((l) => l.replace(/^#+\s+|^\s*[-*]\s+/, '').replace(/\*\*|`/g, '').trim())
    .filter(Boolean);
}
