import { Lsm303agr } from '../../devices/motion-lsm303agr.ts';
import { wait, type Steps } from '../later.ts';
import { int, kind } from '../native.ts';
import type { Alarm, Runner } from '../runner.ts';
import { bare, Class, hinted, Instance, Tuple, VALUE_ERROR, type Value } from '../value.ts';
import { gridOf, paint, scroll } from './display.ts';
import { RUN_MIC } from './pins.ts';

/** What the micro:bit feels: how it is held and moved, where north is, and how loud it is. */

/** Events of one kind: the last ones in a row, and those that came since somebody asked for them. */
class Events<T> {
  list: T[] = [];
  readonly fresh = new Set<T>();
  private readonly most: number;
  constructor(most: number) {
    this.most = most;
  }
  add(one: T): void {
    this.fresh.add(one);
    if (this.list.length < this.most) this.list.push(one);
  }
  was(one: T): boolean {
    this.list = [];
    return this.fresh.delete(one);
  }
  all(): Tuple {
    const { list } = this;
    this.list = [];
    return new Tuple(list);
  }
}

// ---- motion

const INNER_SDA = 30;
const chipOf = (m: Runner): Lsm303agr | undefined => m.world.bus.at(INNER_SDA).map((c) => c.device).find((d) => d instanceof Lsm303agr);

/** What 1 g is in the numbers of the board. */
const G = 1024;
const GESTURES = ['', 'up', 'down', 'left', 'right', 'face up', 'face down', 'freefall', '2g', '3g', '6g', '8g', 'shake'];
/** The board looks 50 times a second. */
const SAMPLE = 20_000;
/** A new position counts after so many looks that say the same. */
const SURE = 5;
const TILT = 800;
const FALL = 400;
const SHAKE = 400;
/** So many turns of the direction are a shake. Each one is forgotten after so many looks, and after a shake there is a rest. */
const TURNS = 4;
const FORGET = 10;
const REST = 30;
const KNOCKS = [[2048, '2g'], [3072, '3g'], [6144, '6g'], [8192, '8g']] as const;

interface Motion {
  range: number;
  values: [number, number, number];
  /** What it is now, what it may become, and how many looks said so. */
  now: string;
  next: string;
  same: number;
  events: Events<string>;
  sides: boolean[];
  turns: number;
  timer: number;
  rests: boolean;
  calm: number;
  knocked: Set<string>;
  alarm: Alarm | undefined;
}

function look(m: Runner, s: Motion): void {
  m.sync();
  const pull = chipOf(m)?.sides.pull ?? [0, 0, 0];
  const most = s.range * G;
  s.values = pull.map((g) => Math.trunc(Math.max(-most, Math.min(most, g * G))) + 0) as Motion['values'];
  const [x, y, z] = s.values;
  const force = Math.hypot(x, y, z);
  if (force > KNOCKS[0][0]) {
    for (const [least, name] of KNOCKS) {
      if (force <= least || s.knocked.has(name)) continue;
      s.knocked.add(name);
      s.events.add(name);
    }
    s.calm = 0;
  } else if (++s.calm > SURE) s.knocked.clear();

  let turned = false;
  s.values.forEach((v, i) => {
    if (!(s.sides[i] ? v < -SHAKE : v > SHAKE)) return;
    s.sides[i] = !s.sides[i];
    turned = true;
  });
  if (turned && s.turns < TURNS) {
    if (++s.turns === 1) s.timer = 0;
    if (s.turns === TURNS) {
      s.rests = true;
      s.timer = 0;
      s.now = 'shake';
      s.events.add('shake');
      return;
    }
  }
  if (s.turns && ++s.timer >= (s.rests ? REST : FORGET)) {
    s.timer = 0;
    s.turns = s.rests ? 0 : s.turns - 1;
    s.rests = false;
  }
  const posture = force < FALL ? 'freefall' : x < -TILT ? 'left' : x > TILT ? 'right' : y < -TILT ? 'down' : y > TILT ? 'up' : z < -TILT ? 'face up' : z > TILT ? 'face down' : '';
  s.same = posture === s.next ? s.same + 1 : 0;
  s.next = posture;
  if (s.next === s.now || s.same < SURE) return;
  s.now = s.next;
  if (s.now) s.events.add(s.now);
}

