import { senseOf, type Works } from '@coff/catalog';
import type { Kit } from './chips.ts';
import { buildEndless } from './endless.ts';
import { buildFeltContact, buildGasCell, buildHeatDiode, buildPhototransistor } from './felt.ts';
import { Block, Curve, junction, Line, Reader } from './flow.ts';
import { buildFlasher } from './flasher.ts';
import { buildFuse } from './fuse.ts';
import { buildMelt } from './melt.ts';
import { above, clamp } from './math.ts';
import { buildSolenoid } from './solenoid.ts';
import { warmthOf } from './warm.ts';

/** Shortest way from one angle to another, -180 to 180. */
const way = (degrees: number): number => ((((degrees + 180) % 360) + 360) % 360) - 180;

/** Value at `x` on a line through these points, flat outside of them. */
export function between(points: readonly (readonly [number, number])[], x: number): number {
  let next = 0;
  while (next < points.length && points[next]![0] < x) next++;
  if (next === points.length) return points[next - 1]![1];
  if (next === 0) return points[0]![1];
  const [a, from] = points[next - 1]!;
  const [b, to] = points[next]!;
  return from + ((to - from) * (x - a)) / (b - a);
}

/** Volts from which on the light of a light barrier is bright enough for its other half. */
const LIGHTS = 2;
/** Sound: microseconds for the way to a thing one centimetre away and back, at 20 °C. */
const ECHO = 58.3;

/** Seconds in which a motor comes about two thirds of the way to a new speed. After three times that it is there. A fan has to turn its heavy wheel too, and one with gears mostly carries something. */
const RUN_UP = { motor: 0.05, geared: 0.1, fan: 0.12 } as const;

/** A motor that turns wants to be looked at again after this many seconds, and sooner while its speed changes. */
const LOOK = 0.02;
const SOON = 5e-3;
/** The voltage that a motor makes goes up and down in so many steps. */
const GRAINS = 2000;

/** How gently the current of a solar cell falls near its highest voltage, as a share of that voltage: from the measured curve of the Voltaic P123. */
const BEND = 0.0925;

/** Turns in a second that the eye can still follow when it sees about 30 pictures in that time. */
const FOLLOWS = 3.5;

