import { useRef } from 'react';
import { setPanels, SPAN, spanOf } from '../panels.ts';
import { useText } from '../store.ts';
import { P } from '../texts-panels.ts';
import { Divider } from './Divider.tsx';

const PLACE = { shelf: '.shelf', info: '.inspector', low: '.inspector' } as const;

/** The border of a panel beside the drawing. It is pulled with the pointer or moved with the arrow keys. */
export function PanelBorder({ panel, onDone }: { panel: keyof typeof SPAN; onDone: () => void }) {
  const text = useText();
  const here = useRef<HTMLDivElement>(null);
  const box = () => here.current!.parentElement!.querySelector(`:scope > ${PLACE[panel]}`)!.getBoundingClientRect();
  const size = (r: DOMRect) => (panel === 'low' ? r.height : r.width);
  const set = (pixels: number) => setPanels({ [panel]: spanOf(panel, pixels) });
  const [least, most] = SPAN[panel];
  return (
    <>
      <div ref={here} hidden />
      <Divider
        way={panel === 'low' ? 'y' : 'x'}
        className={panel === 'shelf' ? 'for-shelf' : 'for-info'}
        label={text(P.border[panel])}
        hint={text(P.hint)}
        value={here.current ? ((size(box()) - least) / (most - least)) * 100 : 50}
        onDrag={(at) => {
          const r = box();
          set(panel === 'shelf' ? at - r.left : panel === 'info' ? r.right - at : r.bottom - at);
        }}
        onStep={(way) => set(size(box()) + (panel === 'shelf' ? way : -way) * 24)}
        onReset={() => setPanels({ [panel]: 0 })}
        onDone={onDone}
      />
    </>
  );
}
