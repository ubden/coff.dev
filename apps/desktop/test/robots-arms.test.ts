import { noteOf, type AllHands } from '@coff/project';
import { anglesFor, type Arm, type Biped, type Hand } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { drive } from './drive.ts';

/** The angles at the ends of each knob, as in the programs: base, shoulder, elbow, claw. */
const LEAST = [0, 60, 10, 50];
const MOST = [180, 150, 100, 90];
const [OPEN, SHUT] = [80, 52];

/** Knobs turned so that the fingers go to a place in front of the arm, to its left and above the table. */
function knobs(ahead: number, left: number, z: number, claw: number): AllHands {
  const { base, shoulder, elbow } = anglesFor(ahead, left, z)!;
  return new Map([base, shoulder, elbow, claw].map((v, i) => [`knob${i + 1}`, { turned: (v - LEAST[i]!) / (MOST[i]! - LEAST[i]!) }]));
}

describe('arms, a hand and a dancer', () => {
  it('robot-knobs lets a person carry the cube to the square', () => {
    const poses: [seconds: number, hands: AllHands][] = [
      [0, knobs(160, 0, 75, OPEN)],
      [2, knobs(160, 0, 15, OPEN)],
      [4, knobs(160, 0, 15, SHUT)],
      [5, knobs(160, 0, 75, SHUT)],
      [6.5, knobs(0, 160, 75, SHUT)],
      [9, knobs(0, 160, 15, SHUT)],
      [11, knobs(0, 160, 15, OPEN)],
      [12, knobs(0, 160, 75, OPEN)],
    ];
    let quickest = 0;
    let before = 90;
    const { robot } = drive('robot-knobs', 13.5, (life, bench) => {
      const { base } = (life.robot as Arm).angles;
      if (bench.time > 1) quickest = Math.max(quickest, Math.abs(base - before));
      before = base;
      return poses.length && bench.time >= poses[0]![0] ? poses.shift()![1] : undefined;
    });
    expect((robot as Arm).holds).toBeUndefined();
    expect(robot.done).toBe(1);
    // The base never jumps, although the knob did.
    expect(quickest).toBeLessThan(3);
  }, 60_000);

  it('robot-teach learns a move from a person, and still knows it after the power was gone', () => {
    const shown = [knobs(160, 0, 75, OPEN), knobs(160, 0, 15, OPEN), knobs(160, 0, 15, SHUT), knobs(160, 0, 75, SHUT), knobs(0, 160, 75, SHUT), knobs(0, 160, 15, SHUT), knobs(0, 160, 15, OPEN), knobs(0, 160, 75, OPEN)];
    const press = (hands: AllHands): AllHands => new Map([...hands, ['button', { closed: [0] }]]);
    // The person turns the knobs, waits for the arm and presses the button for a moment. A long press comes at the end.
    const does: [seconds: number, hands: AllHands][] = shown.flatMap((hands, i): [number, AllHands][] => [[2.5 * i + 0.5, hands], [2.5 * i + 2.7, press(hands)], [2.5 * i + 2.85, hands]]);
    const rest = shown.at(-1)!;
    does.push([22.5, press(rest)], [23.5, rest]);
    let taught = 0;
    const { robot } = drive('robot-teach', 32, (life, bench, rig) => {
      if (!taught && bench.time > 21) {
        taught = life.robot.done;
        life.robot.putCube(0, [490, 280]);
        rig.controllers[0]!.reset();
      }
      return does.length && bench.time >= does[0]![0] ? does.shift()![1] : undefined;
    });
    expect(taught).toBe(1);
    expect(robot.done).toBe(1);
    expect((robot as Arm).holds).toBeUndefined();
  }, 60_000);

  it('robot-sorter puts every cube on the square of its colour', () => {
    let held = 0;
    const seen = new Set<string>();
    const { robot } = drive('robot-sorter', 20, (life) => {
      const { holds } = life.robot as Arm;
      if (holds) seen.add(holds.cube.look);
      if (holds) held++;
    });
    expect([...seen].sort()).toEqual(['blue', 'green', 'red']);
    expect(held).toBeGreaterThan(1000);
    expect(robot.done).toBe(3);
  }, 60_000);

  it('robot-sorter goes by the colour and not by the place of a cube', () => {
    const { robot } = drive('robot-sorter', 20, (life, bench) => {
      // Before the arm comes, somebody swaps the first two cubes and puts them down a little beside their marks.
      if (bench.time < 0.02) {
        life.robot.putCube(0, [483, 383]);
        life.robot.putCube(1, [494, 324]);
      }
    });
    expect(robot.done).toBe(3);
  }, 60_000);

  const tower = (robot: Arm): string[] => [...robot.cubes].sort((a, b) => a.z - b.z).map(({ cube, x, y, z }) => (Math.hypot(x - 330, y - 440) < 8 ? `${cube.look} ${Math.round(z / 30)}` : `${cube.look} beside`));

  it('robot-tower stacks three cubes on the square', () => {
    const { robot } = drive('robot-tower', 20);
    expect(tower(robot as Arm)).toEqual(['red 0', 'green 1', 'blue 2']);
    expect((robot as Arm).holds).toBeUndefined();
  }, 60_000);

  it('robot-tower also stacks cubes that stand a little beside their marks', () => {
    const { robot } = drive('robot-tower', 20, (life, bench) => {
      if (bench.time < 0.02) {
        life.robot.putCube(0, [498, 286]);
        life.robot.putCube(1, [461, 356]);
        life.robot.putCube(2, [463, 196]);
      }
    });
    expect(tower(robot as Arm)).toEqual(['red 0', 'green 1', 'blue 2']);
  }, 60_000);

  it('robot-puppet bends each finger with its own knob and counts the open ones', () => {
    const turn = (...turned: number[]): AllHands => new Map(turned.map((v, i) => [`knob${i + 1}`, { turned: v }]));
    // Index and middle finger, then only the thumb, then all, then little finger and index.
    const plan = [turn(1, 0, 0, 1, 1), turn(0, 1, 1, 1, 1), turn(0, 0.05, 0, 0.1, 0), turn(0.9, 0.1, 1, 1, 0)];
    const seen: string[] = [];
    let step = 0;
    let said = '';
    drive('robot-puppet', 8.1, (life, bench, rig) => {
      said = rig.controllers[0]!.text;
      if (bench.time < 2 * step) return undefined;
      const hand = life.robot as Hand;
      if (step) seen.push(`${hand.sign} ${hand.count}`);
      return plan[step++];
    });
    expect(seen).toEqual(['scissors 2', 'thumbUp 1', 'paper 5', 'horns 2']);
    // The same numbers stand in the serial monitor, each one only when it changes.
    const told = (said.match(/\d+/g) ?? []).map(Number);
    expect(told).toEqual(expect.arrayContaining([2, 1, 5]));
    expect(told.at(-1)).toBe(2);
    expect(told.length).toBeLessThan(16);
  }, 60_000);

  it('robot-dance steps, sways and turns to its own song and never falls', () => {
    const song: string[] = [];
    const lifted = new Set<number>();
    let fell = false;
    let heading = 0;
    let before = 0;
    let rubbed = false;
    const { robot } = drive('robot-dance', 13.8, (life, bench) => {
      const biped = life.robot as Biped;
      // Another start than in the lesson: the dance does not depend on it.
      if (bench.time < 0.02) biped.put(800, 300, 1);
      if (bench.time < 1) before = biped.pose.a;
      heading += Math.atan2(Math.sin(biped.pose.a - before), Math.cos(biped.pose.a - before));
      before = biped.pose.a;
      fell ||= biped.lies;
      rubbed ||= biped.rubs;
      if (biped.feet[0] === 1) lifted.add(biped.touching.slice(0, 4).some(Boolean) ? 1 : 0);
      const sound = bench.sound('buzzer');
      const note = sound?.hertz && noteOf(sound.hertz)?.en;
      if (note && note !== song.at(-1)) song.push(note);
    });
    // Two equal notes in a row count once.
    expect(song.slice(0, 21).join(' ')).toBe('E F G F E D C D E D E F G F E D C D E D C');
    expect(fell).toBe(false);
    expect([...lifted].sort()).toEqual([0, 1]);
    // About 60 degrees to the left in one song, in turns so small that the feet never hit each other.
    expect((heading * 180) / Math.PI).toBeGreaterThan(50);
    expect((heading * 180) / Math.PI).toBeLessThan(75);
    expect(rubbed).toBe(false);
    expect(Math.hypot(robot.pose.x - 800, robot.pose.y - 300)).toBeLessThan(120);
  }, 60_000);
});
