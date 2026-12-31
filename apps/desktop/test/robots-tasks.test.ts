import type { Rover } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { drive } from './drive.ts';

// Robot cars that each have a task on a floor made for it.
describe('the robot cars that have a task', () => {
  it('robot-edge drives all over the table and never falls off', () => {
    const parts = new Set<string>();
    const { robot } = drive('robot-edge', 26, ({ robot: { pose, place } }) => parts.add(`${pose.x < place.size[0] / 2} ${pose.y < place.size[1] / 2}`));
    expect((robot as Rover).falls).toBeUndefined();
    expect(robot.way).toBeGreaterThan(3500);
    expect(parts.size).toBe(4);
  }, 60_000);

  it('robot-sumo aims at one box after the other, pushes them out of the ring and stays inside itself', () => {
    let far = 0;
    const { robot } = drive('robot-sumo', 18, ({ robot: { pose, place } }) => (far = Math.max(far, Math.hypot(pose.x - place.goals![0]!.at[0], pose.y - place.goals![0]!.at[1]))));
    expect(robot.tasks).toBe(5);
    expect(robot.done).toBe(5);
    expect(far).toBeLessThan(525);
  }, 60_000);

  it('robot-vacuum cleans a good part of the room in its first seconds', () => {
    const { robot } = drive('robot-vacuum', 14);
    expect(robot.cover!.share).toBeGreaterThan(0.2);
  }, 60_000);

  it('robot-mower mows the lawn inside the line and never crosses it', () => {
    let inside = true;
    const { robot } = drive('robot-mower', 12, ({ robot: { pose: { x, y } } }) => (inside &&= x > 150 && x < 1850 && y > 150 && y < 1350));
    expect(inside).toBe(true);
    expect(robot.cover!.share).toBeGreaterThan(0.18);
  }, 60_000);

  it('robot-candle finds the candle, stops in front of it and blows it out', () => {
    const { robot } = drive('robot-candle', 11);
    const [x, y] = robot.place.lamps[0]!.at;
    const gap = Math.hypot(x - robot.pose.x, y - robot.pose.y) - 115;
    expect(robot.dark.size).toBe(1);
    expect(gap).toBeGreaterThan(200);
    expect(gap).toBeLessThan(300);
    expect((robot as Rover).wind).toBeLessThan(100);
  }, 60_000);

  it('robot-follow keeps its distance while the board goes away and comes back', () => {
    const gaps: number[] = [];
    const { robot } = drive('robot-follow', 26, ({ readings }, { time }) => time > 2 && gaps.push(readings.get('ear1')!.sense!.centimetres!));
    expect(Math.min(...gaps)).toBeGreaterThan(7);
    expect(Math.max(...gaps)).toBeLessThan(33);
    expect(robot.way).toBeGreaterThan(2000);
  }, 60_000);

  it('robot-look turns its head and finds its way between the boxes', () => {
    const heads: number[] = [];
    const parts = new Set<string>();
    const { robot } = drive('robot-look', 20, ({ bearing, robot: { pose, place } }) => {
      heads.push(bearing('neck'));
      parts.add(`${pose.x < place.size[0] / 2} ${pose.y < place.size[1] / 2}`);
    });
    expect(Math.min(...heads)).toBeLessThan(35);
    expect(Math.max(...heads)).toBeGreaterThan(145);
    expect(robot.way).toBeGreaterThan(2000);
    expect(parts.size).toBeGreaterThanOrEqual(2);
  }, 60_000);
});