/** The chip wakes up when a program asks it for the first time. */
function motion(m: Runner): Motion {
  const s = m.keep('microbit motion', (): Motion => ({ range: 2, values: [0, 0, 0], now: '', next: '', same: 0, events: new Events(16), sides: [false, false, false], turns: 0, timer: 0, rests: false, calm: 0, knocked: new Set(KNOCKS.map(([, name]) => name)), alarm: undefined }));
  m.took(4);
  if (!s.alarm) {
    const again = (): void => {
      look(m, s);
      s.alarm = m.at(m.time + SAMPLE, again);
    };
    again();
  }
  return s;
}
const gesture = (v: Value): string => {
  const name = bare(v);
  if (typeof name === 'string' && GESTURES.includes(name)) return name;
  return hinted(VALUE_ERROR, `"${String(name)}" diye bir hareket yok. Bunlardan biri yazılır: "up", "down", "left", "right", "face up", "face down", "freefall", "shake", "3g", "6g", "8g".`, `There is no gesture "${String(name)}". Write one of these: "up", "down", "left", "right", "face up", "face down", "freefall", "shake", "3g", "6g", "8g".`, 'invalid gesture');
};

const axis = (i: 0 | 1 | 2) => (m: Runner) => motion(m).values[i];
export const ACCELEROMETER = new Instance(
  kind('MicroBitAccelerometer', undefined, {
    'get_x()': axis(0),
    'get_y()': axis(1),
    'get_z()': axis(2),
    'get_values()': (m: Runner) => m.tuple(motion(m).values),
    'get_strength()': (m: Runner) => Math.trunc(Math.hypot(...motion(m).values)),
    'current_gesture()': (m: Runner) => motion(m).now,
    'is_gesture(name, /)': (m: Runner, _: Value, v: Value) => gesture(v) === motion(m).now,
    'was_gesture(name, /)': (m: Runner, _: Value, v: Value) => {
      const name = gesture(v);
      return motion(m).events.was(name);
    },
    'get_gestures()': (m: Runner) => motion(m).events.all(),
    // The chip knows 2, 4 and 8 g and takes the next one that is large enough.
    'set_range(value, /)': (m: Runner, _: Value, v: Value) => {
      const g = int(v);
      motion(m).range = g <= 2 ? 2 : g <= 4 ? 4 : 8;
    },
  }),
);

// ---- north

/** Boards whose compass has been set. They keep it when the program starts again. */
const calibrated = new WeakSet<object>();
/** Nanotesla in one microtesla. */
const NANO = 1000;
const north = (m: Runner): number[] => {
  m.sync();
  m.took(4);
  return (chipOf(m)?.sides.north ?? [0, 0, 0]).map((v) => Math.round(v * NANO) + 0);
};
function* calibrate(m: Runner): Steps {
  m.world.note('microbit compass', 'Pusula ilk kullanımda ayarlanır. Gerçek kartta 25 ışığın hepsi yanana kadar kartı her yöne eğersin. Burada ışıklar kendiliğinden dolar.', 'The compass has to be set the first time it is used. On the real board you tilt it in all directions until all 25 lights are on. Here the lights fill up by themselves.');
  yield* scroll(m, 'TILT TO FILL SCREEN', 50);
  for (let n = 1; n <= 25; n++) {
    paint(m, Array.from({ length: 25 }, (_, i) => (i < n ? 9 : 0)));
    yield* wait(m.time + 80_000);
  }
  paint(m, new Array<number>(25).fill(0));
  calibrated.add(m.world);
  return null;
}
const side = (i: 0 | 1 | 2) => (m: Runner) => north(m)[i]!;
export const COMPASS = new Instance(
  kind('MicroBitCompass', undefined, {
    *'calibrate()'(m: Runner): Steps {
      return yield* calibrate(m);
    },
    'is_calibrated()': (m: Runner) => calibrated.has(m.world),
    'clear_calibration()': (m: Runner) => void calibrated.delete(m.world),
    *'heading()'(m: Runner): Steps {
      if (!calibrated.has(m.world)) yield* calibrate(m);
      m.sync();
      return Math.trunc((((gridOf(m)?.site.sense('heading') ?? 0) % 360) + 360) % 360);
    },
    'get_x()': side(0),
    'get_y()': side(1),
    'get_z()': side(2),
    'get_field_strength()': (m: Runner) => Math.round(Math.hypot(...north(m))),
  }),
);

