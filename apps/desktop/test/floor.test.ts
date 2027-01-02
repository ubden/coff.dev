import type { Point } from '@coff/catalog';
import type { Things } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { add, align, all, areaOf, boundsOf, boxOf, change, copy, dabs, drop, flatten, frameOf, hit, inBox, move, paint, pull, raise, resize, ROOM, simpler, thingAt, trackOf, turn, type Picked } from '../src/floor/plan.ts';
import type { Pen } from '../src/floor/pen.ts';
import { FLOOR_FILE, freeName, openFloor, readFloor, writeFloor, type OwnFloor } from '../src/floor/shelf.ts';
import { nameOfThing, put, type Stroke } from '../src/floor/strokes.ts';
import { dotsOf, pathsIn, startOn, thinned, trackFrom, type Dots } from '../src/floor/track.ts';
import { PLACES, Rover, thingsOf, type Fit, type Place } from '@coff/robot';

const SIZE: Point = [2000, 1500];
const things: Things = {
  walls: [{ at: [300, 300], size: [200, 20], tall: 100, look: 'wall', turned: 90 }, { at: [800, 900], size: [100, 100], tall: 100, look: 'red' }],
  stripes: [{ points: [[100, 1000], [500, 1000]], width: 20 }],
  lamps: [{ at: [1500, 200], candela: 40 }],
  areas: [{ kind: 'ice', points: [[1000, 1000], [1400, 1000], [1400, 1300], [1000, 1300]] }],
  ramps: [{ at: [1200, 400], size: [600, 300], tall: 50 }],
  hills: [{ at: [1700, 1200], radius: 200, tall: 60 }],
};
const wall: Picked = { kind: 'walls', index: 0 };
const box: Picked = { kind: 'walls', index: 1 };
const ice: Picked = { kind: 'areas', index: 0 };

