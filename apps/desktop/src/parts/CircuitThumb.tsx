import { drawSheet, sheetCanvas } from '@coff/canvas';
import type { Project } from '@coff/project';
import { useEffect, useRef, useState } from 'react';
import { loadItem, useApp } from '../store.ts';

/** One picture after the other, so that a page full of circuits stays quick. */
let queue: Promise<unknown> = Promise.resolve();
const inTurn = (work: () => void): void => {
  queue = queue.then(() => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(() => {
    work();
    done();
  }))));
};

/** Small picture of a circuit. It is drawn when it scrolls into view. */
export function CircuitThumb({ project, height, width }: { project: Project; width: number; height: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const items = useApp((s) => s.items);
  const wanted = [...new Set(project.items.map((i) => i.item))];
  const ready = seen && wanted.every((i) => items.has(i));

  useEffect(() => {
    const watch = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { rootMargin: '300px' });
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (seen) wanted.forEach((i) => void loadItem(i));
  }, [seen, wanted.join()]);

  useEffect(() => {
    if (!ready) return;
    let gone = false;
    void document.fonts.ready.then(() => inTurn(() => {
      if (gone || !box.current) return;
      const sheet = drawSheet(project, items, { lang: 'en', ground: 'none', named: false });
      const scale = Math.min(width / sheet.box[2], height / sheet.box[3]);
      const canvas = sheetCanvas(sheet, Math.max(sheet.box[2], sheet.box[3]) * scale * Math.min(2, window.devicePixelRatio || 1));
      canvas.style.width = `${sheet.box[2] * scale}px`;
      canvas.style.height = `${sheet.box[3] * scale}px`;
      box.current.replaceChildren(canvas);
    }));
    return () => {
      gone = true;
    };
  }, [ready, project, width, height]);

  return <div ref={box} className="thumb" style={{ width, height }} aria-hidden="true" />;
}
