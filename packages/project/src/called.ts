import { fold, type Item, type Pin } from '@coff/catalog';
import { namesOf } from './list.ts';
import type { End, Items, Placed, Project } from './project.ts';
import { wokwiPin } from './wokwi.ts';

/** The app numbers what it puts on the desk: i1, i2. Such a number tells a person nothing. */
const NUMBERED = /^i\d+$/;
/** From this many names on a list no longer helps anybody. */
const MANY = 120;

/** Finds parts and pins by the names people give them, for programs that work without a desk to click on. */
export class Called {
  private readonly project: Project;
  private readonly items: Items;
  private readonly names: ReadonlyMap<string, string>;

  constructor(project: Project, items: Items, lang: 'tr' | 'en') {
    this.project = project;
    this.items = items;
    this.names = namesOf(project, items, lang);
  }

  /** What to call a part when talking to a person. */
  name = (uid: string): string => (NUMBERED.test(uid) ? (this.names.get(uid) ?? uid) : uid);

  itemOf(uid: string): Item | undefined {
    return this.items.get(this.project.items.find((p) => p.uid === uid)?.item ?? '');
  }

  /** The parts a word can mean: by the short name in the file, the name on the desk, or the model while there is only one of it. */
  parts(word: string): string[] {
    const { items: all } = this.project;
    const own = all.find((p) => p.uid === word);
    if (own) return [own.uid];
    const wanted = fold(word.trim());
    const uids = (fits: (p: Placed, item: Item | undefined) => boolean) => all.filter((p) => fits(p, this.items.get(p.item))).map((p) => p.uid);
    const ways: ((p: Placed, item: Item | undefined) => boolean)[] = [
      (p) => fold(p.uid) === wanted,
      (p) => p.name !== undefined && fold(p.name) === wanted,
      (p) => fold(this.names.get(p.uid) ?? '') === wanted,
      (p, item) => [p.item, p.item.slice(p.item.indexOf('/') + 1), item?.name ?? '', item ? `${item.brand} ${item.name}` : ''].some((n) => fold(n) === wanted),
    ];
    for (const way of ways) {
      const found = uids(way);
      if (found.length) return found;
    }
    return [];
  }

  part(word: string): string | undefined {
    const found = this.parts(word);
    return found.length === 1 ? found[0] : undefined;
  }

  /** "13", "D13", "GND" and what stands on the board are all ways to name a pin. */
  pin(uid: string, word: string): Pin | undefined {
    const item = this.itemOf(uid);
    const id = item?.pins.some((p) => p.id === word) ? word : item && wokwiPin(item, word);
    // Of several pins with ground any will do.
    return item?.pins.find((p) => p.id === id) ?? (/^gnd$/i.test(word) ? item?.pins.find((p) => p.kind === 'ground') : undefined);
  }

  /** "led" or "uno.D9" as the part and the rest behind it. A name with a point in it is fine too. */
  split(words: string): [uid: string, rest: string] | undefined {
    const whole = this.part(words);
    if (whole !== undefined) return [whole, ''];
    for (let dot = words.lastIndexOf('.'); dot > 0; dot = words.lastIndexOf('.', dot - 1)) {
      const uid = this.part(words.slice(0, dot));
      if (uid !== undefined) return [uid, words.slice(dot + 1)];
    }
    return undefined;
  }

  /** The pin that "uno.D9" names. */
  end(words: string): End | undefined {
    const [uid, rest] = this.split(words) ?? [];
    const pin = uid !== undefined && rest ? this.pin(uid, rest) : undefined;
    return pin && [uid!, pin.id];
  }

  /** What there is instead of a part or pin that was not found, for a message. */
  others(words: string): string {
    const [uid] = this.split(words) ?? [];
    const all = uid === undefined ? this.project.items.map((p) => this.name(p.uid)) : (this.itemOf(uid)?.pins.map((p) => p.id) ?? []);
    // A breadboard has hundreds of holes.
    return all.length > MANY ? `${all.slice(0, 10).join(', ')} … ${all.at(-1)!}` : all.join(', ');
  }
}