describe('the plan of a floor', () => {
  it('knows the frame of every kind of thing', () => {
    expect(frameOf(things, wall)).toEqual({ at: [300, 300], half: [100, 10], turned: 90 });
    expect(frameOf(things, ice)).toEqual({ at: [1200, 1150], half: [200, 150], turned: 0 });
    expect(boundsOf(things, [wall])!.y2).toBeCloseTo(400);
    expect(frameOf(things, { kind: 'cubes', index: 3 })).toBeUndefined();
  });

  it('finds what lies under the pointer, the topmost first', () => {
    expect(hit(things, 305, 380, 0)).toEqual(wall);
    expect(hit(things, 330, 300, 0)).toBeUndefined();
    expect(hit(things, 330, 300, 25)).toEqual(wall);
    expect(hit(things, 300, 1008, 0)).toEqual({ kind: 'stripes', index: 0 });
    expect(hit(things, 1200, 1200, 0)).toEqual(ice);
    const over = add(things, [{ kind: 'cubes', one: { at: [1200, 1200], size: 30, look: 'red' } }]).things;
    expect(hit(over, 1200, 1200, 0)?.kind).toBe('cubes');
    expect(inBox(things, [0, 0], [1000, 1100]).map((p) => p.kind)).toEqual(['stripes', 'walls', 'walls']);
  });

  it('moves several things together and keeps them on the floor', () => {
    const next = move(things, [wall, ice], 50, -20, SIZE);
    expect(next.walls[0]!.at).toEqual([350, 280]);
    expect(next.areas![0]!.points[0]).toEqual([1050, 980]);
    expect(next.walls[1]).toBe(things.walls[1]);
    expect(things.walls[0]!.at).toEqual([300, 300]);
    expect(move(things, [wall, box], -900, 0, SIZE).walls.map((w) => w.at[0])).toEqual([0, 500]);
  });

  it('turns one thing on the spot and several around their middle', () => {
    expect(turn(things, [wall], 15).walls[0]).toMatchObject({ at: [300, 300], turned: 105 });
    const two: Things = { ...things, walls: [{ ...things.walls[1]!, at: [100, 100] }, { ...things.walls[1]!, at: [300, 100] }] };
    expect(turn(two, [wall, box], 90).walls.map((w) => w.at)).toEqual([[200, 0], [200, 200]]);
    const ring = turn(things, [ice], 90).areas![0]!.points;
    expect(boundsOf({ ...things, areas: [{ kind: 'ice', points: ring }] }, [ice])).toEqual({ x1: 1050, y1: 950, x2: 1350, y2: 1350 });
  });

  it('lines things up', () => {
    const lined = align(things, [wall, box], 'left');
    expect(boundsOf(lined, [wall])!.x1).toBeCloseTo(boundsOf(lined, [box])!.x1, 1);
    expect(boundsOf(align(things, [wall, box], 'top'), [wall])!.y2).toBeCloseTo(950, 1);
    const middle = align(things, [wall, ice], 'centre');
    expect(frameOf(middle, wall)!.at[1]).toBeCloseTo(frameOf(middle, ice)!.at[1], 1);
  });

  it('copies, deletes and changes', () => {
    const twice = copy(things, [wall, ice], [40, 40]);
    expect(twice.picks).toEqual([{ kind: 'walls', index: 2 }, { kind: 'areas', index: 1 }]);
    expect(thingAt(twice.things, twice.picks[0]!)).toMatchObject({ at: [340, 340], turned: 90 });
    expect(drop(twice.things, twice.picks)).toEqual(things);
    expect(change(things, [box], { tall: 40 }).walls.map((w) => w.tall)).toEqual([100, 40]);
    expect(resize(things, ice, [200, 300]).areas![0]!.points).toEqual([[1100, 1000], [1300, 1000], [1300, 1300], [1100, 1300]]);
    expect(resize(things, { kind: 'hills', index: 0 }, [500, 500]).hills![0]!.radius).toBe(250);
    expect(all(things)).toHaveLength(7);
  });

  it('pulls a side and leaves the other one where it is', () => {
    const ramp: Picked = { kind: 'ramps', index: 0 };
    const wide = pull(things, ramp, [1, 1], [1704, 601], 10).ramps![0]!;
    expect(wide).toMatchObject({ at: [1300, 425], size: [800, 350] });
    // The wall is turned, so its own x goes away from the viewer.
    const long = pull(things, wall, [1, 0], [300, 500]).walls[0]!;
    expect(long).toMatchObject({ at: [300, 350], size: [300, 20], turned: 90 });
    expect(pull(things, { kind: 'hills', index: 0 }, [1, 1], [1800, 1200]).hills![0]).toMatchObject({ at: [1700, 1200], radius: 100 });
  });

  it('brings a ground to the top', () => {
    const two = add(things, [{ kind: 'areas', one: { kind: 'sand', points: boxOf([0, 0], [100, 100]) } }]).things;
    const next = raise(two, [ice]);
    expect(next.things.areas!.map((a) => a.kind)).toEqual(['sand', 'ice']);
    expect(next.picks).toEqual([{ kind: 'areas', index: 1 }]);
  });

  it('says when a floor is full', () => {
    const many = add(things, Array.from({ length: ROOM.lamps + 5 }, () => ({ kind: 'lamps' as const, one: { at: [0, 0], candela: 1 } })));
    expect([many.full, many.things.lamps.length]).toEqual([true, ROOM.lamps]);
  });
});

describe('the round tool', () => {
  it('leaves a ridge that is as high everywhere', () => {
    const { things: next } = paint({ ...things, hills: [], ramps: [] }, [[300, 700], [900, 700], [900, 1200]], { radius: 120, tall: 40 });
    const robot = new Rover({ body: 'wheels', wheels: [], joints: [], eyes: [] } satisfies Fit, { ...next, size: SIZE, start: [100, 100, 0], lux: 300 } as unknown as Place);
    for (let x = 320; x < 760; x += 13) expect(robot.ground(x, 700)).toBeCloseTo(40, 0);
    expect(robot.ground(600, 821)).toBe(0);
    expect(dabs([[0, 0], [100, 0]], 30).map((p) => p[0])).toEqual([0, 30, 60, 90]);
  });

  it('takes hills away again', () => {
    expect(flatten(things, [[1500, 1200], [1900, 1200]], 50).hills).toEqual([]);
    expect(flatten(things, [[100, 100]], 50)).toBe(things);
  });
});

