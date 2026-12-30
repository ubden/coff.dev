import { senseOf } from '@coff/catalog';
import type { Kit } from './chips.ts';
import { Block, Line } from './flow.ts';
import { above, clamp } from './math.ts';

/** Shortest way from one angle to another, -180 to 180. */
const way = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** Value at `x` on a line through these points, flat outside of them. */
export function between(points: readonly (readonly [number, number])[], x: number): number {
  const next = points.findIndex(([at]) => at >= x);
  if (next < 0) return points.at(-1)![1];
  if (next === 0) return points[0]![1];
  const [[a, from], [b, to]] = [points[next - 1]!, points[next]!];
  return from + ((to - from) * (x - a)) / (b - a);
}

/** Sound: microseconds for the way to a thing one centimetre away and back, at 20 °C. */
const ECHO = 58.3;

/** Parts that measure, move or take their time. Gives false for behaviours that are none of these. */
export function buildMover(kit: Kit): boolean {
  const { works, socket, chip, list, vcc, gnd, plus, minus, watch, input, inputs, bit } = kit;
  const { uid, item, node, add } = socket;
  const { memory } = chip;

  /** An output that is held at a voltage through a resistance. `level`: volts above ground for this supply, undefined lets go. */
  const holds = (pin: string, ohms: number, level: (supply: number) => number | undefined): void => {
    const pins = plus ? [pin, plus, minus] : [pin, minus];
    add(
      new Block(uid, pins, plus ? [node(pin), vcc, gnd] : [node(pin), gnd], (at) => {
        const [o, up, down] = plus ? at : [at[0]!, 0, at[1]!];
        const volts = level(plus ? up! - down! : 0);
        const into = volts === undefined ? 0 : (o! - down! - volts) / ohms;
        // What it gives comes out of the supply, what it takes goes to ground.
        return plus ? [into, Math.max(0, -into), Math.min(0, -into)] : [into, -into];
      }),
    );
  };

  switch (works.as) {
    case 'sensor': {
      const outputs = Object.entries(works.gives!);
      outputs.forEach(([pin, g], i) => {
        // An output that holds on shows its largest value until the alarm.
        memory[i] = 0;
        const top = Math.max(...g.at.map(([, v]) => v));
        const volts = () => (memory[i] ? top : between(g.at, socket.sense(g.of)));
        holds(pin, g.ohms, (supply) => (bit(0) ? (g.share ? volts() * supply : Math.min(volts(), supply)) : undefined));
        if (!g.holds) return;
        socket.follow(() => {
          // It starts to count when what it saw is gone.
          if (between(g.at, socket.sense(g.of)) >= top) [memory[i], chip.alarm] = [1, Infinity];
          else if (memory[i] && chip.alarm === Infinity) chip.alarm = socket.now() + g.holds!;
        });
      });
      chip.ring = () => memory.fill(0);
      return true;
    }
    case 'ranger': {
      const trigger = input(list('trigger')[0]!);
      // 0: ready, 1: the sound is being sent, 2: it is under way.
      memory.push(0, 0);
      holds(list('echo')[0]!, 200, (supply) => (chip.bits[0] ? (memory[0] === 2 ? supply : 0) : undefined));
      chip.mark = () => String(memory[0]);
      chip.react = (before) => {
        if (!bit(0)) [memory[0], chip.alarm] = [0, Infinity];
        else if (bit(trigger) && !before[trigger]) memory[1] = socket.now();
        else if (!bit(trigger) && before[trigger] && !memory[0] && socket.now() - memory[1]! >= 9.5e-6) {
          memory[0] = 1;
          chip.alarm = socket.now() + 460e-6;
        }
      };
      chip.ring = () => {
        if (memory[0] !== 1) return void (memory[0] = 0);
        memory[0] = 2;
        const { max } = senseOf(item.senses!.find((s) => s.id === 'centimetres')!);
        const far = socket.sense('centimetres');
        // Nothing comes back from farther away: after 38 ms it gives up.
        chip.alarm = socket.now() + (far >= max ? 0.038 : far * ECHO * 1e-6);
      };
      return true;
    }
    case 'servo': {
      const signal = input(list('signal')[0]!);
      const { pulse, degrees, speed } = works.turns!;
      const [from, to] = pulse!;
      const needs = (item.limits.supplyMilliamps?.value ?? 200) / 1000;
      // Where the arm was, when that was, where it should go, when the pulse began, whether it moves, and when the last pulse came.
      memory.push(degrees / 2, 0, degrees / 2, 0, 0, -1);
      const place = (): number => {
        const [was, since, goal] = memory as [number, number, number];
        if (!memory[4]) return was;
        const far = goal - was;
        return was + Math.sign(far) * Math.min(Math.abs(far), speed * Math.max(0, socket.now() - since));
      };
      const settle = () => {
        const at = place();
        const goes = Math.abs(memory[2]! - at) > 0.2 && socket.now() - memory[5]! < 0.05 && chip.bits[0];
        [memory[0], memory[1], memory[4]] = [at, socket.now(), goes ? 1 : 0];
        // It looks again when it should be there, but not later than when the pulses would be missing.
        chip.alarm = goes ? socket.now() + Math.min(0.05, Math.abs(memory[2]! - at) / speed + 1e-4) : Infinity;
      };
      add(
        new Block(uid, [plus, minus], [vcc, gnd], ([up, down]) => {
          const amps = (memory[4] ? needs : 0.006) * clamp((up! - down!) / 4);
          return [amps, -amps];
        }),
      );
      chip.mark = () => `${memory[4]}`;
      chip.react = (before) => {
        if (bit(signal) && !before[signal]) memory[3] = socket.now();
        else if (!bit(signal) && before[signal] && bit(0)) {
          const width = (socket.now() - memory[3]!) * 1e6;
          // Shorter and longer ones are no signal for it.
          if (width > 300 && width < 2800) {
            const at = place();
            [memory[0], memory[1], memory[2], memory[5]] = [at, socket.now(), clamp((width - from) / (to - from)) * degrees, socket.now()];
          }
        }
        settle();
      };
      chip.ring = settle;
      // From above the arm goes against the clock while the angle grows, and stands straight up in the middle.
      chip.turn = () => ({ turn: degrees / 2 - place(), shows: place() });
      return true;
    }
    case 'stepper': {
      const coils = list('coils');
      const common = list('common')[0];
      const { degrees, speed } = works.turns!;
      const ohms = item.limits.coilOhms?.value ?? 50;
      const least = 0.5 * (item.limits.supplyVoltsMin?.value ?? item.limits.supplyVoltsMax?.value ?? 5);
      const pairs: [string, string][] = common ? coils.map((c) => [common, c]) : [[coils[0]!, coils[1]!], [coils[2]!, coils[3]!]];
      for (const [a, b] of pairs) add(new Line(uid, [a, b], [node(a), node(b)], 1 / ohms));
      // Each coil pulls the magnet to its side. A coil with two ends can pull both ways.
      const pulls = pairs.flatMap(([a, b], i) => {
        const [x, y] = [node(a), node(b)];
        const one = { at: i * 90, bit: watch((v, now) => v[x]! - v[y]! - least * (now ? 0.8 : 1)) };
        return common ? [one] : [one, { at: i * 90 + 180, bit: watch((v, now) => v[y]! - v[x]! - least * (now ? 0.8 : 1)) }];
      });
      // One turn of the magnet is four full steps. How far it has turned, since when, and where it is pulled.
      const quick = (speed / degrees) * 90;
      memory.push(0, 0, 0, 0);
      const place = (): number => {
        const [was, since, goal, pulled] = memory as [number, number, number, number];
        if (!pulled) return was;
        const far = way(goal - was);
        // Straight against it there is no force to either side.
        if (Math.abs(far) > 179) return was;
        return was + Math.sign(far) * Math.min(Math.abs(far), quick * Math.max(0, socket.now() - since));
      };
      chip.mark = () => '';
      chip.react = () => {
        const at = place();
        const on = pulls.filter((p) => bit(p.bit));
        const [x, y] = [on.reduce((s, p) => s + Math.cos((p.at * Math.PI) / 180), 0), on.reduce((s, p) => s + Math.sin((p.at * Math.PI) / 180), 0)];
        const pulled = Math.hypot(x, y) > 0.1;
        memory.splice(0, 4, at, socket.now(), pulled ? (Math.atan2(y, x) * 180) / Math.PI : 0, pulled ? 1 : 0);
      };
      chip.turn = () => {
        const turn = (place() / 90) * degrees;
        return { turn, shows: turn };
      };
      return true;
    }
    case 'encoder': {
      const [a, b] = [list('a')[0]!, list('b')[0]!];
      const lines = [a, b].map((pin) => {
        if (plus) add(new Line(uid, [pin, plus], [node(pin), vcc], 1 / 10_000));
        return add(new Line(uid, [pin, minus], [node(pin), gnd], 0));
      });
      // Quarter notches it has turned so far. Both contacts are open where it rests.
      memory.push(0);
      const show = () => {
        const phase = ((memory[0]! % 4) + 4) % 4;
        lines[0]!.passes = phase === 1 || phase === 2 ? 20 : 0;
        lines[1]!.passes = phase === 2 || phase === 3 ? 20 : 0;
      };
      const goes = () => {
        if (memory[0] !== socket.sense('notches') * 4 && chip.alarm === Infinity) chip.alarm = socket.now() + 2e-3;
      };
      chip.mark = () => String(((memory[0]! % 4) + 4) % 4);
      chip.react = show;
      socket.follow(goes);
      chip.ring = () => {
        memory[0]! += Math.sign(socket.sense('notches') * 4 - memory[0]!);
        show();
        goes();
      };
      return true;
    }
    case 'level-shifter': {
      const [high, low, above5, below3] = [list('high'), list('low'), node(list('above')[0]!), node(list('below')[0]!)];
      high.forEach((h, i) => {
        const l = low[i]!;
        const [x, y] = [node(h), node(l)];
        add(new Line(uid, [h, list('above')[0]], [x, above5], 1 / 10_000));
        add(new Line(uid, [l, list('below')[0]], [y, below3], 1 / 10_000));
        // A MOSFET with its gate at the lower supply: it opens as soon as the lower side is pulled down. Its diode does the other way.
        add(
          new Block(uid, [h, l, list('below')[0]], [x, y, below3], ([up, down, gate]) => {
            const open = clamp((gate! - down! - 1.1) / 0.8) ** 2;
            const amps = ((up! - down!) * open) / 3.5 - above(down! - up! - 0.6, 0.03);
            return [amps, -amps, 0];
          }),
        );
      });
      return true;
    }
    case 'step-driver': {
      const [step, direction] = [inputs('step')[0]!, inputs('direction')[0]!];
      const [size, off, sleep, reset] = [inputs('size'), inputs('off')[0], inputs('sleep')[0], inputs('reset')[0]];
      const power = list('power')[0]!;
      const out = list('out');
      const most = (item.limits.outputMilliampsMax?.value ?? 1000) / 1000;
      const runs = () => bit(0) && !bit(off) && bit(sleep, true) && bit(reset, true);
      // Place in the turn of the magnet, in 32nd parts of a step. It starts in the middle between two full steps.
      memory.push(16);
      [0, 90].forEach((shift, coil) => {
        const [a, b] = [out[coil * 2]!, out[coil * 2 + 1]!];
        add(
          new Block(uid, [a, b, power, minus], [node(a), node(b), node(power), gnd], ([x, y, up, down]) => {
            const volts = up! - down!;
            if (!runs() || volts < 2) return [0, 0, 0, 0];
            // It switches so fast that the coil gets just the current it should have, as far as the supply can push it.
            const want = most * Math.cos((((memory[0]! / 32) * 90 - shift) * Math.PI) / 180);
            const drop = (x! - y!) * Math.sign(want);
            const amps = want * clamp((volts - drop) / 0.5);
            const middle = ((x! + y!) / 2 - (up! + down!) / 2) / 2000;
            const takes = (Math.abs(amps) * Math.max(0, drop)) / volts;
            return [middle - amps, middle + amps, takes, -2 * middle - takes];
          }),
        );
      });
      const sizes = works.sizes ?? [1, 2, 4, 8, 16, 32, 32, 32];
      chip.react = (before, awake) => {
        if (!bit(reset, true)) memory[0] = 16;
        else if (runs() && bit(step) && !before[step] && awake) {
          const part = size.length ? sizes[size.reduce((sum, i, place) => sum + (bit(i) ? 2 ** place : 0), 0)]! : 1;
          memory[0] = (memory[0]! + (bit(direction) ? 1 : -1) * (32 / part) + 128) % 128;
        }
      };
      return true;
    }
    default:
      return false;
  }
}
