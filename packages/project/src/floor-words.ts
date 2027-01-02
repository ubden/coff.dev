import type { Text } from '@coff/catalog';
import type { Drive, Things } from './drive.ts';
import type { Scene } from './scene.ts';

// What a step did to the floor of a robot or to an everyday place, for the list of steps. Found by comparing both ends.

const both = (tr: string, en: string): Text => ({ tr, en });
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What the things on a floor are called, one and several of them. */
const NAMES: Record<keyof Things, readonly [one: Text, many: Text]> = {
  walls: [both('duvar ya da kutu', 'wall or box'), both('duvar ve kutu', 'walls and boxes')],
  stripes: [both('çizgi', 'line'), both('çizgi', 'lines')],
  lamps: [both('lamba', 'lamp'), both('lamba', 'lamps')],
  cubes: [both('küp', 'cube'), both('küp', 'cubes')],
  goals: [both('hedef kare', 'goal square'), both('hedef kare', 'goal squares')],
  hills: [both('tepe ya da çukur', 'hill or hollow'), both('tepe ve çukur', 'hills and hollows')],
  targets: [both('hedef', 'target'), both('hedef', 'targets')],
  free: [both('yuvarlanan şey', 'loose thing'), both('yuvarlanan şey', 'loose things')],
  areas: [both('başka zemin', 'other ground'), both('başka zemin', 'other grounds')],
  ramps: [both('rampa', 'ramp'), both('rampa', 'ramps')],
  finds: [both('aranacak şey', 'thing to find'), both('aranacak şey', 'things to find')],
};
const KINDS = Object.keys(NAMES) as (keyof Things)[];

const called = (counts: readonly (readonly [keyof Things, number])[]): Text => {
  if (counts.length !== 1) {
    const all = counts.reduce((sum, [, n]) => sum + n, 0);
    return both(`${all} şey`, `${all} things`);
  }
  const [kind, n] = counts[0]!;
  const [one, many] = NAMES[kind];
  return n === 1 ? one : both(`${n} ${many.tr}`, `${n} ${many.en}`);
};

/** What changed on the floor. Undefined when it was something else about the robot. */
export function tellFloor(before: Drive | undefined, after: Drive | undefined): Text | undefined {
  if (!before || !after) return after ? both('Devre robot oldu', 'The circuit became a robot') : before && both('Devre artık robot değil', 'The circuit is no robot any more');
  if (before.place !== after.place) return both('Robot başka bir yere gitti', 'The robot went to another place');
  if (!same(before.start, after.start) && same(before.things, after.things)) return both('Başlangıç yeri değişti', 'Changed where it starts');
  if (same(before.things, after.things)) return undefined;
  if (!after.things) return both('Zemin ilk hâline döndü', 'The floor is as it was at first');
  // The ready things of a place are not in the project, so there is nothing to count against.
  if (!before.things) return both('Zemin değişti', 'Changed the floor');
  const [old, now] = [before.things, after.things];
  const more = KINDS.flatMap((k): [keyof Things, number][] => ((now[k]?.length ?? 0) > (old[k]?.length ?? 0) ? [[k, now[k]!.length - (old[k]?.length ?? 0)]] : []));
  const less = KINDS.flatMap((k): [keyof Things, number][] => ((now[k]?.length ?? 0) < (old[k]?.length ?? 0) ? [[k, old[k]!.length - (now[k]?.length ?? 0)]] : []));
  const say = (tr: string, en: string, what: Text) => both(`${tr}: ${what.tr}`, `${en}: ${what.en}`);
  if (more.length) return say('Zemine eklendi', 'Added to the floor', called(more));
  if (less.length) return say('Zeminden silindi', 'Taken from the floor', called(less));
  const changed = KINDS.flatMap((k): [keyof Things, number][] => {
    const n = (now[k] ?? []).filter((one, i) => !same(one, old[k]?.[i])).length;
    return n ? [[k, n]] : [];
  });
  return say('Zeminde değişti', 'Changed on the floor', called(changed));
}

/** What changed about an everyday place. */
export function tellScene(before: Scene | undefined, after: Scene | undefined): Text {
  if (!before || !after) return after ? both('Devre bir yere girdi', 'The circuit came into a place') : both('Devre yerinden çıktı', 'The circuit left its place');
  if (before.place !== after.place) return both('Başka bir yere geçildi', 'Went to another place');
  if (!same(before.jobs, after.jobs)) return both('Parçaların işi değişti', 'Changed what the parts do');
  if (before.weather !== after.weather) return both('Hava değişti', 'Changed the weather');
  if (before.day !== after.day || before.set?.hour !== after.set?.hour) return both('Günün saati değişti', 'Changed the time of day');
  return both('Yerin ayarı değişti', 'Changed a setting of the place');
}
