import type { Gives, Kind, Place, Shape } from '@coff/tiles';
import type { Finder } from './finder.ts';
import { pockets, rowPlaces, spotOf, type Run, type Sheet } from './walk.ts';

/** Carries blocks over the page with the pointer. All boxes are measured once when they are lifted. After that a move only changes where the hand is drawn, so it stays smooth in a long program. */

/** What is carried. */
export interface Hand {
  /** As it would stand in the program. */
  code: string;
  shape: Shape;
  gives?: Gives | undefined;
  /** Where it was taken from. Without it: it is new. */
  own?: { sheet: string; run: Run };
  /** A new block of this kind, with this in its blanks. */
  kind?: Kind;
  fields?: Readonly<Record<string, string>>;
}

/** Where it is let go: among the blocks, beside the program, or on the shelf to throw it away. */
export type Goal = { sheet: string; place: Place } | 'beside' | 'bin';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Spotted {
  /** Undefined: here it was taken from, so nothing would change. */
  goal: { sheet: string; place: Place } | undefined;
  box: Box;
  /** So far above and below it a block still finds it. */
  reach?: readonly [up: number, down: number];
}

/** So far from a line a block still finds it. */
const REACH = { up: 30, end: 70, left: 110, right: 60, pocket: 20 };

/** Gives each line the room up to the middle between it and the next one, so that there is no dead place inside of a program. */
export function withReach(rows: readonly Spotted[]): Spotted[] {
  const tops = rows.map((r) => r.box.top).sort((a, b) => a - b);
  return rows.map((r) => {
    const above = tops.findLast((t) => t < r.box.top - 1);
    const below = tops.find((t) => t > r.box.top + 1);
    return { ...r, reach: [Math.max(REACH.up, above === undefined ? 0 : (r.box.top - above) / 2 + 1), Math.max(REACH.up, below === undefined ? REACH.end : (below - r.box.top) / 2 + 1)] };
  });
}

/** The line that is meant. `x`, `y`: the upper left corner of what is carried. A step to the side counts less than one up or down. */
export function nearestRow(rows: readonly Spotted[], x: number, y: number): Spotted | undefined {
  let best: Spotted | undefined;
  let least = Infinity;
  for (const r of rows) {
    const down = Math.abs(y - r.box.top);
    const [above, below] = r.reach ?? [REACH.up, REACH.up];
    if (down > (y < r.box.top ? above : below) || x < r.box.left - REACH.left || x > r.box.right + REACH.right) continue;
    const cost = down + Math.abs(x - r.box.left) * 0.25;
    if (cost < least) [best, least] = [r, cost];
  }
  return best;
}

/** The blank that is meant. Of those under the finger the smallest one, as it lies in the others. */
export function nearestPocket(all: readonly Spotted[], points: readonly (readonly [x: number, y: number])[]): Spotted | undefined {
  let best: Spotted | undefined;
  let [least, size] = [REACH.pocket, Infinity];
  for (const p of all) {
    const { left, top, right, bottom } = p.box;
    const far = Math.min(...points.map(([x, y]) => Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom))));
    const own = (right - left) * (bottom - top);
    if (far < least || (far === least && own < size)) [best, least, size] = [p, far, own];
  }
  return best;
}

/** A gap of this height is open at `at`. Where would the hand be without it? */
export const withoutGap = (y: number, gap: { at: number; high: number } | undefined): number => (!gap || y <= gap.at ? y : Math.max(gap.at, y - gap.high));

interface Options {
  /** What scrolls. */
  area: HTMLElement;
  /** Letting go here throws it away. */
  bin: () => HTMLElement | null;
  finder: Finder;
  sheets: readonly Sheet[];
  /** What is carried when only the first block is taken, and when those below it come along. */
  hand: (alone: boolean) => Hand;
  /** What is drawn at the pointer. */
  boxes: (hand: Hand) => readonly HTMLElement[];
  /** Where the pointer was when it took the block. */
  from: { x: number; y: number; alone: boolean };
  /** Undefined: nothing was done. */
  done: (hand: Hand, goal: Goal | undefined) => void;
  /** Says what letting go here would do. */
  over: (goal: Goal | undefined) => void;
}

