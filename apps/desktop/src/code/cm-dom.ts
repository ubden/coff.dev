import { PATHS, type IconName } from '../parts/Icon.tsx';

/** Pieces of a page for the parts of the editor that are not made with React. */

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...inside: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  e.append(...inside);
  return e;
}

export function icon(name: IconName, size = 16): SVGSVGElement {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  for (const [k, v] of Object.entries({ class: 'icon', width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, String(v));
  const path = document.createElementNS(space, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}

/** A button that leaves the cursor in the program. */
export function button(className: string, inside: Node | string, press: () => void, label?: string): HTMLButtonElement {
  const b = el('button', className, inside);
  b.type = 'button';
  if (label) {
    b.title = label;
    b.setAttribute('aria-label', label);
  }
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', press);
  return b;
}