// ---- sound

class SoundEvent extends Instance {
  readonly name: string;
  constructor(cls: Class, name: string) {
    super(cls);
    this.name = name;
  }
}
export const SOUND_EVENT = kind('MicroBitSoundEvent', undefined, { '__repr__()': (_: Runner, e: SoundEvent) => `SoundEvent('${e.name}')` });
const [LOUD, QUIET, CLAP] = ['loud', 'quiet', 'clap'].map((name) => new SoundEvent(SOUND_EVENT, name)) as [SoundEvent, SoundEvent, SoundEvent];
for (const [name, e] of Object.entries({ LOUD, QUIET, CLAP })) SOUND_EVENT.attrs.set(name, e);

/** The board gives 0 to 35 dB and 255 to 100 dB. */
const DB = [35, 100] as const;
interface Ear {
  /** From here on it is loud, and below here it is quiet: 85 and 65 dB. */
  high: number;
  low: number;
  state: SoundEvent | undefined;
  events: Events<SoundEvent>;
  alarm: Alarm | undefined;
}
const level = (m: Runner): number => {
  m.sync();
  return Math.round(Math.max(0, Math.min(1, (gridOf(m)?.site.sense('loudness') ?? 0) / 100)) * 255);
};
/** The microphone gets its power when a program asks it for the first time, and its red light goes on. */
function ear(m: Runner): Ear {
  const s = m.keep('microbit ear', (): Ear => ({ high: 196, low: 118, state: undefined, events: new Events(8), alarm: undefined }));
  m.took(4);
  if (s.alarm) return s;
  m.sync();
  m.world.drive(RUN_MIC, 'high');
  const listen = (): void => {
    const now = level(m);
    const next = now > s.high ? LOUD : now < s.low ? QUIET : undefined;
    if (next && next !== s.state) {
      s.state = next;
      s.events.add(next);
    }
    s.alarm = m.at(m.time + SAMPLE, listen);
  };
  listen();
  return s;
}
const event = (v: Value): SoundEvent => {
  const e = bare(v);
  return e instanceof SoundEvent ? e : hinted(VALUE_ERROR, 'Burada SoundEvent.LOUD ya da SoundEvent.QUIET yazılır.', 'Write SoundEvent.LOUD or SoundEvent.QUIET here.', 'invalid sound');
};
const noClap = (m: Runner, e: SoundEvent): void => {
  if (e === CLAP) m.world.note('microbit clap', 'Simülatör alkışı tanımaz, yalnız sesin yüksekliğini bilir. SoundEvent.LOUD yaz, gerçek kartta da alkışla çalışır.', 'The simulator does not know a clap, only how loud it is. Write SoundEvent.LOUD, which works with a clap on the real board, too.');
};
export const MICROPHONE = new Instance(
  kind('MicroBitMicrophone', undefined, {
    'sound_level()': (m: Runner) => (ear(m), level(m)),
    'sound_level_db()': (m: Runner) => (ear(m), m.float(DB[0] + ((DB[1] - DB[0]) * level(m)) / 255)),
    'current_event()': (m: Runner) => ear(m).state ?? QUIET,
    'is_event(event, /)': (m: Runner, _: Value, v: Value) => {
      const e = event(v);
      noClap(m, e);
      return (ear(m).state ?? QUIET) === e;
    },
    'was_event(event, /)': (m: Runner, _: Value, v: Value) => {
      const e = event(v);
      noClap(m, e);
      return ear(m).events.was(e);
    },
    'get_events()': (m: Runner) => ear(m).events.all(),
    'set_threshold(event, value, /)': (m: Runner, _: Value, v: Value, value: Value) => {
      const e = event(v);
      if (e === CLAP) hinted(VALUE_ERROR, 'Sınır yalnız SoundEvent.LOUD ve SoundEvent.QUIET için ayarlanır.', 'Only SoundEvent.LOUD and SoundEvent.QUIET have a threshold.', 'invalid sound');
      const n = Math.max(0, Math.min(255, int(value)));
      const s = ear(m);
      // One of them moves when the two would cross.
      if (e === LOUD) Object.assign(s, { high: n, low: Math.min(s.low, n - 1) });
      else Object.assign(s, { low: n, high: Math.max(s.high, n + 1) });
    },
  }),
);