describe('lines of a hand', () => {
  const circle = Array.from({ length: 200 }, (_, i): Point => [500 + 300 * Math.cos(i / 32), 500 + 300 * Math.sin(i / 32)]);

  it('become a closed track with few points', () => {
    const track = trackOf(circle, 20)!;
    expect(track.closed).toBe(true);
    expect(track.points.length).toBeLessThan(260);
    for (const [x, y] of track.points) expect(Math.abs(Math.hypot(x - 500, y - 500) - 300)).toBeLessThan(12);
    expect(trackOf([[0, 0], [3, 2]], 20)).toBeUndefined();
    expect(simpler([[0, 0], [50, 1], [100, 0]], 2)).toEqual([[0, 0], [100, 0]]);
  });

  it('become an area', () => {
    expect(areaOf('sand', circle)!.points.length).toBeLessThan(40);
    expect(areaOf('sand', boxOf([0, 0], [5, 5]))).toBeUndefined();
  });
});

describe('a track from a picture', () => {
  /** A picture from a rule: how light a dot is. */
  const picture = (width: number, height: number, light: (x: number, y: number) => number): Dots => ({ width, height, light: Uint8Array.from({ length: width * height }, (_, i) => light(i % width, Math.floor(i / width))) });

  it('finds a round line, also with a shadow over the paper', () => {
    const shade = (x: number) => 90 + (x * 140) / 200;
    const dots = picture(200, 150, (x, y) => (Math.abs(Math.hypot(x - 100, y - 75) - 50) < 3 ? shade(x) * 0.3 : shade(x)));
    const [line, ...more] = trackFrom(dots, 0.25, SIZE);
    expect(more).toEqual([]);
    expect(line!.closed).toBe(true);
    // 1380 mm of floor for 150 dots.
    for (const [x, y] of line!.points) expect(Math.abs(Math.hypot(x - 1000, y - 750) - 50 * 9.2)).toBeLessThan(25);
    expect(line!.width).toBeGreaterThan(40);
    expect(trackFrom(dots, 0.25, SIZE, 20)[0]!.width).toBe(20);
  });

  it('is the right way up: what is at the top of the picture is far away', () => {
    const dots = picture(200, 150, (x, y) => (Math.abs(y - 20) < 3 && x > 20 && x < 180 ? 10 : 240));
    const [line] = trackFrom(dots, 0.25, SIZE);
    expect(line!.closed).toBeUndefined();
    for (const [, y] of line!.points) expect(y).toBeGreaterThan(1200);
  });

  it('lets the robot start at the near end of the track, along it', () => {
    const round = trackOf(Array.from({ length: 200 }, (_, i): Point => [500 + 300 * Math.cos(i / 32), 500 - 300 * Math.sin(i / 32)]), 20)!;
    const [x, y, turned] = startOn(round);
    expect(Math.hypot(x - 500, y - 200)).toBeLessThan(25);
    expect(Math.abs(turned)).toBeLessThan(8);
    expect(startOn({ points: [[300, 0], [100, 200]], width: 20 })).toEqual([200, 100, -45]);
  });

  it('keeps the arms of a crossing and leaves specks out', () => {
    const dots = picture(200, 150, (x, y) => (Math.abs(y - 75) < 3 && x > 20 && x < 180) || (Math.abs(x - 100) < 3 && y > 20 && y < 130) || (x > 30 && x < 34 && y > 30 && y < 34) ? 10 : 240);
    const lines = trackFrom(dots, 0.25, SIZE);
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(lines.length).toBeLessThanOrEqual(6);
    const ends = lines.flatMap((l) => l.points);
    expect(Math.min(...ends.map((p) => p[0]))).toBeLessThan(320);
    expect(Math.max(...ends.map((p) => p[1]))).toBeGreaterThan(1150);
  });

  it('finds nothing on white paper', () => {
    expect(trackFrom(picture(200, 150, () => 250), 0.25, SIZE)).toEqual([]);
    expect(trackFrom(picture(1, 1, () => 0), 0.25, SIZE)).toEqual([]);
  });

  it('thins a bar to one dot and follows it from end to end', () => {
    const ink = Uint8Array.from({ length: 30 * 9 }, (_, i) => (i % 30 > 2 && i % 30 < 27 && Math.floor(i / 30) > 1 && Math.floor(i / 30) < 7 ? 1 : 0));
    const thin = thinned(ink, 30, 9);
    const [path, ...more] = pathsIn(thin, 30, 9);
    expect(more).toEqual([]);
    expect(path!.points.length).toBeGreaterThan(15);
    expect(new Set(path!.points.map((p) => p[1])).size).toBeLessThan(3);
  });

  it('takes what is see-through for paper', () => {
    expect([...dotsOf(Uint8ClampedArray.from([0, 0, 0, 0, 0, 0, 0, 255]), 2, 1).light]).toEqual([255, 0]);
  });
});

