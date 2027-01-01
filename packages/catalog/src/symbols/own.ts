import { define } from './define.ts';

/** A picture that somebody brought along, as a data address. It fills the whole room. */
export const picture = define<{ href: string; w: number; h: number; height?: number }>({
  size: (p) => [p.w, p.h],
  draw: (pen, p) => {
    pen.shadow(-p.w / 2, -p.h / 2, p.w, p.h, 0.4, p.height ?? 1.6);
    pen.picture(-p.w / 2, -p.h / 2, p.w, p.h, p.href);
  },
  solids: (p) => [{ body: 'box', at: [0, 0], size: [p.w, p.h], z: [0, p.height ?? 1.6], material: 'plastic-black' }],
});
