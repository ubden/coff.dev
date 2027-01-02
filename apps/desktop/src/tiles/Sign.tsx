import type { Drawer } from './drawers.ts';

/** A sign for each drawer, in the lines of the other icons. */
const PATHS: Record<Drawer, string> = {
  parts: 'M7 7h10v10H7zM10 7V4M14 7V4M10 20v-3M14 20v-3M7 10H4M7 14H4M20 10h-3M20 14h-3',
  events: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM10 8.5l5.5 3.5-5.5 3.5z',
  pins: 'M12 13v8M8.5 3.5h7v4L18 11v2H6v-2l2.5-3.5z',
  time: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2.2',
  if: 'M12 20v-6M12 14L5.5 7.5M12 14l6.5-6.5M5.5 12V7.5H10M18.5 12V7.5H14',
  repeat: 'M5 11V9.5a3 3 0 0 1 3-3h11M15.5 3l3.5 3.5L15.5 10M19 13v1.5a3 3 0 0 1-3 3H5M8.5 21L5 17.5 8.5 14',
  math: 'M4 7.5h7M7.5 4v7M13.5 7.5H20M4.8 14.8l5 5M9.8 14.8l-5 5M13.5 15.5H20M13.5 19H20',
  logic: 'M3.5 9l3 3 5-6M14 15l6 6M20 15l-6 6M3.5 21L20 3.5',
  text: 'M4 19l5-13h1l5 13M5.8 14.5h7.4M20 11v8M20 15a2.6 2.6 0 1 0 0 .1',
  data: 'M4 9l8-4.5L20 9l-8 4.5zM4 9v7l8 4.5V13.5M20 9v7l-8 4.5',
  functions: 'M16 4.5c-3-.6-4 .8-4.5 3.5L9.5 17.5c-.5 2.4-1.5 3.4-4 3M7.5 10.5h7',
  serial: 'M4 5h16v11h-9l-4.5 4v-4H4zM8 9h8M8 12.3h5',
  net: 'M3.5 9.5a12 12 0 0 1 17 0M6.5 12.8a7.8 7.8 0 0 1 11 0M9.5 16a3.6 3.6 0 0 1 5 0M12 19.2v.3',
  store: 'M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6',
  more: 'M6 12v.1M12 12v.1M18 12v.1',
  mine: 'M12 4l2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.8L7 19l1.1-5.5L4 9.7 9.6 9z',
};

export const Sign = ({ of, size = 15 }: { of: Drawer; size?: number }) => (
  <svg className="tl-sign" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={PATHS[of]} />
  </svg>
);