/** Parts that measure, move or take their time. Gives false for behaviours that are none of these. */
export function buildMover(kit: Kit): boolean {
  const { works, socket, chip, list, vcc, gnd, plus, minus, watch, input, inputs, bit } = kit;
  const { uid, item, node, add } = socket;
  const { memory } = chip;

  /**
   * An output that is held at a voltage through a resistance. `level`: volts above ground for this supply,
   * undefined lets go. `sinks`: the resistance while it pulls to ground.
   */
  const holds = (pin: string, ohms: number, level: (supply: number) => number | undefined, sinks = ohms): void => {
    const pins = plus ? [pin, plus, minus] : [pin, minus];
    add(
      new Block(uid, pins, plus ? [node(pin), vcc, gnd] : [node(pin), gnd], (at) => {
        const [o, up, down] = plus ? at : [at[0]!, 0, at[1]!];
        const volts = level(plus ? up! - down! : 0);
        const into = volts === undefined ? 0 : (o! - down! - volts) / (volts > 0 ? ohms : sinks);
        // At 0 it is a way to ground in both directions. Otherwise what it gives comes out of the supply, and what it takes goes to ground.
        if (plus && volts === 0) return [into, 0, -into];
        return plus ? [into, Math.max(0, -into), Math.min(0, -into)] : [into, -into];
      }),
    );
  };

  switch (works.as) {
    case 'sensor': {
      // Two numbers for each output: what it does, and when that ends. 0: it shows what it measures, 1: it holds
      // its largest value or, as the signal of a microphone, is on its way back, 2: it notices nothing.
      const [shines, dark] = (works.lamp ?? []).map(node);
      const lamp = shines === undefined ? undefined : watch((v) => v[shines]! - v[dark!]! - LIGHTS);
      const outputs = Object.entries(works.gives!).map(([pin, g], i) => {
        const [does, ends] = [2 * i, 2 * i + 1];
        [memory[does], memory[ends]] = [0, Infinity];
        const [quiet, most] = [g.at[0]![1], Math.max(...g.at.map(([, v]) => v))];
        /** Seconds at its value, each time that it swings. */
        const up = g.lasts ?? 0.5 / (g.swings ?? 1);
        const warmth = warmthOf(works, g, socket, chip);
        const there = () => (lamp === undefined || bit(lamp) ? socket.sense(g.of) : g.at.at(-1)![0]);
        const feels = () => (warmth ? warmth.feels(there()) : g.both ? Math.abs(there()) : there());
        // Several fingers on several pads: each output looks for its own.
        const measured = () => (socket.held(g.of).length > 1 ? Math.max(...socket.held(g.of).map((value) => between(g.at, value))) : between(g.at, feels()));
        const volts = () => (g.snaps ? g.at[memory[does] === 3 ? 1 : 0]![1] : memory[does] === 0 ? measured() : memory[does] === 1 && g.holds ? most : g.swings ? Math.max(0, 2 * quiet - measured()) : quiet);
        holds(pin, g.ohms, (supply) => (bit(0) ? Math.min(g.share ? volts() * supply : volts(), Math.max(0, supply - (g.below ?? 0))) : undefined), g.sinks);
        /** What it measures has changed. */
        const look = () => {
          if (g.snaps) {
            if (feels() >= g.at[1]![0]) memory[does] = 3;
            else if (feels() <= g.at[0]![0]) memory[does] = 0;
          } else if (g.swings) {
            // In silence it does not swing, and there is nothing to work out.
            if (Math.abs(measured() - quiet) < 1e-3) [memory[does], memory[ends]] = [0, Infinity];
            else if (memory[ends] === Infinity) memory[ends] = socket.now() + up;
          } else if (g.holds && memory[does] !== 2) {
            // It starts to count when what it saw is gone.
            if (measured() >= most) [memory[does], memory[ends]] = [1, Infinity];
            else if (memory[does] && memory[ends] === Infinity) memory[ends] = socket.now() + g.holds;
          }
        };
        const end = () => {
          if (g.swings) [memory[does], memory[ends]] = [1 - memory[does]!, memory[ends]! + (memory[does] ? up : 1 / g.swings - up)];
          else if (memory[does] === 1 && g.rests) [memory[does], memory[ends]] = [2, socket.now() + g.rests];
          else [memory[does], memory[ends]] = [0, Infinity];
          look();
        };
        const stop = () => ([memory[does], memory[ends]] = [0, Infinity]);
        return { look, end, stop, ends, warmth };
      });
      const wait = () => (chip.alarm = Math.min(...outputs.map((o) => memory[o.ends]!), bit(0) ? (outputs[0]!.warmth?.next() ?? Infinity) : Infinity));
      chip.mark = () => outputs.map((o) => memory[o.ends - 1]).join('') + (works.warms ? `w${outputs[0]!.warmth!.mark()}` : '');
      if (works.warms) chip.cold = () => (bit(0) ? outputs[0]!.warmth!.left() : 0);
      chip.react = () => {
        for (const o of outputs) bit(0) ? o.look() : o.stop();
        wait();
      };
      socket.follow(() => chip.react(chip.bits, true));
      chip.ring = () => {
        for (const o of outputs) {
          if (memory[o.ends]! <= socket.now() + 1e-9) o.end();
          if (o.warmth && bit(0)) o.look();
        }
        wait();
      };
      return true;
    }
    case 'load-cell': {
      const [plus, minus, up, down] = (['plus', 'minus', 'up', 'down'] as const).map((job) => list(job)[0]!) as [string, string, string, string];
      const gives = works.gives![up]!;
      // Under a weight two of the four get longer and two shorter. `more`: its share of the change.
      for (const [a, b, more] of [[plus, up, -1], [up, minus, 1], [plus, down, 1], [down, minus, -1]] as const) {
        const one = add(new Line(uid, [a, b], [node(a), node(b)], 1 / works.ohms!));
        socket.follow(() => (one.passes = 1 / (works.ohms! * (1 + more * between(gives.at, socket.sense(gives.of))))));
      }
      return true;
    }
    case 'current-sensor': {
      const [ins, outs, out] = [list('plus'), list('minus'), list('out')[0]!];
      const [share, ohms] = [works.perAmp!, works.ohms!];
      // The legs of one side are joined inside, so the first of them stands for all.
      const block = new Block(uid, [ins[0], outs[0], out, plus, minus], [node(ins[0]!), node(outs[0]!), node(out), vcc, gnd], ([a, b, o, up, down]) => {
        const [amps, supply] = [(a! - b!) / ohms, up! - down!];
        const into = supply < 1 ? 0 : (o! - down! - supply * Math.min(0.98, Math.max(0.02, 0.5 + amps * share))) / 100;
        return [amps, -amps, into, Math.max(0, -into), Math.min(0, -into)];
      });
      // Only the magnet around the wire joins the two circuits.
      block.apart = [[0, 1], [2, 3, 4]];
      add(block);
      return true;
    }
    case 'photodiode': {
      const [anode, cathode] = [list('anode')[0]!, list('cathode')[0]!];
      // In front of the light it is an ordinary junction. The one of the BPW34 has 0.35 V while 47 µA pass.
      const forward = junction(0.35, 47e-6, 0.026);
      add(new Curve(uid, [anode, cathode], [node(anode), node(cathode)], (volts) => forward(volts) - between(works.light!, socket.sense('lux')) * 1e-6));
      return true;
    }
    case 'phototransistor':
      buildPhototransistor(kit, () => (works.light ? between(works.light, socket.sense('lux')) : 0));
      return true;
    // It hums for the chip next to it. For everything else there is a gap between its legs.
    case 'crystal':
      return true;
    case 'heat-diode':
      buildHeatDiode(kit);
      return true;
    case 'felt-contact':
      buildFeltContact(kit);
      return true;
    case 'gas-cell':
      buildGasCell(kit);
      return true;
    case 'solar': {
      const ends = [list('plus')[0]!, list('minus')[0]!] as const;
      const most = works.light!.at(-1)![1] * 1e-6;
      const forward = junction(works.volts!, most, works.volts! * BEND);
      add(new Curve(uid, [...ends], [node(ends[0]), node(ends[1])], (volts) => forward(volts) - between(works.light!, socket.sense('lux')) * 1e-6));
      return true;
    }
    case 'motor': {
      const ends = [list('plus')[0]!, list('minus')[0]!] as const;
      const [a, b] = [node(ends[0]), node(ends[1])];
      const { spins, draws } = works as { spins: [number, number][]; draws?: Works['draws'] };
      const [[x, y], [last, most]] = spins.slice(-2) as [[number, number], [number, number]];
      /** Turns in a minute at a steady voltage. */
      const rounds = (volts: number): number => Math.sign(volts) * (Math.abs(volts) > last ? most + ((most - y) * (Math.abs(volts) - last)) / (last - x) : between(spins, Math.abs(volts)));
      // Thousands of turns a minute look like nonsense in 30 pictures a second: the shaft would seem to stand still
      // or to run backwards. So a quick motor is shown slower, always by the same number: at its highest voltage it
      // is as quick as the eye can follow, and half the speed still looks like half. A slow one is shown as it is.
      const shown = Math.min(1, (FOLLOWS * 60) / rounds(item.limits.supplyVoltsMax?.value ?? last));
      // Held fast it is only the resistance of its wire. While it turns it also makes a voltage, against the one that
      // drives it: the quicker, the more. So it takes little when it runs freely, much when it starts, and brakes when
      // its two wires touch each other.
      const ohms = draws ? (draws.at / draws.held) * 1000 : 0;
      // Of the voltage of a speed its own friction needs this much, all the rest is what it makes itself.
      const rubs = draws ? (draws.free / 1000) * ohms : 0;
      const grain = draws ? draws.at / GRAINS : 0;
      const lag = RUN_UP[!draws ? 'fan' : draws.torque ? 'geared' : 'motor'];
      const coil = draws && add(new Line(uid, ends, [a, b], 1 / ohms));
      // Turns so far, the voltage its speed belongs to by now, when that was, and the volts across it since then.
      memory.push(0, 0, 0, 0);
      /** What the load on the shaft takes off the voltage. */
      const strain = () => (draws ? (socket.sense('load') / 100) * (draws.at - spins[0]![0]) : 0);
      /** Which way it turns, or would begin to turn. */
      const wayOf = (now: number, volts: number): number => Math.sign(rounds(now)) || Math.sign(volts);
      /** What pulls at its speed from here. A load also pulls while nothing drives it, between two pulses. */
      const pull = (now: number, volts: number): number => {
        const way = wayOf(now, volts);
        return (volts * way - strain()) * way;
      };
      /** Where its speed is heading from here. A load only slows it down, it never turns it back. */
      const goal = (now: number, volts: number): number => {
        const [way, to] = [wayOf(now, volts), pull(now, volts)];
        return to * way < 0 && (!rounds(now) || volts * way >= 0) ? 0 : to;
      };
      const place = (): [turns: number, now: number] => {
        const [turned, was, since, volts] = memory as [number, number, number, number];
        const seconds = socket.now() - since;
        const to = goal(was, volts);
        if (seconds <= 0 || (!rounds(was) && !rounds(to))) return [turned, seconds > 0 ? to + (was - to) * Math.exp(-seconds / lag) : was];
        // The mass of the motor evens out the voltage, so quick pulses act like their mean.
        const parts = Math.ceil(Math.min(seconds, 1) / 5e-3);
        const share = Math.exp(-seconds / parts / lag);
        let [turns, now] = [turned, was];
        for (let i = 0; i < parts; i++) {
          const heads = goal(now, volts);
          const pulls = heads ? heads : rounds(now) ? pull(now, volts) : 0;
          let next = pulls + (now - pulls) * share;
          // The load has used up what was left of its turning.
          if (!heads && next * now < 0) next = 0;
          turns += (rounds((now + next) / 2) * seconds) / parts / 60;
          now = Math.abs(next) < grain && !heads ? 0 : next;
        }
        return [turns, now];
      };
      const on = list('in')[0] === undefined ? undefined : input(list('in')[0]!);
      const runs = () => on === undefined || bit(on);
      let given = 0;
      const steps = works.steps ?? 0;
      let seen = 0;
      const note = () => {
        const [turns, now] = place();
        const volts = runs() ? given : 0;
        memory.splice(0, 4, turns, now, socket.now(), volts);
        const to = goal(now, volts);
        if (!rounds(now) && !rounds(to)) return;
        let next = coil && Math.abs(to - now) > 0.01 * draws!.at ? SOON : LOOK;
        if (steps && bit(0)) {
          // The sensors on its back see the next edge of the magnet when the shaft has come so far.
          const [at, way] = [turns * steps, rounds(now) * steps];
          const left = way > 0 ? Math.floor(at + 1e-6) + 1 - at : at - Math.ceil(at - 1e-6) + 1;
          if (way) next = Math.min(next, Math.max(1e-6, (left * 60) / Math.abs(way)));
        }
        chip.alarm = Math.min(chip.alarm, socket.now() + next);
      };
      /** Lets the circuit feel how quick it is by now, in small steps, so that states which come again are not worked out again. */
      const feel = (now: number): boolean => {
        const volts = Math.sign(now) * Math.trunc(Math.max(0, Math.abs(now) - rubs) / grain) * grain;
        if (!coil || coil.volts === volts) return false;
        coil.volts = volts;
        return true;
      };
      add(new Reader(uid, ends, [a, b], (v) => ((given = v[a]! - v[b]!), note())));
      if (on !== undefined) [chip.react, chip.share] = [note, () => Number(runs())];
      if (coil) {
        chip.react = () => void feel(place()[1]);
        chip.rest = () => {
          const to = goal(given, given);
          memory.splice(1, 3, to, socket.now(), given);
          return feel(to);
        };
        socket.follow(() => void feel(place()[1]));
      }
      chip.mark = () => `${coil ? Math.round(coil.volts / grain) : ''}${steps ? `.${seen}` : ''}`;
      // The reader asks for the next look as long as it turns.
      chip.ring = () => {
        const [turns, now] = place();
        feel(now);
        if (steps) seen = ((Math.floor(turns * steps + 1e-3) % 4) + 4) % 4;
      };
      const tacho = list('tacho')[0];
      // The wire for the speed of a fan only pulls to ground, every second time.
      if (tacho) holds(tacho, 1e6, () => (bit(0) && seen % 2 ? 0 : undefined), 60);
      else if (steps) {
        // 1 at A in the first half of a wave, at B a quarter later. Resistors on its board pull them up to its supply.
        holds(list('a')[0]!, 10_000, (supply) => (bit(0) ? (seen === 1 || seen === 2 ? supply : 0) : undefined), 30);
        holds(list('b')[0]!, 10_000, (supply) => (bit(0) ? (seen === 2 || seen === 3 ? supply : 0) : undefined), 30);
      }
      chip.turn = () => {
        const [turns, now] = place();
        const turn = ((turns * shown) % 1) * 360;
        return { turn, shows: (turn + 360) % 360, perMinute: rounds(now) };
      };
      return true;
    }
    case 'ranger': {
      const trigger = input(list('trigger')[0]!);
      const alone = list('trigger')[0] === list('echo')[0];
      // 0: ready, 1: the sound is being sent, 2: it is under way.
      memory.push(0, 0);
      // One with a single pin lets go of it when it has answered, so the board can ask again.
      holds(list('echo')[0]!, 200, (supply) => (chip.bits[0] ? (memory[0] === 2 ? supply : alone && !memory[0] ? undefined : 0) : undefined));
      if (alone) add(new Line(uid, [list('echo')[0]!, minus], [node(list('echo')[0]!), gnd], 1e-5));
      chip.mark = () => String(memory[0]);
      chip.react = (before) => {
        if (!bit(0)) [memory[0], chip.alarm] = [0, Infinity];
        else if (bit(trigger) && !before[trigger]) memory[1] = alone && memory[0] ? Infinity : socket.now();
        else if (!bit(trigger) && before[trigger] && !memory[0]) {
          const [lasted, wants] = [(socket.now() - memory[1]!) * 1e6, works.hears?.pulse ?? (alone ? 2 : 10)];
          const late = lasted < 0.95 * wants;
          chip.advice = late ? { tr: `${item.name} başlamak için en az ${wants} mikrosaniyelik bir tetik ister, gelen ${Math.round(lasted)} mikrosaniye sürdü. Programda tetik 1 iken bu kadar bekle: delayMicroseconds(${wants}).${wants > 10 ? ' NewPing gibi kütüphanelerin tetiği daha kısadır, onların yerine pulseIn ile ölç.' : ''}`, en: `${item.name} wants a trigger of at least ${wants} microseconds to begin, and this one lasted ${Math.round(lasted)}. Let the program wait that long while the trigger is 1: delayMicroseconds(${wants}).${wants > 10 ? ' Libraries like NewPing send a shorter one, so measure with pulseIn instead.' : ''}` } : undefined;
          if (late) return;
          memory[0] = 1;
          chip.alarm = socket.now() + 460e-6;
        }
      };
      chip.ring = () => {
        if (memory[0] !== 1) return void (memory[0] = 0);
        memory[0] = 2;
        const max = works.hears?.far ?? senseOf(item.senses!.find((s) => s.id === 'centimetres')!).max;
        // What is too near is heard while it still sends, and counts as the nearest it can tell.
        const far = Math.max(works.hears?.near ?? 0, socket.sense('centimetres'));
        // Nothing comes back from farther away: after a while it gives up.
        chip.alarm = socket.now() + (far >= max ? (works.hears?.lost ?? 38) * 1e-3 : far * ECHO * 1e-6);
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
      chip.turn = () => ({ turn: degrees / 2 - place(), shows: place(), ...(memory[5]! >= 0 && { goal: memory[2]! }) });
      return true;
    }
    case 'fuse':
      (works.melts ? buildMelt : buildFuse)(kit);
      return true;
    case 'flasher':
      buildFlasher(kit);
      return true;
    case 'solenoid':
      buildSolenoid(kit);
      return true;
    case 'servo-endless':
      buildEndless(kit);
      return true;
    case 'stepper': {
      const coils = list('coils');
      const common = list('common')[0];
      const { degrees, speed } = works.turns!;
      const ohms = item.limits.coilOhms?.value ?? 50;
      const pairs: [string, string][] = common ? coils.map((c) => [common, c]) : [[coils[0]!, coils[1]!], [coils[2]!, coils[3]!]];
      for (const [a, b] of pairs) add(new Line(uid, [a, b], [node(a), node(b)], 1 / ohms));
      // One turn of the magnet is four full steps. How far it has turned, since when, and where it is pulled.
      const quick = (speed / degrees) * 90;
      memory.push(0, 0, 0, 0, 0);
      const place = (): number => {
        const [was, since, goal, pulled] = memory as [number, number, number, number];
        if (!pulled) return was;
        const far = way(goal - was);
        // Straight against it there is no force to either side.
        if (Math.abs(far) > 179) return was;
        return was + Math.sign(far) * Math.min(Math.abs(far), quick * Math.max(0, socket.now() - since));
      };
      chip.mark = () => '';
      const pull = (x: number, y: number, least: number) => {
        const pulled = Math.hypot(x, y) > least ? 1 : 0;
        const goal = pulled ? (Math.atan2(y, x) * 180) / Math.PI : 0;
        if (pulled === memory[3] && Math.abs(way(goal - memory[2]!)) <= 0.01) return;
        const here = place();
        // A full step pulls a quarter turn ahead. Further than that, the magnet has not kept up with the step before.
        const late = pulled ? (Math.abs(way(goal - here)) > 100 ? 1 : -0.5) : 0;
        memory.splice(0, 5, here, socket.now(), goal, pulled, Math.min(9, Math.max(0, memory[4]! + late)));
      };
      if (common) {
        // Each coil pulls the magnet to its side, with all its force or not at all.
        const least = 0.5 * (item.limits.supplyVoltsMin?.value ?? item.limits.supplyVoltsMax?.value ?? 5);
        const pulls = pairs.map(([a, b], i) => {
          const [x, y] = [node(a), node(b)];
          return { at: (i * Math.PI) / 2, bit: watch((v, now) => v[x]! - v[y]! - least * (now ? 0.8 : 1)) };
        });
        chip.react = () => {
          const on = pulls.filter((p) => bit(p.bit));
          pull(on.reduce((s, p) => s + Math.cos(p.at), 0), on.reduce((s, p) => s + Math.sin(p.at), 0), 0.1);
        };
      } else {
        // Two coils that pull both ways and as hard as their current: small steps lie in between.
        const [[a, b], [c, d]] = pairs.map(([p, q]) => [node(p), node(q)]) as [[number, number], [number, number]];
        // Without a load a quarter of the usual current is enough.
        const least = (0.25 * (item.limits.supplyMilliamps?.value ?? 400) * ohms) / 1000;
        add(new Reader(uid, pairs[0]!, [a, b], (v) => pull(v[a]! - v[b]!, v[c]! - v[d]!, least * (memory[3] ? 0.8 : 1))));
      }
      chip.turn = () => {
        const turn = (place() / 90) * degrees;
        return { turn, shows: turn, lost: memory[4]! > 5 };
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
      const knob = item.senses?.some((s) => s.id === 'amps');
      const fixed = works.amps ?? (item.limits.outputMilliampsMax?.value ?? item.limits.switchMilliampsMax?.value ?? 1000) / 1000;
      // The current of a coil goes through one switch on its way in and through another on its way out.
      const lost = [works.drive![0]!.high, works.drive![0]!.low].reduce((sum, pairs) => sum + (pairs ? (pairs.at(-1)![0] / pairs.at(-1)![1]) * 1000 : 0), 0);
      // Resistors on the board hold these while no signal does.
      for (const id of [...list('size'), ...list('off')]) if (!works.lights?.[id]) add(new Line(uid, [id, minus], [node(id), gnd], 1 / 100_000));
      const [fault, wakes] = [list('fault')[0], list('sleep')[0]];
      if (fault && wakes) add(new Line(uid, [fault, wakes], [node(fault), node(wakes)], 1 / 10_000));
      const runs = () => bit(0) && !bit(off) && bit(sleep, true) && bit(reset, true);
      // Place in the turn of the magnet, in 32nd parts of a step. It starts in the middle between two full steps.
      memory.push(16);
      [0, 90].forEach((shift, coil) => {
        const [a, b] = [out[coil * 2]!, out[coil * 2 + 1]!];
        add(
          new Block(uid, [a, b, power, minus], [node(a), node(b), node(power), gnd], ([x, y, up, down]) => {
            const volts = up! - down!;
            if (!runs() || volts < 2) return [0, 0, 0, 0];
            // It begins softly while the supply comes up. With a sudden start a filling capacitor would find no voltage at which its current fits.
            const begun = Math.min(1, volts - 2);
            // It switches so fast that the coil gets just the current it should have, as far as the supply can push it.
            const want = (knob ? socket.sense('amps') : fixed) * Math.cos((((memory[0]! / 32) * 90 - shift) * Math.PI) / 180);
            const drop = (x! - y!) * Math.sign(want);
            // More voltage than the supply has pushes the current back. A coil alone never does that, but a flat line there would
            // make the search for the voltages jump to and fro between the two flat ends.
            const flow = begun * Math.min(Math.abs(want), (volts - drop) / lost);
            const amps = Math.sign(want) * flow;
            const middle = ((x! + y!) / 2 - (up! + down!) / 2) / 2000;
            const takes = (Math.abs(flow) * Math.max(0, drop)) / volts;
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