/** Lifts a block. It ends by itself when the pointer goes up or with Escape. */
export function carry({ area, bin, finder, sheets, hand: take, boxes, from, done, over }: Options): { end: () => void } {
  let hand = take(from.alone);
  let rows: Spotted[] = [];
  let holes: Spotted[] = [];
  let goal: Goal | undefined;
  let gap: { at: number; high: number } | undefined;
  let lifted: HTMLElement[] = [];
  let open: HTMLElement[] = [];
  let shut: HTMLElement[] = [];
  let target: HTMLElement | undefined;
  let frame = 0;
  let [x, y] = [from.x, from.y];
  const grip = { x: 12, y: 12, high: 0 };
  const view = area.getBoundingClientRect();
  const home = { left: area.scrollLeft, top: area.scrollTop };
  const frameOf = area.closest<HTMLElement>('.tiles')!;

  const ghost = document.createElement('div');
  ghost.className = 'tiles-hand';
  ghost.style.fontSize = getComputedStyle(area).fontSize;
  ghost.setAttribute('aria-hidden', 'true');
  // Lies over everything, so nothing below it lights up on the way.
  const cover = document.createElement('div');
  cover.className = 'tiles-hand-cover';
  // The room that opens where the blocks would go. It is gone again before anything in the program changes.
  const room = document.createElement('div');
  room.className = 'tl-room';

  const boxOf = (e: Element): Box => {
    const r = e.getBoundingClientRect();
    return { left: r.left + area.scrollLeft, right: r.right + area.scrollLeft, top: r.top + area.scrollTop, bottom: r.bottom + area.scrollTop };
  };

  const measure = (): void => {
    [rows, holes] = [[], []];
    const isValue = hand.shape === 'value';
    for (const sheet of sheets) {
      const own = hand.own?.sheet === sheet.id ? hand.own.run : undefined;
      if (isValue) {
        for (const p of pockets(sheet, hand.gives, own?.first)) {
          const box = finder.box(spotOf({ sheet: sheet.id, tile: p.now ? p.now.id : p.tile, ...(!p.now && { field: p.field }) }));
          if (!box?.offsetParent) continue;
          holes.push({ goal: { sheet: sheet.id, place: { tile: p.tile, field: p.field } }, box: boxOf(box) });
          open.push(box);
        }
        continue;
      }
      const here: Spotted[] = [];
      for (const row of rowPlaces(sheet, hand.code, hand.shape, own)) {
        const line = lineBox(sheet.id, row.into, row.at);
        if (line) here.push({ goal: { sheet: sheet.id, place: row }, box: line.box });
      }
      const first = own && finder.box(spotOf({ sheet: sheet.id, tile: own.first }));
      if (first) here.push({ goal: undefined, box: boxOf(first) });
      rows.push(...withReach(here));
    }
    // What does not take it steps back. All boxes are measured by now, so this is drawn only once.
    for (const b of open) b.dataset.open = '';
    if (!isValue) return;
    const ways = new Set<Element>(open);
    for (const b of open) for (let at = b.parentElement; at && at !== area && !ways.has(at); at = at.parentElement) ways.add(at);
    shut = [...area.querySelectorAll<HTMLElement>('.tl.is-value, .tl-chip')].filter((b) => !ways.has(b) && !b.parentElement!.closest('[data-shut]'));
    for (const b of shut) b.dataset.shut = '';
  };

  /** Where lines at this place begin. `next`: the block that would make room. */
  const lineBox = (sheet: string, into: string, at: number): { box: Box; next?: HTMLElement; mouth: HTMLElement } | undefined => {
    const owner = finder.box(`${sheet}|${into}`);
    const isArm = hand.shape === 'arm';
    const mouth = into && !isArm ? owner?.querySelector<HTMLElement>(':scope > .tl > .tl-mouth') : isArm ? owner?.querySelector<HTMLElement>(':scope > .tl') : owner;
    if (!mouth?.offsetParent) return undefined;
    const lines = [...mouth.children].filter((c): c is HTMLElement => c instanceof HTMLElement && (isArm ? c.matches('.tl-arm, .tl-foot') : c.matches('.tl-at, .tl-hollow')));
    const next = lines[at];
    const last = lines.at(-1);
    const around = boxOf(mouth);
    const top = next ? boxOf(next).top : last ? boxOf(last).bottom : around.top;
    return { box: { left: last ? boxOf(last).left : around.left, right: around.right, top, bottom: top }, ...(next && { next }), mouth };
  };

  const clear = (): void => {
    for (const b of lifted) delete b.dataset.lifted;
    for (const b of open) delete b.dataset.open;
    for (const b of shut) delete b.dataset.shut;
    room.remove();
    if (target) delete target.dataset.target;
    [lifted, open, shut, gap, target] = [[], [], [], undefined, undefined];
  };

  const lift = (alone: boolean): void => {
    clear();
    hand = take(alone);
    const all = boxes(hand);
    // More than this is never to be seen at once.
    ghost.replaceChildren(...all.slice(0, 40).map((b) => {
      const copy = b.cloneNode(true) as HTMLElement;
      for (const c of [copy, ...copy.querySelectorAll<HTMLElement>('[data-at]')]) {
        delete c.dataset.at;
        delete c.dataset.chosen;
        c.removeAttribute('id');
      }
      return copy;
    }));
    const first = all[0]?.getBoundingClientRect();
    if (first) [grip.x, grip.y] = [Math.min(from.x - first.left - (area.scrollLeft - home.left), first.width), from.y - first.top - (area.scrollTop - home.top)];
    if (first) ghost.style.width = hand.shape === 'value' ? 'max-content' : `${Math.ceil(first.width)}px`;
    // A long run would hide the place where it goes.
    grip.high = Math.min(all.at(-1) ? all.at(-1)!.getBoundingClientRect().bottom - first!.top : 30, 90);
    measure();
    if (hand.own) lifted = [...all];
    for (const b of lifted) b.dataset.lifted = '';
  };

  const mark = (next: Goal | undefined): void => {
    // Everything is looked up before anything moves, so that the page is laid out only once.
    const place = typeof next === 'object' ? next.place : undefined;
    const line = place && 'into' in place ? lineBox((next as { sheet: string }).sheet, place.into, place.at) : undefined;
    if (!line) room.remove();
    if (target) delete target.dataset.target;
    [gap, target] = [undefined, undefined];
    goal = next;
    over(next);
    if (!next || next === 'beside' || next === 'bin' || !place) return;
    const { sheet } = next;
    if ('tile' in place) {
      target = finder.box(`${sheet}|${place.tile}:${place.field}`) ?? finder.box(`${sheet}|${place.tile}~${place.field}`);
      if (target) target.dataset.target = '';
      return;
    }
    if (!line) return;
    room.style.height = `${Math.round(grip.high)}px`;
    line.mouth.insertBefore(room, line.next ?? null);
    gap = { at: rows.find((r) => r.goal?.place === place)?.box.top ?? line.box.top, high: grip.high };
  };

  const look = (): Goal | undefined => {
    const throwing = bin()?.getBoundingClientRect();
    if (throwing?.width && x >= throwing.left && x <= throwing.right && y >= throwing.top && y <= throwing.bottom) return hand.own ? 'bin' : undefined;
    if (x < view.left || x > view.right || y < view.top || y > view.bottom) return undefined;
    const [left, top] = [x - grip.x + area.scrollLeft, withoutGap(y - grip.y + area.scrollTop, gap)];
    const found = hand.shape === 'value' ? nearestPocket(holes, [[x + area.scrollLeft, y + area.scrollTop], [left + 8, top + 12]]) : nearestRow(rows, left, top);
    return found ? found.goal : 'beside';
  };

  const same = (a: Goal | undefined, b: Goal | undefined): boolean => a === b || (typeof a === 'object' && typeof b === 'object' && a.place === b.place);
  const tick = (): void => {
    frame = requestAnimationFrame(tick);
    // Near an edge the blocks come towards the hand.
    const edge = 44;
    const pull = y < view.top + edge ? y - view.top - edge : y > view.bottom - edge ? y - view.bottom + edge : 0;
    if (pull && x > view.left && x < view.right) area.scrollTop += Math.max(-edge, Math.min(edge, pull)) * 0.35;
    const next = look();
    ghost.style.transform = `translate3d(${Math.round(x - grip.x)}px, ${Math.round(y - grip.y)}px, 0)`;
    if (!same(next, goal)) mark(next);
  };

  const end = (to: Goal | undefined): void => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('blur', stop);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('keyup', key, true);
    clear();
    ghost.remove();
    cover.remove();
    delete frameOf.dataset.carry;
    over(undefined);
    done(hand, to);
  };
  const move = (e: PointerEvent): void => void ([x, y] = [e.clientX, e.clientY]);
  const up = (e: PointerEvent): void => {
    move(e);
    const to = look();
    end(to);
  };
  const stop = (): void => end(undefined);
  const key = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && e.type === 'keydown') {
      e.preventDefault();
      e.stopPropagation();
      return stop();
    }
    // The key may be pressed when the blocks are in the hand already.
    if (e.key !== 'Shift' || e.repeat || !hand.own || hand.shape === 'value') return;
    const was = goal;
    lift(e.type === 'keydown');
    mark(was && typeof was === 'object' ? undefined : was);
  };

  document.body.append(cover, ghost);
  lift(from.alone);
  frameOf.dataset.carry = hand.shape === 'value' ? 'value' : 'line';
  if (!hand.own) frameOf.dataset.carry += ' new';
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', stop);
  window.addEventListener('blur', stop);
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', key, true);
  tick();
  return { end: stop };
}
