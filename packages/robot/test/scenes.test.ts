import type { Item } from '@coff/catalog';
import type { Project, Scene } from '@coff/project';
import { readScene } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { crewOf, SITES, siteOf, type Model, type Power, type Worker } from '../src/index.ts';
import { clamp, Room, Sky, Soil, Tank, through } from '../src/scenes/physics.ts';
import { pumped } from '../src/scenes/garden.ts';

const servo = { uid: 's', item: { works: { as: 'servo' } } as unknown as Item, skill: 'servo' } satisfies Worker;
const hired = (...pairs: [job: string, skill: Worker['skill']][]) => new Map<string, Worker>(pairs.map(([job, skill]) => [job, { ...servo, uid: job, skill }]));
const make = (place: string, scene: Partial<Scene> = {}, ...jobs: Parameters<typeof hired>): Model => {
  const site = siteOf(place);
  return new site.make(site, { place, ...scene }, hired(...jobs));
};
const powers = (all: Record<string, Power | number>): Map<string, Power> => new Map(Object.entries(all).map(([k, v]) => [k, typeof v === 'number' ? { share: v } : v]));
/** The value of a line of facts, by its English name. */
const tells = (m: Model, name: string) => {
  const found = m.facts().find((f) => f.name.en === name)!.value;
  return typeof found === 'number' ? found : found.en;
};

describe('the sky', () => {
  const at = (hour: number, more: Partial<Sky> = {}) => Object.assign(new Sky(), { hour }, more);
  it('is as bright as the real one', () => {
    expect(at(12).lux).toBeCloseTo(100_400, -2);
    expect(at(18).lux).toBeCloseTo(400, 0);
    // The end of civil twilight, six degrees below the level.
    const dusk = 18 + (12 / Math.PI) * Math.asin(6 / 60);
    expect(at(dusk).lux).toBeCloseTo(3.4, 1);
    expect(at(0).lux).toBe(0.25);
    expect(at(12, { weather: 'cloudy' }).lux).toBeCloseTo(15_060, -2);
  });
  it('goes round in the seconds that a day has', () => {
    const sky = at(23, { day: 24 });
    for (let i = 0; i < 200; i++) sky.step(0.01);
    expect(sky.hour).toBeCloseTo(1, 6);
    expect(sky.days).toBe(1);
  });
  it('can be turned to any brightness', () => {
    const sky = at(15);
    for (const lux of [5, 100, 3000, 50_000]) {
      sky.lighten(lux);
      expect(sky.lux / lux).toBeCloseTo(1, 2);
      expect(sky.hour).toBeGreaterThan(12);
    }
  });
});

describe('heat and water', () => {
  it('gives a room the temperature at which the walls lose what the heater gives', () => {
    const room = new Room({ litres: 24, loses: 1.9, holds: 105, airs: 0, celsius: 10 });
    const out = { celsius: 10, humidity: 50 };
    for (let i = 0; i < 400_000; i++) room.step(5e-3, 30, out);
    // 0.33 Wh warm a cubic metre by a degree, and twelve litres of air change in an hour.
    expect(room.celsius).toBeCloseTo(10 + 30 / (1.9 + 0.33 * 0.012), 2);
  });
  it('warms up in the time that its walls need', () => {
    const room = new Room({ litres: 24, loses: 2, holds: 100, airs: 0, celsius: 0 });
    const full = 20 / (2 + 0.33 * 0.012);
    for (let i = 0; i < (100 + 28.8) / (2 + 0.00396) / 5e-3; i++) room.step(5e-3, 20, { celsius: 0, humidity: 50 });
    expect(room.celsius / full).toBeCloseTo(1 - 1 / Math.E, 2);
  });
  it('makes warm air dry and lets damp air in through the window', () => {
    const room = new Room({ litres: 24, loses: 2, holds: 100, airs: 6, celsius: 10, humidity: 80 });
    for (let i = 0; i < 20_000; i++) room.step(5e-3, 30, { celsius: 10, humidity: 80 });
    expect(room.humidity).toBeLessThan(45);
    for (let i = 0; i < 40_000; i++) room.step(5e-3, 0, { celsius: 10, humidity: 90 }, 1);
    expect(room.humidity).toBeCloseTo(90, 0);
  });
  it('knows what a wall lets through', () => expect(through(5, 0.035)).toBeCloseTo(3.2, 1));
  it('fills a tank and lets it run over', () => {
    const tank = new Tank({ area: 10_000, tall: 100, level: 0 });
    expect(tank.pour(500)).toBe(500);
    expect(tank.level).toBe(50);
    tank.pour(700);
    expect([tank.level, tank.spilled, tank.litres]).toEqual([100, 200, 1]);
    expect(tank.pour(-2000)).toBe(-1000);
    expect(tank.level).toBe(0);
  });
  it('empties a tank more and more slowly', () => {
    const tank = new Tank({ area: 10_000, tall: 100, level: 100 });
    const first = tank.drain(1, 10);
    // 0.6 of 10 square millimetres at 1.4 metres a second.
    expect(first).toBeCloseTo(8.4, 1);
    for (let i = 0; i < 60; i++) tank.drain(1, 10);
    expect(tank.drain(1, 10)).toBeLessThan(first * 0.75);
  });
  it('lets water run through soil that is full', () => {
    const soil = new Soil(200, 50);
    soil.step(0.01, 60, 0);
    expect(soil.moisture).toBe(80);
    expect(soil.felt).toBeLessThan(51);
    for (let i = 0; i < 400; i++) soil.step(0.01, 0, 0);
    expect(soil.felt).toBeGreaterThan(79);
    soil.step(0.01, 60, 0);
    expect([soil.moisture, soil.ran]).toEqual([100, 20]);
  });
  it('gives what the sheet of the pump says', () => {
    // 80 litres an hour at 3 V, 120 at 6 V.
    expect(pumped(0.5) * 3.6).toBeCloseTo(79, 0);
    expect(pumped(1) * 3.6).toBeCloseTo(119, 0);
    expect(pumped(0.3)).toBe(0);
  });
});