describe('the tools', () => {
  const pen = (more: Partial<Pen>): Pen => ({ on: true, tool: 'pick', picks: [], start: false, grid: true, radius: 120, tall: 25, wide: 20, round: false, ...more });
  const stroke = (from: Point, to: Point, way: Point[] = [from, to]): Stroke => ({ from, to, way });
  const made = (more: Partial<Pen>, s: Stroke) => {
    const { things: next, picks } = put(things, pen(more), s);
    return picks.map((p) => thingAt(next, p));
  };

  it('puts a wall from one end to the other, and straight when it is nearly straight', () => {
    expect(made({ tool: 'wall' }, stroke([100, 100], [500, 110]))[0]).toMatchObject({ at: [300, 105], size: [400.1, 14] });
    expect(made({ tool: 'wall' }, stroke([100, 100], [100, 500]))[0]).toMatchObject({ turned: 90, size: [400, 14] });
    expect(made({ tool: 'wall' }, stroke([100, 100], [103, 100]))[0]).toMatchObject({ at: [103, 100], size: [400, 14] });
  });

  it('puts boxes, ramps and grounds from corner to corner', () => {
    expect(made({ tool: 'box' }, stroke([200, 200], [100, 400]))[0]).toMatchObject({ at: [150, 300], size: [100, 200] });
    // A ramp goes up along its long side.
    expect(made({ tool: 'ramp' }, stroke([200, 200], [500, 900]))[0]).toMatchObject({ at: [350, 550], size: [700, 300], turned: 90 });
    expect(made({ tool: 'on sand' }, stroke([0, 0], [300, 200]))[0]).toMatchObject({ kind: 'sand', points: [[0, 0], [300, 0], [300, 200], [0, 200]] });
    expect(made({ tool: 'on ice', round: true }, stroke([0, 0], [0, 100], [[0, 0], [200, 0], [200, 200], [0, 200]]))[0]).toMatchObject({ kind: 'ice' });
    expect(put(things, pen({ tool: 'on ice', round: true }), stroke([0, 0], [1, 1])).things).toBe(things);
  });

  it('draws tracks and hills along the way', () => {
    expect(made({ tool: 'track', wide: 30 }, stroke([0, 0], [500, 0]))[0]).toMatchObject({ width: 30 });
    const hollow = put(things, pen({ tool: 'hollow', radius: 50, tall: 20 }), stroke([0, 0], [100, 0]));
    expect(hollow.things.hills!.slice(1).map((m) => [m.at[0], m.tall])).toEqual([[0, -20], [50, -20], [100, -20]]);
    expect(put(hollow.things, pen({ tool: 'flat', radius: 60 }), stroke([50, 0], [50, 0], [[50, 0]])).things.hills).toEqual(things.hills);
  });

  it('puts everything that a list names, and every one has a name', () => {
    for (const tool of ['lamp', 'candle', 'cube', 'ball', 'crate', 'can', 'goal', 'target', 'gas', 'heater', 'speaker', 'card', 'magnet'] as const) {
      const { things: next, picks } = put(things, pen({ tool }), stroke([700, 700], [700, 700]));
      expect(picks, tool).toHaveLength(1);
      expect(frameOf(next, picks[0]!)!.at, tool).toEqual([700, 700]);
      expect(nameOfThing(next, picks[0]!).tr, tool).not.toBe('');
      // What the tools make is what a file may hold.
      expect(readFloor({ name: 'a', place: 'room', things: JSON.parse(JSON.stringify(next)) }).things, tool).toEqual(next);
    }
    expect(nameOfThing(things, box).en).toBe('Box');
    expect(nameOfThing(things, wall).en).toBe('Wall');
  });
});

