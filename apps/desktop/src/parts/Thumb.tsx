import { BLEED, paintItem, type PropValues } from '@coff/catalog';
import { useEffect, useRef, useState } from 'react';
import { useItem } from '../store.ts';

/** Picture of an item. It is drawn when it scrolls into view, so long lists open at once. */
export function Thumb({ id, height, width, props }: { id: string; width: number; height: number; props?: PropValues }) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  const item = useItem(seen ? id : undefined);

  useEffect(() => {
    const node = box.current!;
    const watch = new IntersectionObserver(([e]) => e?.isIntersecting && setSeen(true), { rootMargin: '200px' });
    watch.observe(node);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    if (!item) return;
    let gone = false;
    void document.fonts.ready.then(() => {
      if (gone || !box.current) return;
      const [w, h] = [item.size[0] + 2 * BLEED, item.size[1] + 2 * BLEED];
      // Small parts are not blown up to the size of a board.
      const scale = Math.min(width / w, height / h, 7);
      const canvas = paintItem(item, props, scale * Math.min(2, window.devicePixelRatio || 1));
      canvas.style.width = `${w * scale}px`;
      canvas.style.height = `${h * scale}px`;
      box.current.replaceChildren(canvas);
    });
    return () => {
      gone = true;
    };
  }, [item, width, height]);

  return <div ref={box} className="thumb" style={{ width, height }} aria-hidden="true" />;
}
