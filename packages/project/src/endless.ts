import type { Kit } from './chips.ts';
import { Block, Reader } from './flow.ts';
import { clamp } from './math.ts';

/** Seconds in which it comes about two thirds of the way to a new speed, with its gears. */
const LAG = 0.1;
/** Seconds without a pulse after which it lets its motor go. */
const MISSED = 0.05;
/** It is looked at again after this many seconds while it turns, and sooner while its speed changes. */
const [LOOK, SOON] = [0.02, 5e-3];
/** Amperes of the small chip inside while the shaft stands still. */
const IDLE = 0.005;
/** The current follows the speed in so many steps, so that the circuit is not worked out again for nothing. */
const GRAINS = 50;

/**
 * A servo that turns without end. The length of the pulse says how fast: the middle of `pulse` stands still,
 * its ends are full speed. Between the dead band and the ends the speed grows evenly here; datasheets only give
 * both ends. Like any motor it is quicker with more volts and takes the most current while it starts.
 */
export function buildEndless({ works, socket, chip, list, vcc, gnd, plus, minus, input, bit }: Kit): void {
  const { uid, add } = socket;
  const { memory } = chip;
  const { pulse, still = 0, speed } = works.turns!;
  const { at, free, held } = works.draws!;
  const signal = input(list('signal')[0]!);
  const [middle, reach] = [(pulse![0] + pulse![1]) / 2, (pulse![1] - pulse![0]) / 2];
  // Degrees so far, its speed as a share of the full one at `at`, when that was, the share that the pulse asks for, when that began, and when the last one ended.
  memory.push(0, 0, 0, 0, 0, -1);
  let [volts, to] = [0, 0];

  const place = (): [degrees: number, share: number] => {
    const [was, share, since] = memory as [number, number, number];
    const seconds = Math.max(0, socket.now() - since);
    const rest = Math.exp(-seconds / LAG);
    const next = to + (share - to) * rest;
    return [was + speed * (to * seconds + (share - to) * LAG * (1 - rest)), Math.abs(next) < 1e-3 && !to ? 0 : next];
  };
  const settle = () => {
    const [degrees, share] = place();
    memory.splice(0, 3, degrees, share, socket.now());
    if (!bit(0) || socket.now() - memory[5]! >= MISSED) memory[3] = 0;
    to = (memory[3]! * volts * (1 - socket.sense('load') / 100)) / at;
    chip.alarm = share || to || memory[3] ? socket.now() + (Math.abs(to - share) > 0.01 ? SOON : LOOK) : Infinity;
  };
  const coarse = () => Math.round(memory[1]! * GRAINS) / GRAINS;
  add(
    new Block(uid, [plus!, minus], [vcc, gnd], ([up, down]) => {
      const share = Math.max(0, up! - down!) / at;
      const asked = Math.abs(memory[3]!);
      // What the speed is behind the one it would have without a load is what it has to pull.
      const behind = asked && share > 0.1 ? clamp(asked - (Math.sign(memory[3]!) * coarse()) / share) : 0;
      const amps = (IDLE + asked * (free / 1000 - IDLE) + (behind * (held - free)) / 1000) * Math.min(share, 2);
      return [amps, -amps];
    }),
  );
  add(new Reader(uid, [plus!, minus], [vcc, gnd], (v) => void (volts = Math.max(0, v[vcc]! - v[gnd]!))));
  chip.mark = () => `${coarse()}.${memory[3]!.toFixed(3)}`;
  chip.react = (before) => {
    if (bit(signal) && !before[signal]) memory[4] = socket.now();
    else if (!bit(signal) && before[signal] && bit(0)) {
      const width = (socket.now() - memory[4]!) * 1e6;
      // Shorter and longer ones are no signal for it.
      if (width > 300 && width < 2800) {
        settle();
        const away = width - middle;
        memory[3] = Math.sign(away) * clamp((Math.abs(away) - still / 2) / (reach - still / 2));
        memory[5] = socket.now();
      }
    }
    settle();
  };
  chip.ring = settle;
  // Longer pulses turn it against the clock, seen from above.
  chip.turn = () => {
    const [degrees, share] = place();
    return { turn: 0 - (degrees % 360), shows: ((degrees % 360) + 360) % 360, perMinute: (share * speed) / 6 };
  };
}
