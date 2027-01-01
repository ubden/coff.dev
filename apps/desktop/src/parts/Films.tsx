import '../style-films.css';
import { itemLights } from '@coff/catalog';
import { FILM_ROOM, namesOf, runsLinux, type Items, type Project } from '@coff/project';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { closeFilm, dropFilm, filmsOf, finishFilm, openFilms, startFilm, useFilms, watchFilm, type FilmPlay, type KeptFilm } from '../films.ts';
import type { Run } from '../run.ts';
import { saveSoon, say, useApp, useText } from '../store.ts';
import { FILM } from '../texts-films.ts';
import { S } from '../texts-serial.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { useNumber, usePercent } from './numbers.ts';

/** 0:07 */
export const clockOf = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** The recordings of a desk, read again whenever the list changes. */
export function useFilmList(id: string): KeptFilm[] {
  const { version } = useFilms();
  const [list, setList] = useState<KeptFilm[]>([]);
  useEffect(() => {
    let here = true;
    void filmsOf(id).then((films) => here && setList((before) => (before.length === films.length && films.every((f, i) => f === before[i]) ? before : films)));
    return () => void (here = false);
  }, [id, version]);
  return list;
}

/** What tells one recording from another: when it was made, how long it is and how much room it takes. */
export function useFilmFacts(): (film: KeptFilm) => string {
  const text = useText();
  const number = useNumber();
  const lang = useApp((s) => s.lang);
  return ({ made, seconds, packed }) =>
    [
      new Date(made).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
      `${number(Math.round(seconds))} ${text(FILM.seconds)}`,
      `${number(Math.max(1, Math.round((packed.length * 0.75) / 1000)))} KB`,
    ].join(' · ');
}

export function FilmToggle() {
  const text = useText();
  const { open } = useFilms();
  return (
    <button type="button" className="toggle film-toggle" aria-pressed={open} title={text(FILM.hint)} onClick={() => openFilms(!open)}>
      <Icon name="film" />
      {text(FILM.toggle)}
    </button>
  );
}

interface Props {
  id: string;
  project: Project;
  items: Items;
  run: Run | null;
  /** The part that is picked in the drawing. */
  picked: string | undefined;
  /** Switches the power on. False when that is not possible. */
  onPower: () => boolean;
}

/** Records the circuit and shows what was recorded. */
export function Films({ id, project, items, run, picked, onPower }: Props) {
  const text = useText();
  const { camera, playing } = useFilms();
  const list = useFilmList(id);
  const facts = useFilmFacts();
  /** Somebody asked for a recording, and the power comes on first. */
  const [wanted, setWanted] = useState(false);
  const start = (now: Run) => {
    startFilm(id, now, project, items, text(FILM.name).replace('{}', String(Math.max(0, ...list.map((f) => Number(/\d+$/.exec(f.name)?.[0] ?? 0))) + 1)));
    // An example that nobody changed is not among the projects yet, and nobody would find its recording again.
    saveSoon();
  };

  useEffect(() => {
    if (run && wanted) (setWanted(false), start(run));
    if (!run && camera) void finishFilm();
  }, [run, wanted]);
  useEffect(() => () => (closeFilm(), void finishFilm(false)), []);
  // Two things that move at the same time would only confuse.
  useEffect(() => {
    if (!playing || !run || run.paused) return;
    run.setPaused(true);
    return () => run.setPaused(false);
  }, [playing, run]);

  if (playing) return <Watching key={playing.key} play={playing} project={project} items={items} picked={picked} />;
  return (
    <section className="films" aria-label={text(FILM.films)}>
      <header>
        <strong>{text(camera ? FILM.now : FILM.films)}</strong>
        {camera ? (
          <>
            <i className="rec" />
            <output>
              {clockOf(camera.seconds)} / {clockOf(FILM_ROOM.seconds)}
            </output>
            <Button look="main" icon="stop" label={text(FILM.end)} onClick={() => void finishFilm()} />
          </>
        ) : (
          <Button look="main" icon="film" label={text(FILM.start)} disabled={!project.items.length} onClick={() => (run ? start(run) : onPower() && setWanted(true))} />
        )}
        <Button look="plain" icon="close" label={text(T.close)} onClick={() => openFilms(false)} />
      </header>
      <div className="films-body">
        {list.length > 0 && (
          <ul className="films-list">
            {list.map((f) => (
              <li key={f.key}>
                <b>{f.name}</b>
                <span>{facts(f)}</span>
                <Button icon="play" label={text(FILM.watch)} disabled={!!camera} onClick={() => void watchFilm(f).then((done) => done || say(FILM.broken))} />
                <Button look="plain" icon="trash" label={`${text(FILM.remove)}: ${f.name}`} onClick={() => void dropFilm(f.key).then((back) => say(FILM.removed, { label: T.undo, run: () => (say(null), back()) }))} />
              </li>
            ))}
          </ul>
        )}
        <p className="quiet">
          {text(FILM.about)} {!run && text(FILM.needsPower)}
        </p>
        <p className="quiet">{text(FILM.kept)}</p>
      </div>
    </section>
  );
}

