import { toBytes } from './lex.ts';

/** Words that go to and fro between a phone and a part or program that can talk to it. */
export class Talk {
  /** Name under which the phone finds it. */
  readonly name: () => string;
  /** The phone is connected. */
  on = false;
  /** All that was said, in the order it came. `mine`: the phone said it. */
  readonly said: { mine: boolean; words: string }[] = [];
  /** Goes up with everything that happens here. */
  version = 0;
  private readonly hear: (bytes: string) => void;

  /** `hear`: gets the bytes that the phone sends. */
  constructor(name: () => string, hear: (bytes: string) => void) {
    this.name = name;
    this.hear = hear;
  }

  connect(on: boolean): void {
    this.on = on;
    this.version++;
  }

  /** The person writes something on the phone. */
  send(words: string): void {
    if (!this.on) return;
    this.add(true, words);
    this.hear(toBytes(words));
  }

  /** Bytes for the phone. Without a connection they are lost. */
  tell(bytes: string): void {
    if (this.on) this.add(false, bytes);
  }

  private add(mine: boolean, words: string): void {
    const last = this.said.at(-1);
    if (last && last.mine === mine && !mine && last.words.length < 4000) last.words += words;
    else this.said.push({ mine, words });
    if (this.said.length > 200) this.said.shift();
    this.version++;
  }
}
