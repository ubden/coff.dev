import './tiles.css';
import type { Text } from '@coff/catalog';
import { Icon } from '../parts/Icon.tsx';
import { useText } from '../store.ts';
import { TILES } from './texts-tiles.ts';
import { setView, VIEWS, type View } from './view-choice.ts';

const LOOK = { tiles: ['tiles', TILES.tiles, TILES.tilesHint], code: ['code', TILES.code, TILES.codeHint], both: ['split', TILES.both, TILES.bothHint] } as const;

/** Blocks, text, or both next to each other. `not`: why this file has no blocks. */
export function ViewSwitch({ view, not }: { view: View; not: Text | undefined }) {
  const text = useText();
  return (
    <span className="switch code-view" role="group" aria-label={text(TILES.view)}>
      {VIEWS.map((v) => {
        const [icon, word, hint] = LOOK[v];
        return (
          <button key={v} type="button" aria-pressed={v === view} aria-label={text(word)} title={text(v !== 'code' && not ? not : hint)} disabled={v !== 'code' && !!not} onClick={() => setView(v)}>
            <Icon name={icon} size={17} />
            <span>{text(word)}</span>
          </button>
        );
      })}
    </span>
  );
}
