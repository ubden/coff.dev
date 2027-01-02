import { useEffect, useState, type RefObject } from 'react';

/** Two files need so much beside each other. In a smaller window one stands above the other. */
const SIDE_BY_SIDE = 640;
const TREE_WIDTH = 226;

/** Whether the two files have to stand one above the other. */
export function useStacked(body: RefObject<HTMLElement | null>, two: boolean, tree: boolean): boolean {
  const [stacked, setStacked] = useState(false);
  useEffect(() => {
    if (!two || !body.current) return;
    const watch = new ResizeObserver(([e]) => setStacked(e!.contentRect.width - (tree ? TREE_WIDTH : 0) < SIDE_BY_SIDE));
    watch.observe(body.current);
    return () => watch.disconnect();
  }, [two, tree]);
  return stacked;
}
