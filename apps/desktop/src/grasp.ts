import { KNOB_DEGREES, SENSES, type Item, type SenseKind, type Point, type SenseName } from '@coff/catalog';
import type { DeskEvents, Held } from '@coff/canvas';
import { onGrip, pressed, type AllHands, type Grip, type Hands, type Items } from '@coff/project';
import { fieldsOf, withContact, withField, withHands, withPressed, withTouched } from './power.ts';
import type { Run } from './run.ts';

/** From one notch of an encoder to the next: 20 of them are a full turn. */
export const NOTCH_DEGREES = 18;
/** Milliseconds a button stays down at least. A quick click would be over before a slow program looks at it. */
const LEAST = 90;
/** A finger that rests on a field of a touch sensor for so many milliseconds stays there, because a touch screen has no Shift key. */
export const LASTING = 700;
/** A stick or a knob that stands still this long under the finger is pressed. */
const REST = 400;

type SetHands = (change: (hands: AllHands) => AllHands) => void;

interface Grasped {
  run: Pick<Run, 'reset' | 'paused'>;
  uid: string;
  item: Item;
  grip: Grip;
  /** Where the hand took hold, in millimetres on the item. */
  at: Point;
  /** What it presses should stay down when the hand is gone. */
  keep: boolean;
  /** It is a finger on a touch screen. */
  finger?: boolean | undefined;
  hands: AllHands;
  setHands: SetHands;
}

/** What the desk calls when a hand takes hold of something. */
export const holdWith =
  (run: Run | null, items: Items, hands: AllHands, setHands: SetHands): NonNullable<DeskEvents['hold']> =>
  (uid, grip, at, keep, finger) => {
    const placed = run?.project.items.find((i) => i.uid === uid);
    const item = placed && items.get(placed.item);
    return run && item ? grasp({ run, uid, item, grip, at, keep, finger, hands, setHands }) : NOTHING;
  };

const NOTHING: Held = { move: () => undefined, up: () => undefined };

const clamp = (v: number, least: number, most: number): number => Math.max(least, Math.min(most, v));

/** Shortest way from one angle to another. */
const way = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** A hand on a button, a knob, a stick or a display in the drawing. */
export function grasp({ run, uid, item, grip, at, keep, finger, hands, setHands }: Grasped): Held {
  const mine = hands.get(uid);
  const change = (next: (mine: Hands | undefined) => Partial<Hands>) => setHands((all) => withHands(all, uid, next(all.get(uid))));
  const senses = (values: Partial<Record<SenseName, number>>) => change((h) => ({ sense: { ...h?.sense, ...values } }));

  /** Down now, up when the hand lets go. With `keep`, or while the time stands still, it stays; the next click frees it. */
  const press = (was: boolean, set: (down: boolean) => void, lasts = Infinity): Held => {
    const since = performance.now();
    if (was) {
      set(false);
      return NOTHING;
    }
    set(true);
    if (keep || run.paused) return NOTHING;
    return {
      move: () => undefined,
      up: () => {
        const held = performance.now() - since;
        if (held < lasts) setTimeout(() => set(false), LEAST - held);
      },
    };
  };
  const contact = (i: number) => press(!!mine?.closed?.includes(i), (down) => setHands((all) => withContact(all, uid, i, down)));
  /** The button under a stick or a knob: a click presses it, and so does a hand that does not move. */
  const under = () => {
    const [i] = pressed(item);
    let [held, moved]: [Held | undefined, boolean] = [undefined, false];
    const rest = setTimeout(() => i !== undefined && (held = contact(i)), REST);
    return {
      moves: () => ((moved = true), clearTimeout(rest)),
      up: () => {
        clearTimeout(rest);
        if (held || (!moved && i !== undefined)) (held ?? contact(i!)).up();
      },
    };
  };

  switch (grip.does) {
    case 'press': {
      if (grip.contact !== undefined) return contact(grip.contact);
      const pin = grip.pin!;
      return press(!!mine?.pressed?.includes(pin), (down) => setHands((all) => withPressed(all, uid, pin, down)));
    }
    case 'touch': {
      const pin = grip.pin!;
      return press(!!mine?.touched?.includes(pin), (down) => setHands((all) => withTouched(all, uid, pin, down)));
    }
    case 'flip':
      // The lever of a switch on a board stays where it is pushed.
      if (grip.pin !== undefined) {
        setHands((all) => withPressed(all, uid, grip.pin!, !mine?.pressed?.includes(grip.pin!)));
        return NOTHING;
      }
      setHands((all) => withContact(all, uid, grip.contact!, !mine?.closed?.includes(grip.contact!)));
      return NOTHING;
    case 'feel': {
      const level = grip.level ?? 1;
      const kind: SenseKind = SENSES[grip.sense!];
      if (kind.several) return press(fieldsOf(mine, grip.sense!).includes(level), (down) => setHands((all) => withField(all, uid, grip.sense!, level, down)), finger ? LASTING : Infinity);
      return press(mine?.sense?.[grip.sense!] === level, (down) => senses({ [grip.sense!]: down ? level : 0 }));
    }
    case 'reset':
      run.reset(uid);
      return NOTHING;
    case 'finger': {
      const touch = (p: Point) => {
        const [x, y] = onGrip(grip, p);
        change(() => ({ finger: [clamp(x, 0, 1), clamp(y, 0, 1)] }));
      };
      touch(at);
      return { move: touch, up: () => void setTimeout(() => setHands((all) => withoutFinger(all, uid)), run.paused ? 0 : LEAST) };
    }
    case 'turn': {
      const angle = ([x, y]: Point) => (Math.atan2(y - grip.at[1], x - grip.at[0]) * 180) / Math.PI;
      const sense = grip.sense && item.senses?.find((s) => s.id === grip.sense);
      let [last, turned] = [angle(at), 0];
      const start = sense ? (mine?.sense?.[sense.id] ?? 0) : (mine?.turned ?? 0.5);
      const button = under();
      return {
        up: button.up,
        move: (p) => {
          // Right at the axis a small move would be half a turn.
          if (Math.hypot(p[0] - grip.at[0], p[1] - grip.at[1]) < 0.6) return void (last = angle(p));
          turned += way(angle(p) - last);
          last = angle(p);
          if (Math.abs(turned) > NOTCH_DEGREES / 2) button.moves();
          if (sense) return senses({ [sense.id]: start + Math.round(turned / NOTCH_DEGREES) });
          const to = start + turned / KNOB_DEGREES;
          // Beyond the end the knob does not turn on, and it turns back at once.
          turned = (clamp(to, 0, 1) - start) * KNOB_DEGREES;
          change(() => ({ turned: clamp(to, 0, 1) }));
        },
      };
    }
    case 'stick': {
      const reach = Math.min(...grip.size) / 2;
      const button = under();
      let leans = false;
      return {
        move: (p) => {
          const [dx, dy] = [p[0] - at[0], p[1] - at[1]];
          if (!leans && Math.hypot(dx, dy) < reach * 0.12) return;
          leans = true;
          button.moves();
          const far = Math.max(1, Math.hypot(dx, dy) / reach);
          senses({ across: Math.round((dx / reach / far) * 100), along: Math.round((dy / reach / far) * 100) });
        },
        up: () => {
          // The springs inside bring it back to the middle.
          if (leans) senses({ across: 0, along: 0 });
          button.up();
        },
      };
    }
  }
}

function withoutFinger(hands: AllHands, uid: string): AllHands {
  const { finger: _, ...rest } = hands.get(uid) ?? {};
  return new Map(hands).set(uid, rest);
}
