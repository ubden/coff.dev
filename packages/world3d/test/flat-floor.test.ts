import { fitRobot, Life, placeFor } from '@coff/robot';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FloorEvents, Taken } from '../src/floor.ts';
import { items, LESSONS, OTHERS } from './robots.ts';

/** A canvas that only remembers what was drawn on it. */
class Sheet extends EventTarget {
  width = 300;
  height = 150;
  style: Record<string, string> = {};
  drawn: string[] = [];
  /** The places that lines went to, in points of the canvas. */
  spots: [number, number][] = [];
  private at = [1, 0, 0, 1, 0, 0];
  private readonly ctx = new Proxy({} as Record<string, unknown>, {
    get: (kept, name: string) => {
      if (name === 'canvas') return this;
      if (name in kept) return kept[name];
      return (...args: unknown[]) => {
        this.drawn.push(name);
        if (name === 'setTransform') this.at = args as number[];
        if (name === 'moveTo' || name === 'lineTo') this.spots.push([this.at[0]! * (args[0] as number) + this.at[4]!, this.at[3]! * (args[1] as number) + this.at[5]!]);
        if (name === 'getImageData' || name === 'createImageData') return { data: new Uint8ClampedArray(4 * (args[2] as number ?? args[0]) * (args[3] as number ?? args[1])) };
        if (name === 'measureText') return { width: 10 };
        if (/^create/.test(name)) return { addColorStop: () => undefined, setTransform: () => undefined };
        return undefined;
      };
    },
  });

  getContext(): unknown {
    return this.ctx;
  }
  getBoundingClientRect(): object {
    return { left: 0, top: 0, width: 800, height: 600 };
  }
  setPointerCapture(): void {}
  remove(): void {}
}

let { FlatFloor } = {} as typeof import('../src/flat-floor.ts');
beforeAll(async () => {
  vi.stubGlobal('document', { createElement: () => new Sheet() });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  ({ FlatFloor } = await import('../src/flat-floor.ts'));
});
afterAll(() => vi.unstubAllGlobals());

function floorFor(name: string) {
  const project = LESSONS.get(name) ?? OTHERS.get(name)!;
  const fit = fitRobot(project, items)!;
  const place = placeFor(project.drive);
  const life = new Life(fit, place);
  const told: { moved: [Taken, readonly [number, number], boolean][]; picked: (Taken | null)[]; drawn: (readonly [number, number])[][] } = { moved: [], picked: [], drawn: [] };
  const events = { move: (...a: [Taken, [number, number], boolean]) => told.moved.push(a), pick: (t: Taken | null) => told.picked.push(t), draw: (l: [number, number][]) => told.drawn.push(l) } as unknown as FloorEvents;
  const floor = new FlatFloor({ clientWidth: 800, clientHeight: 600, append: () => undefined } as unknown as HTMLElement, events);
  floor.show(project, items, fit, place, null);
  floor.setLife(life, null);
  const sheet = floor.canvas as unknown as Sheet;
  const point = (type: string, x: number, y: number, more = {}) => sheet.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, button: 0, pointerId: 1, movementX: 0, movementY: 0, ...more }));
  return { floor, sheet, life, place, told, point };
}

describe('a robot on a computer without 3D graphics', () => {
  it('draws the floor of every lesson, and the robot on it', () => {
    for (const name of LESSONS.keys()) {
      const { floor, sheet, place, life } = floorFor(name);
      [sheet.drawn, sheet.spots] = [[], []];
      floor.renderNow();
      expect(sheet.drawn, name).toContain('drawImage');
      // The robot stands where the run says.
      const s = Math.min(800 / (place.size[0] + 90), 600 / (place.size[1] + 90));
      const [x, y] = [400 + (life.robot.pose.x - place.size[0] / 2) * s, 300 - (life.robot.pose.y - place.size[1] / 2) * s];
      expect(sheet.spots.some(([u, v]) => Math.hypot(u - x, v - y) < 160 * s), name).toBe(true);
      expect(sheet.spots.every((p) => p.every(Number.isFinite)), name).toBe(true);
      floor.destroy();
    }
  }, 120_000);

  it('lets the hand take the robot somewhere else, and tells what was clicked', () => {
    const { floor, point, told, life, place } = floorFor('robot-line');
    const s = Math.min(800 / (place.size[0] + 90), 600 / (place.size[1] + 90));
    const [x, y] = [400 + (life.robot.pose.x - place.size[0] / 2) * s, 300 - (life.robot.pose.y - place.size[1] / 2) * s];
    point('pointerdown', x, y);
    point('pointermove', x + 50, y);
    point('pointerup', x + 50, y);
    expect(told.moved.map(([taken, , end]) => [taken.what, end])).toEqual([['robot', false], ['robot', true]]);
    expect(told.moved.at(-1)![1][0]).toBeCloseTo(life.robot.pose.x + 50 / s, 3);
    point('pointerdown', 2, 2);
    point('pointerup', 2, 2);
    expect(told.picked).toEqual([null]);
    floor.destroy();
  });

  it('keeps a line that is drawn by hand', () => {
    const { floor, point, told } = floorFor('robot-line');
    floor.setInking(true);
    point('pointerdown', 100, 100);
    for (let i = 1; i < 8; i++) point('pointermove', 100 + 40 * i, 100);
    point('pointerup', 400, 100);
    expect(told.drawn).toHaveLength(1);
    expect(told.drawn[0]!.length).toBeGreaterThan(4);
    floor.destroy();
  });

  it('follows the robot, and comes closer with the wheel', () => {
    const { floor, sheet, life } = floorFor('robot-line');
    floor.setSight('follow');
    life.robot.pose.x += 200;
    [sheet.spots, sheet.drawn] = [[], []];
    floor.renderNow();
    // The robot is in the middle.
    expect(sheet.spots.some(([u, v]) => Math.hypot(u - 400, v - 300) < 200)).toBe(true);
    const wide = (() => { const xs = sheet.spots.map(([u]) => u); return Math.max(...xs) - Math.min(...xs); })();
    floor.zoomBy(2);
    sheet.spots = [];
    floor.renderNow();
    const xs = sheet.spots.map(([u]) => u);
    expect((Math.max(...xs) - Math.min(...xs)) / wide).toBeCloseTo(2, 1);
    floor.destroy();
  });
});