describe('floors of ones own', () => {
  const floor: OwnFloor = { name: 'Buz pisti', place: 'room', start: [200, 300, 90], things };

  it('go into a file and come back', async () => {
    expect(await openFloor(new Blob([writeFloor(floor)]))).toEqual(floor);
    expect(FLOOR_FILE).toBe('.coffplace');
  });

  it('are refused when they are broken or something else', async () => {
    for (const bad of [null, 3, [], {}, { ...floor, name: ' \u0000 ' }, { ...floor, name: 4 }, { ...floor, place: 'nowhere' }, { ...floor, things: undefined }, { ...floor, start: [1, 'x'] }, { ...floor, things: { walls: [{ at: [0] }] } }, { ...floor, things: { lamps: Array.from({ length: 31 }, () => ({ at: [0, 0], candela: 1 })) } }])
      expect(() => readFloor(bad), JSON.stringify(bad)?.slice(0, 60)).toThrow();
    for (const text of ['', 'hello', '{}', '{"floor":1}', '[1]']) await expect(openFloor(new Blob([text]))).rejects.toThrow();
    await expect(openFloor(new Blob(['x'.repeat(2_000_001)]))).rejects.toThrow('structure');
  });

  it('are refused when nobody could draw them: sizes below nothing, and more corners than a sensor can look at', () => {
    const corners = Array.from({ length: 2000 }, (_, i) => [i, i]);
    for (const bad of [{ walls: [{ at: [0, 0], size: [-5, 20], tall: 40 }] }, { walls: [{ at: [0, 0], size: [5, 20], tall: 0 }] }, { lamps: [{ at: [0, 0], candela: -1 }] }, { cubes: [{ at: [0, 0], size: 0 }] }, { hills: [{ at: [0, 0], radius: 50, tall: 5e4 }] }, { stripes: [{ width: 20, points: [] }] }, { stripes: Array.from({ length: 11 }, () => ({ width: 20, points: corners })) }])
      expect(() => readFloor({ ...floor, things: bad }), JSON.stringify(bad).slice(0, 60)).toThrow('structure');
    expect(readFloor({ ...floor, things: { stripes: Array.from({ length: 10 }, () => ({ width: 20, points: corners })) } }).things.stripes).toHaveLength(10);
  });

  it('may be any of the ready places, and the robot starts inside of them', () => {
    for (const p of PLACES) expect(readFloor({ name: 'a', place: p.id, start: p.start, things: JSON.parse(JSON.stringify(thingsOf(p))) }).place).toBe(p.id);
    expect(readFloor({ ...floor, start: [99_999, -99_999, 725] }).start).toEqual([PLACES.find((p) => p.id === 'room')!.size[0], 0, 5]);
  });

  it('get names that are free and short', () => {
    expect(freeName(' Yol ', ['Yol', 'Yol 2'])).toBe('Yol 3');
    expect(readFloor({ ...floor, name: 'x'.repeat(500) }).name).toHaveLength(60);
  });
});
