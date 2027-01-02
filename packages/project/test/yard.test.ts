import { describe, expect, it } from 'vitest';
import { readDrive, tellFloor, tellScene, YARD_ROOM, type Area, type Drive, type Things, type Wall } from '../src/index.ts';

const NONE: Things = { walls: [], stripes: [], lamps: [] };
const drive = (things: Partial<Things>): Drive => ({ place: 'room', things: { ...NONE, ...things } });
const ICE: Area = { kind: 'ice', points: [[0, 0], [100, 0], [100, 100]] };
const again = (d: Drive): Drive => readDrive(JSON.parse(JSON.stringify(d)));

describe('the floor of a robot in a file', () => {
  it('keeps other grounds, ramps and things to find', () => {
    const d = drive({ areas: [ICE], ramps: [{ at: [300, 300], size: [900, 300], turned: 30, tall: 60 }], finds: [{ kind: 'gas', at: [5, 6] }] });
    expect(again(d)).toEqual(d);
  });

  it('leaves out what is not there', () => {
    expect(Object.keys(again(drive({})).things!)).toEqual(['walls', 'stripes', 'lamps']);
  });

  it.each([
    ['a ground that nobody knows', { areas: [{ kind: 'lava', points: ICE.points }] }],
    ['a piece with two corners', { areas: [{ kind: 'ice', points: [[0, 0], [1, 1]] }] }],
    ['too many corners', { areas: [{ kind: 'ice', points: Array.from({ length: YARD_ROOM.corners + 1 }, () => [0, 0]) }] }],
    ['a place that is no number', { finds: [{ kind: 'gas', at: [0, null] }] }],
    ['a thing that nobody knows', { finds: [{ kind: 'constructor', at: [0, 0] }] }],
    ['a ramp without a length', { ramps: [{ at: [0, 0], size: [0, 300], tall: 50 }] }],
    ['a list that is none', { ramps: {} }],
  ])('refuses %s', (_, things) => {
    expect(() => readDrive({ place: 'room', things })).toThrow('structure');
  });
});

describe('words for a step on the floor', () => {
  const box: Wall = { at: [0, 0], size: [10, 10], tall: 10, look: 'red' };
  it.each([
    [drive({}), drive({ walls: [box] }), 'Zemine eklendi: duvar ya da kutu', 'Added to the floor: wall or box'],
    [drive({}), drive({ walls: [box, box, box] }), 'Zemine eklendi: 3 duvar ve kutu', 'Added to the floor: 3 walls and boxes'],
    [drive({ areas: [ICE], lamps: [{ at: [0, 0], candela: 5 }] }), drive({}), 'Zeminden silindi: 2 şey', 'Taken from the floor: 2 things'],
    [drive({ walls: [box] }), drive({ walls: [{ ...box, turned: 15 }] }), 'Zeminde değişti: duvar ya da kutu', 'Changed on the floor: wall or box'],
    [drive({}), { place: 'line' }, 'Robot başka bir yere gitti', 'The robot went to another place'],
    [drive({}), { ...drive({}), start: [1, 2, 3] }, 'Başlangıç yeri değişti', 'Changed where it starts'],
    [drive({}), { place: 'room' }, 'Zemin ilk hâline döndü', 'The floor is as it was at first'],
  ] as [Drive, Drive, string, string][])('tells it in both languages (%#)', (before, after, tr, en) => {
    expect(tellFloor(before, after)).toEqual({ tr, en });
  });

  it('says nothing when the change was another one', () => {
    expect(tellFloor({ place: 'room' }, { place: 'room', build: 'tracks' })).toBeUndefined();
  });

  it('tells what was done to an everyday place', () => {
    expect(tellScene({ place: 'tank' }, { place: 'lift' }).tr).toBe('Başka bir yere geçildi');
    expect(tellScene({ place: 'tank' }, { place: 'tank', jobs: { pump: null } }).en).toBe('Changed what the parts do');
    expect(tellScene({ place: 'tank' }, { place: 'tank', set: { hour: 8 } }).en).toBe('Changed the time of day');
  });
});
