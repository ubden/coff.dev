import type { Project } from '@coff/project';
import { crewOf, SceneLife, siteOf, siteSuiting, workersOf } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { jobsWith, sceneWith, swapWorld } from '../src/scene-jobs.ts';
import { desk, itemsOf } from './scene.ts';

const UNO = 'arduino/uno-r3';
const who = (project: Project) => Object.fromEntries([...new SceneLife(project, itemsOf(project)).crew].map(([job, w]) => [job, w.no === undefined ? w.uid : `${w.uid} ${w.no}`]));
const suits = (parts: Record<string, string>) => {
  const project = desk({ place: 'garage' }, { u: UNO, ...parts }, '');
  return siteSuiting(project, itemsOf(project)).id;
};

describe('who does what in a place', () => {
  it('follows the kinds of the parts', () => {
    expect(who(desk({ place: 'greenhouse' }, { u: UNO, s: 'towerpro/sg90', p: 'generic/mini-water-pump', d: 'aosong/dht11', m: 'dfrobot/sen0193' }, ''))).toMatchObject({ pump: 'p', warmth: 'd' });
  });

  it('lets the person decide, also that nobody does it', () => {
    const parts = { u: UNO, a: 'towerpro/sg90', b: 'towerpro/sg90' };
    const first = who(desk({ place: 'room' }, parts, ''));
    expect(first).toMatchObject({ curtain: 'a', window: 'b' });
    expect(who(desk({ place: 'room', jobs: { curtain: { uid: 'b' } } }, parts, ''))).toMatchObject({ curtain: 'b', window: 'a' });
    expect(who(desk({ place: 'room', jobs: { curtain: null, window: null } }, parts, ''))).toEqual({});
    // A part that is gone, or that cannot do it, leaves the job to the others.
    expect(who(desk({ place: 'room', jobs: { curtain: { uid: 'gone' } } }, parts, ''))).toMatchObject({ curtain: 'a' });
    expect(who(desk({ place: 'room', jobs: { curtain: { uid: 'u' } } }, parts, ''))).toMatchObject({ curtain: 'a' });
  });

  it('puts no sensor for the air into the water of the fish', () => {
    expect(who(desk({ place: 'aquarium' }, { u: UNO, d: 'aosong/dht11' }, ''))).not.toHaveProperty('warmth');
    expect(who(desk({ place: 'aquarium' }, { u: UNO, d: 'analog-devices/ds18b20' }, ''))).toMatchObject({ warmth: 'd' });
    // Who asks for it gets it.
    expect(who(desk({ place: 'aquarium', jobs: { warmth: { uid: 'd' } } }, { u: UNO, d: 'aosong/dht11' }, ''))).toMatchObject({ warmth: 'd' });
  });

  it('turns a servo round that was put in the other way', () => {
    const project = desk({ place: 'room', jobs: { curtain: { uid: 'a', flipped: true } } }, { u: UNO, a: 'towerpro/sg90' }, '');
    expect(crewOf(project, itemsOf(project), siteOf('room')).get('curtain')?.flipped).toBe(true);
  });

  it('finds the place in which most parts have something to do', () => {
    expect(suits({ p: 'generic/mini-water-pump', m: 'dfrobot/sen0193', s: 'towerpro/sg90', d: 'aosong/dht11' })).toBe('greenhouse');
    expect(suits({ t: 'generic/traffic-light-module', b: 'generic/push-button-6mm' })).toBe('crossing');
    expect(suits({ r: 'generic/rfid-rc522', k: 'generic/keypad-4x4', s: 'towerpro/sg90' })).toBe('door');
  });
});

describe('changing who does what', () => {
  const project = desk({ place: 'room' }, { u: UNO, a: 'towerpro/sg90', b: 'towerpro/sg90' }, '');
  const items = itemsOf(project);
  const { crew } = new SceneLife(project, items);
  const servo = (uid: string) => workersOf(project, items).find((w) => w.uid === uid)!;

  it('takes the part away from what it did before, and leaves the others alone', () => {
    const jobs = jobsWith(undefined, crew, 'window', servo('a'));
    expect(jobs).toEqual({ curtain: null, window: { uid: 'a' } });
    expect(who({ ...project, scene: { place: 'room', jobs } })).toEqual({ window: 'a' });
  });

  it('can leave a thing without a part', () => {
    const jobs = jobsWith(undefined, crew, 'curtain', null);
    expect(who({ ...project, scene: { place: 'room', jobs } })).toEqual({ window: 'b' });
  });

  it('keeps what is a default out of the project', () => {
    expect(sceneWith(undefined, { weather: 'rain' })).toEqual({ place: 'garage', weather: 'rain' });
    expect(sceneWith({ place: 'room', day: 60 }, { day: undefined })).toEqual({ place: 'room' });
  });

  it('puts the robot aside and brings it back', () => {
    const aside = {};
    const robot: Project = { ...project, scene: undefined!, drive: { place: 'room', start: [1, 2, 3] } };
    delete (robot as { scene?: unknown }).scene;
    const inside = swapWorld(robot, items, aside, 'scene');
    expect([inside.drive, inside.scene?.place !== undefined]).toEqual([undefined, true]);
    const back = swapWorld(inside, items, aside, 'drive');
    expect([back.scene, back.drive]).toEqual([undefined, robot.drive]);
    expect(swapWorld(back, items, aside, 'scene').scene).toEqual(inside.scene);
  });
});

describe('a knob and the sun', () => {
  it('turns the light of the day with the slider of a light resistor', () => {
    const project = desk({ place: 'street', set: { hour: 12 } }, { u: UNO, l: 'generic/ldr-5mm' }, '');
    const life = new SceneLife(project, itemsOf(project));
    expect(life.pushesTurn('l')).toBe(true);
    const bright = life.model.sky.lux;
    life.pushTurn('l', 0.1);
    life.feel();
    expect(life.model.sky.lux).toBeLessThan(bright / 10);
    expect(life.readings.get('l')?.turned).toBeCloseTo(0.1, 1);
  });
});
