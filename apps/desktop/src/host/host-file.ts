import { CIRCUIT_FILE, fromFolder, placesIn, readProject, toFolder, writeProject, type Items, type Places } from '@coff/project';
import type { Around, FromPage, Texts, ToPage } from '../../../vscode/src/talk.ts';
import { Newer, type Followed } from '../assistant/follow.ts';

/** The circuit in its folder as one text. Empty when it is none right now. */
export function asText(name: string, files: Texts): string {
  const own = files.find(([file]) => file === name)?.[1] ?? '';
  if (name !== CIRCUIT_FILE) return own;
  try {
    const encoder = new TextEncoder();
    return writeProject(fromFolder(files.map(([file, text]) => ({ name: file, data: encoder.encode(text) }))));
  } catch {
    return '';
  }
}

/** The same the other way round. Programs that lie somewhere already stay there. */
export const asFiles = (name: string, text: string, items: Items, { files, others }: Pick<Around, 'files' | 'others'> = { files: [], others: [] }): Texts =>
  name === CIRCUIT_FILE ? [...toFolder(readProject(text), (id) => items.get(id), placesIn(files), others)] : [[name, text]];

/** A circuit that an editor holds, with its programs as files of their own. */
export class HostFile implements Followed {
  readonly name: string;
  readonly pace: number = 150;
  private readonly post: (message: FromPage) => void;
  private readonly items: () => Items;
  /** What lies in the folder, as far as this window knows. */
  there: Around = { files: [], others: [], lost: [] };
  private at = 0;
  /** Nobody has read it yet. */
  private fresh = false;
  private waits: { files: Texts; done: () => void; fail: (why: Error) => void } | undefined;

  constructor(name: string, post: (message: FromPage) => void, items: () => Items) {
    this.name = name;
    this.post = post;
    this.items = items;
  }

  hear(message: ToPage): void {
    if (message.type === 'files') {
      this.there = message;
      this.at = message.at;
      this.fresh = true;
      return;
    }
    const { waits } = this;
    if (!waits || (message.type !== 'written' && message.type !== 'refused')) return;
    this.waits = undefined;
    if (message.type === 'refused') return waits.fail(message.why === 'newer' ? new Newer() : new Error(message.why));
    this.at = message.at;
    this.there = { ...this.there, files: waits.files };
    waits.done();
  }

  /** The next look reads it once more. */
  again(): void {
    this.fresh = true;
  }

  get unread(): boolean {
    return this.fresh;
  }

  /** Empty while a program is missing: a board without its program is not what the person has in the folder. */
  get text(): string {
    return this.there.lost.length ? '' : asText(this.name, this.there.files);
  }

  lost(): readonly string[] {
    return this.there.lost;
  }

  get places(): Places {
    return placesIn(this.there.files);
  }

  read(): Promise<string | undefined> {
    const { fresh } = this;
    this.fresh = false;
    return Promise.resolve(fresh ? this.text : undefined);
  }

  write(text: string): Promise<void> {
    return new Promise((done, fail) => {
      const files = asFiles(this.name, text, this.items(), this.there);
      this.waits = { files, done, fail };
      this.post({ type: 'write', on: this.at, files });
    });
  }
}
