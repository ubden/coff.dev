import { lazy, Suspense } from 'react';
import { closeBoard, openBoard, useBoardDoor } from '../board/door.ts';
import { useText } from '../store.ts';
import { LOAD } from '../texts-load.ts';
import { Icon } from './Icon.tsx';

const LoadWindow = lazy(() => import('./Load.tsx').then((m) => ({ default: m.LoadWindow })));

/** The window for real boards, over every screen. */
export function LoadDoor() {
  const wish = useBoardDoor();
  return (
    wish && (
      <Suspense>
        <LoadWindow wish={wish} onClose={closeBoard} />
      </Suspense>
    )
  );
}

/** The button in the bar of the desk. */
export function LoadToggle() {
  const text = useText();
  return (
    <button type="button" className="toggle load-toggle" title={text(LOAD.hint)} aria-haspopup="dialog" onClick={() => openBoard()}>
      <Icon name="load" />
      {text(LOAD.short)}
    </button>
  );
}
