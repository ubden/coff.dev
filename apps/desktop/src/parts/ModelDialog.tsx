import '../style-chips.css';
import '../style-models.css';
import { CHIP_ROOM, changedChip, chipItem, chipName, cutSpice, legTrouble, modelChip, readSpice, SPICE_ROOM, spiceFile, spiceKind, spiceLetters, type Mistake, type Offered } from '@coff/project';
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import { keepChip, keptAs, useChips } from '../own-chips.ts';
import { closeModel, useModelWindow } from '../own-models.ts';
import { app, edit, say, useApp, useText } from '../store.ts';
import { CHIPS } from '../texts-chips.ts';
import { EXAMPLE, LEG_JOBS, MODELS } from '../texts-models.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { ChipPicture } from './ChipPicture.tsx';
import { Icon } from './Icon.tsx';
import type { Chosen } from './Shelf.tsx';

/** So many models are shown at once. Files of makers can hold thousands. */
const SHOWN = 40;

/** The window for models, while it is open. */
export function ModelWindow({ onTake }: { onTake: (pick: Chosen) => void }) {
  const open = useModelWindow();
  return open && <ModelDialog key={open.part ?? ''} part={open.part} onTake={onTake} />;
}

interface Start {
  text: string;
  name: string;
  title: string;
  legs: string[];
}
/** The text, the name and the legs of a part that is in the project. */
function startOf(part: string | undefined): Start | undefined {
  const chip = part === undefined ? undefined : app().history.now.chips?.[part];
  const model = chip && chipItem(part!, chip).item?.own?.model;
  return model && { text: chip.program, name: model.name, title: chipItem(part!, chip).item!.name, legs: model.legs };
}