function Watching({ play, project, items, picked }: { play: FilmPlay; project: Project; items: Items; picked: string | undefined }) {
  const text = useText();
  const number = useNumber();
  const percent = usePercent();
  const lang = useApp((s) => s.lang);
  const [, show] = useReducer((n: number) => n + 1, 0);
  useEffect(() => play.subscribe(show), [play]);
  const names = useMemo(() => namesOf(project, items, lang), [project, items, lang]);
  const { film, reader, frame } = play;
  const clock = `${clockOf(frame / film.rate)} / ${clockOf(film.frames / film.rate)}`;

  const placed = project.items.find((p) => p.uid === picked);
  const item = placed && items.get(placed.item);
  const rows: [string, string][] = [];
  if (placed && item) {
    for (const pin of item.category === 'breadboard' ? [] : item.pins) {
      const state = play.read(placed.uid, pin.id);
      if (state) rows.push([pin.id, state.volts === undefined ? text(state.on ? FILM.on : FILM.off) : `${number(Number(state.volts.toFixed(2)))} V`]);
    }
    const lights = [...new Set(itemLights(item, placed.props).flatMap((l) => (l.signal && !l.signal.startsWith('pin') ? [l.signal.slice(l.signal.indexOf(':') + 1)] : [])))];
    // A matrix has too many of them for a list. The drawing shows those.
    if (lights.length <= 8)
      for (const name of lights) {
        const state = play.read(placed.uid, name);
        if (state) rows.push([lights.length > 1 ? `${text(FILM.light)} ${name}` : text(FILM.light), state.on ? percent(state.level ?? 1) : text(FILM.off)]);
      }
    const turn = play.turn(placed.uid);
    if (turn !== undefined) rows.push([text(FILM.turned), `${number(Math.round(turn))}°`]);
  }
  return (
    <section className="films" aria-label={film.name}>
      <header>
        <Button look="plain" icon="back" label={text(FILM.back)} onClick={closeFilm} />
        <strong>{film.name}</strong>
        <Button look="main" icon={play.playing ? 'pause' : 'play'} label={text(play.playing ? FILM.pause : FILM.play)} onClick={() => (play.playing ? play.pause() : play.play())} />
        <input className="films-bar" type="range" min={0} max={film.frames} step={1} value={frame} aria-label={text(FILM.moment)} aria-valuetext={`${number(Number((frame / film.rate).toFixed(1)))} ${text(FILM.seconds)}`} onChange={(e) => play.seek(Number(e.target.value))} />
        <output>{clock}</output>
        <Button look="plain" icon="close" label={text(T.close)} onClick={() => openFilms(false)} />
      </header>
      <div className="films-now">
        <div>
          <h3>{placed ? (names.get(placed.uid) ?? placed.item) : text(FILM.values)}</h3>
          {rows.length ? (
            <dl>
              {rows.map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="quiet">{text(placed ? FILM.noValues : FILM.pickPart)}</p>
          )}
        </div>
        {film.said.length > 0 && (
          <div className="films-said">
            {film.said.map(([uid]) => (
              <section key={uid}>
                <h3>
                  {text(runsLinux(items.get(project.items.find((p) => p.uid === uid)?.item ?? '')) ? S.terminal : FILM.serial)}
                  {film.said.length > 1 && ` · ${names.get(uid) ?? ''}`}
                </h3>
                <Said words={reader.said(uid)} />
              </section>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** The last lines stay in sight. */
function Said({ words }: { words: string }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => void box.current?.scrollTo(0, box.current.scrollHeight), [words]);
  return (
    <pre ref={box} tabIndex={0}>
      {words}
    </pre>
  );
}
