import { n, type Op, type Paint } from './pen.ts';

export const SANS = '"Instrument Sans Variable", "Instrument Sans", "Segoe UI", system-ui, sans-serif';
export const MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';

/** Moves the baseline so that y is the middle of the capital letters. */
const MIDDLE = 0.355;

const escape = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Turns drawing operations into SVG text. `box` is the visible area in millimetres. */
export function toSvg(ops: Op[], box: [x: number, y: number, w: number, h: number], prefix = 'g'): string {
  const defs: string[] = [];

  const paint = (p: Paint): string => {
    if (typeof p === 'string') return escape(p);
    const id = `${prefix}${defs.length}`;
    const stops = p.stops.map(([o, c]) => `<stop offset="${n(o)}" stop-color="${c}"/>`).join('');
    if ('linear' in p) {
      const [x1, y1, x2, y2] = p.linear.map(n);
      defs.push(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`);
    } else {
      const [cx, cy, r] = p.radial.map(n);
      defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}">${stops}</radialGradient>`);
    }
    return `url(#${id})`;
  };

  const draw = (list: Op[]): string =>
    list
      .map((o) => {
        if (o.op === 'group') {
          const turn = o.rot ? ` rotate(${n(o.rot)})` : '';
          return `<g transform="translate(${n(o.at[0])} ${n(o.at[1])})${turn}">${draw(o.ops)}</g>`;
        }
        if (o.op === 'picture') return `<image x="${n(o.x)}" y="${n(o.y)}" width="${n(o.w)}" height="${n(o.h)}" preserveAspectRatio="none" href="${escape(o.href)}"/>`;
        const opacity = o.opacity !== undefined && o.opacity !== 1 ? ` opacity="${n(o.opacity)}"` : '';
        if (o.op === 'text') {
          const anchor = { left: 'start', center: 'middle', right: 'end' }[o.align];
          const turn = o.rot ? ` transform="rotate(${n(o.rot)} ${n(o.x)} ${n(o.y)})"` : '';
          return (
            `<text x="${n(o.x)}" y="${n(o.y + o.size * MIDDLE)}" font-family="${escape(o.mono ? MONO : SANS)}" font-size="${n(o.size)}"` +
            ` font-weight="${o.weight}" fill="${escape(o.color)}" text-anchor="${anchor}"${turn}${opacity}>${escape(o.text)}</text>`
          );
        }
        const fill = o.fill === undefined ? 'none' : paint(o.fill);
        const stroke = o.stroke ? ` stroke="${escape(o.stroke)}" stroke-width="${n(o.width ?? 0.1)}"` : '';
        const round = o.round ? ' stroke-linecap="round" stroke-linejoin="round"' : '';
        return `<path d="${o.d}" fill="${fill}"${stroke}${round}${opacity}/>`;
      })
      .join('');

  const body = draw(ops);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.map(n).join(' ')}">` +
    (defs.length ? `<defs>${defs.join('')}</defs>` : '') +
    `${body}</svg>`
  );
}

/** Pictures that a browser has read. A canvas can only draw those at once. */
const read = new Map<string, HTMLImageElement>();
const reading = new Map<string, Promise<boolean>>();

/** Reads a picture, so that a canvas can draw it. Gives false when it is broken. */
export function readPicture(href: string): Promise<boolean> {
  let p = reading.get(href);
  if (!p) {
    const image = new Image();
    image.src = href;
    reading.set(href, (p = image.decode().then(() => (read.set(href, image), true), () => false)));
  }
  return p;
}
export const isRead = (href: string): boolean => read.has(href);

type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Draws the same operations on a canvas whose transform already maps millimetres to pixels. */
export function toCanvas(ops: Op[], ctx: Canvas2D): void {
  const paint = (p: Paint): string | CanvasGradient => {
    if (typeof p === 'string') return p;
    const g =
      'linear' in p
        ? ctx.createLinearGradient(...p.linear)
        : ctx.createRadialGradient(p.radial[0], p.radial[1], 0, p.radial[0], p.radial[1], p.radial[2]);
    for (const [offset, color] of p.stops) g.addColorStop(offset, color);
    return g;
  };

  for (const o of ops) {
    ctx.save();
    if (o.op === 'group') {
      ctx.translate(o.at[0], o.at[1]);
      if (o.rot) ctx.rotate((o.rot * Math.PI) / 180);
      toCanvas(o.ops, ctx);
    } else if (o.op === 'picture') {
      const image = read.get(o.href);
      if (image) ctx.drawImage(image, o.x, o.y, o.w, o.h);
      else {
        ctx.fillStyle = '#5b6570';
        ctx.fillRect(o.x, o.y, o.w, o.h);
      }
    } else {
      if (o.opacity !== undefined) ctx.globalAlpha *= o.opacity;
      if (o.op === 'text') {
        // Browsers refuse font sizes below about one pixel, so text is set ten times larger and scaled down.
        const k = 10;
        ctx.translate(o.x, o.y);
        if (o.rot) ctx.rotate((o.rot * Math.PI) / 180);
        ctx.scale(1 / k, 1 / k);
        ctx.font = `${o.weight} ${o.size * k}px ${o.mono ? MONO : SANS}`;
        ctx.textAlign = o.align;
        ctx.fillStyle = o.color;
        ctx.fillText(o.text, 0, o.size * MIDDLE * k);
      } else {
        const path = new Path2D(o.d);
        if (o.fill !== undefined) {
          ctx.fillStyle = paint(o.fill);
          ctx.fill(path);
        }
        if (o.stroke) {
          ctx.strokeStyle = o.stroke;
          ctx.lineWidth = o.width ?? 0.1;
          if (o.round) {
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
          }
          ctx.stroke(path);
        }
      }
    }
    ctx.restore();
  }
}
