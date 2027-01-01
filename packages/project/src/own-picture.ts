import type { Text } from '@coff/catalog';

// Pictures come from anywhere. PNG and JPEG are only looked at: what they are and how large. An SVG is written anew out of
// the shapes in it, so that nothing gets through that runs, loads something or points outside.

/** A picture as a data address, with its size in dots. */
export interface Drawing {
  href: string;
  width: number;
  height: number;
}

/** Letters of a data address, and dots along one side. */
export const PICTURE_ROOM = 400_000;
const SIDE = 4096;
const SHAPES = 4000;
const DEEP = 40;

const wrong = (tr: string, en: string): { wrong: Text } => ({ wrong: { tr, en } });
export const TOO_BIG = wrong('Resim çok büyük. En çok 300 KB olabilir.', 'The picture is too big. It can have 300 KB at most.');

/** Looks at a picture of a project. Gives it back safe to show, or says what is wrong with it. */
export function readDrawing(href: string): Drawing | { wrong: Text } {
  if (href.length > PICTURE_ROOM) return TOO_BIG;
  const svg = /^data:image\/svg\+xml(?:;charset=utf-?8)?(;base64)?,(.*)$/is.exec(href);
  if (svg) {
    try {
      return cleanSvg(svg[1] ? new TextDecoder().decode(bytesOf(svg[2]!)) : decodeURIComponent(svg[2]!));
    } catch {
      return wrong('Resim okunamıyor.', 'The picture cannot be read.');
    }
  }
  const dots = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(href);
  if (!dots) return wrong('Resim PNG, JPEG ya da SVG olmalı.', 'The picture has to be a PNG, a JPEG or an SVG.');
  let size: [number, number] | undefined;
  try {
    size = sizeOf(bytesOf(dots[2]!), dots[1] as 'png' | 'jpeg');
  } catch {
    size = undefined;
  }
  if (!size || !(size[0] > 0 && size[1] > 0)) return wrong('Resim okunamıyor.', 'The picture cannot be read.');
  if (Math.max(...size) > SIDE) return wrong(`Resmin bir kenarı en çok ${SIDE} nokta olabilir.`, `A side of the picture can have ${SIDE} dots at most.`);
  return { href, width: size[0], height: size[1] };
}

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** What stands in the head of the file. */
function sizeOf(bytes: Uint8Array, kind: 'png' | 'jpeg'): [number, number] | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === 'png') return view.getUint32(0) === 0x89504e47 && view.getUint32(12) === 0x49484452 ? [view.getUint32(16), view.getUint32(20)] : undefined;
  if (view.getUint16(0) !== 0xffd8) return undefined;
  for (let at = 2; at < bytes.length; ) {
    if (bytes[at] !== 0xff) return undefined;
    const mark = bytes[at + 1]!;
    // The marks that begin a frame, but not the tables between them.
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return [view.getUint16(at + 7), view.getUint16(at + 5)];
    at += mark === 0xff ? 1 : 2 + view.getUint16(at + 2);
  }
  return undefined;
}

