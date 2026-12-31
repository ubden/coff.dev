import type { Drone } from '@coff/robot';
import { describe, expect, it } from 'vitest';
import { drive } from './drive.ts';

describe('the drones of the lessons', { timeout: 60_000 }, () => {
  it('robot-drone rises to 60 cm, stays there level and lands by itself', () => {
    let [low, high, lean] = [Infinity, 0, 0];
    const drone = drive('robot-drone', 17.5, ({ robot }, { time }) => {
      const { z, pitch, roll } = robot as Drone;
      lean = Math.max(lean, Math.abs(pitch), Math.abs(roll));
      if (time > 9 && time < 12.5) [low, high] = [Math.min(low, z), Math.max(high, z)];
    }).robot as Drone;
    // The sensor hangs 2 cm above the floor when the drone stands.
    expect(low).toBeGreaterThan(560);
    expect(high).toBeLessThan(600);
    expect(lean).toBeLessThan(0.1);
    expect([drone.crashed, drone.z]).toEqual([false, 0]);
    expect(Math.hypot(drone.pose.x - drone.start.x, drone.pose.y - drone.start.y)).toBeLessThan(400);
  });

  it('robot-drone-phone goes where the phone says and lands when the phone is gone', () => {
    const seen: number[][] = [];
    const orders: [number, string][] = [[1.5, '/start'], [4.5, '/ahead'], [5.5, '/back'], [6.5, '/left'], [7.5, '/right'], [8, '/up'], [9.5, 'gone']];
    let next = 0;
    const drone = drive('robot-drone-phone', 14, (life, { time }, { net }) => {
      if (time > 0.3 && !net.phone.wish && next === 0) net.joins(net.phone, 'Coff-Drone', 'your-password', time, 0.5);
      const [at, order] = orders[next] ?? [Infinity, ''];
      if (time < at) return;
      next++;
      const { pose, z } = life.robot as Drone;
      seen.push([pose.x, pose.y, z]);
      if (order === 'gone') net.parts(net.phone);
      else net.ask(net.phone, { address: `http://192.168.4.1${order}` }, time);
    }).robot as Drone;
    expect(next).toBe(orders.length);
    const [floor, begin, ahead, , left, , gone] = seen as [number[], number[], number[], number[], number[], number[], number[]];
    expect(floor[2]).toBe(0);
    expect(ahead[0]! - begin[0]!).toBeGreaterThan(60);
    expect(left[1]! - begin[1]!).toBeGreaterThan(60);
    expect(gone[2]).toBeGreaterThan(500);
    expect([drone.crashed, drone.z]).toEqual([false, 0]);
  });
});
