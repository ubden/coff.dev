import { int, type Table } from '../native.ts';
import { wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { bare, hinted, VALUE_ERROR, type Value } from '../value.ts';
import { darken, relight } from './display.ts';
import { SchoolButton, SchoolPin } from './pins.ts';
import { silence } from './sound.ts';
import { nextCall, pauseCalls } from './every.ts';

/** The module `power`: the board sleeps and takes little out of its battery. */

export const POWER: Table = {
  *'off()'(m: Runner): Steps {
    silence(m);
    darken(m);
    m.world.nap = 'deep';
    m.world.note('microbit off', 'power.off() kartı kapattı. Onu yalnız arkadaki RESET düğmesi uyandırır: programı yeniden başlat.', 'power.off() has switched the board off. Only the RESET button on its back wakes it up: start the program again.');
    m.stopAll();
    return yield* wait(Infinity);
  },
  *'deep_sleep(ms=None, wake_on=None, run_every=True)'(m: Runner, ms: Value, on: Value, every: Value): Steps {
    const list = on === null ? [] : (m.items(bare(on)) ?? [on]);
    const sources = list.map((v) => {
      const o = bare(v);
      if (o instanceof SchoolButton || o instanceof SchoolPin) return o.n;
      return hinted(VALUE_ERROR, 'wake_on için bir düğme ya da pin yaz: power.deep_sleep(wake_on=button_a). Birkaç tanesi parantez içinde yazılır: wake_on=(button_a, pin0)', 'Write a button or a pin for wake_on: power.deep_sleep(wake_on=button_a). Several go in brackets: wake_on=(button_a, pin0)', 'expecting a pin or button');
    });
    const calls = m.truth(every);
    if (ms === null && !sources.length && !(calls && nextCall(m))) m.world.note('microbit sleep', 'Kartı uyandıracak bir şey yazılmadı. Süre ya da düğme ver: power.deep_sleep(5000) ya da power.deep_sleep(wake_on=button_a)', 'Nothing was given that wakes the board up. Write a time or a button: power.deep_sleep(5000) or power.deep_sleep(wake_on=button_a)');
    const before = m.time;
    silence(m);
    darken(m);
    if (!calls) pauseCalls(m, true);
    m.world.nap = 'light';
    // It wakes up when one of them changes.
    m.sync();
    const now = sources.map((n) => m.world.level(n));
    yield* wait(ms === null ? Infinity : before + Math.max(0, int(ms)) * 1000, () => {
      m.sync();
      return sources.some((n, i) => m.world.level(n) !== now[i] || m.world.touched(n)) ? true : undefined;
    });
    m.world.nap = undefined;
    if (!calls) pauseCalls(m, false);
    relight(m);
    return null;
  },
};
