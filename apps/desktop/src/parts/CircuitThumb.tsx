import { drawSheet, sheetCanvas } from '@coff/canvas';
import type { Items, Project } from '@coff/project';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { closeUp } from '../close-up.ts';
import { useItemsFor } from '../own-chips.ts';
import { loadItem } from '../store.ts';

/** One picture after the other, so that a page full of circuits stays quick. */
let queue: Promise<unknown> = Promise.resolve();
const inTurn = (work: () => void): void => {
  queue = queue.then(() => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(() => {
    work();
    done();
  }))));
};
/** When all drawings asked for so far are there. */
export const drawingsDone = (): Promise<unknown> => queue;

/** Whether something is in view, or will be after a little scrolling. */
export function useNear(box: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    // The margin only counts around the root, and it is the screen or a dialog that scrolls, not the window.
    const watch = new IntersectionObserver((all) => setNear(all.at(-1)!.isIntersecting), { root: box.current!.closest('dialog, .screen'), rootMargin: '300px' });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  return near;
}

/** The parts of a circuit, once all of them are loaded. */
export function useParts(project: Project | undefined): Items | undefined {
  const items = useItemsFor(project);
  const wanted = [...new Set(project?.items.map((i) => i.item))];
  useEffect(() => wanted.forEach((i) => void loadItem(i)), [wanted.join()]);
  return project && wanted.every((i) => items.has(i)) ? items : undefined;
}

interface PictureProps {
  project: Project;
  items: Items | undefined;
  /** Left out it is as wide as the place it has. */
  width?: number;
  height: number;
  /** Shows the parts that matter as large as the picture allows, and fills it to its edges. */
  close?: boolean;
  /** For those who want to know where it is. */
  at?: RefObject<HTMLDivElement | null>;
}

export function CircuitPicture({ project, items, height, width: fixed, close = false, at }: PictureProps) {
  const own = useRef<HTMLDivElement>(null);
  const box = at ?? own;
  const ready = items !== undefined;
  useEffect(() => {
    if (!items) return;
    let gone = false;
    void document.fonts.ready.then(() => inTurn(() => {
      if (gone || !box.current) return;
      const width = fixed ?? box.current.clientWidth;
      const sheet = drawSheet(project, items, { lang: 'en', ground: 'none', named: false });
      const near = close ? closeUp(project, items, sheet.box, width / height) : undefined;
      if (near) sheet.box = near;
      const scale = Math.min(width / sheet.box[2], height / sheet.box[3]);
      const canvas = sheetCanvas(sheet, Math.max(sheet.box[2], sheet.box[3]) * scale * Math.min(2, window.devicePixelRatio || 1));
      canvas.style.width = `${sheet.box[2] * scale}px`;
      canvas.style.height = `${sheet.box[3] * scale}px`;
      box.current.replaceChildren(canvas);
      box.current.classList.toggle('close', !!near);
    }));
    return () => {
      gone = true;
    };
  }, [ready, project, fixed, height]);
  return <div ref={box} className="thumb" style={{ width: fixed, height }} aria-hidden="true" />;
}

/** Small picture of a circuit. It is drawn when it scrolls into view. */
export function CircuitThumb({ project, height, width }: { project: Project; width: number; height: number }) {
  const at = useRef<HTMLDivElement>(null);
  const near = useNear(at);
  const seen = useRef(false);
  seen.current ||= near;
  return <CircuitPicture {...{ project, width, height, at }} items={useParts(seen.current ? project : undefined)} />;
}
