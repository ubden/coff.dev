import type { Point, Text } from '@coff/catalog';
import { FINDS, WALL_LOOKS, type FindKind, type GroundKind, type Things } from '@coff/project';
import { F } from '../texts-floor.ts';
import type { Pen, Spot, Tool } from './pen.ts';
import { add, areaOf, boxOf, flatten, FREE, paint, trackOf, type Done, type Kind, type Picked } from './plan.ts';

/** From where a tool was pressed down to where it is now, and the way between. */
export interface Stroke {
  from: Point;
  to: Point;
  way: readonly Point[];
}

const groundOf = (tool: Tool): GroundKind | undefined => (tool.startsWith('on ') ? (tool.slice(3) as GroundKind) : undefined);
/** These follow the hand; the others only care for the first and the last point. */
export const isStroke = ({ tool, round }: Pick<Pen, 'tool' | 'round'>): boolean => tool === 'hill' || tool === 'hollow' || tool === 'flat' || tool === 'track' || (!!groundOf(tool) && round);

/** Colours of new things, one after the other. */
const LOOKS = ['red', 'blue', 'green', 'wood'] as const;
const isFind = (spot: Spot): spot is FindKind => (FINDS as readonly string[]).includes(spot);
const whole = (v: number): number => Math.round(v * 10) / 10;
/** Shorter than this nobody has pulled, only clicked. */
const PULL = 25;

/** What a tool puts on the floor with this stroke. */
export function put(things: Things, pen: Pick<Pen, 'tool' | 'radius' | 'tall' | 'wide' | 'round' | 'grid'>, { from, to, way }: Stroke): Done {
  const { tool } = pen;
  const nothing: Done = { things, picks: [] };
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const pulled = Math.hypot(dx, dy) >= PULL;
  const middle: Point = [whole((from[0] + to[0]) / 2), whole((from[1] + to[1]) / 2)];
  const look = (kind: Kind) => LOOKS[(things[kind]?.length ?? 0) % LOOKS.length]!;
  const one = (kind: Kind, thing: object) => add(things, [{ kind, one: thing }]);
  const ground = groundOf(tool);
  if (ground) {
    const corners = pen.round ? way : pulled ? boxOf(from, to) : boxOf([to[0] - 150, to[1] - 150], [to[0] + 150, to[1] + 150]);
    const area = areaOf(ground, corners);
    return area ? one('areas', area) : nothing;
  }
  switch (tool) {
    case 'pick':
      return nothing;
    case 'wall': {
      if (!pulled) return one('walls', { at: to, size: [400, 14], tall: 100, look: 'wall' });
      // A hand that is nearly straight means straight.
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const near = Math.round(angle / 15) * 15;
      const turned = (((pen.grid && Math.abs(near - angle) < 4 ? near : Math.round(angle)) % 180) + 180) % 180;
      return one('walls', { at: middle, size: [whole(Math.hypot(dx, dy)), 14], tall: 100, look: 'wall', ...(turned && { turned }) });
    }
    case 'box':
      return one('walls', pulled ? { at: middle, size: [Math.max(20, whole(Math.abs(dx))), Math.max(20, whole(Math.abs(dy)))], tall: 120, look: look('walls') } : { at: to, size: [160, 160], tall: 120, look: look('walls') });
    case 'ramp': {
      if (!pulled) return one('ramps', { at: to, size: [600, 300], tall: 50 });
      const [w, d] = [Math.abs(dx), Math.abs(dy)];
      const [long, across] = [Math.max(200, w, d), Math.max(120, Math.min(w, d))];
      return one('ramps', { at: middle, size: [whole(long), whole(across)], tall: Math.round(Math.min(60, long / 12)), ...(d > w && { turned: 90 }) });
    }
    case 'hill':
    case 'hollow':
      return { ...paint(things, way, { radius: pen.radius, tall: tool === 'hill' ? pen.tall : -pen.tall }), picks: [] };
    case 'flat':
      return { things: flatten(things, way, pen.radius), picks: [] };
    case 'track': {
      const track = trackOf(way, pen.wide);
      return track ? one('stripes', track) : nothing;
    }
    case 'lamp':
      return one('lamps', { at: to, candela: 40 });
    case 'candle':
      return one('lamps', { at: to, candela: 1, flame: true });
    case 'cube':
      return one('cubes', { at: to, size: 30, look: look('cubes') });
    case 'goal':
      return one('goals', { at: to, size: 60 });
    case 'target':
      return one('targets', { at: to, size: 90, tall: 130, look: look('targets') });
    case 'ball':
    case 'crate':
    case 'can': {
      const kind = tool === 'crate' ? 'box' : tool;
      return one('free', { kind, at: to, ...FREE[kind], look: look('free') });
    }
    default:
      return isFind(tool as Spot) ? one('finds', { kind: tool, at: to }) : nothing;
  }
}

/** What a thing on the floor is called. */
export function nameOfThing(things: Things, { kind, index }: Picked): Text {
  switch (kind) {
    case 'walls':
      return things.walls[index]?.look === 'wall' ? F.wall : F.box;
    case 'stripes':
      return F.track;
    case 'lamps':
      return things.lamps[index]?.flame ? F.candle : F.lamp;
    case 'cubes':
      return F.cube;
    case 'goals':
      return F.goal;
    case 'hills':
      return (things.hills?.[index]?.tall ?? 0) < 0 ? F.hollow : F.hill;
    case 'targets':
      return F.target;
    case 'free':
      return { ball: F.ball, box: F.crate, can: F.can }[things.free?.[index]?.kind ?? 'ball'];
    case 'areas':
      return F[things.areas?.[index]?.kind ?? 'carpet'];
    case 'ramps':
      return F.ramp;
    case 'finds':
      return F[things.finds?.[index]?.kind ?? 'gas'];
  }
}

export const LOOK_NAMES = { wall: F.wallLook, wood: F.wood, red: F.red, blue: F.blue, green: F.green } as const satisfies Record<(typeof WALL_LOOKS)[number], Text>;