describe('the scene in a project', () => {
  it('is read as it was written', () => {
    const scene: Scene = { place: 'garage', jobs: { door: { uid: 'a', no: 1, flipped: true }, lamp: null }, set: { hour: 18.5 }, weather: 'rain', day: 60, alone: true };
    expect(readScene(JSON.parse(JSON.stringify(scene)))).toEqual(scene);
  });
  it('refuses what is something else', () => {
    const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`a${i}`, 1]));
    for (const bad of [1, null, {}, { place: 'a b' }, { place: '__proto__' }, { place: 'x', jobs: [] }, { place: 'x', jobs: { a: {} } }, { place: 'x', jobs: { a: { uid: 'u', no: -1 } } }, { place: 'x', jobs: { a: { uid: 'u', no: 0.5 } } }, { place: 'x', set: many }, { place: 'x', set: { a: '1' } }, { place: 'x', set: { a: Infinity } }, { place: 'x', set: { constructor: 1 } }, { place: 'x', set: JSON.parse('{"__proto__": 1}') }, { place: 'x', weather: 'snow' }, { place: 'x', day: 'long' }])
      expect(() => readScene(bad), JSON.stringify(bad)).toThrow('structure');
    expect(readScene({ place: 'x', day: 0 }).day).toBe(10);
  });
  it('takes the first place when it does not know one', () => expect(siteOf('moon')).toBe(SITES[0]));
});