const ELEMENTS = new Set(['g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath']);
const LOOKS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility', 'clip-path', 'clip-rule', 'stop-color', 'stop-opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'letter-spacing'];
const PLACES = ['id', 'd', 'x', 'y', 'dx', 'dy', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'width', 'height', 'points', 'transform', 'offset', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'clipPathUnits', 'pathLength', 'textLength'];
const ALLOWED = new Set([...LOOKS, ...PLACES]);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s: string): string =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (_, hex?: string, number?: string, name?: string) => {
    const code = hex ? parseInt(hex, 16) : Number(number);
    return name ? (ENTITIES[name] ?? '') : code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
const safe = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

/** A value that only draws: a function in it can be a colour, a movement or a reference inside of the same picture. */
const draws = (value: string): boolean => !/[\\@{}]/.test(value) && [...value.matchAll(/([\w-]*)\s*\(([^)]*)/g)].every(([, name, of]) => (/^url$/i.test(name!) ? /^\s*['"]?#[\w.:-]+['"]?\s*$/.test(of!) : /^(?:rgba?|hsla?|translate|scale|rotate|matrix|skewX|skewY)$/.test(name!)));

/** Writes an SVG anew, with nothing in it but shapes. */
export function cleanSvg(text: string): Drawing | { wrong: Text } {
  if (text.length > PICTURE_ROOM) return TOO_BIG;
  // Drawing programs like to put the colours into rules: .a { fill: #fff }
  const rules = new Map<string, [string, string][]>();
  for (const [, sheet] of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style\s*>/gi))
    for (const [, names, body] of sheet!.replace(/<!\[CDATA\[|\]\]>|\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
      for (const name of names!.split(',')) if (/^\s*\.[\w-]+\s*$/.test(name)) rules.set(name.trim().slice(1), [...(rules.get(name.trim().slice(1)) ?? []), ...styles(body!)]);

  let out = '';
  let box: [number, number, number, number] | undefined;
  /** Elements that are open, and how many of them go away with everything in them. */
  const open: string[] = [];
  let gone = 0;
  let count = 0;
  const each = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>|<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*')|\s+)*)\s*(\/?)>|[^<]+|</gi;
  for (const [all, closes, name, given, alone] of text.matchAll(each)) {
    if (name === undefined) {
      if (!gone && open.some((o) => o === 'text') && all !== '<' && !all.startsWith('<')) out += safe(plain(all));
      continue;
    }
    if (closes) {
      if (gone) gone--;
      else if (open.length && open.at(-1) === name) out += open.pop() === 'svg' && open.length === 0 ? '' : `</${name}>`;
      continue;
    }
    if (gone) {
      if (!alone) gone++;
      continue;
    }
    const attributes = [...given!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, key, a, b]): [string, string] => [key!, plain(a ?? b ?? '')]);
    if (name === 'svg' && !box) {
      box = boxOf(new Map(attributes));
      if (!box) return wrong('SVG resminin boyu yok. "width" ve "height" ya da "viewBox" gerekir.', 'The SVG has no size. It needs "width" and "height" or a "viewBox".');
      if (alone) break;
      open.push(name);
      continue;
    }
    if (!box) return wrong('Bu dosya bir SVG resmi değil.', 'This file is no SVG picture.');
    if (!ELEMENTS.has(name)) {
      if (!alone) gone++;
      continue;
    }
    if (++count > SHAPES || open.length > DEEP) return wrong(`SVG resminde çok fazla şekil var. En çok ${SHAPES} olabilir.`, `There are too many shapes in the SVG. It can have ${SHAPES} at most.`);
    const kept = new Map<string, string>();
    for (const [key, value] of attributes) {
      if (key === 'class') for (const c of value.split(/\s+/)) for (const [k, v] of rules.get(c) ?? []) kept.set(k, v);
      else if (/^(?:xlink:)?href$/.test(key)) {
        // Gradients take over the colours of others in the same picture.
        if (/Gradient$/.test(name) && /^#[\w.:-]+$/.test(value)) kept.set('href', value);
      } else if (key !== 'style') kept.set(key, value);
    }
    for (const [, value] of attributes.filter(([key]) => key === 'style')) for (const [k, v] of styles(value)) kept.set(k, v);
    let line = '';
    for (const [key, value] of kept) if ((ALLOWED.has(key) || key === 'href') && draws(value)) line += ` ${key}="${safe(value)}"`;
    out += `<${name}${line}${alone ? '/' : ''}>`;
    if (!alone) open.push(name);
  }
  if (!box) return wrong('Bu dosya bir SVG resmi değil.', 'This file is no SVG picture.');
  while (open.length > 1) out += `</${open.pop()!}>`;
  const [x, y, w, h] = box;
  const href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${out}</svg>`)}`;
  return href.length > PICTURE_ROOM ? TOO_BIG : { href, width: w, height: h };
}

const styles = (text: string): [string, string][] =>
  text.split(';').flatMap((part): [string, string][] => {
    const [, key, value] = /^\s*([\w-]+)\s*:\s*(.+?)\s*(?:!important)?\s*$/s.exec(part) ?? [];
    return key && value && LOOKS.includes(key) ? [[key, value]] : [];
  });

function boxOf(given: ReadonlyMap<string, string>): [number, number, number, number] | undefined {
  const parts = (given.get('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const [w, h] = [given.get('width'), given.get('height')].map((s) => Number(/^\s*([\d.]+)\s*(?:px|mm|cm|in|pt|pc)?\s*$/.exec(s ?? '')?.[1]));
  const box = parts.length === 4 && parts.every(Number.isFinite) ? parts : [0, 0, w!, h!];
  return box[2]! > 0 && box[3]! > 0 && box.every((n) => Math.abs(n) < 1e6) ? (box as [number, number, number, number]) : undefined;
}