function ModelDialog({ part, onTake }: { part: string | undefined; onTake: (pick: Chosen) => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { mine } = useChips();
  const box = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const [id, legId] = [useId(), useId()];
  const [start] = useState(() => startOf(part));
  const [words, setWords] = useState(start?.text ?? '');
  /** A file with several models. Only the lines of the chosen one stand in the field. */
  const [library, setLibrary] = useState<{ text: string; found: Offered[] }>();
  const [chosen, setChosen] = useState(start?.name ?? '');
  const [query, setQuery] = useState('');
  const [legs, setLegs] = useState<{ of: string; names: string[] } | undefined>(start && { of: start.name, names: start.legs });
  const [trouble, setTrouble] = useState<keyof typeof MODELS>();
  useEffect(() => box.current?.showModal(), []);

  const source = useDeferredValue(words);
  const { found, mistake } = useMemo(() => (source.trim() ? spiceFile(source) : { found: [], mistake: undefined }), [source]);
  const offered = found.find((f) => f.name.toLowerCase() === chosen.toLowerCase()) ?? found[0];
  const mistakes: Mistake[] = useMemo(() => (offered ? readSpice(source, offered.name).mistakes : mistake ? [mistake] : []), [source, offered, mistake]);
  const names = offered ? (legs?.of === offered.name && legs.names.length === offered.legs.length ? legs.names : offered.legs) : [];
  const odd = offered && legTrouble(names);
  const wrong = mistakes.filter((m) => !m.note);
  const notes = mistakes.filter((m) => m.note);
  const chip = useMemo(() => offered && !odd && modelChip(source, offered, names), [source, offered, odd, names]);
  // The field takes no more letters than that: whoever pasted more has only the beginning in it.
  const tooLong = words.length >= CHIP_ROOM.program || (!!chip && chip.program.length > CHIP_ROOM.program);
  const item = useMemo(() => (chip && !tooLong ? chipItem(part ?? 'model', chip, lang).item : undefined), [chip, tooLong, part, lang]);
  const ready = !!chip && !!item && !wrong.length && source === words;

  const offers = library?.found ?? found;
  const like = query.trim().toLowerCase();
  const fits = offers.filter((f) => f.name.toLowerCase().includes(like));

  const choose = (o: Offered) => {
    setChosen(o.name);
    setLegs(undefined);
    if (library) setWords(cutSpice(library.text, o.name));
  };
  const take = (from: string) => {
    // In a field for text every line ends with one letter, and the places of mistakes are counted that way.
    const all = from.replace(/\r\n?/g, '\n');
    const { found } = spiceFile(all);
    setTrouble(undefined);
    setQuery('');
    setLegs(undefined);
    setLibrary(found.length > 1 ? { text: all, found } : undefined);
    setChosen(found[0]?.name ?? '');
    setWords(found.length > 1 ? cutSpice(all, found[0]!.name) : all.length > CHIP_ROOM.program && found[0] ? cutSpice(all, found[0].name) : all.slice(0, CHIP_ROOM.program));
  };
  const bring = async (from: File | undefined) => {
    if (!from) return;
    if (from.size > SPICE_ROOM.file) return setTrouble('tooBig');
    const letters = spiceLetters(new Uint8Array(await from.arrayBuffer()));
    if (letters === undefined) return setTrouble('noText');
    take(letters);
  };
  /** Shows a place in the text. */
  const goTo = ({ line, col, length }: Mistake) => {
    const at = words.split('\n').slice(0, line - 1).reduce((sum, l) => sum + l.length + 1, 0) + col - 1;
    const field = area.current!;
    field.focus();
    field.setSelectionRange(at, at + length);
    field.scrollTop = Math.max(0, (line - 4) * 19);
  };
  const use = () => {
    if (!chip || !offered) return;
    const { now } = app().history;
    if (part !== undefined) {
      const { project, off } = changedChip(now, part, chip);
      edit(project);
      // Wires to legs that the new model does not have.
      if (off.length) say({ tr: MODELS.cameOff.tr.replace('{}', String(off.length)), en: MODELS.cameOff.en.replace('{}', String(off.length)) });
      return box.current?.close();
    }
    if (Object.keys(now.chips ?? {}).length >= CHIP_ROOM.chips) return setTrouble('noRoom');
    onTake({ id: '', own: { name: chipName(offered.name, [...Object.keys(now.chips ?? {}), ...mine.map((c) => c.name)]), chip } });
    box.current?.close();
  };
  const own = chip && { name: part ?? chipName(offered!.name), chip };
  const kept = own && keptAs(mine, own) === 'same';

  const spots = (list: Mistake[]) => (
    <ul>
      {list.slice(0, 60).map((m, i) => (
        <li key={i}>
          <button type="button" onClick={() => goTo(m)}>
            {text(MODELS.line).replace('{}', String(m.line))}
          </button>
          <span>{text(m.text)}</span>
        </li>
      ))}
    </ul>
  );
  const title = text(part === undefined ? MODELS.make : MODELS.edit);
  return (
    <dialog ref={box} className="sheet model-dialog" aria-label={title} onClose={closeModel} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="sheet-body">
        <header>
          <h2>{title}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        <p className="lead">{text(MODELS.makeText)}</p>
        <div className="model-body">
          <div className="model-text">
            <div className="model-ways">
              <label htmlFor={id}>{text(MODELS.text)}</label>
              {!words && <Button label={text(MODELS.example)} onClick={() => take(EXAMPLE)} />}
              <Button icon="open" label={text(MODELS.fromFile)} title={text(MODELS.fromFileHint)} onClick={() => file.current?.click()} />
              <input
                ref={file}
                type="file"
                accept=".lib,.mod,.cir,.sub,.txt,.mdl,.sp,.spi,.ckt,.inc"
                hidden
                onChange={(e) => {
                  const [f] = e.target.files ?? [];
                  e.target.value = '';
                  void bring(f);
                }}
              />
            </div>
            <textarea
              ref={area}
              id={id}
              value={words}
              rows={12}
              spellCheck={false}
              autoCapitalize="off"
              wrap="off"
              placeholder={`${text(MODELS.hint)}\n\n.model ...`}
              onPaste={(e) => {
                const all = e.clipboardData.getData('text/plain');
                // A whole file is treated like one that was opened: of many models one is chosen, and of a long text only the model is kept.
                if (words.trim() || all.length > SPICE_ROOM.file || (all.length < CHIP_ROOM.program && spiceFile(all).found.length < 2)) return;
                e.preventDefault();
                take(all);
              }}
              onChange={(e) => (setTrouble(undefined), setWords(e.target.value.slice(0, CHIP_ROOM.program)))}
            />
            {trouble && (
              <p className="note caution" role="alert">
                <Icon name="warn" />
                <span>{text(MODELS[trouble])}</span>
              </p>
            )}
            {wrong.length > 0 && (
              <div className="model-said bad" role="status">
                <h3>
                  <Icon name="warn" /> {text(MODELS.wrong)}
                </h3>
                {offered && <p>{text(MODELS.wrongText)}</p>}
                {spots(wrong)}
              </div>
            )}
            {tooLong && <p className="note caution">{text(MODELS.tooLong)}</p>}
            {ready && (
              <p className="note good" role="status">
                <Icon name="good" />
                <span>
                  <b>{text(MODELS.ready)}</b> {text(MODELS.readyText)}
                </span>
              </p>
            )}
            {notes.length > 0 && (
              <details className="model-said">
                <summary>
                  {text(MODELS.hints)} ({notes.length})
                </summary>
                {spots(notes)}
              </details>
            )}
          </div>
          <div className="model-part">
            {offers.length > 1 && (
              <section aria-label={text(MODELS.found).replace('{}', String(offers.length))}>
                <p className="quiet">{text(MODELS.found).replace('{}', String(offers.length))}</p>
                {offers.length > 10 && <input type="search" value={query} placeholder={text(MODELS.search)} aria-label={text(MODELS.search)} onChange={(e) => setQuery(e.target.value)} />}
                <ul className="model-list">
                  {fits.slice(0, SHOWN).map((f) => (
                    <li key={f.name}>
                      <button type="button" aria-pressed={f.name === (library ? chosen : offered?.name)} onClick={() => choose(f)}>
                        <b>{f.name}</b>
                        <span>{text(spiceKind(f.kind))}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {fits.length > SHOWN && <p className="quiet">{text(MODELS.more).replace('{}', String(fits.length - SHOWN))}</p>}
                {!fits.length && <p className="quiet">{text(MODELS.none)}</p>}
              </section>
            )}
            {offered && <ChipPicture item={item}>{item && <figcaption>{`${item.name}, ${text(spiceKind(offered.kind))}`}</figcaption>}</ChipPicture>}
            {offered && (
              <fieldset>
                <legend>{text(MODELS.legs)}</legend>
                <p className="quiet" id={legId}>
                  {text(MODELS.legsText)}
                </p>
                <div className="model-legs">
                  {names.map((name, i) => {
                    const job = LEG_JOBS[offered.kind]?.[i];
                    return (
                      <label key={i}>
                        <span>{job ? text(job) : text(MODELS.leg).replace('{}', String(i + 1))}</span>
                        <input value={name} maxLength={16} spellCheck={false} aria-describedby={legId} aria-invalid={!!legTrouble([name])} onChange={(e) => setLegs({ of: offered.name, names: names.with(i, e.target.value) })} />
                      </label>
                    );
                  })}
                </div>
                {odd && (
                  <p className="note caution" role="alert">
                    <Icon name="warn" />
                    <span>{text(odd)}</span>
                  </p>
                )}
              </fieldset>
            )}
            {offered && (
              <div className="model-do">
                <Button look="main" icon={part === undefined ? 'plus' : 'good'} label={text(part === undefined ? MODELS.put : MODELS.save)} disabled={!ready} onClick={use} />
                <Button icon={kept ? 'good' : 'save'} label={text(kept ? CHIPS.kept : CHIPS.keep)} disabled={!ready || kept} onClick={() => own && !keepChip(own) && say(CHIPS.notKept)} />
              </div>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}