describe('every place', () => {
  it('has names that do not repeat', () => {
    expect(new Set(SITES.map((s) => s.id)).size).toBe(SITES.length);
    expect(SITES.length).toBeGreaterThanOrEqual(14);
    for (const s of SITES) for (const list of [s.jobs, s.settings, s.acts, s.figures]) expect(new Set(list.map((x) => x.id)).size, s.id).toBe(list.length);
  });
  it.each(SITES.map((s) => [s.id, s] as const))('%s moves only pieces that it has', (_, site) => {
    const pieces = new Set(site.pieces.flatMap((p) => p.id ?? []));
    const jobs = new Set(site.jobs.map((j) => j.id));
    for (const p of site.pieces) {
      if (p.on) expect(pieces, `on ${p.on}`).toContain(p.on);
      if (p.lit) expect(jobs, `lit ${p.lit}`).toContain(p.lit);
      if (p.shape !== 'none') expect(p.color).toMatch(/^#[0-9a-f]{6}$/);
      expect([...p.at, ...p.size, p.turned ?? 0, p.tilt ?? 0, p.roll ?? 0].every(Number.isFinite)).toBe(true);
    }
    for (const j of site.jobs) if (j.at.on) expect(pieces).toContain(j.at.on);
    const m = new site.make(site, { place: site.id }, new Map());
    for (const id of Object.keys(m.moves())) expect(pieces, id).toContain(id);
    // Each part that moves has a way to do so.
    for (const a of site.acts) expect(Object.keys((m as unknown as { acts: object }).acts)).toContain(a.id);
    for (const [, a] of (m as unknown as { routine: [number, string][] }).routine) expect(site.acts.map((x) => x.id)).toContain(a);
    for (const j of Object.keys((m as unknown as { pushers: object }).pushers)) expect(jobs).toContain(j);
  });
  it.each(SITES.map((s) => [s.id, s] as const))('%s does the same at every start, however its time is cut', (_, site) => {
    const scene: Scene = { place: site.id, alone: true, day: 40 };
    const on = powers(Object.fromEntries(site.jobs.map((j, i) => [j.id, { share: i % 3 ? 1 : 0.4, ...(j.takes[0] === 'servo' && { degrees: 70 }), ...(j.takes[0] === 'motor' && { perMinute: 60, torque: 78, pushes: 1 }) }])));
    const crew = hired(...site.jobs.map((j): [string, Worker['skill']] => [j.id, j.takes[0]!]));
    const end = (cut: number) => {
      const m = new site.make(site, scene, crew);
      for (let i = 0; i < 40 / cut; i++) m.run(cut, on);
      return JSON.stringify([m.facts(), m.moves(), m.figures.map((f) => [f.x, f.y, f.turned, f.away]), site.jobs.map((j) => m.around(j.id)), m.story]);
    };
    expect(end(0.005)).toBe(end(0.1));
    for (const word of ['NaN', 'null']) expect(end(0.1)).not.toContain(word);
  });
});

const go = (m: Model, seconds: number, now: Record<string, Power | number> = {}) => m.run(seconds, powers(now));

describe('garage', () => {
  it('keeps the car out until the door is open', () => {
    const m = make('garage', {}, ['door', 'servo']);
    m.act('come');
    go(m, 6, { door: { share: 1, degrees: 0 } });
    expect([tells(m, 'Car'), m.around('front').centimetres]).toEqual(['outside', 4.7]);
    go(m, 5, { door: { share: 1, degrees: 90 } });
    expect([tells(m, 'Door open'), tells(m, 'Car'), m.around('front').centimetres]).toEqual([100, 'in the garage', 11]);
    expect(m.around('inside').centimetres).toBeCloseTo((554 - 450 - 76) / 10, 1);
    go(m, 1, { door: { share: 1, degrees: 0 } });
    expect([tells(m, 'Door open'), m.story.length]).toEqual([0, 0]);
  });
  it('stops a door that comes down on a car, and says so', () => {
    const m = make('garage', {}, ['door', 'servo']);
    go(m, 0.1, { door: { share: 1, degrees: 90 } });
    m.put('car', 360, 0);
    go(m, 1, { door: { share: 1, degrees: 0 } });
    expect(tells(m, 'Door open')).toBe(70);
    expect(m.story.map((s) => s.en)).toEqual(['The door came down on the car.']);
  });
  it('lifts the door with a motor as quickly as its drum winds, and blocks it at the end', () => {
    const m = make('garage', {}, ['door', 'motor']);
    const motor = { share: 1, perMinute: 60, torque: 78, pushes: 1 };
    // One turn a second of a drum of 20 mm takes in 62.8 mm of a door of 90 mm.
    go(m, 1, { door: motor });
    expect(tells(m, 'Door open')).toBe(70);
    expect(m.loads.get('door')).toBeCloseTo((100 * 0.12 * 9.81 * 10) / 78, 1);
    go(m, 1, { door: motor });
    expect([tells(m, 'Door open'), m.loads.get('door')]).toEqual([100, 100]);
    expect(m.around('open').closed).toBe(true);
  });
  it('follows a hand on the slider of the distance sensor', () => {
    const m = make('garage', {}, ['front', 'centimetres'], ['inside', 'centimetres']);
    expect([m.pushes('front', 'centimetres'), m.pushes('front', 'lux')]).toEqual([true, false]);
    m.push('front', 'centimetres', 5);
    expect(m.around('front').centimetres).toBe(4.7);
    m.push('front', 'centimetres', 11);
    expect(m.around('front').centimetres).toBe(11);
  });
});

describe('car park and crossing', () => {
  it('lets three cars in and not one more', () => {
    const m = make('carpark', {}, ['arm', 'servo']);
    const up = { arm: { share: 1, degrees: 90 } };
    for (let i = 0; i < 4; i++) {
      m.act('come');
      go(m, 9, up);
    }
    expect([tells(m, 'Free places'), tells(m, 'Cars that came in'), m.story.at(-1)?.en]).toEqual([0, 3, 'The car park is full, no new car came.']);
    m.act('go');
    go(m, 10, up);
    expect([tells(m, 'Free places'), tells(m, 'Cars that went out')]).toEqual([1, 1]);
  });
  it('lets two cars pass each other, one after the other', () => {
    const m = make('carpark', {}, ['arm', 'servo']);
    const up = { arm: { share: 1, degrees: 90 } };
    m.act('come');
    go(m, 9, up);
    // One wants out while another one comes: who comes waits at the road until the lane is free.
    m.act('come');
    go(m, 1, { arm: { share: 1, degrees: 0 } });
    m.act('go');
    m.act('come');
    go(m, 30, up);
    expect([tells(m, 'Cars that came in'), tells(m, 'Cars that went out'), tells(m, 'Free places')]).toEqual([3, 1, 1]);
  });
  it('holds a car in front of the arm', () => {
    const m = make('carpark', {}, ['arm', 'servo']);
    m.act('come');
    go(m, 8, { arm: { share: 1, degrees: 0 } });
    expect([tells(m, 'Cars that came in'), m.around('before').centimetres, m.around('behind').centimetres]).toEqual([0, 4, 15]);
  });
  it('stops cars at red, and lets people walk at their green', () => {
    const m = make('crossing', {}, ['red', 'light'], ['green', 'light'], ['walkRed', 'light'], ['walkGreen', 'light']);
    m.act('car');
    m.act('walk');
    go(m, 6, { red: 1, walkRed: 1 });
    expect([tells(m, 'Cars that went by'), tells(m, 'People that crossed'), tells(m, 'Cars that wait at red')]).toEqual([0, 0, 1]);
    go(m, 6, { red: 1, walkGreen: 1 });
    expect(tells(m, 'People that crossed')).toBe(1);
    go(m, 6, { green: 1, walkRed: 1 });
    expect([tells(m, 'Cars that went by'), m.story.length]).toEqual([1, 0]);
    go(m, 0.1, { green: 1, walkGreen: 1 });
    expect(m.story.at(-1)?.en).toBe('Cars and people had green at the same time.');
  });
  it('lets nobody walk at red, however many wait, and says how many that are', () => {
    const m = make('crossing', {}, ['red', 'light'], ['walkRed', 'light'], ['walkGreen', 'light']);
    m.act('walk');
    go(m, 2, { walkRed: 1 });
    m.act('walk');
    go(m, 12, { walkRed: 1 });
    expect([tells(m, 'People that crossed'), tells(m, 'People that wait for green')]).toEqual([0, 2]);
    m.act('walk');
    expect(m.story.at(-1)?.en).toBe('Both people are crossing or waiting already.');
    go(m, 8, { red: 1, walkGreen: 1 });
    expect([tells(m, 'People that crossed'), tells(m, 'People that wait for green')]).toEqual([2, 0]);
  });
  it('lets people cross a road without lights when no car comes', () => {
    const m = make('crossing', {}, ['button', 'button']);
    m.act('walk');
    go(m, 10);
    expect(tells(m, 'People that crossed')).toBe(1);
  });
  it('says why nothing happens, but only to whoever asked for it', () => {
    const m = make('carpark', {}, ['arm', 'servo']);
    m.act('go');
    expect(m.story.map((s) => s.en)).toEqual(['There is no parked car that could go out.']);
    const alone = make('carpark', { alone: true }, ['arm', 'servo']);
    go(alone, 60, { arm: { share: 1, degrees: 0 } });
    expect(alone.story).toEqual([]);
    // Three cars stand in front of the arm. That is not a car park that is full.
    alone.act('come');
    expect(alone.story.at(-1)?.en).toBe('Let the cars that wait go in first.');
  });
  it('presses the button for whoever wants to cross', () => {
    const m = make('crossing', {}, ['button', 'button'], ['walkGreen', 'light']);
    m.act('walk');
    let held = 0;
    for (let i = 0; i < 800; i++) {
      go(m, 5e-3);
      if (m.around('button').closed) held += 5e-3;
    }
    expect(held).toBeCloseTo(0.5, 1);
  });
});

describe('homes', () => {
  it('warms the house to what its walls let it keep', () => {
    const m = make('house', { set: { warm: 5 } }, ['heater', 'relay']);
    const start = m.around('warmth').celsius!;
    go(m, 10, { heater: 1 });
    const quick = m.around('warmth').celsius! - start;
    // 45 W against the walls, for a room that holds about 100 joules for each degree.
    expect(quick).toBeGreaterThan(0.5);
    expect(quick).toBeLessThan(5);
    for (let i = 0; i < 60; i++) go(m, 10, { heater: 1 });
    // 0.46 square metres of foam board lose 1.47 W for each degree, and the sun adds 4 W at noon.
    expect(m.around('warmth').celsius!).toBeCloseTo(5 + (45 + 4) / 1.47, 0);
    expect(Number(tells(m, 'Used by the heater'))).toBeCloseTo((45 * 610) / 3600, 1);
  });
  it('opens the locked door for the card and not for a stranger', () => {
    const m = make('door', {}, ['bolt', 'coil']);
    m.act('stranger');
    go(m, 10);
    expect([tells(m, 'People that came in'), m.story.at(-1)?.en]).toEqual([0, 'The person without a card did not get in.']);
    expect(Number(tells(m, 'Pushes on the locked door'))).toBeGreaterThan(0);
    m.act('card');
    let card = false;
    for (let i = 0; i < 1000; i++) {
      go(m, 0.01, { bolt: card ? 1 : 0 });
      card ||= m.around('card').card === 1;
    }
    expect([card, tells(m, 'People that came in')]).toEqual([true, 1]);
    // Out again with the button inside.
    m.act('leave');
    let out = false;
    for (let i = 0; i < 1000; i++) {
      go(m, 0.01, { bolt: out ? 1 : 0 });
      out ||= !!m.around('exit').closed;
    }
    expect([out, m.figure('owner').away]).toEqual([true, true]);
  });
  it('tells when a lock that stays open lets somebody in', () => {
    const m = make('door', {}, ['bolt', 'servo']);
    m.act('stranger');
    go(m, 10, { bolt: { share: 1, degrees: 90 } });
    expect(m.story.at(-1)?.en).toBe('The lock was left open, and somebody without a card came in.');
  });
  it('opens to a visitor whose bell was heard', () => {
    const rings = make('doorbell', {}, ['sound', 'sound'], ['button', 'button']);
    rings.act('visitor');
    for (let i = 0; i < 1500; i++) go(rings, 0.01, { sound: rings.around('button').closed ? 0.6 : 0 });
    expect([tells(rings, 'Let in'), tells(rings, 'Left unheard')]).toEqual([1, 0]);
    const dumb = make('doorbell', {}, ['sound', 'sound']);
    dumb.act('visitor');
    go(dumb, 15);
    expect([tells(dumb, 'Let in'), tells(dumb, 'Left unheard')]).toEqual([0, 1]);
  });
  it('sees the thief, and the siren saves the vase', () => {
    const quiet = make('hallway', {}, ['motion', 'motion']);
    quiet.act('thief');
    let seen = false;
    let open = false;
    for (let i = 0; i < 100; i++) {
      go(quiet, 0.1);
      seen ||= quiet.around('motion').motion === 1;
      open ||= quiet.around('window').closed === false;
    }
    expect([seen, open, tells(quiet, 'Vase')]).toEqual([true, true, 'stolen']);
    const loud = make('hallway', {}, ['sound', 'sound']);
    loud.act('thief');
    go(loud, 2);
    go(loud, 8, { sound: 0.8 });
    expect([tells(loud, 'Vase'), tells(loud, 'Thief'), loud.story.at(-1)?.en]).toEqual(['in its place', 'not here', 'The alarm scared the thief away.']);
  });
  it('cooks an egg, and smokes when the pot is dry', () => {
    const m = make('kitchen');
    m.act('cook');
    go(m, 30);
    expect(tells(m, 'Pot')).toBe(100);
    expect(Number(tells(m, 'Time in hot water'))).toBeGreaterThan(1);
    expect(m.around('gas').gas).toBe(20);
    m.act('dry');
    go(m, 20);
    const smoke = m.around('gas').gas!;
    expect(smoke).toBeGreaterThan(400);
    m.act('off');
    go(m, 30, { hood: 1 });
    expect(m.around('gas').gas!).toBeLessThan(smoke / 2);
  });
  it('takes the gas away when the relay lets go', () => {
    const m = make('kitchen', {}, ['valve', 'relay']);
    m.act('cook');
    go(m, 5, { valve: 1 });
    expect(m.around('flame').flame).toBe(85);
    go(m, 1, { valve: 0 });
    expect([m.around('flame').flame, tells(m, 'Hob')]).toEqual([0, 'the valve is shut, no gas comes']);
  });
  it('carries people from floor to floor', () => {
    const m = make('lift', {}, ['motor', 'motor']);
    m.act('up');
    let to = 0;
    for (let i = 0; i < 4000; i++) {
      for (let f = 0; f < 3; f++) if (m.around(`call${f + 1}`).closed) to = f;
      const high = Number(tells(m, 'Height of the cab'));
      const way = Math.abs(high - to * 110) < 2 ? 0 : Math.sign(to * 110 - high);
      go(m, 5e-3, { motor: { share: way, perMinute: 60 * way, pushes: way, torque: 78 } });
    }
    expect([tells(m, 'People carried'), tells(m, 'Floor'), m.around('stop3').closed, m.around('stop1').closed]).toEqual([1, '3', true, false]);
  });
});

describe('what happens without a hand', () => {
  it('happens in every place that offers it, and only there', () => {
    const after = (place: string, alone: boolean) => {
      const m = make(place, { ...(alone && { alone }), set: { hour: 12 } }, ['pump', 'pump']);
      // The pump takes water from the can of the greenhouse, which somebody fills again.
      go(m, 20, { pump: 1 });
      return JSON.stringify([m.facts(), m.figures.map(({ x, y, away }) => [x, y, away])]);
    };
    const still = SITES.filter((s) => !make(s.id).lively).map((s) => s.id);
    expect(still).toEqual(['tank', 'aquarium', 'shelf']);
    for (const { id } of SITES) expect(after(id, true) === after(id, false), id).toBe(still.includes(id));
  });
});

describe('the lift and the hand', () => {
  /** A lift that goes to where somebody pressed last. */
  const serve = (m: Model, seconds: number, to = 0) => {
    for (let i = 0; i < seconds * 200; i++) {
      for (let f = 0; f < 3; f++) if (m.around(`call${f + 1}`).closed) to = f;
      const high = Number(tells(m, 'Height of the cab'));
      const way = Math.abs(high - to * 110) < 2 ? 0 : Math.sign(to * 110 - high);
      go(m, 5e-3, { motor: { share: way, perMinute: 60 * way, pushes: way, torque: 78 } });
    }
  };
  const one = (m: Model) => m.figures.find((f) => !f.away)!;
  it('carries somebody who was moved on the way to the button', () => {
    const m = make('lift', {}, ['motor', 'motor']);
    m.act('up');
    go(m, 0.3);
    m.put(one(m).id, 380, 110);
    serve(m, 30);
    expect([tells(m, 'People carried'), tells(m, 'People waiting')]).toEqual([1, 0]);
  });
  it('sets somebody who is pulled out of the cab down on a floor', () => {
    const m = make('lift', {}, ['motor', 'motor']);
    m.act('up');
    for (let i = 0; i < 4000 && !(one(m).z > 70); i++) serve(m, 0.05, m.around('stop3').closed ? 2 : Number(tells(m, 'Height of the cab')) > 1 ? 2 : 0);
    expect(one(m).z).toBeGreaterThan(70);
    m.put(one(m).id, 300, 110);
    expect([one(m).z, one(m).x]).toEqual([110, 300]);
    serve(m, 40);
    expect(tells(m, 'People carried')).toBe(1);
  });
  it('tells when somebody is stuck between two floors', () => {
    const m = make('lift', {}, ['motor', 'motor']);
    m.act('up');
    go(m, 6);
    go(m, 0.7, { motor: { share: 1, perMinute: 60, pushes: 1, torque: 78 } });
    expect(tells(m, 'Floor')).toBe('in between');
    go(m, 4, { motor: { share: 0, perMinute: 0 } });
    expect(m.story.at(-1)?.en).toBe('The cab stands between two floors, and whoever is inside cannot get out.');
  });
  it('presses again when the lift has missed it, and says when nobody is left', () => {
    const m = make('lift', {}, ['motor', 'motor']);
    for (let i = 0; i < 3; i++) m.act('down');
    expect(m.story).toEqual([]);
    m.act('down');
    expect(m.story.at(-1)?.en).toBe('All three people are here already. Somebody has to leave first.');
    let presses = 0;
    let was = false;
    for (let i = 0; i < 4000; i++) {
      go(m, 5e-3);
      const now = !!m.around('call3').closed;
      if (now && !was) presses++;
      was = now;
    }
    expect(presses).toBeGreaterThan(1);
  });
});

describe('the hand on the slider of a sensor', () => {
  const values: Partial<Record<string, number[]>> = { lux: [5, 300], gas: [25, 300, 2000], dust: [60, 300], celsius: [5, 22, 35], humidity: [20, 60, 90], moisture: [10, 90], water: [10, 30], tip: [30, 90] };
  it.each(SITES.map((s) => [s.id, s] as const))('%s measures what the slider says', (_, site) => {
    const crew = hired(...site.jobs.map((j): [string, Worker['skill']] => [j.id, j.takes[0]!]));
    for (const weather of ['clear', 'rain'] as const) {
      const fresh = () => new site.make(site, { place: site.id, weather }, crew);
      for (const [job, senses] of Object.entries((fresh() as unknown as { pushers: Record<string, object> }).pushers))
        for (const sense of Object.keys(senses) as 'lux'[])
          for (const v of values[sense] ?? []) {
            const m = fresh();
            // A lamp that is on counts too.
            go(m, 0.5, { lamp: v === 300 ? 0.2 : 0 });
            m.push(job, sense, v);
            expect(Math.abs(m.around(job)[sense]! - v), `${weather} ${job} ${sense} ${v}`).toBeLessThan(Math.max(0.1, 0.02 * v));
          }
    }
  });
  it('leaves the clouds where they are as long as they let that much light through', () => {
    const m = make('street', { weather: 'rain' }, ['light', 'lux']);
    m.push('light', 'lux', 2000);
    expect([m.sky.weather, Math.round(m.around('light').lux!)]).toEqual(['rain', 2000]);
    m.push('light', 'lux', 20_000);
    expect(m.sky.weather).toBe('clear');
    // Something else that changes does not bring the rain back.
    m.adopt({ place: 'street', weather: 'rain', alone: true }, new Map());
    expect(m.sky.weather).toBe('clear');
    m.adopt({ place: 'street', weather: 'cloudy' }, new Map());
    expect(m.sky.weather).toBe('cloudy');
  });
});

describe('gardens', () => {
  it('waters the soil with what the can loses', () => {
    const m = make('greenhouse', {}, ['pump', 'pump']);
    const can = Number(tells(m, 'Water in the can'));
    const soil = Number(tells(m, 'Water in the soil'));
    go(m, 10, { pump: 5 / 6 });
    const gone = can - Number(tells(m, 'Water in the can'));
    expect(gone).toBeCloseTo((pumped(5 / 6) / 3) * 10, 0);
    expect(Number(tells(m, 'Water in the soil')) - soil).toBeCloseTo((100 * gone) / 420, 0);
  });
  it('dries the soil with the clock of the day only', () => {
    const still = make('greenhouse');
    go(still, 60);
    expect(tells(still, 'Water in the soil')).toBe(32);
    const quick = make('greenhouse', { day: 60 });
    go(quick, 60);
    expect(Number(tells(quick, 'Water in the soil'))).toBeLessThan(20);
  });
  it('is hotter than outside in the sun, and cooler with the roof open', () => {
    const m = make('greenhouse', { set: { warm: 25, hour: 12 } });
    for (let i = 0; i < 40; i++) go(m, 10);
    const hot = m.around('warmth').celsius!;
    expect(hot).toBeGreaterThan(38);
    m.act('window');
    for (let i = 0; i < 40; i++) go(m, 10);
    expect(m.around('warmth').celsius!).toBeLessThan(hot - 7);
  });
  it('fills the tank, moves the floats and runs over', () => {
    const m = make('tank', { set: { tap: 0 } }, ['pump', 'pump']);
    expect([m.around('low').closed, m.around('high').closed]).toEqual([true, false]);
    // 90 mm of 92 by 92 mm are 762 ml.
    go(m, (66 * 92 * 92) / 1000 / pumped(5 / 6) + 0.2, { pump: 5 / 6 });
    expect([m.around('high').closed, tells(m, 'Water that ran over')]).toEqual([true, 0]);
    go(m, 20, { pump: 5 / 6 });
    expect([tells(m, 'Height of the water'), m.story.at(-1)?.en]).toEqual([120, 'The tank runs over.']);
  });
  it('feeds a portion each time the drum of the servo turns', () => {
    const m = make('aquarium', {}, ['feeder', 'servo']);
    for (let i = 0; i < 3; i++) {
      go(m, 0.5, { feeder: { share: 1, degrees: 120 } });
      go(m, 0.5, { feeder: { share: 1, degrees: 0 } });
    }
    expect(tells(m, 'Portions of food')).toBe(3);
  });
  it('makes the fish hungry with the clock, and the water cloudy with too much food', () => {
    const m = make('aquarium', { day: 24 });
    go(m, 15);
    expect(Number(tells(m, 'Hunger of the fish'))).toBeCloseTo(90, -1);
    for (let i = 0; i < 20; i++) m.act('food');
    for (let i = 0; i < 30; i++) go(m, 1);
    expect(Number(tells(m, 'Cloudiness of the water'))).toBeGreaterThan(20);
  });
  it('lets plants grow that have light and water', () => {
    const grown = (light: number, ...acts: string[]) => {
      const m = make('shelf', { day: 24 }, ['lamp', 'light'], ['pump', 'pump']);
      for (const a of acts) m.act(a);
      go(m, 24, { lamp: light });
      return Number(tells(m, 'Tallest plant')) - 7;
    };
    expect(grown(1)).toBeGreaterThan(grown(0) * 1.3);
    expect(grown(1)).toBeLessThan(2);
    expect(grown(1, 'dry')).toBe(0);
  });
  it('turns the mill with the wind, and holds it with the brake', () => {
    const m = make('wind', { set: { wind: 5 } }, ['brake', 'coil']);
    go(m, 12);
    // The ends of the blades go 0.8 times as fast as the wind above what it needs to start.
    expect(tells(m, 'Speed of the mill')).toBeCloseTo((0.8 * 3.8 * 60) / (2 * Math.PI * 0.085), -1);
    let [ticks, was] = [0, false];
    for (let i = 0; i < 400; i++) {
      go(m, 5e-3);
      const now = !!m.around('turns').closed;
      if (now && !was) ticks++;
      was = now;
    }
    expect(Math.abs(ticks - (Number(tells(m, 'Speed of the mill')) / 60) * 2)).toBeLessThanOrEqual(1);
    go(m, 3, { brake: 1 });
    expect(tells(m, 'Speed of the mill')).toBeLessThan(2);
  });
  it('gets the most out of a panel that looks at the sun', () => {
    const m = make('wind', { set: { hour: 9 } }, ['panel', 'servo']);
    go(m, 1, { panel: { share: 1, degrees: 45 } });
    const best = Number(tells(m, 'Power of the panel'));
    // East of the sun less, west of it less: the sensor on the side of the sun sees more.
    go(m, 1, { panel: { share: 1, degrees: 120 } });
    expect(Number(tells(m, 'Power of the panel'))).toBeLessThan(best * 0.6);
    expect(m.around('east').lux!).toBeGreaterThan(m.around('west').lux!);
  });
  it('has the light sensor that sees the sun of the morning on the left, where that sun stands', () => {
    const m = make('wind', { set: { hour: 8 } }, ['panel', 'servo']);
    go(m, 1, { panel: { share: 1, degrees: 90 } });
    const [left, right] = [-1, 1].map((side) => m.site.jobs.find((j) => j.takes[0] === 'lux' && Math.sign(j.at.at[0]) === side && j.at.on === 'panel')!);
    expect(left!.name.en).toContain('left');
    expect(m.around(left!.id).lux!).toBeGreaterThan(m.around(right!.id).lux!);
  });
});

describe('street and room', () => {
  it('lights the way at night and not by day', () => {
    const m = make('street', { set: { hour: 23 } }, ['lamp1', 'light']);
    expect(m.around('light').lux).toBeLessThan(1);
    go(m, 2, { lamp1: 1 });
    expect([tells(m, 'Lamps that are on'), tells(m, 'Wasted in daylight')]).toEqual([1, 0]);
    m.push('light', 'lux', 20_000);
    go(m, 2, { lamp1: 1 });
    expect(Number(tells(m, 'Wasted in daylight'))).toBeCloseTo(2, 1);
  });
  it('darkens the room with the curtain and lightens it with the lamp', () => {
    const m = make('room', { set: { hour: 12 } }, ['curtain', 'servo'], ['lamp', 'relay']);
    go(m, 0.1, { curtain: { share: 1, degrees: 90 } });
    const open = m.around('light').lux!;
    go(m, 0.1, { curtain: { share: 1, degrees: 0 } });
    const shut = m.around('light').lux!;
    expect(shut).toBeLessThan(open / 20);
    go(m, 0.1, { curtain: { share: 1, degrees: 0 }, lamp: 1 });
    expect(m.around('light').lux! - shut).toBeCloseTo(5 / 0.2 ** 2, 0);
  });
});

it('keeps everything where it is when the scene is changed', () => {
  const m = make('tank', { set: { tap: 0 } }, ['pump', 'pump']);
  go(m, 5, { pump: 1 });
  const high = tells(m, 'Height of the water');
  m.adopt({ place: 'tank', set: { tap: 100 } }, new Map());
  expect(tells(m, 'Height of the water')).toBe(high);
  go(m, 5);
  expect(tells(m, 'Height of the water')).toBeLessThan(Number(high));
});

it('offers jobs only to parts of the circuit', () => {
  const project = { format: 1, name: '', items: [], wires: [], scene: { place: 'garage', jobs: { door: { uid: 'x' } } } } as unknown as Project;
  expect(crewOf(project, new Map(), siteOf('garage')).size).toBe(0);
  expect(clamp(5)).toBe(1);
});
