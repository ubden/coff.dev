import type { Point } from '@coff/catalog';
import type { Things } from '@coff/project';
import { FIND_SIZES } from '@coff/robot';
import { memo } from 'react';
import { KINDS, type Kind } from '../floor/plan.ts';

const line = (points: readonly Point[], closed = false): string => `M${points.map(([x, y]) => `${x} ${y}`).join('L')}${closed ? 'Z' : ''}`;
const placed = (at: Point, turned = 0): string => `translate(${at[0]} ${at[1]})${turned ? ` rotate(${turned})` : ''}`;
const Box = ({ at, size: [w, d], turned, className }: { at: Point; size: Point; turned?: number | undefined; className: string }) => <rect x={-w / 2} y={-d / 2} width={w} height={d} transform={placed(at, turned)} className={className} />;

/** One kind of things from above. Everything in millimetres, y goes up. */
function Layer({ kind, things }: { kind: Kind; things: Things }) {
  switch (kind) {
    case 'areas':
      return things.areas?.map((a, i) => <path key={i} className={`on-${a.kind}`} d={line(a.points, true)} />);
    case 'hills':
      return things.hills?.map(({ at, radius, tall }, i) => <circle key={i} cx={at[0]} cy={at[1]} r={radius} className={tall < 0 ? 'hollow' : 'hill'} style={{ opacity: Math.min(1, 0.35 + Math.abs(tall) / 80) }} />);
    case 'ramps':
      return things.ramps?.map(({ at, size: [w, d], turned }, i) => (
        <g key={i} transform={placed(at, turned)} className="ramp">
          <rect x={-w / 2} y={-d / 2} width={w} height={d} />
          <path d={`M${-0.15 * w} ${-d / 2}V${d / 2}M${0.15 * w} ${-d / 2}V${d / 2}M${-0.42 * w} 0H${-0.2 * w}M${-0.27 * w} ${0.07 * w}L${-0.2 * w} 0L${-0.27 * w} ${-0.07 * w}M${0.42 * w} 0H${0.2 * w}M${0.27 * w} ${0.07 * w}L${0.2 * w} 0L${0.27 * w} ${-0.07 * w}`} />
        </g>
      ));
    case 'goals':
      return things.goals?.map(({ at, size, look, out }, i) => (out ? <circle key={i} cx={at[0]} cy={at[1]} r={size / 2} className={`goal ${look ?? ''}`} /> : <Box key={i} at={at} size={[size, size]} className={`goal ${look ?? ''}`} />));
    case 'stripes':
      return things.stripes.map(({ points, closed, width, look }, i) => <path key={i} className={`line ${look ?? ''}`} d={line(points, closed)} strokeWidth={width} />);
    case 'finds':
      return things.finds?.map(({ kind: find, at, turned }, i) => <Box key={i} at={at} turned={turned} size={[FIND_SIZES[find].size[0], FIND_SIZES[find].size[1]]} className={`find ${find}`} />);
    case 'cubes':
      return things.cubes?.map(({ at, size, turned, look }, i) => <Box key={i} at={at} turned={turned} size={[size, size]} className={`solid ${look}`} />);
    case 'free':
      return things.free?.map(({ kind: of, at, size, turned, look }, i) => (of === 'box' ? <Box key={i} at={at} turned={turned} size={[size, size]} className={`solid ${look}`} /> : <circle key={i} cx={at[0]} cy={at[1]} r={size / 2} className={`solid ${look}`} />));
    case 'walls':
      return things.walls.map(({ at, size, turned, look }, i) => <Box key={i} at={at} turned={turned} size={size} className={`solid ${look}`} />);
    case 'targets':
      return things.targets?.map(({ at, size, look, to }, i) => (
        <g key={i}>
          {to && <path className="way" d={line([at, to])} />}
          <Box at={at} size={[16, size]} className={`solid ${look}`} />
        </g>
      ));
    case 'lamps':
      return things.lamps.map(({ at, flame }, i) => (
        <g key={i} transform={placed(at)} className={flame ? 'light flame' : 'light'}>
          <circle r={30} />
          <circle r={12} />
        </g>
      ));
  }
}

/** Everything on a floor, from what lies at the bottom to what stands on top. */
export const FloorThings = memo(function FloorThings({ things }: { things: Things }) {
  return KINDS.map((kind) => (
    <g key={kind}>
      <Layer kind={kind} things={things} />
    </g>
  ));
});
