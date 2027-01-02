import type { AllHands } from '@coff/project';
import type { SceneLife } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { liveLesson, type Placelike } from './scene.ts';

// The examples in everyday places. Their own checks look at the circuit, these look at what it did to the world.
const fact = (life: SceneLife, name: string): number | string => {
  const value = life.model.facts().find((f) => f.name.en === name)!.value;
  return typeof value === 'number' ? value : value.en;
};
const number = (life: SceneLife, name: string) => fact(life, name) as number;
const hold = (uid: string, ...closed: number[]): AllHands => new Map([[uid, { closed }]]);
/** Does each thing once, when its second has come. */
const plan = (...steps: [at: number, does: (now: Placelike) => void][]) => {
  const left = [...steps];
  return (now: Placelike) => {
    while (left[0] && now.bench.time >= left[0][0]) left.shift()![1](now);
  };
};
const act = (id: string) => ({ life }: Placelike) => life.model.act(id);
const press = (uid: string, at: number, seconds = 0.2): [number, (now: Placelike) => void][] => [[at, (now) => now.person(hold(uid, 0))], [at + seconds, (now) => now.person(new Map())]];
const told = (life: SceneLife) => life.model.story.map((s) => s.en).join(' ');

describe('examples in everyday places', () => {
  it('garage-door-knows-its-ends: opens all the way, lets the car in and shuts behind it', () => {
    const open: [number, number][] = [];
    const steps = plan(...press('button', 0.5), [3.6, act('come')], ...press('button', 9), ...press('button', 12), ...press('button', 13));
    const life = liveLesson('garage-door-knows-its-ends', 15.5, (now) => {
      steps(now);
      open.push([now.bench.time, number(now.life, 'Door open')]);
    });
    const at = (t: number) => open.find(([time]) => time >= t)![1];
    expect(at(0.4)).toBe(0);
    // Its own end switch stops the motor there, and it does not push any longer.
    expect(at(3.5)).toBeGreaterThanOrEqual(97);
    expect(at(11.9)).toBeLessThanOrEqual(3);
    // The press in the middle of the way holds it where it is.
    expect(at(14)).toBe(at(15));
    expect(at(15)).toBeGreaterThan(20);
    expect(fact(life, 'Car')).toBe('in the garage');
    expect([...life.model.loads.values()].every((l) => l < 100)).toBe(true);
  });

  it('crossing-you-can-hear: people get across while the cars wait', () => {
    let ticks = 0;
    let was = 0;
    const life = liveLesson('crossing-you-can-hear', 40, ({ life }) => {
      const now = life.powers.get('sound')?.share ?? 0;
      if (now > 0 && !was) ticks++;
      was = now;
    });
    expect(number(life, 'People that crossed')).toBeGreaterThanOrEqual(1);
    expect(number(life, 'Cars that went by')).toBeGreaterThanOrEqual(1);
    expect(ticks).toBeGreaterThan(5);
    expect(told(life)).toBe('');
  });

  it('street-lamps-that-save: brighter for somebody who walks by at night, and dark by day', () => {
    const night: number[] = [];
    const day: number[] = [];
    const life = liveLesson('street-lamps-that-save', 60, ({ life }) => {
      const { lux } = life.model.sky;
      const level = life.powers.get('lamp2')?.share ?? 0;
      // The lamps may wait for a moment when it gets dark.
      if (lux < 0.5) night.push(level);
      if (lux > 2000) day.push(level);
    });
    expect(life.crew.get('near')?.uid).toBe('pir');
    expect(Math.max(...day)).toBeLessThan(0.05);
    const sorted = night.toSorted((a, b) => a - b);
    expect(sorted.at(0)).toBeGreaterThan(0.05);
    expect(sorted.at(-1)! / sorted.at(0)!).toBeGreaterThan(3);
    expect(number(life, 'Wasted in daylight')).toBeLessThan(0.5);
  });

  it('just-enough-heat: comes to the wanted warmth and stays there', () => {
    const late: number[] = [];
    let wanted = 0;
    const steps = plan([0, (now) => now.person(new Map([['knob', { turned: 0.6 }]]))]);
    const life = liveLesson('just-enough-heat', 420, (now) => {
      steps(now);
      wanted = Number(/wanted ([\d.]+)/.exec(now.rig.controllers[0]!.news())?.[1] ?? wanted);
      if (now.bench.time > 330) late.push(number(now.life, 'Inside'));
    });
    expect(life.crew.get('heater')?.uid).toBe('relay');
    const mean = late.reduce((a, b) => a + b, 0) / late.length;
    expect(wanted).toBeGreaterThan(20);
    expect(Math.abs(mean - wanted)).toBeLessThan(0.5);
    expect(Math.max(...late) - Math.min(...late)).toBeLessThan(2);
  });

  it('greenhouse-three-helpers: waters dry soil without a flood and opens the roof in the heat', () => {
    const roof: number[] = [];
    const steps = plan([1, act('dry')]);
    const life = liveLesson('greenhouse-three-helpers', 90, (now) => {
      steps(now);
      roof.push(number(now.life, 'Roof window open'));
    });
    expect(number(life, 'Water in the soil')).toBeGreaterThan(38);
    expect(number(life, 'Water in the soil')).toBeLessThan(75);
    expect(number(life, 'Ran out below')).toBe(0);
    expect(Math.max(...roof)).toBeGreaterThan(20);
    expect(number(life, 'In the greenhouse')).toBeLessThan(40);
  });

  it('two-floats-one-tank: never runs over and never runs dry', () => {
    const level: number[] = [];
    let starts = 0;
    let was = 0;
    const life = liveLesson('two-floats-one-tank', 200, ({ life }) => {
      level.push(number(life, 'Height of the water'));
      const now = life.powers.get('pump')?.share ?? 0;
      if (now > 0.5 && was <= 0.5) starts++;
      was = now;
    });
    expect(life.crew.get('low')?.uid).toBe('bottom');
    expect(number(life, 'Water that ran over')).toBe(0);
    expect(number(life, 'Time without water')).toBe(0);
    expect(Math.min(...level)).toBeGreaterThan(20);
    expect(Math.max(...level)).toBeLessThan(100);
    expect(starts).toBeGreaterThanOrEqual(2);
    // Two floats, so that the pump does not start all the time.
    expect(starts).toBeLessThan(6);
  });

  it('two-floats-one-tank: gives up when no water comes', () => {
    let worst = 0;
    const life = liveLesson('two-floats-one-tank', 20, (now) => {
      // The hose has come off: what the pump brings never reaches the tank.
      now.life.model.act('empty');
      worst = Math.max(worst, now.life.powers.get('pump')?.share ?? 0);
    });
    expect(worst).toBeGreaterThan(0.5);
    expect(life.powers.get('red')?.share).toBeDefined();
  });

  it('lock-that-learns-cards: lets the owner in once the card is known, and nobody else', () => {
    const inside: [number, number][] = [];
    const steps = plan([1, act('card')], [16, (now) => now.person(hold('button', 0))], [19.5, (now) => now.person(new Map())], [20, act('card')], [36, act('card')], [52, act('stranger')]);
    const life = liveLesson('lock-that-learns-cards', 66, (now) => {
      steps(now);
      inside.push([now.bench.time, number(now.life, 'People that came in')]);
    });
    const at = (t: number) => inside.find(([time]) => time >= t)![1];
    expect(at(15)).toBe(0);
    expect(at(51)).toBe(1);
    expect(number(life, 'People that came in')).toBe(1);
    expect(number(life, 'Pushes on the locked door')).toBeGreaterThan(0);
    expect(told(life)).not.toContain('somebody without a card came in');
  });

  it('alarm-with-time-to-leave: scares the thief, and leaves the cat and the owner alone', () => {
    // 3, 1, 4, 6 on the keypad.
    const code = (at: number): [number, (now: Placelike) => void][] => [2, 0, 4, 6].flatMap((key, i) => [[at + i * 0.3, (now: Placelike) => now.person(hold('keys', key))], [at + i * 0.3 + 0.15, (now: Placelike) => now.person(new Map())]] as [number, (now: Placelike) => void][]);
    const noise: [number, number][] = [];
    const steps = plan(...code(0.5), [9, act('cat')], [14, act('owner')], ...code(16), ...code(20), [29, act('thief')]);
    const life = liveLesson('alarm-with-time-to-leave', 36, (now) => {
      steps(now);
      noise.push([now.bench.time, now.life.powers.get('sound')?.share ?? 0]);
    });
    const loud = (from: number, to: number) => noise.filter(([t, v]) => t > from && t < to && v > 0.05).length / noise.filter(([t]) => t > from && t < to).length;
    expect(loud(9, 13.9)).toBe(0);
    expect(loud(17.8, 19.9)).toBe(0);
    expect(loud(31, 35)).toBeGreaterThan(0.9);
    expect(told(life)).toContain('scared the thief away');
    expect(fact(life, 'Vase')).toBe('in its place');
  });

  it('mill-that-brakes-in-a-storm: turns in the wind and never runs away', () => {
    const speed: number[] = [];
    const life = liveLesson('mill-that-brakes-in-a-storm', 40, ({ life }) => void speed.push(number(life, 'Speed of the mill')));
    expect([life.crew.get('brake')?.uid, life.crew.get('panel')]).toEqual(['brake', undefined]);
    expect(Math.max(...speed)).toBeGreaterThan(650);
    expect(Math.max(...speed)).toBeLessThan(900);
    expect(speed.filter((v) => v < 20).length).toBeGreaterThan(200);
    expect(told(life)).toBe('');
  });

  it('gas-valve-that-stays-shut: stops the leak early and waits for somebody', () => {
    const gas: number[] = [];
    const valve: [number, number][] = [];
    const steps = plan([5, act('leak')], [25, act('leak')], ...press('button', 38, 0.5));
    const life = liveLesson('gas-valve-that-stays-shut', 40, (now) => {
      steps(now);
      gas.push(number(now.life, 'Smoke and gas'));
      valve.push([now.bench.time, now.life.powers.get('valve')?.share ?? 0]);
    });
    const at = (t: number) => valve.find(([time]) => time >= t)![1];
    // The button opens it again, and nothing else does.
    expect([at(1), at(4.5), at(9), at(37), at(39.5)]).toEqual([0, 1, 0, 0, 1]);
    expect(Math.max(...gas)).toBeGreaterThan(300);
    expect(Math.max(...gas)).toBeLessThan(900);
    expect(number(life, 'Smoke and gas')).toBeLessThan(250);
  });

  it('does the same on every start', () => {
    const run = () => liveLesson('crossing-you-can-hear', 12).model;
    const [a, b] = [run(), run()];
    expect(a.figures.map((f) => [f.x, f.y, f.turned])).toEqual(b.figures.map((f) => [f.x, f.y, f.turned]));
  });
});
