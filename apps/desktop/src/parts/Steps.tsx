import type { Text } from '@coff/catalog';
import { tellStep, type Items, type StepTrack } from '@coff/project';
import { useText } from '../store.ts';
import { M } from '../texts-menu.ts';
import { Popup } from './Popup.tsx';

/** So many steps are shown in each direction. */
const SHOWN = 40;

/** Steps of one kind in words, those that can be undone from the last one back. */
export interface Told {
  title?: Text;
  past: readonly Text[];
  future: readonly Text[];
  /** Below 0: so many steps back. */
  onGo: (by: number) => void;
}

/** The steps of a lane of the project in words. */
export const toldOf = ({ past, future }: StepTrack, items: Items): Pick<Told, 'past' | 'future'> => ({
  past: past.slice(-SHOWN).reverse().map((s) => tellStep(s, items)),
  future: future.slice(0, SHOWN).map((s) => tellStep(s, items)),
});

export const filledWith = (t: Text, words: Text): Text => ({ tr: t.tr.replace('{}', words.tr), en: t.en.replace('{}', words.en) });

/** The list of the last steps, to jump to one of them. What it shows is worked out only when somebody opens it. */
export function Steps({ tell, disabled }: { tell: () => readonly Told[]; disabled: boolean }) {
  const text = useText();
  return (
    <Popup icon="steps" label={text(M.steps)} disabled={disabled} className="steps-button">
      {(close) => (
        <div className="step-list">
          {tell().map((told, n) => (
            <section key={n}>
              {told.title && <h3>{text(told.title)}</h3>}
              {!told.past.length && !told.future.length && <p className="quiet">{text(M.stepsNone)}</p>}
              <ol>
                {[...told.future].reverse().map((words, i) => (
                  <li key={`f${i}`} className="later">
                    <button type="button" title={text(filledWith(M.willRedo, words))} onClick={() => (close(), told.onGo(told.future.length - i))}>
                      {text(words)}
                    </button>
                  </li>
                ))}
                {(told.past.length > 0 || told.future.length > 0) && <li className="here">{text(M.stepsNow)}</li>}
                {told.past.map((words, i) => (
                  <li key={`p${i}`}>
                    <button type="button" title={text(filledWith(M.willUndo, words))} onClick={() => (close(), told.onGo(-1 - i))}>
                      {text(words)}
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          ))}
          <p className="quiet">{text(M.stepsHint)}</p>
        </div>
      )}
    </Popup>
  );
}
